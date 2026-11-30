import {
  assessBrazilianIcms,
  type BrazilianIcmsConfiguration,
} from "./brazilian-icms.ts";

export const BRAZILIAN_DG_REGULATION_VERSION =
  "lei-14300-2022-arts-12-27@2026-08";
export const BRAZILIAN_GROUP_A_REGULATION_VERSION =
  "ren-1000-2021-arts-293-301@2026-08";

export type BrazilianSceeModality =
  | "local"
  | "remote-self-consumption"
  | "shared-generation"
  | "multiple-consumer-units";

export type BrazilianTariffGroup = "A" | "B";
export type BrazilianSceeAllocationMode = "percentage" | "priority";
export type BrazilianGroupATariffModality = "green" | "blue";
export type BrazilianSceeTariffPost = "conventional" | "peak" | "off-peak";

export type BrazilianGroupATariffProfile = {
  modality: BrazilianGroupATariffModality;
  monthlyConsumptionPeakKwh: number[];
  monthlyConsumptionOffPeakKwh: number[];
  /** Componente TE Energia usado exclusivamente na conversão entre postos. */
  teEnergyPeakRskWh: number;
  teEnergyOffPeakRskWh: number;
  /** Tarifa final evitável usada no benefício da energia compensada. */
  energyTariffPeakRskWh: number;
  energyTariffOffPeakRskWh: number;
  /** Máxima demanda medida da fatura, idealmente integralizada em 15 minutos. */
  monthlyMeasuredDemandPeakKw: number[];
  monthlyMeasuredDemandOffPeakKw: number[];
  /** Verde usa apenas os campos fora de ponta como demanda única. */
  contractedDemandPeakKw?: number;
  contractedDemandOffPeakKw: number;
  demandTariffPeakRskW?: number;
  demandTariffOffPeakRskW: number;
};

export type BrazilianSceeConsumerUnit = {
  id: string;
  label: string;
  distributorId: string;
  tariffGroup: BrazilianTariffGroup;
  annualConsumptionKwh: number;
  /** Doze ciclos mensais, janeiro a dezembro. Se ausente, o motor declara e usa perfil plano. */
  monthlyConsumptionKwh?: number[];
  /** Obrigatório no Grupo A: postos tarifários e demanda lida da fatura. */
  groupATariff?: BrazilianGroupATariffProfile;
  energyTariffRskWh: number;
  minimumBillKwhPerMonth: number;
  allocationPercent?: number;
  priority?: number;
  /**
   * Parcela manual que continua incidindo sobre a energia compensada além do
   * Fio B. Mantida explícita porque tributos e componentes variam por UF,
   * classe, decisão judicial e ciclo tarifário.
   */
  otherNonCompensableRskWh?: number;
};

export type BrazilianSceeConfiguration = {
  schemaVersion: 1;
  regulationVersion: typeof BRAZILIAN_DG_REGULATION_VERSION;
  modality: BrazilianSceeModality;
  allocationMode: BrazilianSceeAllocationMode;
  generatorUnitId: string;
  distributorId: string;
  creditValidityMonths: 60;
  consumerUnits: BrazilianSceeConsumerUnit[];
  /**
   * ICMS estadual sobre a energia compensada. Ausente, o modelo segue como
   * antes e a parcela do imposto permanece dentro da tarifa evitada — que
   * é o certo apenas onde o estado isenta pelo Convênio 16/2015.
   *
   * Fica no projeto, e não na unidade consumidora, porque a Lei 14.300 exige
   * que todas as unidades estejam na área da mesma distribuidora, logo no
   * mesmo estado.
   */
  icms?: BrazilianIcmsConfiguration;
};

export type BrazilianSceeValidationIssue = {
  id: string;
  severity: "warning" | "error";
  message: string;
};

export type BrazilianSceeUnitResult = {
  unitId: string;
  label: string;
  /** ICMS por kWh que a compensação não evita, somado ao do Fio B. */
  nonAvoidableIcmsRskWh?: number;
  offeredEnergyKwh: number;
  compensatedEnergyKwh: number;
  unusedAllocationKwh: number;
  avoidedTariffRskWh: number;
  benefitR$: number;
};

export type BrazilianSceeAnnualResult = {
  regulationVersion: typeof BRAZILIAN_DG_REGULATION_VERSION;
  methodology: "annualized-scee" | "monthly-fifo-scee";
  fioBChargeFraction: number;
  exportedEnergyKwh: number;
  allocatedEnergyKwh: number;
  endingCreditsKwh: number;
  fioBChargeR$: number;
  annualBenefitR$: number;
  expiredCreditsKwh?: number;
  groupADemandChargeR$?: number;
  groupADemandOverrunChargeR$?: number;
  units: BrazilianSceeUnitResult[];
  issues: BrazilianSceeValidationIssue[];
};

export type BrazilianSceeMonthlyPeriodInput = {
  periodIndex: number;
  yearIndex: number;
  calendarYear: number;
  month: number;
  exportedEnergyKwh: number;
  exportedEnergyPeakKwh?: number;
  exportedEnergyOffPeakKwh?: number;
  fioBChargeFraction: number;
  tariffEscalationFactor?: number;
};

export type BrazilianSceeCreditLot = {
  unitId: string;
  tariffPost?: BrazilianSceeTariffPost;
  originPeriodIndex: number;
  expiresAtPeriodIndex: number;
  remainingEnergyKwh: number;
};

export type BrazilianSceeMonthlyUnitResult = {
  unitId: string;
  label: string;
  consumptionProfile: "provided" | "flat-annualized";
  consumptionKwh: number;
  compensableConsumptionKwh: number;
  creditedEnergyKwh: number;
  compensatedEnergyKwh: number;
  expiredCreditsKwh: number;
  endingCreditsKwh: number;
  avoidedTariffRskWh: number;
  fioBChargeR$: number;
  benefitR$: number;
  tariffPosts: BrazilianSceeMonthlyTariffPostResult[];
  groupADemandBilling?: BrazilianGroupAMonthlyDemandBilling;
};

export type BrazilianSceeMonthlyTariffPostResult = {
  tariffPost: BrazilianSceeTariffPost;
  /** ICMS por kWh que a compensação não evita, quando não há isenção. */
  nonAvoidableIcmsRskWh?: number;
  /** ICMS incidente sobre o Fio B cobrado da energia compensada. */
  fioBIcmsRskWh?: number;
  consumptionKwh: number;
  compensableConsumptionKwh: number;
  creditedEnergyKwh: number;
  compensatedEnergyKwh: number;
  endingCreditsKwh: number;
  avoidedTariffRskWh: number;
  fioBChargeR$: number;
  benefitR$: number;
};

export type BrazilianGroupADemandBillingItem = {
  tariffPost: "single" | "peak" | "off-peak";
  measuredDemandKw: number;
  contractedDemandKw: number;
  billedDemandKw: number;
  exceededTolerance: boolean;
  excessDemandKw: number;
  demandTariffRskW: number;
  regularChargeR$: number;
  overrunChargeR$: number;
};

export type BrazilianGroupAMonthlyDemandBilling = {
  modality: BrazilianGroupATariffModality;
  tolerancePercent: 5;
  items: BrazilianGroupADemandBillingItem[];
  regularChargeR$: number;
  overrunChargeR$: number;
  totalChargeR$: number;
};

export type BrazilianSceeMonthlyPeriodResult = {
  periodIndex: number;
  yearIndex: number;
  calendarYear: number;
  month: number;
  fioBChargeFraction: number;
  exportedEnergyKwh: number;
  creditedEnergyKwh: number;
  compensatedEnergyKwh: number;
  expiredCreditsKwh: number;
  endingCreditsKwh: number;
  fioBChargeR$: number;
  benefitR$: number;
  groupADemandChargeR$: number;
  groupADemandOverrunChargeR$: number;
  units: BrazilianSceeMonthlyUnitResult[];
};

export type BrazilianSceeMonthlyLedgerResult = {
  regulationVersion: typeof BRAZILIAN_DG_REGULATION_VERSION;
  methodology: "monthly-fifo-scee";
  creditValidityMonths: 60;
  periods: BrazilianSceeMonthlyPeriodResult[];
  closingCreditLots: BrazilianSceeCreditLot[];
  totalExportedEnergyKwh: number;
  totalCompensatedEnergyKwh: number;
  totalExpiredCreditsKwh: number;
  endingCreditsKwh: number;
  totalFioBChargeR$: number;
  totalBenefitR$: number;
  totalGroupADemandChargeR$: number;
  totalGroupADemandOverrunChargeR$: number;
  issues: BrazilianSceeValidationIssue[];
};

export const DEFAULT_BRAZILIAN_SCEE_CONFIGURATION: BrazilianSceeConfiguration = {
  schemaVersion: 1,
  regulationVersion: BRAZILIAN_DG_REGULATION_VERSION,
  modality: "local",
  allocationMode: "percentage",
  generatorUnitId: "uc-geradora",
  distributorId: "",
  creditValidityMonths: 60,
  consumerUnits: [
    {
      id: "uc-geradora",
      label: "UC geradora",
      distributorId: "",
      tariffGroup: "B",
      annualConsumptionKwh: 0,
      energyTariffRskWh: 0.9,
      minimumBillKwhPerMonth: 30,
      allocationPercent: 100,
      priority: 1,
      otherNonCompensableRskWh: 0,
    },
  ],
};

function finite(value: number | undefined, fallback = 0) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function bounded(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, finite(value)));
}

function validMonthlyValues(values: number[] | undefined) {
  return Boolean(
    values?.length === 12 &&
      values.every((value) => Number.isFinite(value) && value >= 0),
  );
}

function monthlyTotal(values: number[] | undefined) {
  return values?.reduce((sum, value) => sum + value, 0) ?? 0;
}

export function getFioBChargeRule(
  model: "gd-i" | "gd-ii" | "gd-iii" | undefined,
  simulationYear: number,
  commissioningYear: number,
  post2029Rule: "keep-90" | "full-100" | undefined,
): number {
  if (model === "gd-i" || !model) return 0;
  if (model === "gd-iii") return 1;

  const currentCalendarYear = commissioningYear + simulationYear - 1;
  if (currentCalendarYear <= 2022) return 0;
  if (currentCalendarYear === 2023) return 0.15;
  if (currentCalendarYear === 2024) return 0.3;
  if (currentCalendarYear === 2025) return 0.45;
  if (currentCalendarYear === 2026) return 0.6;
  if (currentCalendarYear === 2027) return 0.75;
  if (currentCalendarYear === 2028) return 0.9;

  // A Lei 14.300 remete a regra posterior a 2028 ao art. 17. O perfil
  // conservador cobra 100%; manter 90% exige uma premissa explícita do estudo.
  return post2029Rule === "keep-90" ? 0.9 : 1;
}

export function validateBrazilianSceeConfiguration(
  configuration: BrazilianSceeConfiguration,
): BrazilianSceeValidationIssue[] {
  const issues: BrazilianSceeValidationIssue[] = [];
  const units = configuration.consumerUnits;

  if (configuration.schemaVersion !== 1) {
    issues.push({
      id: "schema-version",
      severity: "error",
      message: "O perfil do SCEE usa uma versão de dados não suportada.",
    });
  }
  if (configuration.regulationVersion !== BRAZILIAN_DG_REGULATION_VERSION) {
    issues.push({
      id: "regulation-version",
      severity: "error",
      message: "O perfil regulatório usa uma versão diferente da suportada pelo motor.",
    });
  }
  if (!configuration.distributorId.trim()) {
    issues.push({
      id: "distributor-missing",
      severity: "error",
      message: "Informe a distribuidora responsável pelas unidades do SCEE.",
    });
  }
  if (configuration.creditValidityMonths !== 60) {
    issues.push({
      id: "credit-validity",
      severity: "error",
      message: "A validade dos créditos do SCEE deve permanecer em 60 meses.",
    });
  }
  if (!units.length) {
    issues.push({
      id: "consumer-units-empty",
      severity: "error",
      message: "Cadastre ao menos uma unidade consumidora beneficiária.",
    });
    return issues;
  }

  const ids = new Set<string>();
  for (const unit of units) {
    if (!unit.id.trim() || ids.has(unit.id)) {
      issues.push({
        id: `unit-id-${unit.id || "empty"}`,
        severity: "error",
        message: "Cada unidade consumidora deve possuir um identificador único.",
      });
    }
    ids.add(unit.id);
    if (unit.distributorId.trim() !== configuration.distributorId.trim()) {
      issues.push({
        id: `unit-distributor-${unit.id}`,
        severity: "error",
        message: `${unit.label || unit.id}: a distribuidora difere do perfil do SCEE.`,
      });
    }
    if (!unit.label.trim()) {
      issues.push({
        id: `unit-label-${unit.id}`,
        severity: "error",
        message: "Todas as unidades consumidoras precisam de um nome.",
      });
    }
    if (!Number.isFinite(unit.annualConsumptionKwh) || unit.annualConsumptionKwh < 0) {
      issues.push({
        id: `unit-consumption-${unit.id}`,
        severity: "error",
        message: `${unit.label || unit.id}: consumo anual inválido.`,
      });
    }
    if (unit.tariffGroup === "B" && unit.monthlyConsumptionKwh !== undefined) {
      if (
        unit.monthlyConsumptionKwh.length !== 12 ||
        unit.monthlyConsumptionKwh.some(
          (value) => !Number.isFinite(value) || value < 0,
        )
      ) {
        issues.push({
          id: `unit-monthly-consumption-${unit.id}`,
          severity: "error",
          message: `${unit.label || unit.id}: o perfil mensal deve conter 12 consumos não negativos.`,
        });
      } else {
        const monthlyTotal = unit.monthlyConsumptionKwh.reduce(
          (sum, value) => sum + value,
          0,
        );
        if (Math.abs(monthlyTotal - unit.annualConsumptionKwh) > 0.1) {
          issues.push({
            id: `unit-monthly-total-${unit.id}`,
            severity: "warning",
            message: `${unit.label || unit.id}: a soma mensal (${monthlyTotal.toFixed(1)} kWh) difere do consumo anual informado.`,
          });
        }
      }
    } else if (unit.tariffGroup === "B") {
      issues.push({
        id: `unit-monthly-flat-${unit.id}`,
        severity: "warning",
        message: `${unit.label || unit.id}: sem faturas mensais, o livro-razão distribui o consumo anual igualmente entre os 12 ciclos.`,
      });
    }
    if (!Number.isFinite(unit.energyTariffRskWh) || unit.energyTariffRskWh < 0) {
      issues.push({
        id: `unit-tariff-${unit.id}`,
        severity: "error",
        message: `${unit.label || unit.id}: tarifa de energia inválida.`,
      });
    }
    if (
      !Number.isFinite(unit.minimumBillKwhPerMonth) ||
      unit.minimumBillKwhPerMonth < 0
    ) {
      issues.push({
        id: `unit-minimum-bill-${unit.id}`,
        severity: "error",
        message: `${unit.label || unit.id}: custo de disponibilidade mínimo inválido.`,
      });
    }
    if (
      unit.otherNonCompensableRskWh !== undefined &&
      (!Number.isFinite(unit.otherNonCompensableRskWh) ||
        unit.otherNonCompensableRskWh < 0)
    ) {
      issues.push({
        id: `unit-non-compensable-${unit.id}`,
        severity: "error",
        message: `${unit.label || unit.id}: componente não compensável inválido.`,
      });
    }
    if (unit.tariffGroup === "A") {
      const profile = unit.groupATariff;
      if (!profile) {
        issues.push({
          id: `group-a-profile-${unit.id}`,
          severity: "error",
          message: `${unit.label || unit.id}: informe modalidade, postos tarifários e demanda do Grupo A.`,
        });
        continue;
      }
      const monthlyFields = [
        profile.monthlyConsumptionPeakKwh,
        profile.monthlyConsumptionOffPeakKwh,
        profile.monthlyMeasuredDemandPeakKw,
        profile.monthlyMeasuredDemandOffPeakKw,
      ];
      if (monthlyFields.some((values) => !validMonthlyValues(values))) {
        issues.push({
          id: `group-a-monthly-${unit.id}`,
          severity: "error",
          message: `${unit.label || unit.id}: consumo e demanda do Grupo A devem conter 12 valores não negativos por posto.`,
        });
      }
      const groupAAnnualConsumption =
        monthlyTotal(profile.monthlyConsumptionPeakKwh) +
        monthlyTotal(profile.monthlyConsumptionOffPeakKwh);
      if (Math.abs(groupAAnnualConsumption - unit.annualConsumptionKwh) > 0.1) {
        issues.push({
          id: `group-a-consumption-total-${unit.id}`,
          severity: "warning",
          message: `${unit.label || unit.id}: a soma ponta/fora de ponta (${groupAAnnualConsumption.toFixed(1)} kWh) difere do consumo anual informado.`,
        });
      }
      const nonNegativeTariffs = [
        profile.teEnergyPeakRskWh,
        profile.teEnergyOffPeakRskWh,
        profile.energyTariffPeakRskWh,
        profile.energyTariffOffPeakRskWh,
        profile.contractedDemandOffPeakKw,
        profile.demandTariffOffPeakRskW,
      ];
      if (
        nonNegativeTariffs.some((value) => !Number.isFinite(value) || value < 0) ||
        profile.teEnergyPeakRskWh <= 0 ||
        profile.teEnergyOffPeakRskWh <= 0 ||
        profile.energyTariffPeakRskWh <= 0 ||
        profile.energyTariffOffPeakRskWh <= 0 ||
        profile.contractedDemandOffPeakKw <= 0 ||
        profile.demandTariffOffPeakRskW <= 0
      ) {
        issues.push({
          id: `group-a-tariffs-${unit.id}`,
          severity: "error",
          message: `${unit.label || unit.id}: tarifas TE, tarifas evitáveis e demanda devem ser válidas; a TE de cada posto deve ser maior que zero.`,
        });
      }
      if (
        profile.modality === "blue" &&
        (
          !Number.isFinite(profile.contractedDemandPeakKw) ||
          (profile.contractedDemandPeakKw ?? 0) <= 0 ||
          !Number.isFinite(profile.demandTariffPeakRskW) ||
          (profile.demandTariffPeakRskW ?? 0) <= 0
        )
      ) {
        issues.push({
          id: `group-a-blue-demand-${unit.id}`,
          severity: "error",
          message: `${unit.label || unit.id}: a modalidade Azul exige demanda contratada e tarifa de demanda na ponta.`,
        });
      }
      if (unit.minimumBillKwhPerMonth > 0) {
        issues.push({
          id: `group-a-minimum-bill-${unit.id}`,
          severity: "warning",
          message: `${unit.label || unit.id}: o custo de disponibilidade em kWh não é aplicado ao Grupo A; a demanda é faturada separadamente.`,
        });
      }
    }
  }

  if (!ids.has(configuration.generatorUnitId)) {
    issues.push({
      id: "generator-unit-missing",
      severity: "error",
      message: "A unidade geradora deve existir entre as unidades cadastradas.",
    });
  }

  if (configuration.allocationMode === "percentage") {
    for (const unit of units) {
      if (
        !Number.isFinite(unit.allocationPercent) ||
        (unit.allocationPercent ?? 0) < 0 ||
        (unit.allocationPercent ?? 0) > 100
      ) {
        issues.push({
          id: `unit-allocation-${unit.id}`,
          severity: "error",
          message: `${unit.label || unit.id}: percentual de alocação deve ficar entre 0% e 100%.`,
        });
      }
    }
    const total = units.reduce(
      (sum, unit) => sum + bounded(unit.allocationPercent ?? 0, 0, 100),
      0,
    );
    if (Math.abs(total - 100) > 0.01) {
      issues.push({
        id: "allocation-percentage-total",
        severity: "error",
        message: `Os percentuais de alocação devem totalizar 100%; total atual ${total.toFixed(2)}%.`,
      });
    }
  } else {
    const priorities = units.map((unit) => unit.priority ?? 0);
    if (
      priorities.some(
        (priority) =>
          !Number.isFinite(priority) || priority <= 0 || !Number.isInteger(priority),
      ) ||
      new Set(priorities).size !== units.length
    ) {
      issues.push({
        id: "allocation-priority-invalid",
        severity: "error",
        message: "A alocação por prioridade exige uma ordem positiva e sem repetições.",
      });
    }
  }

  return issues;
}

function allocateByPercentage(
  exportedEnergyKwh: number,
  units: BrazilianSceeConsumerUnit[],
) {
  return units.map((unit) => ({
    unit,
    offeredEnergyKwh:
      exportedEnergyKwh * bounded(unit.allocationPercent ?? 0, 0, 100) / 100,
  }));
}

function allocateByPriority(
  exportedEnergyKwh: number,
  units: BrazilianSceeConsumerUnit[],
) {
  let remaining = exportedEnergyKwh;
  return [...units]
    .sort((left, right) => (left.priority ?? 0) - (right.priority ?? 0))
    .map((unit) => {
      const compensableConsumption = Math.max(
        0,
        finite(unit.annualConsumptionKwh) -
          12 * Math.max(0, finite(unit.minimumBillKwhPerMonth)),
      );
      const offeredEnergyKwh = Math.min(remaining, compensableConsumption);
      remaining -= offeredEnergyKwh;
      return { unit, offeredEnergyKwh };
    });
}

function emptyMonthlyLedger(
  configuration: BrazilianSceeConfiguration,
  periods: BrazilianSceeMonthlyPeriodInput[],
  issues: BrazilianSceeValidationIssue[],
): BrazilianSceeMonthlyLedgerResult {
  return {
    regulationVersion: BRAZILIAN_DG_REGULATION_VERSION,
    methodology: "monthly-fifo-scee",
    creditValidityMonths: configuration.creditValidityMonths,
    periods: [],
    closingCreditLots: [],
    totalExportedEnergyKwh: periods.reduce(
      (sum, period) => sum + Math.max(0, finite(period.exportedEnergyKwh)),
      0,
    ),
    totalCompensatedEnergyKwh: 0,
    totalExpiredCreditsKwh: 0,
    endingCreditsKwh: 0,
    totalFioBChargeR$: 0,
    totalBenefitR$: 0,
    totalGroupADemandChargeR$: 0,
    totalGroupADemandOverrunChargeR$: 0,
    issues,
  };
}

function monthlyConsumption(
  unit: BrazilianSceeConsumerUnit,
  month: number,
) {
  if (unit.tariffGroup === "A" && unit.groupATariff) {
    const peak = Math.max(
      0,
      finite(unit.groupATariff.monthlyConsumptionPeakKwh[month - 1]),
    );
    const offPeak = Math.max(
      0,
      finite(unit.groupATariff.monthlyConsumptionOffPeakKwh[month - 1]),
    );
    return {
      value: peak + offPeak,
      compensable: peak + offPeak,
      profile: "provided" as const,
      posts: [
        {
          tariffPost: "peak" as const,
          value: peak,
          compensable: peak,
        },
        {
          tariffPost: "off-peak" as const,
          value: offPeak,
          compensable: offPeak,
        },
      ],
    };
  }
  const profile = unit.monthlyConsumptionKwh;
  if (
    profile?.length === 12 &&
    profile.every((value) => Number.isFinite(value) && value >= 0)
  ) {
    return {
      value: profile[month - 1],
      compensable: Math.max(
        0,
        profile[month - 1] - Math.max(0, finite(unit.minimumBillKwhPerMonth)),
      ),
      profile: "provided" as const,
      posts: [
        {
          tariffPost: "conventional" as const,
          value: profile[month - 1],
          compensable: Math.max(
            0,
            profile[month - 1] - Math.max(0, finite(unit.minimumBillKwhPerMonth)),
          ),
        },
      ],
    };
  }
  const value = Math.max(0, finite(unit.annualConsumptionKwh)) / 12;
  const compensable = Math.max(
    0,
    value - Math.max(0, finite(unit.minimumBillKwhPerMonth)),
  );
  return {
    value,
    compensable,
    profile: "flat-annualized" as const,
    posts: [
      {
        tariffPost: "conventional" as const,
        value,
        compensable,
      },
    ],
  };
}

function groupADemandBillingItem(
  tariffPost: BrazilianGroupADemandBillingItem["tariffPost"],
  measuredDemandKw: number,
  contractedDemandKw: number,
  demandTariffRskW: number,
): BrazilianGroupADemandBillingItem {
  const measured = Math.max(0, finite(measuredDemandKw));
  const contracted = Math.max(0, finite(contractedDemandKw));
  const tariff = Math.max(0, finite(demandTariffRskW));
  const exceededTolerance = measured > contracted * 1.05 + 1e-9;
  const excessDemandKw = exceededTolerance
    ? Math.max(0, measured - contracted)
    : 0;
  const billedDemandKw = Math.max(measured, contracted);
  return {
    tariffPost,
    measuredDemandKw: measured,
    contractedDemandKw: contracted,
    billedDemandKw,
    exceededTolerance,
    excessDemandKw,
    demandTariffRskW: tariff,
    regularChargeR$: billedDemandKw * tariff,
    overrunChargeR$: excessDemandKw * 2 * tariff,
  };
}

export function calculateBrazilianGroupAMonthlyDemandBilling(
  profile: BrazilianGroupATariffProfile,
  month: number,
  tariffEscalationFactor = 1,
): BrazilianGroupAMonthlyDemandBilling {
  const monthIndex = bounded(Math.round(month), 1, 12) - 1;
  const escalation = Math.max(0, finite(tariffEscalationFactor, 1));
  const measuredPeak = Math.max(
    0,
    finite(profile.monthlyMeasuredDemandPeakKw[monthIndex]),
  );
  const measuredOffPeak = Math.max(
    0,
    finite(profile.monthlyMeasuredDemandOffPeakKw[monthIndex]),
  );
  const items = profile.modality === "blue"
    ? [
        groupADemandBillingItem(
          "peak",
          measuredPeak,
          profile.contractedDemandPeakKw ?? 0,
          (profile.demandTariffPeakRskW ?? 0) * escalation,
        ),
        groupADemandBillingItem(
          "off-peak",
          measuredOffPeak,
          profile.contractedDemandOffPeakKw,
          profile.demandTariffOffPeakRskW * escalation,
        ),
      ]
    : [
        groupADemandBillingItem(
          "single",
          Math.max(measuredPeak, measuredOffPeak),
          profile.contractedDemandOffPeakKw,
          profile.demandTariffOffPeakRskW * escalation,
        ),
      ];
  const regularChargeR$ = items.reduce(
    (sum, item) => sum + item.regularChargeR$,
    0,
  );
  const overrunChargeR$ = items.reduce(
    (sum, item) => sum + item.overrunChargeR$,
    0,
  );
  return {
    modality: profile.modality,
    tolerancePercent: 5,
    items,
    regularChargeR$,
    overrunChargeR$,
    totalChargeR$: regularChargeR$ + overrunChargeR$,
  };
}

function creditPostForUnit(
  unit: BrazilianSceeConsumerUnit,
  sourcePost: BrazilianSceeTariffPost,
): BrazilianSceeTariffPost {
  if (unit.tariffGroup === "B") return "conventional";
  return sourcePost === "conventional" ? "off-peak" : sourcePost;
}

function tariffForPost(
  unit: BrazilianSceeConsumerUnit,
  tariffPost: BrazilianSceeTariffPost,
  component: "te" | "avoided",
) {
  if (unit.tariffGroup === "A" && unit.groupATariff) {
    const peak = tariffPost === "peak";
    if (component === "te") {
      return peak
        ? unit.groupATariff.teEnergyPeakRskWh
        : unit.groupATariff.teEnergyOffPeakRskWh;
    }
    return peak
      ? unit.groupATariff.energyTariffPeakRskWh
      : unit.groupATariff.energyTariffOffPeakRskWh;
  }
  return Math.max(0, finite(unit.energyTariffRskWh));
}

function exportedEnergyByPost(
  generatorUnit: BrazilianSceeConsumerUnit,
  period: BrazilianSceeMonthlyPeriodInput,
) {
  if (generatorUnit.tariffGroup === "A") {
    return [
      {
        tariffPost: "peak" as const,
        energyKwh: Math.max(0, finite(period.exportedEnergyPeakKwh)),
      },
      {
        tariffPost: "off-peak" as const,
        energyKwh: Math.max(0, finite(period.exportedEnergyOffPeakKwh)),
      },
    ];
  }
  return [
    {
      tariffPost: "conventional" as const,
      energyKwh: Math.max(0, finite(period.exportedEnergyKwh)),
    },
  ];
}

export function calculateBrazilianSceeMonthlyLedger(
  configuration: BrazilianSceeConfiguration,
  periodInputs: BrazilianSceeMonthlyPeriodInput[],
  fioBShareOfTariff: number,
  openingCreditLots: BrazilianSceeCreditLot[] = [],
): BrazilianSceeMonthlyLedgerResult {
  const issues = validateBrazilianSceeConfiguration(configuration);
  const periods = [...periodInputs].sort(
    (left, right) => left.periodIndex - right.periodIndex,
  );
  const generatorUnit = configuration.consumerUnits.find(
    (unit) => unit.id === configuration.generatorUnitId,
  );
  for (let index = 0; index < periods.length; index += 1) {
    const period = periods[index];
    const previous = periods[index - 1];
    const expectedMonth = previous ? (previous.month === 12 ? 1 : previous.month + 1) : period.month;
    const expectedYear = previous
      ? previous.calendarYear + (previous.month === 12 ? 1 : 0)
      : period.calendarYear;
    if (
      !Number.isInteger(period.periodIndex) ||
      !Number.isInteger(period.yearIndex) ||
      period.yearIndex <= 0 ||
      !Number.isInteger(period.month) ||
      period.month < 1 ||
      period.month > 12 ||
      !Number.isFinite(period.exportedEnergyKwh) ||
      period.exportedEnergyKwh < 0 ||
      (previous && period.periodIndex !== previous.periodIndex + 1) ||
      (previous && (period.month !== expectedMonth || period.calendarYear !== expectedYear))
    ) {
      issues.push({
        id: `monthly-period-${period.periodIndex}`,
        severity: "error",
        message: "Os ciclos mensais do SCEE devem ser consecutivos, cronológicos e não negativos.",
      });
    }
    if (generatorUnit?.tariffGroup === "A") {
      const peak = period.exportedEnergyPeakKwh;
      const offPeak = period.exportedEnergyOffPeakKwh;
      if (
        !Number.isFinite(peak) ||
        (peak ?? -1) < 0 ||
        !Number.isFinite(offPeak) ||
        (offPeak ?? -1) < 0 ||
        Math.abs((peak ?? 0) + (offPeak ?? 0) - period.exportedEnergyKwh) > 0.1
      ) {
        issues.push({
          id: `group-a-export-posts-${period.periodIndex}`,
          severity: "error",
          message: "A unidade geradora do Grupo A exige excedentes mensais de ponta e fora de ponta que reconciliem com o total.",
        });
      }
    }
  }
  if (issues.some((issue) => issue.severity === "error")) {
    return emptyMonthlyLedger(configuration, periods, issues);
  }

  const fioBShare = bounded(fioBShareOfTariff, 0, 1);
  const lotsByUnit = new Map<string, BrazilianSceeCreditLot[]>();
  for (const unit of configuration.consumerUnits) lotsByUnit.set(unit.id, []);
  for (const lot of openingCreditLots) {
    if (
      !lotsByUnit.has(lot.unitId) ||
      !Number.isFinite(lot.remainingEnergyKwh) ||
      lot.remainingEnergyKwh <= 0
    ) continue;
    const unit = configuration.consumerUnits.find((item) => item.id === lot.unitId);
    lotsByUnit.get(lot.unitId)?.push({
      ...lot,
      tariffPost:
        lot.tariffPost ??
        (unit?.tariffGroup === "A" ? "off-peak" : "conventional"),
    });
  }
  const results: BrazilianSceeMonthlyPeriodResult[] = [];

  for (const period of periods) {
    const consumptionByUnit = new Map(
      configuration.consumerUnits.map((unit) => [
        unit.id,
        monthlyConsumption(unit, period.month),
      ] as const),
    );
    const expiredByUnit = new Map<string, number>();
    for (const unit of configuration.consumerUnits) {
      const queue = lotsByUnit.get(unit.id) ?? [];
      let expired = 0;
      const active = queue.filter((lot) => {
        if (lot.expiresAtPeriodIndex > period.periodIndex) return true;
        expired += lot.remainingEnergyKwh;
        return false;
      });
      active.sort((left, right) => left.originPeriodIndex - right.originPeriodIndex);
      lotsByUnit.set(unit.id, active);
      expiredByUnit.set(unit.id, expired);
    }

    const exported = Math.max(0, finite(period.exportedEnergyKwh));
    const exportsByPost = generatorUnit
      ? exportedEnergyByPost(generatorUnit, period)
      : [];
    const allocationByUnit = new Map<
      string,
      Map<BrazilianSceeTariffPost, number>
    >();
    const addAllocation = (
      unitId: string,
      tariffPost: BrazilianSceeTariffPost,
      energyKwh: number,
    ) => {
      const byPost = allocationByUnit.get(unitId) ?? new Map();
      byPost.set(tariffPost, (byPost.get(tariffPost) ?? 0) + energyKwh);
      allocationByUnit.set(unitId, byPost);
    };
    if (configuration.allocationMode === "percentage") {
      for (const source of exportsByPost) {
        for (const unit of configuration.consumerUnits) {
          addAllocation(
            unit.id,
            source.tariffPost,
            source.energyKwh * bounded(unit.allocationPercent ?? 0, 0, 100) / 100,
          );
        }
      }
    } else {
      for (const source of exportsByPost) {
        let remaining = source.energyKwh;
        for (const unit of [...configuration.consumerUnits].sort(
          (left, right) => (left.priority ?? 0) - (right.priority ?? 0),
        )) {
          const openingCredits = (lotsByUnit.get(unit.id) ?? []).reduce(
            (sum, lot) => sum + lot.remainingEnergyKwh,
            0,
          );
          const alreadyAllocated = [...(allocationByUnit.get(unit.id)?.values() ?? [])]
            .reduce((sum, value) => sum + value, 0);
          const demand = consumptionByUnit.get(unit.id)?.compensable ?? 0;
          const allocated = Math.min(
            remaining,
            Math.max(0, demand - openingCredits - alreadyAllocated),
          );
          addAllocation(unit.id, source.tariffPost, allocated);
          remaining -= allocated;
        }
        if (remaining > 0) {
          addAllocation(
            configuration.generatorUnitId,
            source.tariffPost,
            remaining,
          );
        }
      }
    }

    const unitResults: BrazilianSceeMonthlyUnitResult[] = [];
    for (const unit of configuration.consumerUnits) {
      const currentAllocations = allocationByUnit.get(unit.id) ?? new Map();
      const creditedEnergyKwh = [...currentAllocations.values()].reduce(
        (sum, value) => sum + Math.max(0, value),
        0,
      );
      const queue = lotsByUnit.get(unit.id) ?? [];
      for (const [sourcePost, energyKwh] of currentAllocations) {
        if (energyKwh <= 0) continue;
        queue.push({
          unitId: unit.id,
          tariffPost: creditPostForUnit(unit, sourcePost),
          originPeriodIndex: period.periodIndex,
          expiresAtPeriodIndex:
            period.periodIndex + configuration.creditValidityMonths,
          remainingEnergyKwh: energyKwh,
        });
      }
      queue.sort((left, right) => left.originPeriodIndex - right.originPeriodIndex);
      const consumption = consumptionByUnit.get(unit.id) ?? monthlyConsumption(unit, period.month);
      const remainingDemandByPost = new Map(
        consumption.posts.map((item) => [
          item.tariffPost,
          item.compensable,
        ] as const),
      );
      const compensatedByPost = new Map<BrazilianSceeTariffPost, number>();
      for (const lot of queue) {
        const lotPost = lot.tariffPost ?? creditPostForUnit(unit, "conventional");
        const destinationPosts = [...remainingDemandByPost.keys()].sort(
          (left, right) => Number(right === lotPost) - Number(left === lotPost),
        );
        for (const destinationPost of destinationPosts) {
          const remainingDemand = remainingDemandByPost.get(destinationPost) ?? 0;
          if (remainingDemand <= 1e-9 || lot.remainingEnergyKwh <= 1e-9) continue;
          const sourceTe = Math.max(1e-9, tariffForPost(unit, lotPost, "te"));
          const destinationTe = Math.max(
            1e-9,
            tariffForPost(unit, destinationPost, "te"),
          );
          const maximumCompensable =
            lot.remainingEnergyKwh * sourceTe / destinationTe;
          const compensated = Math.min(remainingDemand, maximumCompensable);
          const consumedFromLot = compensated * destinationTe / sourceTe;
          lot.remainingEnergyKwh -= consumedFromLot;
          remainingDemandByPost.set(destinationPost, remainingDemand - compensated);
          compensatedByPost.set(
            destinationPost,
            (compensatedByPost.get(destinationPost) ?? 0) + compensated,
          );
        }
      }
      const active = queue.filter((lot) => lot.remainingEnergyKwh > 1e-9);
      lotsByUnit.set(unit.id, active);
      const escalation = Math.max(0, finite(period.tariffEscalationFactor, 1));
      const tariffPosts: BrazilianSceeMonthlyTariffPostResult[] = consumption.posts.map(
        (consumptionPost) => {
          const tariff = Math.max(
            0,
            tariffForPost(unit, consumptionPost.tariffPost, "avoided"),
          ) * escalation;
          const fioBRate =
            tariff * fioBShare * bounded(period.fioBChargeFraction, 0, 1);
          const otherNonCompensable =
            Math.max(0, finite(unit.otherNonCompensableRskWh)) * escalation;
          // O ICMS entra AQUI, e não no imposto de renda: numa usina de
          // autoconsumo o benefício é a tarifa evitada, e a parcela de ICMS
          // dessa tarifa só é evitada se o estado isentar a energia
          // compensada. Onde não isenta, o imposto segue incidindo sobre o
          // consumo bruto — a compensação abate energia, não imposto.
          const icmsAssessment = configuration.icms
            ? assessBrazilianIcms(tariff, fioBRate, configuration.icms)
            : null;
          const icmsNonAvoidable = icmsAssessment?.totalNonAvoidableRskWh ?? 0;
          const avoidedTariffRskWh = Math.max(
            0,
            tariff - fioBRate - otherNonCompensable - icmsNonAvoidable,
          );
          const compensatedEnergyKwh =
            compensatedByPost.get(consumptionPost.tariffPost) ?? 0;
          const creditedForPost = [...currentAllocations.entries()]
            .filter(
              ([sourcePost]) =>
                creditPostForUnit(unit, sourcePost) === consumptionPost.tariffPost,
            )
            .reduce((sum, [, value]) => sum + value, 0);
          const endingCreditsKwh = active
            .filter(
              (lot) =>
                (lot.tariffPost ?? creditPostForUnit(unit, "conventional")) ===
                consumptionPost.tariffPost,
            )
            .reduce((sum, lot) => sum + lot.remainingEnergyKwh, 0);
          return {
            tariffPost: consumptionPost.tariffPost,
            nonAvoidableIcmsRskWh: icmsAssessment?.breakdown.nonAvoidableIcmsRskWh,
            fioBIcmsRskWh: icmsAssessment?.fioBIcmsRskWh,
            consumptionKwh: consumptionPost.value,
            compensableConsumptionKwh: consumptionPost.compensable,
            creditedEnergyKwh: creditedForPost,
            compensatedEnergyKwh,
            endingCreditsKwh,
            avoidedTariffRskWh,
            fioBChargeR$: compensatedEnergyKwh * fioBRate,
            benefitR$: compensatedEnergyKwh * avoidedTariffRskWh,
          };
        },
      );
      const compensatedEnergyKwh = tariffPosts.reduce(
        (sum, item) => sum + item.compensatedEnergyKwh,
        0,
      );
      const fioBChargeR$ = tariffPosts.reduce(
        (sum, item) => sum + item.fioBChargeR$,
        0,
      );
      const benefitR$ = tariffPosts.reduce((sum, item) => sum + item.benefitR$, 0);
      const groupADemandBilling = unit.tariffGroup === "A" && unit.groupATariff
        ? calculateBrazilianGroupAMonthlyDemandBilling(
            unit.groupATariff,
            period.month,
            escalation,
          )
        : undefined;
      unitResults.push({
        unitId: unit.id,
        label: unit.label,
        consumptionProfile: consumption.profile,
        consumptionKwh: consumption.value,
        compensableConsumptionKwh: consumption.compensable,
        creditedEnergyKwh,
        compensatedEnergyKwh,
        expiredCreditsKwh: expiredByUnit.get(unit.id) ?? 0,
        endingCreditsKwh: active.reduce((sum, lot) => sum + lot.remainingEnergyKwh, 0),
        avoidedTariffRskWh:
          compensatedEnergyKwh > 0 ? benefitR$ / compensatedEnergyKwh : 0,
        fioBChargeR$,
        benefitR$,
        tariffPosts,
        ...(groupADemandBilling ? { groupADemandBilling } : {}),
      });
    }
    results.push({
      periodIndex: period.periodIndex,
      yearIndex: period.yearIndex,
      calendarYear: period.calendarYear,
      month: period.month,
      fioBChargeFraction: bounded(period.fioBChargeFraction, 0, 1),
      exportedEnergyKwh: exported,
      creditedEnergyKwh: unitResults.reduce((sum, unit) => sum + unit.creditedEnergyKwh, 0),
      compensatedEnergyKwh: unitResults.reduce((sum, unit) => sum + unit.compensatedEnergyKwh, 0),
      expiredCreditsKwh: unitResults.reduce((sum, unit) => sum + unit.expiredCreditsKwh, 0),
      endingCreditsKwh: unitResults.reduce((sum, unit) => sum + unit.endingCreditsKwh, 0),
      fioBChargeR$: unitResults.reduce((sum, unit) => sum + unit.fioBChargeR$, 0),
      benefitR$: unitResults.reduce((sum, unit) => sum + unit.benefitR$, 0),
      groupADemandChargeR$: unitResults.reduce(
        (sum, unit) => sum + (unit.groupADemandBilling?.regularChargeR$ ?? 0),
        0,
      ),
      groupADemandOverrunChargeR$: unitResults.reduce(
        (sum, unit) => sum + (unit.groupADemandBilling?.overrunChargeR$ ?? 0),
        0,
      ),
      units: unitResults,
    });
  }

  const closingCreditLots = [...lotsByUnit.values()].flat().map((lot) => ({ ...lot }));
  return {
    regulationVersion: BRAZILIAN_DG_REGULATION_VERSION,
    methodology: "monthly-fifo-scee",
    creditValidityMonths: configuration.creditValidityMonths,
    periods: results,
    closingCreditLots,
    totalExportedEnergyKwh: results.reduce((sum, period) => sum + period.exportedEnergyKwh, 0),
    totalCompensatedEnergyKwh: results.reduce((sum, period) => sum + period.compensatedEnergyKwh, 0),
    totalExpiredCreditsKwh: results.reduce((sum, period) => sum + period.expiredCreditsKwh, 0),
    endingCreditsKwh: closingCreditLots.reduce((sum, lot) => sum + lot.remainingEnergyKwh, 0),
    totalFioBChargeR$: results.reduce((sum, period) => sum + period.fioBChargeR$, 0),
    totalBenefitR$: results.reduce((sum, period) => sum + period.benefitR$, 0),
    totalGroupADemandChargeR$: results.reduce(
      (sum, period) => sum + period.groupADemandChargeR$,
      0,
    ),
    totalGroupADemandOverrunChargeR$: results.reduce(
      (sum, period) => sum + period.groupADemandOverrunChargeR$,
      0,
    ),
    issues,
  };
}

export function summarizeBrazilianSceeMonthlyYear(
  ledger: BrazilianSceeMonthlyLedgerResult,
  yearIndex: number,
): BrazilianSceeAnnualResult {
  const periods = ledger.periods.filter((period) => period.yearIndex === yearIndex);
  const finalPeriod = periods.at(-1);
  const unitIds = new Set(periods.flatMap((period) => period.units.map((unit) => unit.unitId)));
  const units = [...unitIds].map((unitId) => {
    const rows = periods.flatMap((period) =>
      period.units.filter((unit) => unit.unitId === unitId),
    );
    const compensatedEnergyKwh = rows.reduce((sum, unit) => sum + unit.compensatedEnergyKwh, 0);
    const benefitR$ = rows.reduce((sum, unit) => sum + unit.benefitR$, 0);
    return {
      unitId,
      label: rows[0]?.label ?? unitId,
      offeredEnergyKwh: rows.reduce((sum, unit) => sum + unit.creditedEnergyKwh, 0),
      compensatedEnergyKwh,
      unusedAllocationKwh: rows.at(-1)?.endingCreditsKwh ?? 0,
      avoidedTariffRskWh: compensatedEnergyKwh > 0 ? benefitR$ / compensatedEnergyKwh : 0,
      benefitR$,
    };
  });
  const exportedEnergyKwh = periods.reduce((sum, period) => sum + period.exportedEnergyKwh, 0);
  const compensatedEnergyKwh = periods.reduce((sum, period) => sum + period.compensatedEnergyKwh, 0);
  return {
    regulationVersion: BRAZILIAN_DG_REGULATION_VERSION,
    methodology: "monthly-fifo-scee",
    fioBChargeFraction: periods.length
      ? periods.reduce((sum, period) => sum + period.fioBChargeFraction, 0) / periods.length
      : 0,
    exportedEnergyKwh,
    allocatedEnergyKwh: compensatedEnergyKwh,
    endingCreditsKwh: finalPeriod?.endingCreditsKwh ?? 0,
    fioBChargeR$: periods.reduce((sum, period) => sum + period.fioBChargeR$, 0),
    annualBenefitR$: periods.reduce((sum, period) => sum + period.benefitR$, 0),
    expiredCreditsKwh: periods.reduce((sum, period) => sum + period.expiredCreditsKwh, 0),
    groupADemandChargeR$: periods.reduce(
      (sum, period) => sum + period.groupADemandChargeR$,
      0,
    ),
    groupADemandOverrunChargeR$: periods.reduce(
      (sum, period) => sum + period.groupADemandOverrunChargeR$,
      0,
    ),
    units,
    issues: ledger.issues,
  };
}

export function calculateBrazilianSceeAnnualBenefit(
  configuration: BrazilianSceeConfiguration,
  exportedEnergyKwh: number,
  fioBChargeFraction: number,
  fioBShareOfTariff: number,
  tariffEscalationFactor = 1,
): BrazilianSceeAnnualResult {
  const issues = validateBrazilianSceeConfiguration(configuration);
  const exported = Math.max(0, finite(exportedEnergyKwh));
  const chargeFraction = bounded(fioBChargeFraction, 0, 1);
  const fioBShare = bounded(fioBShareOfTariff, 0, 1);
  const escalation = Math.max(0, finite(tariffEscalationFactor, 1));

  if (configuration.consumerUnits.some((unit) => unit.tariffGroup === "A")) {
    issues.push({
      id: "group-a-monthly-required",
      severity: "error",
      message: "O Grupo A exige cálculo mensal por posto tarifário; o modo anualizado foi bloqueado.",
    });
  }

  if (issues.some((issue) => issue.severity === "error")) {
    return {
      regulationVersion: BRAZILIAN_DG_REGULATION_VERSION,
      methodology: "annualized-scee",
      fioBChargeFraction: chargeFraction,
      exportedEnergyKwh: exported,
      allocatedEnergyKwh: 0,
      endingCreditsKwh: exported,
      fioBChargeR$: 0,
      annualBenefitR$: 0,
      units: [],
      issues,
    };
  }

  const allocations = configuration.allocationMode === "percentage"
    ? allocateByPercentage(exported, configuration.consumerUnits)
    : allocateByPriority(exported, configuration.consumerUnits);
  let allocatedEnergyKwh = 0;
  let fioBChargeR$ = 0;
  let annualBenefitR$ = 0;

  const units = allocations.map(({ unit, offeredEnergyKwh }) => {
    const compensableConsumption = Math.max(
      0,
      finite(unit.annualConsumptionKwh) -
        12 * Math.max(0, finite(unit.minimumBillKwhPerMonth)),
    );
    const compensatedEnergyKwh = Math.min(
      Math.max(0, offeredEnergyKwh),
      compensableConsumption,
    );
    const tariff = Math.max(0, finite(unit.energyTariffRskWh)) * escalation;
    const fioBRate = tariff * fioBShare * chargeFraction;
    const otherNonCompensable = Math.max(
      0,
      finite(unit.otherNonCompensableRskWh),
    ) * escalation;
    // Mesmo ICMS do razão mensal, pela mesma função. Repetir a regra aqui
    // criaria dois critérios sobre o mesmo fato, e eles divergiriam na
    // primeira correção — com o fluxo de caixa contradizendo o razão.
    const icmsAssessment = configuration.icms
      ? assessBrazilianIcms(tariff, fioBRate, configuration.icms)
      : null;
    const avoidedTariffRskWh = Math.max(
      0,
      tariff - fioBRate - otherNonCompensable -
        (icmsAssessment?.totalNonAvoidableRskWh ?? 0),
    );
    const benefitR$ = compensatedEnergyKwh * avoidedTariffRskWh;
    allocatedEnergyKwh += compensatedEnergyKwh;
    fioBChargeR$ += compensatedEnergyKwh * fioBRate;
    annualBenefitR$ += benefitR$;
    return {
      unitId: unit.id,
      label: unit.label,
      nonAvoidableIcmsRskWh: icmsAssessment?.totalNonAvoidableRskWh,
      offeredEnergyKwh,
      compensatedEnergyKwh,
      unusedAllocationKwh: Math.max(0, offeredEnergyKwh - compensatedEnergyKwh),
      avoidedTariffRskWh,
      benefitR$,
    };
  });

  if (configuration.allocationMode === "percentage" && units.some((unit) => unit.unusedAllocationKwh > 0)) {
    issues.push({
      id: "unused-percentage-allocation",
      severity: "warning",
      message: "Parte da alocação percentual excede o consumo compensável e permanece como crédito.",
    });
  }
  issues.push({
    id: "annualized-credit-ledger",
    severity: "warning",
    message: "O fluxo anual registra créditos remanescentes; expiração FIFO em 60 meses exige os ciclos mensais do faturamento.",
  });

  return {
    regulationVersion: BRAZILIAN_DG_REGULATION_VERSION,
    methodology: "annualized-scee",
    fioBChargeFraction: chargeFraction,
    exportedEnergyKwh: exported,
    allocatedEnergyKwh,
    endingCreditsKwh: Math.max(0, exported - allocatedEnergyKwh),
    fioBChargeR$,
    annualBenefitR$,
    units,
    issues,
  };
}
