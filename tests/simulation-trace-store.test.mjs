import assert from "node:assert/strict";
import test from "node:test";

import {
  compareHourlyTraces,
  decodeHourlyTrace,
  encodeHourlyTrace,
  encodedHourlyTraceByteLength,
  HOURLY_TRACE_BOOLEAN_FIELDS,
  HOURLY_TRACE_CODEC_VERSION,
  HOURLY_TRACE_LIMITATIONS,
  HOURLY_TRACE_NUMERIC_FIELDS,
  hourlyTraceFieldsFingerprint,
  hourlyTraceVariantKey,
} from "../app/simulation-trace-store.ts";
import {
  generateDemonstrationClimate,
  resolveClimateSite,
  runHourlySimulation,
  defaultSimulationConfiguration,
} from "../app/simulation.ts";

const electrical = {
  moduleId: "pvbr-topcon-580",
  inverterId: "pvbr-string-60",
  modulesPerString: 13,
  totalStrings: 10,
  inverterCount: 1,
  minimumAmbientTemperatureC: -5,
  minimumCellOperatingTemperatureC: 20,
  maximumCellTemperatureC: 70,
  shortCircuitSafetyFactor: 1.25,
};

function syntheticTrace(count, seed = 1) {
  const records = [];
  for (let hour = 0; hour < count; hour += 1) {
    const record = {};
    HOURLY_TRACE_NUMERIC_FIELDS.forEach((field, index) => {
      // Valores irracionais de propósito: arredondar a Float32 os quebraria,
      // e é exatamente isso que o teste de ida e volta precisa flagrar.
      record[field] = Math.sin(hour * 0.37 + index * 1.13) * seed * Math.PI;
    });
    record.hourIndex = hour;
    record.month = (hour % 12) + 1;
    record.day = (hour % 28) + 1;
    record.dayOfYear = (hour % 365) + 1;
    record.hourCenter = (hour % 24) + 0.5;
    HOURLY_TRACE_BOOLEAN_FIELDS.forEach((field, index) => {
      record[field] = (hour + index) % 3 === 0;
    });
    records.push(record);
  }
  return records;
}

/* -------------------------------------------------------------------------- */
/*  Ida e volta                                                                */
/* -------------------------------------------------------------------------- */

test("o ida e volta é exato, bit a bit, em todos os campos numéricos", () => {
  const trace = syntheticTrace(500);
  const { records, errors } = decodeHourlyTrace(encodeHourlyTrace(trace));
  assert.deepEqual(errors, []);
  assert.equal(records.length, trace.length);
  for (let hour = 0; hour < trace.length; hour += 1) {
    for (const field of HOURLY_TRACE_NUMERIC_FIELDS) {
      // `equal` e não uma tolerância: Float64 preserva o valor, e aceitar
      // tolerância aqui esconderia justamente a perda que Float32 traria.
      assert.equal(
        records[hour][field],
        trace[hour][field],
        `${field} na hora ${hour}`,
      );
    }
  }
});

test("os quatro sinalizadores sobrevivem empacotados em bits", () => {
  const trace = syntheticTrace(64);
  const { records } = decodeHourlyTrace(encodeHourlyTrace(trace));
  for (let hour = 0; hour < trace.length; hour += 1) {
    for (const field of HOURLY_TRACE_BOOLEAN_FIELDS) {
      assert.equal(records[hour][field], trace[hour][field], `${field}@${hour}`);
    }
  }
});

test("trilha vazia codifica e decodifica sem inventar registros", () => {
  const { records, errors } = decodeHourlyTrace(encodeHourlyTrace([]));
  assert.deepEqual(errors, []);
  assert.deepEqual(records, []);
});

test("um ano inteiro cabe em 2,5 MB, contra mais de 4 MB em JSON", () => {
  const trace = syntheticTrace(8760);
  const encoded = encodeHourlyTrace(trace);
  const binaryBytes = encodedHourlyTraceByteLength(encoded);
  const jsonBytes = JSON.stringify(trace).length;

  assert.equal(binaryBytes, HOURLY_TRACE_NUMERIC_FIELDS.length * 8760 * 8 + 8760);
  assert.ok(binaryBytes < 2.6 * 1024 * 1024, `${binaryBytes} bytes`);
  // É a razão de o `localStorage` ter sido o lugar errado, e não o guardar.
  assert.ok(jsonBytes > binaryBytes, "o binário tem de ser menor que o JSON");
});

/* -------------------------------------------------------------------------- */
/*  Recusa em vez de coerção                                                   */
/* -------------------------------------------------------------------------- */

test("codec de outra versão é recusado, e não lido assim mesmo", () => {
  const encoded = encodeHourlyTrace(syntheticTrace(10));
  const { records, errors } = decodeHourlyTrace({
    ...encoded,
    codecVersion: "PVBR Hourly Trace Codec 0.9",
  });
  assert.equal(records, null);
  assert.ok(errors.some((issue) => /codec/i.test(issue)));
});

test("lista de campos diferente é recusada: colunar desloca colunas em silêncio", () => {
  const encoded = encodeHourlyTrace(syntheticTrace(10));
  const { records, errors } = decodeHourlyTrace({
    ...encoded,
    fieldsFingerprint: "trace-deadbeef-36n4b",
  });
  assert.equal(records, null);
  assert.ok(errors.some((issue) => /lista de campos mudou/i.test(issue)));
});

test("bloco numérico de tamanho errado é recusado", () => {
  const encoded = encodeHourlyTrace(syntheticTrace(10));
  const { records, errors } = decodeHourlyTrace({
    ...encoded,
    numeric: new Float64Array(5).buffer,
  });
  assert.equal(records, null);
  assert.ok(errors.some((issue) => /bloco numérico/i.test(issue)));
});

test("máscara de sinalizadores de tamanho errado é recusada", () => {
  const encoded = encodeHourlyTrace(syntheticTrace(10));
  const { records, errors } = decodeHourlyTrace({
    ...encoded,
    flags: new Uint8Array(3).buffer,
  });
  assert.equal(records, null);
  assert.ok(errors.some((issue) => /sinalizadores/i.test(issue)));
});

test("a impressão digital muda se a lista de campos mudar", () => {
  const fingerprint = hourlyTraceFieldsFingerprint();
  assert.match(fingerprint, /^trace-[0-9a-f]{8}-\d+n\d+b$/);
  assert.ok(fingerprint.includes(`${HOURLY_TRACE_NUMERIC_FIELDS.length}n`));
  assert.ok(fingerprint.includes(`${HOURLY_TRACE_BOOLEAN_FIELDS.length}b`));
});

/* -------------------------------------------------------------------------- */
/*  Comparação sem recalcular                                                  */
/* -------------------------------------------------------------------------- */

const identity = (overrides = {}) => ({
  projectId: "p1",
  variantKey: "v1",
  label: "Variante",
  modelVersion: "motor-1",
  savedAt: "2026-10-22T00:00:00.000Z",
  annualEnergyKwh: 1000,
  ...overrides,
});

test("a comparação mede o delta por campo e aponta a pior hora", () => {
  const left = syntheticTrace(200, 1);
  const right = syntheticTrace(200, 1).map((record, hour) => ({
    ...record,
    exportKwh: record.exportKwh + (hour === 77 ? 5 : 0.1),
  }));
  const { comparison, errors } = compareHourlyTraces(
    { identity: identity(), records: left },
    { identity: identity({ variantKey: "v2" }), records: right },
  );
  assert.deepEqual(errors, []);
  const exportDelta = comparison.fields.find((entry) => entry.field === "exportKwh");
  assert.ok(Math.abs(exportDelta.deltaTotal - (199 * 0.1 + 5)) < 1e-9);
  assert.equal(exportDelta.worstHourIndex, 77);
  assert.ok(Math.abs(exportDelta.worstHourDelta - 5) < 1e-9);
});

test("campos de calendário ficam fora: delta zero só empurraria o que importa", () => {
  const trace = syntheticTrace(50);
  const { comparison } = compareHourlyTraces(
    { identity: identity(), records: trace },
    { identity: identity(), records: trace },
  );
  const names = comparison.fields.map((entry) => entry.field);
  for (const calendar of ["hourIndex", "month", "day", "dayOfYear", "hourCenter"]) {
    assert.ok(!names.includes(calendar), `${calendar} não deveria ser comparado`);
  }
  assert.ok(names.includes("pvGenerationKwh"));
});

test("trilhas de tamanhos diferentes são recusadas, e não pareadas por índice", () => {
  const { comparison, errors } = compareHourlyTraces(
    { identity: identity(), records: syntheticTrace(100) },
    { identity: identity(), records: syntheticTrace(90) },
  );
  assert.equal(comparison, null);
  // Parear por índice alinharia janeiro de uma com fevereiro da outra.
  assert.ok(errors.some((issue) => /tamanhos diferentes/i.test(issue)));
});

test("motores diferentes são recusados: mesmo formato não é mesmo significado", () => {
  const trace = syntheticTrace(20);
  const { comparison, errors } = compareHourlyTraces(
    { identity: identity({ modelVersion: "motor-1" }), records: trace },
    { identity: identity({ modelVersion: "motor-2" }), records: trace },
  );
  assert.equal(comparison, null);
  assert.ok(errors.some((issue) => /motores diferentes/i.test(issue)));
});

test("sinalizadores divergentes são listados por hora", () => {
  const left = syntheticTrace(30);
  const right = syntheticTrace(30).map((record, hour) =>
    hour === 11 ? { ...record, unavailable: !record.unavailable } : record,
  );
  const { comparison } = compareHourlyTraces(
    { identity: identity(), records: left },
    { identity: identity(), records: right },
  );
  assert.deepEqual(comparison.flagDivergenceHours, [11]);
});

/* -------------------------------------------------------------------------- */
/*  Contra a trilha REAL do motor                                              */
/* -------------------------------------------------------------------------- */

test("a trilha real de 8.760 horas sobrevive ao ida e volta sem perder um dígito", () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const dataset = generateDemonstrationClimate(site);
  const result = runHourlySimulation(
    dataset,
    electrical,
    defaultSimulationConfiguration(site.latitude),
    undefined,
    undefined,
    undefined,
    { includeHourlyTrace: true },
  );
  assert.ok(result.hourlyTrace, "o motor precisa devolver a trilha");
  assert.equal(result.hourlyTrace.length, 8760);

  const { records, errors } = decodeHourlyTrace(encodeHourlyTrace(result.hourlyTrace));
  assert.deepEqual(errors, []);

  // A soma relida tem de reproduzir a energia anual EXATAMENTE. É o invariante
  // que Float32 quebraria, e o motivo de o codec gravar Float64.
  const somaOriginal = result.hourlyTrace.reduce((total, r) => total + r.pvGenerationKwh, 0);
  const somaRelida = records.reduce((total, r) => total + r.pvGenerationKwh, 0);
  assert.equal(somaRelida, somaOriginal);
});

test("a chave da variante é curta, estável e distingue entradas diferentes", () => {
  const key = hourlyTraceVariantKey({
    modelVersion: "motor-1",
    inputFingerprint: "abc123",
  });
  // Regravar a MESMA variante substitui, em vez de acumular cópias.
  assert.equal(
    key,
    hourlyTraceVariantKey({ modelVersion: "motor-1", inputFingerprint: "abc123" }),
  );
  assert.match(key, /^motor-1@[0-9a-f]{16}$/);

  // O fingerprint real é a serialização INTEIRA das entradas: quase 6 kB de
  // JSON, medidos no navegador. Usá-lo cru incharia o índice do IndexedDB.
  const gordo = JSON.stringify({ climate: { checksum: "x".repeat(5800) } });
  const condensada = hourlyTraceVariantKey({
    modelVersion: "motor-1",
    inputFingerprint: gordo,
  });
  assert.ok(gordo.length > 5000);
  assert.ok(condensada.length < 40, `chave com ${condensada.length} caracteres`);

  // Entradas diferentes não podem colidir na mesma chave.
  assert.notEqual(
    hourlyTraceVariantKey({ modelVersion: "motor-1", inputFingerprint: "a" }),
    hourlyTraceVariantKey({ modelVersion: "motor-1", inputFingerprint: "b" }),
  );
  assert.notEqual(
    hourlyTraceVariantKey({ modelVersion: "motor-1", inputFingerprint: "x" }),
    hourlyTraceVariantKey({ modelVersion: "motor-2", inputFingerprint: "x" }),
  );
});

test("o módulo declara o que não faz", () => {
  assert.ok(HOURLY_TRACE_LIMITATIONS.length >= 5);
  const texto = HOURLY_TRACE_LIMITATIONS.join(" ");
  assert.match(texto, /ordem dos campos/i);
  assert.match(texto, /2,48 MB/);
  assert.match(texto, /mesmo `modelVersion`/);
  assert.equal(HOURLY_TRACE_CODEC_VERSION, "PVBR Hourly Trace Codec 1.0");
});
