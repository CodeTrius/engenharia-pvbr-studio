// `import type` com extensão explícita, como o resto do projeto. Sem a
// extensão o Vite resolve e o resolvedor ESM do Node não — e como quase tudo
// importa `electrical.ts`, a suíte inteira deixava de carregar enquanto tsc e
// build passavam limpos. Sendo os três apenas tipos, `import type` também
// garante que nada disso sobreviva à compilação.
import type {
  Busbar,
  CableSegment,
  ProtectionDevice,
} from "./electrical-grid.ts";
import type { GridNetworkConfiguration } from "./grid-network.ts";
import type { ModuleElectronicsDevice } from "./module-electronics.ts";

export const OPERATING_POINT_MODEL_VERSION =
  "PVBR Operating Point 0.2 · one-diode I–V, MPPT and OND current limits";

export const OPERATING_POINT_MODEL_LIMITATIONS = [
  "Exige parâmetros one-diode completos: módulos linear-gamma não têm tensão e a etapa é declarada como não aplicada.",
  "Strings de uma mesma entrada MPPT são tratadas como idênticas; sombreamento desigual entre elas é Module Layout.",
  "O limite de corrente é avaliado sobre a corrente do gerador sem as perdas CC a montante, então engata um pouco antes do equipamento real.",
  "VMpp_PMax é convertido em PnomDC/V por MPPT; IdcMax positivo é dividido igualmente entre os MPPTs do inversor, coerente com a distribuição uniforme deste motor.",
  "A eficiência do inversor usa interpolação parabólica entre três tensões OND (linear entre duas); fora dessa faixa a curva mais próxima vale inteira.",
] as const;

export type ElectricalSeverity = "ok" | "warning" | "error";

export type EquipmentSourceMetadata = {
  /**
   * `cec` e a lista publica da California Energy Commission, distribuida no
   * NREL SAM e no pvlib. Ela NAO e um PAN: traz a parametrizacao De Soto, que
   * e traduzida para a forma deste motor com duas aproximacoes declaradas.
   * Marcar esses registros como `pan` falsificaria a procedencia.
   */
  kind: "builtin" | "pan" | "ond" | "manual" | "cec";
  label?: string;
  fileName?: string;
  formatVersion?: string;
  checksum?: string;
  revisionId?: string;
  importedAt?: string;
  parserVersion?: string;
};

export type PvModuleReverseCharacteristic = {
  /**
   * Coeficientes quadráticos publicados no PAN, convertidos de mA/V² para
   * A/V². `BRev` é o nome histórico; `ARev` é usado pelo PVsyst para células
   * de baixa tensão reversa, como IBC. Quando ambos existem o maior governa a
   * região reversa, preservando a característica especial de baixa tensão.
   */
  aRevQuadraticCoefficientAperV2?: number;
  bRevQuadraticCoefficientAperV2?: number;
  quadraticCoefficientAperV2: number;
  coefficientSource: "ARev" | "BRev";
  /** Resistência dinâmica do diodo de bypass declarada como `RDiode`. */
  bypassDiodeResistanceOhm: number;
  /** Módulo da tensão direta declarada no PAN como `VRevDiode` negativo. */
  bypassDiodeForwardVoltageV: number;
  /** Módulo da tensão de ruptura Zener (VBreakdown), típico 15V a 25V. */
  breakdownVoltageV?: number;
};

export type PvModuleOneDiode = {
  /**
   * `amorphous-recombination` acrescenta o termo de recombinação de Mertens,
   * que é o que distingue silício amorfo do cristalino. Na camada intrínseca
   * do amorfo os portadores recombinam antes de atingir os contatos, e a perda
   * cresce quando a tensão de junção se aproxima da barreira interna — o que
   * achata o joelho da curva I–V. Sem esse termo, um módulo amorfo simulado
   * com as equações do cristalino ganha fator de forma que não existe.
   *
   * CdTe e CIGS não usam este termo: são de junção abrupta e seguem o modelo
   * cristalino com parâmetros próprios.
   */
  model: "crystalline-silicon" | "amorphous-recombination";
  seriesResistanceOhm: number;
  shuntResistanceRefOhm: number;
  shuntResistanceZeroOhm: number;
  shuntExponent: number;
  diodeQualityFactor: number;
  photocurrentRefA: number;
  saturationCurrentRefA: number;
  energyGapEv: number;
  temperatureCoefficientDiodeQualityPercentC: number;
  /**
   * Só para amorfo: d²/(μτ) em volts, onde d é a espessura da camada
   * intrínseca e μτ o produto mobilidade-tempo de vida. É o parâmetro que o
   * PAN do PVsyst publica como recombinação.
   */
  recombinationParameterV?: number;
  /** Só para amorfo: tensão de barreira por célula. Usualmente 0,9 V. */
  builtInVoltagePerCellV?: number;
  /** Ramo reverso da célula e clamp do diodo de bypass, quando declarados. */
  reverseCharacteristic?: PvModuleReverseCharacteristic;
};

export type InverterEfficiencyPoint = {
  /** Potência CC de entrada como fração da potência CC nominal. */
  inputPowerFraction: number;
  efficiencyPercent: number;
};

export type InverterEfficiencyVoltageCurve = {
  inputVoltageV: number;
  points: InverterEfficiencyPoint[];
};

/**
 * Modelo Sandia de inversor (King et al., SAND2007-5036), como o CEC publica.
 *
 * É a forma que a base pública da California Energy Commission usa, e a única
 * disponível para os inversores que nunca tiveram um OND escrito. Não é uma
 * curva medida reamostrada: são os coeficientes originais do ensaio, avaliados
 * aqui pela mesma expressão do laboratório que os levantou.
 *
 * A dependência da tensão CC é explícita em `C1`…`C3`, então este modelo
 * cobre a mesma física das curvas por tensão do OND — por um caminho
 * diferente, e por isso declarado separadamente em `inverterPowerModel()`.
 */
export type InverterSandiaModel = {
  /** `Paco`: potência CA nominal, em W. */
  nominalAcPowerW: number;
  /** `Pdco`: potência CC que produz a nominal CA, em W. */
  nominalDcPowerW: number;
  /** `Vdco`: tensão CC em que `Pdco` e `Paco` foram levantados, em V. */
  referenceDcVoltageV: number;
  /** `Pso`: potência CC mínima para o inversor começar a converter, em W. */
  startPowerW: number;
  /** `Pnt`: consumo da noite, em W; positivo, aplicado como perda. */
  nightTarePowerW: number;
  /** `C0`: curvatura da relação CC-CA, em 1/W. */
  c0: number;
  /** `C1`: dependência de `Pdco` com a tensão, em 1/V. */
  c1: number;
  /** `C2`: dependência de `Pso` com a tensão, em 1/V. */
  c2: number;
  /** `C3`: dependência de `C0` com a tensão, em 1/V. */
  c3: number;
};

export type RelativeModuleResponsePoint = {
  /** Irradiância em W/m² ou massa de ar relativa, conforme a curva. */
  x: number;
  /** Resposta relativa; 100 representa o valor de referência. */
  relativePercent: number;
};

export type InverterThermalDeratingPoint = {
  ambientTemperatureC: number;
  maximumAcPowerFraction: number;
};

export type PvModule = {
  id: string;
  manufacturer: string;
  model: string;
  technology: string;
  pmaxW: number;
  vocV: number;
  vmpV: number;
  iscA: number;
  impA: number;
  betaVocPercentC: number;
  betaVmpPercentC: number;
  alphaIscPercentC: number;
  alphaImpPercentC: number;
  gammaPmaxPercentC: number;
  maxSystemVoltageV: number;
  widthM: number;
  heightM: number;
  /** Limite inferior da tolerância de potência nominal publicada no PAN. */
  nominalPowerToleranceLowPercent?: number;
  /** Limite superior da tolerância de potência nominal publicada no PAN. */
  nominalPowerToleranceHighPercent?: number;
  source?: EquipmentSourceMetadata;
  cellsInSeries?: number;
  bypassDiodeCount?: number;
  /** Absortância solar efetiva usada no balanço térmico, entre 0 e 1. */
  absorptionFactor?: number;
  oneDiode?: PvModuleOneDiode;
  /** Correção empírica explícita de baixa irradiância, sem inferência pela tecnologia. */
  lowLightResponse?: RelativeModuleResponsePoint[];
  /** Correção espectral empírica por massa de ar relativa. */
  spectralAirMassResponse?: RelativeModuleResponsePoint[];
  /** `AirMassRef` bruto do PAN; referência documental, não uma curva. */
  airMassReference?: number;
  /**
   * `SandiaAMCorr` bruto do PAN. Este valor isolado não contém os
   * coeficientes Sandia A0…A4 e, portanto, não altera a simulação.
   */
  sandiaAirMassCorrectionParameter?: number;
};

export type Inverter = {
  id: string;
  manufacturer: string;
  model: string;
  topology: string;
  nominalAcKw: number;
  maxDcPowerKw: number;
  maxDcVoltageV: number;
  mpptMinVoltageV: number;
  mpptMaxVoltageV: number;
  mpptCount: number;
  inputPortsPerMppt: number;
  maxInputCurrentPerMpptA: number;
  maxShortCircuitCurrentPerMpptA: number;
  nominalEfficiencyPercent: number;
  maxEfficiencyPercent: number;
  source?: EquipmentSourceMetadata;
  nominalDcVoltageV?: number;
  thresholdPowerKw?: number;
  efficiencyCurve?: InverterEfficiencyPoint[];
  /**
   * Curvas de eficiência por tensão CC de entrada, como o OND do PVsyst
   * publica. Quando presentes e válidas, substituem `efficiencyCurve`.
   */
  efficiencyCurves?: InverterEfficiencyVoltageCurve[];
  /**
   * Coeficientes Sandia, como a base do CEC publica. Quando presentes e
   * válidos, têm precedência sobre as curvas: são o ensaio original, não uma
   * reamostragem dele.
   */
  sandiaModel?: InverterSandiaModel;
  /** Potência máxima CA declarada no OND; pode exceder a nominal. */
  maximumAcPowerKw?: number;
  /** `VMpp_PMax`: menor tensão CC em que o inversor entrega PNom. */
  minimumVoltageForNominalPowerV?: number;
  /** `IdcMax`: teto de corrente CC do inversor inteiro, antes da divisão por MPPT. */
  maximumDcInputCurrentA?: number;
  /** Limitação no exterior da janela MPPT: seguir a curva no limite ou cortar. */
  mpptWindowMode?: "limit" | "cut";
  /** Comportamento ao alcançar o limite de potência do inversor. */
  overloadMode?: "limit" | "cut" | "cut-until-morning";
  /** Modo legado/especial de tensão CC fixa. */
  fixedOperatingVoltageV?: number;
  /** Consumo próprio com o inversor acordado e sem conversão. */
  standbyPowerKw?: number;
  /** Consumo próprio durante o período noturno. */
  nightPowerKw?: number;
  /** Limite térmico de potência CA interpolado pela temperatura ambiente. */
  thermalDeratingCurve?: InverterThermalDeratingPoint[];
};


export type Transformer = {
  id: string;
  manufacturer: string;
  model: string;
  nominalPowerKva: number;
  primaryVoltageV: number;
  secondaryVoltageV: number;
  noLoadLossKw: number;
  fullLoadLossKw: number;
  /**
   * Tensão de curto-circuito percentual (`ukr` na IEC 60909), da placa.
   *
   * É o que falta para calcular a falta no lado de baixa: junto com
   * `fullLoadLossKw`, que dá a perda no cobre, define a impedância de
   * transformação — R = Pkr·U²/S², Z = (ukr/100)·U²/S, X = √(Z²−R²). Sem ela o
   * curto em baixa tensão não se calcula, porque a impedância do transformador
   * é justamente a que domina ali.
   */
  shortCircuitVoltagePercent: number;
};

export const TRANSFORMER_CATALOG: Transformer[] = [
  {
    id: "trafo-500kva-13800-380",
    manufacturer: "Genérico",
    model: "Transformador Seco 500kVA",
    nominalPowerKva: 500,
    primaryVoltageV: 13800,
    secondaryVoltageV: 380,
    noLoadLossKw: 1.2,
    fullLoadLossKw: 5.5,
    // 6 % é o valor usual de placa para seco de 500 kVA em 13,8/0,38 kV. É
    // referência genérica, como o resto desta entrada: para um projeto real,
    // `ukr` vem da placa do transformador instalado, e muda o curto no QGBT
    // de forma direta.
    shortCircuitVoltagePercent: 6,
  },
];

export type Battery = {
  id: string;
  manufacturer: string;
  model: string;
  technology: "lead-acid" | "lithium-ion";
  nominalVoltageV: number;
  capacityAh: number;
  maxChargeCurrentA: number;
  maxDischargeCurrentA: number;
  roundTripEfficiencyPercent: number;
  dodMaxPercent: number;
};

export const BATTERY_CATALOG: Battery[] = [
  {
    id: "bat-lead-acid-12v-220ah",
    manufacturer: "Genérico",
    model: "Chumbo-Ácido Estacionária 12V 220Ah",
    technology: "lead-acid",
    nominalVoltageV: 12,
    capacityAh: 220,
    maxChargeCurrentA: 22, // 0.1C
    maxDischargeCurrentA: 44, // 0.2C
    roundTripEfficiencyPercent: 85,
    dodMaxPercent: 50,
  },
  {
    id: "bat-li-ion-48v-100ah",
    manufacturer: "Genérico",
    model: "Lítio-Íon Rack 48V 100Ah",
    technology: "lithium-ion",
    nominalVoltageV: 48,
    capacityAh: 100,
    maxChargeCurrentA: 50, // 0.5C
    maxDischargeCurrentA: 100, // 1C
    roundTripEfficiencyPercent: 95,
    dodMaxPercent: 90,
  }
];

export function resolveBattery(configuration: ElectricalConfiguration): Battery | undefined {
  if (!configuration.batteryId) return undefined;
  if (
    configuration.batterySnapshot &&
    configuration.batterySnapshot.id === configuration.batteryId
  ) {
    return configuration.batterySnapshot;
  }
  return BATTERY_CATALOG.find((b) => b.id === configuration.batteryId);
}

export type AcSegment = {
  id: string;
  label?: string;
  distanceM: number;
  crossSectionMm2: number;
  material: "copper" | "aluminum";
  voltageV?: number;
  phaseCount?: 1 | 3;
  parallelConductors?: number;
  reactanceOhmPerKm?: number;
  operatingTemperatureC?: number;
  ampacityA?: number;
};

export type ReactivePowerMode =
  | "fixed-power-factor"
  | "power-factor-curve"
  | "fixed-reactive-power"
  | "voltage-reactive-droop";

export type ReactivePowerDirection = "inductive" | "capacitive";

export type PowerFactorCurvePoint = {
  loadingPercent: number;
  powerFactor: number;
};

export type PumpOperatingPoint = {
  flowM3h: number;
  headM: number;
  efficiencyPercent: number;
};

export type MpptAllocation = {
  mpptIndex: number;
  strings: number;
};

export type ElectricalConfiguration = {
  schemaVersion?: 5;
  systemType?: "on-grid" | "off-grid" | "hybrid" | "pumping";
  auxiliaryGeneratorCapacityKw?: number;
  auxiliaryGeneratorMinimumLoadPercent?: number;
  waterDemandM3PerDay?: number;
  waterHeadM?: number;
  pumpEfficiencyPercent?: number;
  pumpNominalPowerKw?: number;
  pumpMinimumPowerPercent?: number;
  pumpMaximumFlowM3h?: number;
  waterTankCapacityM3?: number;
  waterTankInitialFillPercent?: number;
  pumpOperatingCurve?: PumpOperatingPoint[];
  moduleId: string;
  inverterId: string;
  batteryId?: string;
  moduleSnapshot?: PvModule;
  inverterSnapshot?: Inverter;
  batterySnapshot?: Battery;
  moduleRevisionId?: string;
  inverterRevisionId?: string;
  batteryRevisionId?: string;
  modulesPerString: number;
  totalStrings: number;
  inverterCount: number;
  batteryCount?: number;
  minimumAmbientTemperatureC: number;
  minimumCellOperatingTemperatureC: number;
  maximumCellTemperatureC: number;
  gridNodes?: Busbar[];
  gridLines?: CableSegment[];
  gridProtections?: ProtectionDevice[];
  shortCircuitSafetyFactor: number;
  powerFactor?: number;
  powerFactorCurve?: PowerFactorCurvePoint[];
  reactivePowerMode?: ReactivePowerMode;
  reactivePowerDirection?: ReactivePowerDirection;
  reactivePowerSetpointKvar?: number;
  gridOperatingVoltagePu?: number;
  qAtUnderVoltagePercent?: number;
  qAtOverVoltagePercent?: number;
  /**
   * Eletrônica por módulo. Quando presente, cada módulo opera no próprio MPP:
   * a janela MPPT do arranjo e o mismatch entre módulos deixam de se aplicar.
   */
  moduleElectronics?: ModuleElectronicsDevice;
  mpptAllocations?: MpptAllocation[];
  acSegments?: AcSegment[];
  acWiringDistanceM?: number;
  acWiringCrossSectionMm2?: number;
  acWiringMaterial?: "copper" | "aluminum";
  gridVoltageV?: number;
  gridPhaseCount?: 1 | 3;
  /** Rede coletora MT/AT e transformação até o ponto de conexão. */
  gridNetwork?: GridNetworkConfiguration;
};

export type ElectricalCalculation = {
  totalModules: number;
  dcPowerKw: number;
  acPowerKw: number;
  apparentPowerKva: number;
  reactivePowerKvar: number;
  activePowerAfterReactiveLimitKw: number;
  reactivePowerCurtailmentKw: number;
  dcAcRatio: number;
  stringsPerInverter: number;
  parallelStringsPerMppt: number;
  availableMppts: number;
  usedMppts: number;
  moduleVocColdV: number;
  moduleVmpColdV: number;
  moduleVmpHotV: number;
  moduleIscMaximumA: number;
  moduleImpMaximumA: number;
  stringVocColdV: number;
  stringVmpColdV: number;
  stringVmpStcV: number;
  stringVmpHotV: number;
  operatingCurrentPerMpptA: number;
  shortCircuitCurrentPerMpptA: number;
  acWiringResistanceOhm?: number;
  acWiringLossPercentAtNominal?: number;
  acVoltageDropPercent?: number;
  acCircuit?: AcCircuitResult;
  batteryNominalCapacityKwh?: number;
  batteryUsableCapacityKwh?: number;
  batteryMaxChargePowerKw?: number;
  batteryMaxDischargePowerKw?: number;
};

export type ReactivePowerDispatch = {
  requestedReactivePowerKvar: number;
  reactivePowerKvar: number;
  activePowerLimitKw: number;
  activePowerKw: number;
  curtailedActivePowerKw: number;
  apparentPowerKva: number;
  powerFactor: number;
  direction: ReactivePowerDirection;
};

export type AcSegmentResult = {
  id: string;
  label: string;
  inputActivePowerKw: number;
  outputActivePowerKw: number;
  reactivePowerKvar: number;
  apparentPowerKva: number;
  currentA: number;
  resistanceOhm: number;
  reactanceOhm: number;
  activeLossKw: number;
  voltageDropV: number;
  voltageDropPercent: number;
  ampacityUtilizationPercent?: number;
};

export type AcCircuitResult = {
  inputActivePowerKw: number;
  outputActivePowerKw: number;
  reactivePowerKvar: number;
  totalActiveLossKw: number;
  totalVoltageDropPercent: number;
  maximumCurrentA: number;
  maximumAmpacityUtilizationPercent?: number;
  segments: AcSegmentResult[];
};

export type ElectricalValidation = {
  id: string;
  severity: ElectricalSeverity;
  title: string;
  detail: string;
};

export const MODULE_CATALOG: PvModule[] = [
  {
    id: "pvbr-topcon-580",
    manufacturer: "PVBR Referência",
    model: "Mono TOPCon 580 W",
    technology: "N-type · 144 meias-células",
    pmaxW: 580,
    vocV: 51.8,
    vmpV: 43.6,
    iscA: 14.15,
    impA: 13.3,
    betaVocPercentC: -0.24,
    betaVmpPercentC: -0.29,
    alphaIscPercentC: 0.05,
    alphaImpPercentC: 0.04,
    gammaPmaxPercentC: -0.29,
    maxSystemVoltageV: 1500,
    widthM: 1.134,
    heightM: 2.278,
  },
  {
    id: "pvbr-topcon-620",
    manufacturer: "PVBR Referência",
    model: "Mono TOPCon 620 W",
    technology: "N-type · 132 meias-células",
    pmaxW: 620,
    vocV: 53.6,
    vmpV: 45.1,
    iscA: 14.62,
    impA: 13.75,
    betaVocPercentC: -0.23,
    betaVmpPercentC: -0.28,
    alphaIscPercentC: 0.05,
    alphaImpPercentC: 0.04,
    gammaPmaxPercentC: -0.28,
    maxSystemVoltageV: 1500,
    widthM: 1.134,
    heightM: 2.382,
  },
  {
    id: "pvbr-bifacial-705",
    manufacturer: "PVBR Referência",
    model: "Bifacial TOPCon 705 W",
    technology: "N-type bifacial · 132 meias-células",
    pmaxW: 705,
    vocV: 49.9,
    vmpV: 41.8,
    iscA: 17.85,
    impA: 16.87,
    betaVocPercentC: -0.24,
    betaVmpPercentC: -0.3,
    alphaIscPercentC: 0.05,
    alphaImpPercentC: 0.04,
    gammaPmaxPercentC: -0.29,
    maxSystemVoltageV: 1500,
    widthM: 1.303,
    heightM: 2.384,
  },
];

export const INVERTER_CATALOG: Inverter[] = [
  {
    id: "pvbr-string-60",
    manufacturer: "PVBR Referência",
    model: "String 60K-TL",
    topology: "String · trifásico",
    nominalAcKw: 60,
    maxDcPowerKw: 90,
    maxDcVoltageV: 1100,
    mpptMinVoltageV: 200,
    mpptMaxVoltageV: 1000,
    mpptCount: 6,
    inputPortsPerMppt: 2,
    maxInputCurrentPerMpptA: 40,
    maxShortCircuitCurrentPerMpptA: 50,
    nominalEfficiencyPercent: 98,
    maxEfficiencyPercent: 98.6,
  },
  {
    id: "pvbr-string-75",
    manufacturer: "PVBR Referência",
    model: "String 75K-TL",
    topology: "String · trifásico",
    nominalAcKw: 75,
    maxDcPowerKw: 112.5,
    maxDcVoltageV: 1100,
    mpptMinVoltageV: 200,
    mpptMaxVoltageV: 1000,
    mpptCount: 8,
    inputPortsPerMppt: 2,
    maxInputCurrentPerMpptA: 40,
    maxShortCircuitCurrentPerMpptA: 50,
    nominalEfficiencyPercent: 98.1,
    maxEfficiencyPercent: 98.7,
  },
  {
    id: "pvbr-string-125",
    manufacturer: "PVBR Referência",
    model: "String 125K-HV",
    topology: "String · alta tensão",
    nominalAcKw: 125,
    maxDcPowerKw: 187.5,
    maxDcVoltageV: 1500,
    mpptMinVoltageV: 500,
    mpptMaxVoltageV: 1400,
    mpptCount: 12,
    inputPortsPerMppt: 2,
    maxInputCurrentPerMpptA: 40,
    maxShortCircuitCurrentPerMpptA: 50,
    nominalEfficiencyPercent: 98.4,
    maxEfficiencyPercent: 99,
  },
];

export class EquipmentResolutionError extends Error {
  readonly kind: "module" | "inverter";
  readonly equipmentId: string;

  constructor(kind: "module" | "inverter", equipmentId: string, detail?: string) {
    super(
      detail ??
        `${kind === "module" ? "Módulo" : "Inversor"} ${equipmentId || "sem identificador"} não encontrado.`,
    );
    this.name = "EquipmentResolutionError";
    this.kind = kind;
    this.equipmentId = equipmentId;
  }
}

/**
 * Limite operacional por MPPT reconciliado entre as três formas usadas em
 * fichas OND: corrente explícita da entrada, Vmín para PNom (que implica
 * I=PnomDC/V) e corrente CC global. O menor valor positivo governa.
 */
export function inverterEffectiveMaxInputCurrentPerMpptA(
  inverter: Inverter,
) {
  const candidates: number[] = [];
  if (
    Number.isFinite(inverter.maxInputCurrentPerMpptA) &&
    inverter.maxInputCurrentPerMpptA > 0
  ) {
    candidates.push(inverter.maxInputCurrentPerMpptA);
  }
  if (
    Number.isFinite(inverter.minimumVoltageForNominalPowerV) &&
    inverter.minimumVoltageForNominalPowerV! > 0 &&
    Number.isFinite(inverter.nominalAcKw) &&
    inverter.nominalAcKw > 0 &&
    Number.isFinite(inverter.nominalEfficiencyPercent) &&
    inverter.nominalEfficiencyPercent > 0 &&
    Number.isInteger(inverter.mpptCount) &&
    inverter.mpptCount > 0
  ) {
    const nominalDcPowerW =
      (inverter.nominalAcKw * 1000) /
      (inverter.nominalEfficiencyPercent / 100);
    candidates.push(
      nominalDcPowerW /
        inverter.minimumVoltageForNominalPowerV! /
        inverter.mpptCount,
    );
  }
  if (
    Number.isFinite(inverter.maximumDcInputCurrentA) &&
    inverter.maximumDcInputCurrentA! > 0 &&
    Number.isInteger(inverter.mpptCount) &&
    inverter.mpptCount > 0
  ) {
    candidates.push(inverter.maximumDcInputCurrentA! / inverter.mpptCount);
  }
  return candidates.length ? Math.min(...candidates) : Number.NaN;
}

/**
 * Recomendação PVsyst para a perda de qualidade do módulo. A estimativa de
 * potência real fica em TolLow + 1/4 da faixa; como a configuração representa
 * perda, o sinal é invertido. Assim, -3…+3% resulta em +1,5% de perda e
 * 0…+3% resulta em -0,75% (ganho).
 */
export function moduleQualityLossRecommendationPercent(
  module: Pick<
    PvModule,
    "nominalPowerToleranceLowPercent" | "nominalPowerToleranceHighPercent"
  >,
) {
  const low = module.nominalPowerToleranceLowPercent;
  const high = module.nominalPowerToleranceHighPercent;
  if (
    !Number.isFinite(low) ||
    !Number.isFinite(high) ||
    low! > high!
  ) {
    return undefined;
  }
  const recommendation = -(low! + (high! - low!) / 4);
  return Math.abs(recommendation) < 1e-12 ? 0 : recommendation;
}

function cloneModule(module: PvModule): PvModule {
  return {
    ...module,
    ...(module.source ? { source: { ...module.source } } : {}),
    ...(module.oneDiode
      ? {
          oneDiode: {
            ...module.oneDiode,
            ...(module.oneDiode.reverseCharacteristic
              ? {
                  reverseCharacteristic: {
                    ...module.oneDiode.reverseCharacteristic,
                  },
                }
              : {}),
          },
        }
      : {}),
    ...(module.lowLightResponse
      ? { lowLightResponse: module.lowLightResponse.map((point) => ({ ...point })) }
      : {}),
    ...(module.spectralAirMassResponse
      ? { spectralAirMassResponse: module.spectralAirMassResponse.map((point) => ({ ...point })) }
      : {}),
  };
}

function cloneInverter(inverter: Inverter): Inverter {
  return {
    ...inverter,
    ...(inverter.source ? { source: { ...inverter.source } } : {}),
    ...(inverter.efficiencyCurve
      ? {
          efficiencyCurve: inverter.efficiencyCurve.map((point) => ({
            ...point,
          })),
        }
      : {}),
    ...(inverter.efficiencyCurves
      ? {
          efficiencyCurves: inverter.efficiencyCurves.map((curve) => ({
            ...curve,
            points: curve.points.map((point) => ({ ...point })),
          })),
        }
      : {}),
    ...(inverter.thermalDeratingCurve
      ? {
          thermalDeratingCurve: inverter.thermalDeratingCurve.map((point) => ({
            ...point,
          })),
        }
      : {}),
  };
}

/** Busca estrita no catálogo embarcado. IDs ausentes nunca usam outro item. */
export function findModule(id: string): PvModule {
  const moduleSpec = MODULE_CATALOG.find((item) => item.id === id);
  if (!moduleSpec) throw new EquipmentResolutionError("module", id);
  return moduleSpec;
}

/** Busca estrita no catálogo embarcado. IDs ausentes nunca usam outro item. */
export function findInverter(id: string): Inverter {
  const inverter = INVERTER_CATALOG.find((item) => item.id === id);
  if (!inverter) throw new EquipmentResolutionError("inverter", id);
  return inverter;
}

export function resolveModule(configuration: ElectricalConfiguration): PvModule {
  if (configuration.moduleSnapshot) {
    if (configuration.moduleSnapshot.id !== configuration.moduleId) {
      throw new EquipmentResolutionError(
        "module",
        configuration.moduleId,
        "O snapshot do módulo não corresponde ao ID selecionado.",
      );
    }
    return configuration.moduleSnapshot;
  }
  return findModule(configuration.moduleId);
}

export function resolveInverter(configuration: ElectricalConfiguration): Inverter {
  if (configuration.inverterSnapshot) {
    if (configuration.inverterSnapshot.id !== configuration.inverterId) {
      throw new EquipmentResolutionError(
        "inverter",
        configuration.inverterId,
        "O snapshot do inversor não corresponde ao ID selecionado.",
      );
    }
    return configuration.inverterSnapshot;
  }
  return findInverter(configuration.inverterId);
}

export function withEquipmentSnapshots(
  configuration: ElectricalConfiguration,
  moduleSpec: PvModule,
  inverterSpec: Inverter,
): ElectricalConfiguration {
  const moduleSnapshot = cloneModule(moduleSpec);
  const inverterSnapshot = cloneInverter(inverterSpec);
  return {
    ...configuration,
    schemaVersion: 5,
    moduleId: moduleSnapshot.id,
    inverterId: inverterSnapshot.id,
    moduleSnapshot,
    inverterSnapshot,
    moduleRevisionId:
      moduleSnapshot.source?.revisionId ??
      (configuration.moduleId === moduleSnapshot.id
        ? configuration.moduleRevisionId
        : undefined) ??
      moduleSnapshot.source?.checksum ??
      `catalog:${moduleSnapshot.id}`,
    inverterRevisionId:
      inverterSnapshot.source?.revisionId ??
      (configuration.inverterId === inverterSnapshot.id
        ? configuration.inverterRevisionId
        : undefined) ??
      inverterSnapshot.source?.checksum ??
      `catalog:${inverterSnapshot.id}`,
  };
}

/** Tecnologias em que a camada intrínseca exige o termo de recombinação. */
function isAmorphousTechnology(module: PvModule) {
  return /(amorph|a-si|asi|micromorph|tandem)/.test(
    module.technology.toLocaleLowerCase("en-US"),
  );
}

function hasCompleteOneDiode(module: PvModule) {
  const model = module.oneDiode;
  if (
    model?.model === "amorphous-recombination" &&
    !(
      Number.isFinite(model.recombinationParameterV) &&
      model.recombinationParameterV! > 0
    )
  ) {
    return false;
  }
  return Boolean(
    (model?.model === "crystalline-silicon" ||
      model?.model === "amorphous-recombination") &&
      Number.isInteger(module.cellsInSeries) &&
      module.cellsInSeries! > 0 &&
      Number.isFinite(model.seriesResistanceOhm) &&
      model.seriesResistanceOhm >= 0 &&
      Number.isFinite(model.shuntResistanceRefOhm) &&
      model.shuntResistanceRefOhm > 0 &&
      Number.isFinite(model.shuntResistanceZeroOhm) &&
      model.shuntResistanceZeroOhm >= model.shuntResistanceRefOhm &&
      Number.isFinite(model.shuntExponent) &&
      model.shuntExponent >= 0 &&
      Number.isFinite(model.diodeQualityFactor) &&
      model.diodeQualityFactor > 0 &&
      Number.isFinite(model.photocurrentRefA) &&
      model.photocurrentRefA > 0 &&
      Number.isFinite(model.saturationCurrentRefA) &&
      model.saturationCurrentRefA > 0 &&
      Number.isFinite(model.energyGapEv) &&
      model.energyGapEv > 0 &&
      Number.isFinite(model.temperatureCoefficientDiodeQualityPercentC),
  );
}

export function modulePowerModel(
  module: PvModule,
): "one-diode-csi" | "one-diode-amorphous" | "linear-gamma" {
  // O critério passou a ser o MODELO DECLARADO, e não o nome da tecnologia.
  // Antes, qualquer módulo cujo nome contivesse "thin", "CdTe" ou "CIGS" caía
  // no modelo linear mesmo trazendo um diodo completo do PAN — o que descartava
  // a física boa justamente nas tecnologias em que ela mais muda o resultado.
  if (!hasCompleteOneDiode(module)) return "linear-gamma";
  return module.oneDiode!.model === "amorphous-recombination"
    ? "one-diode-amorphous"
    : "one-diode-csi";
}

/**
 * Se o módulo resolve por curva I–V, qualquer que seja a variante.
 *
 * É o que quase todo consumidor quer saber: janela MPPT, layout por submódulo
 * e ponto de operação dependem de existir uma curva, não de ela ser de silício
 * cristalino. Comparar com `"one-diode-csi"` diretamente passou a ser um erro
 * silencioso quando o amorfo entrou.
 */
export function moduleUsesOneDiode(module: PvModule) {
  return modulePowerModel(module) !== "linear-gamma";
}

function linearModuleMppPowerW(
  module: PvModule,
  irradianceWm2: number,
  cellTemperatureC: number,
) {
  const irradianceFactor = Math.max(0, irradianceWm2) / 1000;
  const temperatureFactor = Math.max(
    0,
    1 +
      (module.gammaPmaxPercentC / 100) *
        (cellTemperatureC - 25),
  );
  return module.pmaxW * irradianceFactor * temperatureFactor;
}

function interpolateRelativeResponse(
  points: RelativeModuleResponsePoint[] | undefined,
  x: number,
) {
  if (!Array.isArray(points) || points.length < 2 || !Number.isFinite(x)) {
    return 1;
  }
  const ordered = points
    .map((point) => ({ x: Number(point.x), relativePercent: Number(point.relativePercent) }))
    .filter(
      (point) =>
        Number.isFinite(point.x) &&
        Number.isFinite(point.relativePercent) &&
        point.relativePercent >= 0 &&
        point.relativePercent <= 200,
    )
    .sort((left, right) => left.x - right.x);
  if (ordered.length < 2) return 1;
  if (x <= ordered[0].x) return ordered[0].relativePercent / 100;
  const last = ordered[ordered.length - 1];
  if (x >= last.x) return last.relativePercent / 100;
  const upperIndex = ordered.findIndex((point) => point.x >= x);
  const lower = ordered[Math.max(0, upperIndex - 1)];
  const upper = ordered[upperIndex];
  const weight = (x - lower.x) / Math.max(1e-9, upper.x - lower.x);
  return (
    lower.relativePercent +
    (upper.relativePercent - lower.relativePercent) * weight
  ) / 100;
}

export function moduleLowLightModifier(
  module: PvModule,
  irradianceWm2: number,
) {
  return interpolateRelativeResponse(module.lowLightResponse, irradianceWm2);
}

export function moduleSpectralAirMassModifier(
  module: PvModule,
  relativeAirMass: number,
) {
  return interpolateRelativeResponse(
    module.spectralAirMassResponse,
    relativeAirMass,
  );
}

export type OneDiodeOperatingParameters = {
  photocurrentA: number;
  saturationCurrentA: number;
  thermalVoltageV: number;
  seriesResistanceOhm: number;
  shuntResistanceOhm: number;
  /** Ausente no cristalino; presente só quando há recombinação a modelar. */
  recombination?: {
    /** d²/(μτ), em volts. */
    parameterV: number;
    /** Barreira interna do módulo inteiro, em volts. */
    builtInVoltageV: number;
  };
};

function oneDiodeOperatingParameters(
  module: PvModule,
  irradianceWm2: number,
  cellTemperatureC: number,
): OneDiodeOperatingParameters | null {
  if (!moduleUsesOneDiode(module) || !module.oneDiode) {
    return null;
  }
  const model = module.oneDiode;
  const irradianceRatio = Math.max(1e-6, irradianceWm2 / 1000);
  const temperatureK = Math.max(173.15, cellTemperatureC + 273.15);
  const referenceTemperatureK = 298.15;
  const alphaIscAperC =
    module.iscA * (module.alphaIscPercentC / 100);
  const photocurrentA = Math.max(
    0,
    irradianceRatio *
      (model.photocurrentRefA + alphaIscAperC * (cellTemperatureC - 25)),
  );
  const diodeQualityFactor = Math.max(
    0.1,
    model.diodeQualityFactor *
      (1 +
        (model.temperatureCoefficientDiodeQualityPercentC / 100) *
          (cellTemperatureC - 25)),
  );
  const boltzmannJPerK = 1.380649e-23;
  const elementaryChargeC = 1.602176634e-19;
  const thermalVoltageV =
    diodeQualityFactor *
    module.cellsInSeries! *
    boltzmannJPerK *
    temperatureK /
    elementaryChargeC;
  const energyGapJ = model.energyGapEv * elementaryChargeC;
  const saturationExponent = Math.max(
    -700,
    Math.min(
      700,
      (energyGapJ / (diodeQualityFactor * boltzmannJPerK)) *
        (1 / referenceTemperatureK - 1 / temperatureK),
    ),
  );
  const saturationCurrentA = Math.max(
    Number.MIN_VALUE,
    model.saturationCurrentRefA *
      Math.pow(temperatureK / referenceTemperatureK, 3) *
      Math.exp(saturationExponent),
  );
  const shuntDecayAtReference = Math.exp(-model.shuntExponent);
  const shuntResistanceBaseOhm = Math.max(
    0,
    (model.shuntResistanceRefOhm -
      model.shuntResistanceZeroOhm * shuntDecayAtReference) /
      Math.max(1e-12, 1 - shuntDecayAtReference),
  );
  const shuntResistanceOhm = Math.max(
    1e-6,
    shuntResistanceBaseOhm +
      (model.shuntResistanceZeroOhm - shuntResistanceBaseOhm) *
        Math.exp(-model.shuntExponent * irradianceRatio),
  );
  return {
    photocurrentA,
    saturationCurrentA,
    thermalVoltageV,
    seriesResistanceOhm: model.seriesResistanceOhm,
    shuntResistanceOhm,
    ...(model.model === "amorphous-recombination" &&
    Number.isFinite(model.recombinationParameterV) &&
    model.recombinationParameterV! > 0
      ? {
          recombination: {
            parameterV: model.recombinationParameterV!,
            builtInVoltageV:
              (model.builtInVoltagePerCellV ?? 0.9) * module.cellsInSeries!,
          },
        }
      : {}),
  };
}

function oneDiodeResidual(
  currentA: number,
  voltageV: number,
  parameters: OneDiodeOperatingParameters,
) {
  const junctionVoltageV =
    voltageV + currentA * parameters.seriesResistanceOhm;
  const exponent = Math.min(700, junctionVoltageV / parameters.thermalVoltageV);
  return (
    parameters.photocurrentA -
    parameters.saturationCurrentA * (Math.exp(exponent) - 1) -
    junctionVoltageV / parameters.shuntResistanceOhm -
    recombinationCurrentA(junctionVoltageV, parameters) -
    currentA
  );
}

/**
 * Perda por recombinação na camada intrínseca (Mertens).
 *
 *   I_rec = I_ph · (d²/μτ) / (V_bi − V_j)
 *
 * O denominador é a margem que ainda existe até a barreira interna: quanto
 * mais a junção se aproxima dela, mais fraco fica o campo que separa os
 * portadores e mais eles recombinam. É por isso que o joelho da curva do
 * amorfo é arredondado, e não anguloso como o do cristalino.
 *
 * Perto de V_bi o termo diverge. O denominador é limitado por baixo para que a
 * corrente saia grande — o que empurra a solução para longe dali — em vez de
 * virar infinito ou trocar de sinal, que devolveria potência inventada.
 */
function recombinationCurrentA(
  junctionVoltageV: number,
  parameters: OneDiodeOperatingParameters,
) {
  const recombination = parameters.recombination;
  if (!recombination) return 0;
  const headroomV = Math.max(
    1e-3,
    recombination.builtInVoltageV - junctionVoltageV,
  );
  return (
    (parameters.photocurrentA * recombination.parameterV) / headroomV
  );
}

function oneDiodeCurrentAtVoltage(
  voltageV: number,
  parameters: OneDiodeOperatingParameters,
) {
  if (oneDiodeResidual(0, voltageV, parameters) <= 0) return 0;
  let lowerA = 0;
  let upperA = Math.max(1, parameters.photocurrentA * 1.25);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    if (oneDiodeResidual(upperA, voltageV, parameters) <= 0) break;
    upperA *= 2;
  }
  for (let iteration = 0; iteration < 42; iteration += 1) {
    const midpointA = (lowerA + upperA) / 2;
    if (oneDiodeResidual(midpointA, voltageV, parameters) > 0) {
      lowerA = midpointA;
    } else {
      upperA = midpointA;
    }
  }
  return (lowerA + upperA) / 2;
}

function oneDiodeOpenCircuitVoltage(
  module: PvModule,
  cellTemperatureC: number,
  parameters: OneDiodeOperatingParameters,
) {
  const temperatureVocV = Math.max(
    0.1,
    module.vocV *
      (1 +
        (module.betaVocPercentC / 100) *
          (cellTemperatureC - 25)),
  );
  const idealVocV =
    parameters.thermalVoltageV *
    Math.log1p(parameters.photocurrentA / parameters.saturationCurrentA);
  let lowerV = 0;
  let upperV = Math.max(1, temperatureVocV * 1.25, idealVocV * 1.1);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    if (oneDiodeResidual(0, upperV, parameters) <= 0) break;
    upperV *= 1.5;
  }
  for (let iteration = 0; iteration < 42; iteration += 1) {
    const midpointV = (lowerV + upperV) / 2;
    if (oneDiodeResidual(0, midpointV, parameters) > 0) {
      lowerV = midpointV;
    } else {
      upperV = midpointV;
    }
  }
  return (lowerV + upperV) / 2;
}

/**
 * Ponto de operação do módulo resolvido sobre a curva I–V de um diodo. Só
 * existe quando o módulo tem parâmetros completos: o caminho linear-gamma
 * conhece potência mas não tensão, então devolve `null` em vez de inventar um
 * par tensão/corrente que o inversor não poderia ter enxergado.
 */
export type ModuleIvSolution = {
  mppVoltageV: number;
  mppCurrentA: number;
  mppPowerW: number;
  openCircuitVoltageV: number;
  parameters: OneDiodeOperatingParameters;
};

export function moduleIvSolution(
  module: PvModule,
  irradianceWm2: number,
  cellTemperatureC: number,
): ModuleIvSolution | null {
  if (
    !Number.isFinite(irradianceWm2) ||
    !Number.isFinite(cellTemperatureC) ||
    irradianceWm2 <= 0
  ) {
    return null;
  }
  const parameters = oneDiodeOperatingParameters(
    module,
    irradianceWm2,
    cellTemperatureC,
  );
  if (!parameters || parameters.photocurrentA <= 0) return null;
  const openCircuitVoltageV = oneDiodeOpenCircuitVoltage(
    module,
    cellTemperatureC,
    parameters,
  );
  if (!Number.isFinite(openCircuitVoltageV) || openCircuitVoltageV <= 0) {
    return null;
  }
  const goldenRatio = (Math.sqrt(5) - 1) / 2;
  let lowerV = 0;
  let upperV = openCircuitVoltageV;
  let firstV = upperV - goldenRatio * (upperV - lowerV);
  let secondV = lowerV + goldenRatio * (upperV - lowerV);
  let firstPowerW =
    firstV * oneDiodeCurrentAtVoltage(firstV, parameters);
  let secondPowerW =
    secondV * oneDiodeCurrentAtVoltage(secondV, parameters);
  for (let iteration = 0; iteration < 34; iteration += 1) {
    if (firstPowerW > secondPowerW) {
      upperV = secondV;
      secondV = firstV;
      secondPowerW = firstPowerW;
      firstV = upperV - goldenRatio * (upperV - lowerV);
      firstPowerW = firstV * oneDiodeCurrentAtVoltage(firstV, parameters);
    } else {
      lowerV = firstV;
      firstV = secondV;
      firstPowerW = secondPowerW;
      secondV = lowerV + goldenRatio * (upperV - lowerV);
      secondPowerW = secondV * oneDiodeCurrentAtVoltage(secondV, parameters);
    }
  }
  const mppVoltageV = firstPowerW > secondPowerW ? firstV : secondV;
  const mppPowerW = Math.max(firstPowerW, secondPowerW);
  if (
    !Number.isFinite(mppPowerW) ||
    mppPowerW <= 0 ||
    !Number.isFinite(mppVoltageV) ||
    mppVoltageV <= 0
  ) {
    return null;
  }
  return {
    mppVoltageV,
    mppCurrentA: mppPowerW / mppVoltageV,
    mppPowerW,
    openCircuitVoltageV,
    parameters,
  };
}

/**
 * Corrente do módulo em uma tensão imposta pelo inversor, sobre a mesma curva
 * que produziu o MPP. Acima da tensão de circuito aberto não há corrente.
 */
export function moduleCurrentAtVoltageA(
  solution: ModuleIvSolution,
  voltageV: number,
) {
  if (!Number.isFinite(voltageV) || voltageV <= 0) return 0;
  if (voltageV >= solution.openCircuitVoltageV) return 0;
  return oneDiodeCurrentAtVoltage(voltageV, solution.parameters);
}

export function moduleMppPowerW(
  module: PvModule,
  irradianceWm2: number,
  cellTemperatureC: number,
) {
  if (
    !Number.isFinite(irradianceWm2) ||
    !Number.isFinite(cellTemperatureC) ||
    irradianceWm2 <= 0
  ) {
    return 0;
  }
  const basePowerW =
    moduleIvSolution(module, irradianceWm2, cellTemperatureC)?.mppPowerW ??
    linearModuleMppPowerW(module, irradianceWm2, cellTemperatureC);
  return basePowerW * moduleLowLightModifier(module, irradianceWm2);
}

/**
 * Tensão do módulo, à direita do MPP, em que a corrente cai até o alvo. A
 * curva I–V é monotonicamente decrescente nessa faixa, então uma bisseção
 * resolve o ponto que o inversor assume ao limitar a corrente de entrada.
 */
function moduleVoltageForCurrentV(
  solution: ModuleIvSolution,
  targetCurrentA: number,
  fromVoltageV: number,
  toVoltageV: number,
) {
  let lowerV = fromVoltageV;
  let upperV = toVoltageV;
  for (let iteration = 0; iteration < 42; iteration += 1) {
    const midpointV = (lowerV + upperV) / 2;
    if (moduleCurrentAtVoltageA(solution, midpointV) > targetCurrentA) {
      lowerV = midpointV;
    } else {
      upperV = midpointV;
    }
  }
  return (lowerV + upperV) / 2;
}

export type ArrayOperatingPointStatus =
  | "mpp"
  | "clamped-voltage-high"
  | "clamped-voltage-low"
  | "clamped-current"
  | "blocked-mppt-window"
  | "blocked-overvoltage";

export type ArrayOperatingPoint = {
  status: ArrayOperatingPointStatus;
  /** Tensão de operação da string inteira, nos terminais do inversor. */
  stringVoltageV: number;
  /** Corrente de uma entrada MPPT, somando as strings ligadas nela. */
  mpptCurrentA: number;
  /** Tensão de circuito aberto da string na temperatura da hora. */
  stringOpenCircuitVoltageV: number;
  /** Razão entre a potência realizável e a potência do MPP livre. */
  ratio: number;
};

/**
 * Ponto de operação do gerador visto por uma entrada MPPT, considerando a
 * janela de tensão, a corrente máxima de entrada e a tensão CC máxima do
 * inversor. Devolve `null` quando o módulo não tem curva I–V: sem tensão não
 * existe janela a respeitar, e aproximar seria inventar uma restrição.
 *
 * A ordem das restrições segue o equipamento real: a proteção por sobretensão
 * vem primeiro, depois a janela de rastreamento e por último o limite de
 * corrente, que empurra a operação para a direita do MPP.
 *
 * O modelo assume strings idênticas e igualmente distribuídas entre as
 * entradas. Sombreamento desigual entre strings de uma mesma entrada continua
 * fora do escopo — isso é Module Layout.
 */
export function arrayOperatingPoint(
  solution: ModuleIvSolution,
  inverter: Inverter,
  modulesPerString: number,
  stringsPerMppt: number,
): ArrayOperatingPoint | null {
  if (
    !Number.isFinite(modulesPerString) ||
    modulesPerString <= 0 ||
    !Number.isFinite(stringsPerMppt) ||
    stringsPerMppt <= 0
  ) {
    return null;
  }
  const stringOpenCircuitVoltageV =
    modulesPerString * solution.openCircuitVoltageV;
  if (stringOpenCircuitVoltageV > inverter.maxDcVoltageV) {
    return {
      status: "blocked-overvoltage",
      stringVoltageV: 0,
      mpptCurrentA: 0,
      stringOpenCircuitVoltageV,
      ratio: 0,
    };
  }

  const moduleWindowMinV = inverter.mpptMinVoltageV / modulesPerString;
  const moduleWindowMaxV = inverter.mpptMaxVoltageV / modulesPerString;
  let status: ArrayOperatingPointStatus = "mpp";
  let moduleVoltageV = Number.isFinite(inverter.fixedOperatingVoltageV)
    ? inverter.fixedOperatingVoltageV! / modulesPerString
    : solution.mppVoltageV;
  const outsideMpptWindow =
    !Number.isFinite(inverter.fixedOperatingVoltageV) &&
    (moduleVoltageV > moduleWindowMaxV || moduleVoltageV < moduleWindowMinV);
  if (outsideMpptWindow && inverter.mpptWindowMode === "cut") {
    return {
      status: "blocked-mppt-window",
      stringVoltageV: modulesPerString * moduleVoltageV,
      mpptCurrentA: 0,
      stringOpenCircuitVoltageV,
      ratio: 0,
    };
  }
  if (Number.isFinite(inverter.fixedOperatingVoltageV)) {
    status = moduleVoltageV >= solution.mppVoltageV
      ? "clamped-voltage-high"
      : "clamped-voltage-low";
  } else if (moduleVoltageV > moduleWindowMaxV) {
    moduleVoltageV = moduleWindowMaxV;
    status = "clamped-voltage-high";
  } else if (moduleVoltageV < moduleWindowMinV) {
    moduleVoltageV = moduleWindowMinV;
    status = "clamped-voltage-low";
  }
  let moduleCurrentA =
    status === "mpp"
      ? solution.mppCurrentA
      : moduleCurrentAtVoltageA(solution, moduleVoltageV);

  const maxInputCurrentPerMpptA =
    inverterEffectiveMaxInputCurrentPerMpptA(inverter);
  const maxModuleCurrentA = maxInputCurrentPerMpptA / stringsPerMppt;
  if (moduleCurrentA > maxModuleCurrentA) {
    // O inversor só reduz corrente subindo a tensão, e nunca acima da janela.
    const ceilingV = Math.min(
      solution.openCircuitVoltageV,
      moduleWindowMaxV,
    );
    if (ceilingV > moduleVoltageV) {
      moduleVoltageV = moduleVoltageForCurrentV(
        solution,
        maxModuleCurrentA,
        moduleVoltageV,
        ceilingV,
      );
      moduleCurrentA = moduleCurrentAtVoltageA(solution, moduleVoltageV);
    }
    if (moduleCurrentA > maxModuleCurrentA) {
      // Topo da janela alcançado e a corrente ainda excede: o equipamento
      // limita no hardware e o excedente é perdido.
      moduleCurrentA = maxModuleCurrentA;
    }
    status = "clamped-current";
  }

  const powerW = moduleVoltageV * moduleCurrentA;
  const ratio =
    solution.mppPowerW > 0
      ? Math.min(1, Math.max(0, powerW / solution.mppPowerW))
      : 0;
  return {
    status,
    stringVoltageV: modulesPerString * moduleVoltageV,
    mpptCurrentA: stringsPerMppt * moduleCurrentA,
    stringOpenCircuitVoltageV,
    ratio,
  };
}

/**
 * Conveniência para chamadores fora do laço horário, que não mantêm um cache
 * da curva I–V. Devolve `null` quando o módulo não é one-diode.
 */
export function moduleArrayOperatingPoint(
  module: PvModule,
  inverter: Inverter,
  modulesPerString: number,
  stringsPerMppt: number,
  irradianceWm2: number,
  cellTemperatureC: number,
): ArrayOperatingPoint | null {
  const solution = moduleIvSolution(module, irradianceWm2, cellTemperatureC);
  if (!solution) return null;
  return arrayOperatingPoint(
    solution,
    inverter,
    modulesPerString,
    stringsPerMppt,
  );
}

export function calculateCellTemperatureC(
  module: PvModule,
  planeOfArrayIrradianceWm2: number,
  ambientTemperatureC: number,
  windSpeedMs: number,
  thermalU0Wm2K: number,
  thermalU1Wm2KPerMs: number,
) {
  if (
    !Number.isFinite(planeOfArrayIrradianceWm2) ||
    planeOfArrayIrradianceWm2 <= 0
  ) {
    return ambientTemperatureC;
  }
  const heatTransferCoefficient =
    thermalU0Wm2K + thermalU1Wm2KPerMs * Math.max(0, windSpeedMs);
  if (!Number.isFinite(heatTransferCoefficient) || heatTransferCoefficient <= 0) {
    return ambientTemperatureC;
  }
  const absorptionFactor = Number.isFinite(module.absorptionFactor)
    ? Math.min(1, Math.max(0, module.absorptionFactor!))
    : 0.9;
  const moduleAreaM2 = module.widthM * module.heightM;
  let cellTemperatureC =
    ambientTemperatureC +
    (absorptionFactor * planeOfArrayIrradianceWm2) /
      heatTransferCoefficient;
  for (let iteration = 0; iteration < 12; iteration += 1) {
    const modulePowerW = moduleMppPowerW(
      module,
      planeOfArrayIrradianceWm2,
      cellTemperatureC,
    );
    const efficiency =
      moduleAreaM2 > 0
        ? Math.min(
            0.5,
            Math.max(
              0,
              modulePowerW /
                (planeOfArrayIrradianceWm2 * moduleAreaM2),
            ),
          )
        : 0;
    const nextTemperatureC =
      ambientTemperatureC +
      (absorptionFactor * (1 - efficiency) * planeOfArrayIrradianceWm2) /
        heatTransferCoefficient;
    if (Math.abs(nextTemperatureC - cellTemperatureC) < 0.001) {
      return nextTemperatureC;
    }
    cellTemperatureC = (cellTemperatureC + nextTemperatureC) / 2;
  }
  return cellTemperatureC;
}

function normalizedEfficiencyPoints(points: unknown) {
  if (!Array.isArray(points) || points.length < 2) return null;
  const normalized = points
    .map((point) => ({
      inputPowerFraction: Number(point?.inputPowerFraction),
      efficiencyPercent: Number(point?.efficiencyPercent),
    }))
    .sort((left, right) => left.inputPowerFraction - right.inputPowerFraction);
  if (
    normalized.some(
      (point, index) =>
        !Number.isFinite(point.inputPowerFraction) ||
        point.inputPowerFraction < 0 ||
        !Number.isFinite(point.efficiencyPercent) ||
        point.efficiencyPercent <= 0 ||
        point.efficiencyPercent > 100 ||
        (index > 0 &&
          point.inputPowerFraction <=
            normalized[index - 1].inputPowerFraction),
    )
  ) {
    return null;
  }
  return normalized;
}

function normalizedEfficiencyCurve(inverter: Inverter) {
  return normalizedEfficiencyPoints(inverter.efficiencyCurve);
}

/**
 * Conjunto de curvas de eficiência indexadas pela tensão CC de entrada. O
 * PVsyst publica até três tensões por inversor no arquivo OND. Um conjunto com
 * uma curva só não é um conjunto: cai no caminho de curva única para manter o
 * resultado idêntico. Um conjunto malformado é rejeitado por inteiro, em vez
 * de aproveitar as curvas que sobraram.
 */
function normalizedEfficiencyCurves(inverter: Inverter) {
  const curves = inverter.efficiencyCurves;
  if (!Array.isArray(curves) || curves.length < 2 || curves.length > 3) {
    return null;
  }
  const normalized = curves
    .map((curve) => ({
      inputVoltageV: Number(curve?.inputVoltageV),
      points: normalizedEfficiencyPoints(curve?.points),
    }))
    .sort((left, right) => left.inputVoltageV - right.inputVoltageV);
  if (
    normalized.some(
      (curve, index) =>
        !Number.isFinite(curve.inputVoltageV) ||
        curve.inputVoltageV <= 0 ||
        curve.points === null ||
        (index > 0 &&
          curve.inputVoltageV <= normalized[index - 1].inputVoltageV),
    )
  ) {
    return null;
  }
  return normalized as {
    inputVoltageV: number;
    points: InverterEfficiencyPoint[];
  }[];
}

/**
 * Um conjunto Sandia incompleto é rejeitado por inteiro. Faltando um
 * coeficiente, a expressão continua avaliando e devolve um número plausível e
 * errado — que é pior do que cair no polinômio nominal declarado.
 *
 * `Pdco` maior que `Pso` não é rigor formal: `A - B` é o denominador da
 * expressão, e a igualdade a faz explodir.
 */
function normalizedSandiaModel(inverter: Inverter) {
  const model = inverter.sandiaModel;
  if (!model || typeof model !== "object") return null;
  const numbers = [
    model.nominalAcPowerW,
    model.nominalDcPowerW,
    model.referenceDcVoltageV,
    model.startPowerW,
    model.c0,
    model.c1,
    model.c2,
    model.c3,
  ];
  if (numbers.some((value) => !Number.isFinite(Number(value)))) return null;
  if (
    model.nominalAcPowerW <= 0 ||
    model.nominalDcPowerW <= 0 ||
    model.referenceDcVoltageV <= 0 ||
    model.startPowerW < 0 ||
    model.nominalDcPowerW <= model.startPowerW
  ) {
    return null;
  }
  return model;
}

/**
 * Potência CA pelo modelo Sandia, em kW.
 *
 * `inputPowerKw` entra inteiro, sem descontar o limiar: `Pso` já aparece
 * dentro da expressão como `B`. Descontar antes subtrairia a partida duas
 * vezes.
 *
 * Sem tensão de operação conhecida, avalia-se em `Vdco`, onde os termos de
 * tensão se anulam por construção — o mesmo resultado que o ensaio de
 * referência, e nenhuma extrapolação inventada.
 */
function sandiaOutputPowerKw(
  model: InverterSandiaModel,
  inputPowerKw: number,
  operatingVoltageV: number | undefined,
) {
  const inputPowerW = inputPowerKw * 1000;
  const voltageV =
    Number.isFinite(operatingVoltageV) && (operatingVoltageV as number) > 0
      ? (operatingVoltageV as number)
      : model.referenceDcVoltageV;
  // O corte usa `Pso` BRUTO, e nao o ajustado pela tensao. Nao e descuido: o
  // modelo original decide se o inversor acorda pela potencia de partida
  // medida, e so depois corrige a curva pela tensao. Usar o ajustado nos dois
  // lugares parece mais coerente e diverge do ensaio — foram 17 pontos em
  // 163.200, todos em tensao longe da referencia, e todos com o inversor
  // convertendo quando deveria estar dormindo.
  if (inputPowerW < model.startPowerW) return 0;
  const voltageOffset = voltageV - model.referenceDcVoltageV;
  const a = model.nominalDcPowerW * (1 + model.c1 * voltageOffset);
  const b = model.startPowerW * (1 + model.c2 * voltageOffset);
  const c = model.c0 * (1 + model.c3 * voltageOffset);
  if (!(a > b) || inputPowerW <= b) return 0;
  const headroom = a - b;
  const excess = inputPowerW - b;
  const outputW =
    (model.nominalAcPowerW / headroom - c * headroom) * excess +
    c * excess * excess;
  if (!Number.isFinite(outputW) || outputW <= 0) return 0;
  return Math.min(model.nominalAcPowerW, outputW) / 1000;
}

export function inverterPowerModel(
  inverter: Inverter,
):
  | "sandia"
  | "voltage-efficiency-curves"
  | "efficiency-curve"
  | "nominal-polynomial" {
  if (normalizedSandiaModel(inverter)) return "sandia";
  if (normalizedEfficiencyCurves(inverter)) return "voltage-efficiency-curves";
  return normalizedEfficiencyCurve(inverter)
    ? "efficiency-curve"
    : "nominal-polynomial";
}

function interpolatedCurveOutputPowerKw(
  curve: InverterEfficiencyPoint[],
  nominalDcPowerKw: number,
  thresholdPowerKw: number,
  inputPowerKw: number,
) {
  const powerPoints = curve
    .map((point) => {
      const inputKw = point.inputPowerFraction * nominalDcPowerKw;
      return {
        inputKw,
        outputKw: inputKw * (point.efficiencyPercent / 100),
      };
    })
    .filter((point) => point.inputKw > thresholdPowerKw);
  if (powerPoints.length === 0) return 0;
  powerPoints.unshift({ inputKw: thresholdPowerKw, outputKw: 0 });
  if (inputPowerKw <= powerPoints[0].inputKw) return 0;
  let left = powerPoints[0];
  let right = powerPoints[1];
  for (let index = 1; index < powerPoints.length; index += 1) {
    right = powerPoints[index];
    if (inputPowerKw <= right.inputKw) {
      left = powerPoints[index - 1];
      break;
    }
    left = powerPoints[Math.max(0, index - 1)];
    right = powerPoints[index];
  }
  const spanKw = right.inputKw - left.inputKw;
  const position = spanKw > 0 ? (inputPowerKw - left.inputKw) / spanKw : 0;
  return Math.min(
    inputPowerKw,
    Math.max(0, left.outputKw + (right.outputKw - left.outputKw) * position),
  );
}

/**
 * Saída das curvas OND em função da tensão CC. Com três perfis o PVsyst usa
 * interpolação parabólica; com dois, a única interpolação determinada é a
 * linear. Fora da faixa declarada vale o perfil mais próximo, sem extrapolar.
 */
function voltageInterpolatedCurveOutputPowerKw(
  curves: { inputVoltageV: number; points: InverterEfficiencyPoint[] }[],
  nominalDcPowerKw: number,
  thresholdPowerKw: number,
  inputPowerKw: number,
  operatingVoltageV: number | undefined,
  nominalDcVoltageV: number | undefined,
) {
  const voltageV = Number.isFinite(operatingVoltageV)
    ? operatingVoltageV!
    : Number.isFinite(nominalDcVoltageV)
      ? nominalDcVoltageV!
      : curves[Math.floor(curves.length / 2)].inputVoltageV;
  if (voltageV <= curves[0].inputVoltageV) {
    return interpolatedCurveOutputPowerKw(
      curves[0].points,
      nominalDcPowerKw,
      thresholdPowerKw,
      inputPowerKw,
    );
  }
  const last = curves[curves.length - 1];
  if (voltageV >= last.inputVoltageV) {
    return interpolatedCurveOutputPowerKw(
      last.points,
      nominalDcPowerKw,
      thresholdPowerKw,
      inputPowerKw,
    );
  }
  const outputsKw = curves.map((curve) =>
    interpolatedCurveOutputPowerKw(
      curve.points,
      nominalDcPowerKw,
      thresholdPowerKw,
      inputPowerKw,
    ),
  );
  if (curves.length === 3) {
    let outputPowerKw = 0;
    for (let index = 0; index < curves.length; index += 1) {
      let basis = 1;
      for (let other = 0; other < curves.length; other += 1) {
        if (other === index) continue;
        basis *=
          (voltageV - curves[other].inputVoltageV) /
          (curves[index].inputVoltageV - curves[other].inputVoltageV);
      }
      outputPowerKw += outputsKw[index] * basis;
    }
    return Math.min(inputPowerKw, Math.max(0, outputPowerKw));
  }
  let upperIndex = 1;
  while (
    upperIndex < curves.length - 1 &&
    curves[upperIndex].inputVoltageV < voltageV
  ) {
    upperIndex += 1;
  }
  const lowerIndex = upperIndex - 1;
  const span =
    curves[upperIndex].inputVoltageV - curves[lowerIndex].inputVoltageV;
  const weight = span > 0
    ? (voltageV - curves[lowerIndex].inputVoltageV) / span
    : 0;
  return Math.min(
    inputPowerKw,
    Math.max(
      0,
      outputsKw[lowerIndex] +
        (outputsKw[upperIndex] - outputsKw[lowerIndex]) * weight,
    ),
  );
}

export function inverterThermalPowerLimitKw(
  inverter: Inverter,
  ambientTemperatureC: number,
) {
  const nominalLimitKw = Number.isFinite(inverter.maximumAcPowerKw)
    ? Math.max(inverter.nominalAcKw, inverter.maximumAcPowerKw!)
    : inverter.nominalAcKw;
  const curve = inverter.thermalDeratingCurve;
  if (!Array.isArray(curve) || curve.length < 2 || !Number.isFinite(ambientTemperatureC)) {
    return nominalLimitKw;
  }
  const ordered = curve
    .map((point) => ({
      ambientTemperatureC: Number(point.ambientTemperatureC),
      maximumAcPowerFraction: Number(point.maximumAcPowerFraction),
    }))
    .filter(
      (point) =>
        Number.isFinite(point.ambientTemperatureC) &&
        Number.isFinite(point.maximumAcPowerFraction) &&
        point.maximumAcPowerFraction >= 0 &&
        point.maximumAcPowerFraction <= 2,
    )
    .sort((left, right) => left.ambientTemperatureC - right.ambientTemperatureC);
  if (ordered.length < 2) return nominalLimitKw;
  let fraction: number;
  if (ambientTemperatureC <= ordered[0].ambientTemperatureC) {
    fraction = ordered[0].maximumAcPowerFraction;
  } else if (ambientTemperatureC >= ordered[ordered.length - 1].ambientTemperatureC) {
    fraction = ordered[ordered.length - 1].maximumAcPowerFraction;
  } else {
    const upperIndex = ordered.findIndex(
      (point) => point.ambientTemperatureC >= ambientTemperatureC,
    );
    const lower = ordered[upperIndex - 1];
    const upper = ordered[upperIndex];
    const weight =
      (ambientTemperatureC - lower.ambientTemperatureC) /
      (upper.ambientTemperatureC - lower.ambientTemperatureC);
    fraction =
      lower.maximumAcPowerFraction +
      (upper.maximumAcPowerFraction - lower.maximumAcPowerFraction) * weight;
  }
  return Math.max(0, Math.min(nominalLimitKw, nominalLimitKw * fraction));
}

/**
 * Potência CA de um inversor. `clipAtNominal=false` expõe a saída antes
 * do clipping para que o balanço de perdas mantenha conversão e clipping
 * em etapas independentes.
 *
 * `operatingVoltageV` seleciona entre as curvas de eficiência por tensão
 * quando o equipamento as declara. Sem tensão, ou com uma curva única, o
 * resultado é o mesmo de antes.
 */
export function inverterAcPowerKw(
  inverter: Inverter,
  inputPowerKw: number,
  clipAtNominal = true,
  operatingVoltageV?: number,
  ambientTemperatureC = 25,
) {
  if (!Number.isFinite(inputPowerKw) || inputPowerKw <= 0) return 0;
  const thresholdPowerKw = Number.isFinite(inverter.thresholdPowerKw)
    ? Math.max(0, inverter.thresholdPowerKw!)
    : 0;
  if (inputPowerKw <= thresholdPowerKw) return 0;
  const convertibleInputPowerKw = inputPowerKw - thresholdPowerKw;
  const nominalEfficiency = Math.min(
    1,
    Math.max(0.01, inverter.nominalEfficiencyPercent / 100),
  );
  const nominalDcPowerKw = inverter.nominalAcKw / nominalEfficiency;
  const sandia = normalizedSandiaModel(inverter);
  const voltageCurves = sandia ? null : normalizedEfficiencyCurves(inverter);
  const curve =
    sandia || voltageCurves ? null : normalizedEfficiencyCurve(inverter);
  let outputPowerKw: number;
  if (sandia) {
    outputPowerKw = sandiaOutputPowerKw(
      sandia,
      inputPowerKw,
      operatingVoltageV ?? inverter.nominalDcVoltageV,
    );
  } else if (voltageCurves) {
    outputPowerKw = voltageInterpolatedCurveOutputPowerKw(
      voltageCurves,
      nominalDcPowerKw,
      thresholdPowerKw,
      inputPowerKw,
      operatingVoltageV,
      inverter.nominalDcVoltageV,
    );
  } else if (curve) {
    outputPowerKw = interpolatedCurveOutputPowerKw(
      curve,
      nominalDcPowerKw,
      thresholdPowerKw,
      inputPowerKw,
    );
  } else {
    const loadRatio = convertibleInputPowerKw / nominalDcPowerKw;
    const referenceInverterEfficiency = 0.9637;
    const efficiency =
      loadRatio > 0
        ? Math.min(
            1,
            Math.max(
              0,
              (nominalEfficiency / referenceInverterEfficiency) *
                (-0.0162 * loadRatio -
                  0.0059 / loadRatio +
                  0.9858),
            ),
          )
        : 0;
    outputPowerKw = convertibleInputPowerKw * efficiency;
  }
  const thermalLimitKw = inverterThermalPowerLimitKw(
    inverter,
    ambientTemperatureC,
  );
  return clipAtNominal
    ? inverter.overloadMode === "cut" ||
      inverter.overloadMode === "cut-until-morning"
      ? outputPowerKw > thermalLimitKw
        ? 0
        : outputPowerKw
      : Math.min(thermalLimitKw, outputPowerKw)
    : outputPowerKw;
}

function positiveInteger(value: number) {
  return Math.max(1, Math.round(Number.isFinite(value) ? value : 1));
}

function bounded(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

export function calculateReactivePowerDispatch(
  requestedActivePowerKw: number,
  apparentPowerLimitKva: number,
  configuration: Pick<
    ElectricalConfiguration,
    | "powerFactor"
    | "powerFactorCurve"
    | "reactivePowerMode"
    | "reactivePowerDirection"
    | "reactivePowerSetpointKvar"
    | "gridOperatingVoltagePu"
    | "qAtUnderVoltagePercent"
    | "qAtOverVoltagePercent"
  >,
): ReactivePowerDispatch {
  const activeRequest = Math.max(0, requestedActivePowerKw);
  const apparentLimit = Math.max(0, apparentPowerLimitKva);
  const direction = configuration.reactivePowerDirection ?? "inductive";
  const sign = direction === "capacitive" ? -1 : 1;
  const mode = configuration.reactivePowerMode ?? "fixed-power-factor";
  let requestedReactivePowerKvar = 0;

  if (mode === "fixed-reactive-power") {
    requestedReactivePowerKvar =
      sign * Math.max(0, configuration.reactivePowerSetpointKvar ?? 0);
  } else if (mode === "voltage-reactive-droop") {
    const voltagePu = Number.isFinite(configuration.gridOperatingVoltagePu)
      ? configuration.gridOperatingVoltagePu!
      : 1;
    const underPercent = bounded(
      configuration.qAtUnderVoltagePercent ?? 40,
      -100,
      100,
    );
    const overPercent = bounded(
      configuration.qAtOverVoltagePercent ?? -40,
      -100,
      100,
    );
    const qPercent =
      voltagePu < 1
        ? ((1 - voltagePu) / 0.1) * underPercent
        : ((voltagePu - 1) / 0.1) * overPercent;
    requestedReactivePowerKvar =
      (bounded(qPercent, -100, 100) / 100) * apparentLimit;
  } else {
    let powerFactor = bounded(configuration.powerFactor ?? 1, 0.01, 1);
    if (mode === "power-factor-curve") {
      const points = (configuration.powerFactorCurve ?? [])
        .filter(
          (point) =>
            Number.isFinite(point.loadingPercent) &&
            Number.isFinite(point.powerFactor),
        )
        .map((point) => ({
          loadingPercent: bounded(point.loadingPercent, 0, 100),
          powerFactor: bounded(point.powerFactor, 0.01, 1),
        }))
        .sort((first, second) => first.loadingPercent - second.loadingPercent);
      const loadingPercent = apparentLimit > 0
        ? bounded((activeRequest / apparentLimit) * 100, 0, 100)
        : 0;
      if (points.length >= 2) {
        if (loadingPercent <= points[0].loadingPercent) {
          powerFactor = points[0].powerFactor;
        } else if (loadingPercent >= points.at(-1)!.loadingPercent) {
          powerFactor = points.at(-1)!.powerFactor;
        } else {
          const upperIndex = points.findIndex(
            (point) => point.loadingPercent >= loadingPercent,
          );
          const lower = points[upperIndex - 1];
          const upper = points[upperIndex];
          const fraction =
            (loadingPercent - lower.loadingPercent) /
            Math.max(1e-9, upper.loadingPercent - lower.loadingPercent);
          powerFactor =
            lower.powerFactor +
            (upper.powerFactor - lower.powerFactor) * fraction;
        }
      }
    }
    requestedReactivePowerKvar =
      sign * activeRequest * Math.tan(Math.acos(powerFactor));
  }

  const reactivePowerKvar = bounded(
    requestedReactivePowerKvar,
    -apparentLimit,
    apparentLimit,
  );
  const activePowerLimitKw = Math.sqrt(
    Math.max(0, apparentLimit ** 2 - reactivePowerKvar ** 2),
  );
  const activePowerKw = Math.min(activeRequest, activePowerLimitKw);
  const apparentPowerKva = Math.hypot(activePowerKw, reactivePowerKvar);

  return {
    requestedReactivePowerKvar,
    reactivePowerKvar,
    activePowerLimitKw,
    activePowerKw,
    curtailedActivePowerKw: Math.max(0, activeRequest - activePowerKw),
    apparentPowerKva,
    powerFactor: apparentPowerKva > 0 ? activePowerKw / apparentPowerKva : 1,
    direction:
      reactivePowerKvar < 0 ? "capacitive" : "inductive",
  };
}

function resolvedAcSegments(
  configuration: ElectricalConfiguration,
): AcSegment[] {
  if (configuration.acSegments?.length) return configuration.acSegments;
  if (
    Number.isFinite(configuration.acWiringDistanceM) &&
    Number.isFinite(configuration.acWiringCrossSectionMm2)
  ) {
    return [
      {
        id: "legacy-ac-circuit",
        label: "Circuito CA",
        distanceM: configuration.acWiringDistanceM!,
        crossSectionMm2: configuration.acWiringCrossSectionMm2!,
        material: configuration.acWiringMaterial ?? "copper",
      },
    ];
  }
  return [];
}

export function calculateAcCircuit(
  inputActivePowerKw: number,
  reactivePowerKvar: number,
  configuration: ElectricalConfiguration,
): AcCircuitResult {
  const segments = resolvedAcSegments(configuration);
  let activePowerKw = Math.max(0, inputActivePowerKw);
  let totalVoltageDropPercent = 0;
  let maximumCurrentA = 0;
  let maximumAmpacityUtilizationPercent: number | undefined;
  const results: AcSegmentResult[] = [];

  for (const [index, segment] of segments.entries()) {
    const voltageV = Math.max(
      1,
      segment.voltageV ?? configuration.gridVoltageV ?? 380,
    );
    const phaseCount = segment.phaseCount ?? configuration.gridPhaseCount ?? 3;
    const parallelConductors = Math.max(
      1,
      Math.round(segment.parallelConductors ?? 1),
    );
    const section = Math.max(0.01, segment.crossSectionMm2);
    const lengthKm = Math.max(0, segment.distanceM) / 1000;
    const baseResistivity = segment.material === "aluminum" ? 0.0282 : 0.01724;
    const temperatureCoefficient = segment.material === "aluminum" ? 0.00403 : 0.00393;
    const temperatureC = segment.operatingTemperatureC ?? 70;
    const resistivity =
      baseResistivity * (1 + temperatureCoefficient * (temperatureC - 20));
    const resistanceOhm =
      (resistivity * Math.max(0, segment.distanceM)) /
      section /
      parallelConductors;
    const reactanceOhm =
      ((segment.reactanceOhmPerKm ?? 0.08) * lengthKm) /
      parallelConductors;
    const apparentPowerKva = Math.hypot(activePowerKw, reactivePowerKvar);
    const currentA =
      apparentPowerKva > 0
        ? (apparentPowerKva * 1000) /
          (phaseCount === 3 ? Math.sqrt(3) * voltageV : voltageV)
        : 0;
    const conductorCount = phaseCount === 3 ? 3 : 2;
    const activeLossKw =
      (conductorCount * currentA ** 2 * resistanceOhm) / 1000;
    const powerFactor = apparentPowerKva > 0 ? activePowerKw / apparentPowerKva : 1;
    const reactiveFactor =
      apparentPowerKva > 0 ? reactivePowerKvar / apparentPowerKva : 0;
    const voltageDropV =
      (phaseCount === 3 ? Math.sqrt(3) : 2) *
      currentA *
      (resistanceOhm * powerFactor + reactanceOhm * reactiveFactor);
    const voltageDropPercent = (voltageDropV / voltageV) * 100;
    const ampacityUtilizationPercent =
      Number.isFinite(segment.ampacityA) && segment.ampacityA! > 0
        ? (currentA / (segment.ampacityA! * parallelConductors)) * 100
        : undefined;
    const outputActivePowerKw = Math.max(0, activePowerKw - activeLossKw);

    maximumCurrentA = Math.max(maximumCurrentA, currentA);
    totalVoltageDropPercent += voltageDropPercent;
    if (ampacityUtilizationPercent !== undefined) {
      maximumAmpacityUtilizationPercent = Math.max(
        maximumAmpacityUtilizationPercent ?? 0,
        ampacityUtilizationPercent,
      );
    }
    results.push({
      id: segment.id,
      label: segment.label || `Trecho CA ${index + 1}`,
      inputActivePowerKw: activePowerKw,
      outputActivePowerKw,
      reactivePowerKvar,
      apparentPowerKva,
      currentA,
      resistanceOhm,
      reactanceOhm,
      activeLossKw,
      voltageDropV,
      voltageDropPercent,
      ampacityUtilizationPercent,
    });
    activePowerKw = outputActivePowerKw;
  }

  return {
    inputActivePowerKw: Math.max(0, inputActivePowerKw),
    outputActivePowerKw: activePowerKw,
    reactivePowerKvar,
    totalActiveLossKw: Math.max(0, inputActivePowerKw - activePowerKw),
    totalVoltageDropPercent,
    maximumCurrentA,
    maximumAmpacityUtilizationPercent,
    segments: results,
  };
}

function hasValidModuleCore(module: PvModule) {
  return (
    [
      module.pmaxW,
      module.vocV,
      module.vmpV,
      module.iscA,
      module.impA,
      module.betaVocPercentC,
      module.betaVmpPercentC,
      module.alphaIscPercentC,
      module.alphaImpPercentC,
      module.gammaPmaxPercentC,
      module.maxSystemVoltageV,
      module.widthM,
      module.heightM,
    ].every(Number.isFinite) &&
    module.pmaxW > 0 &&
    module.vocV > module.vmpV &&
    module.iscA >= module.impA &&
    module.vmpV > 0 &&
    module.impA > 0 &&
    module.maxSystemVoltageV > 0 &&
    module.widthM > 0 &&
    module.heightM > 0
  );
}

function hasValidInverterCore(inverter: Inverter) {
  const effectiveMaxInputCurrentPerMpptA =
    inverterEffectiveMaxInputCurrentPerMpptA(inverter);
  return (
    [
      inverter.nominalAcKw,
      inverter.maxDcPowerKw,
      inverter.maxDcVoltageV,
      inverter.mpptMinVoltageV,
      inverter.mpptMaxVoltageV,
      inverter.mpptCount,
      inverter.inputPortsPerMppt,
      effectiveMaxInputCurrentPerMpptA,
      inverter.maxShortCircuitCurrentPerMpptA,
      inverter.nominalEfficiencyPercent,
      inverter.maxEfficiencyPercent,
    ].every(Number.isFinite) &&
    inverter.nominalAcKw > 0 &&
    inverter.maxDcPowerKw > 0 &&
    inverter.maxDcVoltageV > 0 &&
    inverter.mpptMinVoltageV > 0 &&
    inverter.mpptMaxVoltageV > inverter.mpptMinVoltageV &&
    Number.isInteger(inverter.mpptCount) &&
    inverter.mpptCount > 0 &&
    Number.isInteger(inverter.inputPortsPerMppt) &&
    inverter.inputPortsPerMppt > 0 &&
    effectiveMaxInputCurrentPerMpptA > 0 &&
    inverter.maxShortCircuitCurrentPerMpptA > 0 &&
    inverter.nominalEfficiencyPercent > 0 &&
    inverter.nominalEfficiencyPercent <= 100 &&
    inverter.maxEfficiencyPercent > 0 &&
    inverter.maxEfficiencyPercent <= 100
  );
}

export function calculateElectricalDesign(
  configuration: ElectricalConfiguration,
): ElectricalCalculation {
  const selectedModule = resolveModule(configuration);
  const inverter = resolveInverter(configuration);
  if (!hasValidModuleCore(selectedModule)) {
    throw new EquipmentResolutionError(
      "module",
      selectedModule.id,
      "O snapshot do módulo possui dados elétricos inválidos.",
    );
  }
  if (!hasValidInverterCore(inverter)) {
    throw new EquipmentResolutionError(
      "inverter",
      inverter.id,
      "O snapshot do inversor possui limites elétricos inválidos.",
    );
  }
  const modulesPerString = positiveInteger(configuration.modulesPerString);
  const totalStrings = positiveInteger(configuration.totalStrings);
  const inverterCount = positiveInteger(configuration.inverterCount);
  const minimumTemperature = Number.isFinite(configuration.minimumAmbientTemperatureC)
    ? configuration.minimumAmbientTemperatureC
    : 0;
  const minimumCellTemperature = Number.isFinite(
    configuration.minimumCellOperatingTemperatureC,
  )
    ? configuration.minimumCellOperatingTemperatureC
    : 20;
  const maximumCellTemperature = Number.isFinite(configuration.maximumCellTemperatureC)
    ? configuration.maximumCellTemperatureC
    : 70;
  const shortCircuitSafetyFactor = Number.isFinite(
    configuration.shortCircuitSafetyFactor,
  )
    ? Math.max(1, configuration.shortCircuitSafetyFactor)
    : 1.25;

  const moduleVocColdV =
    selectedModule.vocV *
    (1 + (selectedModule.betaVocPercentC / 100) * (minimumTemperature - 25));
  const moduleVmpColdV =
    selectedModule.vmpV *
    (1 +
      (selectedModule.betaVmpPercentC / 100) *
        (minimumCellTemperature - 25));
  const moduleVmpHotV =
    selectedModule.vmpV *
    (1 +
      (selectedModule.betaVmpPercentC / 100) *
        (maximumCellTemperature - 25));
  const stringsPerInverter = Math.ceil(totalStrings / inverterCount);
  let usedMpptsPerInverter = Math.min(inverter.mpptCount, stringsPerInverter);
  let parallelStringsPerMppt = Math.ceil(
    stringsPerInverter / Math.max(1, usedMpptsPerInverter),
  );

  if (configuration.mpptAllocations && configuration.mpptAllocations.length > 0) {
    usedMpptsPerInverter = configuration.mpptAllocations.filter(a => a.strings > 0).length;
    parallelStringsPerMppt = configuration.mpptAllocations.length > 0
      ? Math.max(...configuration.mpptAllocations.map(a => a.strings))
      : 0;
  }
  const moduleIscAtMinimumA =
    selectedModule.iscA *
    (1 +
      (selectedModule.alphaIscPercentC / 100) *
        (minimumCellTemperature - 25));
  const moduleIscAtMaximumA =
    selectedModule.iscA *
    (1 +
      (selectedModule.alphaIscPercentC / 100) *
        (maximumCellTemperature - 25));
  const moduleImpAtMinimumA =
    selectedModule.impA *
    (1 +
      (selectedModule.alphaImpPercentC / 100) *
        (minimumCellTemperature - 25));
  const moduleImpAtMaximumA =
    selectedModule.impA *
    (1 +
      (selectedModule.alphaImpPercentC / 100) *
        (maximumCellTemperature - 25));
  const moduleIscMaximumA = Math.max(
    moduleIscAtMinimumA,
    moduleIscAtMaximumA,
  );
  const moduleImpMaximumA = Math.max(
    moduleImpAtMinimumA,
    moduleImpAtMaximumA,
  );

  const apparentPowerKva = inverterCount * inverter.nominalAcKw;
  const reactiveDispatch = calculateReactivePowerDispatch(
    apparentPowerKva,
    apparentPowerKva,
    configuration,
  );
  const acPowerKw = reactiveDispatch.activePowerKw;

  let acWiringResistanceOhm: number | undefined;
  let acWiringLossPercentAtNominal: number | undefined;
  let acVoltageDropPercent: number | undefined;

  const hasSegments = configuration.acSegments && configuration.acSegments.length > 0;
  const hasLegacy = configuration.acWiringDistanceM !== undefined &&
    configuration.acWiringCrossSectionMm2 !== undefined &&
    configuration.gridVoltageV !== undefined &&
    configuration.gridPhaseCount !== undefined;

  if ((hasSegments || hasLegacy) && configuration.gridVoltageV && configuration.gridPhaseCount) {
    let totalResistance = 0;

    if (hasSegments) {
      for (const segment of configuration.acSegments!) {
        const rho = segment.material === "aluminum" ? 0.0282 : 0.01724;
        totalResistance += (rho * segment.distanceM) / segment.crossSectionMm2;
      }
    } else if (hasLegacy) {
      const rho = configuration.acWiringMaterial === "aluminum" ? 0.0282 : 0.01724;
      totalResistance = (rho * configuration.acWiringDistanceM!) / configuration.acWiringCrossSectionMm2!;
    }

    acWiringResistanceOhm = totalResistance;
    const apparentPowerVa = apparentPowerKva * 1000;
    const activePowerW = acPowerKw * 1000;

    if (configuration.gridPhaseCount === 3) {
      const iAc = apparentPowerVa / (Math.sqrt(3) * configuration.gridVoltageV);
      const lossW = 3 * acWiringResistanceOhm * (iAc * iAc);
      acWiringLossPercentAtNominal = activePowerW > 0 ? (lossW / activePowerW) * 100 : 0;
      acVoltageDropPercent = acWiringLossPercentAtNominal; // simplificação
    } else {
      const iAc = apparentPowerVa / configuration.gridVoltageV;
      const lossW = 2 * acWiringResistanceOhm * (iAc * iAc);
      acWiringLossPercentAtNominal = activePowerW > 0 ? (lossW / activePowerW) * 100 : 0;
      acVoltageDropPercent = acWiringLossPercentAtNominal;
    }
  }

  const acCircuit = calculateAcCircuit(
    acPowerKw,
    reactiveDispatch.reactivePowerKvar,
    configuration,
  );
  if (acCircuit.segments.length > 0) {
    acWiringResistanceOhm = acCircuit.segments.reduce(
      (sum, segment) => sum + segment.resistanceOhm,
      0,
    );
    acWiringLossPercentAtNominal =
      acPowerKw > 0 ? (acCircuit.totalActiveLossKw / acPowerKw) * 100 : 0;
    acVoltageDropPercent = acCircuit.totalVoltageDropPercent;
  }

  let batteryNominalCapacityKwh: number | undefined;
  let batteryUsableCapacityKwh: number | undefined;
  let batteryMaxChargePowerKw: number | undefined;
  let batteryMaxDischargePowerKw: number | undefined;

  const battery = resolveBattery(configuration);
  if (battery && configuration.batteryCount && configuration.batteryCount > 0) {
    batteryNominalCapacityKwh = (battery.nominalVoltageV * battery.capacityAh * configuration.batteryCount) / 1000;
    batteryUsableCapacityKwh = batteryNominalCapacityKwh * (battery.dodMaxPercent / 100);
    batteryMaxChargePowerKw = (battery.nominalVoltageV * battery.maxChargeCurrentA * configuration.batteryCount) / 1000;
    batteryMaxDischargePowerKw = (battery.nominalVoltageV * battery.maxDischargeCurrentA * configuration.batteryCount) / 1000;
  }

  return {
    totalModules: modulesPerString * totalStrings,
    dcPowerKw:
      (modulesPerString * totalStrings * selectedModule.pmaxW) / 1000,
    acPowerKw,
    apparentPowerKva,
    reactivePowerKvar: reactiveDispatch.reactivePowerKvar,
    activePowerAfterReactiveLimitKw: reactiveDispatch.activePowerKw,
    reactivePowerCurtailmentKw: reactiveDispatch.curtailedActivePowerKw,
    dcAcRatio:
      (modulesPerString * totalStrings * selectedModule.pmaxW) /
      1000 /
      acPowerKw,
    stringsPerInverter,
    parallelStringsPerMppt,
    availableMppts: inverter.mpptCount * inverterCount,
    usedMppts: Math.min(totalStrings, inverter.mpptCount * inverterCount),
    moduleVocColdV,
    moduleVmpColdV,
    moduleVmpHotV,
    moduleIscMaximumA,
    moduleImpMaximumA,
    stringVocColdV: modulesPerString * moduleVocColdV,
    stringVmpColdV: modulesPerString * moduleVmpColdV,
    stringVmpStcV: modulesPerString * selectedModule.vmpV,
    stringVmpHotV: modulesPerString * moduleVmpHotV,
    operatingCurrentPerMpptA:
      parallelStringsPerMppt * moduleImpMaximumA,
    shortCircuitCurrentPerMpptA:
      parallelStringsPerMppt *
      moduleIscMaximumA *
      shortCircuitSafetyFactor,
    acWiringResistanceOhm,
    acWiringLossPercentAtNominal,
    acVoltageDropPercent,
    acCircuit: acCircuit.segments.length ? acCircuit : undefined,
    batteryNominalCapacityKwh,
    batteryUsableCapacityKwh,
    batteryMaxChargePowerKw,
    batteryMaxDischargePowerKw,
  };
}

export function validateElectricalDesign(
  configuration: ElectricalConfiguration,
): ElectricalValidation[] {
  const validations: ElectricalValidation[] = [];
  let selectedModule: PvModule;
  let inverter: Inverter;
  try {
    selectedModule = resolveModule(configuration);
    inverter = resolveInverter(configuration);
  } catch (error) {
    validations.push({
      id: "catalog-item-missing",
      severity: "error",
      title: "Equipamento do catálogo indisponível",
      detail:
        error instanceof Error
          ? error.message
          : "O módulo ou inversor selecionado não pôde ser resolvido.",
    });
    return validations;
  }
  if (!hasValidModuleCore(selectedModule)) {
    validations.push({
      id: "catalog-module-invalid",
      severity: "error",
      title: "Dados do módulo inválidos",
      detail:
        "O snapshot do módulo não possui todos os dados elétricos obrigatórios ou apresenta relações inconsistentes.",
    });
  }
  if (!hasValidInverterCore(inverter)) {
    validations.push({
      id: "catalog-inverter-invalid",
      severity: "error",
      title: "Dados do inversor inválidos",
      detail:
        "O snapshot do inversor não possui todos os limites obrigatórios ou apresenta relações inconsistentes.",
    });
  }
  if (
    validations.some(
      (validation) =>
        (validation.id === "catalog-module-invalid" ||
          validation.id === "catalog-inverter-invalid") &&
        validation.severity === "error",
    )
  ) {
    return validations;
  }
  const result = calculateElectricalDesign(configuration);
  const effectiveMaxInputCurrentPerMpptA =
    inverterEffectiveMaxInputCurrentPerMpptA(inverter);

  if (selectedModule.oneDiode && !moduleUsesOneDiode(selectedModule)) {
    validations.push({
      id: "module-model-fallback",
      severity: "warning",
      title: "Modelo one-diode não aplicado",
      detail:
        "O conjunto one-diode está incompleto. A simulação usará Pmax e gamma térmico e registrará esse fallback.",
    });
  }

  // Um módulo amorfo declarado com as equações do cristalino roda, mas sem o
  // termo de recombinação — e ganha fator de forma que o produto não tem.
  if (
    isAmorphousTechnology(selectedModule) &&
    selectedModule.oneDiode?.model === "crystalline-silicon"
  ) {
    validations.push({
      id: "module-amorphous-without-recombination",
      severity: "warning",
      title: "Amorfo sem termo de recombinação",
      detail:
        "A tecnologia declarada é amorfa, mas o conjunto one-diode é o do silício cristalino. Sem o termo de recombinação o joelho da curva sai anguloso demais e a potência fica superestimada. Importe o PAN com o modelo de recombinação ou informe o parâmetro d²/µτ.",
    });
  }

  if (
    selectedModule.absorptionFactor !== undefined &&
    (!Number.isFinite(selectedModule.absorptionFactor) ||
      selectedModule.absorptionFactor < 0 ||
      selectedModule.absorptionFactor > 1)
  ) {
    validations.push({
      id: "module-absorption-invalid",
      severity: "error",
      title: "Absortância do módulo inválida",
      detail: "A absortância deve permanecer entre 0,00 e 1,00.",
    });
  }
  for (const [id, label, points] of [
    ["module-low-light", "curva de baixa irradiância", selectedModule.lowLightResponse],
    ["module-spectral", "curva espectral", selectedModule.spectralAirMassResponse],
  ] as const) {
    if (
      points !== undefined &&
      (!Array.isArray(points) ||
        points.length < 2 ||
        [...points]
          .sort((left, right) => left.x - right.x)
          .some(
            (point, index, ordered) =>
              !Number.isFinite(point.x) ||
              !Number.isFinite(point.relativePercent) ||
              point.relativePercent < 0 ||
              point.relativePercent > 200 ||
              (index > 0 && point.x <= ordered[index - 1].x),
          ))
    ) {
      validations.push({
        id,
        severity: "error",
        title: `Revisar ${label}`,
        detail: "São necessários ao menos dois pontos crescentes, com resposta relativa entre 0% e 200%.",
      });
    }
  }

  if (moduleUsesOneDiode(selectedModule)) {
    const oneDiodeStcPowerW = moduleMppPowerW(selectedModule, 1000, 25);
    const deviation =
      Math.abs(oneDiodeStcPowerW - selectedModule.pmaxW) /
      selectedModule.pmaxW;
    if (!Number.isFinite(oneDiodeStcPowerW) || deviation > 0.15) {
      validations.push({
        id: "module-one-diode-inconsistent",
        severity: "error",
        title: "Modelo one-diode inconsistente",
        detail:
          "O modelo one-diode não reproduz a potência nominal em STC dentro de 15%; revise os parâmetros importados.",
      });
    } else if (deviation > 0.05) {
      validations.push({
        id: "module-one-diode-review",
        severity: "warning",
        title: "Revisar calibração one-diode",
        detail:
          "O ponto de máxima potência calculado em STC difere mais de 5% do Pmax nominal.",
      });
    }
  }

  if (inverter.efficiencyCurve && !normalizedEfficiencyCurve(inverter)) {
    validations.push({
      id: "inverter-curve-fallback",
      severity: "warning",
      title: "Curva de eficiência não aplicada",
      detail:
        "A curva importada precisa de ao menos dois pontos crescentes, com eficiências entre 0% e 100%. O motor usará o modelo nominal de fallback.",
    });
  }

  if (
    inverter.thresholdPowerKw !== undefined &&
    (!Number.isFinite(inverter.thresholdPowerKw) ||
      inverter.thresholdPowerKw < 0 ||
      inverter.thresholdPowerKw >= inverter.maxDcPowerKw)
  ) {
    validations.push({
      id: "inverter-threshold-invalid",
      severity: "error",
      title: "Limiar do inversor inválido",
      detail:
        "O limiar de partida deve ser positivo e inferior à potência CC máxima do inversor.",
    });
  }
  if (
    inverter.thermalDeratingCurve !== undefined &&
    (!Array.isArray(inverter.thermalDeratingCurve) ||
      inverter.thermalDeratingCurve.length < 2 ||
      [...inverter.thermalDeratingCurve]
        .sort((left, right) => left.ambientTemperatureC - right.ambientTemperatureC)
        .some(
          (point, index, ordered) =>
            !Number.isFinite(point.ambientTemperatureC) ||
            !Number.isFinite(point.maximumAcPowerFraction) ||
            point.maximumAcPowerFraction < 0 ||
            point.maximumAcPowerFraction > 2 ||
            (index > 0 &&
              point.ambientTemperatureC <=
                ordered[index - 1].ambientTemperatureC),
        ))
  ) {
    validations.push({
      id: "inverter-thermal-derating-invalid",
      severity: "error",
      title: "Curva térmica do inversor inválida",
      detail:
        "A curva exige temperaturas crescentes e potência relativa entre 0 e 2.",
    });
  }
  const effectiveMaximumVoltage = Math.min(
    inverter.maxDcVoltageV,
    selectedModule.maxSystemVoltageV,
  );

  const countInputs = [
    ["modules-per-string-input", "Módulos por string", configuration.modulesPerString],
    ["total-strings-input", "Total de strings", configuration.totalStrings],
    ["inverter-count-input", "Quantidade de inversores", configuration.inverterCount],
  ] as const;

  for (const [id, label, value] of countInputs) {
    if (!Number.isFinite(value) || !Number.isInteger(value) || value < 1) {
      validations.push({
        id,
        severity: "error",
        title: label + " inválido",
        detail: "Informe um número inteiro maior ou igual a 1.",
      });
    }
  }

  const temperatures = [
    configuration.minimumAmbientTemperatureC,
    configuration.minimumCellOperatingTemperatureC,
    configuration.maximumCellTemperatureC,
  ];
  if (temperatures.some((value) => !Number.isFinite(value))) {
    validations.push({
      id: "temperature-input",
      severity: "error",
      title: "Temperatura inválida",
      detail: "Preencha as três temperaturas de projeto com valores numéricos.",
    });
  } else {
    if (
      configuration.minimumCellOperatingTemperatureC >=
      configuration.maximumCellTemperatureC
    ) {
      validations.push({
        id: "temperature-order",
        severity: "error",
        title: "Faixa térmica invertida",
        detail:
          "A temperatura mínima da célula em operação deve ser menor que a temperatura máxima da célula.",
      });
    }
    if (
      configuration.minimumAmbientTemperatureC >
      configuration.minimumCellOperatingTemperatureC
    ) {
      validations.push({
        id: "ambient-temperature-order",
        severity: "error",
        title: "Temperaturas de projeto inconsistentes",
        detail:
          "A mínima ambiente absoluta não deve superar a mínima da célula em operação.",
      });
    }
  }

  if (
    !Number.isFinite(configuration.shortCircuitSafetyFactor) ||
    configuration.shortCircuitSafetyFactor < 1
  ) {
    validations.push({
      id: "short-circuit-factor-input",
      severity: "error",
      title: "Fator de Isc inválido",
      detail: "O fator de projeto da corrente de curto-circuito deve ser ao menos 1,00.",
    });
  }

  if (result.stringVocColdV > effectiveMaximumVoltage) {
    validations.push({
      id: "voc-limit",
      severity: "error",
      title: "Tensão máxima excedida",
      detail:
        "A string alcança " +
        result.stringVocColdV.toFixed(0) +
        " V na temperatura mínima, acima do limite de " +
        effectiveMaximumVoltage +
        " V do caminho CC.",
    });
  } else if (result.stringVocColdV > effectiveMaximumVoltage * 0.94) {
    validations.push({
      id: "voc-margin",
      severity: "warning",
      title: "Margem de tensão reduzida",
      detail:
        "A tensão a frio utiliza " +
        ((result.stringVocColdV / effectiveMaximumVoltage) * 100).toFixed(1) +
        "% do limite CC.",
    });
  } else {
    validations.push({
      id: "voc-ok",
      severity: "ok",
      title: "Voc da string dentro do limite",
      detail:
        result.stringVocColdV.toFixed(0) +
        " V a " +
        configuration.minimumAmbientTemperatureC +
        " °C, com margem para o limite de " +
        effectiveMaximumVoltage +
        " V.",
    });
  }

  if (result.stringVmpHotV < inverter.mpptMinVoltageV) {
    validations.push({
      id: "vmp-hot",
      severity: "error",
      title: "Vmp abaixo da janela MPPT",
      detail:
        "Em célula quente, a string opera em " +
        result.stringVmpHotV.toFixed(0) +
        " V; o inversor exige ao menos " +
        inverter.mpptMinVoltageV +
        " V.",
    });
  } else {
    validations.push({
      id: "vmp-hot-ok",
      severity: "ok",
      title: "Tensão em alta temperatura adequada",
      detail:
        result.stringVmpHotV.toFixed(0) +
        " V a " +
        configuration.maximumCellTemperatureC +
        " °C, dentro da janela MPPT.",
    });
  }

  if (result.stringVmpColdV > inverter.mpptMaxVoltageV) {
    validations.push({
      id: "vmp-cold",
      severity: "error",
      title: "Vmp acima da janela MPPT",
      detail:
        "Em condição fria, a string opera em " +
        result.stringVmpColdV.toFixed(0) +
        " V; a janela termina em " +
        inverter.mpptMaxVoltageV +
        " V.",
    });
  } else {
    validations.push({
      id: "vmp-cold-ok",
      severity: "ok",
      title: "Faixa MPPT compatível",
      detail:
        "A faixa térmica calculada permanece entre " +
        result.stringVmpHotV.toFixed(0) +
        " V e " +
        result.stringVmpColdV.toFixed(0) +
        " V.",
    });
  }

  if (
    result.shortCircuitCurrentPerMpptA >
    inverter.maxShortCircuitCurrentPerMpptA
  ) {
    validations.push({
      id: "mppt-current",
      severity: "error",
      title: "Corrente de curto-circuito excedida",
      detail:
        result.parallelStringsPerMppt +
        " strings em paralelo resultam em " +
        result.shortCircuitCurrentPerMpptA.toFixed(1) +
        " A de projeto, acima do limite absoluto de " +
        inverter.maxShortCircuitCurrentPerMpptA +
        " A.",
    });
  } else if (
    result.operatingCurrentPerMpptA >
    effectiveMaxInputCurrentPerMpptA
  ) {
    validations.push({
      id: "mppt-operating-current",
      severity: "warning",
      title: "Limitação de corrente esperada",
      detail:
        result.operatingCurrentPerMpptA.toFixed(1) +
        " A de operação excedem os " +
        effectiveMaxInputCurrentPerMpptA +
        " A do MPPT" +
        (moduleUsesOneDiode(selectedModule)
          ? "; a simulação quantifica esse recorte hora a hora, na etapa Janela de operação do MPPT."
          : "; este módulo resolve pelo modelo linear, que não tem curva I–V, então o recorte não é quantificado — importe o PAN do fabricante para que ele seja."),
    });
  } else {
    validations.push({
      id: "mppt-current-ok",
      severity: "ok",
      title: "Corrente dos MPPTs adequada",
      detail:
        "Pior caso com " +
        result.parallelStringsPerMppt +
        " string(s) em paralelo: " +
        result.operatingCurrentPerMpptA.toFixed(1) +
        " A de operação.",
    });
  }

  if (result.dcPowerKw > inverter.maxDcPowerKw * configuration.inverterCount) {
    validations.push({
      id: "dc-power-limit",
      severity: "warning",
      title: "Potência CC acima da referência",
      detail:
        result.dcPowerKw.toFixed(1) +
        " kWp excedem os " +
        (inverter.maxDcPowerKw * configuration.inverterCount).toFixed(1) +
        " kW recomendados para o conjunto de inversores.",
    });
  }

  if (result.parallelStringsPerMppt > inverter.inputPortsPerMppt) {
    validations.push({
      id: "input-port-count",
      severity: "error",
      title: "Entradas físicas insuficientes",
      detail:
        result.parallelStringsPerMppt +
        " strings por MPPT exigem mais que as " +
        inverter.inputPortsPerMppt +
        " entradas disponíveis, sem combinador modelado.",
    });
  }

  if (result.dcAcRatio < 1) {
    validations.push({
      id: "dc-ac-low",
      severity: "warning",
      title: "Inversor sobredimensionado",
      detail:
        "A relação DC/AC é " +
        result.dcAcRatio.toFixed(2) +
        ". Revise custo, carregamento e objetivo do projeto.",
    });
  } else if (result.dcAcRatio > 1.5) {
    validations.push({
      id: "dc-ac-high",
      severity: "warning",
      title: "Relação DC/AC elevada",
      detail:
        "A relação é " +
        result.dcAcRatio.toFixed(2) +
        ". A simulação deverá quantificar as perdas por limitação.",
    });
  } else if (result.dcAcRatio >= 1.1 && result.dcAcRatio <= 1.35) {
    validations.push({
      id: "dc-ac-ok",
      severity: "ok",
      title: "Relação DC/AC em faixa típica",
      detail:
        "Relação calculada de " +
        result.dcAcRatio.toFixed(2) +
        "; a confirmação final dependerá da simulação energética.",
    });
  } else {
    validations.push({
      id: "dc-ac-review",
      severity: "warning",
      title: "Revisar relação DC/AC",
      detail:
        "A relação calculada é " +
        result.dcAcRatio.toFixed(2) +
        ", fora da faixa inicial de referência de 1,10 a 1,35.",
    });
  }

  if (
    configuration.totalStrings % configuration.inverterCount !== 0 &&
    !(configuration.mpptAllocations && configuration.mpptAllocations.length > 0)
  ) {
    validations.push({
      id: "string-distribution",
      severity: "warning",
      title: "Distribuição assimétrica de strings",
      detail:
        configuration.totalStrings +
        " strings não se dividem igualmente entre " +
        configuration.inverterCount +
        " inversor(es).",
    });
  } else {
    validations.push({
      id: "string-distribution-ok",
      severity: "ok",
      title: "Strings distribuídas igualmente",
      detail:
        result.stringsPerInverter +
        " string(s) por inversor e " +
        result.availableMppts +
        " MPPTs disponíveis no total.",
    });
  }

  const reactiveMode = configuration.reactivePowerMode ?? "fixed-power-factor";
  if (
    reactiveMode === "fixed-power-factor" &&
    (!Number.isFinite(configuration.powerFactor ?? 1) ||
      (configuration.powerFactor ?? 1) <= 0 ||
      (configuration.powerFactor ?? 1) > 1)
  ) {
    validations.push({
      id: "power-factor-invalid",
      severity: "error",
      title: "Fator de potência inválido",
      detail: "Use um fator de potência maior que zero e menor ou igual a 1,00.",
    });
  }
  if (
    reactiveMode === "power-factor-curve" &&
    (!(configuration.powerFactorCurve?.length && configuration.powerFactorCurve.length >= 2) ||
      configuration.powerFactorCurve.some(
        (point, index, points) =>
          !Number.isFinite(point.loadingPercent) ||
          point.loadingPercent < 0 ||
          point.loadingPercent > 100 ||
          !Number.isFinite(point.powerFactor) ||
          point.powerFactor <= 0 ||
          point.powerFactor > 1 ||
          (index > 0 &&
            point.loadingPercent <= points[index - 1].loadingPercent),
      ))
  ) {
    validations.push({
      id: "power-factor-curve-invalid",
      severity: "error",
      title: "Curva cos phi(P) invalida",
      detail:
        "Informe ao menos dois pontos com carregamento crescente entre 0 e 100% e fator de potencia entre 0 e 1.",
    });
  }
  if (
    reactiveMode === "fixed-reactive-power" &&
    (!Number.isFinite(configuration.reactivePowerSetpointKvar) ||
      (configuration.reactivePowerSetpointKvar ?? 0) < 0)
  ) {
    validations.push({
      id: "reactive-setpoint-invalid",
      severity: "error",
      title: "Setpoint reativo inválido",
      detail: "Informe o módulo do setpoint em kvar; a direção define o sinal.",
    });
  }
  if (
    reactiveMode === "voltage-reactive-droop" &&
    (!Number.isFinite(configuration.gridOperatingVoltagePu) ||
      (configuration.gridOperatingVoltagePu ?? 0) < 0.8 ||
      (configuration.gridOperatingVoltagePu ?? 0) > 1.2)
  ) {
    validations.push({
      id: "grid-voltage-pu-invalid",
      severity: "error",
      title: "Tensão por unidade inválida",
      detail: "A tensão de operação da curva Q(U) deve ficar entre 0,80 e 1,20 pu.",
    });
  }
  for (const [index, segment] of (configuration.acSegments ?? []).entries()) {
    if (
      !Number.isFinite(segment.distanceM) ||
      segment.distanceM < 0 ||
      !Number.isFinite(segment.crossSectionMm2) ||
      segment.crossSectionMm2 <= 0 ||
      (segment.parallelConductors !== undefined &&
        (!Number.isInteger(segment.parallelConductors) || segment.parallelConductors < 1)) ||
      (segment.ampacityA !== undefined &&
        (!Number.isFinite(segment.ampacityA) || segment.ampacityA <= 0)) ||
      (segment.reactanceOhmPerKm !== undefined &&
        (!Number.isFinite(segment.reactanceOhmPerKm) || segment.reactanceOhmPerKm < 0)) ||
      (segment.operatingTemperatureC !== undefined &&
        (!Number.isFinite(segment.operatingTemperatureC) ||
          segment.operatingTemperatureC < -20 ||
          segment.operatingTemperatureC > 120))
    ) {
      validations.push({
        id: `ac-segment-${index + 1}-invalid`,
        severity: "error",
        title: `Trecho CA ${index + 1} inválido`,
        detail: "Revise distância, seção, paralelos e ampacidade do circuito.",
      });
    }
  }
  if (Math.abs(result.acVoltageDropPercent ?? 0) > 5) {
    validations.push({
      id: "ac-voltage-drop-error",
      severity: "error",
      title: "Queda de tensão CA excessiva",
      detail: `A soma dos trechos resulta em ${result.acVoltageDropPercent!.toFixed(2)}%.`,
    });
  } else if (Math.abs(result.acVoltageDropPercent ?? 0) > 3) {
    validations.push({
      id: "ac-voltage-drop-warning",
      severity: "warning",
      title: "Queda de tensão CA elevada",
      detail: `A soma dos trechos resulta em ${result.acVoltageDropPercent!.toFixed(2)}%.`,
    });
  }
  if ((result.acCircuit?.maximumAmpacityUtilizationPercent ?? 0) > 100) {
    validations.push({
      id: "ac-ampacity-exceeded",
      severity: "error",
      title: "Ampacidade CA excedida",
      detail: `O trecho crítico utiliza ${result.acCircuit!.maximumAmpacityUtilizationPercent!.toFixed(1)}% da ampacidade informada.`,
    });
  }

  return validations.sort((left, right) => {
    const rank: Record<ElectricalSeverity, number> = {
      error: 0,
      warning: 1,
      ok: 2,
    };
    return rank[left.severity] - rank[right.severity];
  });
}

export function autoSizeElectricalConfiguration(
  targetCapacityKw: number,
  moduleOrId: string | PvModule,
  inverterOrId: string | Inverter,
  minimumAmbientTemperatureC = -5,
  minimumCellOperatingTemperatureC = 20,
  maximumCellTemperatureC = 70,
  shortCircuitSafetyFactor = 1.25,
): ElectricalConfiguration {
  const selectedModule =
    typeof moduleOrId === "string" ? findModule(moduleOrId) : moduleOrId;
  const inverter =
    typeof inverterOrId === "string" ? findInverter(inverterOrId) : inverterOrId;
  if (!hasValidModuleCore(selectedModule)) {
    throw new EquipmentResolutionError(
      "module",
      selectedModule.id,
      "O módulo não possui os dados obrigatórios para dimensionamento automático.",
    );
  }
  if (!hasValidInverterCore(inverter)) {
    throw new EquipmentResolutionError(
      "inverter",
      inverter.id,
      "O inversor não possui os limites obrigatórios para dimensionamento automático.",
    );
  }
  const coldVoc =
    selectedModule.vocV *
    (1 +
      (selectedModule.betaVocPercentC / 100) *
        (minimumAmbientTemperatureC - 25));
  const coldVmp =
    selectedModule.vmpV *
    (1 +
      (selectedModule.betaVmpPercentC / 100) *
        (minimumCellOperatingTemperatureC - 25));
  const hotVmp =
    selectedModule.vmpV *
    (1 +
      (selectedModule.betaVmpPercentC / 100) *
        (maximumCellTemperatureC - 25));
  const maxModulesByVoltage = Math.max(
    1,
    Math.min(
      Math.floor(
        (Math.min(
          inverter.maxDcVoltageV,
          selectedModule.maxSystemVoltageV,
        ) *
          0.92) /
          coldVoc,
      ),
      Math.floor((inverter.mpptMaxVoltageV * 0.96) / coldVmp),
    ),
  );
  const minimumModulesByMppt = Math.max(
    1,
    Math.ceil((inverter.mpptMinVoltageV * 1.08) / hotVmp),
  );
  const effectiveMaxInputCurrentPerMpptA =
    inverterEffectiveMaxInputCurrentPerMpptA(inverter);
  const allowedParallelStrings = Math.max(
    1,
    Math.floor(
      Math.min(
        inverter.inputPortsPerMppt,
        effectiveMaxInputCurrentPerMpptA /
          (selectedModule.impA *
            (1 +
              (selectedModule.alphaImpPercentC / 100) *
                (maximumCellTemperatureC - 25))),
        inverter.maxShortCircuitCurrentPerMpptA /
          (selectedModule.iscA *
            (1 +
              (selectedModule.alphaIscPercentC / 100) *
                (maximumCellTemperatureC - 25)) *
            shortCircuitSafetyFactor),
      ),
    ),
  );
  const targetModules = Math.max(
    1,
    Math.ceil(
      (Math.max(targetCapacityKw, 1) * 1000) / selectedModule.pmaxW,
    ),
  );
  const seriesCandidates =
    minimumModulesByMppt <= maxModulesByVoltage
      ? Array.from(
          { length: maxModulesByVoltage - minimumModulesByMppt + 1 },
          (_, index) => minimumModulesByMppt + index,
        )
      : [minimumModulesByMppt];

  const candidates = seriesCandidates.map((modulesPerString) => {
    const totalStrings = Math.max(
      1,
      Math.ceil(targetModules / modulesPerString),
    );
    const totalModules = modulesPerString * totalStrings;
    const dcPowerKw = (totalModules * selectedModule.pmaxW) / 1000;
    const powerBasedInverters = Math.max(
      1,
      Math.ceil(dcPowerKw / (inverter.nominalAcKw * 1.45)),
    );
    const currentBasedInverters = Math.max(
      1,
      Math.ceil(
        totalStrings / (inverter.mpptCount * allowedParallelStrings),
      ),
    );

    return {
      modulesPerString,
      totalStrings,
      totalModules,
      inverterCount: Math.max(powerBasedInverters, currentBasedInverters),
    };
  });

  candidates.sort(
    (left, right) =>
      left.totalModules - right.totalModules ||
      left.inverterCount - right.inverterCount ||
      left.totalStrings - right.totalStrings ||
      right.modulesPerString - left.modulesPerString,
  );
  const bestCandidate = candidates[0];

  const stringsPerInverter = Math.ceil(bestCandidate.totalStrings / bestCandidate.inverterCount);
  const mpptAllocations: MpptAllocation[] = [];
  let remainingStrings = stringsPerInverter;
  for (let i = 0; i < inverter.mpptCount; i++) {
    const allocate = Math.min(allowedParallelStrings, remainingStrings);
    mpptAllocations.push({ mpptIndex: i, strings: allocate });
    remainingStrings -= allocate;
  }

  const configuration: ElectricalConfiguration = {
    schemaVersion: 5,
    moduleId: selectedModule.id,
    inverterId: inverter.id,
    modulesPerString: bestCandidate.modulesPerString,
    totalStrings: bestCandidate.totalStrings,
    inverterCount: bestCandidate.inverterCount,
    minimumAmbientTemperatureC,
    minimumCellOperatingTemperatureC,
    maximumCellTemperatureC,
    shortCircuitSafetyFactor,
    mpptAllocations,
  };
  return typeof moduleOrId === "string" && typeof inverterOrId === "string"
    ? configuration
    : withEquipmentSnapshots(configuration, selectedModule, inverter);
}

export type MpptOrientationGroup = {
  /** Curva I–V de um módulo desta orientação na hora corrente. */
  solution: ModuleIvSolution;
  /** Strings desta orientação ligadas nesta entrada MPPT. */
  strings: number;
};

export type SharedMpptOperatingPoint = {
  status: ArrayOperatingPointStatus;
  stringVoltageV: number;
  mpptCurrentA: number;
  stringOpenCircuitVoltageV: number;
  /** Potência realizada sobre a soma dos MPPs independentes de cada orientação. */
  ratio: number;
  /**
   * Parcela do `ratio` causada apenas por forçar tensão comum, antes de
   * qualquer restrição do inversor. É o custo puro de misturar orientações
   * numa mesma entrada, que é o número que o projetista precisa ver.
   */
  orientationMismatchRatio: number;
  groupCount: number;
};

/**
 * Ponto de operação de uma entrada MPPT alimentada por mais de uma orientação.
 *
 * Strings em paralelo compartilham a tensão, então a corrente do conjunto é a
 * soma das correntes de cada orientação avaliadas na MESMA tensão. O MPP do
 * conjunto não é a soma dos MPPs individuais: cada orientação é obrigada a
 * operar fora do seu próprio ponto ótimo, e a diferença é perda real.
 *
 * Com uma única orientação o resultado coincide com `arrayOperatingPoint`.
 *
 * Exige o mesmo número de módulos por string em todas as orientações da
 * entrada: comprimentos diferentes impõem tensões incompatíveis e são um erro
 * de projeto, não uma aproximação a acomodar.
 */
export function sharedMpptOperatingPoint(
  groups: readonly MpptOrientationGroup[],
  inverter: Inverter,
  modulesPerString: number,
): SharedMpptOperatingPoint | null {
  if (
    !Number.isFinite(modulesPerString) ||
    modulesPerString <= 0 ||
    groups.length === 0 ||
    groups.some(
      (group) => !Number.isFinite(group.strings) || group.strings <= 0,
    )
  ) {
    return null;
  }

  const moduleOpenCircuitV = Math.max(
    ...groups.map((group) => group.solution.openCircuitVoltageV),
  );
  const stringOpenCircuitVoltageV = modulesPerString * moduleOpenCircuitV;
  if (stringOpenCircuitVoltageV > inverter.maxDcVoltageV) {
    return {
      status: "blocked-overvoltage",
      stringVoltageV: 0,
      mpptCurrentA: 0,
      stringOpenCircuitVoltageV,
      ratio: 0,
      orientationMismatchRatio: 0,
      groupCount: groups.length,
    };
  }

  // Soma dos MPPs independentes: o teto que existiria com uma entrada por
  // orientação. Serve de referência para medir o custo da mistura.
  const independentPowerW = groups.reduce(
    (total, group) =>
      total + group.strings * modulesPerString * group.solution.mppPowerW,
    0,
  );
  if (independentPowerW <= 0) return null;

  const combinedCurrentAt = (moduleVoltageV: number) =>
    groups.reduce(
      (total, group) =>
        total +
        group.strings * moduleCurrentAtVoltageA(group.solution, moduleVoltageV),
      0,
    );
  const combinedPowerAt = (moduleVoltageV: number) =>
    modulesPerString * moduleVoltageV * combinedCurrentAt(moduleVoltageV);

  // Máximo da curva combinada por seção áurea, no mesmo padrão do solver de
  // um diodo. A curva somada permanece unimodal em tensão.
  const goldenRatio = (Math.sqrt(5) - 1) / 2;
  let lowerV = 0;
  let upperV = moduleOpenCircuitV;
  let firstV = upperV - goldenRatio * (upperV - lowerV);
  let secondV = lowerV + goldenRatio * (upperV - lowerV);
  let firstPowerW = combinedPowerAt(firstV);
  let secondPowerW = combinedPowerAt(secondV);
  for (let iteration = 0; iteration < 40; iteration += 1) {
    if (firstPowerW > secondPowerW) {
      upperV = secondV;
      secondV = firstV;
      secondPowerW = firstPowerW;
      firstV = upperV - goldenRatio * (upperV - lowerV);
      firstPowerW = combinedPowerAt(firstV);
    } else {
      lowerV = firstV;
      firstV = secondV;
      firstPowerW = secondPowerW;
      secondV = lowerV + goldenRatio * (upperV - lowerV);
      secondPowerW = combinedPowerAt(secondV);
    }
  }
  const freeModuleVoltageV = firstPowerW > secondPowerW ? firstV : secondV;
  const freePowerW = Math.max(firstPowerW, secondPowerW);
  const orientationMismatchRatio = Math.min(
    1,
    Math.max(0, freePowerW / independentPowerW),
  );

  // A partir daqui as restrições do inversor seguem a mesma ordem do caso de
  // orientação única: janela de tensão e depois limite de corrente.
  const moduleWindowMinV = inverter.mpptMinVoltageV / modulesPerString;
  const moduleWindowMaxV = inverter.mpptMaxVoltageV / modulesPerString;
  let status: ArrayOperatingPointStatus = "mpp";
  let moduleVoltageV = freeModuleVoltageV;
  if (moduleVoltageV > moduleWindowMaxV) {
    moduleVoltageV = moduleWindowMaxV;
    status = "clamped-voltage-high";
  } else if (moduleVoltageV < moduleWindowMinV) {
    moduleVoltageV = moduleWindowMinV;
    status = "clamped-voltage-low";
  }
  let currentA = combinedCurrentAt(moduleVoltageV);
  const maxInputCurrentPerMpptA =
    inverterEffectiveMaxInputCurrentPerMpptA(inverter);

  if (currentA > maxInputCurrentPerMpptA) {
    const ceilingV = Math.min(moduleOpenCircuitV, moduleWindowMaxV);
    if (ceilingV > moduleVoltageV) {
      let low = moduleVoltageV;
      let high = ceilingV;
      for (let iteration = 0; iteration < 42; iteration += 1) {
        const middle = (low + high) / 2;
        if (combinedCurrentAt(middle) > maxInputCurrentPerMpptA) {
          low = middle;
        } else {
          high = middle;
        }
      }
      moduleVoltageV = (low + high) / 2;
      currentA = combinedCurrentAt(moduleVoltageV);
    }
    if (currentA > maxInputCurrentPerMpptA) {
      currentA = maxInputCurrentPerMpptA;
    }
    status = "clamped-current";
  }

  const realizedPowerW = modulesPerString * moduleVoltageV * currentA;
  return {
    status,
    stringVoltageV: modulesPerString * moduleVoltageV,
    mpptCurrentA: currentA,
    stringOpenCircuitVoltageV,
    ratio: Math.min(1, Math.max(0, realizedPowerW / independentPowerW)),
    orientationMismatchRatio,
    groupCount: groups.length,
  };
}
