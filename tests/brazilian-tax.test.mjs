import assert from "node:assert/strict";
import test from "node:test";

import {
  annualDepreciation,
  BRAZILIAN_CONTRACT_MODELS,
  BRAZILIAN_TAX_LIMITATIONS,
  calculateBrazilianTaxYear,
  composeBrazilianFinancingRate,
  DEFAULT_BRAZILIAN_TAX_CONFIGURATION,
  resolveContractModel,
  toNominalRatePercent,
  toRealRatePercent,
} from "../app/brazilian-tax.ts";

const config = (overrides = {}) => ({
  ...DEFAULT_BRAZILIAN_TAX_CONFIGURATION,
  ...overrides,
});

const year = (overrides = {}) => ({
  grossInflowBrl: 0,
  operatingExpenseBrl: 0,
  replacementExpenseBrl: 0,
  interestExpenseBrl: 0,
  depreciationExpenseBrl: 0,
  ...overrides,
});

const near = (actual, expected, tolerance = 1e-9) =>
  assert.ok(
    Math.abs(actual - expected) < tolerance,
    `esperado ~${expected}, veio ${actual}`,
  );

/* -------------------------------------------------------------------------- */
/*  Depreciação                                                                */
/* -------------------------------------------------------------------------- */

test("a depreciação linear soma exatamente a base depreciável", () => {
  const cfg = config({ depreciationYears: 20 });
  let total = 0;
  for (let y = 1; y <= 20; y += 1) total += annualDepreciation(1_000_000, cfg, y);
  near(total, 1_000_000, 1e-6);
});

test("a depreciação para quando o ativo acaba, em vez de deduzir para sempre", () => {
  const cfg = config({ depreciationYears: 10 });
  assert.ok(annualDepreciation(500_000, cfg, 10) > 0);
  assert.equal(annualDepreciation(500_000, cfg, 11), 0);
  assert.equal(annualDepreciation(500_000, cfg, 0), 0);
});

test("a aceleração encurta o prazo e NÃO aumenta o total depreciável", () => {
  const cfg = config({ depreciationYears: 20, acceleratedDepreciationFactor: 2 });
  let total = 0;
  for (let y = 1; y <= 30; y += 1) total += annualDepreciation(1_000_000, cfg, y);
  // Somar mais que o custo do ativo criaria dedução do nada.
  near(total, 1_000_000, 1e-6);
  assert.ok(annualDepreciation(1_000_000, cfg, 10) > 0);
  assert.equal(annualDepreciation(1_000_000, cfg, 11), 0);
});

test("a fração depreciável recorta a base, e o resíduo fecha no último ano", () => {
  const cfg = config({ depreciationYears: 3, depreciableCapexPercent: 60 });
  const parcelas = [1, 2, 3].map((y) => annualDepreciation(1000, cfg, y));
  near(parcelas.reduce((a, b) => a + b, 0), 600, 1e-9);
});

/* -------------------------------------------------------------------------- */
/*  Modelo de contratação e base tributável                                    */
/* -------------------------------------------------------------------------- */

test("autoconsumo não gera tributo: custo evitado não é receita auferida", () => {
  const result = calculateBrazilianTaxYear(
    year({ grossInflowBrl: 500_000, depreciationExpenseBrl: 50_000 }),
    config({ regime: "lucro-real", contractModel: "self-consumption" }),
  );
  assert.equal(result.taxableRevenueBrl, 0);
  assert.equal(result.totalTaxBrl, 0);
  assert.equal(resolveContractModel("self-consumption").taxableRevenue, false);
});

test("a mesma usina em venda de energia passa a ter base tributável", () => {
  const entrada = year({ grossInflowBrl: 500_000, operatingExpenseBrl: 40_000 });
  const autoconsumo = calculateBrazilianTaxYear(
    entrada,
    config({ contractModel: "self-consumption" }),
  );
  const venda = calculateBrazilianTaxYear(
    entrada,
    config({ contractModel: "energy-sale" }),
  );
  assert.equal(autoconsumo.totalTaxBrl, 0);
  assert.ok(venda.totalTaxBrl > 0);
  assert.equal(venda.taxableRevenueBrl, 500_000);
});

test("todo modelo de contratação declara a razão do enquadramento", () => {
  for (const profile of BRAZILIAN_CONTRACT_MODELS) {
    assert.ok(profile.rationale.length > 40, `${profile.model} sem justificativa`);
    assert.equal(typeof profile.taxableRevenue, "boolean");
  }
});

/* -------------------------------------------------------------------------- */
/*  Lucro Real                                                                 */
/* -------------------------------------------------------------------------- */

test("no Lucro Real a depreciação reduz o imposto devido", () => {
  const base = { grossInflowBrl: 800_000, operatingExpenseBrl: 100_000 };
  const cfg = config({ regime: "lucro-real", contractModel: "energy-sale" });
  const sem = calculateBrazilianTaxYear(year(base), cfg);
  const com = calculateBrazilianTaxYear(
    year({ ...base, depreciationExpenseBrl: 300_000 }),
    cfg,
  );
  assert.ok(com.totalTaxBrl < sem.totalTaxBrl);
  // O escudo vale a depreciação vezes a alíquota sobre o lucro (15+10+9 = 34%),
  // porque a base já passa do limite do adicional nos dois casos.
  near(sem.totalTaxBrl - com.totalTaxBrl, 300_000 * 0.34, 1e-6);
});

test("o adicional de IRPJ só incide sobre o que passa do limite anual", () => {
  const cfg = config({ regime: "lucro-real", contractModel: "energy-sale", pisCofinsRegime: "none" });
  const abaixo = calculateBrazilianTaxYear(year({ grossInflowBrl: 200_000 }), cfg);
  assert.equal(abaixo.irpjSurchargeBrl, 0);
  near(abaixo.irpjBrl, 200_000 * 0.15);

  const acima = calculateBrazilianTaxYear(year({ grossInflowBrl: 340_000 }), cfg);
  near(acima.irpjSurchargeBrl, (340_000 - 240_000) * 0.10);
});

test("PIS/COFINS incidem sobre a RECEITA, e não sobre o lucro", () => {
  const cfg = config({ regime: "lucro-real", contractModel: "energy-sale" });
  // Prejuízo no resultado, mas faturamento existe: PIS/COFINS continuam devidos.
  const result = calculateBrazilianTaxYear(
    year({ grossInflowBrl: 100_000, operatingExpenseBrl: 250_000 }),
    cfg,
  );
  assert.ok(result.profitBeforeLossOffsetBrl < 0);
  assert.equal(result.irpjBrl, 0);
  assert.equal(result.csllBrl, 0);
  near(result.pisCofinsBrl, 100_000 * 0.0925);
  assert.ok(result.totalTaxBrl > 0);
});

/* -------------------------------------------------------------------------- */
/*  Prejuízo fiscal e a trava dos 30%                                          */
/* -------------------------------------------------------------------------- */

test("o prejuízo do ano vira estoque a compensar, em vez de evaporar", () => {
  const cfg = config({ regime: "lucro-real", contractModel: "energy-sale" });
  const result = calculateBrazilianTaxYear(
    year({ grossInflowBrl: 100_000, operatingExpenseBrl: 180_000 }),
    cfg,
    0,
  );
  near(result.carriedLossBrl, 80_000);
});

test("a compensação respeita a trava de 30% do lucro do período", () => {
  const cfg = config({
    regime: "lucro-real",
    contractModel: "energy-sale",
    pisCofinsRegime: "none",
  });
  // Lucro de 100.000 com estoque de prejuízo de 500.000: só 30.000 abatem.
  const result = calculateBrazilianTaxYear(
    year({ grossInflowBrl: 100_000 }),
    cfg,
    500_000,
  );
  near(result.lossOffsetAppliedBrl, 30_000);
  near(result.taxableProfitBrl, 70_000);
  near(result.carriedLossBrl, 470_000);
  near(result.irpjBrl, 70_000 * 0.15);
});

test("estoque menor que a trava é consumido por inteiro", () => {
  const cfg = config({ regime: "lucro-real", contractModel: "energy-sale" });
  const result = calculateBrazilianTaxYear(
    year({ grossInflowBrl: 100_000 }),
    cfg,
    12_000,
  );
  near(result.lossOffsetAppliedBrl, 12_000);
  near(result.carriedLossBrl, 0);
});

test("desligar a compensação preserva o estoque sem abater nada", () => {
  const cfg = config({
    regime: "lucro-real",
    contractModel: "energy-sale",
    lossCarryforwardEnabled: false,
  });
  const result = calculateBrazilianTaxYear(year({ grossInflowBrl: 100_000 }), cfg, 90_000);
  assert.equal(result.lossOffsetAppliedBrl, 0);
  near(result.carriedLossBrl, 90_000);
});

/* -------------------------------------------------------------------------- */
/*  Lucro Presumido                                                            */
/* -------------------------------------------------------------------------- */

test("no Lucro Presumido a depreciação NÃO vale nada", () => {
  const cfg = config({ regime: "lucro-presumido", contractModel: "energy-sale" });
  const sem = calculateBrazilianTaxYear(year({ grossInflowBrl: 600_000 }), cfg);
  const com = calculateBrazilianTaxYear(
    year({ grossInflowBrl: 600_000, depreciationExpenseBrl: 400_000 }),
    cfg,
  );
  // É a diferença central entre os dois regimes: o escudo que domina o Lucro
  // Real aqui não reduz um centavo, porque a base é presunção sobre a receita.
  assert.equal(sem.totalTaxBrl, com.totalTaxBrl);
  assert.equal(com.depreciationExpenseBrl, 0);
});

test("a base presumida sai dos percentuais sobre a receita bruta", () => {
  const cfg = config({
    regime: "lucro-presumido",
    contractModel: "energy-sale",
    pisCofinsRegime: "cumulative",
    pisRatePercent: 0.65,
    cofinsRatePercent: 3,
  });
  const r = calculateBrazilianTaxYear(year({ grossInflowBrl: 1_000_000 }), cfg);
  near(r.irpjBrl, 1_000_000 * 0.08 * 0.15);
  near(r.csllBrl, 1_000_000 * 0.12 * 0.09);
  near(r.pisCofinsBrl, 1_000_000 * 0.0365);
  assert.equal(r.irpjSurchargeBrl, 0); // base presumida de 80.000 < 240.000
});

test("despesa real não reduz o Presumido, nem prejuízo acumulado compensa", () => {
  const cfg = config({ regime: "lucro-presumido", contractModel: "energy-sale" });
  const magro = calculateBrazilianTaxYear(
    year({ grossInflowBrl: 500_000, operatingExpenseBrl: 490_000 }),
    cfg,
    900_000,
  );
  const gordo = calculateBrazilianTaxYear(year({ grossInflowBrl: 500_000 }), cfg, 0);
  assert.equal(magro.totalTaxBrl, gordo.totalTaxBrl);
  assert.equal(magro.lossOffsetAppliedBrl, 0);
  near(magro.carriedLossBrl, 900_000);
});

/* -------------------------------------------------------------------------- */
/*  Simples e pessoa física                                                    */
/* -------------------------------------------------------------------------- */

test("o Simples aplica alíquota efetiva única sobre a receita", () => {
  const cfg = config({
    regime: "simples-nacional",
    contractModel: "energy-sale",
    simplesEffectiveRatePercent: 11.2,
  });
  const r = calculateBrazilianTaxYear(
    year({ grossInflowBrl: 400_000, depreciationExpenseBrl: 90_000 }),
    cfg,
  );
  near(r.simplesBrl, 400_000 * 0.112);
  near(r.totalTaxBrl, 400_000 * 0.112);
  assert.equal(r.irpjBrl, 0);
  assert.equal(r.pisCofinsBrl, 0);
  near(r.effectiveRateOnInflowPercent, 11.2, 1e-9);
});

test("pessoa física em autoconsumo não recolhe sobre a energia compensada", () => {
  const r = calculateBrazilianTaxYear(
    year({ grossInflowBrl: 90_000 }),
    config({ regime: "pessoa-fisica", contractModel: "energy-sale" }),
  );
  assert.equal(r.totalTaxBrl, 0);
});

/* -------------------------------------------------------------------------- */
/*  Financiamento                                                              */
/* -------------------------------------------------------------------------- */

test("a taxa da linha compõe base e spreads de forma aritmética", () => {
  const r = composeBrazilianFinancingRate({
    line: "finame-baixo-carbono",
    baseRatePercent: 10.5,
    inflationIndexed: false,
    bndesSpreadPercent: 1.3,
    agentSpreadPercent: 3,
  });
  near(r.allInNominalRatePercent, 14.8, 1e-9);
  assert.match(r.composition, /spread BNDES/);
});

test("linha indexada ao IPCA compõe por Fisher, e não por soma", () => {
  const r = composeBrazilianFinancingRate(
    {
      line: "bndes-tlp",
      baseRatePercent: 6,
      inflationIndexed: true,
      bndesSpreadPercent: 1.1,
      agentSpreadPercent: 2,
    },
    4.5,
  );
  const spreads = 6 + 1.1 + 2;
  const fisher = ((1 + spreads / 100) * (1 + 4.5 / 100) - 1) * 100;
  near(r.allInNominalRatePercent, fisher, 1e-9);
  // Somar inflação subestimaria a nominal; o erro cresce com a inflação.
  assert.ok(r.allInNominalRatePercent > spreads + 4.5);
  near(r.allInRealRatePercent, spreads, 1e-9);
});

test("a conversão entre nominal e real fecha nos dois sentidos", () => {
  const nominal = toNominalRatePercent(7, 4.5);
  near(toRealRatePercent(nominal, 4.5), 7, 1e-9);
  // Somar é a aproximação ingênua; Fisher é multiplicativo.
  assert.ok(nominal > 7 + 4.5 - 1e-9);
});

/* -------------------------------------------------------------------------- */
/*  Declarações                                                                */
/* -------------------------------------------------------------------------- */

test("o modelo declara o que NÃO faz, incluindo não ser orientação tributária", () => {
  assert.ok(BRAZILIAN_TAX_LIMITATIONS.length >= 8);
  const texto = BRAZILIAN_TAX_LIMITATIONS.join(" ");
  assert.match(texto, /não é orientação tributária/i);
  assert.match(texto, /ICMS/);
  assert.match(texto, /crédito/i);
});
