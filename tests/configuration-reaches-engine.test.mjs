import assert from "node:assert/strict";
import test from "node:test";

import {
  findInverter,
  findModule,
  withEquipmentSnapshots,
} from "../app/electrical.ts";
import { DEFAULT_PHYSICAL_IAM } from "../app/iam.ts";
import {
  defaultSimulationConfiguration,
  generateDemonstrationClimate,
  resolveClimateSite,
  runHourlySimulation,
  simulationInputFingerprint,
} from "../app/simulation.ts";

/**
 * Uma escolha da interface que não chega ao motor é o pior tipo de defeito
 * deste programa: o campo responde, o resultado muda de lugar nenhum, e o
 * projetista acredita ter simulado o que escolheu.
 *
 * Estes testes cobrem o caminho inteiro de duas escolhas — o modelo de IAM e a
 * eletrônica por módulo — do campo até a energia anual, o fingerprint e o
 * relatório. Já aconteceu neste projeto de um módulo existir, calcular certo e
 * não ser alcançável; aqui isso quebra a suíte.
 */

const site = resolveClimateSite("Piracicaba", "SP");
const dataset = generateDemonstrationClimate(site);
const moduleSpec = findModule("pvbr-topcon-580");
const inverterSpec = findInverter("pvbr-string-60");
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
const electrical = withEquipmentSnapshots(
  baseElectrical,
  moduleSpec,
  inverterSpec,
);
const configuration = defaultSimulationConfiguration(site.latitude);

const lossPercent = (result, id) =>
  result.losses.find((loss) => loss.id === id)?.percentOfReference ?? 0;

test("trocar o modelo de IAM muda a energia, o fingerprint e o relatório", () => {
  const physical = { ...configuration, iamModel: DEFAULT_PHYSICAL_IAM };

  const ashraeRun = runHourlySimulation(dataset, electrical, configuration);
  const physicalRun = runHourlySimulation(dataset, electrical, physical);

  assert.notEqual(ashraeRun.annualEnergyKwh, physicalRun.annualEnergyKwh);
  assert.notEqual(
    simulationInputFingerprint(dataset, electrical, configuration),
    simulationInputFingerprint(dataset, electrical, physical),
  );

  // O relatório precisa dizer QUAL modelo produziu o número.
  assert.ok(
    physicalRun.warnings.some((warning) => /Fresnel/i.test(warning)),
    "o resultado não declara o modelo de IAM usado",
  );
});

test("uma tabela de IAM medida é usada como está", () => {
  // Tabela deliberadamente severa: se for ignorada, a energia não cai.
  const severe = {
    ...configuration,
    iamModel: {
      kind: "user-table",
      points: [
        { angleDeg: 0, value: 1 },
        { angleDeg: 30, value: 0.95 },
        { angleDeg: 60, value: 0.7 },
        { angleDeg: 90, value: 0 },
      ],
    },
  };

  const reference = runHourlySimulation(dataset, electrical, configuration);
  const measured = runHourlySimulation(dataset, electrical, severe);

  assert.ok(
    measured.annualEnergyKwh < reference.annualEnergyKwh,
    `tabela severa deveria reduzir a energia: ${measured.annualEnergyKwh} contra ${reference.annualEnergyKwh}`,
  );
  assert.ok(lossPercent(measured, "iam") > lossPercent(reference, "iam"));
});

test("o otimizador elimina o mismatch e cobra a própria conversão", () => {
  const withOptimizer = withEquipmentSnapshots(
    {
      ...baseElectrical,
      moduleElectronics: {
        kind: "optimizer",
        id: "otimizador-teste",
        manufacturer: "Teste",
        model: "500",
        maxInputPowerW: 500,
        maxOutputPowerW: 500,
        nominalEfficiencyPercent: 98.8,
      },
    },
    moduleSpec,
    inverterSpec,
  );

  const plain = runHourlySimulation(dataset, electrical, configuration);
  const optimized = runHourlySimulation(dataset, withOptimizer, configuration);

  // É isto que um otimizador faz: cada módulo no seu próprio ponto de máxima
  // potência, portanto sem descasamento entre módulos da mesma string.
  assert.ok(lossPercent(plain, "mismatch") > 0.5);
  assert.equal(lossPercent(optimized, "mismatch"), 0);

  // E cobra por isso: a conversão CC-CC aparece como etapa própria.
  assert.ok(lossPercent(optimized, "module-electronics") > 0);
  assert.equal(lossPercent(plain, "module-electronics"), 0);

  assert.notEqual(
    simulationInputFingerprint(dataset, electrical, configuration),
    simulationInputFingerprint(dataset, withOptimizer, configuration),
  );
});

test("o microinversor aparece como etapa própria e rotulada", () => {
  const withMicro = withEquipmentSnapshots(
    {
      ...baseElectrical,
      moduleElectronics: {
        kind: "microinverter",
        id: "micro-teste",
        manufacturer: "Teste",
        model: "600",
        maxInputPowerW: 620,
        maxOutputPowerW: 600,
        nominalEfficiencyPercent: 96.5,
      },
    },
    moduleSpec,
    inverterSpec,
  );

  const result = runHourlySimulation(dataset, withMicro, configuration);
  const stage = result.losses.find((loss) => loss.id === "module-electronics");

  assert.ok(stage.percentOfReference > 0);
  // O rótulo distingue as duas topologias: a perda de um microinversor não é
  // a mesma coisa que a de um otimizador, e o relatório não pode confundi-las.
  assert.match(stage.label, /microinversor/i);
});

test("sem eletrônica declarada a etapa fica em zero e assim se declara", () => {
  const result = runHourlySimulation(dataset, electrical, configuration);
  const stage = result.losses.find((loss) => loss.id === "module-electronics");

  assert.equal(stage.percentOfReference, 0);
  assert.match(stage.label, /não aplicada/i);
});
