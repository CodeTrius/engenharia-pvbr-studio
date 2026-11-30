export type HorizonPoint = {
  azimuthDeg: number;
  elevationDeg: number;
};

export type HorizonCsvParseResult = {
  points: HorizonPoint[] | null;
  errors: string[];
  warnings: string[];
};

function finiteNumber(value: string) {
  const parsed = Number(value.trim().replace(",", "."));
  return Number.isFinite(parsed) ? parsed : null;
}

function compassAzimuth(value: number) {
  return ((value % 360) + 360) % 360;
}

export function pvsystAzimuthToCompass(azimuthDeg: number) {
  return compassAzimuth(-azimuthDeg);
}

export function canonicalHorizonProfile(points: HorizonPoint[]) {
  const normalized = points
    .map((point) => ({
      azimuthDeg: Number(compassAzimuth(point.azimuthDeg).toFixed(6)),
      elevationDeg: Number(point.elevationDeg.toFixed(6)),
    }))
    .sort((first, second) => first.azimuthDeg - second.azimuthDeg);
  return normalized.every((point) => point.elevationDeg <= 0) ? [] : normalized;
}

export function interpolateHorizonElevation(
  points: HorizonPoint[],
  azimuthDeg: number,
) {
  if (points.length === 0) return 0;
  const sorted = points
    .map((point) => ({
      azimuthDeg: compassAzimuth(point.azimuthDeg),
      elevationDeg: point.elevationDeg,
    }))
    .sort((first, second) => first.azimuthDeg - second.azimuthDeg);
  if (sorted.length === 1) return sorted[0].elevationDeg;

  const target = compassAzimuth(azimuthDeg);
  const rightIndex = sorted.findIndex((point) => point.azimuthDeg >= target);
  const right = rightIndex === -1 ? sorted[0] : sorted[rightIndex];
  const left =
    rightIndex <= 0 ? sorted[sorted.length - 1] : sorted[rightIndex - 1];
  const leftAzimuth =
    rightIndex === 0 ? left.azimuthDeg - 360 : left.azimuthDeg;
  const rightAzimuth =
    rightIndex === -1 ? right.azimuthDeg + 360 : right.azimuthDeg;
  if (Math.abs(rightAzimuth - leftAzimuth) < 1e-9) {
    return right.elevationDeg;
  }
  const fraction =
    (target - leftAzimuth) / (rightAzimuth - leftAzimuth);
  return (
    left.elevationDeg +
    (right.elevationDeg - left.elevationDeg) * fraction
  );
}

export function validateHorizonProfile(points: HorizonPoint[]) {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (points.length === 1) {
    errors.push("O horizonte precisa de pelo menos dois pontos ou deve ficar vazio.");
  }
  if (points.length > 720) {
    errors.push("O horizonte aceita no máximo 720 pontos.");
  }
  const seen = new Map<number, number>();
  for (const point of points) {
    if (
      !Number.isFinite(point.azimuthDeg) ||
      !Number.isFinite(point.elevationDeg)
    ) {
      errors.push("Todos os pontos do horizonte devem ser numéricos.");
      continue;
    }
    if (point.azimuthDeg < 0 || point.azimuthDeg >= 360) {
      errors.push("Os azimutes do horizonte devem permanecer entre 0° e 359,999°.");
    }
    if (point.elevationDeg < 0 || point.elevationDeg >= 90) {
      errors.push("As elevações do horizonte devem permanecer entre 0° e 89,999°.");
    }
    const key = Number(point.azimuthDeg.toFixed(6));
    if (seen.has(key)) {
      errors.push(`O horizonte possui azimute duplicado em ${key}°.`);
    }
    seen.set(key, point.elevationDeg);
  }
  const sorted = [...points].sort(
    (first, second) => first.azimuthDeg - second.azimuthDeg,
  );
  if (sorted.some((point) => point.elevationDeg > 60)) {
    warnings.push("O horizonte supera 60°; confirme se o obstáculo é realmente distante.");
  }
  if (sorted.length >= 2) {
    const gaps = sorted.map((point, index) => {
      const next = sorted[(index + 1) % sorted.length];
      return index === sorted.length - 1
        ? next.azimuthDeg + 360 - point.azimuthDeg
        : next.azimuthDeg - point.azimuthDeg;
    });
    if (Math.max(...gaps) > 60) {
      warnings.push("Há intervalo azimutal acima de 60°; a interpolação pode ocultar detalhes do horizonte.");
    }
  }
  return {
    errors: [...new Set(errors)],
    warnings: [...new Set(warnings)],
  };
}

export function parseHorizonCsv(
  contents: string,
  options?: { pvsystAzimuth?: boolean },
): HorizonCsvParseResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const rawLines = contents
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((line, index) => ({
      line: line.trim(),
      lineNumber: index + 1,
    }))
    .filter(({ line }) => line && !line.startsWith("#"));
  const points: HorizonPoint[] = [];

  for (const { line, lineNumber } of rawLines) {
    const values = line.includes(";")
      ? line.split(";")
      : line.includes("\t")
        ? line.split("\t")
        : line.includes(" ")
          ? line.split(/\s+/)
          : line.split(",");
    if (/[a-zá-ú]/i.test(line)) continue;
    if (values.length < 2) {
      if (errors.length < 6) errors.push(`Linha ${lineNumber}: informe azimute e elevação.`);
      continue;
    }
    const rawAzimuth = finiteNumber(values[0]);
    const elevationDeg = finiteNumber(values[1]);
    if (rawAzimuth === null || elevationDeg === null) {
      if (errors.length < 6) errors.push(`Linha ${lineNumber}: ponto não numérico.`);
      continue;
    }
    points.push({
      azimuthDeg: options?.pvsystAzimuth
        ? pvsystAzimuthToCompass(rawAzimuth)
        : compassAzimuth(rawAzimuth),
      elevationDeg,
    });
  }

  if (points.length === 0) {
    errors.push("O arquivo não contém pontos numéricos de horizonte.");
  }

  const validation = validateHorizonProfile(points);
  errors.push(...validation.errors);
  warnings.push(...validation.warnings);
  if (options?.pvsystAzimuth) {
    warnings.push("Azimutes convertidos da convenção PVsyst para 0° norte e 90° leste.");
  }
  return {
    points: errors.length
      ? null
      : points.sort((first, second) => first.azimuthDeg - second.azimuthDeg),
    errors: [...new Set(errors)],
    warnings: [...new Set(warnings)],
  };
}
