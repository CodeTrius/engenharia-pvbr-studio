"use client";

import { useId, useMemo, useRef, useState } from "react";
import {
  calculateElectricalDesign,
  type ElectricalConfiguration,
} from "./electrical";
import {
  BIFACIAL_MODEL_VERSION,
  TRACKER_MODEL_VERSION,
  createDefaultPlantConfiguration,
  normalizePlantConfiguration,
  plantConfigurationFingerprint,
  plantHasDynamicGeometry,
  plantSupportsCurrentNearShadingScene,
  plantTotalInverters,
  plantTotalStrings,
  validatePlantConfiguration,
  type FixedOrientation,
  type SeasonalTiltSchedule,
  type SharedOrientationGroup,
  type DualAxisOrientation,
  type PlantConfiguration,
  type PlantValidation,
  type PvSubarrayConfiguration,
  type RegularRowGeometry,
  type SingleAxisOrientation,
} from "./plant";
import type { SimulationConfiguration } from "./simulation";

/**
 * Calendário inicial sugerido.
 *
 * As datas dependem do hemisfério, e esta tela não recebe a latitude. Mas
 * recebe o azimute: campo voltado ao norte está no hemisfério sul, e é aí que
 * o verão começa em setembro. É inferência a partir do dado presente, e o
 * projetista corrige as quatro entradas se discordar.
 */
function defaultSeasonalTilt(
  currentTiltDeg: number,
  azimuthDeg: number,
): SeasonalTiltSchedule {
  const facesNorth = Math.abs(((azimuthDeg + 180) % 360) - 180) < 90;
  const spread = 12;
  return {
    summerTiltDeg: Math.max(0, Math.round(currentTiltDeg - spread)),
    winterTiltDeg: Math.min(90, Math.round(currentTiltDeg + spread)),
    summerStartDayOfYear: facesNorth ? 264 : 80,
    winterStartDayOfYear: facesNorth ? 80 : 264,
  };
}

export type FieldStudioProject = {
  id: string;
  name: string;
  type: string;
  capacityKwp: number;
  system?: ElectricalConfiguration;
  simulationConfiguration?: SimulationConfiguration;
  plantConfiguration?: PlantConfiguration;
  plantNeedsReview?: boolean;
};

export type FieldStudioProps = {
  project: FieldStudioProject;
  onBack: () => void;
  onSave: (configuration: PlantConfiguration) => void;
  onReviewSystem?: () => void;
};

type NumericFieldProps = {
  label: string;
  value: number;
  onValue: (value: number) => void;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  hint?: string;
  integer?: boolean;
  disabled?: boolean;
};

const MONTHS = [
  "Jan",
  "Fev",
  "Mar",
  "Abr",
  "Mai",
  "Jun",
  "Jul",
  "Ago",
  "Set",
  "Out",
  "Nov",
  "Dez",
] as const;

const EMPTY_PLANT: PlantConfiguration = {
  schemaVersion: 4,
  subarrays: [],
};

function formatNumber(value: number, digits = 1) {
  return value.toLocaleString("pt-BR", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function readLocaleNumber(value: string) {
  const parsed = Number(value.trim().replace(",", "."));
  return Number.isFinite(parsed) ? parsed : null;
}

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

function NumericField({
  label,
  value,
  onValue,
  unit,
  min,
  max,
  step = 0.1,
  hint,
  integer = false,
  disabled = false,
}: NumericFieldProps) {
  const hintId = useId();
  const errorId = useId();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(value));
  const parsedDraft = readLocaleNumber(draft);
  const currentValue = editing ? parsedDraft : value;
  const invalid = Boolean(
    !disabled &&
      (currentValue === null ||
        !Number.isFinite(currentValue) ||
        (integer && !Number.isInteger(currentValue)) ||
        (min !== undefined && currentValue < min) ||
        (max !== undefined && currentValue > max)),
  );
  const describedBy = [hint ? hintId : "", invalid ? errorId : ""]
    .filter(Boolean)
    .join(" ") || undefined;

  return (
    <label className="field-control">
      <span>{label}</span>
      <span className="field-input-unit">
        <input
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          disabled={disabled}
          inputMode={integer ? "numeric" : "decimal"}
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
        {unit && <b>{unit}</b>}
      </span>
      {hint && <small id={hintId}>{hint}</small>}
      {invalid && (
        <small className="field-control-error" id={errorId}>
          Informe um valor válido
          {min !== undefined ? ` a partir de ${min}` : ""}
          {max !== undefined ? ` até ${max}` : ""}.
        </small>
      )}
    </label>
  );
}

function cloneSubarray(subarray: PvSubarrayConfiguration) {
  return {
    ...subarray,
    electrical: { ...subarray.electrical },
    orientation: {
      ...subarray.orientation,
      rows: { ...subarray.orientation.rows },
    },
    bifacial: {
      ...subarray.bifacial,
      groundAlbedoMonthly: [...subarray.bifacial.groundAlbedoMonthly],
    },
  } as PvSubarrayConfiguration;
}

function subarrayCapacityKwp(subarray: PvSubarrayConfiguration) {
  try {
    return calculateElectricalDesign(subarray.electrical).dcPowerKw;
  } catch {
    return 0;
  }
}

function orientationLabel(subarray: PvSubarrayConfiguration) {
  return subarray.orientation.kind === "fixed"
    ? "Estrutura fixa"
    : subarray.orientation.kind === "single-axis"
      ? "Tracker 1 eixo"
      : "Tracker 2 eixos";
}

function studioFingerprint(configuration: PlantConfiguration) {
  return `${plantConfigurationFingerprint(configuration)}|${JSON.stringify(
    configuration.subarrays.map(({ id, label }) => ({ id, label })),
  )}`;
}

function nextFieldIdentity(configuration: PlantConfiguration) {
  const ids = new Set(configuration.subarrays.map((subarray) => subarray.id));
  let index = configuration.subarrays.length + 1;
  while (ids.has(`campo-${index}`)) index += 1;
  return { id: `campo-${index}`, label: `Campo ${index}` };
}

function localValidations(
  configuration: PlantConfiguration,
  project: FieldStudioProject,
) {
  const messages: PlantValidation[] = [];
  if (!project.system) {
    messages.push({
      id: "system-required",
      severity: "error",
      message: "Configure e valide o sistema elétrico antes de dividir a planta em campos.",
    });
  }
  configuration.subarrays.forEach((subarray) => {
    if (
      !Number.isInteger(subarray.electrical.inverterCount) ||
      subarray.electrical.inverterCount < 1
    ) {
      messages.push({
        id: `subarray-inverters-${subarray.id}`,
        subarrayId: subarray.id,
        severity: "error",
        message: `${subarray.label || "Campo sem nome"}: atribua ao menos um inversor inteiro.`,
      });
    }
  });
  if (
    configuration.subarrays.length > 0 &&
    !plantSupportsCurrentNearShadingScene(configuration)
  ) {
    messages.push({
      id: "near-scene-scope",
      severity: "warning",
      message:
        "Múltiplos campos ou trackers usam o sombreamento regular entre fileiras; a cena próxima 2.5D atual só pode ser vinculada a um único campo fixo.",
    });
  }
  if (project.plantNeedsReview) {
    messages.push({
      id: "plant-review-required",
      severity: "warning",
      message: "O sistema mudou desde a última configuração. Revise as alocações e salve novamente.",
    });
  }
  return messages;
}

export default function FieldStudio({
  project,
  onBack,
  onSave,
  onReviewSystem,
}: FieldStudioProps) {
  const [initialPlant] = useState<PlantConfiguration>(() => {
    if (!project.system) return EMPTY_PLANT;
    const tiltDeg = project.simulationConfiguration?.tiltDeg ?? 20;
    const azimuthDeg = project.simulationConfiguration?.azimuthDeg ?? 0;
    const albedo = project.simulationConfiguration?.albedo ?? 0.2;
    const source =
      project.plantConfiguration ??
      createDefaultPlantConfiguration(
        project.system,
        tiltDeg,
        azimuthDeg,
        albedo,
      );
    const synchronizedSource: PlantConfiguration = {
      ...source,
      subarrays: source.subarrays.map((subarray) => ({
        ...subarray,
        electrical: {
          ...project.system!,
          totalStrings: subarray.electrical.totalStrings,
          inverterCount: subarray.electrical.inverterCount,
        },
      })),
    };
    return normalizePlantConfiguration(
      synchronizedSource,
      project.system,
      tiltDeg,
      azimuthDeg,
      albedo,
    );
  });
  const [plant, setPlant] = useState<PlantConfiguration>(() => ({
    ...initialPlant,
    subarrays: initialPlant.subarrays.map(cloneSubarray),
  }));
  const [selectedId, setSelectedId] = useState(
    () => initialPlant.subarrays[0]?.id ?? "",
  );
  const [liveMessage, setLiveMessage] = useState("");
  const validationRef = useRef<HTMLElement>(null);

  const selectedSubarray =
    plant.subarrays.find((subarray) => subarray.id === selectedId) ??
    plant.subarrays[0] ??
    null;
  const totalStrings = plantTotalStrings(plant);
  const totalInverters = plantTotalInverters(plant);
  const expectedStrings = project.system?.totalStrings ?? 0;
  const expectedInverters = project.system?.inverterCount ?? 0;
  const availableStrings = expectedStrings - totalStrings;
  const availableInverters = expectedInverters - totalInverters;
  const validations = useMemo(
    () => [
      ...validatePlantConfiguration(plant, project.system),
      ...localValidations(plant, project),
    ],
    [plant, project],
  );
  const errors = validations.filter((validation) => validation.severity === "error");
  const warnings = validations.filter((validation) => validation.severity === "warning");
  const totalCapacityKwp = plant.subarrays.reduce(
    (sum, subarray) => sum + subarrayCapacityKwp(subarray),
    0,
  );
  const bifacialFields = plant.subarrays.filter(
    (subarray) => subarray.bifacial.enabled,
  ).length;
  const trackerFields = plantHasDynamicGeometry(plant)
    ? plant.subarrays.filter(
        (subarray) => subarray.orientation.kind !== "fixed",
      ).length
    : 0;
  const sceneCompatible = plantSupportsCurrentNearShadingScene(plant);
  const initialFingerprint = studioFingerprint(initialPlant);
  const hasUnsavedChanges = studioFingerprint(plant) !== initialFingerprint;
  const stringDonor = plant.subarrays.some(
    (subarray) => subarray.electrical.totalStrings > 1,
  );
  const inverterDonor = plant.subarrays.some(
    (subarray) => subarray.electrical.inverterCount > 1,
  );
  const canAddField = Boolean(
    project.system &&
      plant.subarrays.length < Math.min(12, expectedInverters) &&
      (availableStrings > 0 || stringDonor) &&
      (availableInverters > 0 || inverterDonor),
  );
  const canDuplicateSelected = Boolean(
    selectedSubarray &&
      plant.subarrays.length < Math.min(12, expectedInverters) &&
      (availableStrings > 0 || selectedSubarray.electrical.totalStrings > 1) &&
      (availableInverters > 0 || selectedSubarray.electrical.inverterCount > 1),
  );

  const updateSubarray = (
    id: string,
    update: (subarray: PvSubarrayConfiguration) => PvSubarrayConfiguration,
  ) => {
    setPlant((current) => ({
      ...current,
      subarrays: current.subarrays.map((subarray) =>
        subarray.id === id ? update(cloneSubarray(subarray)) : subarray,
      ),
    }));
  };

  const updateSelected = (
    update: (subarray: PvSubarrayConfiguration) => PvSubarrayConfiguration,
  ) => {
    if (!selectedSubarray) return;
    updateSubarray(selectedSubarray.id, update);
  };

  const appendField = (sourceId: string, duplicate = false) => {
    if (!project.system || plant.subarrays.length >= Math.min(12, expectedInverters)) {
      setLiveMessage("O limite de campos ou de bancos de inversores foi alcançado.");
      return;
    }
    const identity = nextFieldIdentity(plant);
    const source =
      plant.subarrays.find((subarray) => subarray.id === sourceId) ??
      plant.subarrays[0];
    if (!source) return;
    const next = plant.subarrays.map(cloneSubarray);
    let stringDonorItem: PvSubarrayConfiguration | undefined;
    let inverterDonorItem: PvSubarrayConfiguration | undefined;

    if (totalStrings >= project.system.totalStrings) {
      stringDonorItem = duplicate
        ? next.find(
            (subarray) =>
              subarray.id === source.id && subarray.electrical.totalStrings > 1,
          )
        : next.find((subarray) => subarray.electrical.totalStrings > 1);
    }
    if (totalInverters >= project.system.inverterCount) {
      inverterDonorItem = duplicate
        ? next.find(
            (subarray) =>
              subarray.id === source.id && subarray.electrical.inverterCount > 1,
          )
        : next.find((subarray) => subarray.electrical.inverterCount > 1);
    }
    if (
      (totalStrings >= project.system.totalStrings && !stringDonorItem) ||
      (totalInverters >= project.system.inverterCount && !inverterDonorItem)
    ) {
      setLiveMessage(
        "Reserve ao menos uma string e um inversor para criar outro campo.",
      );
      return;
    }

    if (stringDonorItem) stringDonorItem.electrical.totalStrings -= 1;
    if (inverterDonorItem) inverterDonorItem.electrical.inverterCount -= 1;
    const newSubarray = cloneSubarray(source);
    newSubarray.id = identity.id;
    newSubarray.label = duplicate
      ? `${source.label} · cópia`.slice(0, 80)
      : identity.label;
    newSubarray.electrical.totalStrings = 1;
    newSubarray.electrical.inverterCount = 1;
    next.push(newSubarray);
    setPlant({ ...plant, subarrays: next });
    setSelectedId(identity.id);
    setLiveMessage(
      duplicate
        ? "Campo duplicado com uma string e um inversor. Revise as alocações."
        : "Novo campo adicionado com uma string e um inversor.",
    );
  };

  const removeField = (id: string) => {
    const target = plant.subarrays.find((subarray) => subarray.id === id);
    if (!target || plant.subarrays.length <= 1) return;
    if (!window.confirm(`Remover ${target.label} e devolver suas alocações ao primeiro campo?`)) {
      return;
    }
    const nextSelected = plant.subarrays.find((subarray) => subarray.id !== id)?.id ?? "";
    setPlant((current) => {
      const removed = current.subarrays.find((subarray) => subarray.id === id);
      const remaining = current.subarrays
        .filter((subarray) => subarray.id !== id)
        .map(cloneSubarray);
      if (removed && remaining[0]) {
        remaining[0].electrical.totalStrings += removed.electrical.totalStrings;
        remaining[0].electrical.inverterCount += removed.electrical.inverterCount;
      }
      return { ...current, subarrays: remaining };
    });
    setSelectedId(nextSelected);
    setLiveMessage("Campo removido; strings e inversores foram devolvidos ao primeiro campo.");
  };

  const selectMounting = (kind: "fixed" | "single-axis" | "dual-axis") => {
    if (!selectedSubarray || selectedSubarray.orientation.kind === kind) return;
    updateSelected((subarray) => {
      const rows = { ...subarray.orientation.rows };
      if (kind === "fixed") {
        const orientation: FixedOrientation = {
          kind: "fixed",
          tiltDeg: project.simulationConfiguration?.tiltDeg ?? 20,
          azimuthDeg: project.simulationConfiguration?.azimuthDeg ?? 0,
          rows,
        };
        return { ...subarray, orientation };
      }
      if (kind === "dual-axis") {
        const orientation: DualAxisOrientation = {
          kind: "dual-axis",
          minTiltDeg: 0,
          maxTiltDeg: 85,
          minAzimuthDeg: 0,
          maxAzimuthDeg: 359.9,
          nightStowTiltDeg: 5,
          nightStowAzimuthDeg: 180,
          windStowTiltDeg: 0,
          windStowAzimuthDeg: 180,
          windStowSpeedMs: 12,
          rows,
        };
        return { ...subarray, orientation };
      }
      const orientation: SingleAxisOrientation = {
        kind: "single-axis",
        axisTiltDeg: 0,
        axisAzimuthDeg: 0,
        minRotationDeg: -60,
        maxRotationDeg: 60,
        backtracking: true,
        crossAxisTiltDeg: 0,
        nightStowAngleDeg: 0,
        windStowAngleDeg: 30,
        windStowSpeedMs: 12,
        rows,
      };
      return { ...subarray, orientation };
    });
    setLiveMessage(
      kind === "fixed"
        ? "Estrutura fixa selecionada."
        : kind === "single-axis"
          ? "Tracker de eixo único selecionado com backtracking ativo."
          : "Tracker de dois eixos selecionado com limites mecânicos explícitos.",
    );
  };

  const updateRows = (patch: Partial<RegularRowGeometry>) => {
    updateSelected((subarray) => ({
      ...subarray,
      orientation: {
        ...subarray.orientation,
        rows: { ...subarray.orientation.rows, ...patch },
      },
    }));
  };

  const updateFixed = (patch: Partial<FixedOrientation>) => {
    updateSelected((subarray) =>
      subarray.orientation.kind === "fixed"
        ? {
            ...subarray,
            orientation: { ...subarray.orientation, ...patch },
          }
        : subarray,
    );
  };

  // O estreitamento de tipo não sobrevive dentro dos callbacks do JSX, então a
  // orientação fixa é capturada aqui uma vez.
  const fixedOrientation =
    selectedSubarray?.orientation.kind === "fixed"
      ? selectedSubarray.orientation
      : null;

  const sharedOrientations: SharedOrientationGroup[] =
    selectedSubarray?.sharedOrientations ?? [];
  const sharedStrings = sharedOrientations.reduce(
    (total, group) => total + group.strings,
    0,
  );
  const primaryStrings = selectedSubarray
    ? Math.max(0, selectedSubarray.electrical.totalStrings - sharedStrings)
    : 0;

  const updateSharedOrientations = (
    next: SharedOrientationGroup[] | undefined,
  ) => {
    updateSelected((subarray) => {
      if (subarray.orientation.kind !== "fixed") return subarray;
      if (next?.length) return { ...subarray, sharedOrientations: next };
      // Sem grupos, o campo some em vez de ficar como lista vazia: ausência é
      // o estado que o motor lê como "uma orientação só".
      const cleared = { ...subarray };
      delete cleared.sharedOrientations;
      return cleared;
    });
  };

  const addSharedOrientation = () => {
    if (!fixedOrientation || !selectedSubarray) return;
    // Uma água oposta é o caso que motiva a função; o projetista ajusta.
    updateSharedOrientations([
      ...sharedOrientations,
      {
        id: `${selectedSubarray.id}-agua-${sharedOrientations.length + 2}`,
        label: `Água ${sharedOrientations.length + 2}`,
        orientation: {
          ...fixedOrientation,
          azimuthDeg: (fixedOrientation.azimuthDeg + 180) % 360,
        },
        strings: Math.max(
          1,
          Math.floor(selectedSubarray.electrical.totalStrings / 2),
        ),
      },
    ]);
  };

  const updateSharedOrientation = (
    index: number,
    patch: Partial<SharedOrientationGroup> & {
      orientationPatch?: Partial<FixedOrientation>;
    },
  ) => {
    const { orientationPatch, ...rest } = patch;
    updateSharedOrientations(
      sharedOrientations.map((group, currentIndex) =>
        currentIndex === index
          ? {
              ...group,
              ...rest,
              orientation: orientationPatch
                ? { ...group.orientation, ...orientationPatch }
                : group.orientation,
            }
          : group,
      ),
    );
  };

  const updateSeasonalTilt = (patch: Partial<SeasonalTiltSchedule>) => {
    updateSelected((subarray) =>
      subarray.orientation.kind === "fixed" && subarray.orientation.seasonalTilt
        ? {
            ...subarray,
            orientation: {
              ...subarray.orientation,
              seasonalTilt: { ...subarray.orientation.seasonalTilt, ...patch },
            },
          }
        : subarray,
    );
  };

  const updateTracker = (patch: Partial<SingleAxisOrientation>) => {
    updateSelected((subarray) =>
      subarray.orientation.kind === "single-axis"
        ? {
            ...subarray,
            orientation: { ...subarray.orientation, ...patch },
          }
        : subarray,
    );
  };

  const updateDualTracker = (patch: Partial<DualAxisOrientation>) => {
    updateSelected((subarray) =>
      subarray.orientation.kind === "dual-axis"
        ? { ...subarray, orientation: { ...subarray.orientation, ...patch } }
        : subarray,
    );
  };

  const leaveStudio = () => {
    if (
      !hasUnsavedChanges ||
      window.confirm("Descartar as alterações não salvas dos campos FV?")
    ) {
      onBack();
    }
  };

  const savePlant = () => {
    if (!project.system || errors.length) {
      setLiveMessage("Ainda existem erros bloqueantes nos campos FV.");
      validationRef.current?.focus();
      return;
    }
    const normalized = normalizePlantConfiguration(
      plant,
      project.system,
      project.simulationConfiguration?.tiltDeg ?? 20,
      project.simulationConfiguration?.azimuthDeg ?? 0,
      project.simulationConfiguration?.albedo ?? 0.2,
    );
    const normalizedErrors = validatePlantConfiguration(
      normalized,
      project.system,
    ).filter((validation) => validation.severity === "error");
    if (normalizedErrors.length) {
      setLiveMessage("A configuração normalizada ainda contém erros.");
      validationRef.current?.focus();
      return;
    }
    onSave(normalized);
  };

  const allocationPercent = expectedStrings
    ? clamp((totalStrings / expectedStrings) * 100, 0, 100)
    : 0;

  return (
    <>
      <header className="topbar field-topbar">
        <div className="breadcrumb">
          <button type="button" onClick={leaveStudio}>{project.name}</button>
          <span>/</span>
          <strong>Campos FV</strong>
        </div>
        <div className="topbar-actions field-topbar-actions">
          <span
            aria-live="polite"
            className={`field-design-state ${
              errors.length
                ? "field-design-state-error"
                : warnings.length
                  ? "field-design-state-warning"
                  : ""
            }`}
          >
            <span aria-hidden="true">●</span>
            {errors.length
              ? `${errors.length} erro(s) bloqueante(s)`
              : warnings.length
                ? `${warnings.length} aviso(s) para revisar`
                : hasUnsavedChanges
                  ? "Alterações não salvas"
                  : "Campos válidos"}
          </span>
          <button className="button button-secondary" type="button" onClick={leaveStudio}>
            Sair
          </button>
          <button
            className="button button-primary"
            disabled={!project.system || errors.length > 0}
            onClick={savePlant}
            type="button"
          >
            Salvar campos <span aria-hidden="true">✓</span>
          </button>
        </div>
      </header>

      <div className="field-studio-content">
        <section className="field-title-row">
          <div>
            <span className="eyebrow">ETAPA 3 · GEOMETRIA DA PLANTA</span>
            <h1>Campos e orientação</h1>
            <p>
              Distribua strings e inversores entre campos fixos ou trackers e configure a resposta bifacial de <strong>{project.name}</strong>.
            </p>
          </div>
          <div className="field-context-card">
            <span>SISTEMA DE REFERÊNCIA</span>
            <strong>{expectedStrings} strings · {expectedInverters} inversor(es)</strong>
            <small>{formatNumber(project.capacityKwp, 2)} kWp no projeto elétrico</small>
          </div>
        </section>

        <ol className="field-flow" aria-label="Etapas do projeto">
          <li className="field-flow-done"><span>✓</span><small>Local e clima</small></li>
          <li aria-hidden="true"><i /></li>
          <li className="field-flow-done"><span>✓</span><small>Sistema</small></li>
          <li aria-hidden="true"><i /></li>
          <li className="field-flow-current" aria-current="step"><span>3</span><small>Campos FV</small></li>
          <li aria-hidden="true"><i /></li>
          <li><span>4</span><small>Perdas</small></li>
          <li aria-hidden="true"><i /></li>
          <li><span>5</span><small>Cena 2.5D</small></li>
          <li aria-hidden="true"><i /></li>
          <li><span>6</span><small>Simulação</small></li>
        </ol>

        <div className="field-layout">
          <aside className="panel field-list-panel" aria-label="Campos fotovoltaicos">
            <div className="field-list-heading">
              <div>
                <span className="eyebrow">SUBARRANJOS</span>
                <h2>{plant.subarrays.length} campo(s)</h2>
                <p>Cada campo possui banco de inversores independente.</p>
              </div>
              <button
                aria-label="Adicionar campo fotovoltaico"
                className="field-add-button"
                disabled={!canAddField}
                onClick={() => appendField(selectedSubarray?.id ?? "")}
                title={canAddField ? "Adicionar campo" : "Reserve uma string e um inversor"}
                type="button"
              >
                <span aria-hidden="true">＋</span>
              </button>
            </div>

            <ul className="field-list">
              {plant.subarrays.map((subarray) => (
                <li className="field-list-item" key={subarray.id}>
                  <button
                    aria-current={selectedSubarray?.id === subarray.id ? "true" : undefined}
                    className="field-list-button"
                    onClick={() => setSelectedId(subarray.id)}
                    type="button"
                  >
                    <span className="field-list-icon" aria-hidden="true">
                      {subarray.orientation.kind === "fixed" ? "▱" : subarray.orientation.kind === "single-axis" ? "↔" : "◎"}
                    </span>
                    <span className="field-list-copy">
                      <strong>{subarray.label || "Campo sem nome"}</strong>
                      <small>
                        {orientationLabel(subarray)} · {subarray.electrical.totalStrings} string(s) · {subarray.electrical.inverterCount} inv.
                      </small>
                    </span>
                  </button>
                  {selectedSubarray?.id === subarray.id && (
                    <div className="field-list-actions">
                      <button
                        disabled={!canDuplicateSelected}
                        onClick={() => appendField(subarray.id, true)}
                        type="button"
                      >
                        Duplicar
                      </button>
                      <button
                        disabled={plant.subarrays.length <= 1}
                        onClick={() => removeField(subarray.id)}
                        type="button"
                      >
                        Remover
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            <p className="field-list-help">
              Para criar outro campo, o sistema precisa ter ao menos uma string e um inversor disponíveis para redistribuição.
            </p>
          </aside>

          {selectedSubarray ? (
            <section className="panel field-editor-panel">
              <header className="field-editor-heading">
                <div>
                  <span className="eyebrow">CAMPO SELECIONADO</span>
                  <h2>{selectedSubarray.label || "Campo sem nome"}</h2>
                  <p>{formatNumber(subarrayCapacityKwp(selectedSubarray), 2)} kWp alocados neste campo.</p>
                </div>
                <span className="field-list-icon" aria-hidden="true">
                  {selectedSubarray.orientation.kind === "fixed" ? "▱" : selectedSubarray.orientation.kind === "single-axis" ? "↔" : "◎"}
                </span>
              </header>

              <section className="field-section">
                <div className="field-section-heading">
                  <span>01</span>
                  <div><h3>Identificação e alocação</h3><p>Strings e inversores não podem ser compartilhados entre campos nesta versão.</p></div>
                </div>
                <div className="field-form-grid">
                  <label className="field-control field-control-wide">
                    <span>Nome do campo</span>
                    <input
                      aria-invalid={!selectedSubarray.label.trim() || undefined}
                      maxLength={80}
                      onChange={(event) => updateSelected((subarray) => ({ ...subarray, label: event.target.value }))}
                      value={selectedSubarray.label}
                    />
                    <small>Use um nome identificável no relatório, como “Bloco leste”.</small>
                  </label>
                  <NumericField
                    hint={`Total do sistema: ${expectedStrings} strings.`}
                    integer
                    label="Strings neste campo"
                    min={1}
                    onValue={(value) => updateSelected((subarray) => ({ ...subarray, electrical: { ...subarray.electrical, totalStrings: Math.round(value) } }))}
                    step={1}
                    unit="un."
                    value={selectedSubarray.electrical.totalStrings}
                  />
                  <NumericField
                    hint={`Total do sistema: ${expectedInverters} inversor(es).`}
                    integer
                    label="Inversores neste campo"
                    min={1}
                    onValue={(value) => updateSelected((subarray) => ({ ...subarray, electrical: { ...subarray.electrical, inverterCount: Math.round(value) } }))}
                    step={1}
                    unit="un."
                    value={selectedSubarray.electrical.inverterCount}
                  />
                </div>
              </section>

              <section className="field-section">
                <div className="field-section-heading">
                  <span>02</span>
                  <div><h3>Estrutura e orientação</h3><p>Azimutes seguem a bússola: 0° norte, 90° leste e 180° sul.</p></div>
                </div>
                <fieldset className="field-mounting-choice">
                  <legend>Tipo de estrutura</legend>
                  <button
                    aria-pressed={selectedSubarray.orientation.kind === "fixed"}
                    className="field-mounting-card"
                    onClick={() => selectMounting("fixed")}
                    type="button"
                  >
                    <span aria-hidden="true">▱</span>
                    <strong>Estrutura fixa</strong>
                    <small>Inclinação e azimute constantes durante o ano.</small>
                  </button>
                  <button
                    aria-pressed={selectedSubarray.orientation.kind === "single-axis"}
                    className="field-mounting-card"
                    onClick={() => selectMounting("single-axis")}
                    type="button"
                  >
                    <span aria-hidden="true">↔</span>
                    <strong>Tracker de eixo único</strong>
                    <small>Rotação horária com backtracking opcional.</small>
                  </button>
                  <button
                    aria-pressed={selectedSubarray.orientation.kind === "dual-axis"}
                    className="field-mounting-card"
                    onClick={() => selectMounting("dual-axis")}
                    type="button"
                  >
                    <span aria-hidden="true">◎</span>
                    <strong>Tracker de dois eixos</strong>
                    <small>Normal ao Sol, com limites de azimute/inclinação e stow.</small>
                  </button>
                </fieldset>

                {selectedSubarray.orientation.kind === "fixed" ? (
                  <>
                    <div className="field-form-grid">
                      <NumericField label="Inclinação" min={0} max={90} unit="°" value={selectedSubarray.orientation.tiltDeg} onValue={(value) => updateFixed({ tiltDeg: value })} />
                      <NumericField label="Azimute" min={0} max={359.999} unit="°" value={selectedSubarray.orientation.azimuthDeg} onValue={(value) => updateFixed({ azimuthDeg: value })} />
                    </div>

                    <fieldset className="seasonal-tilt-editor">
                      <legend>Ajuste sazonal de inclinação</legend>
                      <label className="seasonal-tilt-toggle">
                        <input
                          aria-label="A estrutura é remontada duas vezes por ano"
                          checked={Boolean(selectedSubarray.orientation.seasonalTilt)}
                          onChange={(event) =>
                            updateFixed(
                              event.target.checked
                                ? {
                                    seasonalTilt: defaultSeasonalTilt(
                                      fixedOrientation?.tiltDeg ?? 20,
                                      fixedOrientation?.azimuthDeg ?? 0,
                                    ),
                                  }
                                : { seasonalTilt: undefined },
                            )
                          }
                          type="checkbox"
                        />
                        <span>
                          <strong>A estrutura é remontada duas vezes por ano</strong>
                          <small>
                            Duas posições fixas, não rastreamento. Exige mão de obra
                            no local em cada troca.
                          </small>
                        </span>
                      </label>

                      {selectedSubarray.orientation.seasonalTilt ? (
                        <>
                          <div className="field-form-grid">
                            <NumericField
                              label="Inclinação de verão"
                              min={0}
                              max={90}
                              unit="°"
                              value={selectedSubarray.orientation.seasonalTilt.summerTiltDeg}
                              onValue={(value) => updateSeasonalTilt({ summerTiltDeg: value })}
                            />
                            <NumericField
                              label="Começa no dia"
                              min={1}
                              max={365}
                              value={selectedSubarray.orientation.seasonalTilt.summerStartDayOfYear}
                              onValue={(value) => updateSeasonalTilt({ summerStartDayOfYear: value })}
                            />
                            <NumericField
                              label="Inclinação de inverno"
                              min={0}
                              max={90}
                              unit="°"
                              value={selectedSubarray.orientation.seasonalTilt.winterTiltDeg}
                              onValue={(value) => updateSeasonalTilt({ winterTiltDeg: value })}
                            />
                            <NumericField
                              label="Começa no dia"
                              min={1}
                              max={365}
                              value={selectedSubarray.orientation.seasonalTilt.winterStartDayOfYear}
                              onValue={(value) => updateSeasonalTilt({ winterStartDayOfYear: value })}
                            />
                          </div>
                          <p className="seasonal-tilt-note">
                            O espaçamento entre fileiras é dimensionado pela maior das
                            duas inclinações, que projeta a sombra mais longa. A cena de
                            sombreamento é reconstruída para cada posição.
                          </p>
                        </>
                      ) : null}
                    </fieldset>

                    <fieldset className="shared-orientation-editor">
                      <legend>Orientações na mesma entrada MPPT</legend>
                      <p className="shared-orientation-note">
                        Telhado de duas águas ligado a um inversor só. Strings em
                        paralelo compartilham a tensão, então nenhuma água opera
                        no seu próprio ponto de máxima potência — e essa perda
                        não aparece em nenhum outro lugar do cálculo.
                      </p>

                      {sharedOrientations.map((group, index) => (
                        <div className="shared-orientation-row" key={group.id}>
                          <div className="field-form-grid">
                            <label>
                              <span>Nome</span>
                              <input
                                onChange={(event) =>
                                  updateSharedOrientation(index, {
                                    label: event.target.value,
                                  })
                                }
                                type="text"
                                value={group.label}
                              />
                            </label>
                            <NumericField
                              label="Inclinação"
                              min={0}
                              max={90}
                              unit="°"
                              value={group.orientation.tiltDeg}
                              onValue={(value) =>
                                updateSharedOrientation(index, {
                                  orientationPatch: { tiltDeg: value },
                                })
                              }
                            />
                            <NumericField
                              label="Azimute"
                              min={0}
                              max={359.999}
                              unit="°"
                              value={group.orientation.azimuthDeg}
                              onValue={(value) =>
                                updateSharedOrientation(index, {
                                  orientationPatch: { azimuthDeg: value },
                                })
                              }
                            />
                            <NumericField
                              label="Strings"
                              min={1}
                              max={Math.max(
                                1,
                                selectedSubarray.electrical.totalStrings - 1,
                              )}
                              value={group.strings}
                              onValue={(value) =>
                                updateSharedOrientation(index, {
                                  strings: Math.round(value),
                                })
                              }
                            />
                          </div>
                          <button
                            className="button button-quiet"
                            onClick={() =>
                              updateSharedOrientations(
                                sharedOrientations.filter(
                                  (_entry, currentIndex) => currentIndex !== index,
                                ),
                              )
                            }
                            type="button"
                          >
                            Remover
                          </button>
                        </div>
                      ))}

                      <div className="shared-orientation-actions">
                        <button
                          className="button button-secondary"
                          disabled={primaryStrings <= 1}
                          onClick={addSharedOrientation}
                          type="button"
                        >
                          Adicionar orientação
                        </button>
                        {sharedOrientations.length > 0 ? (
                          <small>
                            Orientação principal fica com {primaryStrings} de{" "}
                            {selectedSubarray.electrical.totalStrings} strings.
                            As strings saem do total do campo, não se somam a ele.
                          </small>
                        ) : null}
                      </div>
                    </fieldset>
                  </>
                ) : selectedSubarray.orientation.kind === "single-axis" ? (
                  <>
                    <div className="field-form-grid">
                      <NumericField label="Inclinação do eixo" min={0} max={90} unit="°" value={selectedSubarray.orientation.axisTiltDeg} onValue={(value) => updateTracker({ axisTiltDeg: value })} />
                      <NumericField label="Azimute do eixo" min={0} max={359.999} unit="°" value={selectedSubarray.orientation.axisAzimuthDeg} onValue={(value) => updateTracker({ axisAzimuthDeg: value })} />
                      <NumericField label="Rotação mínima" min={-90} max={89.9} unit="°" value={selectedSubarray.orientation.minRotationDeg} onValue={(value) => updateTracker({ minRotationDeg: value })} />
                      <NumericField label="Rotação máxima" min={-89.9} max={90} unit="°" value={selectedSubarray.orientation.maxRotationDeg} onValue={(value) => updateTracker({ maxRotationDeg: value })} />
                      <NumericField label="Inclinação transversal" min={-45} max={45} unit="°" value={selectedSubarray.orientation.crossAxisTiltDeg} onValue={(value) => updateTracker({ crossAxisTiltDeg: value })} />
                      <NumericField label="Descanso noturno" min={-90} max={90} unit="°" value={selectedSubarray.orientation.nightStowAngleDeg} onValue={(value) => updateTracker({ nightStowAngleDeg: value })} />
                      <NumericField label="Posição de vento" min={-90} max={90} unit="°" value={selectedSubarray.orientation.windStowAngleDeg} onValue={(value) => updateTracker({ windStowAngleDeg: value })} />
                      <NumericField label="Limite de vento" min={0} max={30} unit="m/s" value={selectedSubarray.orientation.windStowSpeedMs} onValue={(value) => updateTracker({ windStowSpeedMs: value })} />
                    </div>
                    <label className="field-switch-card">
                      <span><strong>Backtracking</strong><small>Reduz a rotação para limitar sombras entre fileiras.</small></span>
                      <input aria-label="Ativar backtracking" checked={selectedSubarray.orientation.backtracking} onChange={(event) => updateTracker({ backtracking: event.target.checked })} type="checkbox" />
                    </label>
                    <div className="field-derived-note"><span aria-hidden="true">i</span><p>{TRACKER_MODEL_VERSION}. O ângulo real é limitado pela rotação mecânica e pela geometria regular das fileiras.</p></div>
                  </>
                ) : (
                  <>
                    <div className="field-form-grid">
                      <NumericField label="Inclinação mínima" min={0} max={89.9} unit="°" value={selectedSubarray.orientation.minTiltDeg} onValue={(value) => updateDualTracker({ minTiltDeg: value })} />
                      <NumericField label="Inclinação máxima" min={0.1} max={90} unit="°" value={selectedSubarray.orientation.maxTiltDeg} onValue={(value) => updateDualTracker({ maxTiltDeg: value })} />
                      <NumericField label="Azimute mínimo" min={0} max={359.8} unit="°" value={selectedSubarray.orientation.minAzimuthDeg} onValue={(value) => updateDualTracker({ minAzimuthDeg: value })} />
                      <NumericField label="Azimute máximo" min={0.1} max={359.9} unit="°" value={selectedSubarray.orientation.maxAzimuthDeg} onValue={(value) => updateDualTracker({ maxAzimuthDeg: value })} />
                      <NumericField label="Inclinação noturna" min={0} max={90} unit="°" value={selectedSubarray.orientation.nightStowTiltDeg} onValue={(value) => updateDualTracker({ nightStowTiltDeg: value })} />
                      <NumericField label="Azimute noturno" min={0} max={359.9} unit="°" value={selectedSubarray.orientation.nightStowAzimuthDeg} onValue={(value) => updateDualTracker({ nightStowAzimuthDeg: value })} />
                      <NumericField label="Inclinação de vento" min={0} max={90} unit="°" value={selectedSubarray.orientation.windStowTiltDeg} onValue={(value) => updateDualTracker({ windStowTiltDeg: value })} />
                      <NumericField label="Azimute de vento" min={0} max={359.9} unit="°" value={selectedSubarray.orientation.windStowAzimuthDeg} onValue={(value) => updateDualTracker({ windStowAzimuthDeg: value })} />
                      <NumericField label="Limite de vento" min={0} max={30} unit="m/s" value={selectedSubarray.orientation.windStowSpeedMs} onValue={(value) => updateDualTracker({ windStowSpeedMs: value })} />
                    </div>
                    <div className="field-derived-note"><span aria-hidden="true">i</span><p>{TRACKER_MODEL_VERSION}. O rastreamento ideal aponta a normal ao Sol; inclinação e azimute são limitados separadamente antes do cálculo de AOI.</p></div>
                  </>
                )}
              </section>

              <section className="field-section">
                <div className="field-section-heading">
                  <span>03</span>
                  <div><h3>Geometria das fileiras</h3><p>O GCR é calculado pela largura coletora dividida pelo pitch.</p></div>
                </div>
                <div className="field-form-grid">
                  <NumericField label="Largura coletora" min={0.1} unit="m" value={selectedSubarray.orientation.rows.collectorWidthM} onValue={(value) => updateRows({ collectorWidthM: value })} />
                  <NumericField label="Pitch entre fileiras" min={0.1} unit="m" value={selectedSubarray.orientation.rows.pitchM} onValue={(value) => updateRows({ pitchM: value })} />
                  <NumericField label="Altura do centro" min={0.1} unit="m" value={selectedSubarray.orientation.rows.centerHeightM} onValue={(value) => updateRows({ centerHeightM: value })} />
                  <NumericField integer label="Quantidade de fileiras" min={1} step={1} unit="un." value={selectedSubarray.orientation.rows.rowCount} onValue={(value) => updateRows({ rowCount: Math.round(value) })} />
                  <label className="field-control">
                    <span>GCR calculado</span>
                    <span className="field-input-unit"><input aria-label="GCR calculado" disabled value={formatNumber(selectedSubarray.orientation.rows.collectorWidthM / selectedSubarray.orientation.rows.pitchM, 3)} /><b>—</b></span>
                    <small>Faixa física aceita: acima de 0 e até 1.</small>
                  </label>
                </div>
              </section>

              <section className="field-section">
                <div className="field-section-heading">
                  <span>04</span>
                  <div><h3>Bifacialidade</h3><p>Combine a frente com a irradiância traseira estimada pelo modelo de fileiras infinitas.</p></div>
                </div>
                <label className="field-switch-card">
                  <span><strong>Ativar modelo bifacial</strong><small>Aplica albedo mensal, sombreamento estrutural e mismatch traseiro.</small></span>
                  <input
                    aria-label="Ativar modelo bifacial"
                    checked={selectedSubarray.bifacial.enabled}
                    onChange={(event) => updateSelected((subarray) => ({ ...subarray, bifacial: { ...subarray.bifacial, enabled: event.target.checked } }))}
                    type="checkbox"
                  />
                </label>
                {selectedSubarray.bifacial.enabled && (
                  <>
                    <div className="field-form-grid">
                      <NumericField label="Fator de bifacialidade" min={0} max={100} unit="%" value={selectedSubarray.bifacial.bifacialityFactor * 100} onValue={(value) => updateSelected((subarray) => ({ ...subarray, bifacial: { ...subarray.bifacial, bifacialityFactor: value / 100 } }))} />
                      <NumericField label="Sombra da estrutura" min={0} max={99.9} unit="%" value={selectedSubarray.bifacial.structureShadingPercent} onValue={(value) => updateSelected((subarray) => ({ ...subarray, bifacial: { ...subarray.bifacial, structureShadingPercent: value } }))} />
                      <NumericField label="Transparência da estrutura" min={0} max={100} unit="%" value={selectedSubarray.bifacial.structureTransparencyPercent} onValue={(value) => updateSelected((subarray) => ({ ...subarray, bifacial: { ...subarray.bifacial, structureTransparencyPercent: value } }))} />
                      <NumericField label="Mismatch traseiro" min={0} max={99.9} unit="%" value={selectedSubarray.bifacial.rearMismatchPercent} onValue={(value) => updateSelected((subarray) => ({ ...subarray, bifacial: { ...subarray.bifacial, rearMismatchPercent: value } }))} />
                      <NumericField label="Sujidade traseira" min={0} max={99.9} unit="%" value={selectedSubarray.bifacial.rearSoilingPercent} onValue={(value) => updateSelected((subarray) => ({ ...subarray, bifacial: { ...subarray.bifacial, rearSoilingPercent: value } }))} />
                      <NumericField label="IAM traseiro (b0)" min={0} max={1} step={0.01} value={selectedSubarray.bifacial.rearIamB0} onValue={(value) => updateSelected((subarray) => ({ ...subarray, bifacial: { ...subarray.bifacial, rearIamB0: value } }))} />
                    </div>
                    <fieldset className="field-monthly-editor">
                      <legend>Albedo mensal do solo</legend>
                      <p>Informe a refletância como porcentagem para cada mês.</p>
                      <div className="field-monthly-grid">
                        {MONTHS.map((month, index) => (
                          <NumericField
                            key={month}
                            label={month}
                            min={0}
                            max={100}
                            unit="%"
                            value={(selectedSubarray.bifacial.groundAlbedoMonthly[index] ?? 0.2) * 100}
                            onValue={(value) => updateSelected((subarray) => {
                              const monthly = [...subarray.bifacial.groundAlbedoMonthly];
                              monthly[index] = value / 100;
                              return { ...subarray, bifacial: { ...subarray.bifacial, groundAlbedoMonthly: monthly } };
                            })}
                          />
                        ))}
                      </div>
                    </fieldset>
                    <fieldset className="field-monthly-editor">
                      <legend>Sujidade traseira mensal</legend>
                      <p>O valor constante acima é mantido por compatibilidade; esta série mensal participa do cálculo.</p>
                      <div className="field-monthly-grid">
                        {MONTHS.map((month, index) => (
                          <NumericField
                            key={`rear-soiling-${month}`}
                            label={month}
                            min={0}
                            max={99.9}
                            unit="%"
                            value={selectedSubarray.bifacial.rearSoilingMonthlyPercent[index] ?? selectedSubarray.bifacial.rearSoilingPercent}
                            onValue={(value) => updateSelected((subarray) => {
                              const monthly = [...subarray.bifacial.rearSoilingMonthlyPercent];
                              monthly[index] = value;
                              return { ...subarray, bifacial: { ...subarray.bifacial, rearSoilingMonthlyPercent: monthly } };
                            })}
                          />
                        ))}
                      </div>
                    </fieldset>
                    <div className="field-derived-note"><span aria-hidden="true">i</span><p>{BIFACIAL_MODEL_VERSION}. Resultado preliminar sem efeitos de extremidade, terreno complexo ou sombras entre campos.</p></div>
                  </>
                )}
              </section>
            </section>
          ) : (
            <section className="panel field-empty-editor">
              <div>
                <h2>Sistema elétrico necessário</h2>
                <p>Configure módulos, strings e inversores antes de criar os campos da planta.</p>
                {onReviewSystem && <button className="button button-primary" onClick={onReviewSystem} type="button">Abrir sistema elétrico</button>}
              </div>
            </section>
          )}

          <aside className="panel field-summary-panel" ref={validationRef} tabIndex={-1}>
            <header className="field-summary-heading">
              <div><span className="eyebrow">REVISÃO DA PLANTA</span><h2>{errors.length ? "Corrija antes de salvar" : "Campos prontos para integrar"}</h2><p>Alocação elétrica, geometria e modelos ativos.</p></div>
            </header>
            <div className="field-allocation-meter">
              <div><span>STRINGS ALOCADAS</span><strong>{totalStrings} / {expectedStrings}</strong></div>
              <span className="field-allocation-track"><i className={totalStrings > expectedStrings ? "field-allocation-over" : ""} style={{ width: `${allocationPercent}%` }} /></span>
              <small>{availableStrings === 0 ? "Distribuição completa" : availableStrings > 0 ? `${availableStrings} string(s) ainda disponíveis` : `${Math.abs(availableStrings)} string(s) acima do sistema`}</small>
            </div>
            <dl className="field-summary-list">
              <div><dt>Potência DC</dt><dd>{formatNumber(totalCapacityKwp, 2)} kWp</dd></div>
              <div><dt>Inversores</dt><dd>{totalInverters} / {expectedInverters}</dd></div>
              <div><dt>Campos fixos</dt><dd>{plant.subarrays.length - trackerFields}</dd></div>
              <div><dt>Trackers</dt><dd>{trackerFields}</dd></div>
              <div><dt>Bifaciais</dt><dd>{bifacialFields}</dd></div>
              <div><dt>Cena próxima</dt><dd>{sceneCompatible ? "Compatível" : "Modelo regular"}</dd></div>
            </dl>
            {validations.length ? (
              <div className="field-validation-list" aria-live="polite">
                {validations.map((validation, index) => (
                  <div className={`field-validation-item ${validation.severity === "error" ? "field-validation-item-error" : ""}`} key={`${validation.id}-${validation.subarrayId ?? "plant"}-${index}`}>
                    <span aria-hidden="true">{validation.severity === "error" ? "×" : "!"}</span>
                    <p>{validation.message}</p>
                  </div>
                ))}
              </div>
            ) : (
              <div className="field-validation-ok"><span aria-hidden="true">✓</span><p>Todas as strings e todos os inversores foram distribuídos; os parâmetros estão dentro dos limites.</p></div>
            )}
            <button className="button button-primary field-save-button" disabled={!project.system || errors.length > 0} onClick={savePlant} type="button">Salvar e continuar</button>
            <small className="field-summary-disclaimer">Trackers e bifacialidade são modelos de pré-viabilidade; confirme implantação, estrutura e estratégia de controle no projeto executivo.</small>
          </aside>
        </div>

        <p className="sr-only" aria-live="polite">{liveMessage}</p>
      </div>
    </>
  );
}
