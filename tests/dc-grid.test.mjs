import assert from "node:assert/strict";
import test from "node:test";

import {
  DC_GRID_MODEL_VERSION,
  resolveDcGridStep,
  runDcGridHourly,
  validateDcGrid,
} from "../app/dc-grid.ts";

/** Trólebus em 750 V, conversor de 100 kW com rendimento unitário. */
const trolleybus = {
  nominalBusVoltageV: 750,
  minimumBusVoltageV: 600,
  maximumBusVoltageV: 900,
  converterRatingKw: 100,
  converterEfficiencyPercent: 100,
  receptivity: "non-receptive",
};

test("numa rede a diodo a injeção não passa da demanda instantânea", () => {
  // Linha movimentada: absorve tudo.
  const busy = resolveDcGridStep(trolleybus, {
    availableDcKw: 80,
    tractionDemandKw: 200,
    busVoltageV: 750,
  });
  assert.equal(busy.deliveredKw, 80);
  assert.equal(busy.curtailedKw, 0);
  assert.equal(busy.limitedBy, "none");

  // Linha quase vazia: o excedente não tem para onde ir.
  const quiet = resolveDcGridStep(trolleybus, {
    availableDcKw: 80,
    tractionDemandKw: 15,
    busVoltageV: 750,
  });
  assert.equal(quiet.deliveredKw, 15);
  assert.equal(quiet.curtailedKw, 65);
  assert.equal(quiet.limitedBy, "network-receptivity");

  // Linha parada: nada é aproveitado, por mais sol que haja.
  const empty = resolveDcGridStep(trolleybus, {
    availableDcKw: 80,
    tractionDemandKw: 0,
    busVoltageV: 750,
  });
  assert.equal(empty.deliveredKw, 0);
  assert.equal(empty.curtailedKw, 80);
});

test("subestação reversível aproveita o excedente que a rede a diodo corta", () => {
  const reversible = { ...trolleybus, receptivity: "reversible" };
  const step = {
    availableDcKw: 80,
    tractionDemandKw: 15,
    busVoltageV: 750,
  };

  const diode = resolveDcGridStep(trolleybus, step);
  const reverse = resolveDcGridStep(reversible, step);

  assert.equal(diode.deliveredKw, 15);
  assert.equal(reverse.deliveredKw, 80);
  assert.equal(reverse.curtailedKw, 0);
});

test("armazenamento amplia a absorção até a potência declarada", () => {
  const withStorage = {
    ...trolleybus,
    receptivity: "storage-backed",
    storageAbsorptionKw: 40,
  };
  const step = {
    availableDcKw: 80,
    tractionDemandKw: 15,
    busVoltageV: 750,
  };
  const outcome = resolveDcGridStep(withStorage, step);

  // 15 kW vão para os veículos e 40 kW para o armazenamento.
  assert.equal(outcome.deliveredKw, 55);
  assert.equal(outcome.storedKw, 40);
  assert.equal(outcome.curtailedKw, 25);
});

test("fora da faixa de tensão o barramento recusa a injeção", () => {
  const low = resolveDcGridStep(trolleybus, {
    availableDcKw: 50,
    tractionDemandKw: 200,
    busVoltageV: 550,
  });
  const high = resolveDcGridStep(trolleybus, {
    availableDcKw: 50,
    tractionDemandKw: 200,
    busVoltageV: 950,
  });

  for (const outcome of [low, high]) {
    assert.equal(outcome.deliveredKw, 0);
    assert.equal(outcome.curtailedKw, 50);
    assert.equal(outcome.limitedBy, "bus-voltage");
  }
});

test("o conversor limita antes da rede e a perda aparece separada", () => {
  const lossy = { ...trolleybus, converterEfficiencyPercent: 95 };
  const outcome = resolveDcGridStep(lossy, {
    availableDcKw: 130,
    tractionDemandKw: 500,
    busVoltageV: 750,
  });

  // 100 kW admitidos, 30 kW recusados na entrada, 5 kW de perda na conversão.
  assert.ok(Math.abs(outcome.deliveredKw - 95) < 1e-9);
  assert.ok(Math.abs(outcome.converterLossKw - 5) < 1e-9);
  assert.ok(Math.abs(outcome.curtailedKw - 30) < 1e-9);
  assert.equal(outcome.limitedBy, "converter-rating");
});

test("frenagem regenerativa não cria demanda para absorver geração", () => {
  // Demanda negativa: veículo devolvendo energia. Não há consumo a atender.
  const outcome = resolveDcGridStep(trolleybus, {
    availableDcKw: 60,
    tractionDemandKw: -30,
    busVoltageV: 750,
  });

  assert.equal(outcome.deliveredKw, 0);
  assert.equal(outcome.curtailedKw, 60);
});

test("o aproveitamento depende da coincidência com o tráfego", () => {
  // Mesma geração, mesmo total consumido; muda só o horário do pico.
  const generation = [0, 20, 60, 90, 90, 60, 20, 0];
  const daytimePeak = [0, 30, 80, 120, 120, 80, 30, 0];
  const nightPeak = [120, 80, 20, 10, 10, 20, 80, 120];

  const build = (demand) =>
    generation.map((availableDcKw, index) => ({
      availableDcKw,
      tractionDemandKw: demand[index],
      busVoltageV: 750,
    }));

  const coincident = runDcGridHourly(trolleybus, build(daytimePeak));
  const misaligned = runDcGridHourly(trolleybus, build(nightPeak));

  assert.ok(Math.abs(coincident.utilisationFraction - 1) < 1e-9);
  assert.ok(misaligned.utilisationFraction < 0.6);
  assert.ok(misaligned.curtailedHours > 0);
  assert.equal(coincident.curtailedHours, 0);
});

test("o balanço fecha: entregue mais cortado mais perda igual ao disponível", () => {
  const configuration = { ...trolleybus, converterEfficiencyPercent: 96 };
  const steps = [
    { availableDcKw: 40, tractionDemandKw: 100, busVoltageV: 750 },
    { availableDcKw: 90, tractionDemandKw: 20, busVoltageV: 750 },
    { availableDcKw: 130, tractionDemandKw: 400, busVoltageV: 750 },
    { availableDcKw: 50, tractionDemandKw: 100, busVoltageV: 500 },
  ];
  const result = runDcGridHourly(configuration, steps);

  const total =
    result.deliveredKwh + result.curtailedKwh + result.converterLossKwh;
  assert.ok(
    Math.abs(total - result.availableKwh) < 1e-9,
    `${total} contra ${result.availableKwh}`,
  );
  assert.equal(result.voltageBlockedHours, 1);
});

test("a validação recusa configurações incoerentes", () => {
  assert.ok(
    validateDcGrid({ ...trolleybus, minimumBusVoltageV: 900, maximumBusVoltageV: 600 }).some(
      (issue) => issue.id === "dc-grid-voltage-band",
    ),
  );
  assert.ok(
    validateDcGrid({ ...trolleybus, nominalBusVoltageV: 1500 }).some(
      (issue) => issue.id === "dc-grid-nominal-outside-band",
    ),
  );
  assert.ok(
    validateDcGrid({ ...trolleybus, receptivity: "storage-backed" }).some(
      (issue) => issue.id === "dc-grid-storage-missing",
    ),
  );
  // Reversibilidade é premissa forte e merece confirmação explícita.
  assert.ok(
    validateDcGrid({ ...trolleybus, receptivity: "reversible" }).some(
      (issue) =>
        issue.id === "dc-grid-reversible-assumption" &&
        issue.severity === "warning",
    ),
  );
  assert.deepEqual(validateDcGrid(trolleybus), []);
});

test("o resultado avisa que o passo horário subestima o corte", () => {
  const result = runDcGridHourly(trolleybus, [
    { availableDcKw: 80, tractionDemandKw: 10, busVoltageV: 750 },
  ]);

  assert.equal(result.modelVersion, DC_GRID_MODEL_VERSION);
  assert.ok(
    result.warnings.some((warning) =>
      /corte real é MAIOR que o calculado/i.test(warning),
    ),
  );
  assert.ok(
    result.warnings.some((warning) => /sem destino/i.test(warning)),
  );
});
