import assert from "node:assert/strict";
import test from "node:test";

import {
  REPRESENTATIVE_DAYS_OF_YEAR,
  SUN_CHART_VERSION,
  buildSunChart,
  probeShading,
} from "../app/sun-chart.ts";

const piracicaba = { latitude: -22.72, longitude: -47.65, timeZone: -3 };

// Solstícios do hemisfério sul: dia 355 é verão, dia 172 é inverno.
const SUMMER_DAY = 355;
const WINTER_DAY = 172;

test("a carta traz uma trajetória por mês, só acima do horizonte", () => {
  const chart = buildSunChart(piracicaba);

  assert.equal(chart.version, SUN_CHART_VERSION);
  assert.equal(chart.paths.length, REPRESENTATIVE_DAYS_OF_YEAR.length);
  assert.deepEqual(
    chart.paths.map((path) => path.month),
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  );
  for (const path of chart.paths) {
    assert.ok(path.points.length > 0);
    assert.ok(path.points.every((point) => point.elevationDeg > 0));
  }
});

test("o dia é mais longo no verão do que no inverno", () => {
  const chart = buildSunChart(piracicaba, { timeStepMinutes: 5 });
  const dayLength = (dayOfYear) =>
    chart.paths.find((path) => path.dayOfYear === dayOfYear).points.length;

  assert.ok(
    dayLength(SUMMER_DAY) > dayLength(WINTER_DAY),
    "no hemisfério sul dezembro tem dia mais longo que junho",
  );
});

test("o sol sobe mais alto no verão e o pico fica perto do meio-dia", () => {
  const chart = buildSunChart(piracicaba, { timeStepMinutes: 5 });
  const peak = (dayOfYear) =>
    chart.paths
      .find((path) => path.dayOfYear === dayOfYear)
      .points.reduce((best, point) =>
        point.elevationDeg > best.elevationDeg ? point : best,
      );

  const summerPeak = peak(SUMMER_DAY);
  const winterPeak = peak(WINTER_DAY);

  assert.ok(summerPeak.elevationDeg > winterPeak.elevationDeg);
  // A elevação máxima no solstício de verão é ~90 - |lat| + 23,45.
  const expectedSummer = 90 - Math.abs(piracicaba.latitude) + 23.45;
  assert.ok(
    Math.abs(summerPeak.elevationDeg - expectedSummer) < 2,
    `pico de verão ${summerPeak.elevationDeg} contra ${expectedSummer}`,
  );
  assert.ok(summerPeak.hour > 11 && summerPeak.hour < 13.5);
});

test("ao meio-dia o sol fica ao norte no hemisfério sul", () => {
  const chart = buildSunChart(piracicaba, { timeStepMinutes: 5 });
  const winterNoon = chart.paths
    .find((path) => path.dayOfYear === WINTER_DAY)
    .points.reduce((best, point) =>
      point.elevationDeg > best.elevationDeg ? point : best,
    );

  // Azimute de bússola perto de 0° ou 360°.
  const distanceToNorth = Math.min(
    winterNoon.azimuthDeg,
    360 - winterNoon.azimuthDeg,
  );
  assert.ok(distanceToNorth < 10, `azimute ${winterNoon.azimuthDeg}`);
});

test("os laços horários cobrem as horas com sol", () => {
  const chart = buildSunChart(piracicaba);
  const hours = chart.hourLoci.map((locus) => locus.hour);

  assert.ok(hours.includes(12));
  assert.ok(!hours.includes(0));
  assert.ok(!hours.includes(23));
  for (const locus of chart.hourLoci) {
    assert.ok(locus.points.every((point) => point.elevationDeg > 0));
  }
});

test("o perfil de horizonte é amostrado por azimute quando informado", () => {
  const semHorizonte = buildSunChart(piracicaba);
  assert.deepEqual(semHorizonte.horizon, []);

  const comHorizonte = buildSunChart(piracicaba, {
    horizonProfile: [
      { azimuthDeg: 0, elevationDeg: 5 },
      { azimuthDeg: 180, elevationDeg: 15 },
    ],
    azimuthStepDeg: 10,
  });
  assert.equal(comHorizonte.horizon.length, 36);
  assert.ok(comHorizonte.horizon.every((sample) => sample.elevationDeg >= 0));
});

test("sem cena não há silhueta de obstáculos", () => {
  const chart = buildSunChart(piracicaba);
  assert.deepEqual(chart.obstruction, []);
});

test("o teste pontual distingue noite, horizonte e céu livre", () => {
  const night = probeShading({
    ...piracicaba,
    dayOfYear: WINTER_DAY,
    hour: 2,
  });
  assert.equal(night.verdict, "night");
  assert.ok(night.belowHorizon);
  assert.equal(night.nearShadingVisibleFraction, 0);

  const noon = probeShading({
    ...piracicaba,
    dayOfYear: WINTER_DAY,
    hour: 12,
  });
  assert.equal(noon.verdict, "daylight");
  assert.ok(noon.elevationDeg > 0);
  assert.equal(noon.nearShadingVisibleFraction, 1);
});

test("um horizonte alto bloqueia o sol baixo e não o sol alto", () => {
  // Serra a leste: 40° de elevação em todo o entorno.
  const wall = [
    { azimuthDeg: 0, elevationDeg: 40 },
    { azimuthDeg: 180, elevationDeg: 40 },
    { azimuthDeg: 359, elevationDeg: 40 },
  ];
  const earlyMorning = probeShading({
    ...piracicaba,
    dayOfYear: WINTER_DAY,
    hour: 7,
    horizonProfile: wall,
  });
  const noon = probeShading({
    ...piracicaba,
    dayOfYear: SUMMER_DAY,
    hour: 12,
    horizonProfile: wall,
  });

  assert.equal(earlyMorning.verdict, "horizon-shaded");
  assert.ok(earlyMorning.blockedByHorizon);
  assert.equal(earlyMorning.horizonElevationDeg, 40);

  // Ao meio-dia de verão o sol passa bem acima da serra.
  assert.equal(noon.verdict, "daylight");
  assert.ok(noon.elevationDeg > 40);
});

test("noite tem precedência sobre horizonte no veredito", () => {
  const probe = probeShading({
    ...piracicaba,
    dayOfYear: WINTER_DAY,
    hour: 23,
    horizonProfile: [
      { azimuthDeg: 0, elevationDeg: 40 },
      { azimuthDeg: 180, elevationDeg: 40 },
    ],
  });

  // Abaixo do horizonte geométrico o perfil distante é irrelevante.
  assert.equal(probe.verdict, "night");
  assert.ok(probe.belowHorizon);
  assert.equal(probe.blockedByHorizon, false);
});
