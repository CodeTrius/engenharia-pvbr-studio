import assert from "node:assert/strict";
import test from "node:test";

import {
  inmetRadiationKjM2ToAverageWm2,
  parseInmetCsv,
  parseInmetIntervalEndUtc,
} from "../app/inmet.ts";

const HEADER = [
  "Data Medicao",
  "Hora UTC",
  "RADIACAO GLOBAL (Kj/m²)",
  "TEMPERATURA DO AR - BULBO SECO, HORARIA (°C)",
  "VENTO, VELOCIDADE HORARIA (m/s)",
  "",
].join(";");

const METADATA = [
  "REGIAO:;SE",
  "UF:;SP",
  "ESTACAO:;SAO PAULO - MIRANTE",
  "CODIGO (WMO):;A701",
  "LATITUDE:;-23,496294",
  "LONGITUDE:;-46,619944",
  "ALTITUDE:;785,64",
  "DATA DE FUNDACAO:;25/07/2006",
];

function twoDigits(value) {
  return String(value).padStart(2, "0");
}

function rowAt(timestamp, values = {}) {
  const date = new Date(timestamp);
  return [
    `${date.getUTCFullYear()}-${twoDigits(date.getUTCMonth() + 1)}-${twoDigits(date.getUTCDate())}`,
    `${twoDigits(date.getUTCHours())}00 UTC`,
    values.radiation ?? "360,0",
    values.temperature ?? "25,0",
    values.wind ?? "2,0",
    "",
  ].join(";");
}

function annualCsv(year, editRows = (rows) => rows) {
  const rows = [];
  const start = Date.UTC(year, 0, 1);
  const end = Date.UTC(year + 1, 0, 1);
  for (let timestamp = start; timestamp < end; timestamp += 60 * 60 * 1000) {
    rows.push(rowAt(timestamp));
  }
  return [...METADATA, HEADER, ...editRows(rows)].join("\n");
}

test("converte kJ/m² horários em W/m² médios sem arredondamento oculto", () => {
  assert.equal(inmetRadiationKjM2ToAverageWm2(3600), 1000);
  assert.equal(inmetRadiationKjM2ToAverageWm2(1.8), 0.5);
});

test("interpreta DATA + HORA UTC como fim do intervalo e desloca ao centro -30 min", () => {
  assert.equal(
    parseInmetIntervalEndUtc("2023-01-01", "0000 UTC"),
    "2023-01-01T00:00:00.000Z",
  );
  assert.equal(
    parseInmetIntervalEndUtc("31/12/2023", "2400 UTC"),
    "2024-01-01T00:00:00.000Z",
  );
  assert.equal(parseInmetIntervalEndUtc("31/02/2023", "0100 UTC"), null);
  assert.equal(parseInmetIntervalEndUtc("2023-01-01", "01:30"), null);

  const text = [
    ...METADATA,
    HEADER,
    "2023-01-01;0000 UTC;3600,0;25,5;2,3;",
    "2023-01-01;0100 UTC;1800,0;24,5;1,3;",
  ].join("\n");
  const result = parseInmetCsv(text, {
    fileName: "INMET_SE_SP_A701_01-01-2023_A_31-12-2023.CSV",
    parsedAt: "2026-08-08T12:00:00.000Z",
  });

  assert.deepEqual(result.errors, []);
  assert.ok(result.dataset);
  assert.equal(result.dataset.source, "inmet-upload");
  assert.equal(result.dataset.year, 2023);
  assert.equal(result.dataset.timeStandard, "UTC");
  assert.equal(result.dataset.records.length, 2);
  assert.equal(result.dataset.records[0].intervalEndUtc, "2023-01-01T00:00:00.000Z");
  assert.equal(result.dataset.records[0].timestampUtc, "2022-12-31T23:30:00.000Z");
  assert.equal(result.dataset.records[0].year, 2022);
  assert.equal(result.dataset.records[0].month, 12);
  assert.equal(result.dataset.records[0].dayOfMonth, 31);
  assert.equal(result.dataset.records[0].hour, 23.5);
  assert.equal(result.dataset.records[0].ghiWm2, 1000);
  assert.equal(result.dataset.records[0].tempAirC, 25.5);
  assert.equal(result.dataset.records[0].windSpeedMs, 2.3);
  assert.equal(result.dataset.records[0].dniWm2, null);
  assert.equal(result.dataset.records[0].dhiWm2, null);
  assert.equal(result.dataset.records[1].timestampUtc, "2023-01-01T00:30:00.000Z");
  assert.equal(result.dataset.records[1].ghiWm2, 500);
  assert.equal(result.dataset.quality.missingIntervalCount, 8758);
  assert.equal(result.dataset.quality.recordCount, 2);
  assert.equal(result.dataset.annualGhiKwhM2, null);
  assert.match(result.dataset.checksum, /^[0-9a-f]{8}$/u);
  assert.equal(result.dataset.provenance.parsedAt, "2026-08-08T12:00:00.000Z");
  assert.match(result.dataset.provenance.componentPolicy, /not derived/u);
  assert.ok(result.warnings.some((warning) => warning.includes("30 minutos")));
  assert.ok(result.warnings.some((warning) => warning.includes("não foram inferidas")));
  assert.ok(result.warnings.some((warning) => warning.includes("não foi completada")));
});

test("preserva metadados oficiais e números com vírgula decimal", () => {
  const result = parseInmetCsv(
    [...METADATA, HEADER, "2023-01-01;0000 UTC;0,0;21,4;3,2;"].join("\n"),
  );

  assert.ok(result.dataset);
  assert.deepEqual(result.dataset.station, {
    region: "SE",
    state: "SP",
    stationName: "SAO PAULO - MIRANTE",
    wmoCode: "A701",
    latitude: -23.496294,
    longitude: -46.619944,
    altitudeM: 785.64,
    foundationDate: "25/07/2006",
    extra: {
      regiao: "SE",
      uf: "SP",
      estacao: "SAO PAULO - MIRANTE",
      "codigo wmo": "A701",
      latitude: "-23,496294",
      longitude: "-46,619944",
      altitude: "785,64",
      "data de fundacao": "25/07/2006",
    },
  });
  assert.equal(result.dataset.label, "INMET · A701 · 2023");
});

test("reconhece cabeçalho português que já chegou com mojibake comum", () => {
  const mojibakeHeader = [
    "Data Medicao",
    "Hora UTC",
    "RADIAÃ‡ÃƒO GLOBAL (Kj/mÂ²)",
    "TEMPERATURA DO AR - BULBO SECO, HORARIA (Â°C)",
    "VENTO, VELOCIDADE HORARIA (m/s)",
    "",
  ].join(";");
  const result = parseInmetCsv(
    ["ESTAÃ‡ÃƒO:;BRASILIA", "CODIGO (WMO):;A001", mojibakeHeader, "2023-01-01;0000 UTC;36,0;20,0;1,0;"].join("\n"),
  );

  assert.deepEqual(result.errors, []);
  assert.equal(result.dataset?.station.stationName, "BRASILIA");
  assert.equal(result.dataset?.records[0].ghiWm2, 10);
  assert.equal(
    result.dataset?.provenance.originalColumns.globalRadiation,
    "RADIAÇÃO GLOBAL (Kj/m²)",
  );
});

test("aceita um ano comum completo e calcula resumo somente com 8.760 horas", () => {
  const result = parseInmetCsv(annualCsv(2023));

  assert.deepEqual(result.errors, []);
  assert.ok(result.dataset);
  assert.equal(result.dataset.records.length, 8760);
  assert.equal(result.dataset.quality.expectedHours, 8760);
  assert.equal(result.dataset.quality.uniqueTimestampCount, 8760);
  assert.equal(result.dataset.quality.annualUniqueTimestampCount, 8760);
  assert.equal(result.dataset.quality.missingIntervalCount, 0);
  assert.equal(result.dataset.quality.completenessPercent, 100);
  assert.equal(result.dataset.quality.duplicateCount, 0);
  assert.ok(Math.abs(result.dataset.observedGhiKwhM2 - 876) < 1e-9);
  assert.ok(Math.abs(result.dataset.annualGhiKwhM2 - 876) < 1e-9);
  assert.equal(result.dataset.meanTemperatureC, 25);
  assert.equal(result.dataset.meanWindSpeedMs, 2);
});

test("não preenche lacuna, mantém duplicata detectável e não mascara valor ausente", () => {
  const missingEnd = "2023-01-01T10:00:00.000Z";
  const result = parseInmetCsv(
    annualCsv(2023, (rows) => {
      const edited = [...rows];
      edited.splice(10, 1);
      edited.splice(12, 0, rows[11]);
      edited[20] = rowAt(Date.UTC(2023, 0, 1, 20), {
        radiation: "-9999",
        temperature: "",
        wind: "////",
      });
      return edited;
    }),
  );

  assert.ok(result.dataset);
  assert.equal(result.dataset.records.length, 8760);
  assert.equal(result.dataset.quality.uniqueTimestampCount, 8759);
  assert.equal(result.dataset.quality.duplicateCount, 1);
  assert.equal(result.dataset.quality.missingIntervalCount, 1);
  assert.deepEqual(result.dataset.quality.missingIntervalEndUtc, [missingEnd]);
  assert.equal(result.dataset.quality.missingGhiCount, 1);
  assert.equal(result.dataset.quality.missingTemperatureCount, 1);
  assert.equal(result.dataset.quality.missingWindCount, 1);
  assert.equal(result.dataset.annualGhiKwhM2, null);
  assert.equal(
    result.dataset.records.some((record) => record.intervalEndUtc === missingEnd),
    false,
  );
  assert.equal(
    result.dataset.records.filter(
      (record) => record.intervalEndUtc === "2023-01-01T11:00:00.000Z",
    ).length,
    2,
  );
  assert.ok(result.warnings.some((warning) => warning.includes("duplicado")));
  assert.ok(result.warnings.some((warning) => warning.includes("Valores ausentes")));
});

test("mantém 29 de fevereiro e exige 8.784 horas em ano bissexto", () => {
  const result = parseInmetCsv(annualCsv(2024));

  assert.ok(result.dataset);
  assert.equal(result.dataset.records.length, 8784);
  assert.equal(result.dataset.quality.isLeapYear, true);
  assert.equal(result.dataset.quality.expectedHours, 8784);
  assert.equal(result.dataset.quality.leapDayRecordCount, 24);
  assert.equal(result.dataset.quality.missingIntervalCount, 0);
  assert.ok(Math.abs(result.dataset.annualGhiKwhM2 - 878.4) < 1e-9);
  assert.ok(
    result.warnings.some(
      (warning) => warning.includes("8.784") && warning.includes("foi mantido"),
    ),
  );
});

test("sinaliza faixas implausíveis sem alterar o dado original", () => {
  const result = parseInmetCsv(
    [...METADATA, HEADER, "2023-01-01;0000 UTC;-36,0;80,0;-1,0;", "2023-01-01;0100 UTC;7200,0;20,0;2,0;"].join("\n"),
  );

  assert.ok(result.dataset);
  assert.equal(result.dataset.records[0].ghiWm2, -10);
  assert.equal(result.dataset.records[1].ghiWm2, 2000);
  assert.equal(result.dataset.quality.negativeGhiCount, 1);
  assert.equal(result.dataset.quality.implausibleGhiCount, 1);
  assert.equal(result.dataset.quality.implausibleTemperatureCount, 1);
  assert.equal(result.dataset.quality.implausibleWindCount, 1);
  assert.ok(result.warnings.some((warning) => warning.includes("Controle de faixa")));
});

test("falha de forma explícita para unidade ou cabeçalho incompatível", () => {
  const wrongUnit = HEADER.replace("(Kj/m²)", "(W/m²)");
  const unitResult = parseInmetCsv(
    [...METADATA, wrongUnit, "2023-01-01;0000 UTC;100,0;20,0;2,0;"].join("\n"),
  );
  assert.equal(unitResult.dataset, null);
  assert.ok(unitResult.errors.some((error) => error.includes("kJ/m²")));

  const invalidResult = parseInmetCsv("REGIAO:;SE\nUF:;SP\nsem;cabecalho");
  assert.equal(invalidResult.dataset, null);
  assert.ok(invalidResult.errors.some((error) => error.includes("Cabeçalho INMET")));
});

test("checksum é determinístico e muda quando a medição muda", () => {
  const first = parseInmetCsv(
    [...METADATA, HEADER, "2023-01-01;0000 UTC;360,0;20,0;2,0;"].join("\n"),
  ).dataset;
  const same = parseInmetCsv(
    [...METADATA, HEADER, "2023-01-01;0000 UTC;360,0;20,0;2,0;"].join("\n"),
  ).dataset;
  const changed = parseInmetCsv(
    [...METADATA, HEADER, "2023-01-01;0000 UTC;363,6;20,0;2,0;"].join("\n"),
  ).dataset;

  assert.ok(first && same && changed);
  assert.equal(first.checksum, same.checksum);
  assert.notEqual(first.checksum, changed.checksum);
});
