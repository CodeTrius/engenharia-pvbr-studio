import assert from "node:assert/strict";
import test from "node:test";

import {
  inverterAcPowerKw,
  inverterPowerModel,
} from "../app/electrical.ts";
import {
  CEC_INVERTER_ABSENT_FIELDS,
  cecInverterRecord,
  loadCecInverterCatalog,
  searchCecInverterCatalog,
} from "../app/catalog/cec-inverters.ts";
import { isUsableInverterRecord } from "../app/equipment-catalog.ts";

/**
 * Um inversor de referência com os coeficientes de uma entrada real do CEC
 * (ABB PVI 3.0 OUTD S US em 240 V), para exercitar o modelo sem carregar a
 * base inteira.
 */
function referenceInverter(overrides = {}) {
  return {
    id: "referencia",
    manufacturer: "referência",
    model: "PVI 3.0",
    topology: "String · monofásico",
    nominalAcKw: 3,
    maxDcPowerKw: 4.5,
    maxDcVoltageV: 600,
    mpptMinVoltageV: 120,
    mpptMaxVoltageV: 530,
    mpptCount: 2,
    inputPortsPerMppt: 2,
    maxInputCurrentPerMpptA: 10,
    maxShortCircuitCurrentPerMpptA: 12,
    nominalEfficiencyPercent: 96.1,
    maxEfficiencyPercent: 96.8,
    sandiaModel: {
      nominalAcPowerW: 3000,
      nominalDcPowerW: 3121.6699,
      referenceDcVoltageV: 340,
      startPowerW: 14.7965,
      nightTarePowerW: 0.12,
      c0: -0.000005701901,
      c1: -0.000027,
      c2: 0.000658,
      c3: -0.011628,
    },
    ...overrides,
  };
}

test("o modelo Sandia tem precedência e é declarado como tal", () => {
  assert.equal(inverterPowerModel(referenceInverter()), "sandia");

  // Mesmo com curvas OND presentes: os coeficientes são o ensaio original, as
  // curvas seriam uma reamostragem dele.
  const withCurves = referenceInverter({
    efficiencyCurves: [
      { inputVoltageV: 200, points: [{ inputPowerFraction: 0.5, efficiencyPercent: 90 }] },
      { inputVoltageV: 400, points: [{ inputPowerFraction: 0.5, efficiencyPercent: 92 }] },
    ],
  });
  assert.equal(inverterPowerModel(withCurves), "sandia");
});

test("um conjunto Sandia incompleto é recusado por inteiro", () => {
  const partial = referenceInverter();
  delete partial.sandiaModel.c3;
  // Cair no polinômio nominal declarado é melhor do que avaliar a expressão
  // com um coeficiente faltando, que devolve número plausível e errado.
  assert.equal(inverterPowerModel(partial), "nominal-polynomial");

  const degenerate = referenceInverter();
  degenerate.sandiaModel.startPowerW = degenerate.sandiaModel.nominalDcPowerW;
  // `A - B` é o denominador da expressão; a igualdade a faz explodir.
  assert.equal(inverterPowerModel(degenerate), "nominal-polynomial");
});

test("a potência de partida não é descontada duas vezes", () => {
  const inverter = referenceInverter();
  const { startPowerW, nominalDcPowerW, nominalAcPowerW, referenceDcVoltageV } =
    inverter.sandiaModel;

  // Na potência nominal CC e na tensão de referência, o ensaio devolve a
  // potência nominal CA por definição. Se o motor subtraísse `Pso` antes de
  // entrar na expressão, o resultado ficaria abaixo dela.
  const atNominal = inverterAcPowerKw(
    inverter,
    nominalDcPowerW / 1000,
    false,
    referenceDcVoltageV,
  );
  assert.ok(
    Math.abs(atNominal * 1000 - nominalAcPowerW) < 0.5,
    `esperava ~${nominalAcPowerW} W na nominal, veio ${atNominal * 1000} W`,
  );

  // Abaixo da partida o motor devolve zero. O consumo noturno é contabilizado
  // à parte por `nightPowerKw`; devolvê-lo aqui o contaria duas vezes.
  assert.equal(
    inverterAcPowerKw(inverter, (startPowerW * 0.5) / 1000, false, referenceDcVoltageV),
    0,
  );
});

test("o corte de partida usa Pso bruto, não o ajustado pela tensão", () => {
  // O modelo decide se o inversor acorda pela potência de partida MEDIDA, e só
  // depois corrige a curva pela tensão. Usar `Pso·(1+C2·ΔV)` nos dois lugares
  // parece mais coerente e diverge do ensaio: foram 17 pontos em 163.200,
  // todos em tensão longe da referência, com o inversor convertendo quando
  // deveria estar dormindo.
  const inverter = referenceInverter();
  const { startPowerW, c2, referenceDcVoltageV } = inverter.sandiaModel;

  // Tensão bem abaixo da de referência: com C2 positivo, o limiar ajustado
  // fica bem menor que o bruto, e a diferença entre as duas regras aparece.
  const lowVoltage = referenceDcVoltageV * 0.4;
  const adjusted = startPowerW * (1 + c2 * (lowVoltage - referenceDcVoltageV));
  assert.ok(
    adjusted < startPowerW * 0.95,
    "o caso não separa as duas regras; ajuste a tensão do teste",
  );

  // Uma potência entre o limiar ajustado e o bruto: dormindo pela regra certa,
  // convertendo pela errada.
  const between = (adjusted + startPowerW) / 2;
  assert.equal(
    inverterAcPowerKw(inverter, between / 1000, false, lowVoltage),
    0,
  );
});

test("a tensão CC muda o rendimento, e sem ela usa-se a de referência", () => {
  const inverter = referenceInverter();
  const half = inverter.sandiaModel.nominalDcPowerW / 2000;

  const low = inverterAcPowerKw(inverter, half, false, 150);
  const reference = inverterAcPowerKw(inverter, half, false, 340);
  const high = inverterAcPowerKw(inverter, half, false, 500);
  assert.ok(low !== reference && high !== reference, "C1..C3 não estão agindo");

  // Sem tensão informada, avalia-se em Vdco, onde os termos de tensão se
  // anulam por construção — nenhuma extrapolação inventada.
  const withoutVoltage = inverterAcPowerKw({ ...inverter, nominalDcVoltageV: undefined }, half, false);
  assert.equal(withoutVoltage, reference);
});

test("o rendimento fica em faixa física em toda a curva", () => {
  const inverter = referenceInverter();
  const { nominalDcPowerW, referenceDcVoltageV } = inverter.sandiaModel;
  for (let step = 1; step <= 100; step += 1) {
    const dcKw = (nominalDcPowerW * step) / 100000;
    const acKw = inverterAcPowerKw(inverter, dcKw, false, referenceDcVoltageV);
    assert.ok(
      acKw >= 0 && acKw <= dcKw,
      `${step}% da carga produziu ${acKw} kW CA de ${dcKw} kW CC`,
    );
  }
});

test("a base carrega, identifica cada registro e busca por termos", async () => {
  const { inverters, metadata } = await loadCecInverterCatalog();
  assert.ok(inverters.length > 3000, `só ${inverters.length} inversores`);
  // A base traz 3.264 linhas; 21 sao o mesmo equipamento listado duas vezes
  // com caixa diferente e coeficientes identicos.
  assert.equal(inverters.length, 3243);
  assert.equal(metadata.manufacturerCount > 100, true);

  // A tensão CA entra na identidade: a mesma ABB é listada em 208, 240 e 277 V
  // com Pdco, Vdco e C0 diferentes. Sem isso 809 registros colidiriam.
  const ids = new Set(inverters.map((inverter) => inverter.id));
  assert.equal(ids.size, inverters.length, "há identificadores repetidos");

  const found = await searchCecInverterCatalog("fronius");
  assert.ok(found.length > 0, "busca por fabricante não achou nada");
  assert.ok(
    found.every((result) => /fronius/i.test(result.inverter.manufacturer)),
  );

  // Todos os termos precisam aparecer, senão "abb pvi" traria a ABB inteira.
  const narrow = await searchCecInverterCatalog("abb pvi");
  assert.ok(
    narrow.every((result) =>
      /pvi/i.test(`${result.inverter.manufacturer} ${result.inverter.model}`),
    ),
  );
});

test("um registro do CEC nasce em revisão e nomeia cada campo ausente", async () => {
  const { inverters } = await loadCecInverterCatalog();
  const record = cecInverterRecord(inverters[0]);

  assert.equal(record.status, "review");
  assert.equal(record.issues.length, CEC_INVERTER_ABSENT_FIELDS.length);
  for (const field of CEC_INVERTER_ABSENT_FIELDS) {
    assert.ok(
      record.issues.some((issue) => issue.field === field),
      `nenhuma pendência para ${field}`,
    );
  }

  // O portão de usabilidade tem de recusá-lo: projetar strings contra um
  // número de MPPT inventado é erro silencioso de engenharia, não aviso.
  assert.equal(isUsableInverterRecord(record), false);
  assert.equal(record.provenance.sourceFormat, "cec");
  assert.equal(record.provenance.sourceMetadata.model, "sandia");
});

test("preenchidos os cinco campos, o registro fica pronto e utilizável", async () => {
  const { inverters } = await loadCecInverterCatalog();
  const source = inverters.find(
    (inverter) => inverter.known.maximumDcInputCurrentA > 0,
  );
  const record = cecInverterRecord(source, {
    topology: "String · trifásico",
    maxDcPowerKw: source.known.nominalAcKw * 1.5,
    mpptCount: 2,
    inputPortsPerMppt: 2,
    maxShortCircuitCurrentPerMpptA: 20,
  });

  assert.equal(record.issues.length, 0);
  assert.equal(record.status, "ready");
  assert.equal(inverterPowerModel(record.normalized), "sandia");
  assert.equal(isUsableInverterRecord(record), true);

  // `Idcmax` é do inversor inteiro; com o número de MPPTs conhecido, a folha
  // de dados descreve a divisão.
  assert.ok(
    Math.abs(
      record.normalized.maxInputCurrentPerMpptA -
        source.known.maximumDcInputCurrentA / 2,
    ) < 1e-9,
  );
});
