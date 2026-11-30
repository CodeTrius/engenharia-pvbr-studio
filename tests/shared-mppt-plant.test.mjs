import assert from "node:assert/strict";
import test from "node:test";

import {
  findInverter,
  findModule,
  withEquipmentSnapshots,
} from "../app/electrical.ts";
import {
  normalizePlantConfiguration,
  primaryOrientationStrings,
} from "../app/plant.ts";
import {
  defaultSimulationConfiguration,
  generateDemonstrationClimate,
  resolveClimateSite,
  runHourlySimulation,
} from "../app/simulation.ts";

/**
 * Ligação de orientações à mesma entrada MPPT, do modelo de dados até a
 * energia anual. O resolvedor em si está coberto em `shared-mppt.test.mjs`;
 * aqui o que se verifica é que a planta sabe expressar a ligação e que o motor
 * a aplica.
 *
 * Os módulos do catálogo embutido não têm modelo de um diodo e caem no modelo
 * linear, onde não existe curva I–V. Sem um módulo de um diodo, nada disto é
 * exercitado — foi assim que uma primeira medição deste caminho passou sem
 * tocar no resolvedor.
 */

const oneDiodeModule = {
  ...findModule("pvbr-topcon-580"),
  id: "csi-um-diodo",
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

const electricalWith = (totalStrings) =>
  withEquipmentSnapshots(
    {
      moduleId: "pvbr-topcon-580",
      inverterId: "pvbr-string-60",
      modulesPerString: 13,
      totalStrings,
      inverterCount: 1,
      minimumAmbientTemperatureC: -5,
      minimumCellOperatingTemperatureC: 20,
      maximumCellTemperatureC: 70,
      shortCircuitSafetyFactor: 1.25,
    },
    oneDiodeModule,
    inverter,
  );

const plantWith = (electrical, sharedOrientations) =>
  normalizePlantConfiguration(
    {
      subarrays: [
        {
          id: "telhado",
          label: "Telhado",
          electrical,
          orientation: { kind: "fixed", tiltDeg: 20, azimuthDeg: 90 },
          bifacial: { enabled: false },
          ...(sharedOrientations ? { sharedOrientations } : {}),
        },
      ],
    },
    electrical,
    20,
    90,
    0.2,
  );

test("as strings compartilhadas saem do total, não se somam a ele", () => {
  const electrical = electricalWith(10);
  const subarray = plantWith(electrical, [
    {
      id: "oeste",
      label: "Água oeste",
      orientation: { kind: "fixed", tiltDeg: 20, azimuthDeg: 270 },
      strings: 4,
    },
  ]).subarrays[0];

  assert.equal(subarray.sharedOrientations[0].strings, 4);
  assert.equal(primaryOrientationStrings(subarray), 6);
  // Somar por cima criaria potência que não existe no telhado.
  assert.equal(
    primaryOrientationStrings(subarray) + subarray.sharedOrientations[0].strings,
    subarray.electrical.totalStrings,
  );
});

test("pedir mais strings do que existem não estoura o campo", () => {
  const electrical = electricalWith(4);
  const subarray = plantWith(electrical, [
    {
      id: "b",
      label: "B",
      orientation: { kind: "fixed", tiltDeg: 20, azimuthDeg: 270 },
      strings: 99,
    },
  ]).subarrays[0];

  // Ao menos uma string precisa sobrar para a orientação principal.
  assert.equal(subarray.sharedOrientations[0].strings, 3);
  assert.equal(primaryOrientationStrings(subarray), 1);
});

test("um tracker não entra numa entrada compartilhada", () => {
  const electrical = electricalWith(10);
  const subarray = plantWith(electrical, [
    {
      id: "tracker",
      label: "Tracker",
      orientation: { kind: "single-axis", axisAzimuthDeg: 0 },
      strings: 4,
    },
  ]).subarrays[0];

  // Misturar um plano fixo com um seguidor na mesma entrada não é ligação que
  // exista em campo, então a orientação é descartada em vez de acomodada.
  assert.equal(subarray.sharedOrientations, undefined);
  assert.equal(primaryOrientationStrings(subarray), 10);
});

test("o motor aplica a mistura e a nomeia no resultado", () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const dataset = generateDemonstrationClimate(site);
  const electrical = electricalWith(8);
  const configuration = defaultSimulationConfiguration(site.latitude);

  const mixed = runHourlySimulation(
    dataset,
    electrical,
    configuration,
    undefined,
    plantWith(electrical, [
      {
        id: "oeste",
        label: "Água oeste",
        orientation: { kind: "fixed", tiltDeg: 20, azimuthDeg: 270 },
        strings: 4,
      },
    ]),
  );
  const single = runHourlySimulation(
    dataset,
    electrical,
    configuration,
    undefined,
    plantWith(electrical, null),
  );

  assert.ok(
    mixed.annualOrientationMixingLossKwh > 0,
    "forçar tensão comum entre duas águas precisa custar algo",
  );
  // Sem mistura o campo não pode inventar essa perda.
  assert.equal(single.annualOrientationMixingLossKwh, 0);

  const notice = mixed.warnings.find((warning) =>
    /compartilhando entradas MPPT/i.test(warning),
  );
  assert.ok(notice, "o resultado não declara a ligação compartilhada");
  assert.match(notice, /Água oeste/);
  // Esta perda se elimina mudando a LIGAÇÃO, não o equipamento, e o texto
  // precisa dizer isso para ser acionável.
  assert.match(notice, /entradas MPPT distintas/i);
});

test("duas águas rendem mais que uma água só, mesmo com o custo da mistura", () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const dataset = generateDemonstrationClimate(site);
  const electrical = electricalWith(8);
  const configuration = defaultSimulationConfiguration(site.latitude);

  const eastOnly = runHourlySimulation(
    dataset,
    electrical,
    configuration,
    undefined,
    plantWith(electrical, null),
  );
  const eastWest = runHourlySimulation(
    dataset,
    electrical,
    configuration,
    undefined,
    plantWith(electrical, [
      {
        id: "oeste",
        label: "Água oeste",
        orientation: { kind: "fixed", tiltDeg: 20, azimuthDeg: 270 },
        strings: 4,
      },
    ]),
  );

  // Metade de manhã e metade de tarde cobre o dia melhor que tudo virado ao
  // leste, e o custo da tensão comum não chega perto de anular essa vantagem.
  assert.ok(
    eastWest.annualEnergyKwh > eastOnly.annualEnergyKwh,
    `leste+oeste ${eastWest.annualEnergyKwh.toFixed(0)} contra só leste ${eastOnly.annualEnergyKwh.toFixed(0)}`,
  );
  assert.ok(
    mixedShareIsSmall(eastWest),
    "o custo da mistura ficou grande demais para silício cristalino",
  );
});

function mixedShareIsSmall(result) {
  return (
    result.annualOrientationMixingLossKwh / result.annualEnergyKwh < 0.03
  );
}
