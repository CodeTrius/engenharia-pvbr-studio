import {
  resolveModule,
  type ElectricalConfiguration,
} from "./electrical.ts";
import {
  canonicalSceneTerrain,
  normalizeSceneTerrain,
  terrainElevationAt,
  validateSceneTerrain,
  type SceneTerrain,
} from "./terrain.ts";
import type { PlantConfiguration, PvSubarrayConfiguration } from "./plant.ts";

export const NEAR_SHADING_MODEL_VERSION = "PVBR Near Shading 0.5";

export type SceneObstacleCommon = {
  id: string;
  name: string;
  xM: number;
  yM: number;
  heightM: number;
};

export type SceneBuildingObstacle = SceneObstacleCommon & {
  kind: "building";
  widthM: number;
  depthM: number;
  rotationDeg: number;
};

export type SceneWallObstacle = SceneObstacleCommon & {
  kind: "wall";
  widthM: number;
  depthM: number;
  rotationDeg: number;
};

export type SceneParapetObstacle = SceneObstacleCommon & {
  kind: "parapet";
  widthM: number;
  depthM: number;
  rotationDeg: number;
};

export type SceneChimneyObstacle = SceneObstacleCommon & {
  kind: "chimney";
  widthM: number;
  depthM: number;
  rotationDeg: number;
};

export type SceneTreeObstacle = SceneObstacleCommon & {
  kind: "tree";
  diameterM: number;
};

export type SceneMeshObstacle = SceneObstacleCommon & {
  kind: "mesh";
  /** Vértices locais ENU; z=0 corresponde à cota do terreno sob a origem. */
  vertices: SceneVector3[];
  triangles: Array<[number, number, number]>;
  rotationDeg: number;
  sourceLabel?: string;
  sourceChecksum?: string;
};

export type SceneObstacle =
  | SceneBuildingObstacle
  | SceneWallObstacle
  | SceneParapetObstacle
  | SceneChimneyObstacle
  | SceneTreeObstacle
  | SceneMeshObstacle;

export type NearShadingPvField = {
  id: string;
  subarrayId: string;
  label: string;
  originEastM: number;
  originNorthM: number;
  rows: number;
  modulesPerRow: number;
  rowPitchM: number;
  moduleGapM: number;
  lowerEdgeHeightM: number;
  centerHeightM: number;
  tiltDeg: number;
  azimuthDeg: number;
  rowOrientations?: { tiltDeg: number; azimuthDeg: number }[];
  moduleWidthM: number;
  moduleHeightM: number;
};

export type NearShadingSceneConfiguration = {
  schemaVersion: 3;
  enabled: boolean;
  coordinateSystem: "local-ENU";
  terrain: SceneTerrain;
  moduleGeometry: {
    widthM: number;
    heightM: number;
    orientation: "portrait";
  };
  /** Campo ativo no editor e alvo das funções de ray casting legadas. */
  pvField: NearShadingPvField;
  /** Todos os campos físicos, vinculados pelo id estável do subarranjo. */
  pvFields: NearShadingPvField[];
  obstacles: SceneObstacle[];
  electricalEffectPercent: number;
  inverterPositionM?: { eastM: number; northM: number };
};

export type NearShadingValidation = {
  id: string;
  severity: "error" | "warning";
  message: string;
};

export type SceneVector3 = {
  x: number;
  y: number;
  z: number;
};

export type ShadowProjectionPoint = {
  xM: number;
  yM: number;
};

export type NearShadingFactors = {
  /** Fração do beam que resta depois da sombra geométrica. */
  beamLinearFactor: number;
  /** Limite superior que resta no modelo aproximado por strings. */
  beamElectricalFactor: number;
  /** Interpolação entre o fator linear e o limite elétrico configurado. */
  combinedBeamFactor: number;
  shadedFraction: number;
  electricalAdditionalLossFraction: number;
  affectedStrings: number;
  affectedStringIndexes: number[];
  sampledStrings: number;
  sampleCount: number;
};

export type NearShadingDiffuseFactors = {
  skyDiffuseFactor: number;
  albedoFactor: number;
  surfaceSampleCount: number;
  skyDirectionCount: number;
  albedoDirectionCount: number;
};

/**
 * MÃ¡scara beam resolvida na ordem linha/string -> mÃ³dulo -> submÃ³dulo.
 * Cada fator representa a fraÃ§Ã£o da Ã¡rea amostrada que enxerga o Sol.
 */
export type NearShadingSubstringMask = {
  modelVersion: typeof NEAR_SHADING_MODEL_VERSION;
  rows: number;
  modulesPerRow: number;
  substringsPerModule: number;
  cellsX?: number;
  cellsY?: number;
  visibilityFactors: number[];
  shadedSubstringCount: number;
  sampleCount: number;
  signature: string;
};

export const MAX_NEAR_SHADING_SURFACE_SAMPLES = 8192;

const EPSILON = 1e-7;

function toRadians(value: number) {
  return (value * Math.PI) / 180;
}

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

function dot(first: SceneVector3, second: SceneVector3) {
  return first.x * second.x + first.y * second.y + first.z * second.z;
}

function subtract(first: SceneVector3, second: SceneVector3): SceneVector3 {
  return {
    x: first.x - second.x,
    y: first.y - second.y,
    z: first.z - second.z,
  };
}

function addScaled(
  origin: SceneVector3,
  first: SceneVector3,
  firstScale: number,
  second?: SceneVector3,
  secondScale = 0,
): SceneVector3 {
  return {
    x: origin.x + first.x * firstScale + (second?.x ?? 0) * secondScale,
    y: origin.y + first.y * firstScale + (second?.y ?? 0) * secondScale,
    z: origin.z + first.z * firstScale + (second?.z ?? 0) * secondScale,
  };
}

function normalizeDegrees(value: number) {
  const normalized = ((value % 360) + 360) % 360;
  return Math.abs(normalized) < EPSILON ? 0 : normalized;
}

/**
 * Vetor unitário apontando do campo para o Sol.
 * Convenção local ENU: x=leste, y=norte, z=alto; azimute 0°=N e 90°=L.
 */
export function solarDirectionVector(
  solarElevationDeg: number,
  solarAzimuthDeg: number,
): SceneVector3 {
  const elevation = toRadians(solarElevationDeg);
  const azimuth = toRadians(solarAzimuthDeg);
  const horizontal = Math.cos(elevation);
  return {
    x: horizontal * Math.sin(azimuth),
    y: horizontal * Math.cos(azimuth),
    z: Math.sin(elevation),
  };
}

function pvFieldBasisFor(field: NearShadingPvField) {
  const tilt = toRadians(field.tiltDeg);
  const azimuth = toRadians(field.azimuthDeg);
  const facing: SceneVector3 = {
    x: Math.sin(azimuth),
    y: Math.cos(azimuth),
    z: 0,
  };
  const baseline: SceneVector3 = {
    x: Math.cos(azimuth),
    y: -Math.sin(azimuth),
    z: 0,
  };
  const upslope: SceneVector3 = {
    x: -Math.cos(tilt) * facing.x,
    y: -Math.cos(tilt) * facing.y,
    z: Math.sin(tilt),
  };
  const normal: SceneVector3 = {
    x: Math.sin(tilt) * facing.x,
    y: Math.sin(tilt) * facing.y,
    z: Math.cos(tilt),
  };
  return { facing, baseline, upslope, normal };
}

function pvFieldBasis(scene: NearShadingSceneConfiguration) {
  return pvFieldBasisFor(scene.pvField);
}

type PvSurfaceSample = {
  position: SceneVector3;
  rowIndex: number;
};

type PvRowGeometry = {
  rowIndex: number;
  lowerEdgeCenter: SceneVector3;
  baseline: SceneVector3;
  upslope: SceneVector3;
  normal: SceneVector3;
  widthM: number;
  heightM: number;
};

type SceneBounds = {
  minimum: SceneVector3;
  maximum: SceneVector3;
};

type PreparedPrismObstacle = {
  shape: "prism";
  center: SceneVector3;
  widthAxis: SceneVector3;
  depthAxis: SceneVector3;
  localMinimum: SceneVector3;
  localMaximum: SceneVector3;
  bounds: SceneBounds;
};

type PreparedCylinderObstacle = {
  shape: "cylinder";
  centerX: number;
  centerY: number;
  radius: number;
  baseElevationM: number;
  heightM: number;
  bounds: SceneBounds;
};

type PreparedMeshObstacle = {
  shape: "mesh";
  bounds: SceneBounds;
  bvh: TerrainBvhNode | null;
};

type PreparedObstacle = PreparedPrismObstacle | PreparedCylinderObstacle | PreparedMeshObstacle;

type PreparedTerrainTriangle = {
  first: SceneVector3;
  second: SceneVector3;
  third: SceneVector3;
  bounds: SceneBounds;
};

type TerrainBvhNode = {
  bounds: SceneBounds;
  triangles?: PreparedTerrainTriangle[];
  left?: TerrainBvhNode;
  right?: TerrainBvhNode;
};

type PreparedPvScene = {
  samples: PvSurfaceSample[];
  sampledRows: number[];
  rowGeometries: PvRowGeometry[];
  externalRowGeometries: PvRowGeometry[];
  facing: SceneVector3;
  sampleBounds: SceneBounds;
  obstacles: PreparedObstacle[];
  terrainBvh: TerrainBvhNode | null;
};

const preparedPvSceneCache = new WeakMap<
  NearShadingSceneConfiguration,
  PreparedPvScene
>();

const BROAD_PHASE_PADDING_M = 1e-6;
const ZERO_VECTOR: SceneVector3 = { x: 0, y: 0, z: 0 };

function hasActiveExternalGeometry(scene: NearShadingSceneConfiguration) {
  return (
    scene.pvFields.length > 1 ||
    scene.terrain.kind === "triangulated" ||
    (scene.enabled && scene.obstacles.length > 0)
  );
}

function prepareObstacle(obstacle: SceneObstacle, terrain: SceneTerrain): PreparedObstacle {
  const baseElevationM = terrainElevationAt(terrain, obstacle.xM, obstacle.yM) ?? 0;
  if (obstacle.kind === "mesh") {
    const rotation = toRadians(obstacle.rotationDeg);
    const cosine = Math.cos(rotation);
    const sine = Math.sin(rotation);
    const vertices = obstacle.vertices.map((vertex) => ({
      x: obstacle.xM + vertex.x * cosine + vertex.y * sine,
      y: obstacle.yM - vertex.x * sine + vertex.y * cosine,
      z: baseElevationM + vertex.z,
    }));
    const triangles = obstacle.triangles.flatMap(([firstIndex, secondIndex, thirdIndex]) => {
      const first = vertices[firstIndex];
      const second = vertices[secondIndex];
      const third = vertices[thirdIndex];
      if (!first || !second || !third) return [];
      return [{ first, second, third, bounds: boundsForPoints([first, second, third]) }];
    });
    return {
      shape: "mesh",
      bounds: triangles.length ? mergeBounds(triangles.map((triangle) => triangle.bounds)) : boundsForPoints([{ x: obstacle.xM, y: obstacle.yM, z: baseElevationM }]),
      bvh: buildTerrainBvh(triangles),
    };
  }
  if (obstacle.kind === "tree") {
    const radius = obstacle.diameterM / 2;
    return {
      shape: "cylinder",
      centerX: obstacle.xM,
      centerY: obstacle.yM,
      radius,
      baseElevationM,
      heightM: obstacle.heightM,
      bounds: {
        minimum: {
          x: obstacle.xM - radius,
          y: obstacle.yM - radius,
          z: baseElevationM,
        },
        maximum: {
          x: obstacle.xM + radius,
          y: obstacle.yM + radius,
          z: baseElevationM + obstacle.heightM,
        },
      },
    };
  }

  const rotation = toRadians(obstacle.rotationDeg);
  const widthAxis: SceneVector3 = {
    x: Math.cos(rotation),
    y: -Math.sin(rotation),
    z: 0,
  };
  const depthAxis: SceneVector3 = {
    x: Math.sin(rotation),
    y: Math.cos(rotation),
    z: 0,
  };
  const halfWidth = obstacle.widthM / 2;
  const halfDepth = obstacle.depthM / 2;
  const halfExtentX =
    Math.abs(widthAxis.x) * halfWidth +
    Math.abs(depthAxis.x) * halfDepth;
  const halfExtentY =
    Math.abs(widthAxis.y) * halfWidth +
    Math.abs(depthAxis.y) * halfDepth;
  return {
    shape: "prism",
    center: { x: obstacle.xM, y: obstacle.yM, z: baseElevationM },
    widthAxis,
    depthAxis,
    localMinimum: { x: -halfWidth, y: -halfDepth, z: 0 },
    localMaximum: {
      x: halfWidth,
      y: halfDepth,
      z: obstacle.heightM,
    },
    bounds: {
      minimum: {
        x: obstacle.xM - halfExtentX,
        y: obstacle.yM - halfExtentY,
        z: baseElevationM,
      },
      maximum: {
        x: obstacle.xM + halfExtentX,
        y: obstacle.yM + halfExtentY,
        z: baseElevationM + obstacle.heightM,
      },
    },
  };
}

function boundsForPoints(points: SceneVector3[]): SceneBounds {
  const minimum = { ...points[0] };
  const maximum = { ...points[0] };
  for (const point of points.slice(1)) {
    minimum.x = Math.min(minimum.x, point.x);
    minimum.y = Math.min(minimum.y, point.y);
    minimum.z = Math.min(minimum.z, point.z);
    maximum.x = Math.max(maximum.x, point.x);
    maximum.y = Math.max(maximum.y, point.y);
    maximum.z = Math.max(maximum.z, point.z);
  }
  return { minimum, maximum };
}

function boundsForSamples(samples: PvSurfaceSample[]): SceneBounds {
  if (samples.length === 0) {
    return { minimum: ZERO_VECTOR, maximum: ZERO_VECTOR };
  }
  const minimum = { ...samples[0].position };
  const maximum = { ...samples[0].position };
  for (let index = 1; index < samples.length; index += 1) {
    const position = samples[index].position;
    minimum.x = Math.min(minimum.x, position.x);
    minimum.y = Math.min(minimum.y, position.y);
    minimum.z = Math.min(minimum.z, position.z);
    maximum.x = Math.max(maximum.x, position.x);
    maximum.y = Math.max(maximum.y, position.y);
    maximum.z = Math.max(maximum.z, position.z);
  }
  return { minimum, maximum };
}

function mergeBounds(items: SceneBounds[]): SceneBounds {
  if (!items.length) return { minimum: ZERO_VECTOR, maximum: ZERO_VECTOR };
  return items.reduce(
    (bounds, item) => ({
      minimum: {
        x: Math.min(bounds.minimum.x, item.minimum.x),
        y: Math.min(bounds.minimum.y, item.minimum.y),
        z: Math.min(bounds.minimum.z, item.minimum.z),
      },
      maximum: {
        x: Math.max(bounds.maximum.x, item.maximum.x),
        y: Math.max(bounds.maximum.y, item.maximum.y),
        z: Math.max(bounds.maximum.z, item.maximum.z),
      },
    }),
    { minimum: { ...items[0].minimum }, maximum: { ...items[0].maximum } },
  );
}

function prepareTerrainTriangles(terrain: SceneTerrain) {
  if (terrain.kind !== "triangulated") return [];
  return terrain.triangles.flatMap(([firstIndex, secondIndex, thirdIndex]) => {
    const raw = [terrain.vertices[firstIndex], terrain.vertices[secondIndex], terrain.vertices[thirdIndex]];
    if (raw.some((vertex) => !vertex)) return [];
    const [first, second, third] = raw.map((vertex) => ({ x: vertex.eastM, y: vertex.northM, z: vertex.elevationM }));
    return [{
      first,
      second,
      third,
      bounds: {
        minimum: { x: Math.min(first.x, second.x, third.x), y: Math.min(first.y, second.y, third.y), z: Math.min(first.z, second.z, third.z) },
        maximum: { x: Math.max(first.x, second.x, third.x), y: Math.max(first.y, second.y, third.y), z: Math.max(first.z, second.z, third.z) },
      },
    }];
  });
}

function buildTerrainBvh(triangles: PreparedTerrainTriangle[]): TerrainBvhNode | null {
  if (!triangles.length) return null;
  const bounds = mergeBounds(triangles.map((triangle) => triangle.bounds));
  if (triangles.length <= 12) return { bounds, triangles };
  const spans = {
    x: bounds.maximum.x - bounds.minimum.x,
    y: bounds.maximum.y - bounds.minimum.y,
    z: bounds.maximum.z - bounds.minimum.z,
  };
  const axis: keyof SceneVector3 = spans.x >= spans.y && spans.x >= spans.z ? "x" : spans.y >= spans.z ? "y" : "z";
  triangles.sort((first, second) =>
    (first.bounds.minimum[axis] + first.bounds.maximum[axis]) -
    (second.bounds.minimum[axis] + second.bounds.maximum[axis]),
  );
  const middle = Math.floor(triangles.length / 2);
  return {
    bounds,
    left: buildTerrainBvh(triangles.slice(0, middle)) ?? undefined,
    right: buildTerrainBvh(triangles.slice(middle)) ?? undefined,
  };
}

function fieldRowGeometries(
  scene: NearShadingSceneConfiguration,
  field: NearShadingPvField,
): PvRowGeometry[] {
  const rows = Math.max(1, Math.round(field.rows));
  const modulesPerRow = Math.max(1, Math.round(field.modulesPerRow));
  const defaultBasis = pvFieldBasisFor(field);
  const fieldTerrainElevation =
    terrainElevationAt(scene.terrain, field.originEastM, field.originNorthM) ?? 0;
  const fieldOrigin: SceneVector3 = {
    x: field.originEastM,
    y: field.originNorthM,
    z: 0,
  };
  const fieldWidth =
    modulesPerRow * field.moduleWidthM +
    (modulesPerRow - 1) * field.moduleGapM;
  return Array.from({ length: rows }, (_, rowIndex) => {
    const rawRowCenter = addScaled(
      fieldOrigin,
      defaultBasis.facing,
      ((rows - 1) / 2 - rowIndex) * field.rowPitchM,
    );
    let basis = defaultBasis;
    let tiltDeg = field.tiltDeg;
    const rowOrientation = field.rowOrientations?.[rowIndex];
    if (rowOrientation) {
      tiltDeg = rowOrientation.tiltDeg;
      basis = pvFieldBasisFor({
        ...field,
        tiltDeg,
        azimuthDeg: rowOrientation.azimuthDeg,
      });
    }
    const lowerEdgeHeightM = rowOrientation
      ? Math.max(
          0.05,
          field.centerHeightM -
            (field.moduleHeightM * Math.sin(toRadians(tiltDeg))) / 2,
        )
      : field.lowerEdgeHeightM;
    const rowCenter = {
      ...rawRowCenter,
      z:
        (terrainElevationAt(scene.terrain, rawRowCenter.x, rawRowCenter.y) ??
          fieldTerrainElevation) + lowerEdgeHeightM,
    };

    return {
      rowIndex,
      lowerEdgeCenter: addScaled(
        rowCenter,
        basis.facing,
        (field.moduleHeightM * Math.cos(toRadians(tiltDeg))) / 2,
      ),
      baseline: basis.baseline,
      upslope: basis.upslope,
      normal: basis.normal,
      widthM: fieldWidth,
      heightM: field.moduleHeightM,
    };
  });
}

function pvSurfaceSamples(
  scene: NearShadingSceneConfiguration,
): PreparedPvScene {
  const cached = preparedPvSceneCache.get(scene);
  if (cached) return cached;
  const rows = Math.max(1, Math.round(scene.pvField.rows));
  const modulesPerRow = Math.max(
    1,
    Math.round(scene.pvField.modulesPerRow),
  );
  const sampledRowCount = Math.min(
    rows,
    MAX_NEAR_SHADING_SURFACE_SAMPLES,
  );
  const samplesPerRow = Math.max(
    1,
    Math.min(
      modulesPerRow * 4,
      Math.floor(MAX_NEAR_SHADING_SURFACE_SAMPLES / sampledRowCount),
    ),
  );
  const slotsPerRow = modulesPerRow * 4;
  const { facing, baseline, upslope } = pvFieldBasis(scene);
  const fieldWidth =
    modulesPerRow * scene.moduleGeometry.widthM +
    (modulesPerRow - 1) * scene.pvField.moduleGapM;
  const samples: PvSurfaceSample[] = [];
  const sampledRows: number[] = [];
  const rowGeometries = fieldRowGeometries(scene, scene.pvField);
  const externalRowGeometries = scene.pvFields
    .filter((field) => field.subarrayId !== scene.pvField.subarrayId)
    .flatMap((field) => fieldRowGeometries(scene, field));

  for (let sampledRow = 0; sampledRow < sampledRowCount; sampledRow += 1) {
    const rowIndex = Math.min(
      rows - 1,
      Math.floor(((sampledRow + 0.5) * rows) / sampledRowCount),
    );
    sampledRows.push(rowIndex);
    const rowGeometry = rowGeometries[rowIndex];
    const rowOrigin = addScaled(
      rowGeometry.lowerEdgeCenter,
      baseline,
      -fieldWidth / 2,
    );
    for (let sampleIndex = 0; sampleIndex < samplesPerRow; sampleIndex += 1) {
      const slot = Math.min(
        slotsPerRow - 1,
        Math.floor(((sampleIndex + 0.5) * slotsPerRow) / samplesPerRow),
      );
      const moduleIndex = Math.floor(slot / 4);
      const subSample = slot % 4;
      const fractionAcross = (subSample % 2 === 0 ? 0.25 : 0.75);
      const fractionUpslope = subSample < 2 ? 0.25 : 0.75;
      const baselineDistance =
        moduleIndex *
          (scene.moduleGeometry.widthM + scene.pvField.moduleGapM) +
        fractionAcross * scene.moduleGeometry.widthM;
      const upslopeDistance =
        fractionUpslope * scene.moduleGeometry.heightM;
      samples.push({
        position: addScaled(
          rowOrigin,
          baseline,
          baselineDistance,
          upslope,
          upslopeDistance,
        ),
        rowIndex,
      });
    }
  }

  const prepared = {
    samples,
    sampledRows,
    rowGeometries,
    externalRowGeometries,
    facing,
    sampleBounds: boundsForSamples(samples),
    obstacles: scene.obstacles.map((obstacle) => prepareObstacle(obstacle, scene.terrain)),
    terrainBvh: buildTerrainBvh(prepareTerrainTriangles(scene.terrain)),
  };
  preparedPvSceneCache.set(scene, prepared);
  return prepared;
}

function rayIntersectsPvRow(
  origin: SceneVector3,
  direction: SceneVector3,
  row: PvRowGeometry,
) {
  const denominator = dot(row.normal, direction);
  if (Math.abs(denominator) < EPSILON) return false;
  const distance =
    dot(row.normal, subtract(row.lowerEdgeCenter, origin)) / denominator;
  if (distance <= EPSILON) return false;
  const intersection = addScaled(origin, direction, distance);
  const relative = subtract(intersection, row.lowerEdgeCenter);
  const across = dot(relative, row.baseline);
  const alongSlope = dot(relative, row.upslope);
  return (
    Math.abs(across) <= row.widthM / 2 + EPSILON &&
    alongSlope >= -EPSILON &&
    alongSlope <= row.heightM + EPSILON
  );
}

function rayIntersectsBounds(
  origin: SceneVector3,
  direction: SceneVector3,
  minimum: SceneVector3,
  maximum: SceneVector3,
) {
  let near = Number.NEGATIVE_INFINITY;
  let far = Number.POSITIVE_INFINITY;
  const axes: Array<keyof SceneVector3> = ["x", "y", "z"];
  for (const axis of axes) {
    const originValue = origin[axis];
    const directionValue = direction[axis];
    if (Math.abs(directionValue) < EPSILON) {
      if (originValue < minimum[axis] || originValue > maximum[axis]) {
        return false;
      }
      continue;
    }
    let first = (minimum[axis] - originValue) / directionValue;
    let second = (maximum[axis] - originValue) / directionValue;
    if (first > second) [first, second] = [second, first];
    near = Math.max(near, first);
    far = Math.min(far, second);
    if (far < near) return false;
  }
  return far > EPSILON && far >= Math.max(near, EPSILON);
}

function rayIntersectsPrism(
  origin: SceneVector3,
  direction: SceneVector3,
  obstacle: PreparedPrismObstacle,
) {
  const relative = subtract(origin, obstacle.center);
  const localOrigin: SceneVector3 = {
    x: dot(relative, obstacle.widthAxis),
    y: dot(relative, obstacle.depthAxis),
    z: origin.z - obstacle.center.z,
  };
  const localDirection: SceneVector3 = {
    x: dot(direction, obstacle.widthAxis),
    y: dot(direction, obstacle.depthAxis),
    z: direction.z,
  };
  return rayIntersectsBounds(
    localOrigin,
    localDirection,
    obstacle.localMinimum,
    obstacle.localMaximum,
  );
}

function rayIntersectsCylinder(
  origin: SceneVector3,
  direction: SceneVector3,
  obstacle: PreparedCylinderObstacle,
) {
  const relativeX = origin.x - obstacle.centerX;
  const relativeY = origin.y - obstacle.centerY;
  const horizontalA =
    direction.x * direction.x + direction.y * direction.y;
  const horizontalB =
    2 * (relativeX * direction.x + relativeY * direction.y);
  const horizontalC =
    relativeX * relativeX + relativeY * relativeY - obstacle.radius * obstacle.radius;

  if (horizontalA > EPSILON) {
    const discriminant =
      horizontalB * horizontalB - 4 * horizontalA * horizontalC;
    if (discriminant >= 0) {
      const root = Math.sqrt(discriminant);
      const intersections = [
        (-horizontalB - root) / (2 * horizontalA),
        (-horizontalB + root) / (2 * horizontalA),
      ];
      for (const distance of intersections) {
        if (distance <= EPSILON) continue;
        const height = origin.z + distance * direction.z;
        if (height >= obstacle.baseElevationM && height <= obstacle.baseElevationM + obstacle.heightM) return true;
      }
    }
  } else if (horizontalC <= 0) {
    const minimumDistance =
      direction.z > 0
        ? (obstacle.baseElevationM - origin.z) / direction.z
        : (obstacle.baseElevationM + obstacle.heightM - origin.z) / direction.z;
    const maximumDistance =
      direction.z > 0
        ? (obstacle.baseElevationM + obstacle.heightM - origin.z) / direction.z
        : (obstacle.baseElevationM - origin.z) / direction.z;
    if (maximumDistance > EPSILON && maximumDistance >= minimumDistance) {
      return true;
    }
  }

  if (Math.abs(direction.z) < EPSILON) return false;
  for (const height of [obstacle.baseElevationM, obstacle.baseElevationM + obstacle.heightM]) {
    const distance = (height - origin.z) / direction.z;
    if (distance <= EPSILON) continue;
    const x = relativeX + distance * direction.x;
    const y = relativeY + distance * direction.y;
    if (x * x + y * y <= obstacle.radius * obstacle.radius) return true;
  }
  return false;
}

function rayIntersectsTriangle(
  origin: SceneVector3,
  direction: SceneVector3,
  triangle: PreparedTerrainTriangle,
) {
  const firstEdge = subtract(triangle.second, triangle.first);
  const secondEdge = subtract(triangle.third, triangle.first);
  const crossDirectionSecond = {
    x: direction.y * secondEdge.z - direction.z * secondEdge.y,
    y: direction.z * secondEdge.x - direction.x * secondEdge.z,
    z: direction.x * secondEdge.y - direction.y * secondEdge.x,
  };
  const determinant = dot(firstEdge, crossDirectionSecond);
  if (Math.abs(determinant) < EPSILON) return false;
  const inverse = 1 / determinant;
  const translated = subtract(origin, triangle.first);
  const u = dot(translated, crossDirectionSecond) * inverse;
  if (u < -EPSILON || u > 1 + EPSILON) return false;
  const crossTranslatedFirst = {
    x: translated.y * firstEdge.z - translated.z * firstEdge.y,
    y: translated.z * firstEdge.x - translated.x * firstEdge.z,
    z: translated.x * firstEdge.y - translated.y * firstEdge.x,
  };
  const v = dot(direction, crossTranslatedFirst) * inverse;
  if (v < -EPSILON || u + v > 1 + EPSILON) return false;
  const distance = dot(secondEdge, crossTranslatedFirst) * inverse;
  return distance > EPSILON * 100;
}

function triangleBvhBlocksRay(
  origin: SceneVector3,
  direction: SceneVector3,
  node: TerrainBvhNode | null,
): boolean {
  if (!node || !rayIntersectsBounds(origin, direction, node.bounds.minimum, node.bounds.maximum)) return false;
  if (node.triangles) {
    return node.triangles.some((triangle) =>
      rayIntersectsBounds(origin, direction, triangle.bounds.minimum, triangle.bounds.maximum) &&
      rayIntersectsTriangle(origin, direction, triangle),
    );
  }
  return triangleBvhBlocksRay(origin, direction, node.left ?? null) || triangleBvhBlocksRay(origin, direction, node.right ?? null);
}

function terrainBlocksRay(origin: SceneVector3, direction: SceneVector3, node: TerrainBvhNode | null) {
  return direction.z > 0 && triangleBvhBlocksRay(origin, direction, node);
}

function obstacleBlocksRay(
  origin: SceneVector3,
  direction: SceneVector3,
  obstacle: PreparedObstacle,
) {
  return obstacle.shape === "cylinder"
    ? rayIntersectsCylinder(origin, direction, obstacle)
    : obstacle.shape === "mesh"
      ? triangleBvhBlocksRay(origin, direction, obstacle.bvh)
      : rayIntersectsPrism(origin, direction, obstacle);
}

function rayBundleCouldReachObstacle(
  originBounds: SceneBounds,
  direction: SceneVector3,
  obstacle: PreparedObstacle,
) {
  const minimum = {
    x:
      obstacle.bounds.minimum.x -
      originBounds.maximum.x -
      BROAD_PHASE_PADDING_M,
    y:
      obstacle.bounds.minimum.y -
      originBounds.maximum.y -
      BROAD_PHASE_PADDING_M,
    z:
      obstacle.bounds.minimum.z -
      originBounds.maximum.z -
      BROAD_PHASE_PADDING_M,
  };
  const maximum = {
    x:
      obstacle.bounds.maximum.x -
      originBounds.minimum.x +
      BROAD_PHASE_PADDING_M,
    y:
      obstacle.bounds.maximum.y -
      originBounds.minimum.y +
      BROAD_PHASE_PADDING_M,
    z:
      obstacle.bounds.maximum.z -
      originBounds.minimum.z +
      BROAD_PHASE_PADDING_M,
  };
  return rayIntersectsBounds(ZERO_VECTOR, direction, minimum, maximum);
}

function shadeForDirection(
  scene: NearShadingSceneConfiguration,
  direction: SceneVector3,
  prepared = pvSurfaceSamples(scene),
) {
  const shadedRows = new Set<number>();
  let shadedSamples = 0;
  const sunwardRowOffset = dot(direction, prepared.facing) >= 0 ? -1 : 1;
  const candidateObstacles = scene.enabled
    ? prepared.obstacles.filter((obstacle) =>
        rayBundleCouldReachObstacle(
          prepared.sampleBounds,
          direction,
          obstacle,
        ),
      )
    : [];
  for (const sample of prepared.samples) {
    const origin = addScaled(sample.position, direction, EPSILON * 10);
    const sunwardRow =
      prepared.rowGeometries[sample.rowIndex + sunwardRowOffset];
    if (
      (sunwardRow && rayIntersectsPvRow(origin, direction, sunwardRow)) ||
      prepared.externalRowGeometries.some((row) =>
        rayIntersectsPvRow(origin, direction, row),
      ) ||
      terrainBlocksRay(origin, direction, prepared.terrainBvh) ||
      candidateObstacles.some((obstacle) =>
        obstacleBlocksRay(origin, direction, obstacle),
      )
    ) {
      shadedSamples += 1;
      shadedRows.add(sample.rowIndex);
    }
  }
  return {
    shadedFraction:
      prepared.samples.length > 0
        ? shadedSamples / prepared.samples.length
        : 0,
    shadedRows,
    sampleCount: prepared.samples.length,
    sampledStrings: prepared.sampledRows.length,
  };
}

function maskSignature(factors: number[]) {
  let hash = 2166136261;
  for (const factor of factors) {
    const quantized = Math.round(clamp(factor, 0, 1) * 1000);
    hash ^= quantized & 0xff;
    hash = Math.imul(hash, 16777619);
    hash ^= (quantized >>> 8) & 0xff;
    hash = Math.imul(hash, 16777619);
  }
  return `substring-mask-v1-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

function unitSubstringMask(
  scene: NearShadingSceneConfiguration,
  substringsPerModule: number,
  cellsX?: number,
  cellsY?: number,
): NearShadingSubstringMask {
  const rows = Math.max(1, Math.round(scene.pvField.rows));
  const modulesPerRow = Math.max(1, Math.round(scene.pvField.modulesPerRow));
  const substringCount = Math.max(1, Math.round(substringsPerModule));
  const visibilityFactors = Array.from(
    { length: rows * modulesPerRow * substringCount },
    () => 1,
  );
  return {
    modelVersion: NEAR_SHADING_MODEL_VERSION,
    rows,
    modulesPerRow,
    substringsPerModule: substringCount,
    cellsX,
    cellsY,
    visibilityFactors,
    shadedSubstringCount: 0,
    sampleCount: 0,
    signature: maskSignature(visibilityFactors),
  };
}

/**
 * Projeta a cena 2.5D em uma mascara por submodulo para uma posicao solar.
 * O ultimo indice corresponde a faixa junto a borda inferior, preservando a
 * convencao visual usada no laboratorio de Module Layout.
 */
export function calculateNearShadingSubstringMask(
  scene: NearShadingSceneConfiguration,
  solarElevationDeg: number,
  solarAzimuthDeg: number,
  substringsPerModule: number,
  samplesAcrossSubstring = 2,
  cellsX?: number,
  cellsY?: number,
): NearShadingSubstringMask {
  const unit = unitSubstringMask(scene, substringsPerModule, cellsX, cellsY);
  if (
    !Number.isFinite(solarElevationDeg) ||
    !Number.isFinite(solarAzimuthDeg) ||
    solarElevationDeg <= 0 ||
    (!hasActiveExternalGeometry(scene) &&
      scene.pvField.rows <= 1)
  ) {
    return unit;
  }

  const direction = solarDirectionVector(solarElevationDeg, solarAzimuthDeg);
  if (dot(pvFieldBasis(scene).normal, direction) <= EPSILON) return unit;

  const prepared = pvSurfaceSamples(scene);
  const rows = unit.rows;
  const modulesPerRow = unit.modulesPerRow;
  const substringCount = unit.substringsPerModule;
  const fieldWidth =
    modulesPerRow * scene.moduleGeometry.widthM +
    (modulesPerRow - 1) * scene.pvField.moduleGapM;
  const sunwardRowOffset = dot(direction, prepared.facing) >= 0 ? -1 : 1;
  const candidateObstacles = scene.enabled ? prepared.obstacles : [];
  const visibilityFactors: number[] = [];
  let shadedSubstringCount = 0;
  let sampleCount = 0;

  for (let rowIndex = 0; rowIndex < rows; rowIndex += 1) {
    const rowGeometry = prepared.rowGeometries[rowIndex];
    const rowOrigin = addScaled(
      rowGeometry.lowerEdgeCenter,
      rowGeometry.baseline,
      -fieldWidth / 2,
    );
    const sunwardRow = prepared.rowGeometries[rowIndex + sunwardRowOffset];
    for (let moduleIndex = 0; moduleIndex < modulesPerRow; moduleIndex += 1) {
      if (cellsX && cellsY) {
        // Use 2D cell grid for exact projection
        for (let y = 0; y < cellsY; y += 1) {
          for (let x = 0; x < cellsX; x += 1) {
            let visibleSamples = 0;
            const SUB_SAMPLES = 2;
            for (let subY = 0; subY < SUB_SAMPLES; subY += 1) {
              for (let subX = 0; subX < SUB_SAMPLES; subX += 1) {
                const fractionAcross = (x + (subX + 0.5) / SUB_SAMPLES) / cellsX;
                const fractionUpslope = 1 - (y + (subY + 0.5) / SUB_SAMPLES) / cellsY;
                const baselineDistance =
                  moduleIndex *
                    (scene.moduleGeometry.widthM + scene.pvField.moduleGapM) +
                  fractionAcross * scene.moduleGeometry.widthM;
                const upslopeDistance =
                  fractionUpslope * scene.moduleGeometry.heightM;
                const position = addScaled(
                  rowOrigin,
                  rowGeometry.baseline,
                  baselineDistance,
                  rowGeometry.upslope,
                  upslopeDistance,
                );
                const origin = addScaled(position, direction, EPSILON * 10);
                const blocked =
                  (sunwardRow && rayIntersectsPvRow(origin, direction, sunwardRow)) ||
                  prepared.externalRowGeometries.some((row) =>
                    rayIntersectsPvRow(origin, direction, row),
                  ) ||
                  terrainBlocksRay(origin, direction, prepared.terrainBvh) ||
                  candidateObstacles.some((obstacle) =>
                    obstacleBlocksRay(origin, direction, obstacle),
                  );
                if (!blocked) visibleSamples += 1;
                sampleCount += 1;
              }
            }
            const factor = visibleSamples / (SUB_SAMPLES * SUB_SAMPLES);
            visibilityFactors.push(factor);
            if (factor < 1 - EPSILON) shadedSubstringCount += 1;
          }
        }
      } else {
        // Legacy 1D substring projection
        const acrossSamples = Math.max(1, Math.min(4, Math.round(samplesAcrossSubstring)));
        for (let substringIndex = 0; substringIndex < substringCount; substringIndex += 1) {
          let visibleSamples = 0;
          for (let acrossIndex = 0; acrossIndex < acrossSamples; acrossIndex += 1) {
            const fractionAcross = (acrossIndex + 0.5) / acrossSamples;
            const fractionUpslope =
              1 - (substringIndex + 0.5) / substringCount;
            const baselineDistance =
              moduleIndex *
                (scene.moduleGeometry.widthM + scene.pvField.moduleGapM) +
              fractionAcross * scene.moduleGeometry.widthM;
            const upslopeDistance =
              fractionUpslope * scene.moduleGeometry.heightM;
            const position = addScaled(
              rowOrigin,
              rowGeometry.baseline,
              baselineDistance,
              rowGeometry.upslope,
              upslopeDistance,
            );
            const origin = addScaled(position, direction, EPSILON * 10);
            const blocked =
              (sunwardRow && rayIntersectsPvRow(origin, direction, sunwardRow)) ||
              prepared.externalRowGeometries.some((row) =>
                rayIntersectsPvRow(origin, direction, row),
              ) ||
              terrainBlocksRay(origin, direction, prepared.terrainBvh) ||
              candidateObstacles.some((obstacle) =>
                obstacleBlocksRay(origin, direction, obstacle),
              );
            if (!blocked) visibleSamples += 1;
            sampleCount += 1;
          }
          const factor = visibleSamples / acrossSamples;
          visibilityFactors.push(factor);
          if (factor < 1 - EPSILON) shadedSubstringCount += 1;
        }
      }
    }
  }

  return {
    modelVersion: NEAR_SHADING_MODEL_VERSION,
    rows,
    modulesPerRow,
    substringsPerModule: substringCount,
    cellsX,
    cellsY,
    visibilityFactors,
    shadedSubstringCount,
    sampleCount,
    signature: maskSignature(visibilityFactors),
  };
}

function recordValue(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}

function isObjectPosition(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function finiteNumber(value: unknown, fallback: number) {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : fallback;
}

function nonEmptyString(value: unknown, fallback: string) {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : fallback;
}

function normalizeObstacle(value: unknown, index: number): SceneObstacle | null {
  const source = recordValue(value);
  const kind = source.kind;
  if (kind !== "building" && kind !== "wall" && kind !== "tree" && kind !== "parapet" && kind !== "chimney" && kind !== "mesh") {
    return null;
  }
  const common: SceneObstacleCommon = {
    id: nonEmptyString(source.id, `${kind}-${index + 1}`),
    name: nonEmptyString(
      source.name,
      kind === "building"
        ? `Edificação ${index + 1}`
        : kind === "wall"
          ? `Muro ${index + 1}`
          : kind === "parapet"
            ? `Parapeito ${index + 1}`
            : kind === "chimney"
              ? `Chaminé ${index + 1}`
              : `Árvore ${index + 1}`,
    ),
    xM: finiteNumber(source.xM, 0),
    yM: finiteNumber(source.yM, 0),
    heightM: finiteNumber(source.heightM, kind === "tree" ? 6 : 3),
  };
  if (kind === "mesh") {
    const vertices = (Array.isArray(source.vertices) ? source.vertices : []).slice(0, 10_000).map((value) => {
      const vertex = recordValue(value);
      return { x: finiteNumber(vertex.x, 0), y: finiteNumber(vertex.y, 0), z: finiteNumber(vertex.z, 0) };
    });
    const triangles = (Array.isArray(source.triangles) ? source.triangles : []).slice(0, 20_000).flatMap((value) => {
      if (!Array.isArray(value) || value.length !== 3) return [];
      return [[Math.round(finiteNumber(value[0], -1)), Math.round(finiteNumber(value[1], -1)), Math.round(finiteNumber(value[2], -1))] as [number, number, number]];
    });
    return {
      ...common,
      kind,
      heightM: vertices.length ? Math.max(...vertices.map((vertex) => vertex.z)) : common.heightM,
      vertices,
      triangles,
      rotationDeg: finiteNumber(source.rotationDeg, 0),
      ...(typeof source.sourceLabel === "string" ? { sourceLabel: source.sourceLabel } : {}),
      ...(typeof source.sourceChecksum === "string" ? { sourceChecksum: source.sourceChecksum } : {}),
    };
  }
  if (kind === "tree") {
    return {
      ...common,
      kind,
      diameterM: finiteNumber(source.diameterM, 4),
    };
  }
  return {
    ...common,
    kind,
    widthM: finiteNumber(source.widthM, kind === "wall" ? 8 : 6),
    depthM: finiteNumber(source.depthM, kind === "wall" ? 0.2 : 6),
    rotationDeg: finiteNumber(source.rotationDeg, 0),
  };
}

/**
 * Migra dados persistidos e preenche lacunas. Quando a configuração elétrica é
 * fornecida, sincroniza dimensões e contagens físicas com o sistema aprovado.
 */
export function normalizeNearShadingScene(
  input: unknown,
  electrical?: ElectricalConfiguration,
  tiltDeg?: number,
  azimuthDeg?: number,
): NearShadingSceneConfiguration {
  const source = recordValue(input);
  const moduleSource = recordValue(source.moduleGeometry);
  const fieldSource = recordValue(source.pvField);
  const selectedModule = electrical ? resolveModule(electrical) : null;
  const moduleWidth = selectedModule?.widthM ??
    finiteNumber(moduleSource.widthM, 1.134);
  const moduleHeight = selectedModule?.heightM ??
    finiteNumber(moduleSource.heightM, 2.278);
  const fallbackRows = electrical?.totalStrings ?? 1;
  const fallbackModulesPerRow = electrical?.modulesPerString ?? 1;
  const rawObstacles = Array.isArray(source.obstacles) ? source.obstacles : [];
  const obstacles = rawObstacles
    .map(normalizeObstacle)
    .filter((obstacle): obstacle is SceneObstacle => obstacle !== null);

  const normalizeField = (
    value: unknown,
    index: number,
  ): NearShadingPvField => {
    const field = recordValue(value);
    const id = nonEmptyString(field.id, index === 0 ? "pv-field-1" : `pv-field-${index + 1}`);
    return {
      id,
      subarrayId: nonEmptyString(field.subarrayId, id),
      label: nonEmptyString(field.label, index === 0 ? "Campo FV principal" : `Campo FV ${index + 1}`),
      originEastM: finiteNumber(field.originEastM, index * 20),
      originNorthM: finiteNumber(field.originNorthM, 0),
      rows: index === 0 && electrical
        ? fallbackRows
        : finiteNumber(field.rows, fallbackRows),
      modulesPerRow: index === 0 && electrical
        ? fallbackModulesPerRow
        : finiteNumber(field.modulesPerRow, fallbackModulesPerRow),
      rowPitchM: finiteNumber(field.rowPitchM, Math.max(3, moduleHeight * 1.5)),
      moduleGapM: finiteNumber(field.moduleGapM, 0.02),
      lowerEdgeHeightM: finiteNumber(field.lowerEdgeHeightM, 0.8),
      centerHeightM: finiteNumber(
        field.centerHeightM,
        finiteNumber(field.lowerEdgeHeightM, 0.8) +
          (moduleHeight * Math.sin(toRadians(finiteNumber(field.tiltDeg, tiltDeg ?? 20)))) / 2,
      ),
      tiltDeg: finiteNumber(field.tiltDeg, tiltDeg ?? 20),
      azimuthDeg: finiteNumber(field.azimuthDeg, azimuthDeg ?? 0),
      moduleWidthM: finiteNumber(field.moduleWidthM, moduleWidth),
      moduleHeightM: finiteNumber(field.moduleHeightM, moduleHeight),
    };
  };
  const primaryField = normalizeField(fieldSource, 0);
  const rawFields = Array.isArray(source.pvFields) ? source.pvFields : [];
  const persistedFields = rawFields.map(normalizeField);
  const activeFieldIndex = persistedFields.findIndex(
    (field) =>
      field.id === primaryField.id ||
      field.subarrayId === primaryField.subarrayId,
  );
  const normalizedFields = persistedFields.length
    ? activeFieldIndex >= 0
      ? persistedFields.map((field, index) =>
          index === activeFieldIndex ? primaryField : field,
        )
      : [primaryField, ...persistedFields]
    : [primaryField];
  const activeField =
    normalizedFields.find((field) => field.id === primaryField.id) ??
    normalizedFields[0] ??
    primaryField;

  return {
    schemaVersion: 3,
    enabled: source.enabled === true,
    coordinateSystem: "local-ENU",
    terrain: normalizeSceneTerrain(source.terrain),
    moduleGeometry: {
      widthM: activeField.moduleWidthM,
      heightM: activeField.moduleHeightM,
      orientation: "portrait",
    },
    pvField: activeField,
    pvFields: normalizedFields,
    obstacles,
    electricalEffectPercent: finiteNumber(
      source.electricalEffectPercent,
      100,
    ),
    ...(isObjectPosition(source.inverterPositionM)
      ? {
          inverterPositionM: {
            eastM: finiteNumber(source.inverterPositionM.eastM, 0),
            northM: finiteNumber(source.inverterPositionM.northM, 0),
          },
        }
      : {}),
  };
}

function referenceFieldOrientation(subarray: PvSubarrayConfiguration) {
  const orientation = subarray.orientation;
  if (orientation.kind === "fixed") {
    return { tiltDeg: orientation.tiltDeg, azimuthDeg: orientation.azimuthDeg };
  }
  if (orientation.kind === "single-axis") {
    return {
      tiltDeg: Math.abs(orientation.axisTiltDeg),
      azimuthDeg: normalizeDegrees(orientation.axisAzimuthDeg + 90),
    };
  }
  return {
    tiltDeg: orientation.nightStowTiltDeg,
    azimuthDeg: orientation.nightStowAzimuthDeg,
  };
}

/**
 * Sincroniza a cena global com todos os campos da planta. Posições ENU já
 * revisadas são preservadas; novos campos recebem uma separação visível e
 * determinística para que o usuário obrigatoriamente os revise no editor.
 */
export function normalizeNearShadingSceneForPlant(
  input: unknown,
  plant: PlantConfiguration,
  fallbackElectrical?: ElectricalConfiguration,
  tiltDeg?: number,
  azimuthDeg?: number,
): NearShadingSceneConfiguration {
  const primaryElectrical = plant.subarrays[0]?.electrical ?? fallbackElectrical;
  const base = normalizeNearShadingScene(
    input,
    primaryElectrical,
    tiltDeg,
    azimuthDeg,
  );
  let nextAutomaticEastM = 0;
  const fields = plant.subarrays.map((subarray, index): NearShadingPvField => {
    const selectedModule = resolveModule(subarray.electrical);
    const orientation = referenceFieldOrientation(subarray);
    const existing = base.pvFields.find(
      (field) => field.subarrayId === subarray.id || field.id === subarray.id,
    ) ?? (index === 0 ? base.pvField : undefined);
    const fieldWidthM =
      subarray.electrical.modulesPerString * selectedModule.widthM +
      Math.max(0, subarray.electrical.modulesPerString - 1) *
        (existing?.moduleGapM ?? 0.02);
    const originEastM = existing?.originEastM ?? nextAutomaticEastM;
    nextAutomaticEastM = Math.max(
      nextAutomaticEastM,
      originEastM + fieldWidthM + 12,
    );
    const centerHeightM = subarray.orientation.rows.centerHeightM;
    const lowerEdgeHeightM = Math.max(
      0.05,
      centerHeightM -
        (selectedModule.heightM * Math.sin(toRadians(orientation.tiltDeg))) / 2,
    );
    return {
      id: subarray.id,
      subarrayId: subarray.id,
      label: subarray.label,
      originEastM,
      originNorthM: existing?.originNorthM ?? 0,
      rows: Math.max(1, Math.round(subarray.electrical.totalStrings)),
      modulesPerRow: Math.max(
        1,
        Math.round(subarray.electrical.modulesPerString),
      ),
      rowPitchM: subarray.orientation.rows.pitchM,
      moduleGapM: existing?.moduleGapM ?? 0.02,
      lowerEdgeHeightM,
      centerHeightM,
      tiltDeg: orientation.tiltDeg,
      azimuthDeg: orientation.azimuthDeg,
      moduleWidthM: selectedModule.widthM,
      moduleHeightM: selectedModule.heightM,
    };
  });
  const activeId = base.pvField.subarrayId || base.pvField.id;
  const activeField =
    fields.find((field) => field.subarrayId === activeId) ?? fields[0] ?? base.pvField;
  return {
    ...base,
    pvField: activeField,
    pvFields: fields.length ? fields : [base.pvField],
    moduleGeometry: {
      widthM: activeField.moduleWidthM,
      heightM: activeField.moduleHeightM,
      orientation: "portrait",
    },
  };
}

/** Retorna uma vista imutável da cena com um campo como alvo do ray casting. */
export function nearShadingSceneForSubarray(
  scene: NearShadingSceneConfiguration,
  subarrayId: string,
  tiltDeg?: number,
  azimuthDeg?: number,
  rowOrientations?: { tiltDeg: number; azimuthDeg: number }[],
): NearShadingSceneConfiguration | null {
  const selected = scene.pvFields.find(
    (field) => field.subarrayId === subarrayId,
  );
  if (!selected) return null;
  const resolvedTilt = tiltDeg ?? selected.tiltDeg;
  const resolvedAzimuth = azimuthDeg ?? selected.azimuthDeg;
  const oriented: NearShadingPvField = {
    ...selected,
    tiltDeg: resolvedTilt,
    azimuthDeg: normalizeDegrees(resolvedAzimuth),
    rowOrientations,
    lowerEdgeHeightM: Math.max(
      0.05,
      selected.centerHeightM -
        (selected.moduleHeightM * Math.sin(toRadians(resolvedTilt))) / 2,
    ),
  };
  return {
    ...scene,
    pvField: oriented,
    pvFields: scene.pvFields.map((field) =>
      field.subarrayId === subarrayId ? oriented : field,
    ),
    moduleGeometry: {
      widthM: oriented.moduleWidthM,
      heightM: oriented.moduleHeightM,
      orientation: "portrait",
    },
  };
}

function pushRangeValidation(
  validations: NearShadingValidation[],
  id: string,
  label: string,
  value: number,
  minimum: number,
  maximum: number,
) {
  if (!Number.isFinite(value) || value < minimum || value > maximum) {
    validations.push({
      id,
      severity: "error",
      message: `${label} deve ficar entre ${minimum} e ${maximum}.`,
    });
  }
}

/** Valida geometria, vínculo string-linha e limites do modelo aproximado. */
export function validateNearShadingScene(
  scene: NearShadingSceneConfiguration,
  electrical?: ElectricalConfiguration,
): NearShadingValidation[] {
  const validations: NearShadingValidation[] = validateSceneTerrain(scene.terrain).map((issue) => ({
    id: issue.id,
    severity: issue.severity,
    message: issue.message,
  }));
  if (!scene.pvFields.length) {
    validations.push({
      id: "pv-fields-empty",
      severity: "error",
      message: "A cena deve conter ao menos um campo FV vinculado à planta.",
    });
  }
  const fieldIds = new Set<string>();
  for (const field of scene.pvFields) {
    if (!field.subarrayId.trim() || fieldIds.has(field.subarrayId)) {
      validations.push({
        id: `pv-field-link-${field.id}`,
        severity: "error",
        message: "Cada campo da cena deve possuir um vínculo único com o subarranjo elétrico.",
      });
    }
    fieldIds.add(field.subarrayId);
  }
  pushRangeValidation(
    validations,
    "module-width",
    "A largura do módulo",
    scene.moduleGeometry.widthM,
    0.1,
    5,
  );
  pushRangeValidation(
    validations,
    "module-height",
    "A altura do módulo",
    scene.moduleGeometry.heightM,
    0.1,
    5,
  );
  if (
    !Number.isInteger(scene.pvField.rows) ||
    scene.pvField.rows < 1 ||
    scene.pvField.rows > 8192
  ) {
    validations.push({
      id: "pv-rows",
      severity: "error",
      message: "A quantidade de linhas/strings deve ser um inteiro entre 1 e 8.192.",
    });
  }
  if (
    !Number.isInteger(scene.pvField.modulesPerRow) ||
    scene.pvField.modulesPerRow < 1 ||
    scene.pvField.modulesPerRow > 500
  ) {
    validations.push({
      id: "modules-per-row",
      severity: "error",
      message: "Os módulos por linha devem ser um inteiro entre 1 e 500.",
    });
  }
  pushRangeValidation(
    validations,
    "row-pitch",
    "O pitch entre linhas",
    scene.pvField.rowPitchM,
    0.1,
    500,
  );
  pushRangeValidation(
    validations,
    "module-gap",
    "O espaçamento entre módulos",
    scene.pvField.moduleGapM,
    0,
    1,
  );
  pushRangeValidation(
    validations,
    "lower-edge-height",
    "A altura da borda inferior",
    scene.pvField.lowerEdgeHeightM,
    0,
    100,
  );
  pushRangeValidation(
    validations,
    "tilt",
    "A inclinação do campo",
    scene.pvField.tiltDeg,
    0,
    90,
  );
  pushRangeValidation(
    validations,
    "azimuth",
    "O azimute do campo",
    scene.pvField.azimuthDeg,
    0,
    359.999999,
  );
  pushRangeValidation(
    validations,
    "electrical-effect",
    "A fração do efeito elétrico",
    scene.electricalEffectPercent,
    0,
    100,
  );
  if (
    !Number.isFinite(scene.pvField.originEastM) ||
    !Number.isFinite(scene.pvField.originNorthM)
  ) {
    validations.push({
      id: "field-origin",
      severity: "error",
      message: "A origem local do campo FV deve conter coordenadas finitas.",
    });
  }
  if (
    electrical &&
    Number.isInteger(scene.pvField.rows) &&
    scene.pvField.rows !== electrical.totalStrings
  ) {
    validations.push({
      id: "string-row-mismatch",
      severity: "error",
      message: `A cena possui ${scene.pvField.rows} linhas, mas o sistema elétrico possui ${electrical.totalStrings} strings.`,
    });
  }
  if (
    electrical &&
    Number.isInteger(scene.pvField.modulesPerRow) &&
    scene.pvField.modulesPerRow !== electrical.modulesPerString
  ) {
    validations.push({
      id: "module-count-mismatch",
      severity: "error",
      message: `Cada linha possui ${scene.pvField.modulesPerRow} módulos, mas a string elétrica possui ${electrical.modulesPerString}.`,
    });
  }

  const ids = new Set<string>();
  let hasTree = false;
  for (const [index, obstacle] of scene.obstacles.entries()) {
    if (!obstacle.id.trim()) {
      validations.push({
        id: `obstacle-id-${index}`,
        severity: "error",
        message: `O obstáculo ${index + 1} precisa de um identificador.`,
      });
    } else if (ids.has(obstacle.id)) {
      validations.push({
        id: `obstacle-id-duplicate-${obstacle.id}`,
        severity: "error",
        message: `O identificador de obstáculo “${obstacle.id}” está duplicado.`,
      });
    }
    ids.add(obstacle.id);
    if (
      !Number.isFinite(obstacle.xM) ||
      !Number.isFinite(obstacle.yM) ||
      !Number.isFinite(obstacle.heightM) ||
      obstacle.heightM <= 0 ||
      obstacle.heightM > 1000
    ) {
      validations.push({
        id: `obstacle-geometry-${obstacle.id || index}`,
        severity: "error",
        message: `Revise a posição e a altura de “${obstacle.name || `obstáculo ${index + 1}`}”.`,
      });
    }
    if (obstacle.kind === "mesh") {
      if (obstacle.vertices.length < 3 || obstacle.triangles.length < 1 || obstacle.vertices.length > 10_000 || obstacle.triangles.length > 20_000) {
        validations.push({ id: `mesh-size-${obstacle.id}`, severity: "error", message: `A malha “${obstacle.name}” precisa ter 3–10.000 vértices e 1–20.000 faces.` });
      }
      obstacle.triangles.forEach((triangle, triangleIndex) => {
        if (new Set(triangle).size !== 3 || triangle.some((vertex) => !Number.isInteger(vertex) || vertex < 0 || vertex >= obstacle.vertices.length)) {
          validations.push({ id: `mesh-face-${obstacle.id}-${triangleIndex}`, severity: "error", message: `A face ${triangleIndex + 1} da malha “${obstacle.name}” é inválida.` });
        }
      });
    } else if (obstacle.kind === "tree") {
      hasTree = true;
      if (
        !Number.isFinite(obstacle.diameterM) ||
        obstacle.diameterM <= 0 ||
        obstacle.diameterM > 500
      ) {
        validations.push({
          id: `tree-diameter-${obstacle.id || index}`,
          severity: "error",
          message: `O diâmetro de “${obstacle.name}” deve ficar entre 0 e 500 m.`,
        });
      }
    } else if (
      !Number.isFinite(obstacle.widthM) ||
      !Number.isFinite(obstacle.depthM) ||
      !Number.isFinite(obstacle.rotationDeg) ||
      obstacle.widthM <= 0 ||
      obstacle.depthM <= 0 ||
      obstacle.widthM > 2000 ||
      obstacle.depthM > 2000
    ) {
      validations.push({
        id: `prism-dimensions-${obstacle.id || index}`,
        severity: "error",
        message: `Revise largura, profundidade e rotação de “${obstacle.name}”.`,
      });
    }
  }

  const horizontalFieldDepth =
    scene.moduleGeometry.heightM *
    Math.cos(toRadians(clamp(scene.pvField.tiltDeg, 0, 90)));
  if (
    Number.isFinite(scene.pvField.rowPitchM) &&
    scene.pvField.rowPitchM + EPSILON < horizontalFieldDepth
  ) {
    validations.push({
      id: "row-overlap",
      severity: "warning",
      message: "O pitch é menor que a projeção horizontal da mesa; confirme possível sobreposição física.",
    });
  }
  if (scene.enabled && scene.obstacles.length === 0) {
    validations.push({
      id: "empty-scene",
      severity: "warning",
      message: "A cena não possui obstáculos externos; somente o sombreamento mútuo entre fileiras será considerado.",
    });
  }
  if (scene.enabled && hasTree) {
    validations.push({
      id: "opaque-tree-proxy",
      severity: "warning",
      message: "Árvores são aproximadas por cilindros opacos, sem transparência ou variação sazonal da copa.",
    });
  }
  if (
    scene.electricalEffectPercent > 0 &&
    (scene.pvField.rows > 1 ||
      (scene.enabled && scene.obstacles.length > 0))
  ) {
    validations.push({
      id: "partition-upper-bound",
      severity: "warning",
      message: "Cada fileira é tratada como uma string em ordem row-major; a parcela elétrica é um limite superior, não um cálculo de curvas I–V por MPPT.",
    });
  }
  if (
    scene.pvField.rows * scene.pvField.modulesPerRow * 4 >
    MAX_NEAR_SHADING_SURFACE_SAMPLES
  ) {
    validations.push({
      id: "sampling-cap",
      severity: "warning",
      message: `A cena excede ${MAX_NEAR_SHADING_SURFACE_SAMPLES.toLocaleString("pt-BR")} amostras; o motor usará amostragem estratificada determinística.`,
    });
  }
  return validations;
}

function rounded(value: number) {
  if (!Number.isFinite(value)) return value;
  const result = Math.round(value * 1e6) / 1e6;
  return Object.is(result, -0) ? 0 : result;
}

function canonicalObstacle(obstacle: SceneObstacle): SceneObstacle {
  const common = {
    id: obstacle.id,
    name: obstacle.name,
    xM: rounded(obstacle.xM),
    yM: rounded(obstacle.yM),
    heightM: rounded(obstacle.heightM),
  };
  if (obstacle.kind === "mesh") {
    return {
      ...common,
      kind: obstacle.kind,
      heightM: rounded(obstacle.heightM),
      rotationDeg: rounded(normalizeDegrees(obstacle.rotationDeg)),
      vertices: obstacle.vertices.map((vertex) => ({ x: rounded(vertex.x), y: rounded(vertex.y), z: rounded(vertex.z) })),
      triangles: obstacle.triangles.map((triangle) => [...triangle] as [number, number, number]),
      ...(obstacle.sourceChecksum ? { sourceChecksum: obstacle.sourceChecksum } : {}),
    };
  }
  if (obstacle.kind === "tree") {
    return {
      ...common,
      kind: obstacle.kind,
      diameterM: rounded(obstacle.diameterM),
    };
  }
  return {
    ...common,
    kind: obstacle.kind,
    widthM: rounded(obstacle.widthM),
    depthM: rounded(obstacle.depthM),
    rotationDeg: rounded(normalizeDegrees(obstacle.rotationDeg)),
  };
}

/** Forma serializável, arredondada e independente da ordem dos obstáculos. */
export function canonicalNearShadingScene(
  scene: NearShadingSceneConfiguration,
): NearShadingSceneConfiguration {
  const obstacles = scene.obstacles.map(canonicalObstacle).sort((first, second) =>
    JSON.stringify(first).localeCompare(JSON.stringify(second)),
  );
  const canonicalField = (field: NearShadingPvField): NearShadingPvField => ({
    id: field.id,
    subarrayId: field.subarrayId,
    label: field.label,
    originEastM: rounded(field.originEastM),
    originNorthM: rounded(field.originNorthM),
    rows: field.rows,
    modulesPerRow: field.modulesPerRow,
    rowPitchM: rounded(field.rowPitchM),
    moduleGapM: rounded(field.moduleGapM),
    lowerEdgeHeightM: rounded(field.lowerEdgeHeightM),
    centerHeightM: rounded(field.centerHeightM),
    tiltDeg: rounded(field.tiltDeg),
    azimuthDeg: rounded(normalizeDegrees(field.azimuthDeg)),
    moduleWidthM: rounded(field.moduleWidthM),
    moduleHeightM: rounded(field.moduleHeightM),
  });
  const fields = scene.pvFields
    .map(canonicalField)
    .sort((first, second) => first.subarrayId.localeCompare(second.subarrayId));
  const canonicalPrimaryField = fields[0] ?? canonicalField(scene.pvField);
  return {
    schemaVersion: 3,
    enabled: scene.enabled,
    coordinateSystem: "local-ENU",
    terrain: canonicalSceneTerrain(scene.terrain),
    moduleGeometry: {
      widthM: canonicalPrimaryField.moduleWidthM,
      heightM: canonicalPrimaryField.moduleHeightM,
      orientation: "portrait",
    },
    // A seleção ativa é estado de interface; não pode invalidar resultados.
    pvField: canonicalPrimaryField,
    pvFields: fields,
    obstacles,
    electricalEffectPercent: rounded(scene.electricalEffectPercent),
    ...(scene.inverterPositionM
      ? {
          inverterPositionM: {
            eastM: rounded(scene.inverterPositionM.eastM),
            northM: rounded(scene.inverterPositionM.northM),
          },
        }
      : {}),
  };
}

/** Fingerprint leve para invalidação de resultados e caches do motor de sombras. */
export function nearShadingSceneFingerprint(
  scene: NearShadingSceneConfiguration,
) {
  const serialized = JSON.stringify(canonicalNearShadingScene(scene));
  let hash = 0x811c9dc5;
  for (let index = 0; index < serialized.length; index += 1) {
    hash ^= serialized.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `near-shading-v2-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

function unitFactors(): NearShadingFactors {
  return {
    beamLinearFactor: 1,
    beamElectricalFactor: 1,
    combinedBeamFactor: 1,
    shadedFraction: 0,
    electricalAdditionalLossFraction: 0,
    affectedStrings: 0,
    affectedStringIndexes: [],
    sampledStrings: 0,
    sampleCount: 0,
  };
}

/** Visibilidade geométrica de uma direção do céu ou do solo, sem efeito elétrico. */
export function calculateNearShadingDirectionalVisibility(
  scene: NearShadingSceneConfiguration,
  elevationDeg: number,
  azimuthDeg: number,
) {
  if (
    (!hasActiveExternalGeometry(scene) &&
      scene.pvField.rows <= 1) ||
    !Number.isFinite(elevationDeg) ||
    !Number.isFinite(azimuthDeg)
  ) {
    return 1;
  }
  const direction = solarDirectionVector(elevationDeg, azimuthDeg);
  const shade = shadeForDirection(scene, direction);
  return clamp(1 - shade.shadedFraction, 0, 1);
}

/**
 * Calcula o beam por raios sobre amostras da área sensível. Cada linha é tratada
 * como uma string; tocar uma linha define o limite elétrico superior dessa string.
 */
export function calculateNearShadingFactors(
  scene: NearShadingSceneConfiguration,
  solarElevationDeg: number,
  solarAzimuthDeg: number,
): NearShadingFactors {
  if (
    (!hasActiveExternalGeometry(scene) &&
      scene.pvField.rows <= 1) ||
    !Number.isFinite(solarElevationDeg) ||
    !Number.isFinite(solarAzimuthDeg) ||
    solarElevationDeg <= 0
  ) {
    return unitFactors();
  }
  const direction = solarDirectionVector(
    solarElevationDeg,
    solarAzimuthDeg,
  );
  if (dot(pvFieldBasis(scene).normal, direction) <= EPSILON) {
    return unitFactors();
  }
  const shade = shadeForDirection(scene, direction);
  const shadedFraction = clamp(shade.shadedFraction, 0, 1);
  const stringLossFraction = Math.max(
    shadedFraction,
    shade.sampledStrings > 0
      ? shade.shadedRows.size / shade.sampledStrings
      : 0,
  );
  const beamLinearFactor = 1 - shadedFraction;
  const beamElectricalFactor = 1 - clamp(stringLossFraction, 0, 1);
  const effect = clamp(scene.electricalEffectPercent / 100, 0, 1);
  const combinedBeamFactor = clamp(
    beamLinearFactor +
      effect * (beamElectricalFactor - beamLinearFactor),
    0,
    beamLinearFactor,
  );
  return {
    beamLinearFactor,
    beamElectricalFactor,
    combinedBeamFactor,
    shadedFraction,
    electricalAdditionalLossFraction:
      beamLinearFactor - combinedBeamFactor,
    affectedStrings: shade.shadedRows.size,
    affectedStringIndexes: [...shade.shadedRows].sort(
      (first, second) => first - second,
    ),
    sampledStrings: shade.sampledStrings,
    sampleCount: shade.sampleCount,
  };
}

/** Integra numericamente a visibilidade isotrópica do céu e do solo. */
export function calculateNearShadingDiffuseFactors(
  scene: NearShadingSceneConfiguration,
): NearShadingDiffuseFactors {
  if (
    !hasActiveExternalGeometry(scene) &&
    scene.pvField.rows <= 1
  ) {
    return {
      skyDiffuseFactor: 1,
      albedoFactor: 1,
      surfaceSampleCount: 0,
      skyDirectionCount: 0,
      albedoDirectionCount: 0,
    };
  }
  const prepared = pvSurfaceSamples(scene);
  const normal = pvFieldBasis(scene).normal;
  let skyWeight = 0;
  let visibleSkyWeight = 0;
  let groundWeight = 0;
  let visibleGroundWeight = 0;
  let skyDirectionCount = 0;
  let albedoDirectionCount = 0;

  for (let elevationDeg = 5; elevationDeg < 90; elevationDeg += 10) {
    const solidAngleWeight = Math.cos(toRadians(elevationDeg));
    for (let azimuthDeg = 10; azimuthDeg < 360; azimuthDeg += 20) {
      const direction = solarDirectionVector(elevationDeg, azimuthDeg);
      const incidence = dot(normal, direction);
      if (incidence <= 0) continue;
      const weight = incidence * solidAngleWeight;
      const shade = shadeForDirection(scene, direction, prepared);
      skyWeight += weight;
      visibleSkyWeight += weight * (1 - shade.shadedFraction);
      skyDirectionCount += 1;
    }
  }

  for (let elevationDeg = -5; elevationDeg > -90; elevationDeg -= 10) {
    const solidAngleWeight = Math.cos(toRadians(elevationDeg));
    for (let azimuthDeg = 10; azimuthDeg < 360; azimuthDeg += 20) {
      const direction = solarDirectionVector(elevationDeg, azimuthDeg);
      const incidence = dot(normal, direction);
      if (incidence <= 0) continue;
      const weight = incidence * solidAngleWeight;
      const shade = shadeForDirection(scene, direction, prepared);
      groundWeight += weight;
      visibleGroundWeight += weight * (1 - shade.shadedFraction);
      albedoDirectionCount += 1;
    }
  }

  return {
    skyDiffuseFactor:
      skyWeight > 0 ? clamp(visibleSkyWeight / skyWeight, 0, 1) : 1,
    albedoFactor:
      groundWeight > 0
        ? clamp(visibleGroundWeight / groundWeight, 0, 1)
        : 1,
    surfaceSampleCount: prepared.samples.length,
    skyDirectionCount,
    albedoDirectionCount,
  };
}

function prismFootprint(
  obstacle: SceneBuildingObstacle | SceneWallObstacle | SceneParapetObstacle | SceneChimneyObstacle,
) {
  const rotation = toRadians(obstacle.rotationDeg);
  const widthAxis = { x: Math.cos(rotation), y: -Math.sin(rotation) };
  const depthAxis = { x: Math.sin(rotation), y: Math.cos(rotation) };
  const points: ShadowProjectionPoint[] = [];
  for (const widthSign of [-1, 1]) {
    for (const depthSign of [-1, 1]) {
      points.push({
        xM:
          obstacle.xM +
          widthAxis.x * widthSign * obstacle.widthM * 0.5 +
          depthAxis.x * depthSign * obstacle.depthM * 0.5,
        yM:
          obstacle.yM +
          widthAxis.y * widthSign * obstacle.widthM * 0.5 +
          depthAxis.y * depthSign * obstacle.depthM * 0.5,
      });
    }
  }
  return points;
}

function obstacleFootprint(obstacle: SceneObstacle) {
  if (obstacle.kind === "mesh") {
    const rotation = toRadians(obstacle.rotationDeg);
    const cosine = Math.cos(rotation);
    const sine = Math.sin(rotation);
    return convexHull(obstacle.vertices.map((vertex) => ({
      xM: obstacle.xM + vertex.x * cosine + vertex.y * sine,
      yM: obstacle.yM - vertex.x * sine + vertex.y * cosine,
    })));
  }
  if (obstacle.kind !== "tree") return prismFootprint(obstacle);
  const points: ShadowProjectionPoint[] = [];
  for (let index = 0; index < 16; index += 1) {
    const angle = (2 * Math.PI * index) / 16;
    points.push({
      xM: obstacle.xM + Math.cos(angle) * obstacle.diameterM * 0.5,
      yM: obstacle.yM + Math.sin(angle) * obstacle.diameterM * 0.5,
    });
  }
  return points;
}

function cross2d(
  origin: ShadowProjectionPoint,
  first: ShadowProjectionPoint,
  second: ShadowProjectionPoint,
) {
  return (
    (first.xM - origin.xM) * (second.yM - origin.yM) -
    (first.yM - origin.yM) * (second.xM - origin.xM)
  );
}

function convexHull(points: ShadowProjectionPoint[]) {
  const sorted = [...points].sort(
    (first, second) => first.xM - second.xM || first.yM - second.yM,
  );
  if (sorted.length <= 2) return sorted;
  const lower: ShadowProjectionPoint[] = [];
  for (const point of sorted) {
    while (
      lower.length >= 2 &&
      cross2d(lower[lower.length - 2], lower[lower.length - 1], point) <= 0
    ) {
      lower.pop();
    }
    lower.push(point);
  }
  const upper: ShadowProjectionPoint[] = [];
  for (const point of [...sorted].reverse()) {
    while (
      upper.length >= 2 &&
      cross2d(upper[upper.length - 2], upper[upper.length - 1], point) <= 0
    ) {
      upper.pop();
    }
    upper.push(point);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

/** Polígono convexo da sombra do obstáculo projetada no solo z=0, útil à UI. */
export function projectObstacleShadowToGround(
  obstacle: SceneObstacle,
  solarElevationDeg: number,
  solarAzimuthDeg: number,
): ShadowProjectionPoint[] {
  if (!Number.isFinite(solarElevationDeg) || solarElevationDeg <= 0) return [];
  const direction = solarDirectionVector(
    solarElevationDeg,
    solarAzimuthDeg,
  );
  if (direction.z <= EPSILON) return [];
  const footprint = obstacleFootprint(obstacle);
  const distance = obstacle.heightM / direction.z;
  const projectedTop = obstacle.kind === "mesh"
    ? obstacle.vertices.map((vertex) => ({
        xM: obstacle.xM + vertex.x - direction.x * (vertex.z / direction.z),
        yM: obstacle.yM + vertex.y - direction.y * (vertex.z / direction.z),
      }))
    : footprint.map((point) => ({
        xM: point.xM - direction.x * distance,
        yM: point.yM - direction.y * distance,
      }));
  return convexHull([...footprint, ...projectedTop]);
}

export function createDefaultNearShadingScene(
  electrical: ElectricalConfiguration,
  tiltDeg: number,
  azimuthDeg: number,
): NearShadingSceneConfiguration {
  const selectedModule = resolveModule(electrical);
  const primaryField: NearShadingPvField = {
    id: "pv-field-1",
    subarrayId: "pv-field-1",
    label: "Campo FV principal",
    originEastM: 0,
    originNorthM: 0,
    rows: electrical.totalStrings,
    modulesPerRow: electrical.modulesPerString,
    rowPitchM: Math.max(3, selectedModule.heightM * 1.5),
    moduleGapM: 0.02,
    lowerEdgeHeightM: 0.8,
    centerHeightM:
      0.8 + (selectedModule.heightM * Math.sin(toRadians(tiltDeg))) / 2,
    tiltDeg,
    azimuthDeg,
    moduleWidthM: selectedModule.widthM,
    moduleHeightM: selectedModule.heightM,
  };
  return {
    schemaVersion: 3,
    enabled: false,
    coordinateSystem: "local-ENU",
    terrain: { kind: "flat", elevationM: 0 },
    moduleGeometry: {
      widthM: selectedModule.widthM,
      heightM: selectedModule.heightM,
      orientation: "portrait",
    },
    pvField: primaryField,
    pvFields: [primaryField],
    obstacles: [],
    electricalEffectPercent: 100,
  };
}
