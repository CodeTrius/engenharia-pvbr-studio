import Delaunator from "delaunator";

export const TERRAIN_MODEL_VERSION = "PVBR Terrain 0.2";

export type TerrainVertex = {
  eastM: number;
  northM: number;
  elevationM: number;
};

export type TerrainTriangle = [number, number, number];

export type SceneTerrain =
  | { kind: "flat"; elevationM: number }
  | {
      kind: "triangulated";
      vertices: TerrainVertex[];
      triangles: TerrainTriangle[];
      sourceLabel?: string;
      sourceChecksum?: string;
    };

export type TerrainValidation = {
  id: string;
  severity: "error" | "warning";
  message: string;
};

export type TerrainParseResult = {
  terrain: SceneTerrain | null;
  errors: string[];
  warnings: string[];
};

export type TerrainKmlAnchor = {
  latitude: number;
  longitude: number;
};

const EPSILON = 1e-9;
export const MAX_TERRAIN_VERTICES = 20_000;
export const MAX_TERRAIN_TRIANGLES = 40_000;
const terrainElevationCache = new WeakMap<
  Extract<SceneTerrain, { kind: "triangulated" }>,
  Map<string, number | null>
>();

function finite(value: unknown, fallback = 0) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function checksum(value: string) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

function parseNumber(value: string) {
  const cleaned = value.trim().replace(/\s/g, "");
  if (!cleaned) return null;
  const normalized = cleaned.includes(",") && cleaned.includes(".")
    ? cleaned.lastIndexOf(",") > cleaned.lastIndexOf(".")
      ? cleaned.replace(/\./g, "").replace(",", ".")
      : cleaned.replace(/,/g, "")
    : cleaned.replace(",", ".");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function split(line: string, delimiter: string) {
  return line.split(delimiter).map((cell) => cell.trim());
}

function normalizeHeader(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_");
}

function terrainBounds(vertices: TerrainVertex[]) {
  return vertices.reduce(
    (bounds, vertex) => ({
      minEast: Math.min(bounds.minEast, vertex.eastM),
      maxEast: Math.max(bounds.maxEast, vertex.eastM),
      minNorth: Math.min(bounds.minNorth, vertex.northM),
      maxNorth: Math.max(bounds.maxNorth, vertex.northM),
      minElevation: Math.min(bounds.minElevation, vertex.elevationM),
      maxElevation: Math.max(bounds.maxElevation, vertex.elevationM),
    }),
    { minEast: Infinity, maxEast: -Infinity, minNorth: Infinity, maxNorth: -Infinity, minElevation: Infinity, maxElevation: -Infinity },
  );
}

export function normalizeSceneTerrain(input: unknown): SceneTerrain {
  if (!input || typeof input !== "object") return { kind: "flat", elevationM: 0 };
  const source = input as Partial<SceneTerrain> & Record<string, unknown>;
  if (source.kind !== "triangulated") {
    return { kind: "flat", elevationM: finite(source.elevationM, 0) };
  }
  const rawVertices = Array.isArray(source.vertices) ? source.vertices : [];
  const vertices = rawVertices.slice(0, MAX_TERRAIN_VERTICES).map((value) => {
    const vertex = value && typeof value === "object" ? value as Record<string, unknown> : {};
    return { eastM: finite(vertex.eastM), northM: finite(vertex.northM), elevationM: finite(vertex.elevationM) };
  });
  const rawTriangles = Array.isArray(source.triangles) ? source.triangles : [];
  const triangles = rawTriangles.slice(0, MAX_TERRAIN_TRIANGLES).flatMap((value) => {
    if (!Array.isArray(value) || value.length !== 3) return [];
    return [[Math.round(finite(value[0], -1)), Math.round(finite(value[1], -1)), Math.round(finite(value[2], -1))] as TerrainTriangle];
  });
  return {
    kind: "triangulated",
    vertices,
    triangles,
    ...(typeof source.sourceLabel === "string" ? { sourceLabel: source.sourceLabel } : {}),
    ...(typeof source.sourceChecksum === "string" ? { sourceChecksum: source.sourceChecksum } : {}),
  };
}

export function validateSceneTerrain(terrain: SceneTerrain): TerrainValidation[] {
  const issues: TerrainValidation[] = [];
  if (terrain.kind === "flat") {
    if (!Number.isFinite(terrain.elevationM) || Math.abs(terrain.elevationM) > 10_000) {
      issues.push({ id: "flat-elevation", severity: "error", message: "A cota do terreno plano deve ser finita e ficar entre -10.000 m e 10.000 m." });
    }
    return issues;
  }
  if (terrain.vertices.length < 3) issues.push({ id: "terrain-vertices", severity: "error", message: "O terreno triangulado precisa de pelo menos três vértices." });
  if (!terrain.triangles.length) issues.push({ id: "terrain-triangles", severity: "error", message: "O terreno triangulado precisa de ao menos uma face." });
  if (terrain.vertices.length > MAX_TERRAIN_VERTICES || terrain.triangles.length > MAX_TERRAIN_TRIANGLES) {
    issues.push({ id: "terrain-limit", severity: "error", message: `O terreno excede o limite de ${MAX_TERRAIN_VERTICES.toLocaleString("pt-BR")} vértices ou ${MAX_TERRAIN_TRIANGLES.toLocaleString("pt-BR")} faces.` });
  }
  terrain.vertices.forEach((vertex, index) => {
    if (![vertex.eastM, vertex.northM, vertex.elevationM].every(Number.isFinite)) {
      issues.push({ id: `terrain-vertex-${index}`, severity: "error", message: `O vértice ${index + 1} contém coordenada não finita.` });
    }
  });
  const used = new Set<string>();
  terrain.triangles.forEach((triangle, index) => {
    if (triangle.some((vertex) => !Number.isInteger(vertex) || vertex < 0 || vertex >= terrain.vertices.length) || new Set(triangle).size !== 3) {
      issues.push({ id: `terrain-triangle-${index}`, severity: "error", message: `A face ${index + 1} referencia vértices inválidos.` });
      return;
    }
    const key = [...triangle].sort((a, b) => a - b).join("-");
    if (used.has(key)) issues.push({ id: `terrain-triangle-duplicate-${index}`, severity: "warning", message: `A face ${index + 1} está duplicada.` });
    used.add(key);
    const [first, second, third] = triangle.map((vertex) => terrain.vertices[vertex]);
    const twiceArea = Math.abs((second.eastM - first.eastM) * (third.northM - first.northM) - (third.eastM - first.eastM) * (second.northM - first.northM));
    if (twiceArea <= EPSILON) issues.push({ id: `terrain-triangle-degenerate-${index}`, severity: "error", message: `A face ${index + 1} é degenerada na projeção horizontal.` });
  });
  if (terrain.vertices.length) {
    const bounds = terrainBounds(terrain.vertices);
    if (bounds.maxElevation - bounds.minElevation > 2_000) issues.push({ id: "terrain-relief", severity: "warning", message: "O relevo supera 2.000 m; confirme unidades e sistema de coordenadas local ENU." });
  }
  return issues;
}

function pointInTriangle(eastM: number, northM: number, a: TerrainVertex, b: TerrainVertex, c: TerrainVertex) {
  const denominator = (b.northM - c.northM) * (a.eastM - c.eastM) + (c.eastM - b.eastM) * (a.northM - c.northM);
  if (Math.abs(denominator) <= EPSILON) return null;
  const first = ((b.northM - c.northM) * (eastM - c.eastM) + (c.eastM - b.eastM) * (northM - c.northM)) / denominator;
  const second = ((c.northM - a.northM) * (eastM - c.eastM) + (a.eastM - c.eastM) * (northM - c.northM)) / denominator;
  const third = 1 - first - second;
  return first >= -EPSILON && second >= -EPSILON && third >= -EPSILON ? [first, second, third] as const : null;
}

export function terrainElevationAt(terrain: SceneTerrain, eastM: number, northM: number): number | null {
  if (terrain.kind === "flat") return terrain.elevationM;
  const cache = terrainElevationCache.get(terrain) ?? new Map<string, number | null>();
  if (!terrainElevationCache.has(terrain)) terrainElevationCache.set(terrain, cache);
  const cacheKey = `${eastM}\u0000${northM}`;
  if (cache.has(cacheKey)) return cache.get(cacheKey) ?? null;
  for (const [firstIndex, secondIndex, thirdIndex] of terrain.triangles) {
    const first = terrain.vertices[firstIndex];
    const second = terrain.vertices[secondIndex];
    const third = terrain.vertices[thirdIndex];
    if (!first || !second || !third) continue;
    const weights = pointInTriangle(eastM, northM, first, second, third);
    if (!weights) continue;
    const elevation =
      first.elevationM * weights[0] +
      second.elevationM * weights[1] +
      third.elevationM * weights[2];
    cache.set(cacheKey, elevation);
    return elevation;
  }
  cache.set(cacheKey, null);
  return null;
}

/**
 * Calcula a declividade transversal local na convenção pvlib/NREL: positiva
 * quando o terreno desce para a direita de quem olha no azimute do eixo.
 * Os centros devem vir ordenados da direita (+facing) para a esquerda.
 */
export function terrainCrossAxisTiltsDeg(
  terrain: SceneTerrain,
  rowCenters: { eastM: number; northM: number }[],
  rowPitchM: number,
  fallbackTiltDeg = 0,
) {
  const fallback = Number.isFinite(fallbackTiltDeg)
    ? Math.max(-45, Math.min(45, fallbackTiltDeg))
    : 0;
  if (
    terrain.kind !== "triangulated" ||
    rowCenters.length < 2 ||
    !Number.isFinite(rowPitchM) ||
    rowPitchM <= 0
  ) {
    return rowCenters.map(() => fallback);
  }

  const elevations = rowCenters.map((center) =>
    terrainElevationAt(terrain, center.eastM, center.northM),
  );
  return elevations.map((current, rowIndex) => {
    let riseFromRightM: number | null = null;
    let horizontalDistanceM = rowPitchM;
    if (rowIndex === 0) {
      const left = elevations[1];
      if (current !== null && left !== null) riseFromRightM = left - current;
    } else if (rowIndex === elevations.length - 1) {
      const right = elevations[rowIndex - 1];
      if (current !== null && right !== null) riseFromRightM = current - right;
    } else {
      const right = elevations[rowIndex - 1];
      const left = elevations[rowIndex + 1];
      horizontalDistanceM = rowPitchM * 2;
      if (right !== null && left !== null) riseFromRightM = left - right;
    }
    if (riseFromRightM === null) return fallback;
    const tiltDeg = Math.atan2(riseFromRightM, horizontalDistanceM) * (180 / Math.PI);
    return Math.max(-45, Math.min(45, tiltDeg));
  });
}

export function canonicalSceneTerrain(terrain: SceneTerrain): SceneTerrain {
  const round = (value: number) => Math.round(value * 1e4) / 1e4;
  if (terrain.kind === "flat") return { kind: "flat", elevationM: round(terrain.elevationM) };
  const remapped = terrain.vertices.map((vertex, originalIndex) => ({ originalIndex, vertex: { eastM: round(vertex.eastM), northM: round(vertex.northM), elevationM: round(vertex.elevationM) } }))
    .sort((first, second) => first.vertex.eastM - second.vertex.eastM || first.vertex.northM - second.vertex.northM || first.vertex.elevationM - second.vertex.elevationM);
  const indexMap = new Map(remapped.map((entry, index) => [entry.originalIndex, index]));
  const triangles = terrain.triangles.map((triangle) => triangle.map((index) => indexMap.get(index) ?? -1).sort((a, b) => a - b) as TerrainTriangle)
    .sort((first, second) => first[0] - second[0] || first[1] - second[1] || first[2] - second[2]);
  return { kind: "triangulated", vertices: remapped.map((entry) => entry.vertex), triangles };
}

export function terrainFingerprint(terrain: SceneTerrain) {
  return checksum(JSON.stringify(canonicalSceneTerrain(terrain)));
}

export function parseTerrainKml(
  text: string,
  label = "terreno.kml",
  anchor?: TerrainKmlAnchor,
): TerrainParseResult {
  const warnings: string[] = [];
  if (
    !anchor ||
    !Number.isFinite(anchor.latitude) ||
    !Number.isFinite(anchor.longitude) ||
    Math.abs(anchor.latitude) > 90 ||
    Math.abs(anchor.longitude) > 180
  ) {
    return {
      terrain: null,
      errors: ["Defina uma latitude e longitude válidas no projeto antes de importar terreno KML."],
      warnings,
    };
  }

  const coordinatesRegex = /<coordinates>\s*([\s\S]*?)\s*<\/coordinates>/gi;
  let match;
  let coordinateBlockCount = 0;
  const rawPoints: { lon: number; lat: number; elevationM: number }[] = [];

  while ((match = coordinatesRegex.exec(text)) !== null) {
    coordinateBlockCount += 1;
    const block = match[1].trim();
    const pairs = block.split(/\s+/);
    for (const pair of pairs) {
      if (!pair) continue;
      const parts = pair.split(",");
      if (parts.length >= 2) {
        const lon = Number(parts[0]);
        const lat = Number(parts[1]);
        const elevationM = parts.length >= 3 ? Number(parts[2]) : 0;
        if (Number.isFinite(lon) && Number.isFinite(lat) && Number.isFinite(elevationM)) {
          rawPoints.push({ lon, lat, elevationM });
        }
      }
    }
  }

  if (!rawPoints.length) {
    return { terrain: null, errors: ["Nenhuma coordenada (longitude, latitude, elevação) encontrada no KML."], warnings };
  }

  if (coordinateBlockCount > 1) {
    warnings.push(
      `O KML contém ${coordinateBlockCount} blocos de coordenadas; o TIN une os pontos e não preserva contornos, furos ou superfícies desconectadas.`,
    );
  }

  const earthRadiusM = 6_371_000;
  const anchorLatitudeRad = (anchor.latitude * Math.PI) / 180;
  const points: TerrainVertex[] = rawPoints.map((point) => {
    const deltaLatitudeRad = ((point.lat - anchor.latitude) * Math.PI) / 180;
    const deltaLongitudeRad = ((point.lon - anchor.longitude) * Math.PI) / 180;
    return {
      eastM: deltaLongitudeRad * Math.cos(anchorLatitudeRad) * earthRadiusM,
      northM: deltaLatitudeRad * earthRadiusM,
      elevationM: point.elevationM,
    };
  });

  const maximumDistanceM = points.reduce(
    (maximum, point) => Math.max(maximum, Math.hypot(point.eastM, point.northM)),
    0,
  );
  if (maximumDistanceM > 100_000) {
    return {
      terrain: null,
      errors: ["O KML se estende por mais de 100 km da coordenada do projeto. Confirme o local e o arquivo."],
      warnings,
    };
  }
  if (maximumDistanceM > 20_000) {
    warnings.push(
      "O KML se estende por mais de 20 km; a projeção ENU local é apenas uma aproximação nessa escala.",
    );
  }

  const parsed = buildTerrainFromPoints(points, label, text);
  if (parsed.terrain && terrainElevationAt(parsed.terrain, 0, 0) === null) {
    return {
      terrain: null,
      errors: ["A superfície KML não cobre a coordenada de origem do projeto. Confirme a geolocalização ou amplie o levantamento."],
      warnings: parsed.warnings,
    };
  }
  return parsed;
}

/**
 * Triangulação de Delaunay sobre pontos de terreno, com aglutinação de
 * coordenadas coincidentes. Exportada para que `scene-lidar.ts` reaproveite a
 * mesma malha em vez de montar a sua: duas triangulações do mesmo dado
 * divergiriam na primeira correção.
 */
export function buildTerrainFromPoints(points: TerrainVertex[], label: string, text: string): TerrainParseResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  // Remove duplicate points (Delaunator fails with exact duplicates)
  const key = (eastM: number, northM: number) => `${Math.round(eastM * 1000)}_${Math.round(northM * 1000)}`;
  const pointMap = new Map<string, TerrainVertex>();
  for (const point of points) {
    const pointKey = key(point.eastM, point.northM);
    if (pointMap.has(pointKey)) {
      warnings.push(`Coordenada próxima sobreposta aglutinada: E=${point.eastM.toFixed(1)}, N=${point.northM.toFixed(1)}.`);
    }
    pointMap.set(pointKey, point);
  }
  const vertices = Array.from(pointMap.values());
  if (vertices.length < 3) {
    return { terrain: null, errors: ["São necessários pelo menos 3 pontos únicos para formar um terreno triangulado."], warnings };
  }
  if (vertices.length > MAX_TERRAIN_VERTICES) {
    return {
      terrain: null,
      errors: [`O terreno excede o limite de ${MAX_TERRAIN_VERTICES.toLocaleString("pt-BR")} vértices.`],
      warnings,
    };
  }

  let triangleIndices: Uint32Array;
  try {
    triangleIndices = Delaunator.from(
      vertices,
      (vertex: TerrainVertex) => vertex.eastM,
      (vertex: TerrainVertex) => vertex.northM,
    ).triangles;
  } catch {
    return { terrain: null, errors: ["Falha na triangulação de Delaunay. Os pontos podem ser colineares."], warnings };
  }

  const triangles: TerrainTriangle[] = [];
  for (let index = 0; index < triangleIndices.length; index += 3) {
    triangles.push([
      triangleIndices[index],
      triangleIndices[index + 1],
      triangleIndices[index + 2],
    ]);
  }

  const terrain: SceneTerrain = { kind: "triangulated", vertices, triangles, sourceLabel: label, sourceChecksum: checksum(text) };
  const validations = validateSceneTerrain(terrain);
  errors.push(...validations.filter((issue) => issue.severity === "error").map((issue) => issue.message));
  warnings.push(...validations.filter((issue) => issue.severity === "warning").map((issue) => issue.message));
  return { terrain: errors.length ? null : terrain, errors, warnings };
}

export function parseTerrainCsv(text: string, label = "terreno.csv"): TerrainParseResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
  if (!lines.length) return { terrain: null, errors: ["O arquivo de terreno está vazio."], warnings };
  const delimiter = [";", "\t", ","].map((candidate) => ({ candidate, count: lines.slice(0, 20).reduce((sum, line) => sum + split(line, candidate).length - 1, 0) })).sort((a, b) => b.count - a.count)[0].candidate;
  let headerIndex = -1;
  let indexes: { east: number; north: number; elevation: number } | null = null;
  for (let index = 0; index < Math.min(30, lines.length); index += 1) {
    const headers = split(lines[index], delimiter).map(normalizeHeader);
    const east = headers.findIndex((header) => ["east", "easting", "x", "leste"].includes(header));
    const north = headers.findIndex((header) => ["north", "northing", "y", "norte"].includes(header));
    const elevation = headers.findIndex((header) => ["elevation", "elevation_m", "z", "cota", "altitude"].includes(header));
    if (east >= 0 && north >= 0 && elevation >= 0) {
      headerIndex = index;
      indexes = { east, north, elevation };
      break;
    }
  }
  if (!indexes) return { terrain: null, errors: ["Não encontrei cabeçalho East/North/Elevation (ou X/Y/Z)."], warnings };
  const points: TerrainVertex[] = [];
  for (let index = headerIndex + 1; index < lines.length; index += 1) {
    const cells = split(lines[index], delimiter);
    const eastM = parseNumber(cells[indexes.east] ?? "");
    const northM = parseNumber(cells[indexes.north] ?? "");
    const elevationM = parseNumber(cells[indexes.elevation] ?? "");
    if (eastM === null || northM === null || elevationM === null) {
      errors.push(`Linha ${index + 1}: coordenada inválida.`);
      continue;
    }
    points.push({ eastM, northM, elevationM });
  }
  if (errors.length) return { terrain: null, errors, warnings };

  return buildTerrainFromPoints(points, label, text);
}
