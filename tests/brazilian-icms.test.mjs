import assert from "node:assert/strict";
import test from "node:test";

import {
  assessBrazilianIcms,
  BRAZILIAN_ICMS_LIMITATIONS,
  BRAZILIAN_ICMS_REFERENCE_DATE,
  BRAZILIAN_ICMS_REFERENCE_TABLE,
  decomposeIcmsTariff,
  defaultIcmsConfiguration,
  icmsReferenceFor,
  referenceRatePercent,
} from "../app/brazilian-icms.ts";

const near = (actual, expected, tolerance = 1e-9) =>
  assert.ok(
    Math.abs(actual - expected) < tolerance,
    `esperado ~${expected}, veio ${actual}`,
  );

const config = (overrides = {}) => ({
  ...defaultIcmsConfiguration("SP"),
  ...overrides,
});

/* -------------------------------------------------------------------------- */
/*  Cálculo por dentro                                                         */
/* -------------------------------------------------------------------------- */

test("tarifa que já contém ICMS: a parcela é a alíquota sobre o preço final", () => {
  const b = decomposeIcmsTariff(1.0, config({ ratePercent: 18, basis: "tariff-includes-icms" }));
  near(b.grossTariffRskWh, 1.0);
  near(b.icmsRskWh, 0.18);
  near(b.netTariffRskWh, 0.82);
});

test("tarifa sem ICMS: o acréscimo é por dentro, e não a alíquota nominal", () => {
  const b = decomposeIcmsTariff(0.82, config({ ratePercent: 18, basis: "tariff-excludes-icms" }));
  // 0,82 / (1 − 0,18) = 1,00. Somar 18 % daria 0,9676 e erraria por 3,3 %.
  near(b.grossTariffRskWh, 1.0);
  near(b.icmsRskWh, 0.18);
  near(b.netTariffRskWh, 0.82);
  assert.notEqual(b.grossTariffRskWh, 0.82 * 1.18);
});

test("a alíquota efetiva sobre a tarifa sem imposto é maior que a nominal", () => {
  const b = decomposeIcmsTariff(1.0, config({ ratePercent: 18 }));
  // 18 % por dentro equivalem a 21,951 % sobre o preço líquido.
  near(b.effectiveRateOnNetPercent, (0.18 / 0.82) * 100, 1e-9);
  assert.ok(b.effectiveRateOnNetPercent > 18);
});

test("as duas bases descrevem a mesma tarifa cheia, vindo de pontos diferentes", () => {
  const comImposto = decomposeIcmsTariff(1.0, config({ ratePercent: 20, basis: "tariff-includes-icms" }));
  const semImposto = decomposeIcmsTariff(0.8, config({ ratePercent: 20, basis: "tariff-excludes-icms" }));
  near(comImposto.grossTariffRskWh, semImposto.grossTariffRskWh);
  near(comImposto.icmsRskWh, semImposto.icmsRskWh);
});

/* -------------------------------------------------------------------------- */
/*  Isenção do Convênio 16/2015                                                */
/* -------------------------------------------------------------------------- */

test("com isenção, todo o ICMS entra no benefício da compensação", () => {
  const b = decomposeIcmsTariff(1.0, config({ ratePercent: 18, compensatedEnergyExempt: true }));
  assert.equal(b.nonAvoidableIcmsRskWh, 0);
});

test("sem isenção, o ICMS não é evitado: a compensação abate energia, não imposto", () => {
  const b = decomposeIcmsTariff(1.0, config({ ratePercent: 18, compensatedEnergyExempt: false }));
  near(b.nonAvoidableIcmsRskWh, 0.18);
});

test("a diferença entre isentar e não isentar é a própria parcela do imposto", () => {
  const isento = assessBrazilianIcms(1.0, 0, config({ ratePercent: 20, compensatedEnergyExempt: true }));
  const tributado = assessBrazilianIcms(1.0, 0, config({ ratePercent: 20, compensatedEnergyExempt: false }));
  near(tributado.totalNonAvoidableRskWh - isento.totalNonAvoidableRskWh, 0.20);
});

/* -------------------------------------------------------------------------- */
/*  Fio B                                                                      */
/* -------------------------------------------------------------------------- */

test("o ICMS sobre o Fio B é somado ao que não se evita", () => {
  const a = assessBrazilianIcms(1.0, 0.15, config({ ratePercent: 18, appliesToFioB: true }));
  near(a.fioBIcmsRskWh, 0.15 * 0.18);
  near(a.totalNonAvoidableRskWh, 0.027);
});

test("declarando que não incide sobre o Fio B, a parcela some", () => {
  const a = assessBrazilianIcms(1.0, 0.15, config({ ratePercent: 18, appliesToFioB: false }));
  assert.equal(a.fioBIcmsRskWh, 0);
  assert.equal(a.totalNonAvoidableRskWh, 0);
});

test("sem isenção e com Fio B tributado, as duas parcelas somam", () => {
  const a = assessBrazilianIcms(
    1.0,
    0.15,
    config({ ratePercent: 18, compensatedEnergyExempt: false, appliesToFioB: true }),
  );
  near(a.totalNonAvoidableRskWh, 0.18 + 0.027);
});

/* -------------------------------------------------------------------------- */
/*  Tabela de referência e avisos                                              */
/* -------------------------------------------------------------------------- */

test("a tabela cobre as 27 unidades da federação, sem repetir", () => {
  assert.equal(BRAZILIAN_ICMS_REFERENCE_TABLE.length, 27);
  const ufs = new Set(BRAZILIAN_ICMS_REFERENCE_TABLE.map((row) => row.state));
  assert.equal(ufs.size, 27);
  for (const row of BRAZILIAN_ICMS_REFERENCE_TABLE) {
    assert.ok(row.modalRatePercent > 0 && row.modalRatePercent < 30, row.state);
    assert.ok(row.povertyFundPercent >= 0 && row.povertyFundPercent <= 5, row.state);
    assert.ok(row.name.length > 2);
  }
});

test("a alíquota de partida soma a modal e o fundo estadual", () => {
  const rj = icmsReferenceFor("RJ");
  near(referenceRatePercent("RJ"), rj.modalRatePercent + rj.povertyFundPercent);
  // SP não tem fundo somado à energia na referência.
  near(referenceRatePercent("SP"), icmsReferenceFor("SP").modalRatePercent);
});

test("UF fora da tabela é recusada, em vez de virar alíquota zero", () => {
  assert.throws(() => icmsReferenceFor("XX"), /sem entrada na tabela/);
});

test("alíquota herdada da tabela sempre avisa que não foi conferida", () => {
  const a = assessBrazilianIcms(1.0, 0, config({ rateSource: "reference-table" }));
  assert.ok(a.warnings.some((w) => w.includes(BRAZILIAN_ICMS_REFERENCE_DATE)));
  assert.ok(a.warnings.some((w) => /não da fatura/.test(w)));
});

test("alíquota conferida na fatura não gera o aviso de defasagem", () => {
  const a = assessBrazilianIcms(1.0, 0, config({ rateSource: "invoice", ratePercent: 18 }));
  assert.ok(!a.warnings.some((w) => /não da fatura/.test(w)));
});

test("alíquota acima da modal mais o fundo é acusada contra a LC 194/2022", () => {
  const a = assessBrazilianIcms(1.0, 0, config({ state: "SP", ratePercent: 27, rateSource: "manual" }));
  assert.ok(a.warnings.some((w) => /LC 194\/2022/.test(w)));
});

test("a isenção declarada também avisa, porque adesão varia e envelhece", () => {
  const a = assessBrazilianIcms(1.0, 0, config({ compensatedEnergyExempt: true, rateSource: "invoice" }));
  assert.ok(a.warnings.some((w) => /Convênio ICMS 16\/2015/.test(w)));
});

test("o modelo declara o que não faz, inclusive não ser orientação tributária", () => {
  assert.ok(BRAZILIAN_ICMS_LIMITATIONS.length >= 7);
  const texto = BRAZILIAN_ICMS_LIMITATIONS.join(" ");
  assert.match(texto, /não é orientação tributária/i);
  assert.match(texto, /crédito/i);
  assert.match(texto, /REFERÊNCIA DATADA/);
});

test("o padrão da UF parte da tabela e se declara como tal", () => {
  const padrao = defaultIcmsConfiguration("MG");
  assert.equal(padrao.rateSource, "reference-table");
  near(padrao.ratePercent, referenceRatePercent("MG"));
  assert.equal(padrao.compensatedEnergyExempt, true);
});

test("isenção da energia não isenta o ICMS do Fio B, e o modelo diz isso", () => {
  const a = assessBrazilianIcms(
    1.0,
    0.15,
    config({ ratePercent: 18, compensatedEnergyExempt: true, appliesToFioB: true, rateSource: "invoice" }),
  );
  // Sem este aviso, ligar o modelo num estado isento derruba o benefício e
  // parece defeito, quando é o imposto do Fio B aparecendo pela primeira vez.
  assert.ok(a.warnings.some((w) => /ICMS sobre o Fio B seguem reduzindo/.test(w)));
  assert.ok(a.totalNonAvoidableRskWh > 0);
  near(a.totalNonAvoidableRskWh, 0.15 * 0.18);
});

test("desligando o Fio B num estado isento, nada é subtraído", () => {
  const a = assessBrazilianIcms(
    1.0,
    0.15,
    config({ compensatedEnergyExempt: true, appliesToFioB: false, rateSource: "invoice" }),
  );
  assert.equal(a.totalNonAvoidableRskWh, 0);
  assert.ok(!a.warnings.some((w) => /Fio B seguem reduzindo/.test(w)));
});
