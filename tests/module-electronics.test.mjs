import assert from "node:assert/strict";
import test from "node:test";

import {
  MODULE_ELECTRONICS_MODEL_VERSION,
  convertModulePower,
  moduleElectronicsLabel,
  validateModuleElectronics,
} from "../app/module-electronics.ts";

const optimizer = {
  kind: "optimizer",
  id: "opt-600",
  manufacturer: "Otimiza BR",
  model: "OB-600",
  maxInputPowerW: 600,
  maxOutputPowerW: 590,
  nominalEfficiencyPercent: 99,
  inputMinVoltageV: 12,
  inputMaxVoltageV: 80,
};

const microinverter = {
  kind: "microinverter",
  id: "micro-500",
  manufacturer: "Micro BR",
  model: "MB-500",
  maxInputPowerW: 620,
  maxOutputPowerW: 500,
  nominalEfficiencyPercent: 96.5,
  inputMinVoltageV: 16,
  inputMaxVoltageV: 60,
};

test("a conversão aplica rendimento e recorta na saída máxima", () => {
  const partial = convertModulePower(optimizer, 300);
  assert.ok(Math.abs(partial.outputPowerW - 297) < 1e-9);
  assert.equal(partial.clippedPowerW, 0);
  assert.equal(partial.inputLimitedPowerW, 0);

  // 600 W × 99% = 594 W, acima da saída máxima de 590 W.
  const clipped = convertModulePower(optimizer, 600);
  assert.equal(clipped.outputPowerW, 590);
  assert.ok(Math.abs(clipped.clippedPowerW - 4) < 1e-9);
});

test("o limite de entrada descarta antes da conversão, não depois", () => {
  const overInput = convertModulePower(microinverter, 700);
  // 700 W chegam, 620 W são admitidos e 80 W são perdidos na entrada.
  assert.equal(overInput.inputLimitedPowerW, 80);
  // 620 × 96,5% = 598,3 W, recortados em 500 W na saída.
  assert.equal(overInput.outputPowerW, 500);
  assert.ok(overInput.clippedPowerW > 98 && overInput.clippedPowerW < 99);
});

test("a curva de rendimento substitui o nominal quando existe", () => {
  const withCurve = {
    ...optimizer,
    efficiencyCurve: [
      { inputPowerFraction: 0.1, efficiencyPercent: 95 },
      { inputPowerFraction: 1, efficiencyPercent: 99.5 },
    ],
  };
  const low = convertModulePower(withCurve, 60);
  const high = convertModulePower(withCurve, 600);

  assert.ok(Math.abs(low.efficiency - 0.95) < 1e-9);
  assert.ok(Math.abs(high.efficiency - 0.995) < 1e-9);
  // Rendimento cresce com a carga: o ponto intermediário fica entre os dois.
  const middle = convertModulePower(withCurve, 330);
  assert.ok(middle.efficiency > low.efficiency && middle.efficiency < high.efficiency);
});

test("potência nula ou inválida não gera saída", () => {
  for (const value of [0, -10, Number.NaN, Number.POSITIVE_INFINITY]) {
    const conversion = convertModulePower(optimizer, value);
    assert.equal(conversion.outputPowerW, 0);
    assert.equal(conversion.efficiency, 0);
  }
});

test("a validação recusa combinações fisicamente impossíveis", () => {
  const tooLow = validateModuleElectronics(optimizer, {
    modulePmaxW: 580,
    moduleVmpV: 8,
    moduleVocV: 50,
    hasCentralInverter: true,
  });
  assert.ok(tooLow.some((issue) => issue.id === "electronics-voltage-low"));

  const tooHigh = validateModuleElectronics(microinverter, {
    modulePmaxW: 580,
    moduleVmpV: 43,
    moduleVocV: 72,
    hasCentralInverter: false,
  });
  assert.ok(tooHigh.some((issue) => issue.id === "electronics-voltage-high"));

  const oversized = validateModuleElectronics(optimizer, {
    modulePmaxW: 700,
    hasCentralInverter: true,
  });
  assert.ok(
    oversized.some((issue) => issue.id === "electronics-module-oversized"),
  );
});

test("o papel de cada topologia em relação ao inversor central é conferido", () => {
  // Otimizador é conversor CC-CC: sem inversor central não fecha a conversão.
  const orphanOptimizer = validateModuleElectronics(optimizer, {
    modulePmaxW: 580,
    hasCentralInverter: false,
  });
  assert.ok(
    orphanOptimizer.some(
      (issue) =>
        issue.id === "electronics-optimizer-without-inverter" &&
        issue.severity === "error",
    ),
  );

  // Microinversor já entrega alternada: o inversor central fica sem função.
  const redundant = validateModuleElectronics(microinverter, {
    modulePmaxW: 580,
    hasCentralInverter: true,
  });
  assert.ok(
    redundant.some(
      (issue) =>
        issue.id === "electronics-microinverter-with-inverter" &&
        issue.severity === "warning",
    ),
  );
});

test("os rótulos distinguem as duas topologias", () => {
  assert.match(moduleElectronicsLabel("optimizer"), /CC-CC/);
  assert.match(moduleElectronicsLabel("microinverter"), /CC-CA/);
  assert.equal(MODULE_ELECTRONICS_MODEL_VERSION, "PVBR Module Electronics 0.1");
});
