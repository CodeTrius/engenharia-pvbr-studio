"use client";

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import type { ProjectLocation } from "./climate-types";
import {
  calculateElectricalDesign,
  type ElectricalConfiguration,
} from "./electrical";
import {
  calculateSolarPosition,
  type SimulationConfiguration,
} from "./simulation";
import {
  createDefaultNearShadingScene,
  nearShadingSceneForSubarray,
  normalizeNearShadingScene,
  normalizeNearShadingSceneForPlant,
  projectObstacleShadowToGround,
  validateNearShadingScene,
  type NearShadingSceneConfiguration,
  type NearShadingPvField,
  type SceneObstacle,
} from "./shading";
import type { PlantConfiguration } from "./plant";
import Scene3D from "./scene-3d";
import { parseTerrainCsv, parseTerrainKml } from "./terrain";
import { parseXyzPointCloud } from "./scene-lidar";
import { parseWavefrontObj } from "./scene-mesh";
import { parseDxfScene, type DxfUnit } from "./scene-dxf";

export type SceneStudioProject = {
  id: string;
  name: string;
  type: string;
  capacityKwp: number;
  location?: ProjectLocation;
  system?: ElectricalConfiguration;
  simulationConfiguration?: SimulationConfiguration;
  sceneConfiguration?: NearShadingSceneConfiguration;
  plantConfiguration?: PlantConfiguration;
  sceneNeedsReview?: boolean;
};

type SceneStudioProps = {
  project: SceneStudioProject;
  onBack: () => void;
  onSave: (scene: NearShadingSceneConfiguration) => void;
};

type ObstacleKind = "building" | "wall" | "tree" | "parapet" | "chimney" | "mesh";
type SelectedItem = "pv-field" | string | null;
type PreviewDate = { month: number; day: number; hour: number };
type ValidationMessage = {
  id: string;
  severity: "error" | "warning";
  message: string;
};

type EditableObstacle = {
  id: string;
  name: string;
  kind: ObstacleKind;
  xM: number;
  yM: number;
  widthM?: number;
  depthM?: number;
  heightM: number;
  rotationDeg?: number;
  diameterM?: number;
  vertices?: Array<{ x: number; y: number; z: number }>;
  triangles?: Array<[number, number, number]>;
};

type Point = { x: number; y: number };
type CanvasTransform = {
  width: number;
  height: number;
  scale: number;
  centerX: number;
  centerY: number;
  worldCenterX: number;
  worldCenterY: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
};

const MONTHS = [
  "Janeiro",
  "Fevereiro",
  "Março",
  "Abril",
  "Maio",
  "Junho",
  "Julho",
  "Agosto",
  "Setembro",
  "Outubro",
  "Novembro",
  "Dezembro",
];

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const MAX_OBSTACLES = 20;
const CANVAS_PADDING = 48;

const FALLBACK_ELECTRICAL_CONFIGURATION: ElectricalConfiguration = {
  moduleId: "pvbr-topcon-580",
  inverterId: "pvbr-string-60",
  modulesPerString: 13,
  totalStrings: 1,
  inverterCount: 1,
  minimumAmbientTemperatureC: -5,
  minimumCellOperatingTemperatureC: 20,
  maximumCellTemperatureC: 70,
  shortCircuitSafetyFactor: 1.25,
};

function readLocaleNumber(value: string) {
  const parsed = Number(value.trim().replace(",", "."));
  return Number.isFinite(parsed) ? parsed : null;
}

function formatNumber(value: number, digits = 1) {
  return value.toLocaleString("pt-BR", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

function dayOfYear(month: number, day: number) {
  return DAYS_IN_MONTH.slice(0, month - 1).reduce((sum, days) => sum + days, 0) + day;
}

function normalizeAngle(value: number) {
  return ((value % 360) + 360) % 360;
}

function estimateTimeZone(longitude: number) {
  return clamp(Math.round(longitude / 15), -5, -2);
}

function editableObstacle(obstacle: SceneObstacle) {
  return obstacle as unknown as EditableObstacle;
}

function obstacleKind(obstacle: SceneObstacle): ObstacleKind {
  const item = editableObstacle(obstacle);
  return item.kind;
}

function obstacleLabel(obstacle: SceneObstacle) {
  const item = editableObstacle(obstacle);
  const kind = obstacleKind(obstacle);
  return item.name.trim() || (kind === "building" ? "Prédio" : kind === "wall" ? "Muro" : kind === "parapet" ? "Parapeito" : kind === "chimney" ? "Chaminé" : kind === "mesh" ? "Malha 3D" : "Árvore");
}

function obstacleValue(
  obstacle: SceneObstacle,
  field: "eastM" | "northM" | "widthM" | "depthM" | "heightM" | "rotationDeg",
) {
  const item = editableObstacle(obstacle);
  if (field === "eastM") return item.xM;
  if (field === "northM") return item.yM;
  if (field === "widthM") {
    if (item.kind === "mesh") return Math.max(0.1, ...(item.vertices ?? []).map((vertex) => vertex.x)) - Math.min(0, ...(item.vertices ?? []).map((vertex) => vertex.x));
    return item.kind === "tree" ? item.diameterM ?? 1 : item.widthM ?? 1;
  }
  if (field === "depthM") {
    if (item.kind === "mesh") return Math.max(0.1, ...(item.vertices ?? []).map((vertex) => vertex.y)) - Math.min(0, ...(item.vertices ?? []).map((vertex) => vertex.y));
    return item.kind === "tree" ? item.diameterM ?? 1 : item.depthM ?? 1;
  }
  if (field === "heightM") return item.heightM;
  return item.rotationDeg ?? 0;
}

function updateObstacleValue(
  obstacle: SceneObstacle,
  field: "eastM" | "northM" | "widthM" | "depthM" | "heightM" | "rotationDeg",
  value: number,
) {
  const item = editableObstacle(obstacle);
  const kind = obstacleKind(obstacle);
  const next: EditableObstacle = { ...item };

  if (field === "eastM") {
    next.xM = value;
  } else if (field === "northM") {
    next.yM = value;
  } else if (field === "widthM") {
    if (kind === "mesh") return obstacle;
    if (kind === "tree") next.diameterM = value;
    else next.widthM = value;
  } else if (field === "depthM") {
    if (kind === "mesh") return obstacle;
    if (kind === "tree") next.diameterM = value;
    else next.depthM = value;
  } else if (field === "heightM") {
    if (kind === "mesh") return obstacle;
    next.heightM = value;
  } else {
    next.rotationDeg = normalizeAngle(value);
  }

  return next as unknown as SceneObstacle;
}

function createObstacle(kind: ObstacleKind, index: number): SceneObstacle {
  if (kind === "mesh") throw new Error("Malhas devem ser importadas de um arquivo OBJ.");
  const id = `scene-${kind}-${Date.now()}-${index}`;
  const common = {
    id,
    name: `${kind === "building" ? "Prédio" : kind === "wall" ? "Muro" : kind === "parapet" ? "Parapeito" : kind === "chimney" ? "Chaminé" : "Árvore"} ${index}`,
    xM: 14 + index * 2,
    yM: 8 - index * 2,
    heightM: kind === "wall" ? 2.5 : kind === "tree" ? 7 : kind === "parapet" ? 1.2 : kind === "chimney" ? 2 : 6,
  };
  if (kind === "tree") {
    return { ...common, kind, diameterM: 5 };
  }
  return {
    ...common,
    kind,
    widthM: kind === "wall" ? 12 : kind === "parapet" ? 10 : kind === "chimney" ? 0.8 : 10,
    depthM: kind === "wall" ? 0.3 : kind === "parapet" ? 0.3 : kind === "chimney" ? 0.8 : 7,
    rotationDeg: 0,
  };
}

function validationMessages(value: unknown): ValidationMessage[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry, index) => {
    if (!entry || typeof entry !== "object") return [];
    const record = entry as Record<string, unknown>;
    const severity = record.severity === "error" ? "error" : "warning";
    const message = [record.message, record.detail, record.title].find(
      (candidate) => typeof candidate === "string" && candidate.trim(),
    );
    return typeof message === "string"
      ? [{ id: typeof record.id === "string" ? record.id : `scene-validation-${index}`, severity, message }]
      : [];
  });
}

function rotatePoint(point: Point, angleDeg: number): Point {
  const angle = (angleDeg * Math.PI) / 180;
  return {
    x: point.x * Math.cos(angle) - point.y * Math.sin(angle),
    y: point.x * Math.sin(angle) + point.y * Math.cos(angle),
  };
}

function rectangleCorners(
  eastM: number,
  northM: number,
  widthM: number,
  depthM: number,
  rotationDeg: number,
) {
  return [
    { x: -widthM / 2, y: -depthM / 2 },
    { x: widthM / 2, y: -depthM / 2 },
    { x: widthM / 2, y: depthM / 2 },
    { x: -widthM / 2, y: depthM / 2 },
  ].map((point) => {
    const rotated = rotatePoint(point, -rotationDeg);
    return { x: eastM + rotated.x, y: northM + rotated.y };
  });
}

function createTransform(
  width: number,
  height: number,
  scene: NearShadingSceneConfiguration,
): CanvasTransform {
  const points: Point[] = [];
  for (const field of scene.pvFields) {
    const azimuth = (field.azimuthDeg * Math.PI) / 180;
    const facing = { x: Math.sin(azimuth), y: Math.cos(azimuth) };
    const baseline = { x: Math.cos(azimuth), y: -Math.sin(azimuth) };
    const fieldWidth =
      field.modulesPerRow * field.moduleWidthM +
      Math.max(0, field.modulesPerRow - 1) * field.moduleGapM;
    const fieldDepth =
      Math.max(0, field.rows - 1) * field.rowPitchM +
      field.moduleHeightM * Math.cos((field.tiltDeg * Math.PI) / 180);
    for (const widthSign of [-1, 1]) {
      for (const depthSign of [-1, 1]) {
        points.push({
          x:
            field.originEastM +
            baseline.x * widthSign * fieldWidth * 0.5 +
            facing.x * depthSign * fieldDepth * 0.5,
          y:
            field.originNorthM +
            baseline.y * widthSign * fieldWidth * 0.5 +
            facing.y * depthSign * fieldDepth * 0.5,
        });
      }
    }
  }
  scene.obstacles.forEach((obstacle) => {
    const radius =
      obstacle.kind === "tree"
        ? obstacle.diameterM * 0.5
        : obstacle.kind === "mesh"
          ? Math.max(0.5, ...obstacle.vertices.map((vertex) => Math.hypot(vertex.x, vertex.y)))
          : Math.hypot(obstacle.widthM, obstacle.depthM) * 0.5;
    points.push(
      { x: obstacle.xM - radius, y: obstacle.yM - radius },
      { x: obstacle.xM + radius, y: obstacle.yM + radius },
    );
  });
  const rawMinX = Math.min(...points.map((point) => point.x));
  const rawMaxX = Math.max(...points.map((point) => point.x));
  const rawMinY = Math.min(...points.map((point) => point.y));
  const rawMaxY = Math.max(...points.map((point) => point.y));
  const marginM = Math.max(5, Math.max(rawMaxX - rawMinX, rawMaxY - rawMinY) * 0.08);
  const minX = rawMinX - marginM;
  const maxX = rawMaxX + marginM;
  const minY = rawMinY - marginM;
  const maxY = rawMaxY + marginM;
  const worldWidth = Math.max(10, maxX - minX);
  const worldHeight = Math.max(10, maxY - minY);
  return {
    width,
    height,
    scale: Math.max(
      0.15,
      Math.min(
        20,
        (width - CANVAS_PADDING * 2) / worldWidth,
        (height - CANVAS_PADDING * 2) / worldHeight,
      ),
    ),
    centerX: width / 2,
    centerY: height / 2,
    worldCenterX: (minX + maxX) / 2,
    worldCenterY: (minY + maxY) / 2,
    minX,
    maxX,
    minY,
    maxY,
  };
}

function worldToCanvas(point: Point, transform: CanvasTransform) {
  return {
    x:
      transform.centerX +
      (point.x - transform.worldCenterX) * transform.scale,
    y:
      transform.centerY -
      (point.y - transform.worldCenterY) * transform.scale,
  };
}

function drawPolygon(
  context: CanvasRenderingContext2D,
  points: Point[],
  transform: CanvasTransform,
) {
  if (!points.length) return;
  const first = worldToCanvas(points[0], transform);
  context.beginPath();
  context.moveTo(first.x, first.y);
  points.slice(1).forEach((point) => {
    const next = worldToCanvas(point, transform);
    context.lineTo(next.x, next.y);
  });
  context.closePath();
}

function NumericField({
  label,
  value,
  onValue,
  unit,
  min,
  max,
  step = 0.1,
  disabled = false,
}: {
  label: string;
  value: number;
  onValue: (value: number) => void;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
}) {
  const hintId = useId();
  const errorId = useId();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(value));
  const parsedDraft = readLocaleNumber(draft);
  const currentNumericValue = editing
    ? parsedDraft
    : Number.isFinite(value)
      ? value
      : null;
  const invalidValue = Boolean(
    !disabled &&
      (currentNumericValue === null ||
        (min !== undefined && currentNumericValue < min) ||
        (max !== undefined && currentNumericValue > max)),
  );
  const describedBy = [unit ? hintId : "", invalidValue ? errorId : ""]
    .filter(Boolean)
    .join(" ") || undefined;

  return (
    <label className="scene-field">
      <span>{label}</span>
      <div className="scene-input-unit">
        <input
          aria-describedby={describedBy}
          aria-invalid={invalidValue || undefined}
          disabled={disabled}
          inputMode="decimal"
          max={max}
          min={min}
          onBlur={() => setEditing(false)}
          onChange={(event) => {
            setDraft(event.target.value);
            const parsed = readLocaleNumber(event.target.value);
            if (parsed !== null) onValue(parsed);
          }}
          onFocus={() => {
            setDraft(String(value));
            setEditing(true);
          }}
          step={step}
          type="text"
          value={editing ? draft : Number.isFinite(value) ? String(value) : ""}
        />
        {unit && <b id={hintId}>{unit}</b>}
      </div>
      {invalidValue && (
        <small className="scene-field-error" id={errorId}>
          Informe um número válido{min !== undefined ? ` a partir de ${min}` : ""}{max !== undefined ? ` até ${max}` : ""}.
        </small>
      )}
    </label>
  );
}

export default function SceneStudio({
  project,
  onBack,
  onSave,
}: SceneStudioProps) {
  const [is3DView, setIs3DView] = useState(true);
  const effectiveSystem = project.system ?? FALLBACK_ELECTRICAL_CONFIGURATION;
  const electrical = project.system
    ? calculateElectricalDesign(project.system)
    : null;
  const expectedModules = project.plantConfiguration
    ? project.plantConfiguration.subarrays.reduce(
        (total, subarray) =>
          total +
          subarray.electrical.totalStrings *
            subarray.electrical.modulesPerString,
        0,
      )
    : electrical?.totalModules ?? 0;
  const defaultScene = useMemo(
    () =>
      createDefaultNearShadingScene(
        effectiveSystem,
        project.simulationConfiguration?.tiltDeg ?? 20,
        project.simulationConfiguration?.azimuthDeg ?? 0,
      ),
    [
      effectiveSystem,
      project.simulationConfiguration?.azimuthDeg,
      project.simulationConfiguration?.tiltDeg,
    ],
  );
  const [initialScene] = useState(() => {
    return project.plantConfiguration
      ? normalizeNearShadingSceneForPlant(
          project.sceneConfiguration ?? defaultScene,
          project.plantConfiguration,
          effectiveSystem,
          project.simulationConfiguration?.tiltDeg,
          project.simulationConfiguration?.azimuthDeg,
        )
      : normalizeNearShadingScene(
          project.sceneConfiguration ?? defaultScene,
          effectiveSystem,
          project.simulationConfiguration?.tiltDeg,
          project.simulationConfiguration?.azimuthDeg,
        );
  });
  const [scene, setScene] = useState<NearShadingSceneConfiguration>(() =>
    project.plantConfiguration
      ? normalizeNearShadingSceneForPlant(
          initialScene,
          project.plantConfiguration,
          effectiveSystem,
          project.simulationConfiguration?.tiltDeg,
          project.simulationConfiguration?.azimuthDeg,
        )
      : normalizeNearShadingScene(
          initialScene,
          effectiveSystem,
          project.simulationConfiguration?.tiltDeg,
          project.simulationConfiguration?.azimuthDeg,
        ),
  );
  const [selectedItem, setSelectedItem] = useState<SelectedItem>("pv-field");
  const [preview, setPreview] = useState<PreviewDate>({ month: 9, day: 21, hour: 15 });
  const [liveMessage, setLiveMessage] = useState("");
  const [terrainFileState, setTerrainFileState] = useState<{ name: string; error: string | null } | null>(null);
  const [meshFileState, setMeshFileState] = useState<{ name: string; error: string | null } | null>(null);
  const [dxfFileState, setDxfFileState] = useState<{ name: string; error: string | null; warnings?: string[] } | null>(null);
  const [dxfUnit, setDxfUnit] = useState<DxfUnit>("m");
  /** Guardado para reinterpretar sem pedir o arquivo de novo ao trocar a unidade. */
  const [dxfContents, setDxfContents] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const canvasWrapRef = useRef<HTMLDivElement>(null);

  /**
   * Arrasto de um campo na cena 3D.
   *
   * `Scene3D` chamava `onFieldMove={handleFieldMove}` e a função não existia em
   * lugar nenhum — arrastar um campo não fazia nada. Os irmãos `onObstacleMove`
   * e `onInverterMove` são funções inline logo abaixo; só esta foi escrita como
   * referência a um nome que ninguém declarou.
   *
   * `pvField` e `pvFields` guardam o mesmo campo em dois lugares, e
   * `changeActiveField` mantém os dois em sincronia. Mover só a lista deixaria
   * o campo ativo com a posição antiga, e o motor lê o ativo.
   */
  const handleFieldMove = (id: string, eastM: number, northM: number) => {
    if (!Number.isFinite(eastM) || !Number.isFinite(northM)) return;
    setScene((current) => {
      const moved = current.pvFields.map((field) =>
        field.id === id
          ? { ...field, originEastM: eastM, originNorthM: northM }
          : field,
      );
      return {
        ...current,
        pvFields: moved,
        pvField:
          current.pvField.id === id
            ? { ...current.pvField, originEastM: eastM, originNorthM: northM }
            : current.pvField,
      };
    });
  };

  const changeActiveField = (changes: Partial<NearShadingPvField>) => {
    setScene((current) => {
      const active = { ...current.pvField, ...changes };
      return {
        ...current,
        pvField: active,
        pvFields: current.pvFields.map((field) =>
          field.subarrayId === active.subarrayId ? active : field,
        ),
        moduleGeometry: {
          widthM: active.moduleWidthM,
          heightM: active.moduleHeightM,
          orientation: "portrait",
        },
      };
    });
  };

  const selectPvField = (subarrayId: string) => {
    setScene((current) =>
      nearShadingSceneForSubarray(current, subarrayId) ?? current,
    );
    setSelectedItem("pv-field");
  };

  const latitude = project.location?.latitude ?? -20;
  const longitude = project.location?.longitude ?? -47;
  const timeZone = estimateTimeZone(longitude);
  const solar = useMemo(
    () =>
      calculateSolarPosition(
        dayOfYear(preview.month, preview.day),
        preview.hour,
        latitude,
        longitude,
        timeZone,
      ),
    [latitude, longitude, preview.day, preview.hour, preview.month, timeZone],
  );
  const selectedObstacle =
    selectedItem && selectedItem !== "pv-field"
      ? scene.obstacles.find((obstacle) => editableObstacle(obstacle).id === selectedItem) ?? null
      : null;
  const modeledModules = scene.pvFields.reduce(
    (total, field) => total + field.rows * field.modulesPerRow,
    0,
  );
  const hasUnsavedChanges = JSON.stringify(scene) !== JSON.stringify(initialScene);
  const engineValidations = useMemo(() => {
    if (!project.plantConfiguration) {
      return validationMessages(validateNearShadingScene(scene, project.system));
    }
    return project.plantConfiguration.subarrays.flatMap((subarray) => {
      const fieldScene = nearShadingSceneForSubarray(scene, subarray.id);
      return fieldScene
        ? validationMessages(
            validateNearShadingScene(fieldScene, subarray.electrical),
          )
        : [
            {
              id: `scene-field-${subarray.id}`,
              severity: "error" as const,
              message: `${subarray.label}: campo sem vínculo na cena.`,
            },
          ];
    });
  }, [project.plantConfiguration, project.system, scene]);
  const localValidations = useMemo<ValidationMessage[]>(() => {
    const messages: ValidationMessage[] = [];
    if (!project.location) {
      messages.push({
        id: "scene-location",
        severity: "error",
        message: "Conclua Local e clima antes de salvar a cena de sombreamento.",
      });
    }
    if (!project.system) {
      messages.push({
        id: "scene-system",
        severity: "error",
        message: "Configure e valide o sistema elétrico antes de salvar a cena.",
      });
    }
    if (scene.enabled && scene.obstacles.length === 0) {
      messages.push({
        id: "scene-empty-mode",
        severity: "warning",
        message: "A cena está ativa, mas ainda não possui obstáculos próximos.",
      });
    }
    if (expectedModules > 0 && modeledModules !== expectedModules) {
      messages.push({
        id: "scene-module-count",
        severity: "warning",
        message: `A cena representa ${modeledModules} módulos, enquanto o sistema elétrico possui ${expectedModules}.`,
      });
    }
    if (project.sceneNeedsReview) {
      messages.push({
        id: "scene-review",
        severity: "warning",
        message: "A cena precisa ser revisada porque uma premissa anterior do projeto mudou.",
      });
    }
    return messages;
  }, [expectedModules, modeledModules, project.location, project.sceneNeedsReview, project.system, scene.enabled, scene.obstacles.length]);
  const validations = useMemo(() => {
    const unique = new Map<string, ValidationMessage>();
    [...engineValidations, ...localValidations].forEach((validation) => {
      unique.set(`${validation.severity}-${validation.message}`, validation);
    });
    return [...unique.values()];
  }, [engineValidations, localValidations]);
  const errors = validations.filter((validation) => validation.severity === "error");
  const warnings = validations.filter((validation) => validation.severity === "warning");
  const canvasDescription = scene.enabled
    ? `Vista superior do campo fotovoltaico com ${modeledModules} módulos e ${scene.obstacles.length} obstáculo(s). Sol a ${formatNumber(solar.elevationDeg, 1)} graus de elevação e ${formatNumber(solar.azimuthDeg, 1)} graus de azimute.`
    : "Vista superior do campo fotovoltaico com a opção sem obstáculos próximos selecionada.";

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrapper = canvasWrapRef.current;
    if (!canvas || !wrapper) return;

    const draw = () => {
      const bounds = wrapper.getBoundingClientRect();
      const width = Math.max(320, Math.round(bounds.width));
      const height = Math.max(360, Math.round(bounds.height || 520));
      const pixelRatio = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * pixelRatio);
      canvas.height = Math.round(height * pixelRatio);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      const context = canvas.getContext("2d");
      if (!context) return;
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      context.clearRect(0, 0, width, height);

      const transform = createTransform(width, height, scene);
      context.fillStyle = "#f7f9f4";
      context.fillRect(0, 0, width, height);

      const gridStepM = transform.scale < 0.75 ? 50 : transform.scale < 2 ? 20 : transform.scale < 5 ? 10 : 5;
      const firstGridX = Math.floor(transform.minX / gridStepM) * gridStepM;
      const firstGridY = Math.floor(transform.minY / gridStepM) * gridStepM;
      for (let meter = firstGridX; meter <= transform.maxX; meter += gridStepM) {
        const verticalTop = worldToCanvas({ x: meter, y: transform.maxY }, transform);
        const verticalBottom = worldToCanvas({ x: meter, y: transform.minY }, transform);
        context.beginPath();
        context.moveTo(verticalTop.x, verticalTop.y);
        context.lineTo(verticalBottom.x, verticalBottom.y);
        context.strokeStyle = "#d8e0dc";
        context.lineWidth = 1;
        context.stroke();
      }
      for (let meter = firstGridY; meter <= transform.maxY; meter += gridStepM) {
        const horizontalLeft = worldToCanvas({ x: transform.minX, y: meter }, transform);
        const horizontalRight = worldToCanvas({ x: transform.maxX, y: meter }, transform);
        context.beginPath();
        context.moveTo(horizontalLeft.x, horizontalLeft.y);
        context.lineTo(horizontalRight.x, horizontalRight.y);
        context.strokeStyle = "#d8e0dc";
        context.lineWidth = 1;
        context.stroke();
      }

      for (const field of scene.pvFields) {
        const moduleWidth = field.moduleWidthM;
        const moduleDepth = Math.max(
          0.25,
          field.moduleHeightM * Math.cos((field.tiltDeg * Math.PI) / 180),
        );
        const fieldWidth = Math.max(
          moduleWidth,
          field.modulesPerRow * moduleWidth +
            Math.max(0, field.modulesPerRow - 1) * field.moduleGapM,
        );
        const fieldAzimuthRad = (field.azimuthDeg * Math.PI) / 180;
        const fieldFacing = {
          x: Math.sin(fieldAzimuthRad),
          y: Math.cos(fieldAzimuthRad),
        };

        for (let row = 0; row < field.rows; row += 1) {
        const rowOffset =
          ((field.rows - 1) / 2 - row) * field.rowPitchM;
        const rowCenter = {
          x: field.originEastM + fieldFacing.x * rowOffset,
          y: field.originNorthM + fieldFacing.y * rowOffset,
        };
        const rowCorners = rectangleCorners(
          rowCenter.x,
          rowCenter.y,
          fieldWidth,
          moduleDepth,
          field.azimuthDeg,
        );
        drawPolygon(context, rowCorners, transform);
        context.fillStyle = "#1d746c";
        context.fill();
        const isActiveField =
          selectedItem === "pv-field" &&
          scene.pvField.subarrayId === field.subarrayId;
        context.strokeStyle = isActiveField ? "#d0df37" : "#143f43";
        context.lineWidth = isActiveField ? 3 : 1.2;
        context.stroke();

        const subdivisions = Math.min(field.modulesPerRow, 36);
        for (let moduleIndex = 1; moduleIndex < subdivisions; moduleIndex += 1) {
          const fraction = moduleIndex / subdivisions;
          const localX = -fieldWidth / 2 + fieldWidth * fraction;
          const first = rotatePoint({ x: localX, y: -moduleDepth / 2 }, -field.azimuthDeg);
          const second = rotatePoint({ x: localX, y: moduleDepth / 2 }, -field.azimuthDeg);
          const start = worldToCanvas(
            { x: rowCenter.x + first.x, y: rowCenter.y + first.y },
            transform,
          );
          const end = worldToCanvas(
            { x: rowCenter.x + second.x, y: rowCenter.y + second.y },
            transform,
          );
          context.beginPath();
          context.moveTo(start.x, start.y);
          context.lineTo(end.x, end.y);
          context.strokeStyle = "rgba(255,255,255,0.28)";
          context.lineWidth = 0.7;
          context.stroke();
        }
        }
      }

      if (scene.enabled) {
        const sunAboveHorizon = solar.elevationDeg > 0.5;

        scene.obstacles.forEach((obstacle) => {
          const id = editableObstacle(obstacle).id;
          const kind = obstacleKind(obstacle);
          const eastM = obstacleValue(obstacle, "eastM");
          const northM = obstacleValue(obstacle, "northM");
          const widthM = Math.max(0.1, obstacleValue(obstacle, "widthM"));
          const depthM = Math.max(0.1, obstacleValue(obstacle, "depthM"));
          const heightM = Math.max(0, obstacleValue(obstacle, "heightM"));
          const rotationDeg = obstacleValue(obstacle, "rotationDeg");
          const corners = rectangleCorners(eastM, northM, widthM, depthM, rotationDeg);

          if (sunAboveHorizon && heightM > 0) {
            const shadow = projectObstacleShadowToGround(
              obstacle,
              solar.elevationDeg,
              solar.azimuthDeg,
            ).map((point) => ({ x: point.xM, y: point.yM }));
            drawPolygon(context, shadow, transform);
            context.fillStyle = "rgba(16, 33, 38, 0.22)";
            context.fill();
          }

          if (kind === "tree") {
            const center = worldToCanvas({ x: eastM, y: northM }, transform);
            context.beginPath();
            context.arc(center.x, center.y, (widthM * transform.scale) / 2, 0, Math.PI * 2);
            context.fillStyle = "#5c8460";
            context.fill();
            context.strokeStyle = id === selectedItem ? "#d0df37" : "#355b3b";
            context.lineWidth = id === selectedItem ? 3 : 1.4;
            context.stroke();
          } else {
            drawPolygon(context, corners, transform);
            context.fillStyle = kind === "wall" ? "#9a8580" : "#7b8d91";
            context.fill();
            context.strokeStyle = id === selectedItem ? "#d0df37" : "#35494e";
            context.lineWidth = id === selectedItem ? 3 : 1.4;
            context.stroke();
          }
        });
      }

      context.fillStyle = "#102126";
      context.font = "700 11px Segoe UI, sans-serif";
      context.fillText("N", 27, 25);
      context.beginPath();
      context.moveTo(30, 34);
      context.lineTo(30, 58);
      context.moveTo(30, 34);
      context.lineTo(24, 43);
      context.moveTo(30, 34);
      context.lineTo(36, 43);
      context.strokeStyle = "#102126";
      context.lineWidth = 2;
      context.stroke();

      const scaleStart = width - 112;
      const scaleY = height - 24;
      const scaleMeters =
        transform.scale < 0.75 ? 100 : transform.scale < 2 ? 50 : 10;
      context.beginPath();
      context.moveTo(scaleStart, scaleY);
      context.lineTo(
        Math.min(width - 16, scaleStart + scaleMeters * transform.scale),
        scaleY,
      );
      context.strokeStyle = "#102126";
      context.lineWidth = 3;
      context.stroke();
      context.fillText(`${scaleMeters} m`, scaleStart, scaleY - 7);

      if (!scene.enabled) {
        context.fillStyle = "rgba(247,249,244,0.82)";
        context.fillRect(0, 0, width, height);
        context.fillStyle = "#102126";
        context.textAlign = "center";
        context.font = "700 16px Segoe UI, sans-serif";
        context.fillText("Sem obstáculos externos", width / 2, height / 2 - 8);
        context.fillStyle = "#657579";
        context.font = "12px Segoe UI, sans-serif";
        context.fillText("A sombra entre fileiras continua sendo calculada.", width / 2, height / 2 + 16);
        context.textAlign = "start";
      }
    };

    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(wrapper);
    return () => observer.disconnect();
  }, [modeledModules, scene, selectedItem, solar.azimuthDeg, solar.elevationDeg]);

  const setMode = (enabled: boolean) => {
    setScene((current) => ({ ...current, enabled }));
    setLiveMessage(
      enabled
        ? "Modelagem de obstáculos ativada."
        : "Opção sem obstáculos próximos selecionada.",
    );
  };

  const importTerrain = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      setTerrainFileState({ name: file.name, error: "O terreno ultrapassa 15 MB." });
      return;
    }
    const text = await file.text();
    const lowerName = file.name.toLowerCase();
    // Nuvem de pontos entra pelo mesmo botão: o que muda é só a ausência de
    // cabeçalho, e a malha resultante é a mesma triangulação de Delaunay.
    const parsed = lowerName.endsWith(".xyz") || lowerName.endsWith(".pts")
      ? parseXyzPointCloud(text, { label: file.name })
      : lowerName.endsWith(".kml")
      ? parseTerrainKml(
          text,
          file.name,
          project.location
            ? {
                latitude: project.location.latitude,
                longitude: project.location.longitude,
              }
            : undefined,
        )
      : parseTerrainCsv(text, file.name);

    if (!parsed.terrain) {
      setTerrainFileState({ name: file.name, error: parsed.errors[0] ?? "Terreno inválido." });
      return;
    }
    setScene((current) => ({ ...current, terrain: parsed.terrain! }));
    setTerrainFileState({ name: file.name, error: null });
    setLiveMessage(
      `Terreno ${file.name} importado com ${parsed.terrain.kind === "triangulated" ? parsed.terrain.triangles.length : 0} faces.${parsed.warnings.length ? ` ${parsed.warnings.join(" ")}` : ""}`,
    );
  };

  const importMesh = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setMeshFileState({ name: file.name, error: "A malha ultrapassa 5 MB." });
      return;
    }
    if (scene.obstacles.length >= MAX_OBSTACLES) {
      setMeshFileState({ name: file.name, error: `O limite de ${MAX_OBSTACLES} objetos foi atingido.` });
      return;
    }
    const parsed = parseWavefrontObj(await file.text(), { label: file.name });
    if (!parsed.obstacle) {
      setMeshFileState({ name: file.name, error: parsed.errors[0] ?? "Malha OBJ inválida." });
      return;
    }
    setScene((current) => ({ ...current, enabled: true, obstacles: [...current.obstacles, parsed.obstacle!] }));
    setSelectedItem(parsed.obstacle.id);
    setMeshFileState({ name: file.name, error: null });
    setLiveMessage(`Malha ${file.name} importada com ${parsed.obstacle.triangles.length} faces.`);
  };

  /**
   * O DXF entra pelo mesmo caminho do OBJ, como malha triangular.
   *
   * A unidade é o risco: um desenho em milímetros lido como metros vira um
   * obstáculo mil vezes maior e a simulação devolve sombra o ano inteiro sem
   * acusar nada. Quando o arquivo não declara `$INSUNITS`, o parser recusa —
   * e aqui a recusa vira a pergunta, com o seletor de unidade ao lado.
   */
  const importDxf = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setDxfFileState({ name: file.name, error: "O DXF ultrapassa 5 MB." });
      return;
    }
    if (scene.obstacles.length >= MAX_OBSTACLES) {
      setDxfFileState({
        name: file.name,
        error: `O limite de ${MAX_OBSTACLES} objetos foi atingido.`,
      });
      return;
    }
    const contents = await file.text();
    setDxfContents(contents);
    applyDxf(contents, file.name, dxfUnit);
  };

  const applyDxf = (contents: string, fileName: string, unit: DxfUnit) => {
    const { result, errors } = parseDxfScene(contents, {
      label: fileName,
      unit,
    });
    if (!result) {
      setDxfFileState({
        name: fileName,
        error: errors[0]?.message ?? "DXF inválido.",
      });
      return;
    }
    setScene((current) => ({
      ...current,
      enabled: true,
      obstacles: [...current.obstacles, result.obstacle],
    }));
    setSelectedItem(result.obstacle.id);
    setDxfFileState({ name: fileName, error: null, warnings: result.warnings });
    setLiveMessage(
      `DXF ${fileName} importado em ${result.unit.label} com ${result.obstacle.triangles.length} faces.`,
    );
  };

  const addObstacle = (kind: ObstacleKind) => {
    if (scene.obstacles.length >= MAX_OBSTACLES) {
      setLiveMessage(`Limite de ${MAX_OBSTACLES} obstáculos atingido.`);
      return;
    }
    const obstacle = createObstacle(kind, scene.obstacles.length + 1);
    setScene((current) => ({
      ...current,
      enabled: true,
      obstacles: [...current.obstacles, obstacle],
    }));
    setSelectedItem(editableObstacle(obstacle).id);
    setLiveMessage(`${obstacleLabel(obstacle)} adicionado e selecionado.`);
  };

  const removeObstacle = (id: string) => {
    const obstacle = scene.obstacles.find((item) => editableObstacle(item).id === id);
    setScene((current) => ({
      ...current,
      obstacles: current.obstacles.filter((item) => editableObstacle(item).id !== id),
    }));
    setSelectedItem("pv-field");
    setLiveMessage(`${obstacle ? obstacleLabel(obstacle) : "Obstáculo"} removido.`);
  };

  const changeObstacleNumber = (
    id: string,
    field: "eastM" | "northM" | "widthM" | "depthM" | "heightM" | "rotationDeg",
    value: number,
  ) => {
    setScene((current) => ({
      ...current,
      obstacles: current.obstacles.map((obstacle) =>
        editableObstacle(obstacle).id === id
          ? updateObstacleValue(obstacle, field, value)
          : obstacle,
      ),
    }));
  };

  const changeObstacleLabel = (id: string, value: string) => {
    setScene((current) => ({
      ...current,
      obstacles: current.obstacles.map((obstacle) =>
        editableObstacle(obstacle).id === id
          ? ({ ...editableObstacle(obstacle), name: value } as unknown as SceneObstacle)
          : obstacle,
      ),
    }));
  };

  const moveObstacleWithKeyboard = (
    event: KeyboardEvent<HTMLButtonElement>,
    obstacle: SceneObstacle,
  ) => {
    if (!event.key.startsWith("Arrow")) return;
    event.preventDefault();
    const step = event.shiftKey ? 1 : 0.1;
    const id = editableObstacle(obstacle).id;
    const eastM = obstacleValue(obstacle, "eastM");
    const northM = obstacleValue(obstacle, "northM");
    if (event.key === "ArrowLeft") changeObstacleNumber(id, "eastM", eastM - step);
    if (event.key === "ArrowRight") changeObstacleNumber(id, "eastM", eastM + step);
    if (event.key === "ArrowUp") changeObstacleNumber(id, "northM", northM + step);
    if (event.key === "ArrowDown") changeObstacleNumber(id, "northM", northM - step);
    setLiveMessage(`${obstacleLabel(obstacle)} movido ${formatNumber(step, 1)} metro.`);
  };

  const leaveStudio = () => {
    if (
      !hasUnsavedChanges ||
      window.confirm("Descartar as alterações não salvas da cena de sombreamento?")
    ) {
      onBack();
    }
  };

  const saveScene = () => {
    if (errors.length) return;
    const normalized = project.plantConfiguration
      ? normalizeNearShadingSceneForPlant(
          scene,
          project.plantConfiguration,
          effectiveSystem,
          project.simulationConfiguration?.tiltDeg,
          project.simulationConfiguration?.azimuthDeg,
        )
      : normalizeNearShadingScene(
          scene,
          effectiveSystem,
          project.simulationConfiguration?.tiltDeg,
          project.simulationConfiguration?.azimuthDeg,
        );
    const normalizedErrors = project.plantConfiguration
      ? project.plantConfiguration.subarrays.flatMap((subarray) => {
          const fieldScene = nearShadingSceneForSubarray(normalized, subarray.id);
          return fieldScene
            ? validationMessages(
                validateNearShadingScene(fieldScene, subarray.electrical),
              ).filter((validation) => validation.severity === "error")
            : [{ id: `scene-field-${subarray.id}`, severity: "error" as const, message: `${subarray.label}: campo sem vínculo na cena.` }];
        })
      : validationMessages(
          validateNearShadingScene(normalized, project.system),
        ).filter((validation) => validation.severity === "error");
    if (normalizedErrors.length) {
      setLiveMessage("Ainda existem erros bloqueantes na cena.");
      return;
    }
    onSave(normalized);
  };

  return (
    <>
      <header className="topbar scene-topbar">
        <div className="breadcrumb scene-breadcrumb">
          <button type="button" onClick={leaveStudio}>{project.name}</button>
          <span>/</span>
          <strong>Sombreamento próximo</strong>
        </div>
        <div className="topbar-actions scene-topbar-actions">
          <span
            aria-live="polite"
            className={`scene-save-state ${
              errors.length
                ? "scene-save-state-error"
                : warnings.length
                  ? "scene-save-state-warning"
                  : "scene-save-state-ok"
            }`}
          >
            <span aria-hidden="true">●</span>
            {errors.length
              ? `${errors.length} erro(s) bloqueante(s)`
              : warnings.length
                ? `${warnings.length} aviso(s) para revisar`
                : hasUnsavedChanges
                  ? "Alterações não salvas"
                  : "Cena válida"}
          </span>
          <button className="button button-quiet scene-exit-button" onClick={leaveStudio} type="button">
            Sair
          </button>
          <button
            className="button button-primary scene-save-button"
            disabled={errors.length > 0}
            onClick={saveScene}
            type="button"
          >
            Salvar cena <span aria-hidden="true">✓</span>
          </button>
        </div>
      </header>

      <div className="scene-studio-content">
        <section className="scene-title-row">
          <div>
            <span className="eyebrow">FASE 9 · SOMBREAMENTO PRÓXIMO</span>
            <h1>Estúdio de cena</h1>
            <p>
              Configure o campo FV e as obstruções de <strong>{project.name}</strong> pelo inspetor numérico; a prévia acompanha as coordenadas locais.
            </p>
          </div>
          <div className="scene-context-card">
            <span>REFERÊNCIA DO SISTEMA</span>
            <strong>{expectedModules ? `${expectedModules} módulos` : "Sistema pendente"}</strong>
            <small>{project.system ? `${project.system.totalStrings} strings · ${formatNumber(project.capacityKwp, 2)} kWp` : "Configure o arranjo elétrico"}</small>
          </div>
        </section>

        <ol className="scene-flow" aria-label="Etapas da configuração de sombreamento">
          <li className="scene-flow-done"><span>✓</span><small>Local e sistema</small></li>
          <li aria-hidden="true"><i /></li>
          <li className="scene-flow-done"><span>✓</span><small>Campos FV</small></li>
          <li aria-hidden="true"><i /></li>
          <li className="scene-flow-done"><span>✓</span><small>Perdas e horizonte</small></li>
          <li aria-hidden="true"><i /></li>
          <li className="scene-flow-current" aria-current="step"><span>4</span><small>Cena 2.5D</small></li>
          <li aria-hidden="true"><i /></li>
          <li><span>5</span><small>Simulação</small></li>
        </ol>

        <fieldset className="scene-mode-choice">
          <legend>Tratamento das sombras próximas</legend>
          <button
            aria-pressed={!scene.enabled}
            className={!scene.enabled ? "scene-mode-card scene-mode-selected" : "scene-mode-card"}
            onClick={() => setMode(false)}
            type="button"
          >
            <span aria-hidden="true">○</span>
            <strong>Sem obstáculos próximos</strong>
            <small>Confirme a ausência de objetos externos; o motor ainda calcula sombra entre fileiras.</small>
          </button>
          <button
            aria-pressed={scene.enabled}
            className={scene.enabled ? "scene-mode-card scene-mode-selected" : "scene-mode-card"}
            onClick={() => setMode(true)}
            type="button"
          >
            <span aria-hidden="true">▦</span>
            <strong>Modelar cena</strong>
            <small>Adicione prédios, muros e árvores ao redor do campo FV.</small>
          </button>
        </fieldset>

        <div className="scene-editor-layout">
          <section className="panel scene-editor-panel">
            <header className="scene-editor-heading">
              <div>
                <span className="eyebrow">VISTA SUPERIOR · COORDENADAS ENU</span>
                <h2>Campo e obstáculos</h2>
                <p>X positivo aponta para leste; Y positivo aponta para norte.</p>
              </div>
              <div className="scene-toolbar" aria-label="Adicionar obstáculo" role="toolbar">
                <button disabled={!scene.enabled || scene.obstacles.length >= MAX_OBSTACLES} onClick={() => addObstacle("building")} type="button"><span aria-hidden="true">▰</span>Prédio</button>
                <button disabled={!scene.enabled || scene.obstacles.length >= MAX_OBSTACLES} onClick={() => addObstacle("wall")} type="button"><span aria-hidden="true">▬</span>Muro</button>
                <button disabled={!scene.enabled || scene.obstacles.length >= MAX_OBSTACLES} onClick={() => addObstacle("parapet")} type="button"><span aria-hidden="true">▭</span>Parapeito</button>
                <button disabled={!scene.enabled || scene.obstacles.length >= MAX_OBSTACLES} onClick={() => addObstacle("chimney")} type="button"><span aria-hidden="true">▮</span>Chaminé</button>
                <button disabled={!scene.enabled || scene.obstacles.length >= MAX_OBSTACLES} onClick={() => addObstacle("tree")} type="button"><span aria-hidden="true">●</span>Árvore</button>
                <label className="scene-toolbar-import"><input type="file" accept=".obj" disabled={scene.obstacles.length >= MAX_OBSTACLES} onChange={(event) => void importMesh(event.target.files?.[0])} /><span aria-hidden="true">◇</span>OBJ 3D</label>
                <label className="scene-toolbar-import"><input type="file" accept=".dxf" disabled={scene.obstacles.length >= MAX_OBSTACLES} onChange={(event) => void importDxf(event.target.files?.[0])} /><span aria-hidden="true">⬡</span>DXF</label>
                <label className="scene-dxf-unit">
                  <span>Unidade do DXF</span>
                  <select
                    onChange={(event) => {
                      const unit = event.target.value as DxfUnit;
                      setDxfUnit(unit);
                      // Reinterpreta o último arquivo com a nova unidade em vez
                      // de exigir que o usuário selecione tudo de novo.
                      if (dxfContents && dxfFileState?.error) {
                        applyDxf(dxfContents, dxfFileState.name, unit);
                      }
                    }}
                    value={dxfUnit}
                  >
                    <option value="m">metros</option>
                    <option value="cm">centímetros</option>
                    <option value="mm">milímetros</option>
                    <option value="ft">pés</option>
                    <option value="in">polegadas</option>
                  </select>
                </label>
                <div style={{ width: "1px", height: "24px", background: "#ccc", margin: "0 8px" }} />
                <button onClick={() => setIs3DView(!is3DView)} type="button">
                  <span aria-hidden="true">{is3DView ? "▦" : "🧊"}</span>
                  {is3DView ? "Visão 2D" : "Visão 3D"}
                </button>
              </div>
            </header>
            {meshFileState?.error && <p className="engineering-error" role="alert">{meshFileState.error}</p>}
            {dxfFileState?.error && <p className="engineering-error" role="alert">{dxfFileState.error}</p>}
            {dxfFileState?.warnings?.length ? (
              <ul className="scene-dxf-notes">
                {dxfFileState.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            ) : null}

            <div className="scene-canvas-wrap" ref={canvasWrapRef} style={{ display: is3DView ? 'none' : 'block' }}>
              <canvas
                aria-label={canvasDescription}
                className="scene-canvas"
                ref={canvasRef}
                role="img"
              />
              <div className="scene-sun-badge" aria-live="polite">
                <span aria-hidden="true">☀</span>
                <div>
                  <strong>{solar.elevationDeg > 0 ? `${formatNumber(solar.elevationDeg, 1)}° de elevação` : "Sol abaixo do horizonte"}</strong>
                  <small>Azimute {formatNumber(solar.azimuthDeg, 1)}° · UTC{timeZone}</small>
                </div>
              </div>
            </div>

            {is3DView && (
              <div style={{ position: "relative", width: "100%", minHeight: "500px", borderRadius: "8px", overflow: "hidden", marginTop: "16px" }}>
                <Scene3D
              onFieldMove={handleFieldMove}
                  scene={scene}
                  plantConfiguration={project.plantConfiguration}
                  location={project.location}
                  solar={solar}
                  onObstacleMove={(id, x, y) => {
                    changeObstacleNumber(id, "eastM", x);
                    changeObstacleNumber(id, "northM", y);
                  }}
                  onInverterMove={(x, y) => {
                    setScene((s) => ({
                      ...s,
                      inverterPositionM: { eastM: x, northM: y },
                    }));
                  }}
                  selectedItemId={selectedItem}
                  onSelectItem={setSelectedItem}
                />
                <div className="scene-sun-badge" aria-live="polite" style={{ position: "absolute", bottom: "16px", right: "16px", zIndex: 10 }}>
                  <span aria-hidden="true">☀</span>
                  <div>
                    <strong>{solar.elevationDeg > 0 ? `${formatNumber(solar.elevationDeg, 1)}° de elevação` : "Sol abaixo do horizonte"}</strong>
                    <small>Azimute {formatNumber(solar.azimuthDeg, 1)}° · UTC{timeZone}</small>
                  </div>
                </div>
              </div>
            )}


            <section className="scene-time-controls" aria-labelledby="scene-time-title">
              <div className="scene-time-heading">
                <div><span className="eyebrow">POSIÇÃO SOLAR</span><h3 id="scene-time-title">Data e hora da prévia</h3></div>
                <strong>{preview.day} de {MONTHS[preview.month - 1].toLowerCase()} · {formatNumber(preview.hour, 1)}h</strong>
              </div>
              <div className="scene-time-grid">
                <label className="scene-field">
                  <span>Mês</span>
                  <select value={preview.month} onChange={(event) => {
                    const month = Number(event.target.value);
                    setPreview((current) => ({ ...current, month, day: Math.min(current.day, DAYS_IN_MONTH[month - 1]) }));
                  }}>
                    {MONTHS.map((month, index) => <option key={month} value={index + 1}>{month}</option>)}
                  </select>
                </label>
                <NumericField label="Dia" min={1} max={DAYS_IN_MONTH[preview.month - 1]} step={1} value={preview.day} onValue={(value) => setPreview((current) => ({ ...current, day: Math.round(clamp(value, 1, DAYS_IN_MONTH[current.month - 1])) }))} />
                <label className="scene-hour-control">
                  <span>Hora civil local</span>
                  <input aria-label="Hora civil local da prévia" max="19" min="5" onChange={(event) => setPreview((current) => ({ ...current, hour: Number(event.target.value) }))} step="0.25" type="range" value={preview.hour} />
                  <output>{formatNumber(preview.hour, 2)}h</output>
                </label>
              </div>
            </section>
          </section>

          <aside className="scene-side-column">
            <section className="panel scene-object-panel">
              <div className="scene-panel-heading">
                <div><span className="eyebrow">OBJETOS DA CENA</span><h2>{scene.obstacles.length}/{MAX_OBSTACLES} obstáculos</h2></div>
              </div>
              <ul className="scene-object-list" aria-label="Objetos da cena">
                {scene.pvFields.map((field) => {
                  const active =
                    selectedItem === "pv-field" &&
                    scene.pvField.subarrayId === field.subarrayId;
                  return (
                    <li key={field.subarrayId}>
                      <button
                        aria-pressed={active}
                        className={active ? "scene-object-row scene-object-selected" : "scene-object-row"}
                        onClick={() => selectPvField(field.subarrayId)}
                        type="button"
                      >
                        <span aria-hidden="true">▦</span><span><strong>{field.label}</strong><small>{field.rows * field.modulesPerRow} módulos · {field.rows} strings</small></span>
                      </button>
                    </li>
                  );
                })}
                {scene.obstacles.map((obstacle) => {
                  const id = editableObstacle(obstacle).id;
                  const kind = obstacleKind(obstacle);
                  return (
                    <li key={id}>
                      <button
                        aria-label={`${obstacleLabel(obstacle)}. Use as setas para mover 10 centímetros; Shift mais seta move 1 metro.`}
                        aria-pressed={selectedItem === id}
                        className={selectedItem === id ? "scene-object-row scene-object-selected" : "scene-object-row"}
                        onClick={() => setSelectedItem(id)}
                        onKeyDown={(event) => moveObstacleWithKeyboard(event, obstacle)}
                        type="button"
                      >
                        <span aria-hidden="true">{kind === "building" ? "▰" : kind === "wall" ? "▬" : kind === "mesh" ? "◇" : "●"}</span>
                        <span><strong>{obstacleLabel(obstacle)}</strong><small>X {formatNumber(obstacleValue(obstacle, "eastM"), 1)} · Y {formatNumber(obstacleValue(obstacle, "northM"), 1)}</small></span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>

            <section className="panel scene-inspector-panel">
              <div className="scene-panel-heading">
                <div><span className="eyebrow">INSPETOR NUMÉRICO</span><h2>{selectedItem === "pv-field" ? scene.pvField.label : selectedObstacle ? obstacleLabel(selectedObstacle) : "Selecione um objeto"}</h2></div>
                {selectedObstacle && <button className="scene-remove-button" onClick={() => removeObstacle(editableObstacle(selectedObstacle).id)} type="button">Remover</button>}
              </div>

              {selectedItem === "pv-field" ? (
                <div className="scene-inspector-grid">
                  <NumericField label="X · origem leste" unit="m" value={scene.pvField.originEastM} onValue={(value) => changeActiveField({ originEastM: value })} />
                  <NumericField label="Y · origem norte" unit="m" value={scene.pvField.originNorthM} onValue={(value) => changeActiveField({ originNorthM: value })} />
                  <NumericField disabled label="Fileiras · strings do sistema" min={1} step={1} value={scene.pvField.rows} onValue={(value) => void value} />
                  <NumericField disabled label="Módulos por fileira · string" min={1} step={1} value={scene.pvField.modulesPerRow} onValue={(value) => void value} />
                  <NumericField disabled label="Pitch · definido em Campos" min={0.1} unit="m" value={scene.pvField.rowPitchM} onValue={(value) => void value} />
                  <NumericField label="Espaço entre módulos" min={0} unit="m" value={scene.pvField.moduleGapM} onValue={(value) => changeActiveField({ moduleGapM: value })} />
                  <NumericField disabled label="Altura · definida em Campos" min={0} unit="m" value={scene.pvField.lowerEdgeHeightM} onValue={(value) => void value} />
                  <NumericField disabled label="Inclinação · definida em Perdas" min={0} max={90} unit="°" value={scene.pvField.tiltDeg} onValue={(value) => void value} />
                  <NumericField disabled label="Azimute · definido em Perdas" min={0} max={359.999} unit="°" value={scene.pvField.azimuthDeg} onValue={(value) => void value} />
                </div>
              ) : selectedObstacle ? (
                <div className="scene-inspector-grid">
                  <label className="scene-field scene-field-wide"><span>Nome do objeto</span><input value={editableObstacle(selectedObstacle).name} onChange={(event) => changeObstacleLabel(editableObstacle(selectedObstacle).id, event.target.value)} /></label>
                  <NumericField label="X · leste" unit="m" value={obstacleValue(selectedObstacle, "eastM")} onValue={(value) => changeObstacleNumber(editableObstacle(selectedObstacle).id, "eastM", value)} />
                  <NumericField label="Y · norte" unit="m" value={obstacleValue(selectedObstacle, "northM")} onValue={(value) => changeObstacleNumber(editableObstacle(selectedObstacle).id, "northM", value)} />
                  {obstacleKind(selectedObstacle) === "mesh" ? (
                    <div className="scene-field scene-field-wide"><span>Geometria importada</span><strong>{editableObstacle(selectedObstacle).vertices?.length ?? 0} vértices · {editableObstacle(selectedObstacle).triangles?.length ?? 0} faces</strong><small>Dimensões e topologia são imutáveis; posição e rotação continuam editáveis.</small></div>
                  ) : obstacleKind(selectedObstacle) === "tree" ? (
                    <NumericField label="Diâmetro da copa" min={0.1} unit="m" value={obstacleValue(selectedObstacle, "widthM")} onValue={(value) => changeObstacleNumber(editableObstacle(selectedObstacle).id, "widthM", value)} />
                  ) : (
                    <>
                      <NumericField label="Largura" min={0.1} unit="m" value={obstacleValue(selectedObstacle, "widthM")} onValue={(value) => changeObstacleNumber(editableObstacle(selectedObstacle).id, "widthM", value)} />
                      <NumericField label="Profundidade" min={0.1} unit="m" value={obstacleValue(selectedObstacle, "depthM")} onValue={(value) => changeObstacleNumber(editableObstacle(selectedObstacle).id, "depthM", value)} />
                    </>
                  )}
                  {obstacleKind(selectedObstacle) !== "mesh" && <NumericField label="Altura" min={0} unit="m" value={obstacleValue(selectedObstacle, "heightM")} onValue={(value) => changeObstacleNumber(editableObstacle(selectedObstacle).id, "heightM", value)} />}
                  {obstacleKind(selectedObstacle) !== "tree" && <NumericField label="Rotação" unit="°" value={obstacleValue(selectedObstacle, "rotationDeg")} onValue={(value) => changeObstacleNumber(editableObstacle(selectedObstacle).id, "rotationDeg", value)} />}
                </div>
              ) : (
                <p className="scene-inspector-empty">Selecione um objeto na lista para editar suas dimensões.</p>
              )}
            </section>

            <section className="panel scene-review-panel">
              <span className="eyebrow">REVISÃO DA CENA</span>
              <h2>{errors.length ? "Corrija antes de salvar" : "Cena pronta para integrar"}</h2>
              <dl className="scene-summary-list">
                <div><dt>Modo</dt><dd>{scene.enabled ? "Cena modelada" : "Sem obstáculos"}</dd></div>
                <div><dt>Campos mapeados</dt><dd>{scene.pvFields.length}</dd></div>
                <div><dt>Módulos na cena</dt><dd>{modeledModules}</dd></div>
                <div><dt>Módulos no sistema</dt><dd>{expectedModules || "—"}</dd></div>
                <div><dt>Strings elétricas</dt><dd>{project.plantConfiguration?.subarrays.reduce((total, subarray) => total + subarray.electrical.totalStrings, 0) ?? project.system?.totalStrings ?? "—"}</dd></div>
                <div><dt>Obstáculos</dt><dd>{scene.obstacles.length}</dd></div>
                <div><dt>Terreno</dt><dd>{scene.terrain.kind === "flat" ? `Plano · cota ${formatNumber(scene.terrain.elevationM, 1)} m` : `${scene.terrain.vertices.length.toLocaleString("pt-BR")} vértices · ${scene.terrain.triangles.length.toLocaleString("pt-BR")} faces`}</dd></div>
              </dl>
              <div className="engineering-method-note"><strong>Terreno triangulado</strong><p>Importe KML georreferenciado ou nuvem XYZ em ENU local. O KML é ancorado na latitude/longitude do projeto. O TIN posiciona mesas e obstáculos e participa da sombra direta; superfícies desconectadas e furos do KML não são preservados.</p></div>
              <label className="engineering-upload"><input type="file" accept=".kml,.csv,.txt,.xyz,.pts" onChange={(event) => void importTerrain(event.target.files?.[0])} /><span>Importar Terreno (KML/XYZ)</span><small>{terrainFileState?.name ?? "KML ou Nuvem de Pontos · máximo 15 MB"}</small></label>
              {terrainFileState?.error && <p className="engineering-error" role="alert">{terrainFileState.error}</p>}
              {scene.terrain.kind === "triangulated" && <button className="button button-secondary" type="button" onClick={() => { setScene((current) => ({ ...current, terrain: { kind: "flat", elevationM: 0 } })); setTerrainFileState(null); setLiveMessage("Terreno redefinido como plano."); }}>Usar terreno plano</button>}
              <NumericField label="Efeito elétrico por strings" min={0} max={100} unit="%" value={scene.electricalEffectPercent} onValue={(value) => setScene((current) => ({ ...current, electricalEffectPercent: value }))} />

              {validations.length > 0 && (
                <div className="scene-validation-list" aria-live="polite">
                  {validations.map((validation) => (
                    <div className={`scene-validation scene-validation-${validation.severity}`} key={`${validation.severity}-${validation.id}-${validation.message}`}>
                      <span aria-hidden="true">{validation.severity === "error" ? "×" : "!"}</span>
                      <p>{validation.message}</p>
                    </div>
                  ))}
                </div>
              )}

              <button className="button button-primary scene-review-save" disabled={errors.length > 0} onClick={saveScene} type="button">Salvar e continuar</button>
              <small className="scene-disclaimer">Terreno, obstáculos e os demais campos entram no ray casting. O Module Layout é associado automaticamente por campo, string, módulo, submódulo e MPPT; em sistemas bifaciais, a distribuição elétrica detalhada permanece aplicada à face frontal.</small>
            </section>
          </aside>
        </div>

        <p className="sr-only" aria-live="polite">{liveMessage}</p>
      </div>
    </>
  );
}
