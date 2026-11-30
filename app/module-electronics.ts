import type { InverterEfficiencyPoint } from "./electrical.ts";

/**
 * Eletrônica de potência instalada por módulo: otimizadores CC-CC e
 * microinversores CC-CA.
 *
 * A diferença física em relação a uma string convencional é que cada módulo
 * passa a operar no seu próprio ponto de máxima potência. Isso muda três
 * coisas no cálculo, e todas são declaradas em vez de silenciosas:
 *
 * 1. a janela de tensão MPPT do arranjo deixa de restringir, porque o
 *    dispositivo regula a tensão do barramento;
 * 2. o mismatch entre módulos deixa de se aplicar, porque nenhum módulo é
 *    arrastado pela corrente comum da string;
 * 3. surge uma etapa de conversão por módulo, com rendimento e recorte
 *    próprios, na escala de potência de um módulo e não do arranjo.
 *
 * O microinversor ainda dispensa o inversor central: a saída já é alternada.
 */
export const MODULE_ELECTRONICS_MODEL_VERSION =
  "PVBR Module Electronics 0.1";

export const MODULE_ELECTRONICS_LIMITATIONS = [
  "O ganho contra sombreamento parcial só aparece integralmente quando o Module Layout fornece irradiância por módulo; sem ele, a etapa remove mismatch e janela MPPT, mas o sombreamento continua avaliado pela aproximação vigente.",
  "Comunicação, consumo em repouso e desligamento por segurança dos dispositivos não são modelados.",
  "Otimizadores são tratados como conversores CC-CC ideais quanto à faixa de entrada: a janela de tensão por módulo é conferida, mas não há modelo de razão de conversão limitada.",
  "Microinversores são modelados por unidade e por módulo; topologias que atendem dois ou quatro módulos exigem cadastro específico.",
] as const;

export type ModuleElectronicsKind = "optimizer" | "microinverter";

export type ModuleElectronicsDevice = {
  kind: ModuleElectronicsKind;
  id: string;
  manufacturer: string;
  model: string;
  /** Potência CC máxima admitida na entrada, por módulo. */
  maxInputPowerW: number;
  /** Saída máxima: contínua no otimizador, alternada no microinversor. */
  maxOutputPowerW: number;
  nominalEfficiencyPercent: number;
  /** Curva de rendimento em fração da potência de entrada nominal. */
  efficiencyCurve?: InverterEfficiencyPoint[];
  /** Faixa de tensão de entrada aceita por módulo. */
  inputMinVoltageV?: number;
  inputMaxVoltageV?: number;
  /** Consumo próprio quando o módulo não produz, em watts. */
  nightConsumptionW?: number;
};

export type ModuleElectronicsValidation = {
  id: string;
  severity: "error" | "warning";
  message: string;
};

export type ModuleElectronicsConversion = {
  /** Potência entregue por módulo depois do rendimento e do recorte. */
  outputPowerW: number;
  /** Parcela descartada por exceder a saída máxima do dispositivo. */
  clippedPowerW: number;
  /** Parcela descartada por exceder a entrada máxima admitida. */
  inputLimitedPowerW: number;
  efficiency: number;
};

function normalizedCurve(device: ModuleElectronicsDevice) {
  const curve = device.efficiencyCurve;
  if (!Array.isArray(curve) || curve.length < 2) return null;
  const normalized = curve
    .map((point) => ({
      inputPowerFraction: Number(point.inputPowerFraction),
      efficiencyPercent: Number(point.efficiencyPercent),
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

function interpolatedEfficiency(
  curve: InverterEfficiencyPoint[],
  fraction: number,
) {
  if (fraction <= curve[0].inputPowerFraction) {
    return curve[0].efficiencyPercent / 100;
  }
  const last = curve[curve.length - 1];
  if (fraction >= last.inputPowerFraction) return last.efficiencyPercent / 100;
  for (let index = 1; index < curve.length; index += 1) {
    const right = curve[index];
    if (fraction <= right.inputPowerFraction) {
      const left = curve[index - 1];
      const span = right.inputPowerFraction - left.inputPowerFraction;
      const position = span > 0 ? (fraction - left.inputPowerFraction) / span : 0;
      return (
        (left.efficiencyPercent +
          (right.efficiencyPercent - left.efficiencyPercent) * position) /
        100
      );
    }
  }
  return last.efficiencyPercent / 100;
}

/**
 * Converte a potência de um módulo através do dispositivo. A ordem segue o
 * equipamento real: primeiro o limite de entrada, depois o rendimento, e por
 * último o recorte na saída.
 */
export function convertModulePower(
  device: ModuleElectronicsDevice,
  modulePowerW: number,
): ModuleElectronicsConversion {
  if (!Number.isFinite(modulePowerW) || modulePowerW <= 0) {
    return {
      outputPowerW: 0,
      clippedPowerW: 0,
      inputLimitedPowerW: 0,
      efficiency: 0,
    };
  }
  const admittedW = Math.min(modulePowerW, device.maxInputPowerW);
  const inputLimitedPowerW = modulePowerW - admittedW;
  const curve = normalizedCurve(device);
  const efficiency = curve
    ? interpolatedEfficiency(curve, admittedW / device.maxInputPowerW)
    : Math.min(1, Math.max(0.01, device.nominalEfficiencyPercent / 100));
  const convertedW = admittedW * efficiency;
  const outputPowerW = Math.min(convertedW, device.maxOutputPowerW);
  return {
    outputPowerW,
    clippedPowerW: convertedW - outputPowerW,
    inputLimitedPowerW,
    efficiency,
  };
}

export function validateModuleElectronics(
  device: ModuleElectronicsDevice,
  context: {
    modulePmaxW: number;
    moduleVmpV?: number;
    moduleVocV?: number;
    /** Presente quando há inversor central configurado. */
    hasCentralInverter: boolean;
  },
): ModuleElectronicsValidation[] {
  const issues: ModuleElectronicsValidation[] = [];
  if (!(device.maxInputPowerW > 0) || !(device.maxOutputPowerW > 0)) {
    issues.push({
      id: "electronics-power-missing",
      severity: "error",
      message:
        "O dispositivo precisa declarar potência máxima de entrada e de saída.",
    });
  }
  if (
    !(device.nominalEfficiencyPercent > 0) ||
    device.nominalEfficiencyPercent > 100
  ) {
    issues.push({
      id: "electronics-efficiency-invalid",
      severity: "error",
      message: "O rendimento nominal precisa estar entre 0 e 100%.",
    });
  }
  if (device.maxInputPowerW > 0 && context.modulePmaxW > device.maxInputPowerW) {
    issues.push({
      id: "electronics-module-oversized",
      severity: "warning",
      message: `O módulo de ${context.modulePmaxW} W excede a entrada máxima de ${device.maxInputPowerW} W; o excedente é descartado em cada hora de sol forte.`,
    });
  }
  if (
    device.inputMinVoltageV !== undefined &&
    context.moduleVmpV !== undefined &&
    context.moduleVmpV < device.inputMinVoltageV
  ) {
    issues.push({
      id: "electronics-voltage-low",
      severity: "error",
      message: `A tensão de máxima potência do módulo (${context.moduleVmpV} V) fica abaixo da entrada mínima do dispositivo (${device.inputMinVoltageV} V).`,
    });
  }
  if (
    device.inputMaxVoltageV !== undefined &&
    context.moduleVocV !== undefined &&
    context.moduleVocV > device.inputMaxVoltageV
  ) {
    issues.push({
      id: "electronics-voltage-high",
      severity: "error",
      message: `A tensão de circuito aberto do módulo (${context.moduleVocV} V) excede a entrada máxima do dispositivo (${device.inputMaxVoltageV} V).`,
    });
  }
  if (device.kind === "microinverter" && context.hasCentralInverter) {
    issues.push({
      id: "electronics-microinverter-with-inverter",
      severity: "warning",
      message:
        "Com microinversores a conversão termina no próprio módulo; o inversor central cadastrado não participa do cálculo.",
    });
  }
  if (device.kind === "optimizer" && !context.hasCentralInverter) {
    issues.push({
      id: "electronics-optimizer-without-inverter",
      severity: "error",
      message:
        "Otimizadores são conversores contínua-contínua e exigem um inversor central para fechar a conversão.",
    });
  }
  return issues;
}

/** Rótulo curto do modo, para relatório e diagrama de perdas. */
export function moduleElectronicsLabel(kind: ModuleElectronicsKind) {
  return kind === "optimizer"
    ? "Otimizadores de potência (CC-CC)"
    : "Microinversores (CC-CA)";
}
