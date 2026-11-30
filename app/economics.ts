export type EconomicsConfiguration = {
  /** Custo base dos módulos e estruturas por Wp (R$/Wp) */
  capexBasePerWp: number;
  /** Custo marginal por metro quadrado de terreno adicional (R$/m2), pune pitch alto. */
  capexLandPerSqm: number;
  /** Custo de inversores (R$/W) */
  capexInverterPerW: number;
  /** O&M Anual (R$/kWp/ano) */
  opexPerKwpYear: number;
  /** Receita de energia (R$/kWh) */
  energyTariff: number;
  /** Taxa Mínima de Atratividade (% ao ano) */
  discountRatePercent: number;
  /** Vida útil do fluxo de caixa (anos) */
  projectLifetimeYears: number;
};

export type EconomicResult = {
  capexTotal: number;
  opexAnnual: number;
  npv: number;
  lcoe: number;
  paybackYears: number | null;
};

/**
 * Calcula o VPL e LCOE de um cenário específico considerando energia do ano 1.
 * Pressupõe degradação simplificada fixa para agilizar a grid.
 */
export function calculateEconomics(
  config: EconomicsConfiguration,
  systemKwp: number,
  inverterKw: number,
  landAreaSqm: number,
  annualEnergyKwhYear1: number,
  degradationPercentPerYear: number = 0.5
): EconomicResult {
  const capexTotal = 
    (config.capexBasePerWp * systemKwp * 1000) + 
    (config.capexInverterPerW * inverterKw * 1000) + 
    (config.capexLandPerSqm * landAreaSqm);

  const opexAnnual = config.opexPerKwpYear * systemKwp;
  const rate = config.discountRatePercent / 100;

  let npv = -capexTotal;
  let discountedEnergy = 0;
  let discountedCosts = capexTotal;
  let paybackYears: number | null = null;
  let cumulativeCashflow = -capexTotal;

  for (let year = 1; year <= config.projectLifetimeYears; year++) {
    const perfDrop = 1 - (degradationPercentPerYear / 100) * (year - 1);
    const energy = annualEnergyKwhYear1 * perfDrop;
    const revenue = energy * config.energyTariff;
    
    const netCashflow = revenue - opexAnnual;
    const discountFactor = Math.pow(1 + rate, year);

    npv += netCashflow / discountFactor;
    discountedEnergy += energy / discountFactor;
    discountedCosts += opexAnnual / discountFactor;

    cumulativeCashflow += netCashflow;
    if (paybackYears === null && cumulativeCashflow >= 0) {
      paybackYears = year - 1 + (cumulativeCashflow - netCashflow) / netCashflow * -1; // linear interp
    }
  }

  const lcoe = discountedEnergy > 0 ? discountedCosts / discountedEnergy : Infinity;

  return {
    capexTotal,
    opexAnnual,
    npv,
    lcoe,
    paybackYears: paybackYears && paybackYears > 0 ? paybackYears : null,
  };
}
