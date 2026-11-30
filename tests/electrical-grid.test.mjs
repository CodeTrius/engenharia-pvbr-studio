import assert from "node:assert/strict";
import test from "node:test";

import {
  SHORT_CIRCUIT_LIMITATIONS,
  calculateRadialShortCircuit,
} from "../app/electrical-grid.ts";

/**
 * A versão anterior desta função devolvia corrente de curto com impedância
 * chumbada em 0,05 Ω, ignorando comprimento, seção e material dos cabos, e com
 * fator de pico fixo em 1,8. O resultado alimentava a comparação contra a
 * capacidade de interrupção dos disjuntores.
 *
 * Estes testes existem para que isso não volte em silêncio: um número de curto
 * errado não é relatório impreciso, é um disjuntor que não abre.
 */

const pac = {
  id: "pac",
  name: "PAC",
  nominalVoltageV: 380,
  type: "ac-pac",
};
const qgbt = {
  id: "qgbt",
  name: "QGBT",
  nominalVoltageV: 380,
  type: "ac-qgbt",
};

const cable = (overrides = {}) => ({
  id: "c1",
  sourceBusId: "qgbt",
  targetBusId: "pac",
  lengthMeters: 50,
  sectionSqmm: 240,
  material: "Al",
  ampacityA: 400,
  resistanceOhmsPerKm: 0.125,
  reactanceOhmsPerKm: 0.08,
  ...overrides,
});

test("a impedância dos cabos entra no resultado", () => {
  // O defeito anterior: comprimento e bitola não mudavam nada.
  const curto = (lengthMeters) =>
    calculateRadialShortCircuit([pac, qgbt], [cable({ lengthMeters })], [])
      .results.find((row) => row.busId === "qgbt")
      .initialSymmetricalShortCircuitKa;

  const perto = curto(10);
  const longe = curto(500);
  assert.ok(perto > longe, "cabo mais longo tem de reduzir a corrente de curto");
  // Meio quilômetro de cabo não pode mudar o resultado em décimos de por cento.
  assert.ok(
    longe < perto * 0.6,
    `a distância mal afetou o curto: ${perto.toFixed(2)} vs ${longe.toFixed(2)} kA`,
  );
});

test("a seção do condutor muda o resultado pela resistência informada", () => {
  const grosso = calculateRadialShortCircuit(
    [pac, qgbt],
    [cable({ resistanceOhmsPerKm: 0.125 })],
    [],
  ).results.find((row) => row.busId === "qgbt").initialSymmetricalShortCircuitKa;
  const fino = calculateRadialShortCircuit(
    [pac, qgbt],
    [cable({ resistanceOhmsPerKm: 1.83 })],
    [],
  ).results.find((row) => row.busId === "qgbt").initialSymmetricalShortCircuitKa;
  assert.ok(fino < grosso, "cabo mais resistivo tem de reduzir o curto");
});

test("o fator de pico vem do R/X real, não de 1,8 fixo", () => {
  // Laço bem indutivo: κ tende a 2. Laço bem resistivo: κ tende a 1,02.
  const indutivo = calculateRadialShortCircuit(
    [pac, qgbt],
    [cable({ resistanceOhmsPerKm: 0.001, reactanceOhmsPerKm: 0.5 })],
    [],
  ).results.find((row) => row.busId === "qgbt");
  const resistivo = calculateRadialShortCircuit(
    [pac, qgbt],
    [cable({ resistanceOhmsPerKm: 2, reactanceOhmsPerKm: 0.01 })],
    [],
  ).results.find((row) => row.busId === "qgbt");

  assert.ok(indutivo.peakFactor > 1.7, `κ indutivo baixo: ${indutivo.peakFactor}`);
  assert.ok(resistivo.peakFactor < 1.2, `κ resistivo alto: ${resistivo.peakFactor}`);
  assert.notEqual(indutivo.peakFactor, resistivo.peakFactor);
});

test("um barramento sem caminho até a fonte é RECUSADO, não estimado", () => {
  const solto = { id: "solto", name: "Ilhado", nominalVoltageV: 380, type: "ac-qgbt" };
  const study = calculateRadialShortCircuit([pac, qgbt, solto], [cable()], []);

  assert.ok(
    !study.results.some((row) => row.busId === "solto"),
    "um nó sem caminho não pode aparecer com corrente calculada",
  );
  const recusa = study.refusals.find((row) => row.busId === "solto");
  assert.ok(recusa, "a recusa precisa aparecer nomeada");
  assert.match(recusa.reason, /caminho/);
});

test("rede em malha é recusada em vez de escolher um caminho", () => {
  const meio = { id: "meio", name: "Intermediário", nominalVoltageV: 380, type: "ac-qgbt" };
  const study = calculateRadialShortCircuit(
    [pac, qgbt, meio],
    [
      cable({ id: "a", sourceBusId: "qgbt", targetBusId: "pac" }),
      cable({ id: "b", sourceBusId: "qgbt", targetBusId: "meio" }),
      cable({ id: "c", sourceBusId: "meio", targetBusId: "pac" }),
    ],
    [],
  );
  const recusa = study.refusals.find((row) => row.busId === "qgbt");
  assert.ok(recusa, "com dois caminhos, o modelo tem de recusar");
  assert.match(recusa.reason, /radial|malha/);
});

test("barramento de corrente contínua é recusado", () => {
  const dc = { id: "dc", name: "String 1", nominalVoltageV: 1100, type: "dc-string" };
  const study = calculateRadialShortCircuit([pac, dc], [], []);
  assert.match(
    study.refusals.find((row) => row.busId === "dc").reason,
    /contínua/,
  );
});

test("sem ponto de acoplamento, nada é calculado", () => {
  const study = calculateRadialShortCircuit([qgbt], [], []);
  assert.equal(study.results.length, 0);
  assert.equal(study.refusals.length, 1);
  assert.match(study.refusals[0].reason, /acoplamento/);
});

test("cabo sem impedância utilizável recusa em vez de assumir zero", () => {
  const study = calculateRadialShortCircuit(
    [pac, qgbt],
    [cable({ resistanceOhmsPerKm: Number.NaN })],
    [],
  );
  assert.equal(study.results.length, 1, "o próprio PAC continua calculável");
  assert.match(
    study.refusals.find((row) => row.busId === "qgbt").reason,
    /impedância/,
  );
});

test("o diagnóstico do disjuntor cita a contribuição ausente dos inversores", () => {
  // Um Icc calculado sem a contribuição eletrônica é OTIMISTA. Dizer só "OK"
  // esconderia isso de quem especifica a capacidade de interrupção.
  const study = calculateRadialShortCircuit(
    [pac, qgbt],
    [cable()],
    [
      {
        id: "dj",
        busId: "qgbt",
        kind: "mccb",
        name: "Disjuntor Geral",
        nominalCurrentA: 400,
        breakingCapacityKa: 999,
      },
    ],
  );
  const diagnostico = study.results.find((row) => row.busId === "qgbt")
    .diagnostics[0];
  assert.match(diagnostico, /\[OK\]/);
  assert.match(diagnostico, /invers/);
});

test("capacidade de interrupção ausente não vira aprovação", () => {
  const study = calculateRadialShortCircuit(
    [pac, qgbt],
    [cable()],
    [
      {
        id: "dj",
        busId: "qgbt",
        kind: "mccb",
        name: "Sem dado",
        nominalCurrentA: 400,
        breakingCapacityKa: 0,
      },
    ],
  );
  const diagnostico = study.results[0].diagnostics.concat(
    study.results[1]?.diagnostics ?? [],
  );
  assert.ok(
    diagnostico.some((line) => line.startsWith("[SEM DADO]")),
    `esperava recusa de comparação, veio ${JSON.stringify(diagnostico)}`,
  );
});

test("o estudo carrega suas limitações declaradas", () => {
  const study = calculateRadialShortCircuit([pac, qgbt], [cable()], []);
  assert.equal(study.limitations, SHORT_CIRCUIT_LIMITATIONS);
  assert.ok(SHORT_CIRCUIT_LIMITATIONS.length >= 5);
  // A ausência da contribuição dos inversores é a limitação que mais importa
  // para quem dimensiona proteção, e precisa estar dita.
  assert.ok(
    SHORT_CIRCUIT_LIMITATIONS.some((item) => /invers/i.test(item)),
    "a contribuição dos inversores tem de estar declarada",
  );
});

/**
 * Transformador: sem ele, o lado de baixa continua recusado. Com ele, entra
 * pela IEC 60909 em base do secundário — Z = (ukr/100)·U²/S, R = Pkr·U²/S²,
 * X = √(Z²−R²) — somado à impedância da fonte referida pela relação de
 * espiras ao quadrado.
 */

const pacAlta = {
  id: "pac",
  name: "PAC",
  nominalVoltageV: 13800,
  type: "ac-pac",
};
const qgbtBaixa = {
  id: "qgbt",
  name: "QGBT",
  nominalVoltageV: 380,
  type: "ac-qgbt",
};
const trafo = {
  id: "t1",
  manufacturer: "Genérico",
  model: "500 kVA seco",
  nominalPowerKva: 500,
  primaryVoltageV: 13800,
  secondaryVoltageV: 380,
  noLoadLossKw: 1.2,
  fullLoadLossKw: 5.5,
  shortCircuitVoltagePercent: 6,
};
const cabo = (o = {}) => ({ ...cable(), sourceBusId: "qgbt", targetBusId: "pac", ...o });

test("sem transformador, o lado de baixa continua recusado", () => {
  const study = calculateRadialShortCircuit([pacAlta, qgbtBaixa], [cabo()], []);
  const recusa = study.refusals.find((row) => row.busId === "qgbt");
  assert.ok(recusa, "sem trafo o barramento de baixa não pode ser calculado");
  assert.match(recusa.reason, /transformador/);
});

test("com transformador, o curto em baixa é calculado e bate com a conta", () => {
  // Cabo de comprimento nulo isola a impedância do trafo mais a da fonte.
  const study = calculateRadialShortCircuit(
    [pacAlta, qgbtBaixa],
    [cabo({ lengthMeters: 0 })],
    [],
    250,
    trafo,
  );
  const qgbt = study.results.find((row) => row.busId === "qgbt");
  assert.ok(qgbt, "o QGBT precisa sair calculado");

  // Conta à mão, tudo em base de 380 V:
  //   Z_trafo = 0,06 · 380² / 500.000 = 0,017328 Ω
  //   R_trafo = 5500 · 380² / 500.000² = 0,0031768 Ω
  //   Z_fonte(13,8kV) = 1,05 · 13800² / 250e6 = 0,800 Ω  →  ×(380/13800)² ≈ 6,07e-4
  const zTrafo = (0.06 * 380 * 380) / 500_000;
  const rTrafo = (5500 * 380 * 380) / 500_000 ** 2;
  const xTrafo = Math.sqrt(zTrafo ** 2 - rTrafo ** 2);
  const zFonte = (1.05 * 13800 * 13800) / 250e6;
  const razao = (380 / 13800) ** 2;
  const r = zFonte * 0.0995 * razao + rTrafo;
  const x = zFonte * 0.995 * razao + xTrafo;
  const esperadoKa = (1.05 * 380) / (Math.sqrt(3) * Math.hypot(r, x)) / 1000;

  assert.ok(
    Math.abs(qgbt.initialSymmetricalShortCircuitKa - esperadoKa) < 1e-9,
    `esperava ${esperadoKa.toFixed(4)} kA, veio ${qgbt.initialSymmetricalShortCircuitKa.toFixed(4)}`,
  );
  // Ordem de grandeza física: 500 kVA a 6 % dá cerca de 12 kA no secundário.
  assert.ok(
    qgbt.initialSymmetricalShortCircuitKa > 8 &&
      qgbt.initialSymmetricalShortCircuitKa < 16,
    `${qgbt.initialSymmetricalShortCircuitKa.toFixed(2)} kA fora da faixa física`,
  );
});

test("impedância maior do transformador reduz o curto", () => {
  const curto = (percent) =>
    calculateRadialShortCircuit(
      [pacAlta, qgbtBaixa],
      [cabo({ lengthMeters: 0 })],
      [],
      250,
      { ...trafo, shortCircuitVoltagePercent: percent },
    ).results.find((row) => row.busId === "qgbt").initialSymmetricalShortCircuitKa;
  assert.ok(curto(4) > curto(6), "4 % tem de dar mais corrente que 6 %");
  assert.ok(curto(6) > curto(8));
});

test("transformador de tensão incompatível é recusado, não adaptado", () => {
  const study = calculateRadialShortCircuit(
    [pacAlta, qgbtBaixa],
    [cabo()],
    [],
    250,
    { ...trafo, secondaryVoltageV: 220 },
  );
  const recusa = study.refusals.find((row) => row.busId === "qgbt");
  assert.ok(recusa);
  assert.match(recusa.reason, /não fecham/);
});

test("perda no cobre incoerente com a impedância recusa em vez de inventar X", () => {
  // Pkr absurdo faz R exceder Z; a raiz de X ficaria negativa.
  const study = calculateRadialShortCircuit(
    [pacAlta, qgbtBaixa],
    [cabo()],
    [],
    250,
    { ...trafo, fullLoadLossKw: 500 },
  );
  assert.match(
    study.refusals.find((row) => row.busId === "qgbt").reason,
    /não fecham|placa/,
  );
});
