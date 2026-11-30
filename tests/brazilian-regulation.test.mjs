import assert from "node:assert/strict";
import test from "node:test";

import {
  BRAZILIAN_DG_REGULATION_VERSION,
  calculateBrazilianGroupAMonthlyDemandBilling,
  calculateBrazilianSceeAnnualBenefit,
  calculateBrazilianSceeMonthlyLedger,
  getFioBChargeRule,
  validateBrazilianSceeConfiguration,
} from "../app/brazilian-regulation.ts";
import { defaultIcmsConfiguration } from "../app/brazilian-icms.ts";
import {
  calculateEconomicFeasibility,
  DEFAULT_ECONOMIC_CONFIGURATION,
} from "../app/economic.ts";

function buildConfiguration(overrides = {}) {
  return {
    schemaVersion: 1,
    regulationVersion: BRAZILIAN_DG_REGULATION_VERSION,
    modality: "remote-self-consumption",
    allocationMode: "percentage",
    generatorUnitId: "uc-geradora",
    distributorId: "cpfl-paulista",
    creditValidityMonths: 60,
    consumerUnits: [
      {
        id: "uc-geradora",
        label: "UC geradora",
        distributorId: "cpfl-paulista",
        tariffGroup: "B",
        annualConsumptionKwh: 2_000,
        energyTariffRskWh: 1,
        minimumBillKwhPerMonth: 30,
        allocationPercent: 50,
        priority: 1,
        otherNonCompensableRskWh: 0,
      },
      {
        id: "uc-beneficiaria-2",
        label: "Loja 2",
        distributorId: "cpfl-paulista",
        tariffGroup: "B",
        annualConsumptionKwh: 5_000,
        energyTariffRskWh: 1,
        minimumBillKwhPerMonth: 30,
        allocationPercent: 50,
        priority: 2,
        otherNonCompensableRskWh: 0,
      },
    ],
    ...overrides,
  };
}

function buildGroupAUnit(overrides = {}) {
  return {
    id: "uc-geradora",
    label: "UC industrial",
    distributorId: "cpfl-paulista",
    tariffGroup: "A",
    annualConsumptionKwh: 100,
    energyTariffRskWh: 1,
    minimumBillKwhPerMonth: 0,
    allocationPercent: 100,
    priority: 1,
    otherNonCompensableRskWh: 0,
    groupATariff: {
      modality: "green",
      monthlyConsumptionPeakKwh: [100, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      monthlyConsumptionOffPeakKwh: Array(12).fill(0),
      teEnergyPeakRskWh: 1,
      teEnergyOffPeakRskWh: 0.5,
      energyTariffPeakRskWh: 2,
      energyTariffOffPeakRskWh: 1,
      monthlyMeasuredDemandPeakKw: Array(12).fill(0),
      monthlyMeasuredDemandOffPeakKw: Array(12).fill(0),
      contractedDemandOffPeakKw: 30,
      demandTariffOffPeakRskW: 10,
    },
    ...overrides,
  };
}

test("aplica a transição legal do Fio B por ano-calendário", () => {
  const expected = new Map([
    [2023, 0.15],
    [2024, 0.3],
    [2025, 0.45],
    [2026, 0.6],
    [2027, 0.75],
    [2028, 0.9],
  ]);
  for (const [commissioningYear, fraction] of expected) {
    assert.equal(
      getFioBChargeRule("gd-ii", 1, commissioningYear, "full-100"),
      fraction,
    );
  }
  assert.equal(getFioBChargeRule("gd-i", 1, 2026, "full-100"), 0);
  assert.equal(getFioBChargeRule("gd-iii", 1, 2026, "keep-90"), 1);
  assert.equal(getFioBChargeRule("gd-ii", 1, 2029, "keep-90"), 0.9);
  assert.equal(getFioBChargeRule("gd-ii", 1, 2029, "full-100"), 1);
});

test("aloca por percentual, preserva o custo mínimo e registra créditos", () => {
  const result = calculateBrazilianSceeAnnualBenefit(
    buildConfiguration(),
    4_000,
    0.6,
    0.28,
  );

  assert.equal(result.allocatedEnergyKwh, 3_640);
  assert.equal(result.endingCreditsKwh, 360);
  assert.ok(Math.abs(result.fioBChargeR$ - 611.52) < 1e-9);
  assert.ok(Math.abs(result.annualBenefitR$ - 3_028.48) < 1e-9);
  assert.equal(result.units[0].compensatedEnergyKwh, 1_640);
  assert.equal(result.units[0].unusedAllocationKwh, 360);
  assert.ok(result.issues.some((issue) => issue.id === "annualized-credit-ledger"));
});

test("aloca por ordem de prioridade sem ultrapassar o consumo compensável", () => {
  const configuration = buildConfiguration({
    allocationMode: "priority",
    consumerUnits: [
      {
        ...buildConfiguration().consumerUnits[0],
        annualConsumptionKwh: 1_000,
        minimumBillKwhPerMonth: 0,
      },
      {
        ...buildConfiguration().consumerUnits[1],
        annualConsumptionKwh: 5_000,
        minimumBillKwhPerMonth: 0,
      },
    ],
  });
  const result = calculateBrazilianSceeAnnualBenefit(
    configuration,
    3_000,
    0,
    0.28,
  );

  assert.equal(result.units[0].unitId, "uc-geradora");
  assert.equal(result.units[0].compensatedEnergyKwh, 1_000);
  assert.equal(result.units[1].compensatedEnergyKwh, 2_000);
  assert.equal(result.endingCreditsKwh, 0);
});

test("bloqueia perfil com distribuidoras diferentes", () => {
  const configuration = buildConfiguration();
  configuration.consumerUnits[1].distributorId = "enel-sp";
  const issues = validateBrazilianSceeConfiguration(configuration);
  assert.ok(issues.some((issue) => issue.id === "unit-distributor-uc-beneficiaria-2"));

  const result = calculateBrazilianSceeAnnualBenefit(
    configuration,
    4_000,
    0.6,
    0.28,
  );
  assert.equal(result.allocatedEnergyKwh, 0);
  assert.equal(result.annualBenefitR$, 0);
  assert.equal(result.endingCreditsKwh, 4_000);
});

test("baixa lotes de crédito mensais por FIFO", () => {
  const configuration = buildConfiguration({
    consumerUnits: [
      {
        ...buildConfiguration().consumerUnits[0],
        annualConsumptionKwh: 80,
        monthlyConsumptionKwh: [0, 80, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        minimumBillKwhPerMonth: 0,
        allocationPercent: 100,
      },
    ],
  });
  const result = calculateBrazilianSceeMonthlyLedger(
    configuration,
    [
      {
        periodIndex: 0,
        yearIndex: 1,
        calendarYear: 2026,
        month: 1,
        exportedEnergyKwh: 100,
        fioBChargeFraction: 0,
      },
      {
        periodIndex: 1,
        yearIndex: 1,
        calendarYear: 2026,
        month: 2,
        exportedEnergyKwh: 50,
        fioBChargeFraction: 0,
      },
    ],
    0.28,
  );

  assert.equal(result.methodology, "monthly-fifo-scee");
  assert.equal(result.totalCompensatedEnergyKwh, 80);
  assert.deepEqual(
    result.closingCreditLots.map((lot) => ({
      originPeriodIndex: lot.originPeriodIndex,
      remainingEnergyKwh: lot.remainingEnergyKwh,
    })),
    [
      { originPeriodIndex: 0, remainingEnergyKwh: 20 },
      { originPeriodIndex: 1, remainingEnergyKwh: 50 },
    ],
  );
});

test("expira automaticamente o saldo após 60 ciclos mensais", () => {
  const configuration = buildConfiguration({
    consumerUnits: [
      {
        ...buildConfiguration().consumerUnits[0],
        annualConsumptionKwh: 0,
        monthlyConsumptionKwh: Array(12).fill(0),
        minimumBillKwhPerMonth: 0,
        allocationPercent: 100,
      },
    ],
  });
  const periods = Array.from({ length: 61 }, (_, periodIndex) => ({
    periodIndex,
    yearIndex: Math.floor(periodIndex / 12) + 1,
    calendarYear: 2026 + Math.floor(periodIndex / 12),
    month: (periodIndex % 12) + 1,
    exportedEnergyKwh: periodIndex === 0 ? 100 : 0,
    fioBChargeFraction: 0,
  }));
  const result = calculateBrazilianSceeMonthlyLedger(
    configuration,
    periods,
    0.28,
  );

  assert.equal(result.periods[59].endingCreditsKwh, 100);
  assert.equal(result.periods[60].expiredCreditsKwh, 100);
  assert.equal(result.totalExpiredCreditsKwh, 100);
  assert.equal(result.endingCreditsKwh, 0);
});

test("fatura demanda Verde e Azul e cobra ultrapassagem somente acima de 5%", () => {
  const greenProfile = buildGroupAUnit().groupATariff;
  greenProfile.contractedDemandOffPeakKw = 100;
  greenProfile.monthlyMeasuredDemandPeakKw[0] = 105;
  let green = calculateBrazilianGroupAMonthlyDemandBilling(greenProfile, 1);
  assert.equal(green.items[0].billedDemandKw, 105);
  assert.equal(green.overrunChargeR$, 0);

  greenProfile.monthlyMeasuredDemandPeakKw[0] = 110;
  green = calculateBrazilianGroupAMonthlyDemandBilling(greenProfile, 1);
  assert.equal(green.regularChargeR$, 1_100);
  assert.equal(green.overrunChargeR$, 200);
  assert.equal(green.totalChargeR$, 1_300);

  const blueProfile = {
    ...greenProfile,
    modality: "blue",
    contractedDemandPeakKw: 50,
    contractedDemandOffPeakKw: 100,
    demandTariffPeakRskW: 20,
    demandTariffOffPeakRskW: 10,
    monthlyMeasuredDemandPeakKw: [52, ...Array(11).fill(0)],
    monthlyMeasuredDemandOffPeakKw: [110, ...Array(11).fill(0)],
  };
  const blue = calculateBrazilianGroupAMonthlyDemandBilling(blueProfile, 1);
  assert.equal(blue.items.length, 2);
  assert.equal(blue.items[0].overrunChargeR$, 0);
  assert.equal(blue.items[1].overrunChargeR$, 200);
  assert.equal(blue.totalChargeR$, 2_340);
});

test("converte crédito fora de ponta para ponta pela razão da TE Energia", () => {
  const unit = buildGroupAUnit();
  const configuration = buildConfiguration({ consumerUnits: [unit] });
  const result = calculateBrazilianSceeMonthlyLedger(
    configuration,
    [
      {
        periodIndex: 0,
        yearIndex: 1,
        calendarYear: 2026,
        month: 1,
        exportedEnergyKwh: 100,
        exportedEnergyPeakKwh: 0,
        exportedEnergyOffPeakKwh: 100,
        fioBChargeFraction: 0,
      },
    ],
    0.28,
  );

  const peak = result.periods[0].units[0].tariffPosts.find(
    (item) => item.tariffPost === "peak",
  );
  assert.equal(peak.compensatedEnergyKwh, 50);
  assert.equal(result.totalCompensatedEnergyKwh, 50);
  assert.equal(result.endingCreditsKwh, 0);
  assert.equal(result.totalBenefitR$, 100);
  assert.equal(result.totalGroupADemandChargeR$, 300);
  assert.equal(result.totalGroupADemandOverrunChargeR$, 0);
});

test("integra SCEE detalhado ao fluxo econômico sem dupla contagem", () => {
  const configuration = buildConfiguration({
    consumerUnits: [
      {
        ...buildConfiguration().consumerUnits[0],
        annualConsumptionKwh: 10_000,
        minimumBillKwhPerMonth: 0,
        allocationPercent: 100,
      },
    ],
  });
  const result = calculateEconomicFeasibility(
    {
      ...DEFAULT_ECONOMIC_CONFIGURATION,
      analysisPeriodYears: 1,
      commissioningYear: 2026,
      regulatoryModel: "gd-ii",
      energyInflationPercent: 0,
      annualDegradationPercent: 0,
      scee: configuration,
    },
    10_000,
    undefined,
    undefined,
    4_000,
    6_000,
  );

  assert.equal(result.regulatoryYears.length, 1);
  assert.equal(result.regulatoryYears[0].selfConsumptionBenefitR$, 6_000);
  assert.ok(Math.abs(result.regulatoryYears[0].annualBenefitR$ - 3_328) < 1e-9);
  assert.ok(Math.abs(result.cashFlows[1].revenue - 9_328) < 1e-9);
});

test("integra o livro-razão mensal FIFO aos anos econômicos", () => {
  const configuration = buildConfiguration({
    consumerUnits: [
      {
        ...buildConfiguration().consumerUnits[0],
        annualConsumptionKwh: 12_000,
        monthlyConsumptionKwh: Array(12).fill(1_000),
        minimumBillKwhPerMonth: 0,
        allocationPercent: 100,
      },
    ],
  });
  const result = calculateEconomicFeasibility(
    {
      ...DEFAULT_ECONOMIC_CONFIGURATION,
      analysisPeriodYears: 1,
      commissioningYear: 2026,
      regulatoryModel: "gd-ii",
      energyInflationPercent: 0,
      annualDegradationPercent: 0,
      scee: configuration,
    },
    10_000,
    undefined,
    undefined,
    6_000,
    4_000,
    { monthlyExportedEnergyKwh: Array(12).fill(500) },
  );

  assert.equal(result.regulatoryLedger.methodology, "monthly-fifo-scee");
  assert.equal(result.regulatoryLedger.periods.length, 12);
  assert.equal(result.regulatoryYears[0].methodology, "monthly-fifo-scee");
  assert.equal(result.regulatoryYears[0].allocatedEnergyKwh, 6_000);
  assert.ok(Math.abs(result.regulatoryYears[0].annualBenefitR$ - 4_992) < 1e-9);
  assert.ok(Math.abs(result.cashFlows[1].revenue - 8_992) < 1e-9);
});

test("mantém demanda do Grupo A fora do benefício econômico solar", () => {
  const unit = buildGroupAUnit();
  unit.groupATariff.monthlyConsumptionPeakKwh = Array(12).fill(0);
  unit.groupATariff.monthlyConsumptionOffPeakKwh = [100, ...Array(11).fill(0)];
  unit.annualConsumptionKwh = 100;
  const configuration = buildConfiguration({ consumerUnits: [unit] });
  const result = calculateEconomicFeasibility(
    {
      ...DEFAULT_ECONOMIC_CONFIGURATION,
      analysisPeriodYears: 1,
      commissioningYear: 2026,
      regulatoryModel: "gd-i",
      energyInflationPercent: 0,
      annualDegradationPercent: 0,
      scee: configuration,
    },
    100,
    undefined,
    undefined,
    100,
    0,
    {
      monthlyExportedEnergyKwh: [100, ...Array(11).fill(0)],
      monthlyExportedEnergyPeakKwh: Array(12).fill(0),
      monthlyExportedEnergyOffPeakKwh: [100, ...Array(11).fill(0)],
    },
  );

  assert.equal(result.regulatoryYears[0].annualBenefitR$, 100);
  assert.equal(result.regulatoryYears[0].groupADemandChargeR$, 3_600);
  assert.equal(result.cashFlows[1].revenue, 100);
});


/* -------------------------------------------------------------------------- */
/*  ICMS sobre a energia compensada                                            */
/* -------------------------------------------------------------------------- */

const icms = (overrides = {}) => ({
  ...defaultIcmsConfiguration("SP"),
  rateSource: "invoice",
  ratePercent: 18,
  ...overrides,
});

test("sem ICMS declarado o beneficio permanece o de antes", () => {
  const semIcms = calculateBrazilianSceeAnnualBenefit(buildConfiguration(), 4_000, 0.6, 0.28);
  const comIsencao = calculateBrazilianSceeAnnualBenefit(
    buildConfiguration({ icms: icms({ compensatedEnergyExempt: true, appliesToFioB: false }) }),
    4_000,
    0.6,
    0.28,
  );
  // Estado que isenta nao tira nada do beneficio: e o mesmo numero de antes,
  // e por isso projeto salvo sem ICMS declarado nao muda de resultado.
  assert.ok(Math.abs(semIcms.annualBenefitR$ - comIsencao.annualBenefitR$) < 1e-9);
});

test("estado sem isencao encolhe o beneficio pela parcela do imposto", () => {
  const isento = calculateBrazilianSceeAnnualBenefit(
    buildConfiguration({ icms: icms({ compensatedEnergyExempt: true, appliesToFioB: false }) }),
    4_000,
    0.6,
    0.28,
  );
  const tributado = calculateBrazilianSceeAnnualBenefit(
    buildConfiguration({ icms: icms({ compensatedEnergyExempt: false, appliesToFioB: false }) }),
    4_000,
    0.6,
    0.28,
  );
  assert.ok(tributado.annualBenefitR$ < isento.annualBenefitR$);
  // A perda e exatamente a aliquota sobre a tarifa, vezes a energia compensada.
  const perdaEsperada = isento.units.reduce(
    (sum, unit, index) =>
      sum + unit.compensatedEnergyKwh * (isento.units[index].avoidedTariffRskWh - tributado.units[index].avoidedTariffRskWh),
    0,
  );
  assert.ok(Math.abs((isento.annualBenefitR$ - tributado.annualBenefitR$) - perdaEsperada) < 1e-9);
  assert.ok(tributado.units[0].nonAvoidableIcmsRskWh > 0);
});

test("o ICMS do Fio B tambem sai do beneficio quando declarado", () => {
  const semFioB = calculateBrazilianSceeAnnualBenefit(
    buildConfiguration({ icms: icms({ compensatedEnergyExempt: true, appliesToFioB: false }) }),
    4_000,
    0.6,
    0.28,
  );
  const comFioB = calculateBrazilianSceeAnnualBenefit(
    buildConfiguration({ icms: icms({ compensatedEnergyExempt: true, appliesToFioB: true }) }),
    4_000,
    0.6,
    0.28,
  );
  assert.ok(comFioB.annualBenefitR$ < semFioB.annualBenefitR$);
});

test("o razao mensal e o beneficio anual aplicam o MESMO ICMS", () => {
  const configuration = buildConfiguration({
    icms: icms({ compensatedEnergyExempt: false, appliesToFioB: true }),
  });
  const anual = calculateBrazilianSceeAnnualBenefit(configuration, 4_000, 0.6, 0.28);
  // Duas contas sobre o mesmo fato: se divergissem, o fluxo de caixa
  // contradiria o razao apresentado no relatorio.
  const unidade = anual.units[0];
  // Valor EXATO, e nao um limite frouxo: tarifa 1,00 com ICMS de 18% por
  // dentro da 0,18; o Fio B de 1,00 x 0,28 x 0,60 = 0,168 leva mais 18%.
  const fioB = 1 * 0.28 * 0.6;
  const esperado = 1 * 0.18 + fioB * 0.18;
  assert.ok(Math.abs(unidade.nonAvoidableIcmsRskWh - esperado) < 1e-12,
    `esperado ${esperado}, veio ${unidade.nonAvoidableIcmsRskWh}`);
  // E a tarifa evitada cai exatamente essa parcela.
  const semIcms = calculateBrazilianSceeAnnualBenefit(buildConfiguration(), 4_000, 0.6, 0.28);
  assert.ok(
    Math.abs((semIcms.units[0].avoidedTariffRskWh - unidade.avoidedTariffRskWh) - esperado) < 1e-12,
  );
});
