import assert from "node:assert/strict";
import test from "node:test";

import {
  autoSizeElectricalConfiguration,
  calculateCellTemperatureC,
  calculateElectricalDesign,
  calculateReactivePowerDispatch,
  calculateAcCircuit,
  findInverter,
  findModule,
  inverterAcPowerKw,
  inverterEffectiveMaxInputCurrentPerMpptA,
  inverterPowerModel,
  inverterThermalPowerLimitKw,
  moduleArrayOperatingPoint,
  moduleIvSolution,
  moduleMppPowerW,
  modulePowerModel,
  moduleSpectralAirMassModifier,
  moduleUsesOneDiode,
  resolveInverter,
  resolveModule,
  validateElectricalDesign,
  withEquipmentSnapshots,
} from "../app/electrical.ts";

test("despacha potência reativa respeitando o círculo de capacidade", () => {
  const dispatch = calculateReactivePowerDispatch(100, 100, {
    reactivePowerMode: "fixed-reactive-power",
    reactivePowerDirection: "inductive",
    reactivePowerSetpointKvar: 60,
  });
  assert.ok(Math.abs(dispatch.activePowerKw - 80) < 1e-9);
  assert.equal(dispatch.reactivePowerKvar, 60);
  assert.ok(Math.abs(dispatch.apparentPowerKva - 100) < 1e-9);
  assert.ok(Math.abs(dispatch.curtailedActivePowerKw - 20) < 1e-9);
});

test("interpolates cos phi(P) and respects the kVA capability", () => {
  const curve = [
    { loadingPercent: 0, powerFactor: 1 },
    { loadingPercent: 50, powerFactor: 0.98 },
    { loadingPercent: 100, powerFactor: 0.9 },
  ];
  const half = calculateReactivePowerDispatch(50, 100, {
    reactivePowerMode: "power-factor-curve",
    reactivePowerDirection: "inductive",
    powerFactorCurve: curve,
  });
  const full = calculateReactivePowerDispatch(100, 100, {
    reactivePowerMode: "power-factor-curve",
    reactivePowerDirection: "inductive",
    powerFactorCurve: curve,
  });
  assert.ok(Math.abs(half.powerFactor - 0.98) < 1e-9);
  assert.ok(full.reactivePowerKvar > half.reactivePowerKvar);
  assert.ok(full.curtailedActivePowerKw > 0);
  assert.ok(full.apparentPowerKva <= 100 + 1e-9);
});
test("calcula R, X, corrente, ampacidade e queda de tensão por trecho CA", () => {
  const circuit = calculateAcCircuit(50, 20, {
    ...safeConfiguration,
    gridVoltageV: 380,
    gridPhaseCount: 3,
    acSegments: [{
      id: "alimentador",
      distanceM: 100,
      crossSectionMm2: 35,
      material: "copper",
      parallelConductors: 2,
      reactanceOhmPerKm: 0.08,
      operatingTemperatureC: 70,
      ampacityA: 120,
    }],
  });
  assert.equal(circuit.segments.length, 1);
  assert.ok(circuit.totalActiveLossKw > 0);
  assert.ok(circuit.totalVoltageDropPercent > 0);
  assert.ok(circuit.maximumCurrentA > 0);
  assert.ok(circuit.maximumAmpacityUtilizationPercent < 100);
  assert.ok(circuit.outputActivePowerKw < circuit.inputActivePowerKw);
});

const safeConfiguration = {
  moduleId: "pvbr-topcon-580",
  inverterId: "pvbr-string-60",
  modulesPerString: 18,
  totalStrings: 7,
  inverterCount: 1,
  minimumAmbientTemperatureC: -5,
  minimumCellOperatingTemperatureC: 20,
  maximumCellTemperatureC: 70,
  shortCircuitSafetyFactor: 1.25,
};

test("calcula um arranjo elétrico de referência sem erros bloqueantes", () => {
  const result = calculateElectricalDesign(safeConfiguration);
  const validations = validateElectricalDesign(safeConfiguration);

  assert.equal(result.totalModules, 126);
  assert.equal(result.dcPowerKw, 73.08);
  assert.equal(result.acPowerKw, 60);
  assert.equal(result.dcAcRatio, 1.218);
  assert.ok(Math.abs(result.stringVocColdV - 999.5328) < 0.0001);
  assert.ok(Math.abs(result.shortCircuitCurrentPerMpptA - 36.1709375) < 0.0001);
  assert.equal(
    validations.some((validation) => validation.severity === "error"),
    false,
  );
});

test("bloqueia strings fora das janelas de tensão", () => {
  const overvoltage = validateElectricalDesign({
    ...safeConfiguration,
    modulesPerString: 22,
  });
  const undervoltage = validateElectricalDesign({
    ...safeConfiguration,
    modulesPerString: 4,
  });

  assert.ok(
    overvoltage.some(
      (validation) =>
        validation.id === "voc-limit" && validation.severity === "error",
    ),
  );
  assert.ok(
    undervoltage.some(
      (validation) =>
        validation.id === "vmp-hot" && validation.severity === "error",
    ),
  );
});

test("bloqueia excesso de corrente e de entradas físicas por MPPT", () => {
  const validations = validateElectricalDesign({
    ...safeConfiguration,
    totalStrings: 20,
  });

  assert.ok(
    validations.some(
      (validation) =>
        validation.id === "mppt-current" && validation.severity === "error",
    ),
  );
  assert.ok(
    validations.some(
      (validation) =>
        validation.id === "input-port-count" && validation.severity === "error",
    ),
  );
});

test("rejeita contagens inválidas e temperaturas invertidas", () => {
  const invalidCounts = validateElectricalDesign({
    ...safeConfiguration,
    totalStrings: 0,
    inverterCount: 0,
  });
  const invertedTemperatures = validateElectricalDesign({
    ...safeConfiguration,
    minimumCellOperatingTemperatureC: 90,
    maximumCellTemperatureC: -20,
  });

  assert.ok(
    invalidCounts.some(
      (validation) =>
        validation.id === "total-strings-input" &&
        validation.severity === "error",
    ),
  );
  assert.ok(
    invalidCounts.some(
      (validation) =>
        validation.id === "inverter-count-input" &&
        validation.severity === "error",
    ),
  );
  assert.ok(
    invertedTemperatures.some(
      (validation) =>
        validation.id === "temperature-order" &&
        validation.severity === "error",
    ),
  );
});

test("o dimensionamento automático respeita os limites bloqueantes", () => {
  const automatic = autoSizeElectricalConfiguration(
    482.4,
    "pvbr-topcon-580",
    "pvbr-string-60",
  );
  const validations = validateElectricalDesign(automatic);

  assert.ok(automatic.inverterCount >= 1);
  assert.ok(automatic.totalStrings >= 1);
  assert.equal(
    validations.some((validation) => validation.severity === "error"),
    false,
  );
});

test("o dimensionamento automático aproxima a potência desejada", () => {
  const automatic = autoSizeElectricalConfiguration(
    75.24,
    "pvbr-topcon-580",
    "pvbr-string-60",
  );
  const calculation = calculateElectricalDesign(automatic);

  assert.ok(Math.abs(calculation.dcPowerKw - 75.24) < 0.5);
  assert.equal(automatic.inverterCount, 1);
  assert.equal(
    validateElectricalDesign(automatic).some(
      (validation) => validation.severity === "error",
    ),
    false,
  );
});

test("IDs ausentes nunca usam silenciosamente o primeiro item do catálogo", () => {
  assert.throws(() => findModule("modulo-ausente"), /não encontrado/i);
  assert.throws(() => findInverter("inversor-ausente"), /não encontrado/i);

  const validations = validateElectricalDesign({
    ...safeConfiguration,
    moduleId: "modulo-ausente",
  });
  assert.ok(
    validations.some(
      (validation) =>
        validation.id === "catalog-item-missing" &&
        validation.severity === "error",
    ),
  );
  assert.throws(
    () => calculateElectricalDesign({ ...safeConfiguration, moduleId: "modulo-ausente" }),
    /não encontrado/i,
  );
});

test("snapshots importados são serializáveis, resolvidos e independentes do catálogo embarcado", () => {
  const importedModule = {
    ...findModule("pvbr-topcon-580"),
    id: "pan-importado-590",
    pmaxW: 590,
    source: {
      kind: "pan",
      fileName: "Modulo_590.PAN",
      checksum: "sha256:modulo",
      revisionId: "module-rev-1",
    },
  };
  const importedInverter = {
    ...findInverter("pvbr-string-60"),
    id: "ond-importado-60",
    source: {
      kind: "ond",
      fileName: "Inversor_60.OND",
      checksum: "sha256:inversor",
      revisionId: "inverter-rev-1",
    },
  };
  const configuration = withEquipmentSnapshots(
    safeConfiguration,
    importedModule,
    importedInverter,
  );

  importedModule.pmaxW = 999;
  assert.equal(configuration.schemaVersion, 5);
  assert.equal(configuration.moduleRevisionId, "module-rev-1");
  assert.equal(configuration.inverterRevisionId, "inverter-rev-1");
  assert.equal(resolveModule(configuration).pmaxW, 590);
  assert.equal(resolveInverter(configuration).id, "ond-importado-60");
  assert.equal(
    calculateElectricalDesign(configuration).dcPowerKw,
    (590 * safeConfiguration.modulesPerString * safeConfiguration.totalStrings) /
      1000,
  );
  assert.deepEqual(JSON.parse(JSON.stringify(configuration)), configuration);
});

test("trocar o equipamento não reaproveita a revisão do snapshot anterior", () => {
  const importedModule = {
    ...findModule("pvbr-topcon-580"),
    id: "pan-importado-580",
    source: {
      kind: "pan",
      checksum: "pan-checksum-1",
      revisionId: "pan-importado-580@pan-checksum-1",
    },
  };
  const importedInverter = {
    ...findInverter("pvbr-string-60"),
    id: "ond-importado-60",
    source: {
      kind: "ond",
      checksum: "ond-checksum-1",
      revisionId: "ond-importado-60@ond-checksum-1",
    },
  };
  const importedConfiguration = withEquipmentSnapshots(
    safeConfiguration,
    importedModule,
    importedInverter,
  );
  const builtinConfiguration = withEquipmentSnapshots(
    importedConfiguration,
    findModule("pvbr-topcon-620"),
    findInverter("pvbr-string-75"),
  );

  assert.equal(builtinConfiguration.moduleRevisionId, "catalog:pvbr-topcon-620");
  assert.equal(builtinConfiguration.inverterRevisionId, "catalog:pvbr-string-75");
});

test("modelo one-diode c-Si responde a irradiância e temperatura e declara fallback thin-film", () => {
  const crystalline = {
    ...findModule("pvbr-topcon-580"),
    id: "one-diode-csi",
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
  const powerAtStcW = moduleMppPowerW(crystalline, 1000, 25);
  const powerAtHalfSunW = moduleMppPowerW(crystalline, 500, 25);
  const powerWhenHotW = moduleMppPowerW(crystalline, 1000, 70);

  assert.equal(modulePowerModel(crystalline), "one-diode-csi");
  assert.ok(powerAtStcW > 0);
  assert.ok(powerAtHalfSunW > 0 && powerAtHalfSunW < powerAtStcW);
  assert.ok(powerWhenHotW > 0 && powerWhenHotW < powerAtStcW);

  // CdTe é junção abrupta e resolve pelas mesmas equações do cristalino, com
  // parâmetros próprios. Descartar um conjunto one-diode completo só porque o
  // NOME diz "thin-film" jogava fora a física boa; o critério é o modelo
  // declarado, não o rótulo da tecnologia.
  const cadmiumTelluride = {
    ...crystalline,
    id: "cdte-com-um-diodo",
    technology: "CdTe thin-film",
  };
  assert.equal(modulePowerModel(cadmiumTelluride), "one-diode-csi");

  // O fallback continua existindo, mas para o caso que realmente o justifica:
  // um conjunto one-diode incompleto.
  const incomplete = {
    ...crystalline,
    id: "um-diodo-incompleto",
    oneDiode: { ...crystalline.oneDiode, photocurrentRefA: 0 },
  };
  const configuration = withEquipmentSnapshots(
    safeConfiguration,
    incomplete,
    findInverter("pvbr-string-60"),
  );
  assert.equal(modulePowerModel(incomplete), "linear-gamma");
  assert.ok(
    validateElectricalDesign(configuration).some(
      (validation) => validation.id === "module-model-fallback",
    ),
  );
});

test("temperatura de célula resolve iterativamente absortância, eficiência e vento", () => {
  const moduleSpec = {
    ...findModule("pvbr-topcon-580"),
    absorptionFactor: 0.9,
  };
  const stillAirC = calculateCellTemperatureC(moduleSpec, 900, 25, 0, 25, 6.84);
  const windyC = calculateCellTemperatureC(moduleSpec, 900, 25, 5, 25, 6.84);
  const noIrradianceC = calculateCellTemperatureC(moduleSpec, 0, 25, 0, 25, 6.84);

  assert.ok(stillAirC > 25 && stillAirC < 25 + (0.9 * 900) / 25);
  assert.ok(windyC > 25 && windyC < stillAirC);
  assert.equal(noIrradianceC, 25);
});

test("curva do inversor interpola Pout=f(Pin), respeita threshold e separa clipping", () => {
  const inverter = {
    ...findInverter("pvbr-string-60"),
    nominalAcKw: 100,
    nominalEfficiencyPercent: 100,
    maxEfficiencyPercent: 100,
    thresholdPowerKw: 0,
    efficiencyCurve: [
      { inputPowerFraction: 0.1, efficiencyPercent: 80 },
      { inputPowerFraction: 1, efficiencyPercent: 100 },
    ],
  };

  // Entre (Pin=10, Pout=8) e (Pin=100, Pout=100), Pin=55 resulta em 54.
  // Interpolar a eficiência diretamente produziria 49,5 e falharia este teste.
  assert.ok(Math.abs(inverterAcPowerKw(inverter, 55, false) - 54) < 1e-9);
  assert.equal(inverterAcPowerKw(inverter, 120), 100);
  assert.ok(inverterAcPowerKw(inverter, 120, false) > 100);

  const withThreshold = { ...inverter, thresholdPowerKw: 5 };
  assert.equal(inverterAcPowerKw(withThreshold, 5), 0);
  assert.ok(Math.abs(inverterAcPowerKw(withThreshold, 7.5, false) - 4) < 1e-9);
});

test("auto-size aceita specs importadas e devolve snapshots v2", () => {
  const moduleSpec = {
    ...findModule("pvbr-topcon-580"),
    id: "module-auto-imported",
  };
  const inverter = {
    ...findInverter("pvbr-string-60"),
    id: "inverter-auto-imported",
  };
  const automatic = autoSizeElectricalConfiguration(80, moduleSpec, inverter);

  assert.equal(automatic.schemaVersion, 5);
  assert.equal(resolveModule(automatic).id, moduleSpec.id);
  assert.equal(resolveInverter(automatic).id, inverter.id);
  assert.equal(
    validateElectricalDesign(automatic).some(
      (validation) => validation.severity === "error",
    ),
    false,
  );
});

const oneDiodeCsi = {
  ...findModule("pvbr-topcon-580"),
  id: "operating-point-csi",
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

function operatingPointAtStc(inverterOverrides = {}, modulesPerString = 13, stringsPerMppt = 2) {
  const inverter = { ...findInverter("pvbr-string-60"), ...inverterOverrides };
  return moduleArrayOperatingPoint(
    oneDiodeCsi,
    inverter,
    modulesPerString,
    stringsPerMppt,
    1000,
    25,
  );
}

test("ponto de operação repousa no MPP quando a janela do inversor é folgada", () => {
  const solution = moduleIvSolution(oneDiodeCsi, 1000, 25);
  const point = operatingPointAtStc();

  assert.equal(point.status, "mpp");
  assert.equal(point.ratio, 1);
  assert.ok(Math.abs(point.stringVoltageV - 13 * solution.mppVoltageV) < 1e-9);
  assert.ok(Math.abs(point.mpptCurrentA - 2 * solution.mppCurrentA) < 1e-9);
  // A curva fecha: o MPP é o produto do par tensão/corrente devolvido.
  assert.ok(
    Math.abs(solution.mppVoltageV * solution.mppCurrentA - solution.mppPowerW) <
      1e-9,
  );
});

test("MPP acima da janela força operação no teto e custa potência", () => {
  const point = operatingPointAtStc({ mpptMaxVoltageV: 500 });

  assert.equal(point.status, "clamped-voltage-high");
  assert.ok(Math.abs(point.stringVoltageV - 500) < 1e-6);
  assert.ok(point.ratio < 1 && point.ratio > 0.9);
});

test("MPP abaixo da janela força operação no piso e custa potência", () => {
  const point = operatingPointAtStc({ mpptMinVoltageV: 600 });

  assert.equal(point.status, "clamped-voltage-low");
  assert.ok(Math.abs(point.stringVoltageV - 600) < 1e-6);
  assert.ok(point.ratio < 1 && point.ratio > 0.5);
});

test("tensão de circuito aberto acima do limite CC bloqueia em vez de gerar", () => {
  const point = operatingPointAtStc({}, 30, 1);

  assert.equal(point.status, "blocked-overvoltage");
  assert.equal(point.ratio, 0);
  assert.ok(point.stringOpenCircuitVoltageV > findInverter("pvbr-string-60").maxDcVoltageV);
});

test("limite de corrente por MPPT desloca a operação para a direita do MPP", () => {
  const solution = moduleIvSolution(oneDiodeCsi, 1000, 25);
  const point = operatingPointAtStc({ maxInputCurrentPerMpptA: 12 }, 13, 2);

  assert.equal(point.status, "clamped-current");
  assert.ok(point.mpptCurrentA <= 12 + 1e-6);
  // Reduzir corrente sobre a curva I–V só é possível subindo a tensão.
  assert.ok(point.stringVoltageV > 13 * solution.mppVoltageV);
  assert.ok(point.ratio < 1);
});

test("VMpp_PMax e IdcMax participam do mesmo limite de corrente", () => {
  const inverter = findInverter("pvbr-string-60");
  const byMinimumVoltage = {
    ...inverter,
    minimumVoltageForNominalPowerV: 700,
  };
  const voltageLimitA =
    60_000 / (inverter.nominalEfficiencyPercent / 100) / 700 / 6;
  assert.ok(
    Math.abs(
      inverterEffectiveMaxInputCurrentPerMpptA(byMinimumVoltage) -
        voltageLimitA,
    ) < 1e-9,
  );
  const voltagePoint = operatingPointAtStc(
    { minimumVoltageForNominalPowerV: 700 },
    13,
    2,
  );
  assert.equal(voltagePoint.status, "clamped-current");
  assert.ok(voltagePoint.mpptCurrentA <= voltageLimitA + 1e-6);

  const globalPoint = operatingPointAtStc(
    {
      minimumVoltageForNominalPowerV: 700,
      maximumDcInputCurrentA: 60,
    },
    13,
    2,
  );
  assert.equal(globalPoint.status, "clamped-current");
  assert.ok(globalPoint.mpptCurrentA <= 10 + 1e-6);
});

test("módulo linear-gamma não produz ponto de operação", () => {
  const point = moduleArrayOperatingPoint(
    findModule("pvbr-topcon-580"),
    findInverter("pvbr-string-60"),
    13,
    2,
    1000,
    25,
  );

  assert.equal(modulePowerModel(findModule("pvbr-topcon-580")), "linear-gamma");
  assert.equal(point, null);
});

const threeVoltageInverter = {
  ...findInverter("pvbr-string-60"),
  id: "ond-tres-tensoes",
  efficiencyCurves: [
    {
      inputVoltageV: 400,
      points: [
        { inputPowerFraction: 0.1, efficiencyPercent: 93 },
        { inputPowerFraction: 1, efficiencyPercent: 97 },
      ],
    },
    {
      inputVoltageV: 600,
      points: [
        { inputPowerFraction: 0.1, efficiencyPercent: 95 },
        { inputPowerFraction: 1, efficiencyPercent: 99 },
      ],
    },
    {
      inputVoltageV: 800,
      points: [
        { inputPowerFraction: 0.1, efficiencyPercent: 94 },
        { inputPowerFraction: 1, efficiencyPercent: 98 },
      ],
    },
  ],
};

test("eficiência do inversor interpola três curvas OND de forma parabólica", () => {
  const parabolic = {
    ...threeVoltageInverter,
    nominalAcKw: 100,
    nominalEfficiencyPercent: 100,
    efficiencyCurves: [
      {
        inputVoltageV: 400,
        points: [
          { inputPowerFraction: 0.1, efficiencyPercent: 90 },
          { inputPowerFraction: 1, efficiencyPercent: 90 },
        ],
      },
      {
        inputVoltageV: 600,
        points: [
          { inputPowerFraction: 0.1, efficiencyPercent: 96 },
          { inputPowerFraction: 1, efficiencyPercent: 96 },
        ],
      },
      {
        inputVoltageV: 800,
        points: [
          { inputPowerFraction: 0.1, efficiencyPercent: 92 },
          { inputPowerFraction: 1, efficiencyPercent: 92 },
        ],
      },
    ],
  };
  const inputKw = 30;
  const at400 = inverterAcPowerKw(parabolic, inputKw, false, 400);
  const at600 = inverterAcPowerKw(parabolic, inputKw, false, 600);
  const at500 = inverterAcPowerKw(parabolic, inputKw, false, 500);

  assert.equal(inverterPowerModel(parabolic), "voltage-efficiency-curves");
  assert.ok(at600 > at400);
  // Lagrange em 400/600/800 V produz 28,275 kW a 500 V. A antiga
  // interpolação linear produziria 27,9 kW e falharia esta regressão.
  assert.ok(Math.abs(at500 - 28.275) < 1e-9);
});

test("fora da faixa declarada a curva mais próxima vale inteira, sem extrapolar", () => {
  const inputKw = 30;
  const at400 = inverterAcPowerKw(threeVoltageInverter, inputKw, false, 400);
  const at800 = inverterAcPowerKw(threeVoltageInverter, inputKw, false, 800);

  assert.equal(
    inverterAcPowerKw(threeVoltageInverter, inputKw, false, 250),
    at400,
  );
  assert.equal(
    inverterAcPowerKw(threeVoltageInverter, inputKw, false, 1000),
    at800,
  );
});

test("uma curva única mantém o resultado idêntico ao de antes da dimensão de tensão", () => {
  const single = {
    ...findInverter("pvbr-string-60"),
    id: "ond-curva-unica",
    efficiencyCurve: [
      { inputPowerFraction: 0.1, efficiencyPercent: 95 },
      { inputPowerFraction: 1, efficiencyPercent: 99 },
    ],
  };
  const withIgnoredSet = { ...single, efficiencyCurves: [] };

  assert.equal(inverterPowerModel(single), "efficiency-curve");
  assert.equal(
    inverterAcPowerKw(single, 30, false, 600),
    inverterAcPowerKw(single, 30, false),
  );
  // Um conjunto vazio não é um conjunto: cai na curva única.
  assert.equal(inverterPowerModel(withIgnoredSet), "efficiency-curve");
  assert.equal(
    inverterAcPowerKw(withIgnoredSet, 30, false, 600),
    inverterAcPowerKw(single, 30, false),
  );
});

test("curvas declaradas de baixa irradiância e espectro alteram apenas o módulo que as possui", () => {
  const base = findModule("pvbr-topcon-580");
  const corrected = {
    ...base,
    lowLightResponse: [
      { x: 0, relativePercent: 90 },
      { x: 200, relativePercent: 95 },
      { x: 1000, relativePercent: 100 },
    ],
    spectralAirMassResponse: [
      { x: 1, relativePercent: 100 },
      { x: 5, relativePercent: 96 },
    ],
  };
  assert.ok(moduleMppPowerW(corrected, 200, 25) < moduleMppPowerW(base, 200, 25));
  assert.equal(moduleSpectralAirMassModifier(corrected, 1), 1);
  assert.equal(moduleSpectralAirMassModifier(corrected, 5), 0.96);
});

test("derating térmico e modo Cut respeitam o limite CA declarado", () => {
  const inverter = {
    ...findInverter("pvbr-string-60"),
    maximumAcPowerKw: 66,
    thermalDeratingCurve: [
      { ambientTemperatureC: 25, maximumAcPowerFraction: 1 },
      { ambientTemperatureC: 55, maximumAcPowerFraction: 0.5 },
    ],
  };
  assert.equal(inverterThermalPowerLimitKw(inverter, 25), 66);
  assert.equal(inverterThermalPowerLimitKw(inverter, 55), 33);
  assert.ok(inverterAcPowerKw(inverter, 80, true, undefined, 55) <= 33);
  assert.equal(
    inverterAcPowerKw({ ...inverter, overloadMode: "cut" }, 80, true, undefined, 55),
    0,
  );
});

test("modo Cut da janela MPPT bloqueia em vez de limitar a tensão", () => {
  const crystallineForCut = {
    ...findModule("pvbr-topcon-580"),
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
  const solution = moduleIvSolution(crystallineForCut, 1000, 25);
  assert.ok(solution);
  const inverter = {
    ...findInverter("pvbr-string-60"),
    mpptMinVoltageV: 900,
    mpptMaxVoltageV: 1000,
    mpptWindowMode: "cut",
  };
  const point = moduleArrayOperatingPoint(
    crystallineForCut,
    inverter,
    13,
    1,
    1000,
    25,
  );
  assert.equal(point.status, "blocked-mppt-window");
  assert.equal(point.ratio, 0);
});

test("o aviso de corrente do MPPT só bloqueia quando não há curva I-V", () => {
  // Esta trava nasceu quando o motor não sabia quantificar o recorte de
  // corrente: simular teria devolvido energia otimista sem dizer. Com o modelo
  // de um diodo o recorte é calculado hora a hora, e a trava deixou de ter
  // razão de ser — mas continuava lá, impedindo simular projetos válidos.
  const inverter = findInverter("pvbr-string-60");
  const linear = findModule("pvbr-topcon-580");
  const oneDiode = {
    ...linear,
    id: "csi-corrente",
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

  // Treze strings excedem a corrente de operação do MPPT sem estourar a de
  // curto-circuito, que é o único regime em que este aviso aparece.
  const warningFor = (moduleSpec) =>
    validateElectricalDesign(
      withEquipmentSnapshots(
        {
          moduleId: moduleSpec.id,
          inverterId: "pvbr-string-60",
          modulesPerString: 13,
          totalStrings: 13,
          inverterCount: 1,
          minimumAmbientTemperatureC: -5,
          minimumCellOperatingTemperatureC: 20,
          maximumCellTemperatureC: 70,
          shortCircuitSafetyFactor: 1,
        },
        moduleSpec,
        inverter,
      ),
    ).find((validation) => validation.id === "mppt-operating-current");

  const withCurve = warningFor(oneDiode);
  const withoutCurve = warningFor(linear);

  // O aviso existe nos dois casos: a corrente excede de fato.
  assert.ok(withCurve, "o aviso deveria existir com curva I-V");
  assert.ok(withoutCurve, "o aviso deveria existir sem curva I-V");
  assert.equal(withCurve.severity, "warning");

  // O que muda é o que ele diz, e é isso que a interface usa para decidir se
  // deixa simular.
  assert.match(withCurve.detail, /quantifica esse recorte hora a hora/i);
  assert.match(withoutCurve.detail, /não é quantificado/i);
  assert.match(withoutCurve.detail, /importe o PAN/i);

  assert.equal(moduleUsesOneDiode(oneDiode), true);
  assert.equal(moduleUsesOneDiode(linear), false);
});
