/**
 * Regime tributário, depreciação e financiamento subsidiado brasileiros.
 *
 * O que existia antes era uma alíquota única aplicada sobre
 * `receita − opex − juros`. Para um ativo de capital isso erra em duas
 * direções ao mesmo tempo, e as duas são grandes:
 *
 * 1. Não havia DEPRECIAÇÃO. Ela é a maior dedução de uma usina — despesa que
 *    não consome caixa — e ignorá-la inflava o lucro tributável justamente nos
 *    primeiros anos, que são os que mais pesam no VPL.
 * 2. O PREJUÍZO FISCAL evaporava. Ano com base negativa pagava zero, correto,
 *    mas o prejuízo não seguia para compensar lucro futuro, como o Lucro Real
 *    permite.
 *
 * ALÍQUOTAS SÃO PARÂMETRO, NÃO VERDADE DECLARADA. Cada valor abaixo entra como
 * entrada com padrão documentado e fonte, e não como constante escondida no
 * meio da conta. Alíquota, prazo de depreciação e enquadramento mudam por lei,
 * por atividade e por contribuinte; quem responde por eles é a contabilidade do
 * projeto, não este arquivo. O que o modelo garante é a ARITMÉTICA sobre os
 * parâmetros informados — veja `BRAZILIAN_TAX_LIMITATIONS`.
 */

export const BRAZILIAN_TAX_MODEL_VERSION = "PVBR Brazilian Tax 1.0";

export const BRAZILIAN_TAX_LIMITATIONS = [
  "Não é orientação tributária. O modelo executa a aritmética das alíquotas e prazos informados; o enquadramento, a atividade e os valores aplicáveis a cada contribuinte são responsabilidade da contabilidade do projeto.",
  "O Simples Nacional entra por alíquota efetiva única informada. As tabelas de anexo, faixa de receita bruta e fator R não são modeladas, e nem toda atividade de geração pode optar pelo regime.",
  "O PIS/COFINS não cumulativo entra pelas alíquotas sobre a receita, SEM créditos. Como o regime real permite creditar insumos e o CAPEX, a carga calculada aqui é MAIOR que a devida por quem apura créditos.",
  "ICMS não entra aqui: ele incide sobre a conta evitada, e não sobre o lucro. Quem o modela é `PVBR Brazilian ICMS 1.0`, junto da compensação do SCEE, com as limitações próprias declaradas lá.",
  "A apuração é ANUAL. Lucro Real trimestral, antecipações mensais por estimativa e o adicional de IRPJ apurado trimestralmente produzem caixa distribuído de outro jeito dentro do ano.",
  "A depreciação é linear sobre a fração depreciável do CAPEX, pelo prazo informado. Não há depreciação por unidade produzida, nem baixa de ativo, nem tratamento de mais-valia na substituição de equipamento.",
  "A substituição de inversor e bateria entra como despesa do ano na base tributável. Rigorosamente ela é dispêndio de capital, a ser ativado e depreciado, o que antecipa dedução que a lei distribuiria no tempo.",
  "A compensação de prejuízo fiscal usa a trava de 30% sobre o lucro do período e não expira. Não há distinção entre base de IRPJ e base de CSLL, que na prática podem divergir.",
  "As linhas BNDES/FINAME entram pela composição de custo financeiro mais spreads informados. Condições reais de enquadramento, limite de participação, carência e garantia dependem de análise do agente financeiro.",
] as const;

/**
 * `pessoa-fisica` cobre a usina de pessoa física em autoconsumo, onde a energia
 * compensada não é receita tributável — e por isso não é o mesmo que alíquota
 * zero por descuido: é uma decisão declarada.
 */
export type BrazilianTaxRegime =
  | "lucro-real"
  | "lucro-presumido"
  | "simples-nacional"
  | "pessoa-fisica";

export type BrazilianPisCofinsRegime = "non-cumulative" | "cumulative" | "none";

/**
 * O modelo de contratação não é rótulo: ele decide a NATUREZA da entrada de
 * caixa, e daí a base tributável. Autoconsumo gera custo evitado, que não é
 * receita; venda e locação geram receita, que é.
 */
export type BrazilianContractModel =
  | "self-consumption"
  | "energy-sale"
  | "plant-lease"
  | "shared-generation";

export type BrazilianContractModelProfile = {
  model: BrazilianContractModel;
  label: string;
  /** A entrada de caixa compõe base de IRPJ/CSLL e de PIS/COFINS? */
  taxableRevenue: boolean;
  rationale: string;
};

export const BRAZILIAN_CONTRACT_MODELS: readonly BrazilianContractModelProfile[] = [
  {
    model: "self-consumption",
    label: "Autoconsumo (local ou remoto)",
    taxableRevenue: false,
    rationale:
      "O benefício é custo evitado na própria fatura, e não receita auferida. Não há entrada nova para compor base de IRPJ/CSLL nem de PIS/COFINS.",
  },
  {
    model: "energy-sale",
    label: "Venda de energia / PPA",
    taxableRevenue: true,
    rationale:
      "Há receita de venda de energia, que compõe a base dos tributos sobre lucro e sobre faturamento.",
  },
  {
    model: "plant-lease",
    label: "Locação da usina",
    taxableRevenue: true,
    rationale:
      "A contraprestação da locação é receita do locador e compõe as bases tributáveis.",
  },
  {
    model: "shared-generation",
    label: "Geração compartilhada / consórcio",
    taxableRevenue: true,
    rationale:
      "Quando a usina cobra dos participantes, a cobrança é receita. Consórcio em que cada participante compensa a própria unidade sem pagamento à usina se aproxima do autoconsumo — confirme o arranjo antes de usar este padrão.",
  },
] as const;

export function resolveContractModel(
  model: BrazilianContractModel | undefined,
): BrazilianContractModelProfile {
  return (
    BRAZILIAN_CONTRACT_MODELS.find((entry) => entry.model === model) ??
    BRAZILIAN_CONTRACT_MODELS[0]
  );
}

export type BrazilianTaxConfiguration = {
  regime: BrazilianTaxRegime;
  contractModel: BrazilianContractModel;

  /** IRPJ: 15% sobre a base, mais adicional sobre o que passa do limite. */
  irpjRatePercent: number;
  irpjSurchargeRatePercent: number;
  /** Limite ANUAL do adicional. R$ 20.000/mês na apuração mensal. */
  irpjSurchargeAnnualThresholdBrl: number;
  csllRatePercent: number;

  /** Presumido: percentuais de presunção sobre a receita bruta. */
  presumedIrpjBasePercent: number;
  presumedCsllBasePercent: number;

  pisCofinsRegime: BrazilianPisCofinsRegime;
  pisRatePercent: number;
  cofinsRatePercent: number;

  /** Simples: alíquota efetiva única, já que as tabelas não são modeladas. */
  simplesEffectiveRatePercent: number;

  /** Depreciação linear da fração depreciável do CAPEX. */
  depreciationYears: number;
  depreciableCapexPercent: number;
  /** Fator de depreciação acelerada. 1 é depreciação normal. */
  acceleratedDepreciationFactor: number;

  lossCarryforwardEnabled: boolean;
  /** Trava dos 30%: teto de compensação sobre o lucro do período. */
  lossOffsetCapPercent: number;
};

/**
 * Padrões de partida, com a origem de cada número. São PONTO DE PARTIDA para
 * conferência, e não afirmação de que se aplicam ao projeto em questão.
 *
 * - IRPJ 15% e adicional de 10% sobre o que excede R$ 240.000 no ano, CSLL 9%:
 *   Lei 9.249/1995 e Lei 7.689/1988.
 * - Presunção de 8% (IRPJ) e 12% (CSLL) sobre a receita bruta: percentuais de
 *   comércio e indústria da Lei 9.249/1995. Atividade de serviço usa 32%.
 * - PIS 1,65% e COFINS 7,6% no não cumulativo: Leis 10.637/2002 e 10.833/2003.
 *   No cumulativo, 0,65% e 3%.
 * - Trava de 30% na compensação de prejuízo fiscal: Leis 8.981/1995 e
 *   9.065/1995.
 * - Prazo de depreciação: a taxa admitida depende do bem e do enquadramento na
 *   IN RFB 1.700/2017. O padrão de 20 anos aqui segue a vida útil técnica usual
 *   de usina fotovoltaica, que é CONSERVADOR do ponto de vista fiscal — prazo
 *   maior deduz menos por ano. Confirme a taxa aplicável antes de usar.
 */
export const DEFAULT_BRAZILIAN_TAX_CONFIGURATION: BrazilianTaxConfiguration =
  Object.freeze({
    regime: "lucro-real",
    contractModel: "self-consumption",
    irpjRatePercent: 15,
    irpjSurchargeRatePercent: 10,
    irpjSurchargeAnnualThresholdBrl: 240000,
    csllRatePercent: 9,
    presumedIrpjBasePercent: 8,
    presumedCsllBasePercent: 12,
    pisCofinsRegime: "non-cumulative",
    pisRatePercent: 1.65,
    cofinsRatePercent: 7.6,
    simplesEffectiveRatePercent: 6,
    depreciationYears: 20,
    depreciableCapexPercent: 100,
    acceleratedDepreciationFactor: 1,
    lossCarryforwardEnabled: true,
    lossOffsetCapPercent: 30,
  });

export type BrazilianTaxYearInput = {
  /** Entrada de caixa do ano, antes de decidir se é receita tributável. */
  grossInflowBrl: number;
  operatingExpenseBrl: number;
  /** Substituições do ano. Veja a limitação sobre ativação. */
  replacementExpenseBrl: number;
  interestExpenseBrl: number;
  depreciationExpenseBrl: number;
};

export type BrazilianTaxYearResult = {
  /** Parcela da entrada que compõe base tributável. */
  taxableRevenueBrl: number;
  depreciationExpenseBrl: number;
  /** Base antes de compensar prejuízo acumulado. */
  profitBeforeLossOffsetBrl: number;
  lossOffsetAppliedBrl: number;
  taxableProfitBrl: number;
  irpjBrl: number;
  irpjSurchargeBrl: number;
  csllBrl: number;
  pisCofinsBrl: number;
  simplesBrl: number;
  totalTaxBrl: number;
  /** Prejuízo fiscal acumulado ao FIM do ano. */
  carriedLossBrl: number;
  /** Alíquota efetiva sobre a entrada bruta, em %. */
  effectiveRateOnInflowPercent: number;
};

const positive = (value: number) => (Number.isFinite(value) && value > 0 ? value : 0);

/**
 * Depreciação linear do ano. Fora da janela depreciável devolve zero, em vez de
 * continuar deduzindo um ativo que já foi integralmente baixado.
 */
export function annualDepreciation(
  capexBrl: number,
  config: BrazilianTaxConfiguration,
  year: number,
): number {
  const years = Math.max(1, Math.round(config.depreciationYears));
  const factor = Math.max(1, config.acceleratedDepreciationFactor || 1);
  const base = positive(capexBrl) * (positive(config.depreciableCapexPercent) / 100);
  if (base <= 0) return 0;

  // A aceleração encurta o prazo; ela NÃO aumenta o total depreciável. Somar
  // mais que o custo do ativo criaria dedução do nada.
  const acceleratedYears = Math.max(1, Math.ceil(years / factor));
  if (year < 1 || year > acceleratedYears) return 0;

  const perYear = base / acceleratedYears;
  // O último ano recebe o resíduo do arredondamento, para que a soma feche
  // exatamente no valor depreciável.
  if (year === acceleratedYears) {
    return base - perYear * (acceleratedYears - 1);
  }
  return perYear;
}

/**
 * Tributos do ano sobre um regime brasileiro.
 *
 * `carriedLossBrl` entra como prejuízo acumulado no INÍCIO do ano e volta
 * atualizado no resultado, para o chamador encadear os anos.
 */
export function calculateBrazilianTaxYear(
  input: BrazilianTaxYearInput,
  config: BrazilianTaxConfiguration,
  carriedLossBrl = 0,
): BrazilianTaxYearResult {
  const contract = resolveContractModel(config.contractModel);
  const inflow = positive(input.grossInflowBrl);

  // Custo evitado não é receita auferida: sem receita, não há base de IRPJ,
  // CSLL, PIS/COFINS nem Simples. O resultado sai zerado por DECISÃO, e a
  // razão está declarada no perfil do modelo de contratação.
  const taxableRevenue = contract.taxableRevenue ? inflow : 0;

  const empty = (carried: number): BrazilianTaxYearResult => ({
    taxableRevenueBrl: taxableRevenue,
    depreciationExpenseBrl: 0,
    profitBeforeLossOffsetBrl: 0,
    lossOffsetAppliedBrl: 0,
    taxableProfitBrl: 0,
    irpjBrl: 0,
    irpjSurchargeBrl: 0,
    csllBrl: 0,
    pisCofinsBrl: 0,
    simplesBrl: 0,
    totalTaxBrl: 0,
    carriedLossBrl: carried,
    effectiveRateOnInflowPercent: 0,
  });

  if (config.regime === "pessoa-fisica" || taxableRevenue <= 0) {
    return empty(carriedLossBrl);
  }

  if (config.regime === "simples-nacional") {
    const simples = taxableRevenue * (positive(config.simplesEffectiveRatePercent) / 100);
    return {
      ...empty(carriedLossBrl),
      simplesBrl: simples,
      totalTaxBrl: simples,
      effectiveRateOnInflowPercent: inflow > 0 ? (simples / inflow) * 100 : 0,
    };
  }

  const pisCofinsRate =
    config.pisCofinsRegime === "none"
      ? 0
      : (positive(config.pisRatePercent) + positive(config.cofinsRatePercent)) / 100;
  const pisCofins = taxableRevenue * pisCofinsRate;

  let irpjBase: number;
  let csllBase: number;
  let profitBeforeLossOffset = 0;
  let lossOffsetApplied = 0;
  let carried = carriedLossBrl;
  let depreciation = 0;

  if (config.regime === "lucro-presumido") {
    // No Presumido a base é uma PRESUNÇÃO sobre a receita bruta. Despesa real,
    // depreciação e juros não reduzem nada — e é exatamente por isso que o
    // escudo de depreciação, que domina o Lucro Real, aqui não vale nada.
    // Prejuízo acumulado também não compensa: não há lucro real apurado.
    irpjBase = taxableRevenue * (positive(config.presumedIrpjBasePercent) / 100);
    csllBase = taxableRevenue * (positive(config.presumedCsllBasePercent) / 100);
    profitBeforeLossOffset = irpjBase;
  } else {
    depreciation = positive(input.depreciationExpenseBrl);
    profitBeforeLossOffset =
      taxableRevenue -
      positive(input.operatingExpenseBrl) -
      positive(input.replacementExpenseBrl) -
      positive(input.interestExpenseBrl) -
      depreciation;

    if (profitBeforeLossOffset < 0) {
      carried = carriedLossBrl + Math.abs(profitBeforeLossOffset);
      irpjBase = 0;
      csllBase = 0;
    } else {
      if (config.lossCarryforwardEnabled && carriedLossBrl > 0) {
        // Trava dos 30%: o prejuízo só abate essa fração do lucro do período,
        // por maior que seja o estoque acumulado.
        const cap = profitBeforeLossOffset * (positive(config.lossOffsetCapPercent) / 100);
        lossOffsetApplied = Math.min(carriedLossBrl, cap);
        carried = carriedLossBrl - lossOffsetApplied;
      }
      irpjBase = profitBeforeLossOffset - lossOffsetApplied;
      csllBase = irpjBase;
    }
  }

  const irpj = positive(irpjBase) * (positive(config.irpjRatePercent) / 100);
  const surchargeBase = Math.max(
    0,
    positive(irpjBase) - positive(config.irpjSurchargeAnnualThresholdBrl),
  );
  const irpjSurcharge =
    surchargeBase * (positive(config.irpjSurchargeRatePercent) / 100);
  const csll = positive(csllBase) * (positive(config.csllRatePercent) / 100);

  const total = irpj + irpjSurcharge + csll + pisCofins;

  return {
    taxableRevenueBrl: taxableRevenue,
    depreciationExpenseBrl: depreciation,
    profitBeforeLossOffsetBrl: profitBeforeLossOffset,
    lossOffsetAppliedBrl: lossOffsetApplied,
    taxableProfitBrl: positive(irpjBase),
    irpjBrl: irpj,
    irpjSurchargeBrl: irpjSurcharge,
    csllBrl: csll,
    pisCofinsBrl: pisCofins,
    simplesBrl: 0,
    totalTaxBrl: total,
    carriedLossBrl: carried,
    effectiveRateOnInflowPercent: inflow > 0 ? (total / inflow) * 100 : 0,
  };
}

/* -------------------------------------------------------------------------- */
/*  Financiamento subsidiado                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Uma taxa única não representa uma linha BNDES. O custo ao tomador é COMPOSTO —
 * custo financeiro do funding, mais a remuneração do BNDES, mais a do agente
 * repassador — e parte dele pode ser indexada ao IPCA, o que muda o resultado
 * conforme a análise seja nominal ou real.
 */
export type BrazilianFinancingLine =
  | "finame-baixo-carbono"
  | "bndes-tlp"
  | "commercial"
  | "custom";

export type BrazilianFinancingConfiguration = {
  line: BrazilianFinancingLine;
  /** Custo financeiro do funding: TFB prefixada, parcela real da TLP, ou CDI. */
  baseRatePercent: number;
  /** A base é indexada ao IPCA e precisa somar inflação para virar nominal. */
  inflationIndexed: boolean;
  bndesSpreadPercent: number;
  agentSpreadPercent: number;
};

export type BrazilianFinancingRate = {
  line: BrazilianFinancingLine;
  baseRatePercent: number;
  bndesSpreadPercent: number;
  agentSpreadPercent: number;
  inflationAppliedPercent: number;
  /** Taxa nominal ao ano, já composta. */
  allInNominalRatePercent: number;
  /** Taxa real ao ano, deflacionada por Fisher. */
  allInRealRatePercent: number;
  composition: string;
};

/**
 * Compõe a taxa da linha. A soma dos spreads é aritmética, como o BNDES publica;
 * a inflação entra por Fisher, que é multiplicativo — somar inflação à taxa real
 * subestima a nominal, e o erro cresce com a inflação.
 */
export function composeBrazilianFinancingRate(
  config: BrazilianFinancingConfiguration,
  annualInflationPercent = 0,
): BrazilianFinancingRate {
  const base = config.baseRatePercent || 0;
  const bndes = config.bndesSpreadPercent || 0;
  const agent = config.agentSpreadPercent || 0;
  const spreadSum = base + bndes + agent;

  const inflation = config.inflationIndexed ? annualInflationPercent || 0 : 0;
  const nominal = config.inflationIndexed
    ? ((1 + spreadSum / 100) * (1 + inflation / 100) - 1) * 100
    : spreadSum;

  const real =
    annualInflationPercent > -100
      ? ((1 + nominal / 100) / (1 + (annualInflationPercent || 0) / 100) - 1) * 100
      : nominal;

  const parts = [
    `base ${base.toFixed(2)} %`,
    `spread BNDES ${bndes.toFixed(2)} %`,
    `spread do agente ${agent.toFixed(2)} %`,
  ];
  if (config.inflationIndexed) parts.push(`IPCA ${inflation.toFixed(2)} %`);

  return {
    line: config.line,
    baseRatePercent: base,
    bndesSpreadPercent: bndes,
    agentSpreadPercent: agent,
    inflationAppliedPercent: inflation,
    allInNominalRatePercent: nominal,
    allInRealRatePercent: real,
    composition: parts.join(" + "),
  };
}

/* -------------------------------------------------------------------------- */
/*  Base monetária                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Nominal inclui inflação em taxas e reajustes; real trabalha a moeda de hoje.
 * Misturar os dois é o erro clássico de fluxo de caixa: descontar fluxo nominal
 * por taxa real superestima o VPL, e o exagero cresce com o horizonte — que
 * num projeto fotovoltaico passa de 25 anos.
 */
export type MonetaryBasis = "nominal" | "real";

export function toRealRatePercent(
  nominalRatePercent: number,
  annualInflationPercent: number,
): number {
  return (
    ((1 + nominalRatePercent / 100) / (1 + annualInflationPercent / 100) - 1) * 100
  );
}

export function toNominalRatePercent(
  realRatePercent: number,
  annualInflationPercent: number,
): number {
  return (
    ((1 + realRatePercent / 100) * (1 + annualInflationPercent / 100) - 1) * 100
  );
}
