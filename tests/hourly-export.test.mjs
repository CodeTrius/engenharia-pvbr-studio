import assert from "node:assert/strict";
import test from "node:test";

import {
  findInverter,
  findModule,
  withEquipmentSnapshots,
} from "../app/electrical.ts";
import {
  HOURLY_EXPORT_COLUMNS,
  HOURLY_EXPORT_TIMESTAMP_CONVENTION,
  buildHourlyExport,
} from "../app/hourly-export.ts";
import {
  defaultSimulationConfiguration,
  generateDemonstrationClimate,
  resolveClimateSite,
  runHourlySimulation,
} from "../app/simulation.ts";

const site = resolveClimateSite("Piracicaba", "SP");
const dataset = generateDemonstrationClimate(site);
const electrical = withEquipmentSnapshots(
  {
    moduleId: "pvbr-topcon-580",
    inverterId: "pvbr-string-60",
    modulesPerString: 13,
    totalStrings: 10,
    inverterCount: 1,
    minimumAmbientTemperatureC: -5,
    minimumCellOperatingTemperatureC: 20,
    maximumCellTemperatureC: 70,
    shortCircuitSafetyFactor: 1.25,
  },
  findModule("pvbr-topcon-580"),
  findInverter("pvbr-string-60"),
);

const withTrace = runHourlySimulation(
  dataset,
  electrical,
  defaultSimulationConfiguration(site.latitude),
  undefined,
  undefined,
  undefined,
  { includeHourlyTrace: true },
);
const withoutTrace = runHourlySimulation(
  dataset,
  electrical,
  defaultSimulationConfiguration(site.latitude),
);

test("exporta uma linha por hora com cabeçalho de colunas", () => {
  const { export: output, errors } = buildHourlyExport(withTrace, {
    generatedAt: "2026-01-01T00:00:00.000Z",
  });

  assert.deepEqual(errors, []);
  assert.equal(output.rowCount, 8760);

  const lines = output.csv.trimEnd().split("\n");
  const comments = lines.filter((line) => line.startsWith("#"));
  const header = lines.find((line) => !line.startsWith("#"));
  const dataLines = lines.filter((line) => !line.startsWith("#")).slice(1);

  assert.equal(dataLines.length, 8760);
  assert.ok(comments.length >= 8);
  assert.ok(header.startsWith("Mes;Dia;Dia do ano;Hora (centro)"));
  // As unidades viajam no cabeçalho, não na documentação.
  assert.ok(header.includes("GHI [kWh/m2]"));
});

test("a proveniência viaja dentro do arquivo", () => {
  const { export: output } = buildHourlyExport(withTrace, {
    generatedAt: "2026-01-01T00:00:00.000Z",
  });

  assert.ok(output.csv.includes(withTrace.inputFingerprint));
  assert.ok(output.csv.includes(withTrace.climateChecksum));
  assert.ok(output.csv.includes(withTrace.modelVersion));
  assert.ok(output.csv.includes(HOURLY_EXPORT_TIMESTAMP_CONVENTION));
  // Um CSV que sai do programa não pode se passar por medição.
  assert.match(output.csv, /nao uma medicao/i);
});

test("um resultado sem traço é recusado em vez de gerar arquivo vazio", () => {
  const { export: output, errors } = buildHourlyExport(withoutTrace);

  assert.equal(output, null);
  assert.equal(errors[0].code, "missing-trace");
  assert.match(errors[0].message, /includeHourlyTrace/);
});

test("os totais exportados batem com o resultado da simulação", () => {
  const { export: output } = buildHourlyExport(withTrace, {
    separator: ";",
    decimal: ".",
    decimals: 8,
  });
  const lines = output.csv.trimEnd().split("\n");
  const header = lines.find((line) => !line.startsWith("#")).split(";");
  const index = header.findIndex((name) => name.startsWith("Geracao FV"));
  assert.ok(index > 0);

  let total = 0;
  for (const line of lines.filter((entry) => !entry.startsWith("#")).slice(1)) {
    total += Number(line.split(";")[index]);
  }
  // A exportação não pode divergir do número que o relatório mostra.
  const expected = withTrace.hourlyTrace.reduce(
    (sum, record) => sum + record.pvGenerationKwh,
    0,
  );
  assert.ok(Math.abs(total - expected) / expected < 1e-6);
});

test("o padrão brasileiro usa ponto e vírgula com decimal vírgula", () => {
  const { export: output } = buildHourlyExport(withTrace);
  const firstData = output.csv
    .split("\n")
    .find((line) => !line.startsWith("#") && /^\d/.test(line));

  assert.ok(firstData.includes(";"));
  assert.match(firstData, /\d,\d/);
});

test("vírgula como separador e decimal ao mesmo tempo é recusado", () => {
  const { export: output, errors } = buildHourlyExport(withTrace, {
    separator: ",",
    decimal: ",",
  });

  assert.equal(output, null);
  assert.equal(errors[0].code, "separator-conflict");
});

test("a seleção de colunas preserva a ordem canônica", () => {
  const { export: output } = buildHourlyExport(withTrace, {
    // Informadas fora de ordem de propósito.
    columns: ["pvGenerationKwh", "ghiKwhM2", "effectivePoaKwhM2"],
  });

  assert.deepEqual(
    output.columns.map((column) => column.key),
    ["ghiKwhM2", "effectivePoaKwhM2", "pvGenerationKwh"],
  );

  const semColuna = buildHourlyExport(withTrace, { columns: [] });
  assert.equal(semColuna.export, null);
  assert.equal(semColuna.errors[0].code, "no-columns");
});

test("as marcas por hora são opcionais e binárias", () => {
  const { export: output } = buildHourlyExport(withTrace, {
    columns: ["pvGenerationKwh"],
    includeFlags: true,
    separator: ";",
  });
  const lines = output.csv.split("\n").filter((line) => !line.startsWith("#"));

  assert.ok(lines[0].endsWith("Indisponivel;Tensao limitada;Corrente limitada;Sobretensao"));
  const cells = lines[1].split(";");
  for (const flag of cells.slice(-4)) {
    assert.ok(flag === "0" || flag === "1");
  }
});

test("o catálogo de colunas cobre o encadeamento do recurso à rede", () => {
  const keys = HOURLY_EXPORT_COLUMNS.map((column) => column.key);
  for (const expected of [
    "ghiKwhM2",
    "effectivePoaKwhM2",
    "temperatureAdjustedDcKwh",
    "inverterClippedKwh",
    "netGridEnergyKwh",
  ]) {
    assert.ok(keys.includes(expected), `falta a coluna ${expected}`);
  }
  // Toda coluna declara unidade.
  assert.ok(HOURLY_EXPORT_COLUMNS.every((column) => column.unit.length > 0));
});
