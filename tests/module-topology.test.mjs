import assert from "node:assert/strict";
import test from "node:test";

import { findModule, moduleIvSolution } from "../app/electrical.ts";
import { buildModuleVoltageSampler } from "../app/module-layout.ts";

const moduleSpec = {
  ...findModule("pvbr-topcon-580"),
  id: "topologia-csi",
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

/** Seis substrings: as três primeiras são a metade de cima. */
const substringsFrom = (factors) =>
  factors.map((factor) => ({
    solution: moduleIvSolution(moduleSpec, 950 * factor, 45),
  }));

const options = (topology, substringsPerBypassDiode = 1) => ({
  topology,
  substringsPerBypassDiode,
  bypassForwardVoltageV: 0.5,
});

/** Potência máxima do módulo, varrendo a corrente. */
function peakPower(sampler) {
  let best = 0;
  const samples = 400;
  for (let index = 1; index <= samples; index += 1) {
    const currentA = (sampler.maxCurrentA * index) / samples;
    best = Math.max(best, currentA * sampler.voltageAtCurrent(currentA));
  }
  return best;
}

test("sem sombra as duas topologias entregam praticamente o mesmo", () => {
  const clear = substringsFrom([1, 1, 1, 1, 1, 1]);
  const full = peakPower(buildModuleVoltageSampler(clear, options("full-cell")));
  const half = peakPower(buildModuleVoltageSampler(clear, options("half-cut")));

  assert.ok(full > 0 && half > 0);
  assert.ok(
    Math.abs(full - half) / full < 0.02,
    `cheio ${full.toFixed(1)} contra meio ${half.toFixed(1)}`,
  );
});

test("half-cut tolera melhor a sombra na borda inferior", () => {
  // Sombra da fileira da frente: atinge só a metade de baixo do módulo.
  const bottomShaded = substringsFrom([1, 1, 1, 0.15, 0.15, 0.15]);
  const full = peakPower(
    buildModuleVoltageSampler(bottomShaded, options("full-cell")),
  );
  const half = peakPower(
    buildModuleVoltageSampler(bottomShaded, options("half-cut")),
  );

  assert.ok(
    half > full * 1.1,
    `half-cut ${half.toFixed(1)} deveria superar o cheio ${full.toFixed(1)}`,
  );

  // A vantagem aqui vem só da ligação em paralelo. O salto muito maior que se
  // observa em campo depende da GEOMETRIA das substrings: num módulo retrato
  // de célula inteira elas correm no sentido do comprimento, e a sombra
  // horizontal atravessa todas, derrubando o módulo inteiro. Este modelo
  // ainda representa as substrings como faixas horizontais nas duas
  // topologias, então subestima a diferença. Fechar isso exige o mapa de
  // células, que continua declarado como pendente.
  assert.ok(half / full < 1.6, "a vantagem modelada não deve ser exagerada");
});

test("sombra que atinge as duas metades anula a vantagem", () => {
  // Sombra vertical, de um poste: pega uma substring de cada metade.
  const verticalShade = substringsFrom([0.15, 1, 1, 0.15, 1, 1]);
  const full = peakPower(
    buildModuleVoltageSampler(verticalShade, options("full-cell")),
  );
  const half = peakPower(
    buildModuleVoltageSampler(verticalShade, options("half-cut")),
  );

  // As duas topologias sofrem de forma parecida quando a sombra é vertical.
  assert.ok(
    Math.abs(half - full) / Math.max(half, full) < 0.25,
    `half ${half.toFixed(1)} contra cheio ${full.toFixed(1)}`,
  );
});

test("diodo compartilhado aumenta a perda por sombra", () => {
  const oneShaded = substringsFrom([1, 1, 1, 1, 1, 0.15]);
  const perSubstring = peakPower(
    buildModuleVoltageSampler(oneShaded, options("full-cell", 1)),
  );
  const shared = peakPower(
    buildModuleVoltageSampler(oneShaded, options("full-cell", 3)),
  );

  // Com um diodo cobrindo três substrings, sombrear uma derruba as três.
  assert.ok(
    shared < perSubstring,
    `compartilhado ${shared.toFixed(1)} deveria perder mais que ${perSubstring.toFixed(1)}`,
  );
});

test("a curva do módulo é monotônica decrescente em corrente", () => {
  const shaded = substringsFrom([1, 1, 0.4, 1, 1, 0.4]);
  for (const topology of ["full-cell", "half-cut"]) {
    const sampler = buildModuleVoltageSampler(shaded, options(topology));
    let previous = sampler.voltageAtCurrent(0);
    for (let index = 1; index <= 40; index += 1) {
      const currentA = (sampler.maxCurrentA * index) / 40;
      const voltageV = sampler.voltageAtCurrent(currentA);
      assert.ok(
        voltageV <= previous + 1e-6,
        `${topology} cresce em ${currentA.toFixed(2)} A`,
      );
      previous = voltageV;
    }
  }
});

test("as duas metades em paralelo devolvem a corrente do módulo inteiro", () => {
  const clear = substringsFrom([1, 1, 1, 1, 1, 1]);
  const full = buildModuleVoltageSampler(clear, options("full-cell"));
  const half = buildModuleVoltageSampler(clear, options("half-cut"));

  // As células são cortadas ao meio: cada metade conduz metade da corrente com
  // a tensão inteira. Somadas em paralelo, reproduzem o módulo de célula
  // inteira — que é o esperado, já que a potência do produto é a mesma.
  assert.ok(
    Math.abs(half.maxCurrentA - full.maxCurrentA) / full.maxCurrentA < 0.01,
    `${half.maxCurrentA} contra ${full.maxCurrentA}`,
  );
});

test("um módulo com uma substring só cai no caminho série", () => {
  const single = substringsFrom([1]);
  const asHalf = buildModuleVoltageSampler(single, options("half-cut"));
  const asFull = buildModuleVoltageSampler(single, options("full-cell"));

  // Sem duas metades para paralelar, as topologias coincidem.
  assert.ok(
    Math.abs(asHalf.maxCurrentA - asFull.maxCurrentA) < 1e-9,
  );
});

test("ARev/BRev prolonga o ramo sombreado antes do clamp e RDiode inclina o bypass", () => {
  const oneCellPerSubstring = substringsFrom([1, 1, 1, 1, 1, 0.95]);
  const shadedSolution = oneCellPerSubstring.at(-1).solution;
  const currentBeforeClampA = shadedSolution.parameters.photocurrentA + 0.01;
  const reverseCharacteristic = {
    aRevQuadraticCoefficientAperV2: 1.1,
    quadraticCoefficientAperV2: 1.1,
    coefficientSource: "ARev",
    bypassDiodeResistanceOhm: 0,
    bypassDiodeForwardVoltageV: 0.7,
  };
  const immediate = buildModuleVoltageSampler(
    oneCellPerSubstring,
    { ...options("full-cell"), bypassForwardVoltageV: 0.7 },
  );
  const quadratic = buildModuleVoltageSampler(oneCellPerSubstring, {
    ...options("full-cell"),
    cellsInSeries: 6,
    reverseCharacteristic,
  });

  assert.ok(
    quadratic.voltageAtCurrent(currentBeforeClampA) >
      immediate.voltageAtCurrent(currentBeforeClampA) + 0.05,
  );

  const currentOnBypassA = shadedSolution.parameters.photocurrentA + 0.5;
  const resistiveBypass = buildModuleVoltageSampler(oneCellPerSubstring, {
    ...options("full-cell"),
    cellsInSeries: 6,
    reverseCharacteristic: {
      ...reverseCharacteristic,
      bypassDiodeResistanceOhm: 0.05,
    },
  });
  assert.ok(
    resistiveBypass.voltageAtCurrent(currentOnBypassA) <
      quadratic.voltageAtCurrent(currentOnBypassA),
  );
});
