/**
 * Modificador de ângulo de incidência (IAM): quanto da irradiância direta é
 * perdida por reflexão no vidro conforme o feixe se afasta da normal.
 *
 * Três modelos, como no PVsyst:
 *
 * - `ashrae`: correção empírica de um parâmetro. É o que o projeto usava e
 *   segue sendo o padrão, para que resultados anteriores não mudem sozinhos.
 * - `physical`: modelo de Fresnel com refração na interface ar-vidro e
 *   absorção no percurso pelo vidro (Bouguer). Tem base física e responde a
 *   índice de refração e espessura, permitindo representar vidro com
 *   tratamento antirreflexo.
 * - `user-table`: valores medidos pelo fabricante, interpolados. Quando existe
 *   ensaio, ele vence qualquer modelo.
 */
export const IAM_MODEL_VERSION = "PVBR IAM 0.1 · ASHRAE/Fresnel/tabela";

export type IamModel =
  | { kind: "ashrae"; b0: number }
  | {
      kind: "physical";
      /** Índice de refração do vidro; 1,526 é o valor usual. */
      refractiveIndex: number;
      /** Coeficiente de extinção do vidro, em 1/m; 4 para vidro claro. */
      extinctionCoefficientPerM: number;
      /** Espessura do vidro em metros; 2 mm é típico. */
      thicknessM: number;
    }
  | {
      kind: "user-table";
      /** Pares ângulo-valor medidos, de 0° a 90°. */
      points: { angleDeg: number; value: number }[];
    };

export const DEFAULT_IAM_MODEL: IamModel = { kind: "ashrae", b0: 0.05 };

/** Vidro claro sem tratamento, parâmetros usuais do modelo físico. */
export const DEFAULT_PHYSICAL_IAM: IamModel = {
  kind: "physical",
  refractiveIndex: 1.526,
  extinctionCoefficientPerM: 4,
  thicknessM: 0.002,
};

export type IamValidation = {
  id: string;
  severity: "error" | "warning";
  message: string;
};

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

function ashraeIam(cosIncidence: number, b0: number) {
  return cosIncidence > 0
    ? clamp(1 - b0 * (1 / cosIncidence - 1), 0, 1)
    : 0;
}

/**
 * Transmitância através de uma lâmina de vidro, por Fresnel mais Bouguer.
 *
 * A reflexão é a média das duas polarizações, e a absorção segue o caminho
 * refratado, que é mais longo que a espessura fora da normal.
 */
function glazingTransmittance(
  incidenceRad: number,
  refractiveIndex: number,
  extinctionCoefficientPerM: number,
  thicknessM: number,
) {
  const refractedRad = Math.asin(
    clamp(Math.sin(incidenceRad) / refractiveIndex, -1, 1),
  );
  const absorption = Math.exp(
    (-extinctionCoefficientPerM * thicknessM) / Math.cos(refractedRad),
  );
  // Na incidência normal as fórmulas de Fresnel degeneram; usa-se o limite.
  if (incidenceRad < 1e-6) {
    const reflectance =
      ((refractiveIndex - 1) / (refractiveIndex + 1)) ** 2;
    return absorption * (1 - reflectance);
  }
  const difference = refractedRad - incidenceRad;
  const sum = refractedRad + incidenceRad;
  const perpendicular =
    Math.sin(difference) ** 2 / Math.sin(sum) ** 2;
  const parallel = Math.tan(difference) ** 2 / Math.tan(sum) ** 2;
  return absorption * (1 - 0.5 * (perpendicular + parallel));
}

function physicalIam(
  cosIncidence: number,
  model: Extract<IamModel, { kind: "physical" }>,
) {
  if (cosIncidence <= 0) return 0;
  const incidenceRad = Math.acos(clamp(cosIncidence, -1, 1));
  const transmittance = glazingTransmittance(
    incidenceRad,
    model.refractiveIndex,
    model.extinctionCoefficientPerM,
    model.thicknessM,
  );
  const normalTransmittance = glazingTransmittance(
    0,
    model.refractiveIndex,
    model.extinctionCoefficientPerM,
    model.thicknessM,
  );
  return normalTransmittance > 0
    ? clamp(transmittance / normalTransmittance, 0, 1)
    : 0;
}

function tableIam(
  cosIncidence: number,
  points: { angleDeg: number; value: number }[],
) {
  if (cosIncidence <= 0) return 0;
  const angleDeg = (Math.acos(clamp(cosIncidence, -1, 1)) * 180) / Math.PI;
  const sorted = [...points].sort((left, right) => left.angleDeg - right.angleDeg);
  if (angleDeg <= sorted[0].angleDeg) return clamp(sorted[0].value, 0, 1);
  const last = sorted[sorted.length - 1];
  if (angleDeg >= last.angleDeg) return clamp(last.value, 0, 1);
  for (let index = 1; index < sorted.length; index += 1) {
    const right = sorted[index];
    if (angleDeg <= right.angleDeg) {
      const left = sorted[index - 1];
      const span = right.angleDeg - left.angleDeg;
      const position = span > 0 ? (angleDeg - left.angleDeg) / span : 0;
      return clamp(left.value + (right.value - left.value) * position, 0, 1);
    }
  }
  return clamp(last.value, 0, 1);
}

export function calculateIam(model: IamModel, cosIncidence: number) {
  if (!Number.isFinite(cosIncidence) || cosIncidence <= 0) return 0;
  switch (model.kind) {
    case "ashrae":
      return ashraeIam(cosIncidence, model.b0);
    case "physical":
      return physicalIam(cosIncidence, model);
    case "user-table":
      return tableIam(cosIncidence, model.points);
  }
}

export function validateIamModel(model: IamModel): IamValidation[] {
  const issues: IamValidation[] = [];
  if (model.kind === "ashrae") {
    if (!(model.b0 >= 0) || model.b0 > 1) {
      issues.push({
        id: "iam-b0-range",
        severity: "error",
        message: "O parâmetro b0 do ASHRAE precisa estar entre 0 e 1.",
      });
    }
    return issues;
  }
  if (model.kind === "physical") {
    if (!(model.refractiveIndex > 1) || model.refractiveIndex > 2.5) {
      issues.push({
        id: "iam-refractive-index",
        severity: "error",
        message:
          "O índice de refração do vidro precisa estar entre 1 e 2,5; o valor usual é 1,526.",
      });
    }
    if (!(model.thicknessM > 0) || model.thicknessM > 0.02) {
      issues.push({
        id: "iam-thickness",
        severity: "error",
        message:
          "A espessura do vidro precisa ser positiva e até 20 mm.",
      });
    }
    if (!(model.extinctionCoefficientPerM >= 0)) {
      issues.push({
        id: "iam-extinction",
        severity: "error",
        message: "O coeficiente de extinção não pode ser negativo.",
      });
    }
    return issues;
  }
  const points = model.points;
  if (!Array.isArray(points) || points.length < 2) {
    issues.push({
      id: "iam-table-too-short",
      severity: "error",
      message: "A tabela do fabricante precisa de ao menos dois pontos.",
    });
    return issues;
  }
  const sorted = [...points].sort((left, right) => left.angleDeg - right.angleDeg);
  if (
    sorted.some(
      (point, index) =>
        !Number.isFinite(point.angleDeg) ||
        point.angleDeg < 0 ||
        point.angleDeg > 90 ||
        !Number.isFinite(point.value) ||
        point.value < 0 ||
        point.value > 1 ||
        (index > 0 && point.angleDeg === sorted[index - 1].angleDeg),
    )
  ) {
    issues.push({
      id: "iam-table-invalid",
      severity: "error",
      message:
        "Os pontos da tabela precisam ter ângulos distintos entre 0° e 90° e valores entre 0 e 1.",
    });
  }
  if (sorted[0].angleDeg > 0) {
    issues.push({
      id: "iam-table-missing-normal",
      severity: "warning",
      message:
        "A tabela não começa em 0°; o valor do primeiro ângulo será estendido até a incidência normal.",
    });
  }
  // Fisicamente o IAM não cresce com o ângulo; ensaios com ruído podem violar.
  for (let index = 1; index < sorted.length; index += 1) {
    if (sorted[index].value > sorted[index - 1].value + 1e-9) {
      issues.push({
        id: "iam-table-not-monotonic",
        severity: "warning",
        message: `A tabela cresce entre ${sorted[index - 1].angleDeg}° e ${sorted[index].angleDeg}°; o IAM normalmente decresce com o ângulo. Confirme o ensaio.`,
      });
      break;
    }
  }
  return issues;
}

export function iamModelLabel(model: IamModel) {
  switch (model.kind) {
    case "ashrae":
      return `ASHRAE (b0 = ${model.b0})`;
    case "physical":
      return `Fresnel físico (n = ${model.refractiveIndex}, ${(model.thicknessM * 1000).toFixed(1)} mm)`;
    case "user-table":
      return `Tabela do fabricante (${model.points.length} pontos)`;
  }
}
