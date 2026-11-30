import assert from "node:assert/strict";
import test from "node:test";

import {
  arrayOperatingPoint,
  findInverter,
  findModule,
  moduleIvSolution,
  sharedMpptOperatingPoint,
} from "../app/electrical.ts";

const oneDiodeModule = {
  ...findModule("pvbr-topcon-580"),
  id: "shared-mppt-csi",
  cellsInSeries: 72,
  oneDiode: {
    model: "crystalline-silicon",
    seriesResistanceOhm: 0.2,
    shuntResistanceRefOhm: 900,
    shuntResistanceZeroOhm: 4000,
    shuntExponent: 5.5,
    diodeQualityFactor: 1.2,
    photocurrentRefA: 14.2,
    saturationCurrentRefA: 1.1e-9,
    energyGapEv: 1.121,
    temperatureCoefficientDiodeQualityPercentC: 0,
  },
};

const inverter = findInverter("pvbr-string-60");
const MODULES_PER_STRING = 13;

const at = (irradianceWm2, cellTemperatureC = 25) =>
  moduleIvSolution(oneDiodeModule, irradianceWm2, cellTemperatureC);

test("uma orientação só reproduz o resolvedor de orientação única", () => {
  const solution = at(900);
  const shared = sharedMpptOperatingPoint(
    [{ solution, strings: 2 }],
    inverter,
    MODULES_PER_STRING,
  );
  const single = arrayOperatingPoint(
    solution,
    inverter,
    MODULES_PER_STRING,
    2,
  );

  assert.equal(shared.status, single.status);
  // Os dois resolvedores rodam buscas independentes sobre a mesma curva, então
  // a coordenada de tensão difere pela tolerância de convergência. A potência
  // concorda muito melhor que a tensão porque a curva é plana no máximo — a
  // mesma assinatura observada na comparação com o pvlib.
  const relative = (mine, theirs) => Math.abs(mine - theirs) / theirs;
  assert.ok(
    relative(shared.stringVoltageV, single.stringVoltageV) < 1e-4,
    `tensão: ${shared.stringVoltageV} vs ${single.stringVoltageV}`,
  );
  assert.ok(relative(shared.mpptCurrentA, single.mpptCurrentA) < 1e-4);
  assert.ok(
    relative(
      shared.stringVoltageV * shared.mpptCurrentA,
      single.stringVoltageV * single.mpptCurrentA,
    ) < 1e-9,
  );
  assert.ok(Math.abs(shared.ratio - single.ratio) < 1e-6);
  // Sem mistura não há custo de mistura.
  assert.ok(Math.abs(shared.orientationMismatchRatio - 1) < 1e-9);
});

test("orientações idênticas em paralelo não custam nada", () => {
  const solution = at(900);
  const shared = sharedMpptOperatingPoint(
    [
      { solution, strings: 1 },
      { solution, strings: 1 },
    ],
    inverter,
    MODULES_PER_STRING,
  );

  assert.ok(Math.abs(shared.orientationMismatchRatio - 1) < 1e-6);
  assert.equal(shared.groupCount, 2);
});

test("misturar orientações na mesma entrada custa energia", () => {
  // Duas águas do telhado: uma a pleno sol, outra bem menos iluminada.
  const bright = at(950);
  const dim = at(350);
  const shared = sharedMpptOperatingPoint(
    [
      { solution: bright, strings: 1 },
      { solution: dim, strings: 1 },
    ],
    inverter,
    MODULES_PER_STRING,
  );

  assert.ok(
    shared.orientationMismatchRatio < 1,
    "forçar tensão comum precisa custar algo",
  );
  // A perda é real mas não catastrófica quando ambas produzem.
  assert.ok(shared.orientationMismatchRatio > 0.9);

  // E o conjunto entrega menos que a soma dos MPPs independentes.
  const independentW =
    MODULES_PER_STRING * (bright.mppPowerW + dim.mppPowerW);
  const realizedW = shared.stringVoltageV * shared.mpptCurrentA;
  assert.ok(realizedW < independentW);
});

test("quanto mais distintas as orientações, maior o custo", () => {
  const reference = at(950);
  const cost = (irradiance) =>
    sharedMpptOperatingPoint(
      [
        { solution: reference, strings: 1 },
        { solution: at(irradiance), strings: 1 },
      ],
      inverter,
      MODULES_PER_STRING,
    ).orientationMismatchRatio;

  const almostEqual = cost(900);
  const different = cost(500);
  const veryDifferent = cost(150);

  assert.ok(almostEqual > different);
  assert.ok(different > veryDifferent);
});

test("as restrições do inversor continuam valendo sobre a curva combinada", () => {
  const narrow = { ...inverter, mpptMinVoltageV: 600 };
  const shared = sharedMpptOperatingPoint(
    [
      { solution: at(900), strings: 1 },
      { solution: at(600), strings: 1 },
    ],
    narrow,
    MODULES_PER_STRING,
  );
  assert.equal(shared.status, "clamped-voltage-low");
  assert.ok(Math.abs(shared.stringVoltageV - 600) < 1e-6);

  const currentLimited = { ...inverter, maxInputCurrentPerMpptA: 10 };
  const clamped = sharedMpptOperatingPoint(
    [
      { solution: at(950), strings: 2 },
      { solution: at(900), strings: 2 },
    ],
    currentLimited,
    MODULES_PER_STRING,
  );
  assert.equal(clamped.status, "clamped-current");
  assert.ok(clamped.mpptCurrentA <= 10 + 1e-6);
});

test("sobretensão bloqueia antes de qualquer otimização", () => {
  const shared = sharedMpptOperatingPoint(
    [
      { solution: at(900), strings: 1 },
      { solution: at(400), strings: 1 },
    ],
    inverter,
    30,
  );
  assert.equal(shared.status, "blocked-overvoltage");
  assert.equal(shared.ratio, 0);
});

test("entradas incoerentes devolvem nulo em vez de número inventado", () => {
  assert.equal(sharedMpptOperatingPoint([], inverter, 13), null);
  assert.equal(
    sharedMpptOperatingPoint([{ solution: at(900), strings: 0 }], inverter, 13),
    null,
  );
  assert.equal(
    sharedMpptOperatingPoint([{ solution: at(900), strings: 1 }], inverter, 0),
    null,
  );
});

test("o custo da mistura responde à temperatura, não à irradiância", () => {
  // O Vmp do silício varia pouco com a irradiância (logaritmicamente) e muito
  // com a temperatura. Um modelo que apenas somasse correntes não capturaria
  // essa assimetria, então ela é fixada aqui.
  const mix = (a, b) =>
    1 -
    sharedMpptOperatingPoint(
      [
        { solution: a, strings: 1 },
        { solution: b, strings: 1 },
      ],
      inverter,
      MODULES_PER_STRING,
    ).orientationMismatchRatio;

  const byIrradiance = mix(at(800, 25), at(300, 25));
  const byTemperature = mix(at(800, 25), at(800, 65));

  assert.ok(
    byTemperature > byIrradiance * 5,
    `temperatura ${byTemperature} deveria dominar sobre irradiância ${byIrradiance}`,
  );
  // E cresce monotonicamente com a diferença térmica.
  assert.ok(mix(at(800, 25), at(800, 65)) > mix(at(800, 25), at(800, 45)));
  assert.ok(mix(at(800, 25), at(800, 45)) > mix(at(800, 25), at(800, 35)));
});
