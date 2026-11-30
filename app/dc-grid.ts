import type { InverterEfficiencyPoint } from "./electrical.ts";

/**
 * Sistema fotovoltaico ligado a uma rede de distribuição em corrente contínua
 * — tração elétrica: trólebus, VLT, bonde e metrô.
 *
 * O que distingue esse sistema de um conectado à rede CA é a
 * RECEPTIVIDADE. As subestações de tração convencionais retificam com diodos,
 * que conduzem num sentido só: o excedente não consegue retornar à rede
 * alternada. Se num instante a geração supera o consumo dos veículos, a
 * diferença não tem para onde ir e precisa ser cortada. Não é perda de
 * equipamento, é característica topológica da rede.
 *
 * Por isso a energia aproveitada depende da COINCIDÊNCIA entre geração e
 * tráfego, não apenas do recurso solar. Duas linhas com a mesma irradiação e
 * potências iguais podem render muito diferente conforme o horário de pico.
 */
export const DC_GRID_MODEL_VERSION = "PVBR DC Traction Grid 0.1";

export const DC_GRID_LIMITATIONS = [
  "A carga de tração varia em segundos; num passo horário a demanda média esconde a alternância entre veículos acelerando e a linha vazia. O corte real é MAIOR que o calculado aqui, e a diferença cresce quanto menor o tráfego.",
  "A tensão do barramento é tratada como um valor por passo, sem queda ao longo da catenária nem posição dos veículos.",
  "A frenagem regenerativa entra apenas como demanda negativa informada; não há modelo de coordenação entre veículos.",
  "Interação entre subestações, seletividade de proteção e curto-circuito em corrente contínua não são modelados.",
  "Sem medição de tráfego real em resolução fina, o resultado é indicativo e não sustenta dimensionamento executivo.",
] as const;

/**
 * Como a rede lida com excedente.
 *
 * `non-receptive` é o caso padrão das subestações a diodo. `reversible` supõe
 * subestação reversível ou inversor de retorno. `storage-backed` supõe
 * armazenamento capaz de absorver o excedente dentro da potência declarada.
 */
export type DcGridReceptivity =
  | "non-receptive"
  | "reversible"
  | "storage-backed";

export type DcGridConfiguration = {
  /** Tensão nominal do barramento: 600, 750 e 1500 V são as usuais. */
  nominalBusVoltageV: number;
  /** Faixa operacional; fora dela a injeção é interrompida. */
  minimumBusVoltageV: number;
  maximumBusVoltageV: number;
  /** Potência nominal do conversor CC-CC que liga o gerador ao barramento. */
  converterRatingKw: number;
  converterEfficiencyPercent: number;
  converterEfficiencyCurve?: InverterEfficiencyPoint[];
  receptivity: DcGridReceptivity;
  /** Potência que o armazenamento absorve, quando houver. */
  storageAbsorptionKw?: number;
  /** Consumo próprio do conversor quando não há geração. */
  standbyPowerKw?: number;
};

export type DcGridStepInput = {
  /** Potência contínua disponível no gerador, antes do conversor. */
  availableDcKw: number;
  /** Demanda instantânea da tração; negativa significa frenagem devolvendo. */
  tractionDemandKw: number;
  busVoltageV: number;
};

export type DcGridStepResult = {
  deliveredKw: number;
  /** Excedente que a rede não pôde absorver. */
  curtailedKw: number;
  /** Perda de conversão no CC-CC. */
  converterLossKw: number;
  /** Parcela absorvida por armazenamento, quando declarado. */
  storedKw: number;
  limitedBy:
    | "none"
    | "converter-rating"
    | "network-receptivity"
    | "bus-voltage";
};

export type DcGridHourlyResult = {
  modelVersion: typeof DC_GRID_MODEL_VERSION;
  receptivity: DcGridReceptivity;
  deliveredKwh: number;
  curtailedKwh: number;
  converterLossKwh: number;
  storedKwh: number;
  availableKwh: number;
  /** Energia aproveitada sobre a disponível no gerador. */
  utilisationFraction: number;
  curtailedHours: number;
  voltageBlockedHours: number;
  warnings: string[];
};

export type DcGridValidation = {
  id: string;
  severity: "error" | "warning";
  message: string;
};

function converterEfficiency(
  configuration: DcGridConfiguration,
  loadFraction: number,
) {
  const curve = configuration.converterEfficiencyCurve;
  if (!Array.isArray(curve) || curve.length < 2) {
    return Math.min(
      1,
      Math.max(0.01, configuration.converterEfficiencyPercent / 100),
    );
  }
  const sorted = [...curve].sort(
    (left, right) => left.inputPowerFraction - right.inputPowerFraction,
  );
  if (loadFraction <= sorted[0].inputPowerFraction) {
    return sorted[0].efficiencyPercent / 100;
  }
  const last = sorted[sorted.length - 1];
  if (loadFraction >= last.inputPowerFraction) {
    return last.efficiencyPercent / 100;
  }
  for (let index = 1; index < sorted.length; index += 1) {
    const right = sorted[index];
    if (loadFraction <= right.inputPowerFraction) {
      const left = sorted[index - 1];
      const span = right.inputPowerFraction - left.inputPowerFraction;
      const position =
        span > 0 ? (loadFraction - left.inputPowerFraction) / span : 0;
      return (
        (left.efficiencyPercent +
          (right.efficiencyPercent - left.efficiencyPercent) * position) /
        100
      );
    }
  }
  return last.efficiencyPercent / 100;
}

export function validateDcGrid(
  configuration: DcGridConfiguration,
): DcGridValidation[] {
  const issues: DcGridValidation[] = [];
  if (
    !(configuration.minimumBusVoltageV > 0) ||
    !(configuration.maximumBusVoltageV > configuration.minimumBusVoltageV)
  ) {
    issues.push({
      id: "dc-grid-voltage-band",
      severity: "error",
      message:
        "A faixa de tensão do barramento precisa ser crescente e positiva.",
    });
  } else if (
    configuration.nominalBusVoltageV < configuration.minimumBusVoltageV ||
    configuration.nominalBusVoltageV > configuration.maximumBusVoltageV
  ) {
    issues.push({
      id: "dc-grid-nominal-outside-band",
      severity: "error",
      message:
        "A tensão nominal do barramento está fora da própria faixa operacional declarada.",
    });
  }
  if (!(configuration.converterRatingKw > 0)) {
    issues.push({
      id: "dc-grid-converter-rating",
      severity: "error",
      message: "O conversor precisa de potência nominal positiva.",
    });
  }
  if (
    !(configuration.converterEfficiencyPercent > 0) ||
    configuration.converterEfficiencyPercent > 100
  ) {
    issues.push({
      id: "dc-grid-converter-efficiency",
      severity: "error",
      message: "O rendimento do conversor precisa estar entre 0 e 100%.",
    });
  }
  if (
    configuration.receptivity === "storage-backed" &&
    !(configuration.storageAbsorptionKw && configuration.storageAbsorptionKw > 0)
  ) {
    issues.push({
      id: "dc-grid-storage-missing",
      severity: "error",
      message:
        "Receptividade por armazenamento exige declarar a potência que o armazenamento absorve.",
    });
  }
  if (configuration.receptivity === "reversible") {
    issues.push({
      id: "dc-grid-reversible-assumption",
      severity: "warning",
      message:
        "Receptividade reversível pressupõe subestação reversível ou inversor de retorno instalado e habilitado; confirme antes de contar com esse aproveitamento.",
    });
  }
  return issues;
}

/**
 * Resolve um passo. A ordem segue o equipamento: primeiro a tensão do
 * barramento habilita ou não a injeção, depois o conversor limita e converte,
 * e por último a rede decide quanto consegue absorver.
 */
export function resolveDcGridStep(
  configuration: DcGridConfiguration,
  input: DcGridStepInput,
): DcGridStepResult {
  const idle: DcGridStepResult = {
    deliveredKw: 0,
    curtailedKw: 0,
    converterLossKw: 0,
    storedKw: 0,
    limitedBy: "none",
  };
  if (!Number.isFinite(input.availableDcKw) || input.availableDcKw <= 0) {
    return idle;
  }
  if (
    input.busVoltageV < configuration.minimumBusVoltageV ||
    input.busVoltageV > configuration.maximumBusVoltageV
  ) {
    return {
      ...idle,
      curtailedKw: input.availableDcKw,
      limitedBy: "bus-voltage",
    };
  }

  const admittedKw = Math.min(
    input.availableDcKw,
    configuration.converterRatingKw,
  );
  const ratingLimitedKw = input.availableDcKw - admittedKw;
  const efficiency = converterEfficiency(
    configuration,
    admittedKw / configuration.converterRatingKw,
  );
  const convertedKw = admittedKw * efficiency;
  const converterLossKw = admittedKw - convertedKw;

  // Quanto a rede aceita. Numa rede a diodo o teto é a demanda instantânea:
  // com a linha vazia, nada pode ser injetado.
  let absorbableKw: number;
  if (configuration.receptivity === "reversible") {
    absorbableKw = convertedKw;
  } else {
    const demandKw = Math.max(0, input.tractionDemandKw);
    absorbableKw =
      configuration.receptivity === "storage-backed"
        ? demandKw + Math.max(0, configuration.storageAbsorptionKw ?? 0)
        : demandKw;
  }

  const deliveredKw = Math.min(convertedKw, absorbableKw);
  const networkCurtailedKw = convertedKw - deliveredKw;
  const storedKw =
    configuration.receptivity === "storage-backed"
      ? Math.max(0, deliveredKw - Math.max(0, input.tractionDemandKw))
      : 0;

  return {
    deliveredKw,
    // O que o conversor recusou também é excedente não aproveitado.
    curtailedKw: networkCurtailedKw + ratingLimitedKw,
    converterLossKw,
    storedKw,
    limitedBy:
      networkCurtailedKw > 1e-9
        ? "network-receptivity"
        : ratingLimitedKw > 1e-9
          ? "converter-rating"
          : "none",
  };
}

export function runDcGridHourly(
  configuration: DcGridConfiguration,
  steps: readonly DcGridStepInput[],
  intervalHours = 1,
): DcGridHourlyResult {
  let deliveredKwh = 0;
  let curtailedKwh = 0;
  let converterLossKwh = 0;
  let storedKwh = 0;
  let availableKwh = 0;
  let curtailedHours = 0;
  let voltageBlockedHours = 0;

  for (const step of steps) {
    const outcome = resolveDcGridStep(configuration, step);
    availableKwh += Math.max(0, step.availableDcKw) * intervalHours;
    deliveredKwh += outcome.deliveredKw * intervalHours;
    curtailedKwh += outcome.curtailedKw * intervalHours;
    converterLossKwh += outcome.converterLossKw * intervalHours;
    storedKwh += outcome.storedKw * intervalHours;
    if (outcome.curtailedKw > 1e-9) curtailedHours += 1;
    if (outcome.limitedBy === "bus-voltage") voltageBlockedHours += 1;
    if (
      outcome.deliveredKw <= 0 &&
      step.availableDcKw <= 0 &&
      configuration.standbyPowerKw
    ) {
      deliveredKwh -= configuration.standbyPowerKw * intervalHours;
    }
  }

  const utilisationFraction =
    availableKwh > 0 ? Math.max(0, deliveredKwh) / availableKwh : 0;
  return {
    modelVersion: DC_GRID_MODEL_VERSION,
    receptivity: configuration.receptivity,
    deliveredKwh,
    curtailedKwh,
    converterLossKwh,
    storedKwh,
    availableKwh,
    utilisationFraction,
    curtailedHours,
    voltageBlockedHours,
    warnings: [
      `${DC_GRID_MODEL_VERSION}: rede ${configuration.receptivity}; ${(utilisationFraction * 100).toFixed(1)}% do gerado foi aproveitado.`,
      ...(configuration.receptivity === "non-receptive" && curtailedHours > 0
        ? [
            `Em ${curtailedHours} passo(s) houve excedente sem destino: numa rede a diodo isso é corte, não perda recuperável.`,
          ]
        : []),
      ...DC_GRID_LIMITATIONS,
    ],
  };
}
