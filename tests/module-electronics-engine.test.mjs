import assert from "node:assert/strict";
import test from "node:test";

import {
  findInverter,
  findModule,
  withEquipmentSnapshots,
} from "../app/electrical.ts";
import {
  defaultSimulationConfiguration,
  generateDemonstrationClimate,
  resolveClimateSite,
  runHourlySimulation,
} from "../app/simulation.ts";

const site = resolveClimateSite("Piracicaba", "SP");
const dataset = generateDemonstrationClimate(site);

const baseElectrical = {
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

const optimizer = {
  kind: "optimizer",
  id: "opt-600",
  manufacturer: "Otimiza BR",
  model: "OB-600",
  maxInputPowerW: 700,
  maxOutputPowerW: 700,
  // Rendimento unitário isola o efeito de remover mismatch e janela MPPT.
  nominalEfficiencyPercent: 100,
};

const microinverter = {
  kind: "microinverter",
  id: "micro-600",
  manufacturer: "Micro BR",
  model: "MB-600",
  maxInputPowerW: 700,
  maxOutputPowerW: 700,
  nominalEfficiencyPercent: 100,
};

function run(overrides = {}) {
  const electrical = withEquipmentSnapshots(
    { ...baseElectrical, ...overrides },
    findModule("pvbr-topcon-580"),
    findInverter("pvbr-string-60"),
  );
  const result = runHourlySimulation(
    dataset,
    electrical,
    defaultSimulationConfiguration(site.latitude),
  );
  const loss = (id) => result.losses.find((entry) => entry.id === id);
  return { result, loss };
}

test("o otimizador remove exatamente a perda de mismatch", () => {
  const plain = run();
  const withOptimizer = run({ moduleElectronics: optimizer });

  const plainMismatch = plain.loss("mismatch");
  const optimizerMismatch = withOptimizer.loss("mismatch");

  assert.ok(plainMismatch.energyKwh > 0, "o caso base precisa pagar mismatch");
  assert.equal(optimizerMismatch.energyKwh, 0);
  // A etapa permanece no diagrama, com perda nula, em vez de sumir.
  assert.ok(optimizerMismatch, "a etapa de mismatch não pode desaparecer");
  assert.ok(
    withOptimizer.result.annualEnergyKwh > plain.result.annualEnergyKwh,
  );
});

test("a janela MPPT deixa de ser aplicada com eletrônica por módulo", () => {
  const withOptimizer = run({ moduleElectronics: optimizer });

  assert.equal(withOptimizer.result.mpptVoltageClampedHours, 0);
  assert.equal(withOptimizer.result.mpptCurrentClampedHours, 0);
  assert.equal(withOptimizer.result.moduleElectronicsKind, "optimizer");
  assert.ok(withOptimizer.result.moduleElectronicsModelVersion);
});

test("a conversão por módulo aparece como etapa própria e custa energia", () => {
  const lossy = run({
    moduleElectronics: { ...optimizer, nominalEfficiencyPercent: 95 },
  });
  const stage = lossy.loss("module-electronics");

  assert.ok(stage, "a etapa precisa existir no diagrama");
  assert.ok(stage.energyKwh > 0);
  assert.match(stage.label, /Otimizadores/);
  assert.ok(Math.abs(lossy.result.energyBalanceResidualKwh) < 1e-6);
});

test("o microinversor dispensa o inversor central", () => {
  const withMicro = run({ moduleElectronics: microinverter });
  const inverterStage = withMicro.loss("inverter");

  assert.equal(withMicro.result.moduleElectronicsKind, "microinverter");
  // Sem inversor central não há conversão a cobrar nessa etapa.
  assert.equal(inverterStage.energyKwh, 0);
  assert.match(inverterStage.label, /dispensado pelo microinversor/i);
  assert.ok(Math.abs(withMicro.result.energyBalanceResidualKwh) < 1e-6);
});

test("o resultado declara as neutralizações em vez de aplicá-las em silêncio", () => {
  const withOptimizer = run({ moduleElectronics: optimizer });

  assert.ok(
    withOptimizer.result.warnings.some((warning) =>
      /NÃO são aplicados/.test(warning),
    ),
    "o relatório precisa dizer que mismatch e janela MPPT foram neutralizados",
  );
  assert.ok(
    withOptimizer.result.warnings.some((warning) =>
      /próprio ponto de máxima potência/i.test(warning),
    ),
  );
});

test("sem eletrônica nada muda no comportamento anterior", () => {
  const plain = run();

  assert.equal(plain.result.moduleElectronicsKind, null);
  assert.equal(plain.result.moduleElectronicsModelVersion, null);
  assert.equal(plain.loss("module-electronics").energyKwh, 0);
  assert.match(plain.loss("module-electronics").label, /não aplicada/i);
  assert.ok(plain.loss("mismatch").energyKwh > 0);
  assert.ok(Math.abs(plain.result.energyBalanceResidualKwh) < 1e-6);
});
