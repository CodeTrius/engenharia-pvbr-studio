import assert from "node:assert/strict";
import test from "node:test";

import {
  compareHourlyReference,
  parseHourlyReferenceCsv,
} from "../app/parity.ts";

function hourlyPvsystFixture({ deltaPercent = 0, days = 365 } = {}) {
  const rows = [
    "Export PVsyst",
    "Date;Time;GlobHor;GlobInc;GlobEff;EArray;EOutInv;E_Grid",
    ";;Wh/m2;Wh/m2;Wh/m2;kWh;kWh;kWh",
  ];
  for (let dayIndex = 0; dayIndex < days; dayIndex += 1) {
    const date = new Date(Date.UTC(2001, 0, 1 + dayIndex));
    const dateLabel = `${String(date.getUTCDate()).padStart(2, "0")}/${String(date.getUTCMonth() + 1).padStart(2, "0")}/2001`;
    for (let hour = 1; hour <= 24; hour += 1) {
      const daylight = hour >= 7 && hour <= 18;
      const factor = 1 + deltaPercent / 100;
      rows.push(`${dateLabel};${String(hour).padStart(2, "0")}:00;${daylight ? 500 : 0};${daylight ? 600 : 0};${daylight ? 570 : 0};${daylight ? (50 * factor).toFixed(3) : 0};${daylight ? (48 * factor).toFixed(3) : 0};${daylight ? (47 * factor).toFixed(3) : 0}`);
    }
  }
  return rows.join("\n");
}

function matchingTrace() {
  return Array.from({ length: 8760 }, (_, hourIndex) => {
    const hour = hourIndex % 24;
    const daylight = hour >= 6 && hour <= 17;
    return {
      hourIndex,
      ghiKwhM2: daylight ? 0.5 : 0,
      poaKwhM2: daylight ? 0.6 : 0,
      effectivePoaKwhM2: daylight ? 0.57 : 0,
      afterDcWiringKwh: daylight ? 50 : 0,
      inverterClippedKwh: daylight ? 48 : 0,
      pvGenerationKwh: daylight ? 47 : 0,
      exportKwh: daylight ? 47 : 0,
      netGridEnergyKwh: daylight ? 47 : 0,
    };
  });
}

test("importa 8.760 horas PVsyst e converte fim da hora e Wh/m²", () => {
  const parsed = parseHourlyReferenceCsv(hourlyPvsystFixture(), {
    source: "pvsyst",
    label: "hourly.csv",
    basis: "pv-generation",
    timestampConvention: "interval-end",
    importedAt: "2026-08-13T00:00:00.000Z",
  });
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.dataset.records.length, 8760);
  assert.equal(parsed.dataset.coveragePercent, 100);
  assert.equal(parsed.dataset.records[0].hourIndex, 0);
  assert.equal(parsed.dataset.records[23].hourIndex, 23);
  assert.equal(parsed.dataset.records[6].values.ghi, 0.5);
  assert.equal(parsed.dataset.records[6].values.grid, 47);
  assert.deepEqual(parsed.dataset.availableStages, ["ghi", "poa", "effective-poa", "dc-array", "ac-inverter", "grid"]);
});

test("rejeita hora duplicada em vez de escolher silenciosamente", () => {
  const parsed = parseHourlyReferenceCsv(
    "Date;Time;E_Grid [kWh]\n01/01/2001;01:00;10\n01/01/2001;01:00;11",
    {
      source: "measured",
      label: "duplicado.csv",
      basis: "export",
      timestampConvention: "interval-end",
    },
  );
  assert.equal(parsed.dataset, null);
  assert.match(parsed.errors[0], /duplicada/i);
});

test("remove 29 de fevereiro de forma explícita e preserva o calendário canônico", () => {
  const parsed = parseHourlyReferenceCsv(
    "Date;Time;E_Grid [kWh]\n28/02/2024;24:00;10\n29/02/2024;01:00;11\n01/03/2024;01:00;12",
    {
      source: "measured",
      label: "bissexto.csv",
      basis: "pv-generation",
      timestampConvention: "interval-end",
    },
  );
  assert.equal(parsed.dataset.records.length, 2);
  assert.ok(parsed.warnings.some((warning) => /29\/02/.test(warning)));
  assert.equal(parsed.dataset.records[1].month, 3);
  assert.equal(parsed.dataset.records[1].day, 1);
});

test("compara por estágio e mantém validação cronológica fora da amostra", () => {
  const parsed = parseHourlyReferenceCsv(hourlyPvsystFixture(), {
    source: "pvsyst",
    label: "caso-controlado.csv",
    basis: "pv-generation",
    timestampConvention: "interval-end",
  });
  const result = compareHourlyReference(matchingTrace(), "input-fixture", parsed.dataset);
  assert.equal(result.verdict, "within-tolerance");
  assert.equal(result.primaryStage, "grid");
  assert.equal(result.stages.length, 6);
  assert.equal(result.stages.find((stage) => stage.stage === "grid").metric.meanBias, 0);
  assert.ok(result.stages.every((stage) => stage.calibrationPartition.count > 0));
  assert.ok(result.stages.every((stage) => stage.validationPartition.count > 0));
});

test("não aprova medição com cobertura horária insuficiente", () => {
  const parsed = parseHourlyReferenceCsv(hourlyPvsystFixture({ days: 2 }), {
    source: "measured",
    label: "dois-dias.csv",
    basis: "pv-generation",
    timestampConvention: "interval-end",
  });
  const result = compareHourlyReference(matchingTrace(), "input-fixture", parsed.dataset);
  assert.equal(result.verdict, "insufficient-data");
  assert.ok(result.coveragePercent < 1);
});
