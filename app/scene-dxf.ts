import type { SceneMeshObstacle, SceneVector3 } from "./shading.ts";

/**
 * Importação de cena a partir de DXF ASCII.
 *
 * O DXF entra como MALHA, reaproveitando o mesmo obstáculo triangular que o
 * OBJ já usa. Assim a física do sombreamento é exatamente a mesma: nenhum
 * segundo caminho de oclusão que possa divergir do primeiro.
 *
 * A UNIDADE é o risco central deste formato. Um arquivo em milímetros lido
 * como metros produz um prédio mil vezes maior, e a simulação vai rodar sem
 * reclamar de nada — devolvendo sombra o ano inteiro. O DXF declara a unidade
 * em `$INSUNITS`, mas muitos arquivos saem com 0 (sem unidade). Quando não há
 * declaração, este parser RECUSA em vez de supor metros.
 *
 * O que é lido:
 *  - `3DFACE`: vira triângulo direto (o quarto vértice repetido é ignorado).
 *  - `LWPOLYLINE` e `POLYLINE` fechadas com espessura: extrudadas para cima,
 *    que é como plantas de implantação costumam representar edificações.
 *
 * O que NÃO é lido: blocos (`INSERT`), sólidos 3D paramétricos, superfícies
 * NURBS, camadas congeladas e materiais. Um DXF com a geometria dentro de
 * blocos chega aqui vazio, e o erro diz isso em vez de devolver cena em branco.
 */
export const SCENE_DXF_PARSER_VERSION = "PVBR DXF 0.1";

/** Códigos de `$INSUNITS` que sabemos converter, em metros por unidade. */
const INSUNITS_TO_METRES: Record<number, { factor: number; label: string }> = {
  1: { factor: 0.0254, label: "polegadas" },
  2: { factor: 0.3048, label: "pés" },
  4: { factor: 0.001, label: "milímetros" },
  5: { factor: 0.01, label: "centímetros" },
  6: { factor: 1, label: "metros" },
  7: { factor: 1000, label: "quilômetros" },
  10: { factor: 0.9144, label: "jardas" },
  14: { factor: 0.1, label: "decímetros" },
};

export type DxfUnit = "mm" | "cm" | "m" | "in" | "ft";

const DECLARED_UNIT_FACTOR: Record<DxfUnit, number> = {
  mm: 0.001,
  cm: 0.01,
  m: 1,
  in: 0.0254,
  ft: 0.3048,
};

export type DxfImportError = {
  code:
    | "not-dxf"
    | "unknown-unit"
    | "no-geometry"
    | "too-large"
    | "degenerate";
  message: string;
};

export type DxfImportResult = {
  version: typeof SCENE_DXF_PARSER_VERSION;
  obstacle: SceneMeshObstacle;
  /** Unidade efetivamente aplicada e de onde veio. */
  unit: { label: string; metresPerUnit: number; source: "file" | "declared" };
  entityCounts: { faces: number; extrudedPolylines: number; ignored: number };
  warnings: string[];
};

type Pair = { code: number; value: string };

function checksum(value: string) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

/** O DXF ASCII é uma sequência de pares código/valor, um por linha. */
function readPairs(text: string): Pair[] {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const pairs: Pair[] = [];
  for (let index = 0; index + 1 < lines.length; index += 2) {
    const code = Number(lines[index].trim());
    if (!Number.isInteger(code)) continue;
    pairs.push({ code, value: lines[index + 1] ?? "" });
  }
  return pairs;
}

function readInsUnits(pairs: Pair[]): number | null {
  for (let index = 0; index < pairs.length - 1; index += 1) {
    if (pairs[index].code === 9 && pairs[index].value.trim() === "$INSUNITS") {
      const value = Number(pairs[index + 1].value);
      return Number.isInteger(value) ? value : null;
    }
  }
  return null;
}

type Entity = { type: string; pairs: Pair[] };

function readEntities(pairs: Pair[]): Entity[] {
  const entities: Entity[] = [];
  let inEntities = false;
  let current: Entity | null = null;
  for (let index = 0; index < pairs.length; index += 1) {
    const pair = pairs[index];
    if (pair.code === 2 && pair.value.trim() === "ENTITIES") {
      inEntities = true;
      continue;
    }
    if (!inEntities) continue;
    if (pair.code === 0) {
      if (current) entities.push(current);
      const type = pair.value.trim().toUpperCase();
      if (type === "ENDSEC") {
        current = null;
        inEntities = false;
        continue;
      }
      current = { type, pairs: [] };
      continue;
    }
    current?.pairs.push(pair);
  }
  if (current) entities.push(current);
  return entities;
}

const numberAt = (entity: Entity, code: number) => {
  const pair = entity.pairs.find((entry) => entry.code === code);
  if (!pair) return null;
  const value = Number(pair.value);
  return Number.isFinite(value) ? value : null;
};

const allNumbersAt = (entity: Entity, code: number) =>
  entity.pairs
    .filter((entry) => entry.code === code)
    .map((entry) => Number(entry.value))
    .filter(Number.isFinite);

export function parseDxfScene(
  text: string,
  options: {
    label?: string;
    id?: string;
    eastM?: number;
    northM?: number;
    /** Unidade informada pelo usuário quando o arquivo não declara. */
    unit?: DxfUnit;
  } = {},
): { result: DxfImportResult | null; errors: DxfImportError[] } {
  const pairs = readPairs(text);
  if (pairs.length === 0 || !pairs.some((pair) => pair.code === 0)) {
    return {
      result: null,
      errors: [
        {
          code: "not-dxf",
          message:
            "O arquivo não tem a estrutura de pares código/valor de um DXF ASCII. DXF binário não é suportado.",
        },
      ],
    };
  }

  const insUnits = readInsUnits(pairs);
  const fromFile =
    insUnits !== null ? INSUNITS_TO_METRES[insUnits] : undefined;
  const unit = fromFile
    ? { label: fromFile.label, metresPerUnit: fromFile.factor, source: "file" as const }
    : options.unit
      ? {
          label: options.unit,
          metresPerUnit: DECLARED_UNIT_FACTOR[options.unit],
          source: "declared" as const,
        }
      : null;
  if (!unit) {
    return {
      result: null,
      errors: [
        {
          code: "unknown-unit",
          message:
            insUnits === 0 || insUnits === null
              ? "O arquivo não declara unidade ($INSUNITS ausente ou zero). Informe a unidade do desenho: lido em metros, um DXF em milímetros produz obstáculos mil vezes maiores e a simulação devolve sombra o ano inteiro sem acusar erro."
              : `O código de unidade ${insUnits} do arquivo não é reconhecido. Informe a unidade do desenho.`,
        },
      ],
    };
  }

  const entities = readEntities(pairs);
  const vertices: SceneVector3[] = [];
  const triangles: Array<[number, number, number]> = [];
  const warnings: string[] = [];
  let faces = 0;
  let extrudedPolylines = 0;
  let ignored = 0;

  const pushVertex = (x: number, y: number, z: number) => {
    vertices.push({
      x: x * unit.metresPerUnit,
      y: y * unit.metresPerUnit,
      z: z * unit.metresPerUnit,
    });
    return vertices.length - 1;
  };

  for (const entity of entities) {
    if (entity.type === "3DFACE" || entity.type === "SOLID") {
      const corners: Array<[number, number, number]> = [];
      for (let corner = 0; corner < 4; corner += 1) {
        const x = numberAt(entity, 10 + corner);
        const y = numberAt(entity, 20 + corner);
        const z = numberAt(entity, 30 + corner) ?? 0;
        if (x === null || y === null) break;
        corners.push([x, y, z]);
      }
      if (corners.length < 3) {
        ignored += 1;
        continue;
      }
      const indexes = corners.map(([x, y, z]) => pushVertex(x, y, z));
      triangles.push([indexes[0], indexes[1], indexes[2]]);
      // O quarto canto repetido marca um triângulo; distinto, fecha o quadrilátero.
      if (corners.length === 4) {
        const [ax, ay, az] = corners[2];
        const [bx, by, bz] = corners[3];
        const repeated =
          Math.abs(ax - bx) < 1e-9 &&
          Math.abs(ay - by) < 1e-9 &&
          Math.abs(az - bz) < 1e-9;
        if (!repeated) triangles.push([indexes[0], indexes[2], indexes[3]]);
      }
      faces += 1;
      continue;
    }

    if (entity.type === "LWPOLYLINE" || entity.type === "POLYLINE") {
      const thickness = numberAt(entity, 39) ?? 0;
      const elevation = numberAt(entity, 38) ?? 0;
      const xs = allNumbersAt(entity, 10);
      const ys = allNumbersAt(entity, 20);
      const closed = ((numberAt(entity, 70) ?? 0) & 1) === 1;
      if (thickness <= 0 || xs.length < 3 || xs.length !== ys.length) {
        ignored += 1;
        continue;
      }
      if (!closed) {
        warnings.push(
          `Uma polilinha aberta de ${xs.length} vértices foi extrudada como se fosse fechada.`,
        );
      }
      // Extrusão vertical: paredes laterais entre a base e o topo.
      const base = xs.map((x, index) =>
        pushVertex(x, ys[index], elevation),
      );
      const top = xs.map((x, index) =>
        pushVertex(x, ys[index], elevation + thickness),
      );
      for (let index = 0; index < xs.length; index += 1) {
        const next = (index + 1) % xs.length;
        triangles.push([base[index], base[next], top[next]]);
        triangles.push([base[index], top[next], top[index]]);
      }
      // Tampa superior por leque a partir do primeiro vértice. É correta para
      // contornos convexos; num contorno côncavo cobre a mais, o que sombreia
      // além do devido em vez de a menos.
      for (let index = 1; index < xs.length - 1; index += 1) {
        triangles.push([top[0], top[index], top[index + 1]]);
      }
      if (xs.length > 4) {
        warnings.push(
          "Contornos côncavos são fechados por leque de triângulos; a tampa pode cobrir área a mais, sombreando além do real.",
        );
      }
      extrudedPolylines += 1;
      continue;
    }

    if (entity.type !== "ENDSEC") ignored += 1;
  }

  if (triangles.length === 0) {
    return {
      result: null,
      errors: [
        {
          code: "no-geometry",
          message: `Nenhuma geometria utilizável foi encontrada (${ignored} entidade(s) de outros tipos). Este importador lê 3DFACE e polilinhas fechadas com espessura; geometria dentro de blocos (INSERT) precisa ser explodida no CAD antes de exportar.`,
        },
      ],
    };
  }
  if (vertices.length > 10_000 || triangles.length > 20_000) {
    return {
      result: null,
      errors: [
        {
          code: "too-large",
          message: `A cena tem ${vertices.length} vértices e ${triangles.length} faces, acima do limite de 10.000 e 20.000. Simplifique o desenho no CAD.`,
        },
      ],
    };
  }

  const bounds = vertices.reduce(
    (current, vertex) => ({
      minX: Math.min(current.minX, vertex.x),
      maxX: Math.max(current.maxX, vertex.x),
      minY: Math.min(current.minY, vertex.y),
      maxY: Math.max(current.maxY, vertex.y),
      minZ: Math.min(current.minZ, vertex.z),
      maxZ: Math.max(current.maxZ, vertex.z),
    }),
    {
      minX: Infinity,
      maxX: -Infinity,
      minY: Infinity,
      maxY: -Infinity,
      minZ: Infinity,
      maxZ: -Infinity,
    },
  );
  const heightM = bounds.maxZ - bounds.minZ;
  if (!(heightM > 1e-6)) {
    return {
      result: null,
      errors: [
        {
          code: "degenerate",
          message:
            "A geometria importada é plana: todos os pontos estão na mesma cota. Um desenho 2D sem espessura não projeta sombra.",
        },
      ],
    };
  }

  const centerX = (bounds.minX + bounds.maxX) / 2;
  const centerY = (bounds.minY + bounds.maxY) / 2;
  const label = options.label?.trim() || "Cena DXF";

  return {
    result: {
      version: SCENE_DXF_PARSER_VERSION,
      obstacle: {
        id: options.id ?? `dxf-${checksum(text).slice(-8)}`,
        name: label.replace(/\.dxf$/i, ""),
        kind: "mesh",
        xM: options.eastM ?? centerX,
        yM: options.northM ?? centerY,
        heightM,
        vertices: vertices.map((vertex) => ({
          x: vertex.x - centerX,
          y: vertex.y - centerY,
          z: vertex.z - bounds.minZ,
        })),
        triangles,
        rotationDeg: 0,
        sourceLabel: label,
        sourceChecksum: checksum(text),
      },
      unit,
      entityCounts: { faces, extrudedPolylines, ignored },
      warnings: [
        `${SCENE_DXF_PARSER_VERSION}: ${faces} face(s) 3D e ${extrudedPolylines} polilinha(s) extrudada(s), ${triangles.length} triângulos.`,
        `Unidade ${unit.label} (${unit.source === "file" ? "declarada no arquivo" : "informada por você"}); altura total ${heightM.toFixed(2)} m.`,
        // O DXF não carrega georreferência: quem alinha o desenho ao norte
        // verdadeiro é o projetista, e ler errado gira a sombra o dia inteiro.
        "O eixo X do desenho foi tomado como leste e o Y como norte. Se a planta estiver rotacionada em relação ao norte verdadeiro, gire o obstáculo na cena.",
        ...(ignored > 0
          ? [
              `${ignored} entidade(s) de outros tipos foram ignoradas (blocos, textos, cotas, linhas sem espessura).`,
            ]
          : []),
        ...warnings,
      ],
    },
    errors: [],
  };
}
