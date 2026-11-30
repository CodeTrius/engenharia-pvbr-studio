import assert from "node:assert/strict";
import test from "node:test";

import {
  defaultSimulationConfiguration,
  parseNasaPowerClimate,
  simulationInputFingerprint,
} from "../app/simulation.ts";

const LOCATION = {
  city: "Piracicaba",
  state: "SP",
  latitude: -22.7253,
  longitude: -47.6492,
};

const ELECTRICAL_CONFIGURATION = {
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

function nasaKey(timestamp) {
  return new Date(timestamp)
    .toISOString()
    .slice(0, 13)
    .replaceAll("-", "")
    .replace("T", "");
}

function makeNasaPayload(year, valueFor = () => ({})) {
  const parameters = {
    ALLSKY_SFC_SW_DWN: {},
    ALLSKY_SFC_SW_DNI: {},
    ALLSKY_SFC_SW_DIFF: {},
    T2M: {},
    WS10M: {},
  };
  const start = Date.UTC(year, 0, 1);
  const end = Date.UTC(year + 1, 0, 1);

  for (let timestamp = start; timestamp < end; timestamp += 60 * 60 * 1000) {
    const key = nasaKey(timestamp);
    const values = valueFor({ key, timestamp }) ?? {};
    parameters.ALLSKY_SFC_SW_DWN[key] = values.ghi ?? 0;
    parameters.ALLSKY_SFC_SW_DNI[key] = values.dni ?? 0;
    parameters.ALLSKY_SFC_SW_DIFF[key] = values.dhi ?? 0;
    parameters.T2M[key] = values.temperature ?? 25;
    parameters.WS10M[key] = values.wind ?? 2;
  }

  return {
    header: {
      api: { version: "2.8.0-test" },
      fill_value: -999,
      time_standard: "LST",
    },
    geometry: {
      coordinates: [LOCATION.longitude, LOCATION.latitude, 0],
    },
    properties: { parameter: parameters },
  };
}

function parse(payload, year) {
  return parseNasaPowerClimate(payload, {
    ...LOCATION,
    year,
    retrievedAt: "2026-08-08T12:00:00.000Z",
  });
}

test("normaliza uma resposta NASA POWER anual com 8.760 horas", () => {
  const parsed = parse(makeNasaPayload(2023), 2023);

  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.dataset?.source, "nasa-power");
  assert.equal(parsed.dataset?.records.length, 8760);
  assert.equal(parsed.dataset?.records[0].hour, 0.5);
  assert.equal(parsed.dataset?.records.at(-1).hour, 23.5);
  assert.equal(parsed.dataset?.year, 2023);
  assert.equal(parsed.dataset?.timeStandard, "LST");
  assert.equal(parsed.dataset?.apiVersion, "2.8.0-test");
  assert.equal(parsed.dataset?.retrievedAt, "2026-08-08T12:00:00.000Z");
  assert.match(parsed.dataset?.checksum ?? "", /^[0-9a-f]{8}$/);
  assert.ok(parsed.warnings.some((warning) => warning.includes("TMY")));
});

test("rejeita o fill value -999 em uma variável obrigatória", () => {
  const payload = makeNasaPayload(2023, ({ key }) => ({
    temperature: key === "2023061512" ? -999 : 25,
  }));
  const parsed = parse(payload, 2023);

  assert.equal(parsed.dataset, null);
  assert.ok(
    parsed.errors.some(
      (error) =>
        error.includes("valor ausente") && error.includes("2023061512"),
    ),
  );
  assert.ok(parsed.errors.some((error) => error.includes("8.760")));
});

test("rejeita uma série NASA POWER com lacuna horária", () => {
  const payload = makeNasaPayload(2023);
  delete payload.properties.parameter.ALLSKY_SFC_SW_DWN["2023070100"];
  const parsed = parse(payload, 2023);

  assert.equal(parsed.dataset, null);
  assert.ok(
    parsed.errors.some(
      (error) => error.includes("8.759") && error.includes("8.760"),
    ),
  );
});

test("remove 29 de fevereiro de ano bissexto e mantém 8.760 horas", () => {
  const parsed = parse(makeNasaPayload(2024), 2024);

  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.dataset?.records.length, 8760);
  assert.equal(
    parsed.dataset?.records.some(
      (record) => record.month === 2 && record.dayOfMonth === 29,
    ),
    false,
  );
  assert.ok(
    parsed.warnings.some(
      (warning) => warning.includes("29 de fevereiro") && warning.includes("removido"),
    ),
  );
});

test("checksum e fingerprint mudam quando o conteúdo horário muda", () => {
  const first = parse(makeNasaPayload(2023), 2023).dataset;
  const second = parse(
    makeNasaPayload(2023, ({ key }) => ({
      temperature: key === "2023081014" ? 26 : 25,
    })),
    2023,
  ).dataset;

  assert.ok(first && second);
  assert.notEqual(first.checksum, second.checksum);

  const configuration = defaultSimulationConfiguration(LOCATION.latitude);
  assert.notEqual(
    simulationInputFingerprint(
      first,
      ELECTRICAL_CONFIGURATION,
      configuration,
    ),
    simulationInputFingerprint(
      second,
      ELECTRICAL_CONFIGURATION,
      configuration,
    ),
  );
});
