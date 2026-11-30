import type {
  PlantConfiguration,
  PvSubarrayConfiguration,
} from "./plant.ts";
import {
  normalizeNearShadingSceneForPlant,
  type NearShadingPvField,
  type NearShadingSceneConfiguration,
  type SceneObstacle,
} from "./shading.ts";

export const SYSTEM_AREA_MODEL_VERSION = "PVBR Site Area 0.1";

export type SystemAreaConstraint = {
  /** Área bruta informada pelo projetista, antes da reserva dos obstáculos. */
  grossAreaM2: number;
  /** Recuo horizontal aplicado ao redor de cada envelope de campo. */
  fieldSetbackM: number;
  /** Reserva footprints e impede sobreposição com os obstáculos da cena. */
  respectSceneObstacles: boolean;
};

export type SystemFieldArea = {
  subarrayId: string;
  label: string;
  rows: number;
  modulesPerRow: number;
  moduleCount: number;
  widthM: number;
  depthM: number;
  collectorGroundProjectionM: number;
  rowPitchM: number;
  footprintAreaM2: number;
};

export type SystemAreaCollision = {
  kind: "field-field" | "field-obstacle";
  firstLabel: string;
  secondLabel: string;
};

export type SystemAreaAssessment = {
  version: typeof SYSTEM_AREA_MODEL_VERSION;
  sceneConfiguration: NearShadingSceneConfiguration;
  grossAreaM2: number | null;
  obstacleReservedAreaM2: number;
  usableAreaM2: number | null;
  occupiedAreaM2: number;
  utilizationPercent: number | null;
  totalModules: number;
  feasible: boolean;
  fields: SystemFieldArea[];
  collisions: SystemAreaCollision[];
};

type Point2d = { x: number; y: number };

const EPSILON = 1e-7;

function radians(value: number) {
  return (value * Math.PI) / 180;
}

function polygonArea(points: Point2d[]) {
  if (points.length < 3) return 0;
  let twiceArea = 0;
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index];
    const next = points[(index + 1) % points.length];
    twiceArea += current.x * next.y - next.x * current.y;
  }
  return Math.abs(twiceArea) / 2;
}

function cross(origin: Point2d, first: Point2d, second: Point2d) {
  return (
    (first.x - origin.x) * (second.y - origin.y) -
    (first.y - origin.y) * (second.x - origin.x)
  );
}

function convexHull(points: Point2d[]) {
  const sorted = [...points].sort(
    (first, second) => first.x - second.x || first.y - second.y,
  );
  if (sorted.length <= 2) return sorted;
  const lower: Point2d[] = [];
  for (const point of sorted) {
    while (
      lower.length >= 2 &&
      cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0
    ) {
      lower.pop();
    }
    lower.push(point);
  }
  const upper: Point2d[] = [];
  for (const point of [...sorted].reverse()) {
    while (
      upper.length >= 2 &&
      cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0
    ) {
      upper.pop();
    }
    upper.push(point);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

function prismFootprint(
  obstacle: Exclude<SceneObstacle, { kind: "tree" | "mesh" }>,
) {
  const rotation = radians(obstacle.rotationDeg);
  const widthAxis = { x: Math.cos(rotation), y: -Math.sin(rotation) };
  const depthAxis = { x: Math.sin(rotation), y: Math.cos(rotation) };
  const points: Point2d[] = [];
  for (const widthSign of [-1, 1]) {
    for (const depthSign of [-1, 1]) {
      points.push({
        x:
          obstacle.xM +
          widthAxis.x * widthSign * obstacle.widthM * 0.5 +
          depthAxis.x * depthSign * obstacle.depthM * 0.5,
        y:
          obstacle.yM +
          widthAxis.y * widthSign * obstacle.widthM * 0.5 +
          depthAxis.y * depthSign * obstacle.depthM * 0.5,
      });
    }
  }
  return convexHull(points);
}

function obstacleFootprint(obstacle: SceneObstacle) {
  if (obstacle.kind === "mesh") {
    const rotation = radians(obstacle.rotationDeg);
    const cosine = Math.cos(rotation);
    const sine = Math.sin(rotation);
    return convexHull(
      obstacle.vertices.map((vertex) => ({
        x: obstacle.xM + vertex.x * cosine + vertex.y * sine,
        y: obstacle.yM - vertex.x * sine + vertex.y * cosine,
      })),
    );
  }
  if (obstacle.kind !== "tree") return prismFootprint(obstacle);
  return Array.from({ length: 32 }, (_, index) => {
    const angle = (2 * Math.PI * index) / 32;
    return {
      x: obstacle.xM + Math.cos(angle) * obstacle.diameterM * 0.5,
      y: obstacle.yM + Math.sin(angle) * obstacle.diameterM * 0.5,
    };
  });
}

function maximumCollectorGroundProjection(
  subarray: PvSubarrayConfiguration,
  field: NearShadingPvField,
) {
  const collectorWidth = Math.max(
    field.moduleHeightM,
    subarray.orientation.rows.collectorWidthM,
  );
  if (subarray.orientation.kind !== "fixed") return collectorWidth;
  const tilts = [
    subarray.orientation.tiltDeg,
    subarray.orientation.seasonalTilt?.summerTiltDeg,
    subarray.orientation.seasonalTilt?.winterTiltDeg,
    ...(field.rowOrientations?.map((orientation) => orientation.tiltDeg) ?? []),
  ].filter((value): value is number => Number.isFinite(value));
  return Math.max(
    0.05,
    ...tilts.map((tiltDeg) =>
      Math.abs(collectorWidth * Math.cos(radians(tiltDeg))),
    ),
  );
}

function fieldGeometry(
  subarray: PvSubarrayConfiguration,
  field: NearShadingPvField,
  setbackM: number,
) {
  const rows = Math.max(1, Math.round(field.rows));
  const modulesPerRow = Math.max(1, Math.round(field.modulesPerRow));
  const widthM =
    modulesPerRow * field.moduleWidthM +
    Math.max(0, modulesPerRow - 1) * field.moduleGapM;
  const collectorGroundProjectionM = maximumCollectorGroundProjection(
    subarray,
    field,
  );
  const depthM =
    Math.max(0, rows - 1) * field.rowPitchM +
    collectorGroundProjectionM;
  const envelopeWidthM = widthM + 2 * setbackM;
  const envelopeDepthM = depthM + 2 * setbackM;
  const azimuth = radians(field.azimuthDeg);
  const baseline = { x: Math.cos(azimuth), y: -Math.sin(azimuth) };
  const facing = { x: Math.sin(azimuth), y: Math.cos(azimuth) };
  const polygon: Point2d[] = [
    { baseline: -1, facing: -1 },
    { baseline: 1, facing: -1 },
    { baseline: 1, facing: 1 },
    { baseline: -1, facing: 1 },
  ].map((signs) => ({
    x:
      field.originEastM +
      baseline.x * signs.baseline * envelopeWidthM * 0.5 +
      facing.x * signs.facing * envelopeDepthM * 0.5,
    y:
      field.originNorthM +
      baseline.y * signs.baseline * envelopeWidthM * 0.5 +
      facing.y * signs.facing * envelopeDepthM * 0.5,
  }));
  return {
    detail: {
      subarrayId: subarray.id,
      label: subarray.label,
      rows,
      modulesPerRow,
      moduleCount: rows * modulesPerRow,
      widthM,
      depthM,
      collectorGroundProjectionM,
      rowPitchM: field.rowPitchM,
      footprintAreaM2: envelopeWidthM * envelopeDepthM,
    } satisfies SystemFieldArea,
    polygon,
  };
}

function projection(points: Point2d[], axis: Point2d) {
  let minimum = Number.POSITIVE_INFINITY;
  let maximum = Number.NEGATIVE_INFINITY;
  for (const point of points) {
    const value = point.x * axis.x + point.y * axis.y;
    minimum = Math.min(minimum, value);
    maximum = Math.max(maximum, value);
  }
  return { minimum, maximum };
}

function convexPolygonsOverlap(first: Point2d[], second: Point2d[]) {
  if (first.length < 3 || second.length < 3) return false;
  for (const polygon of [first, second]) {
    for (let index = 0; index < polygon.length; index += 1) {
      const current = polygon[index];
      const next = polygon[(index + 1) % polygon.length];
      const axis = { x: -(next.y - current.y), y: next.x - current.x };
      const length = Math.hypot(axis.x, axis.y);
      if (length <= EPSILON) continue;
      axis.x /= length;
      axis.y /= length;
      const firstProjection = projection(first, axis);
      const secondProjection = projection(second, axis);
      if (
        firstProjection.maximum <= secondProjection.minimum + EPSILON ||
        secondProjection.maximum <= firstProjection.minimum + EPSILON
      ) {
        return false;
      }
    }
  }
  return true;
}

export function assessSystemArea(options: {
  plantConfiguration: PlantConfiguration;
  sceneConfiguration?: NearShadingSceneConfiguration;
  constraint?: SystemAreaConstraint;
}): SystemAreaAssessment {
  const setbackM = Math.max(0, options.constraint?.fieldSetbackM ?? 0);
  const sceneConfiguration = normalizeNearShadingSceneForPlant(
    options.sceneConfiguration,
    options.plantConfiguration,
    options.plantConfiguration.subarrays[0]?.electrical,
  );
  const fieldGeometries = options.plantConfiguration.subarrays.map(
    (subarray) => {
      const field =
        sceneConfiguration.pvFields.find(
          (entry) => entry.subarrayId === subarray.id,
        ) ?? sceneConfiguration.pvField;
      return fieldGeometry(subarray, field, setbackM);
    },
  );
  const obstaclePolygons = options.constraint?.respectSceneObstacles
    ? sceneConfiguration.obstacles.map((obstacle) => ({
        obstacle,
        polygon: obstacleFootprint(obstacle),
      }))
    : [];
  const collisions: SystemAreaCollision[] = [];
  for (let firstIndex = 0; firstIndex < fieldGeometries.length; firstIndex += 1) {
    for (
      let secondIndex = firstIndex + 1;
      secondIndex < fieldGeometries.length;
      secondIndex += 1
    ) {
      if (
        convexPolygonsOverlap(
          fieldGeometries[firstIndex].polygon,
          fieldGeometries[secondIndex].polygon,
        )
      ) {
        collisions.push({
          kind: "field-field",
          firstLabel: fieldGeometries[firstIndex].detail.label,
          secondLabel: fieldGeometries[secondIndex].detail.label,
        });
      }
    }
    for (const obstacle of obstaclePolygons) {
      if (
        convexPolygonsOverlap(
          fieldGeometries[firstIndex].polygon,
          obstacle.polygon,
        )
      ) {
        collisions.push({
          kind: "field-obstacle",
          firstLabel: fieldGeometries[firstIndex].detail.label,
          secondLabel: obstacle.obstacle.name,
        });
      }
    }
  }
  const occupiedAreaM2 = fieldGeometries.reduce(
    (sum, field) => sum + field.detail.footprintAreaM2,
    0,
  );
  const obstacleReservedAreaM2 = obstaclePolygons.reduce(
    (sum, obstacle) => sum + polygonArea(obstacle.polygon),
    0,
  );
  const grossAreaM2 = options.constraint?.grossAreaM2 ?? null;
  const usableAreaM2 =
    grossAreaM2 === null
      ? null
      : Math.max(0, grossAreaM2 - obstacleReservedAreaM2);
  const utilizationPercent =
    usableAreaM2 === null
      ? null
      : usableAreaM2 > 0
        ? (occupiedAreaM2 / usableAreaM2) * 100
        : Number.POSITIVE_INFINITY;
  return {
    version: SYSTEM_AREA_MODEL_VERSION,
    sceneConfiguration,
    grossAreaM2,
    obstacleReservedAreaM2,
    usableAreaM2,
    occupiedAreaM2,
    utilizationPercent,
    totalModules: fieldGeometries.reduce(
      (sum, field) => sum + field.detail.moduleCount,
      0,
    ),
    feasible:
      (usableAreaM2 === null ||
        occupiedAreaM2 <= usableAreaM2 + EPSILON) &&
      collisions.length === 0,
    fields: fieldGeometries.map((field) => field.detail),
    collisions,
  };
}

export function areaViolationMessage(assessment: SystemAreaAssessment) {
  if (assessment.collisions.length) {
    const collision = assessment.collisions[0];
    return (
      collision.firstLabel +
      " sobrepõe " +
      collision.secondLabel +
      " considerando o recuo informado."
    );
  }
  if (
    assessment.usableAreaM2 !== null &&
    assessment.occupiedAreaM2 > assessment.usableAreaM2 + EPSILON
  ) {
    return (
      "O arranjo ocupa " +
      assessment.occupiedAreaM2.toFixed(1) +
      " m², acima dos " +
      assessment.usableAreaM2.toFixed(1) +
      " m² úteis."
    );
  }
  return null;
}
