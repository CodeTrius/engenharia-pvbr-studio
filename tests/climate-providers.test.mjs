import assert from "node:assert/strict";
import test from "node:test";

import {
  parsePvgisClimate,
  parsePvgisHistoricalYears,
} from "../app/pvgis.ts";
import { parseSondaCsv } from "../app/sonda.ts";

function isoHour(index) {
  const date = new Date(Date.UTC(2023, 0, 1, index));
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  const hour = String(date.getUTCHours()).padStart(2, "0");
  return { year, month, day, hour };
}

function pvgisPayload(ghiOffset = 0) {
  return {
    inputs: {
      location: { latitude: -9.39, longitude: -40.5, elevation: 370 },
      meteo_data: {
        radiation_db: "PVGIS-SARAH3",
        meteo_db: "ERA5",
        year_min: 2005,
        year_max: 2023,
        use_horizon: true,
        horizon_db: "DEM-calculated",
      },
    },
    outputs: {
      tmy_hourly: Array.from({ length: 8760 }, (_, index) => {
        const time = isoHour(index);
        return {
          time: `${time.year}${time.month}${time.day}:${time.hour}00`,
          T2m: 25,
          RH: 50,
          "G(h)": index === 100 ? 500 + ghiOffset : 0,
          "Gb(n)": index === 100 ? 600 : 0,
          "Gd(h)": index === 100 ? 100 : 0,
          "IR(h)": 300,
          WS10m: 2,
          WD10m: 90,
          SP: 1000,
        };
      }),
    },
  };
}

test("PVGIS 5.3 preserva UTC e cria checksum a partir do conteúdo", () => {
  const options = {
    city: "Petrolina",
    state: "PE",
    latitude: -9.39,
    longitude: -40.5,
    retrievedAt: "2026-01-01T00:00:00.000Z",
  };
  const first = parsePvgisClimate(pvgisPayload(), options);
  const changed = parsePvgisClimate(pvgisPayload(1), options);

  assert.ok(first.dataset);
  assert.ok(changed.dataset);
  assert.equal(first.dataset.records.length, 8760);
  assert.equal(first.dataset.timeStandard, "UTC");
  assert.equal(first.dataset.timeZone, 0);
  assert.equal(first.dataset.apiVersion, "5.3");
  assert.notEqual(first.dataset.checksum, changed.dataset.checksum);
});

test("PVGIS histórico preserva o ano observado e não se apresenta como TMY", () => {
  const payload = pvgisPayload();
  payload.outputs.hourly = payload.outputs.tmy_hourly.map((row, index) => ({
    time: `${row.time.slice(0, -2)}10`,
    T2m: row.T2m,
    WS10m: row.WS10m,
    "Gb(i)": index === 112 ? 400 : 0,
    "Gd(i)": index === 112 ? 100 : 0,
    "Gr(i)": 0,
  }));
  delete payload.outputs.tmy_hourly;
  const parsed = parsePvgisClimate(payload, {
    city: "Petrolina",
    state: "PE",
    latitude: -9.39,
    longitude: -40.5,
    year: 2023,
    product: "historical",
  });

  assert.ok(parsed.dataset);
  assert.equal(parsed.dataset.year, 2023);
  assert.match(parsed.dataset.label, /histórico 2023/u);
  assert.equal(parsed.dataset.records[112].ghiWm2, 500);
  assert.ok(parsed.dataset.records[112].dniWm2 > 400);
  assert.ok(parsed.dataset.warnings.some((warning) => /DNI foi derivado/u.test(warning)));
  assert.ok(parsed.dataset.warnings.some((warning) => /não é um TMY/u.test(warning)));
  assert.ok(parsed.dataset.warnings.every((warning) => !/típico composto/u.test(warning)));
});
test("PVGIS rejeita componente horário ausente em vez de preencher", () => {
  const payload = pvgisPayload();
  delete payload.outputs.tmy_hourly[10].WS10m;
  const parsed = parsePvgisClimate(payload, {
    city: "Petrolina",
    state: "PE",
    latitude: -9.39,
    longitude: -40.5,
  });
  assert.equal(parsed.dataset, null);
  assert.match(parsed.errors.join(" "), /obrigatório ausente/i);
});

function sondaCsv({ missingIndex = -1, ghiOffset = 0 } = {}) {
  const rows = ["timestamp,Glo_Avg,Dir_Avg,Dif_Avg,Tar_Avg,WS_Avg"];
  for (let index = 0; index < 8760; index += 1) {
    if (index === missingIndex) continue;
    const time = isoHour(index);
    const ghi = index === 100 ? 500 + ghiOffset : 0;
    rows.push(
      `${time.year}-${time.month}-${time.day} ${time.hour}:00,${ghi},${ghi ? 600 : 0},${ghi ? 100 : 0},25,2`,
    );
  }
  return rows.join("\n");
}

test("SONDA horário exige 8.760 medições e usa coordenadas explícitas", () => {
  const options = {
    fileName: "petrolina.csv",
    parsedAt: "2026-01-01T00:00:00.000Z",
    latitude: -9.39,
    longitude: -40.5,
    stationName: "Petrolina",
  };
  const first = parseSondaCsv(sondaCsv(), options);
  const changed = parseSondaCsv(sondaCsv({ ghiOffset: 1 }), options);
  const incomplete = parseSondaCsv(sondaCsv({ missingIndex: 20 }), options);

  assert.ok(first.dataset);
  assert.ok(changed.dataset);
  assert.equal(first.dataset.records.length, 8760);
  assert.equal(first.dataset.latitude, options.latitude);
  assert.equal(first.dataset.longitude, options.longitude);
  assert.equal(first.dataset.timeStandard, "UTC");
  assert.notEqual(first.dataset.checksum, changed.dataset.checksum);
  assert.equal(incomplete.dataset, null);
  assert.match(incomplete.errors.join(" "), /lacuna|8\.760/i);
});
function pvgisHistoricalRows(year) {
  const hours = (year % 4 === 0 ? 366 : 365) * 24;
  return Array.from({ length: hours }, (_, index) => {
    const date = new Date(Date.UTC(year, 0, 1, index));
    const month = String(date.getUTCMonth() + 1).padStart(2, "0");
    const day = String(date.getUTCDate()).padStart(2, "0");
    const hour = String(date.getUTCHours()).padStart(2, "0");
    const daylight = date.getUTCHours() === 12;
    return {
      time: `${year}${month}${day}:${hour}10`,
      T2m: 25,
      WS10m: 2,
      "G(i)": daylight ? 400 : 0,
      "Gb(i)": daylight ? 300 : 0,
      "Gd(i)": daylight ? 100 : 0,
      "Gr(i)": 0,
    };
  });
}

test("PVGIS multi-ano separa anos civis e normaliza ano bissexto para 8.760 horas", () => {
  const payload = {
    inputs: pvgisPayload().inputs,
    outputs: {
      hourly: [
        ...pvgisHistoricalRows(2023),
        ...pvgisHistoricalRows(2024),
      ],
    },
  };
  const parsed = parsePvgisHistoricalYears(payload, {
    city: "Petrolina",
    state: "PE",
    latitude: -9.39,
    longitude: -40.5,
    startYear: 2023,
    endYear: 2024,
  });

  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(parsed.excludedYears, []);
  assert.deepEqual(parsed.datasets.map((dataset) => dataset.year), [2023, 2024]);
  assert.ok(parsed.datasets.every((dataset) => dataset.records.length === 8760));
});

test("PVGIS multi-ano exclui somente o ano incompleto e preserva o motivo", () => {
  const rows2024 = pvgisHistoricalRows(2024);
  rows2024.splice(100, 1);
  const parsed = parsePvgisHistoricalYears(
    {
      inputs: pvgisPayload().inputs,
      outputs: {
        hourly: [...pvgisHistoricalRows(2023), ...rows2024],
      },
    },
    {
      city: "Petrolina",
      state: "PE",
      latitude: -9.39,
      longitude: -40.5,
      startYear: 2023,
      endYear: 2024,
    },
  );

  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(parsed.datasets.map((dataset) => dataset.year), [2023]);
  assert.equal(parsed.excludedYears.length, 1);
  assert.equal(parsed.excludedYears[0].year, 2024);
  assert.match(parsed.excludedYears[0].reason, /8\.759|8\.760/u);
});
