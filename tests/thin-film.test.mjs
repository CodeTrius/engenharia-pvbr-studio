import assert from "node:assert/strict";
import test from "node:test";

import {
  findInverter,
  findModule,
  moduleIvSolution,
  moduleMppPowerW,
  modulePowerModel,
  moduleUsesOneDiode,
  validateElectricalDesign,
  withEquipmentSnapshots,
} from "../app/electrical.ts";

/**
 * Silício amorfo: um diodo mais o termo de recombinação de Mertens.
 *
 * Na camada intrínseca os portadores recombinam antes de chegar aos contatos,
 * e a perda cresce conforme a tensão de junção se aproxima da barreira
 * interna. É isso que arredonda o joelho da curva e derruba o fator de forma
 * do amorfo em relação ao cristalino. Simular amorfo com as equações do
 * cristalino devolve potência que o produto não entrega.
 */

const commonOneDiode = {
  seriesResistanceOhm: 2.5,
  shuntResistanceRefOhm: 2500,
  shuntResistanceZeroOhm: 9000,
  shuntExponent: 5.5,
  diodeQualityFactor: 1.6,
  photocurrentRefA: 1.4,
  saturationCurrentRefA: 2e-10,
  energyGapEv: 1.7,
  temperatureCoefficientDiodeQualityPercentC: 0,
};

const amorphousBase = {
  ...findModule("pvbr-topcon-580"),
  technology: "a-Si amorphous tandem",
  cellsInSeries: 100,
  vocV: 92,
  vmpV: 68,
  iscA: 1.5,
  impA: 1.25,
  pmaxW: 85,
};

const withoutRecombination = {
  ...amorphousBase,
  id: "asi-sem-recombinacao",
  oneDiode: { model: "crystalline-silicon", ...commonOneDiode },
};

const withRecombination = (recombinationParameterV = 1.6) => ({
  ...amorphousBase,
  id: "asi-com-recombinacao",
  oneDiode: {
    model: "amorphous-recombination",
    ...commonOneDiode,
    recombinationParameterV,
    builtInVoltagePerCellV: 0.9,
  },
});

test("o modelo amorfo é reconhecido e resolve por curva I–V", () => {
  assert.equal(modulePowerModel(withRecombination()), "one-diode-amorphous");
  assert.ok(moduleUsesOneDiode(withRecombination()));
  assert.ok(moduleIvSolution(withRecombination(), 900, 45));
});

test("a recombinação tira potência, e tira mais quanto mais forte o sol", () => {
  const drop = (irradianceWm2) => {
    const plain = moduleMppPowerW(withoutRecombination, irradianceWm2, 25);
    const amorphous = moduleMppPowerW(withRecombination(), irradianceWm2, 25);
    return 1 - amorphous / plain;
  };

  const atFullSun = drop(1000);
  const atLowSun = drop(200);

  assert.ok(atFullSun > 0.05, `perda de apenas ${(atFullSun * 100).toFixed(1)} %`);
  assert.ok(atFullSun < 0.35, `perda implausível de ${(atFullSun * 100).toFixed(1)} %`);
  // O termo escala com a fotocorrente, então pesa mais com sol forte.
  assert.ok(
    atFullSun > atLowSun,
    `pleno sol ${(atFullSun * 100).toFixed(1)} % deveria superar sol fraco ${(atLowSun * 100).toFixed(1)} %`,
  );
});

test("o parâmetro de recombinação é monotônico", () => {
  const power = (parameterV) =>
    moduleMppPowerW(withRecombination(parameterV), 1000, 25);

  // Mais recombinação, menos potência — sem exceção e sem inversão.
  assert.ok(power(0.5) > power(1.6));
  assert.ok(power(1.6) > power(3));
  assert.ok(power(3) > 0, "o modelo não pode colapsar para zero ou negativo");
});

test("a curva do amorfo permanece bem comportada", () => {
  const solution = moduleIvSolution(withRecombination(), 900, 40);

  assert.ok(solution.mppPowerW > 0);
  assert.ok(solution.mppVoltageV > 0);
  assert.ok(solution.mppVoltageV < solution.openCircuitVoltageV);
  // A tensão de máxima potência precisa ficar longe da barreira interna, onde
  // o termo de recombinação diverge.
  assert.ok(
    solution.mppVoltageV < 0.9 * amorphousBase.cellsInSeries,
    "o ponto de máxima potência encostou na barreira interna",
  );
});

test("amorfo sem o parâmetro de recombinação é recusado, não aproximado", () => {
  const incomplete = {
    ...amorphousBase,
    id: "asi-incompleto",
    oneDiode: { model: "amorphous-recombination", ...commonOneDiode },
  };

  // Sem o parâmetro não há como aplicar o termo. Cair nas equações do
  // cristalino seria devolver fator de forma que o produto não tem, então o
  // modelo cai no linear declarado.
  assert.equal(modulePowerModel(incomplete), "linear-gamma");
  assert.equal(moduleIvSolution(incomplete, 900, 45), null);
});

test("um módulo amorfo declarado como cristalino recebe aviso", () => {
  const configuration = withEquipmentSnapshots(
    {
      moduleId: withoutRecombination.id,
      inverterId: "pvbr-string-60",
      modulesPerString: 6,
      totalStrings: 4,
      inverterCount: 1,
      minimumAmbientTemperatureC: -5,
      minimumCellOperatingTemperatureC: 20,
      maximumCellTemperatureC: 70,
      shortCircuitSafetyFactor: 1.25,
    },
    withoutRecombination,
    findInverter("pvbr-string-60"),
  );

  const warning = validateElectricalDesign(configuration).find(
    (validation) => validation.id === "module-amorphous-without-recombination",
  );
  assert.ok(warning, "a incoerência entre tecnologia e modelo passou calada");
  assert.match(warning.detail, /superestimada/i);
});

test("CdTe usa o modelo de um diodo, sem termo de recombinação", () => {
  // CdTe é junção abrupta: resolve pelas equações do cristalino com parâmetros
  // próprios. O termo de Mertens é da camada intrínseca do amorfo e não se
  // aplica aqui.
  const cadmiumTelluride = {
    ...findModule("pvbr-topcon-580"),
    id: "cdte",
    technology: "CdTe thin-film",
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
      energyGapEv: 1.45,
      temperatureCoefficientDiodeQualityPercentC: 0,
    },
  };

  assert.equal(modulePowerModel(cadmiumTelluride), "one-diode-csi");
  assert.ok(moduleIvSolution(cadmiumTelluride, 900, 45));
  // E não recebe o aviso de amorfo, porque não é amorfo.
  const configuration = withEquipmentSnapshots(
    {
      moduleId: cadmiumTelluride.id,
      inverterId: "pvbr-string-60",
      modulesPerString: 13,
      totalStrings: 4,
      inverterCount: 1,
      minimumAmbientTemperatureC: -5,
      minimumCellOperatingTemperatureC: 20,
      maximumCellTemperatureC: 70,
      shortCircuitSafetyFactor: 1.25,
    },
    cadmiumTelluride,
    findInverter("pvbr-string-60"),
  );
  assert.ok(
    !validateElectricalDesign(configuration).some(
      (validation) =>
        validation.id === "module-amorphous-without-recombination",
    ),
  );
});

test("o cristalino não é afetado pela chegada do amorfo", () => {
  const crystalline = {
    ...findModule("pvbr-topcon-580"),
    id: "csi-referencia",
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
  const solution = moduleIvSolution(crystalline, 1000, 25);

  assert.equal(modulePowerModel(crystalline), "one-diode-csi");
  // Sem recombinação nos parâmetros: o caminho do cristalino não ganhou termo.
  assert.equal(solution.parameters.recombination, undefined);
});
