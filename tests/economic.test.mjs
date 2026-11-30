import assert from "node:assert/strict";
import test from "node:test";

import {
  calculateEconomicFeasibility,
  calculateAllEconomicScenarios,
  calculateUncertaintyBudget,
  buildMultiYearEnergyProjection,
  DEFAULT_ECONOMIC_CONFIGURATION,
} from "../app/economic.ts";
import { DEFAULT_BRAZILIAN_TAX_CONFIGURATION } from "../app/brazilian-tax.ts";

test("combina orçamento de incertezas e deriva P50, P75 e P90", () => {
  const config = {
    ...DEFAULT_ECONOMIC_CONFIGURATION,
    uncertaintyBudget: {
      ...DEFAULT_ECONOMIC_CONFIGURATION.uncertaintyBudget,
      interannualVariabilityPercent: 3,
      climateSourcePercent: 4,
      transpositionPercent: 0,
      pvModelPercent: 0,
      lossesPercent: 0,
      availabilityPercent: 0,
      otherPercent: 0,
      climateCorrelation: 0,
    },
  };
  const result = calculateUncertaintyBudget(config, 100_000);
  assert.ok(Math.abs(result.combinedStandardUncertaintyPercent - 5) < 1e-9);
  assert.equal(result.p50EnergyKwh, 100_000);
  assert.ok(result.p50EnergyKwh > result.p75EnergyKwh);
  assert.ok(result.p75EnergyKwh > result.p90EnergyKwh);
  assert.equal(calculateAllEconomicScenarios(config, 100_000).uncertainty.p90EnergyKwh, result.p90EnergyKwh);
});

test("usa percentis empíricos dos anos quando o orçamento residual é zero", () => {
  const config = {
    ...DEFAULT_ECONOMIC_CONFIGURATION,
    pxxMethod: "auto",
    uncertaintyBudget: {
      ...DEFAULT_ECONOMIC_CONFIGURATION.uncertaintyBudget,
      interannualVariabilityPercent: 99,
      climateSourcePercent: 0,
      transpositionPercent: 0,
      pvModelPercent: 0,
      lossesPercent: 0,
      availabilityPercent: 0,
      otherPercent: 0,
      climateCorrelation: 0,
      modelCorrelation: 0,
      p50BiasCorrectionPercent: 0,
    },
  };
  const evidence = {
    evidenceLevel: "indicative",
    sampleCount: 5,
    annualEnergySamplesKwh: [80_000, 90_000, 100_000, 110_000, 120_000],
    evidenceFingerprint: "climate-pxx-fixture",
  };
  const result = calculateUncertaintyBudget(config, 105_000, evidence);

  assert.equal(result.method, "empirical-climate-convolution");
  assert.equal(result.interannualVariabilitySource, "multi-year-simulation");
  assert.equal(result.p50EnergyKwh, 100_000);
  assert.equal(result.p75EnergyKwh, 90_000);
  assert.equal(result.p90EnergyKwh, 84_000);
  assert.equal(result.weatherOnlyP90EnergyKwh, 84_000);
  assert.equal(result.climateEvidenceFingerprint, "climate-pxx-fixture");
  assert.ok(Math.abs(result.combinedStandardUncertaintyPercent - Math.sqrt(250)) < 1e-9);
});

test("convolui incertezas não climáticas e permite forçar o fallback normal", () => {
  const evidence = {
    evidenceLevel: "long-term-record",
    sampleCount: 3,
    annualEnergySamplesKwh: [90_000, 100_000, 110_000],
    evidenceFingerprint: "climate-pxx-convolution",
  };
  const empirical = calculateUncertaintyBudget(
    {
      ...DEFAULT_ECONOMIC_CONFIGURATION,
      pxxMethod: "auto",
      uncertaintyBudget: {
        ...DEFAULT_ECONOMIC_CONFIGURATION.uncertaintyBudget,
        interannualVariabilityPercent: 50,
        climateSourcePercent: 3,
        transpositionPercent: 1,
        pvModelPercent: 1,
        lossesPercent: 0,
        availabilityPercent: 0,
        otherPercent: 0,
        climateCorrelation: 0,
        modelCorrelation: 0,
        p50BiasCorrectionPercent: 0,
      },
    },
    100_000,
    evidence,
  );
  assert.equal(empirical.method, "empirical-climate-convolution");
  assert.ok(empirical.p90EnergyKwh < empirical.weatherOnlyP90EnergyKwh);

  const manual = calculateUncertaintyBudget(
    {
      ...DEFAULT_ECONOMIC_CONFIGURATION,
      pxxMethod: "manual-normal",
    },
    100_000,
    evidence,
  );
  assert.equal(manual.method, "manual-normal");
  assert.equal(manual.climateSampleCount, 0);
});

test("projeta envelhecimento, mismatch e disponibilidade separadamente", () => {
  const projection = buildMultiYearEnergyProjection({
    ...DEFAULT_ECONOMIC_CONFIGURATION,
    analysisPeriodYears: 3,
    firstYearDegradationPercent: 1,
    annualDegradationPercent: 0.5,
    annualMismatchGrowthPercent: 0.2,
    annualAvailabilityChangePercent: -0.1,
  }, 100_000);
  assert.equal(projection.length, 3);
  assert.equal(projection[0].energyKwh, 99_000);
  assert.ok(projection[2].energyKwh < projection[1].energyKwh);
  assert.ok(projection[2].mismatchFactor < 1);
  assert.ok(projection[2].availabilityFactor < 1);
});

test("fecha balanço de carbono de ciclo de vida e payback", () => {
  const result = calculateEconomicFeasibility({
    ...DEFAULT_ECONOMIC_CONFIGURATION,
    analysisPeriodYears: 25,
    annualDegradationPercent: 0,
    gridEmissionFactorKgCO2ePerKwh: 0.1,
    moduleEmbodiedCarbonKgCO2ePerKwp: 300,
    balanceOfSystemEmbodiedCarbonKgCO2ePerKwp: 100,
  }, 100_000, undefined, undefined, undefined, undefined, { systemCapacityKwp: 100 });
  assert.equal(result.carbonBalance.methodology, "lifecycle");
  assert.equal(result.carbonBalance.lifecycleEmissionsKgCO2e, 40_000);
  assert.ok(result.carbonBalance.grossAvoidedEmissionsKgCO2e > 200_000);
  assert.ok(result.carbonBalance.netAvoidedEmissionsKgCO2e > 0);
  assert.equal(result.carbonBalance.carbonPaybackYears, 4);
});

test("calculateEconomicFeasibility", async (t) => {
  await t.test("calculates positive NPV and valid Payback for profitable project", () => {
    const config = {
      ...DEFAULT_ECONOMIC_CONFIGURATION,
      capexTotal: 50000,
      opexAnnual: 1000,
      opexInflationPercent: 5,
      energyTariff: 1.0,
      energyInflationPercent: 5,
      discountRatePercent: 10,
      annualDegradationPercent: 0.5,
      analysisPeriodYears: 25,
    };

    const firstYearEnergyKwh = 10000;
    const result = calculateEconomicFeasibility(config, firstYearEnergyKwh);

    assert.ok(result.npv > 0, "NPV should be positive for this highly profitable setup");
    assert.ok(result.irrPercent !== null && result.irrPercent > 10, "IRR should be greater than discount rate");
    assert.ok(result.paybackYears !== null && result.paybackYears > 0 && result.paybackYears < 10, "Payback should occur within first 10 years");
    assert.ok(result.lcoe > 0 && result.lcoe < 2.0, "LCOE should be reasonable");
  });

  await t.test("calculates negative NPV for unprofitable project", () => {
    const config = {
      ...DEFAULT_ECONOMIC_CONFIGURATION,
      capexTotal: 100000,
      opexAnnual: 5000,
      opexInflationPercent: 5,
      energyTariff: 0.2, // Very low tariff
      energyInflationPercent: 2,
      discountRatePercent: 12,
      annualDegradationPercent: 1,
      analysisPeriodYears: 25,
    };

    const firstYearEnergyKwh = 5000;
    const result = calculateEconomicFeasibility(config, firstYearEnergyKwh);

    assert.ok(result.npv < 0, "NPV should be negative");
    assert.ok(result.irrPercent === null || result.irrPercent < 12, "IRR should be less than discount rate or not converge");
    assert.ok(result.paybackYears === null || result.paybackYears > 25, "Payback might not be reached");
  });

  await t.test("calculates cash flows correctly with degradation and inflation", () => {
    const config = {
      ...DEFAULT_ECONOMIC_CONFIGURATION,
      capexTotal: 10000,
      opexAnnual: 100,
      opexInflationPercent: 10,
      energyTariff: 1.0,
      energyInflationPercent: 10,
      discountRatePercent: 10,
      annualDegradationPercent: 0,
      analysisPeriodYears: 2,
      regulatoryModel: "gd-i",
    };

    const firstYearEnergyKwh = 1000;
    const result = calculateEconomicFeasibility(config, firstYearEnergyKwh);
    
    assert.equal(result.cashFlows.length, 3, "Year 0 + 2 years of operations");
    
    // Year 1
    const y1 = result.cashFlows[1];
    assert.equal(y1.revenue, 1000, "1000 kWh * 1.0 R$");
    assert.equal(y1.opex, 100, "Initial OPEX");
    assert.equal(y1.netCashFlow, 900);
    
    // Year 2
    const y2 = result.cashFlows[2];
    assert.equal(y2.revenue, 1100, "1000 kWh * 1.1 R$ (10% inflation)");
    assert.ok(Math.abs(y2.opex - 110) < 0.01, "100 R$ * 1.1 (10% inflation)");
    assert.ok(Math.abs(y2.netCashFlow - 990) < 0.01);
  });
});

/* -------------------------------------------------------------------------- */
/*  Regime tributário brasileiro no fluxo de caixa                             */
/* -------------------------------------------------------------------------- */

const fiscalConfig = (overrides = {}) => ({
  ...DEFAULT_ECONOMIC_CONFIGURATION,
  analysisPeriodYears: 25,
  capexTotal: 2_000_000,
  opexAnnual: 40_000,
  opexInflationPercent: 4,
  energyTariff: 0.85,
  energyInflationPercent: 4,
  discountRatePercent: 9,
  ...overrides,
});

const brTax = (overrides = {}) => ({
  ...DEFAULT_BRAZILIAN_TAX_CONFIGURATION,
  contractModel: "energy-sale",
  ...overrides,
});

test("sem regime declarado o fluxo mantém exatamente o cálculo anterior", () => {
  const base = fiscalConfig({ corporateTaxRatePercent: 34 });
  const antes = calculateEconomicFeasibility(base, 1_000_000);

  // Projeto salvo antes do módulo fiscal reabre com o mesmo número: a alíquota
  // única continua governando, e nenhum resumo brasileiro é inventado.
  assert.equal(antes.brazilianTaxSummary, undefined);
  assert.equal(antes.cashFlows[1].depreciation, undefined);
  assert.ok(antes.cashFlows[1].tax > 0);
});

test("o regime declarado substitui a alíquota única, e a depreciação aparece", () => {
  const config = fiscalConfig({
    corporateTaxRatePercent: 34,
    brazilianTax: brTax({ depreciationYears: 20 }),
  });
  const result = calculateEconomicFeasibility(config, 1_000_000);

  assert.ok(result.brazilianTaxSummary);
  assert.equal(result.brazilianTaxSummary.regime, "lucro-real");
  // 100% de R$ 2.000.000 em 20 anos = R$ 100.000 por ano.
  assert.ok(Math.abs(result.cashFlows[1].depreciation - 100_000) < 1e-6);
  assert.ok(Math.abs(result.brazilianTaxSummary.totalDepreciationBrl - 2_000_000) < 1e-3);
});

test("o escudo de depreciação aumenta o VPL, isolado dentro do mesmo regime", () => {
  // A comparação tem de ser DENTRO do mesmo regime. Medir contra a alíquota
  // única mede outra coisa: o modelo antigo não cobrava PIS/COFINS, então a
  // diferença seria dominada por um tributo que nem existia ali.
  const semEscudo = calculateEconomicFeasibility(
    fiscalConfig({ brazilianTax: brTax({ depreciableCapexPercent: 0 }) }),
    1_000_000,
  );
  const comEscudo = calculateEconomicFeasibility(
    fiscalConfig({ brazilianTax: brTax({ depreciationYears: 20 }) }),
    1_000_000,
  );
  assert.equal(semEscudo.brazilianTaxSummary.totalDepreciationBrl, 0);
  assert.ok(comEscudo.brazilianTaxSummary.totalDepreciationBrl > 0);
  assert.ok(comEscudo.npv > semEscudo.npv);
  assert.ok(comEscudo.brazilianTaxSummary.totalTaxBrl < semEscudo.brazilianTaxSummary.totalTaxBrl);
});

test("o regime completo cobra MAIS que a alíquota única, porque inclui PIS/COFINS", () => {
  const aliquotaUnica = calculateEconomicFeasibility(
    fiscalConfig({ corporateTaxRatePercent: 34 }),
    1_000_000,
  );
  const regimeCompleto = calculateEconomicFeasibility(
    fiscalConfig({ brazilianTax: brTax() }),
    1_000_000,
  );
  // Não é regressão: o modelo antigo aplicava 34% sobre o lucro e ignorava
  // por completo os tributos sobre faturamento. Quem migrar de um para o
  // outro vê o VPL cair, e a queda é a carga que faltava ser contada.
  assert.ok(regimeCompleto.npv < aliquotaUnica.npv);
  assert.ok(regimeCompleto.brazilianTaxSummary.totalRevenueTaxBrl > 0);
});

test("Presumido e Real divergem, e a depreciação é o motivo", () => {
  const real = calculateEconomicFeasibility(
    fiscalConfig({ brazilianTax: brTax({ regime: "lucro-real" }) }),
    1_000_000,
  );
  const presumido = calculateEconomicFeasibility(
    fiscalConfig({ brazilianTax: brTax({ regime: "lucro-presumido" }) }),
    1_000_000,
  );
  assert.notEqual(real.brazilianTaxSummary.totalTaxBrl, presumido.brazilianTaxSummary.totalTaxBrl);
  assert.ok(real.brazilianTaxSummary.totalDepreciationBrl > 0);
  assert.equal(presumido.brazilianTaxSummary.totalDepreciationBrl, 0);
  assert.ok(
    presumido.brazilianTaxSummary.warnings.some((w) => /não reduz tributo/.test(w)),
  );
});

test("autoconsumo zera o tributo e declara por quê, em vez de calar", () => {
  const result = calculateEconomicFeasibility(
    fiscalConfig({ brazilianTax: brTax({ contractModel: "self-consumption" }) }),
    1_000_000,
  );
  assert.equal(result.brazilianTaxSummary.totalTaxBrl, 0);
  assert.equal(result.brazilianTaxSummary.taxableRevenue, false);
  assert.ok(result.cashFlows.slice(1).every((flow) => flow.tax === 0));
  assert.match(result.brazilianTaxSummary.contractRationale, /custo evitado/i);
});

test("o prejuízo fiscal atravessa os anos em vez de evaporar", () => {
  const result = calculateEconomicFeasibility(
    fiscalConfig({
      // OPEX alto e tarifa baixa produzem prejuízo nos primeiros anos.
      energyTariff: 0.1,
      opexAnnual: 120_000,
      brazilianTax: brTax({ depreciationYears: 10 }),
    }),
    1_000_000,
  );
  const primeiro = result.cashFlows[1];
  const segundo = result.cashFlows[2];
  assert.ok(primeiro.carriedLoss > 0);
  // O estoque acumula ano a ano enquanto a base continua negativa.
  assert.ok(segundo.carriedLoss > primeiro.carriedLoss);
  assert.ok(result.brazilianTaxSummary.unusedCarriedLossBrl > 0);
  assert.ok(
    result.brazilianTaxSummary.warnings.some((w) => /sem compensar/.test(w)),
  );
});

test("a linha BNDES compõe o juro e substitui a taxa única do financiamento", () => {
  const comum = calculateEconomicFeasibility(
    fiscalConfig({
      debtFractionPercent: 70,
      debtTenorYears: 10,
      debtInterestRatePercent: 18,
      brazilianTax: brTax(),
    }),
    1_000_000,
  );
  const finame = calculateEconomicFeasibility(
    fiscalConfig({
      debtFractionPercent: 70,
      debtTenorYears: 10,
      debtInterestRatePercent: 18,
      brazilianFinancing: {
        line: "finame-baixo-carbono",
        baseRatePercent: 9.5,
        inflationIndexed: false,
        bndesSpreadPercent: 1.3,
        agentSpreadPercent: 3,
      },
      brazilianTax: brTax(),
    }),
    1_000_000,
  );
  // 9,5 + 1,3 + 3 = 13,8 % contra os 18 % da taxa avulsa: dívida mais barata,
  // logo VPL maior para o mesmo projeto.
  assert.ok(
    Math.abs(finame.brazilianTaxSummary.financingAllInNominalRatePercent - 13.8) < 1e-9,
  );
  assert.ok(finame.npv > comum.npv);
  assert.match(finame.brazilianTaxSummary.financingComposition, /spread do agente/);
});

test("base real com inflação informada é acusada, e não corrigida em silêncio", () => {
  const result = calculateEconomicFeasibility(
    fiscalConfig({
      monetaryBasis: "real",
      generalInflationPercent: 4.5,
      brazilianTax: brTax(),
    }),
    1_000_000,
  );
  assert.equal(result.brazilianTaxSummary.monetaryBasis, "real");
  assert.ok(
    result.brazilianTaxSummary.warnings.some((w) => /base declarada é real/.test(w)),
  );
});

test("depreciação zerada por falta de CAPEX é declarada, e não mostrada como R$ 0", () => {
  const result = calculateEconomicFeasibility(
    fiscalConfig({ capexTotal: 0, brazilianTax: brTax({ regime: "lucro-real" }) }),
    1_000_000,
  );
  assert.equal(result.brazilianTaxSummary.totalDepreciationBrl, 0);
  // Sem o aviso, "R$ 0,00 de depreciação" leria como "o escudo não vale nada",
  // quando a verdade é que não há ativo declarado para depreciar.
  assert.ok(
    result.brazilianTaxSummary.warnings.some((w) => /não há CAPEX declarado/.test(w)),
  );
});

test("com CAPEX declarado o aviso some e o escudo aparece", () => {
  const result = calculateEconomicFeasibility(
    fiscalConfig({ capexTotal: 2_000_000, brazilianTax: brTax({ regime: "lucro-real" }) }),
    1_000_000,
  );
  assert.ok(result.brazilianTaxSummary.totalDepreciationBrl > 0);
  assert.ok(
    !result.brazilianTaxSummary.warnings.some((w) => /CAPEX declarado/.test(w)),
  );
});
