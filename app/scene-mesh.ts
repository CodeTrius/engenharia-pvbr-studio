import type { SceneMeshObstacle, SceneVector3 } from "./shading.ts";

export const SCENE_MESH_PARSER_VERSION = "PVBR OBJ 0.1";

export type SceneMeshParseResult = {
  obstacle: SceneMeshObstacle | null;
  errors: string[];
  warnings: string[];
};

function checksum(value: string) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

export function parseWavefrontObj(
  text: string,
  options: { label?: string; id?: string; eastM?: number; northM?: number } = {},
): SceneMeshParseResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const vertices: SceneVector3[] = [];
  const triangles: Array<[number, number, number]> = [];
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex].trim();
    if (!line || line.startsWith("#") || /^(o|g|s|usemtl|mtllib|vn|vt)\s/.test(line)) continue;
    const cells = line.split(/\s+/);
    if (cells[0] === "v") {
      if (cells.length < 4) {
        errors.push(`Linha ${lineIndex + 1}: vértice OBJ incompleto.`);
        continue;
      }
      const [x, y, z] = cells.slice(1, 4).map(Number);
      if (![x, y, z].every(Number.isFinite)) errors.push(`Linha ${lineIndex + 1}: vértice OBJ não finito.`);
      else vertices.push({ x, y, z });
      continue;
    }
    if (cells[0] === "f") {
      const indexes = cells.slice(1).map((cell) => {
        const raw = Number(cell.split("/")[0]);
        return raw < 0 ? vertices.length + raw : raw - 1;
      });
      if (indexes.length < 3 || indexes.some((index) => !Number.isInteger(index) || index < 0 || index >= vertices.length)) {
        errors.push(`Linha ${lineIndex + 1}: face OBJ inválida.`);
        continue;
      }
      for (let corner = 1; corner < indexes.length - 1; corner += 1) triangles.push([indexes[0], indexes[corner], indexes[corner + 1]]);
      continue;
    }
    warnings.push(`Linha ${lineIndex + 1}: comando OBJ “${cells[0]}” ignorado.`);
  }
  if (vertices.length < 3) errors.push("A malha OBJ precisa de pelo menos três vértices.");
  if (!triangles.length) errors.push("A malha OBJ precisa de ao menos uma face.");
  if (vertices.length > 10_000 || triangles.length > 20_000) errors.push("A malha excede 10.000 vértices ou 20.000 faces.");
  if (errors.length) return { obstacle: null, errors, warnings };
  const minimum = vertices.reduce((bounds, vertex) => ({ x: Math.min(bounds.x, vertex.x), y: Math.min(bounds.y, vertex.y), z: Math.min(bounds.z, vertex.z) }), { x: Infinity, y: Infinity, z: Infinity });
  const maximum = vertices.reduce((bounds, vertex) => ({ x: Math.max(bounds.x, vertex.x), y: Math.max(bounds.y, vertex.y), z: Math.max(bounds.z, vertex.z) }), { x: -Infinity, y: -Infinity, z: -Infinity });
  const centerX = (minimum.x + maximum.x) / 2;
  const centerY = (minimum.y + maximum.y) / 2;
  const normalized = vertices.map((vertex) => ({ x: vertex.x - centerX, y: vertex.y - centerY, z: vertex.z - minimum.z }));
  const label = options.label?.trim() || "Malha OBJ";
  const obstacle: SceneMeshObstacle = {
    id: options.id ?? `mesh-${checksum(text).slice(-8)}`,
    name: label.replace(/\.obj$/i, ""),
    kind: "mesh",
    xM: options.eastM ?? centerX,
    yM: options.northM ?? centerY,
    heightM: maximum.z - minimum.z,
    vertices: normalized,
    triangles,
    rotationDeg: 0,
    sourceLabel: label,
    sourceChecksum: checksum(text),
  };
  if (minimum.z < -1e-6) warnings.push("A malha continha cotas negativas; o menor z foi normalizado para a base local.");
  return { obstacle, errors, warnings };
}
