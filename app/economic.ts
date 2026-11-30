import {
  annualDepreciation,
  BRAZILIAN_TAX_MODEL_VERSION,
  calculateBrazilianTaxYear,
  composeBrazilianFinancingRate,
  resolveContractModel,
  toNominalRatePercent,
  type BrazilianFinancingConfiguration,
  type BrazilianTaxConfiguration,
  type MonetaryBasis,
} from "./brazilian-tax.ts";

import {
  calculateBrazilianSceeAnnualBenefit,
  calculateBrazilianSceeMonthlyLedger,
  getFioBChargeRule,
  summarizeBrazilianSceeMonthlyYear,
  type BrazilianSceeAnnualResult,
  type BrazilianSceeConfiguration,
  type BrazilianSceeMonthlyLedgerResult,
} from "./brazilian-regulation.ts";

export { getFioBChargeRule } from "./brazilian-regulation.ts";

export type EnergyUncertaintyBudget = {
  interannualVariabilityPercent: number;
  climateSourcePercent: number;
  transpositionPercent: number;
  pvModelPercent: number;
  lossesPercent: number;
  availabilityPercent: number;
  otherPercent: number;
  climateCorrelation: number;
  modelCorrelation: number;
  p50BiasCorrectionPercent: number;
};

export type EconomicSystemContext = {
  systemCapacityKwp?: number;
  batteryCapacityKwh?: number;
  monthlyExportedEnergyKwh?: number[];
  monthlyExportedEnergyPeakKwh?: number[];
  monthlyExportedEnergyOffPeakKwh?: number[];
};

export type EconomicConfiguration = {
  schemaVersion: 4;
  analysisPeriodYears: number;
  
  // Regulatory (Lei 14.300)
  regulatoryModel?: "gd-i" | "gd-ii" | "gd-iii";
  simultaneityMode?: "calculated" | "manual";
  simultaneityPercent?: number; // 0 to 100
  tusdFioBPercent?: number; // 0 to 100
  fioB2029Rule?: "keep-90" | "full-100";
  commissioningYear?: number;
  /** Perfil detalhado e opt-in para alocação de excedentes no SCEE. */
  scee?: BrazilianSceeConfiguration;
  
  // CAPEX
  capexTotal?: number;
  capexModules?: number;
  capexInverters?: number;
  capexStructure?: number;
  capexBos?: number;
  capexLabor?: number;
  capexIndirect?: number;

  // OPEX & Replacements
  opexAnnual: number;
  opexInflationPercent: number;
  inverterReplacementYear?: number;
  inverterReplacementCost?: number;
  batteryReplacementYear?: number;
  batteryReplacementCost?: number;

  // Revenue
  energyTariff: number;
  energyTariffPeak?: number;
  energyInflationPercent: number;
  
  // Financing
  debtFractionPercent?: number; // 0 a 100
  debtInterestRatePercent?: number;
  debtTenorYears?: number;
  debtAmortizationType?: "price" | "sac";
  debtGracePeriodYears?: number;

  // Tax
  /**
   * Alíquota única, herdada. Continua valendo quando `brazilianTax` não é
   * declarado, para que projeto salvo antes do módulo fiscal não mude de
   * resultado sozinho ao ser reaberto.
   */
  corporateTaxRatePercent?: number;
  /**
   * Regime brasileiro completo. Quando presente, SUBSTITUI a alíquota única:
   * traz depreciação, compensação de prejuízo e tributos sobre faturamento.
   */
  brazilianTax?: BrazilianTaxConfiguration;

  // Financiamento subsidiado
  /**
   * Linha BNDES/FINAME composta. Quando presente, a taxa resultante substitui
   * `debtInterestRatePercent`, que passa a ser só o padrão de quem não declara
   * a composição.
   */
  brazilianFinancing?: BrazilianFinancingConfiguration;

  /**
   * Base monetária declarada do fluxo. Descontar fluxo nominal por taxa real
   * superestima o VPL, e o exagero cresce com o horizonte — que aqui passa de
   * 25 anos. Declarar a base permite conferir a coerência em vez de torcer.
   */
  monetaryBasis?: MonetaryBasis;
  /** Inflação geral (IPCA) usada na conversão entre nominal e real. */
  generalInflationPercent?: number;

  discountRatePercent: number;
  annualDegradationPercent: number;
  firstYearDegradationPercent?: number;
  annualMismatchGrowthPercent?: number;
  annualAvailabilityChangePercent?: number;

  // Uncertainty & Scenarios
  energyUncertaintyPercent?: number;
  uncertaintyBudget?: EnergyUncertaintyBudget;
  /** `auto` usa a distribuição climática auditada quando ela está vigente. */
  pxxMethod?: "auto" | "manual-normal";

  // Carbon Balance
  gridEmissionFactorKgCO2ePerKwh?: number;
  annualGridDecarbonizationPercent?: number;
  moduleEmbodiedCarbonKgCO2ePerKwp?: number;
  balanceOfSystemEmbodiedCarbonKgCO2ePerKwp?: number;
  batteryEmbodiedCarbonKgCO2ePerKwh?: number;
  transportAndConstructionKgCO2e?: number;
  endOfLifeCreditPercent?: number;
};

export const DEFAULT_ECONOMIC_CONFIGURATION: EconomicConfiguration = {
  schemaVersion: 4,
  analysisPeriodYears: 25,
  regulatoryModel: "gd-ii",
  simultaneityMode: "calculated",
  simultaneityPercent: 30,
  tusdFioBPercent: 28,
  fioB2029Rule: "full-100",
  commissioningYear: new Date().getFullYear(),
  capexTotal: 0,
  opexAnnual: 0,
  opexInflationPercent: 4.5,
  energyTariff: 0.9,
  energyInflationPercent: 4.5,
  discountRatePercent: 10,
  annualDegradationPercent: 0.5,
  firstYearDegradationPercent: 0,
  annualMismatchGrowthPercent: 0,
  annualAvailabilityChangePercent: 0,
  energyUncertaintyPercent: 5.0,
  pxxMethod: "auto",
  uncertaintyBudget: {
    interannualVariabilityPercent: 3,
    climateSourcePercent: 2,
    transpositionPercent: 1,
    pvModelPercent: 1.5,
    lossesPercent: 2,
    availabilityPercent: 1,
    otherPercent: 0,
    climateCorrelation: 0,
    modelCorrelation: 0,
    p50BiasCorrectionPercent: 0,
  },
  gridEmissionFactorKgCO2ePerKwh: 0.09, // ~90g CO2/kWh for Brazil
  annualGridDecarbonizationPercent: 0,
  moduleEmbodiedCarbonKgCO2ePerKwp: 0,
  balanceOfSystemEmbodiedCarbonKgCO2ePerKwp: 0,
  batteryEmbodiedCarbonKgCO2ePerKwh: 0,
  transportAndConstructionKgCO2e: 0,
  endOfLifeCreditPercent: 0,
};

export function getCapexTotal(config: EconomicConfiguration): number {
  if (config.capexTotal && config.capexTotal > 0) return config.capexTotal;
  return (config.capexModules ?? 0) + (config.capexInverters ?? 0) + (config.capexStructure ?? 0) + (config.capexBos ?? 0) + (config.capexLabor ?? 0) + (config.capexIndirect ?? 0);
}

export const DEFAULT_UNCERTAINTY_BUDGET: EnergyUncertaintyBudget = {
  ...DEFAULT_ECONOMIC_CONFIGURATION.uncertaintyBudget!,
};

export type UncertaintyBudgetResult = {
  method: "manual-normal" | "empirical-climate-convolution";
  interannualVariabilitySource: "user-budget" | "multi-year-simulation";
  combinedStandardUncertaintyPercent: number;
  p50EnergyKwh: number;
  p75EnergyKwh: number;
  p90EnergyKwh: number;
  budget: EnergyUncertaintyBudget;
  climateSampleCount: number;
  climateEvidenceFingerprint: string | null;
  weatherOnlyP50EnergyKwh: number | null;
  weatherOnlyP75EnergyKwh: number | null;
  weatherOnlyP90EnergyKwh: number | null;
  warnings: string[];
};

export type EmpiricalEnergyDistributionEvidence = {
  evidenceLevel?: "insufficient" | "indicative" | "long-term-record";
  sampleCount: number;
  annualEnergySamplesKwh: number[];
  evidenceFingerprint: string;
};

function finiteOr(value: number | undefined, fallback: number) {
  return Number.isFinite(value) ? value! : fallback;
}

export function normalizeUncertaintyBudget(
  config: EconomicConfiguration,
): EnergyUncertaintyBudget {
  const source = config.uncertaintyBudget;
  const legacy = Math.max(0, finiteOr(config.energyUncertaintyPercent, 5));
  if (!source) {
    return {
      ...DEFAULT_UNCERTAINTY_BUDGET,
      interannualVariabilityPercent: 0,
      climateSourcePercent: 0,
      transpositionPercent: 0,
      pvModelPercent: 0,
      lossesPercent: 0,
      availabilityPercent: 0,
      otherPercent: legacy,
    };
  }
  return {
    interannualVariabilityPercent: Math.max(0, finiteOr(source.interannualVariabilityPercent, 0)),
    climateSourcePercent: Math.max(0, finiteOr(source.climateSourcePercent, 0)),
    transpositionPercent: Math.max(0, finiteOr(source.transpositionPercent, 0)),
    pvModelPercent: Math.max(0, finiteOr(source.pvModelPercent, 0)),
    lossesPercent: Math.max(0, finiteOr(source.lossesPercent, 0)),
    availabilityPercent: Math.max(0, finiteOr(source.availabilityPercent, 0)),
    otherPercent: Math.max(0, finiteOr(source.otherPercent, 0)),
    climateCorrelation: Math.min(1, Math.max(-1, finiteOr(source.climateCorrelation, 0))),
    modelCorrelation: Math.min(1, Math.max(-1, finiteOr(source.modelCorrelation, 0))),
    p50BiasCorrectionPercent: finiteOr(source.p50BiasCorrectionPercent, 0),
  };
}

export function calculateUncertaintyBudget(
  config: EconomicConfiguration,
  simulatedEnergyKwh: number,
  empiricalEvidence?: EmpiricalEnergyDistributionEvidence,
): UncertaintyBudgetResult {
  const budget = normalizeUncertaintyBudget(config);
  const empiricalSamples = empiricalEvidence?.annualEnergySamplesKwh
    .map(Number)
    .filter((energy) => Number.isFinite(energy) && energy >= 0) ?? [];
  if (
    (config.pxxMethod ?? "auto") === "auto" &&
    empiricalSamples.length >= 2 &&
    empiricalEvidence?.evidenceFingerprint
  ) {
    return calculateEmpiricalUncertaintyBudget(
      budget,
      empiricalSamples,
      empiricalEvidence,
    );
  }
  const climateCovariance =
    2 *
    budget.climateCorrelation *
    budget.interannualVariabilityPercent *
    budget.climateSourcePercent;
  const modelCovariance =
    2 *
    budget.modelCorrelation *
    budget.transpositionPercent *
    budget.pvModelPercent;
  const variance =
    budget.interannualVariabilityPercent ** 2 +
    budget.climateSourcePercent ** 2 +
    budget.transpositionPercent ** 2 +
    budget.pvModelPercent ** 2 +
    budget.lossesPercent ** 2 +
    budget.availabilityPercent ** 2 +
    budget.otherPercent ** 2 +
    climateCovariance +
    modelCovariance;
  const sigmaPercent = Math.sqrt(Math.max(0, variance));
  const p50EnergyKwh =
    Math.max(0, simulatedEnergyKwh) *
    (1 + budget.p50BiasCorrectionPercent / 100);
  return {
    method: "manual-normal",
    interannualVariabilitySource: "user-budget",
    combinedStandardUncertaintyPercent: sigmaPercent,
    p50EnergyKwh,
    p75EnergyKwh: Math.max(0, p50EnergyKwh * (1 - (0.67448975 * sigmaPercent) / 100)),
    p90EnergyKwh: Math.max(0, p50EnergyKwh * (1 - (1.28155156 * sigmaPercent) / 100)),
    budget,
    climateSampleCount: 0,
    climateEvidenceFingerprint: null,
    weatherOnlyP50EnergyKwh: null,
    weatherOnlyP75EnergyKwh: null,
    weatherOnlyP90EnergyKwh: null,
    warnings: empiricalEvidence && empiricalSamples.length < 2
      ? [
          "A evidência climática contém menos de dois anos válidos; foi mantido o orçamento normal informado pelo usuário.",
        ]
      : [],
  };
}

function energyQuantile(values: number[], probability: number) {
  if (!values.length) return 0;
  const ordered = [...values].sort((left, right) => left - right);
  if (ordered.length === 1) return ordered[0];
  const position = Math.min(1, Math.max(0, probability)) * (ordered.length - 1);
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  const weight = position - lower;
  return ordered[lower] * (1 - weight) + ordered[upper] * weight;
}

/** Aproximação racional de Acklam para a inversa da normal padrão. */
function inverseStandardNormal(probability: number) {
  const p = Math.min(1 - 1e-12, Math.max(1e-12, probability));
  const a = [
    -39.69683028665376,
    220.9460984245205,
    -275.9285104469687,
    138.357751867269,
    -30.66479806614716,
    2.506628277459239,
  ];
  const b = [
    -54.47609879822406,
    161.5858368580409,
    -155.6989798598866,
    66.80131188771972,
    -13.28068155288572,
  ];
  const c = [
    -0.007784894002430293,
    -0.3223964580411365,
    -2.400758277161838,
    -2.549732539343734,
    4.374664141464968,
    2.938163982698783,
  ];
  const d = [
    0.007784695709041462,
    0.3224671290700398,
    2.445134137142996,
    3.754408661907416,
  ];
  const low = 0.02425;
  const high = 1 - low;
  if (p < low) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }
  if (p > high) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    return -(
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }
  const q = p - 0.5;
  const r = q * q;
  return (
    (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
  );
}

function calculateEmpiricalUncertaintyBudget(
  budget: EnergyUncertaintyBudget,
  samples: number[],
  evidence: EmpiricalEnergyDistributionEvidence,
): UncertaintyBudgetResult {
  const mean = samples.reduce((sum, energy) => sum + energy, 0) / samples.length;
  const sampleVariance = samples.reduce(
    (sum, energy) => sum + (energy - mean) ** 2,
    0,
  ) / (samples.length - 1);
  const empiricalVariabilityPercent =
    mean > 0 ? (Math.sqrt(Math.max(0, sampleVariance)) / mean) * 100 : 0;
  const climateCovariance =
    2 *
    budget.climateCorrelation *
    empiricalVariabilityPercent *
    budget.climateSourcePercent;
  const modelCovariance =
    2 *
    budget.modelCorrelation *
    budget.transpositionPercent *
    budget.pvModelPercent;
  const residualVariance = Math.max(
    0,
    budget.climateSourcePercent ** 2 +
      budget.transpositionPercent ** 2 +
      budget.pvModelPercent ** 2 +
      budget.lossesPercent ** 2 +
      budget.availabilityPercent ** 2 +
      budget.otherPercent ** 2 +
      climateCovariance +
      modelCovariance,
  );
  const residualSigmaPercent = Math.sqrt(residualVariance);
  const biasFactor = Math.max(0, 1 + budget.p50BiasCorrectionPercent / 100);
  const biasedSamples = samples.map((energy) => energy * biasFactor);
  let combinedDistribution: number[];
  if (residualSigmaPercent <= 1e-12) {
    combinedDistribution = biasedSamples;
  } else {
    const normalGridSize = 401;
    combinedDistribution = biasedSamples.flatMap((energy) =>
      Array.from({ length: normalGridSize }, (_, index) => {
        const probability = (index + 0.5) / normalGridSize;
        const factor =
          1 +
          (inverseStandardNormal(probability) * residualSigmaPercent) / 100;
        return Math.max(0, energy * factor);
      }),
    );
  }
  const empiricalBudget = {
    ...budget,
    interannualVariabilityPercent: empiricalVariabilityPercent,
  };
  return {
    method: "empirical-climate-convolution",
    interannualVariabilitySource: "multi-year-simulation",
    combinedStandardUncertaintyPercent: Math.sqrt(
      Math.max(0, empiricalVariabilityPercent ** 2 + residualVariance),
    ),
    p50EnergyKwh: energyQuantile(combinedDistribution, 0.5),
    p75EnergyKwh: energyQuantile(combinedDistribution, 0.25),
    p90EnergyKwh: energyQuantile(combinedDistribution, 0.1),
    budget: empiricalBudget,
    climateSampleCount: samples.length,
    climateEvidenceFingerprint: evidence.evidenceFingerprint,
    weatherOnlyP50EnergyKwh: energyQuantile(biasedSamples, 0.5),
    weatherOnlyP75EnergyKwh: energyQuantile(biasedSamples, 0.25),
    weatherOnlyP90EnergyKwh: energyQuantile(biasedSamples, 0.1),
    warnings: [
      ...(evidence.evidenceLevel !== "long-term-record"
        ? [
            `A distribuição climática tem ${samples.length} anos e permanece indicativa; use ao menos 15 anos civis rastreáveis para evidência de longo prazo.`,
          ]
        : []),
      ...(Math.abs(budget.climateCorrelation) > 1e-12
        ? [
            "A correlação entre variabilidade interanual e fonte climática entra pela covariância do orçamento; a forma empírica dos anos é preservada na convolução.",
          ]
        : []),
    ],
  };
}

export type MultiYearEnergyProjectionItem = {
  year: number;
  energyKwh: number;
  ageDegradationFactor: number;
  mismatchFactor: number;
  availabilityFactor: number;
  combinedFactor: number;
};

export function buildMultiYearEnergyProjection(
  config: EconomicConfiguration,
  firstYearEnergyKwh: number,
): MultiYearEnergyProjectionItem[] {
  const initialFactor = 1 - Math.max(0, finiteOr(config.firstYearDegradationPercent, 0)) / 100;
  const annualDegradation = Math.max(0, finiteOr(config.annualDegradationPercent, 0)) / 100;
  const mismatchGrowth = Math.max(0, finiteOr(config.annualMismatchGrowthPercent, 0)) / 100;
  const availabilityChange = finiteOr(config.annualAvailabilityChangePercent, 0) / 100;
  return Array.from({ length: Math.max(1, Math.round(config.analysisPeriodYears)) }, (_, index) => {
    const year = index + 1;
    const ageDegradationFactor = initialFactor * Math.pow(1 - annualDegradation, index);
    const mismatchFactor = Math.pow(1 - mismatchGrowth, index);
    const availabilityFactor = Math.max(0, Math.pow(1 + availabilityChange, index));
    const combinedFactor = ageDegradationFactor * mismatchFactor * availabilityFactor;
    return {
      year,
      energyKwh: Math.max(0, firstYearEnergyKwh) * combinedFactor,
      ageDegradationFactor,
      mismatchFactor,
      availabilityFactor,
      combinedFactor,
    };
  });
}

export type CashFlowYear = {
  year: number;
  energyGeneratedKwh: number;
  revenue: number;
  opex: number;
  replacements: number;
  debtService: number;
  tax: number;
  /** Depreciação do ano. Despesa dedutível que não consome caixa. */
  depreciation?: number;
  /** Base tributável depois de compensar prejuízo acumulado. */
  taxableProfit?: number;
  /** Prejuízo fiscal acumulado ao fim do ano. */
  carriedLoss?: number;
  /** Tributos sobre faturamento (PIS/COFINS ou Simples), dentro de `tax`. */
  revenueTax?: number;
  netCashFlow: number;
  cumulativeCashFlow: number;
  discountedCashFlow: number;
  cumulativeDiscountedCashFlow: number;
  degradationFactor: number;
  mismatchFactor: number;
  availabilityFactor: number;
};

export type CarbonBalanceResult = {
  methodology: "avoided-only" | "lifecycle";
  grossAvoidedEmissionsKgCO2e: number;
  lifecycleEmissionsKgCO2e: number;
  endOfLifeCreditKgCO2e: number;
  netAvoidedEmissionsKgCO2e: number;
  avoidedEmissionsKgCO2e: number;
  carbonPaybackYears: number | null;
  lifecycleCarbonIntensityKgCO2ePerKwh: number;
  treesEquivalent: number;
  carsTakenOffRoad: number;
};

export type EconomicResult = {
  cashFlows: CashFlowYear[];
  npv: number; // Valor Presente Líquido (do acionista)
  irrPercent: number | null; // Taxa Interna de Retorno (do acionista)
  paybackYears: number | null;
  discountedPaybackYears: number | null;
  lcoe: number; // Levelized Cost of Energy
  totalRevenue: number;
  totalOpex: number;
  totalCapex: number;
  carbonBalance: CarbonBalanceResult;
  energyProjection: MultiYearEnergyProjectionItem[];
  regulatoryYears: Array<BrazilianSceeAnnualResult & {
    year: number;
    selfConsumptionBenefitR$: number;
  }>;
  regulatoryLedger?: BrazilianSceeMonthlyLedgerResult;
  /** Presente só quando o regime brasileiro foi declarado. */
  brazilianTaxSummary?: BrazilianTaxSummary;
};

export type BrazilianTaxSummary = {
  modelVersion: string;
  regime: BrazilianTaxConfiguration["regime"];
  contractModel: string;
  contractRationale: string;
  /** A entrada de caixa compõe base tributável neste modelo de contratação? */
  taxableRevenue: boolean;
  totalDepreciationBrl: number;
  totalProfitTaxBrl: number;
  totalRevenueTaxBrl: number;
  totalTaxBrl: number;
  /** Prejuízo fiscal ainda não compensado no fim do horizonte. */
  unusedCarriedLossBrl: number;
  /** Composição da linha de financiamento, quando declarada. */
  financingComposition?: string;
  financingAllInNominalRatePercent?: number;
  financingAllInRealRatePercent?: number;
  monetaryBasis: MonetaryBasis;
  /** Incoerências entre base declarada e taxas informadas. */
  warnings: string[];
};

function calculateIrr(cashFlows: number[], guess = 0.1): number | null {
  const maxIterations = 1000;
  const precision = 1e-7;
  let rate = guess;

  for (let i = 0; i < maxIterations; i++) {
    let npv = 0;
    let dNpv = 0;

    for (let t = 0; t < cashFlows.length; t++) {
      const pow = Math.pow(1 + rate, t);
      npv += cashFlows[t] / pow;
      if (t > 0) {
        dNpv -= (t * cashFlows[t]) / (pow * (1 + rate));
      }
    }

    if (Math.abs(npv) < precision) {
      return rate * 100;
    }

    if (Math.abs(dNpv) < 1e-12) {
      break;
    }

    rate -= npv / dNpv;
  }

  return null; // Não convergiu
}

function calculatePmt(rate: number, nper: number, pv: number): number {
  if (rate === 0) return pv / nper;
  return pv * (rate * Math.pow(1 + rate, nper)) / (Math.pow(1 + rate, nper) - 1);
}

export function calculateEconomicFeasibility(
  config: EconomicConfiguration,
  firstYearEnergyKwh: number,
  firstYearEnergyPeakKwh?: number,
  firstYearEnergyOffPeakKwh?: number,
  firstYearExportedKwh?: number,
  firstYearSelfConsumedKwh?: number,
  systemContext: EconomicSystemContext = {},
): EconomicResult {
  const cashFlows: CashFlowYear[] = [];
  
  const totalCapex = getCapexTotal(config);
  
  const debtFraction = (config.debtFractionPercent ?? 0) / 100;
  const debtAmount = totalCapex * debtFraction;
  const equityAmount = totalCapex - debtAmount;
  
  // A linha BNDES/FINAME, quando declarada, compõe custo financeiro e spreads
  // e passa a governar o juro. Uma taxa única não representa a linha: o custo
  // ao tomador é composto, e parte dele pode ser indexada ao IPCA.
  const generalInflationPercent = config.generalInflationPercent ?? 0;
  const financingRate = config.brazilianFinancing
    ? composeBrazilianFinancingRate(config.brazilianFinancing, generalInflationPercent)
    : null;
  const interestRate =
    (financingRate?.allInNominalRatePercent ?? config.debtInterestRatePercent ?? 0) / 100;
  const tenor = config.debtTenorYears ?? 0;
  const gracePeriod = config.debtGracePeriodYears ?? 0;
  const amortizationType = config.debtAmortizationType ?? "price";
  const amortizationTerm = Math.max(1, tenor - gracePeriod);
  const annualDebtServicePrice = amortizationTerm > 0 ? calculatePmt(interestRate, amortizationTerm, debtAmount) : 0;
  const annualDebtServiceSacPrincipal = amortizationTerm > 0 ? debtAmount / amortizationTerm : 0;
  
  let cumulativeCashFlow = -equityAmount;
  let cumulativeDiscountedCashFlow = -equityAmount;
  
  const discountRate = config.discountRatePercent / 100;
  const opexInflation = config.opexInflationPercent / 100;
  const energyInflation = config.energyInflationPercent / 100;
  const corporateTaxRate = (config.corporateTaxRatePercent ?? 0) / 100;
  // Regime completo só entra quando declarado. Sem ele o cálculo permanece o
  // de antes, e projeto salvo no modelo antigo reabre com o mesmo número.
  const taxRegime = config.brazilianTax ?? null;
  const contractProfile = taxRegime ? resolveContractModel(taxRegime.contractModel) : null;
  let carriedLoss = 0;
  let totalDepreciation = 0;
  let totalRevenueTax = 0;
  let totalProfitTax = 0;
  const energyProjection = buildMultiYearEnergyProjection(config, firstYearEnergyKwh);

  // Ano 0 (Investimento inicial do acionista)
  cashFlows.push({
    year: 0,
    energyGeneratedKwh: 0,
    revenue: 0,
    opex: 0,
    replacements: 0,
    debtService: 0,
    tax: 0,
    netCashFlow: -equityAmount,
    cumulativeCashFlow,
    discountedCashFlow: -equityAmount,
    cumulativeDiscountedCashFlow,
    degradationFactor: 1,
    mismatchFactor: 1,
    availabilityFactor: 1,
  });

  const rawCashFlows: number[] = [-equityAmount];
  let totalRevenue = 0;
  let totalOpex = 0;
  
  let discountedEnergy = 0;
  let discountedCost = totalCapex; // LCOE considers total project cost

  let remainingDebt = debtAmount;
  const regulatoryYears: EconomicResult["regulatoryYears"] = [];
  const tusdWeight = (config.tusdFioBPercent ?? 28) / 100;
  const monthlyExportShape = systemContext.monthlyExportedEnergyKwh?.length === 12 &&
    systemContext.monthlyExportedEnergyKwh.every(
      (value) => Number.isFinite(value) && value >= 0,
    )
    ? systemContext.monthlyExportedEnergyKwh
    : null;
  const monthlyExportTotal = monthlyExportShape?.reduce((sum, value) => sum + value, 0) ?? 0;
  const validMonthlyShape = (values: number[] | undefined) =>
    values?.length === 12 &&
    values.every((value) => Number.isFinite(value) && value >= 0)
      ? values
      : null;
  const monthlyPeakExportShape = validMonthlyShape(
    systemContext.monthlyExportedEnergyPeakKwh,
  );
  const monthlyOffPeakExportShape = validMonthlyShape(
    systemContext.monthlyExportedEnergyOffPeakKwh,
  );
  const generatorUnit = config.scee?.consumerUnits.find(
    (unit) => unit.id === config.scee?.generatorUnitId,
  );
  const hasRequiredExportPosts =
    generatorUnit?.tariffGroup !== "A" ||
    Boolean(monthlyPeakExportShape && monthlyOffPeakExportShape);
  const hasReconcilableExportShape =
    monthlyExportTotal > 0 || firstYearExportedKwh === 0;
  const regulatoryLedger =
    config.scee &&
    monthlyExportShape &&
    hasReconcilableExportShape &&
    hasRequiredExportPosts &&
    firstYearExportedKwh !== undefined
      ? calculateBrazilianSceeMonthlyLedger(
          config.scee,
          energyProjection.flatMap((projection) => {
            const exportScale = monthlyExportTotal > 0
              ? firstYearExportedKwh / monthlyExportTotal
              : 0;
            const relativeEnergyFactor = firstYearEnergyKwh > 0
              ? projection.energyKwh / firstYearEnergyKwh
              : 0;
            const calendarYear =
              (config.commissioningYear ?? new Date().getFullYear()) + projection.year - 1;
            const fioBChargeFraction = getFioBChargeRule(
              config.regulatoryModel,
              projection.year,
              config.commissioningYear ?? new Date().getFullYear(),
              config.fioB2029Rule,
            );
            return monthlyExportShape.map((exportedEnergyKwh, monthIndex) => {
              const scenarioScale = exportScale * relativeEnergyFactor;
              return {
                periodIndex: (projection.year - 1) * 12 + monthIndex,
                yearIndex: projection.year,
                calendarYear,
                month: monthIndex + 1,
                exportedEnergyKwh: exportedEnergyKwh * scenarioScale,
                ...(generatorUnit?.tariffGroup === "A"
                  ? {
                      exportedEnergyPeakKwh:
                        (monthlyPeakExportShape?.[monthIndex] ?? 0) * scenarioScale,
                      exportedEnergyOffPeakKwh:
                        (monthlyOffPeakExportShape?.[monthIndex] ?? 0) * scenarioScale,
                    }
                  : {}),
                fioBChargeFraction,
                tariffEscalationFactor: Math.pow(
                  1 + energyInflation,
                  projection.year - 1,
                ),
              };
            });
          }),
          tusdWeight,
        )
      : undefined;

  for (let year = 1; year <= config.analysisPeriodYears; year++) {
    const projection = energyProjection[year - 1];
    const currentEnergy = projection.energyKwh;
    const relativeEnergyFactor = firstYearEnergyKwh > 0
      ? currentEnergy / firstYearEnergyKwh
      : 0;
    
    let revenue = 0;
    const fioBRule = getFioBChargeRule(config.regulatoryModel, year, config.commissioningYear ?? new Date().getFullYear(), config.fioB2029Rule);
    
    let simultaneity = (config.simultaneityPercent ?? 30) / 100;
    if (config.simultaneityMode === "calculated" && firstYearExportedKwh !== undefined && firstYearSelfConsumedKwh !== undefined) {
      const total = firstYearExportedKwh + firstYearSelfConsumedKwh;
      if (total > 0) {
        simultaneity = firstYearSelfConsumedKwh / total;
      }
    }
    
    if (
      config.scee &&
      firstYearExportedKwh !== undefined &&
      firstYearSelfConsumedKwh !== undefined
    ) {
      const tariffEscalationFactor = Math.pow(1 + energyInflation, year - 1);
      const currentExportedEnergy = Math.max(
        0,
        firstYearExportedKwh * relativeEnergyFactor,
      );
      const currentSelfConsumedEnergy = Math.max(
        0,
        firstYearSelfConsumedKwh * relativeEnergyFactor,
      );
      const generatorUnit = config.scee.consumerUnits.find(
        (unit) => unit.id === config.scee?.generatorUnitId,
      );
      const selfConsumptionTariff = Math.max(
        0,
        generatorUnit?.energyTariffRskWh ?? config.energyTariff,
      ) * tariffEscalationFactor;
      const selfConsumptionBenefitR$ =
        currentSelfConsumedEnergy * selfConsumptionTariff;
      const regulatoryResult = regulatoryLedger
        ? summarizeBrazilianSceeMonthlyYear(regulatoryLedger, year)
        : calculateBrazilianSceeAnnualBenefit(
            config.scee,
            currentExportedEnergy,
            fioBRule,
            tusdWeight,
            tariffEscalationFactor,
          );
      revenue = selfConsumptionBenefitR$ + regulatoryResult.annualBenefitR$;
      regulatoryYears.push({
        ...regulatoryResult,
        year,
        selfConsumptionBenefitR$,
      });
    } else if (config.energyTariffPeak !== undefined && firstYearEnergyPeakKwh !== undefined && firstYearEnergyOffPeakKwh !== undefined) {
      const currentPeakEnergy = firstYearEnergyPeakKwh * relativeEnergyFactor;
      const currentOffPeakEnergy = firstYearEnergyOffPeakKwh * relativeEnergyFactor;
      const currentPeakTariff = config.energyTariffPeak * Math.pow(1 + energyInflation, year - 1);
      const currentOffPeakTariff = config.energyTariff * Math.pow(1 + energyInflation, year - 1);
      
      const peakFioBDiscount = currentPeakTariff * tusdWeight * fioBRule;
      const offPeakFioBDiscount = currentOffPeakTariff * tusdWeight * fioBRule;
      
      const peakRevenue = (currentPeakEnergy * simultaneity * currentPeakTariff) + (currentPeakEnergy * (1 - simultaneity) * (currentPeakTariff - peakFioBDiscount));
      const offPeakRevenue = (currentOffPeakEnergy * simultaneity * currentOffPeakTariff) + (currentOffPeakEnergy * (1 - simultaneity) * (currentOffPeakTariff - offPeakFioBDiscount));
      revenue = peakRevenue + offPeakRevenue;
    } else {
      const currentTariff = config.energyTariff * Math.pow(1 + energyInflation, year - 1);
      const fioBDiscount = currentTariff * tusdWeight * fioBRule;
      
      const revenueSimultaneous = (currentEnergy * simultaneity) * currentTariff;
      const revenueInjected = (currentEnergy * (1 - simultaneity)) * (currentTariff - fioBDiscount);
      revenue = revenueSimultaneous + revenueInjected;
    }
    
    const currentOpex = config.opexAnnual * Math.pow(1 + opexInflation, year - 1);
    
    let replacements = 0;
    if (config.inverterReplacementYear === year && config.inverterReplacementCost) {
      replacements += config.inverterReplacementCost * Math.pow(1 + opexInflation, year - 1);
    }
    if (config.batteryReplacementYear === year && config.batteryReplacementCost) {
      replacements += config.batteryReplacementCost * Math.pow(1 + opexInflation, year - 1);
    }
    
    let currentDebtService = 0;
    let interestPayment = 0;
    if (year <= tenor && remainingDebt > 0) {
      interestPayment = remainingDebt * interestRate;
      let principalPayment = 0;
      if (year > gracePeriod) {
        if (amortizationType === "sac") {
          principalPayment = annualDebtServiceSacPrincipal;
        } else {
          principalPayment = Math.max(0, annualDebtServicePrice - interestPayment);
        }
        principalPayment = Math.min(principalPayment, remainingDebt);
      }
      currentDebtService = principalPayment + interestPayment;
      remainingDebt -= principalPayment;
    }
    
    const ebt = revenue - currentOpex - replacements - interestPayment;

    let tax = 0;
    let depreciation = 0;
    let taxableProfit = 0;
    let revenueTax = 0;

    if (taxRegime) {
      // A depreciação é o que faltava. Para um ativo de capital ela é a maior
      // dedução, e não consome caixa: entra na base tributável e sai do fluxo
      // apenas pelo imposto que deixa de ser pago.
      depreciation = annualDepreciation(totalCapex, taxRegime, year);
      const yearTax = calculateBrazilianTaxYear(
        {
          grossInflowBrl: revenue,
          operatingExpenseBrl: currentOpex,
          replacementExpenseBrl: replacements,
          interestExpenseBrl: interestPayment,
          depreciationExpenseBrl: depreciation,
        },
        taxRegime,
        carriedLoss,
      );
      tax = yearTax.totalTaxBrl;
      taxableProfit = yearTax.taxableProfitBrl;
      revenueTax = yearTax.pisCofinsBrl + yearTax.simplesBrl;
      // O prejuízo segue para o ano seguinte em vez de evaporar.
      carriedLoss = yearTax.carriedLossBrl;
      totalDepreciation += yearTax.depreciationExpenseBrl;
      totalRevenueTax += revenueTax;
      totalProfitTax += tax - revenueTax;
    } else if (corporateTaxRate > 0 && ebt > 0) {
      tax = ebt * corporateTaxRate;
      taxableProfit = ebt;
      totalProfitTax += tax;
    }

    const netCashFlow = revenue - currentOpex - replacements - currentDebtService - tax;
    
    cumulativeCashFlow += netCashFlow;
    
    const discountFactor = Math.pow(1 + discountRate, year);
    const discountedCashFlow = netCashFlow / discountFactor;
    cumulativeDiscountedCashFlow += discountedCashFlow;
    
    cashFlows.push({
      year,
      energyGeneratedKwh: currentEnergy,
      revenue,
      opex: currentOpex,
      replacements,
      debtService: currentDebtService,
      tax,
      // Sem regime declarado estes campos ficam AUSENTES, e não zerados:
      // "R$ 0 de depreciação" afirmaria que o conceito existe e não se
      // aplicou, quando a verdade é que ele não foi modelado.
      depreciation: taxRegime ? depreciation : undefined,
      taxableProfit: taxRegime ? taxableProfit : undefined,
      carriedLoss: taxRegime ? carriedLoss : undefined,
      revenueTax: taxRegime ? revenueTax : undefined,
      netCashFlow,
      cumulativeCashFlow,
      discountedCashFlow,
      cumulativeDiscountedCashFlow,
      degradationFactor: projection.ageDegradationFactor,
      mismatchFactor: projection.mismatchFactor,
      availabilityFactor: projection.availabilityFactor,
    });
    
    rawCashFlows.push(netCashFlow);
    totalRevenue += revenue;
    totalOpex += currentOpex + replacements;
    
    discountedEnergy += currentEnergy / discountFactor;
    discountedCost += (currentOpex + replacements) / discountFactor;
  }

  let paybackYears: number | null = null;
  for (let i = 1; i < cashFlows.length; i++) {
    if (cashFlows[i].cumulativeCashFlow >= 0 && cashFlows[i - 1].cumulativeCashFlow < 0) {
      const prev = cashFlows[i - 1].cumulativeCashFlow;
      const curr = cashFlows[i].netCashFlow;
      paybackYears = (i - 1) + Math.abs(prev) / curr;
      break;
    }
  }

  let discountedPaybackYears: number | null = null;
  for (let i = 1; i < cashFlows.length; i++) {
    if (cashFlows[i].cumulativeDiscountedCashFlow >= 0 && cashFlows[i - 1].cumulativeDiscountedCashFlow < 0) {
      const prev = cashFlows[i - 1].cumulativeDiscountedCashFlow;
      const curr = cashFlows[i].discountedCashFlow;
      discountedPaybackYears = (i - 1) + Math.abs(prev) / curr;
      break;
    }
  }

  const npv = cumulativeDiscountedCashFlow;
  const irrPercent = calculateIrr(rawCashFlows);
  const lcoe = discountedEnergy > 0 ? discountedCost / discountedEnergy : 0;
  
  const totalEnergyGenerated = cashFlows.reduce((sum, cf) => sum + cf.energyGeneratedKwh, 0);
  const gridFactor = Math.max(0, config.gridEmissionFactorKgCO2ePerKwh ?? 0.09);
  const annualGridDecarbonization = Math.min(
    1,
    Math.max(0, finiteOr(config.annualGridDecarbonizationPercent, 0) / 100),
  );
  const grossAvoidedEmissionsKgCO2e = cashFlows
    .filter((cashFlow) => cashFlow.year > 0)
    .reduce(
      (sum, cashFlow) =>
        sum +
        cashFlow.energyGeneratedKwh *
          gridFactor *
          Math.pow(1 - annualGridDecarbonization, cashFlow.year - 1),
      0,
    );
  const lifecycleEmissionsKgCO2e =
    Math.max(0, systemContext.systemCapacityKwp ?? 0) *
      Math.max(0, finiteOr(config.moduleEmbodiedCarbonKgCO2ePerKwp, 0)) +
    Math.max(0, systemContext.systemCapacityKwp ?? 0) *
      Math.max(0, finiteOr(config.balanceOfSystemEmbodiedCarbonKgCO2ePerKwp, 0)) +
    Math.max(0, systemContext.batteryCapacityKwh ?? 0) *
      Math.max(0, finiteOr(config.batteryEmbodiedCarbonKgCO2ePerKwh, 0)) +
    Math.max(0, finiteOr(config.transportAndConstructionKgCO2e, 0));
  const endOfLifeCreditKgCO2e =
    lifecycleEmissionsKgCO2e *
    (Math.min(100, Math.max(0, finiteOr(config.endOfLifeCreditPercent, 0))) / 100);
  const netAvoidedEmissionsKgCO2e =
    grossAvoidedEmissionsKgCO2e -
    lifecycleEmissionsKgCO2e +
    endOfLifeCreditKgCO2e;
  let carbonPaybackYears: number | null = lifecycleEmissionsKgCO2e === 0 ? 0 : null;
  if (carbonPaybackYears === null) {
    let cumulativeAvoided = 0;
    for (const cashFlow of cashFlows.filter((item) => item.year > 0)) {
      const annualAvoided =
        cashFlow.energyGeneratedKwh *
        gridFactor *
        Math.pow(1 - annualGridDecarbonization, cashFlow.year - 1);
      if (cumulativeAvoided + annualAvoided >= lifecycleEmissionsKgCO2e) {
        carbonPaybackYears =
          cashFlow.year - 1 +
          (lifecycleEmissionsKgCO2e - cumulativeAvoided) /
            Math.max(annualAvoided, 1e-9);
        break;
      }
      cumulativeAvoided += annualAvoided;
    }
  }
  const hasLifecycleInputs = lifecycleEmissionsKgCO2e > 0;
  const carbonBalance: CarbonBalanceResult = {
    methodology: hasLifecycleInputs ? "lifecycle" : "avoided-only",
    grossAvoidedEmissionsKgCO2e,
    lifecycleEmissionsKgCO2e,
    endOfLifeCreditKgCO2e,
    netAvoidedEmissionsKgCO2e,
    avoidedEmissionsKgCO2e: netAvoidedEmissionsKgCO2e,
    carbonPaybackYears,
    lifecycleCarbonIntensityKgCO2ePerKwh:
      totalEnergyGenerated > 0
        ? (lifecycleEmissionsKgCO2e - endOfLifeCreditKgCO2e) /
          totalEnergyGenerated
        : 0,
    treesEquivalent: Math.max(0, netAvoidedEmissionsKgCO2e) / 21,
    carsTakenOffRoad: Math.max(0, netAvoidedEmissionsKgCO2e) / 4600,
  };

  // O resumo fiscal só existe quando o regime foi declarado. Devolver um
  // resumo vazio no modelo antigo faria a interface mostrar "R$ 0 de
  // depreciação" onde o correto é não haver o conceito.
  let brazilianTaxSummary: BrazilianTaxSummary | undefined;
  if (taxRegime && contractProfile) {
    const warnings: string[] = [];
    const basis: MonetaryBasis = config.monetaryBasis ?? "nominal";

    // Base real com reajustes nominais é o erro clássico do fluxo longo:
    // desconta-se fluxo inflacionado por taxa que já tirou a inflação, e o
    // VPL sai alto. Num horizonte de 25 anos o desvio é grande, então é
    // melhor acusar do que corrigir escondido.
    if (basis === "real" && generalInflationPercent > 0) {
      const nominalDiscount = toNominalRatePercent(
        config.discountRatePercent,
        generalInflationPercent,
      );
      warnings.push(
        `A base declarada é real, mas há inflação geral de ${generalInflationPercent.toFixed(2)} % informada. ` +
          `Confira se a taxa de desconto de ${config.discountRatePercent.toFixed(2)} % é real; a nominal equivalente seria ${nominalDiscount.toFixed(2)} %.`,
      );
    }
    // O aviso vale SEMPRE no Presumido, e não só quando houve depreciação —
    // é justamente por o regime zerá-la que a condição anterior nunca
    // disparava, e o projetista ficava sem saber por que o escudo sumiu.
    // "R$ 0,00 de depreciação" no Lucro Real lê-se como "o escudo não vale
    // nada", quando a verdade costuma ser que não há CAPEX declarado para
    // depreciar. São coisas diferentes, e só uma delas é problema do projeto.
    if (
      taxRegime.regime === "lucro-real" &&
      totalDepreciation <= 0 &&
      contractProfile.taxableRevenue
    ) {
      warnings.push(
        totalCapex > 0
          ? "A depreciação ficou zerada: confira a fração depreciável do CAPEX informada."
          : "A depreciação ficou zerada porque não há CAPEX declarado. Sem investimento informado não existe base a depreciar, e o escudo fiscal do Lucro Real não aparece.",
      );
    }
    if (taxRegime.regime === "lucro-presumido") {
      warnings.push(
        "No Lucro Presumido a depreciação não reduz tributo: a base é presunção sobre a receita bruta, e não o lucro apurado.",
      );
    }
    if (!contractProfile.taxableRevenue) {
      warnings.push(
        `${contractProfile.label}: ${contractProfile.rationale}`,
      );
    }
    if (carriedLoss > 0) {
      warnings.push(
        `Restam R$ ${carriedLoss.toFixed(2)} de prejuízo fiscal sem compensar ao fim do horizonte.`,
      );
    }

    brazilianTaxSummary = {
      modelVersion: BRAZILIAN_TAX_MODEL_VERSION,
      regime: taxRegime.regime,
      contractModel: contractProfile.label,
      contractRationale: contractProfile.rationale,
      taxableRevenue: contractProfile.taxableRevenue,
      totalDepreciationBrl: totalDepreciation,
      totalProfitTaxBrl: totalProfitTax,
      totalRevenueTaxBrl: totalRevenueTax,
      totalTaxBrl: totalProfitTax + totalRevenueTax,
      unusedCarriedLossBrl: carriedLoss,
      financingComposition: financingRate?.composition,
      financingAllInNominalRatePercent: financingRate?.allInNominalRatePercent,
      financingAllInRealRatePercent: financingRate?.allInRealRatePercent,
      monetaryBasis: basis,
      warnings,
    };
  }

  return {
    cashFlows,
    npv,
    irrPercent,
    paybackYears,
    discountedPaybackYears,
    lcoe,
    totalRevenue,
    totalOpex,
    totalCapex,
    carbonBalance,
    energyProjection,
    regulatoryYears,
    regulatoryLedger,
    brazilianTaxSummary,
  };
}

export type EconomicScenarios = {
  p50: EconomicResult;
  p75: EconomicResult;
  p90: EconomicResult;
  uncertainty: UncertaintyBudgetResult;
};

export function calculateAllEconomicScenarios(
  config: EconomicConfiguration,
  firstYearEnergyKwh: number,
  firstYearEnergyPeakKwh?: number,
  firstYearEnergyOffPeakKwh?: number,
  firstYearExportedKwh?: number,
  firstYearSelfConsumedKwh?: number,
  systemContext: EconomicSystemContext = {},
  empiricalEvidence?: EmpiricalEnergyDistributionEvidence,
): EconomicScenarios {
  const uncertainty = calculateUncertaintyBudget(
    config,
    firstYearEnergyKwh,
    empiricalEvidence,
  );
  const energyP50 = uncertainty.p50EnergyKwh;
  const energyP75 = uncertainty.p75EnergyKwh;
  const energyP90 = uncertainty.p90EnergyKwh;

  const scaleP50 = firstYearEnergyKwh > 0 ? energyP50 / firstYearEnergyKwh : 1;
  const scaleP75 = firstYearEnergyKwh > 0 ? energyP75 / firstYearEnergyKwh : 1;
  const scaleP90 = firstYearEnergyKwh > 0 ? energyP90 / firstYearEnergyKwh : 1;
  const scaleOptionalEnergy = (energy: number | undefined, scale: number) =>
    energy === undefined ? undefined : energy * scale;
  const scaledContext = (scale: number): EconomicSystemContext => ({
    ...systemContext,
    monthlyExportedEnergyKwh: systemContext.monthlyExportedEnergyKwh?.map(
      (energy) => energy * scale,
    ),
    monthlyExportedEnergyPeakKwh:
      systemContext.monthlyExportedEnergyPeakKwh?.map(
        (energy) => energy * scale,
      ),
    monthlyExportedEnergyOffPeakKwh:
      systemContext.monthlyExportedEnergyOffPeakKwh?.map(
        (energy) => energy * scale,
      ),
  });
  const calculateScenario = (energy: number, scale: number) =>
    calculateEconomicFeasibility(
      config,
      energy,
      scaleOptionalEnergy(firstYearEnergyPeakKwh, scale),
      scaleOptionalEnergy(firstYearEnergyOffPeakKwh, scale),
      scaleOptionalEnergy(firstYearExportedKwh, scale),
      scaleOptionalEnergy(firstYearSelfConsumedKwh, scale),
      scaledContext(scale),
    );

  return {
    p50: calculateScenario(energyP50, scaleP50),
    p75: calculateScenario(energyP75, scaleP75),
    p90: calculateScenario(energyP90, scaleP90),
    uncertainty,
  };
}
