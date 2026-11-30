"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ChangeEvent, ReactNode } from "react";
import type { ProjectClimate, ProjectLocation } from "./climate-types";
import {
  calculateElectricalDesign,
  moduleQualityLossRecommendationPercent,
  resolveInverter,
  resolveModule,
  type ElectricalConfiguration,
} from "./electrical";
import {
  importHorizonProfile,
  type HorizonAzimuthConvention,
  type HorizonFormatDetection,
} from "./horizon-import";
import {
  DEFAULT_PHYSICAL_IAM,
  iamModelLabel,
  validateIamModel,
  type IamModel,
} from "./iam";
import SunChartView from "./sun-chart-view";
import {
  climateSiteFromCoordinates,
  interpolateHorizonElevation,
  normalizeSimulationConfiguration,
  validateSimulationConfiguration,
  type HorizonPoint,
  type SimulationConfiguration,
  type SimulationResult,
} from "./simulation";
import type { PlantConfiguration } from "./plant";
import {
  TRANSPOSITION_MODEL_METADATA,
  TRANSPOSITION_MODEL_NUMBER,
  TRANSPOSITION_MODEL_VERSION,
  type TranspositionModel,
} from "./transposition";

export type LossesStudioProject = {
  id: string;
  name: string;
  capacityKwp: number;
  location?: ProjectLocation;
  climate?: ProjectClimate;
  system?: ElectricalConfiguration;
  plantConfiguration?: PlantConfiguration;
  plantNeedsReview?: boolean;
  simulationConfiguration?: SimulationConfiguration;
  simulation?: SimulationResult;
};

type LossesStudioProps = {
  project: LossesStudioProject;
  onBack: () => void;
  onSave: (configuration: SimulationConfiguration) => void;
};

type HorizonMode = "empty" | "manual" | "csv";
type SoilingMode = "uniform" | "monthly";
type HorizonFileState = {
  name: string | null;
  status: "idle" | "reading" | "valid" | "invalid";
  errors: string[];
  warnings: string[];
};

type NumericConfigurationField =
  | "iamB0"
  | "thermalU0Wm2K"
  | "thermalU1Wm2KPerMs"
  | "moduleQualityLossPercent"
  | "lidLossPercent"
  | "letidLossPercent"
  | "mismatchPercent"
  | "dcWiringLossPercentAtStc"
  | "acWiringLossPercentAtNominal"
  | "transformerIronLossKw"
  | "transformerCopperLossPercentAtNominal"
  | "auxiliaryDayPowerKw"
  | "auxiliaryProportionalPercent"
  | "auxiliaryNightPowerKw"
  | "availabilityLossPercent"
  | "gridPowerLimitKw"
  | "peakShavingThresholdKw";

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
];

const TRANSPOSITION_CHOICES: ReadonlyArray<{
  model: TranspositionModel;
  badge: string;
  components: readonly string[];
  limitation: string;
}> = [
  {
    model: "perez-ineichen",
    badge: "Recomendado",
    components: ["Céu isotrópico", "Circumsolar", "Horizonte"],
    limitation: "Requer DHI e DNI horários coerentes e de boa qualidade.",
  },
  {
    model: "hay-davies",
    badge: "Intermediário",
    components: ["Céu isotrópico", "Circumsolar"],
    limitation: "Não representa o brilho ou escurecimento do horizonte.",
  },
  {
    model: "isotropic",
    badge: "Compatibilidade",
    components: ["Céu isotrópico"],
    limitation: "Não representa o brilho circumsolar nem o horizonte.",
  },
];

function readLocaleNumber(value: string) {
  const normalized = value.trim().replace(",", ".");
  if (!normalized || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) {
    return null;
  }
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatNumber(value: number, digits = 1) {
  if (!Number.isFinite(value)) return "—";
  return value.toLocaleString("pt-BR", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function cloneConfiguration(configuration: SimulationConfiguration) {
  return {
    ...configuration,
    transposition: { ...configuration.transposition },
    soilingMonthlyPercent: [...configuration.soilingMonthlyPercent],
    horizonProfile: configuration.horizonProfile.map((point) => ({ ...point })),
  };
}

function uniqueMessages(messages: string[]) {
  return [...new Set(messages)];
}

type DecimalInputProps = {
  label: string;
  value: number;
  onValue: (value: number) => void;
  unit?: string;
  hint?: string;
  min?: number;
  max?: number;
  step?: number;
  compact?: boolean;
};

function DecimalInput({
  label,
  value,
  onValue,
  unit,
  hint,
  min,
  max,
  step,
  compact = false,
}: DecimalInputProps) {
  const descriptionId = useId();
  const [draft, setDraft] = useState(() =>
    Number.isFinite(value) ? String(value) : "",
  );
  const focusedRef = useRef(false);

  useEffect(() => {
    if (!focusedRef.current) {
      setDraft(Number.isFinite(value) ? String(value) : "");
    }
  }, [value]);

  const changeValue = (next: string) => {
    setDraft(next);
    const parsed = readLocaleNumber(next);
    onValue(parsed ?? Number.NaN);
  };

  const input = (
    <input
      aria-label={compact ? label : undefined}
      aria-invalid={!Number.isFinite(value)}
      aria-describedby={
        [hint ? descriptionId : null, !Number.isFinite(value) ? "losses-validation-summary" : null]
          .filter(Boolean)
          .join(" ") || undefined
      }
      aria-errormessage={
        !Number.isFinite(value) ? "losses-validation-summary" : undefined
      }
      inputMode="decimal"
      max={max}
      min={min}
      onBlur={() => {
        focusedRef.current = false;
        if (Number.isFinite(value)) setDraft(String(value));
      }}
      onChange={(event) => changeValue(event.target.value)}
      onFocus={() => {
        focusedRef.current = true;
      }}
      pattern="[+-]?[0-9]+([.,][0-9]+)?"
      step={step}
      type="text"
      value={draft}
    />
  );

  if (compact) {
    return <span className="losses-table-input">{input}</span>;
  }

  return (
    <label className="system-field losses-field">
      <span>{label}</span>
      <div className="system-input-unit">
        {input}
        {unit && <b>{unit}</b>}
      </div>
      {hint && <small id={descriptionId}>{hint}</small>}
    </label>
  );
}

function FeatureState({ active }: { active: boolean }) {
  return (
    <span
      className={`losses-feature-state ${
        active ? "losses-feature-active" : "losses-feature-off"
      }`}
    >
      {active ? "Ativo" : "Desativado"}
    </span>
  );
}

function LossField({
  active,
  children,
}: {
  active: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={`loss-toggle-card losses-field-card ${
        active ? "toggle-active is-active" : "is-off"
      }`}
    >
      {children}
      <FeatureState active={active} />
    </div>
  );
}

function HorizonGraph({ points }: { points: HorizonPoint[] }) {
  const samples = useMemo(
    () =>
      Array.from({ length: 36 }, (_, index) => {
        const azimuthDeg = index * 10;
        const interpolatedElevation = interpolateHorizonElevation(
          points,
          azimuthDeg,
        );
        return {
          azimuthDeg,
          elevationDeg: Number.isFinite(interpolatedElevation)
            ? Math.max(0, Math.min(90, interpolatedElevation))
            : 0,
        };
      }),
    [points],
  );
  const maximum = points.length
    ? Math.max(...points.map((point) => point.elevationDeg))
    : 0;

  return (
    <figure className="horizon-figure">
      <figcaption>
        <strong>Perfil interpolado</strong>
        <span>0° norte · 90° leste · 180° sul · 270° oeste</span>
      </figcaption>
      <div
        aria-label={`Perfil de horizonte com ${points.length} ponto(s) e elevação máxima de ${formatNumber(maximum, 1)} graus.`}
        className="horizon-chart"
        role="img"
      >
        {samples.map((sample) => (
          <i
            aria-hidden="true"
            className="horizon-bar"
            data-value={`${sample.azimuthDeg}° · ${formatNumber(sample.elevationDeg, 1)}°`}
            key={sample.azimuthDeg}
            style={{
              height: `${Math.max(1, (sample.elevationDeg / 90) * 100)}%`,
            }}
            title={`${sample.azimuthDeg}°: ${formatNumber(sample.elevationDeg, 1)}°`}
          />
        ))}
      </div>
      <div className="horizon-labels" aria-hidden="true">
        <span>N</span><span>45°</span><span>L</span><span>135°</span><span>S</span>
        <span>225°</span><span>O</span><span>315°</span><span>N</span>
      </div>
    </figure>
  );
}

function HorizonTable({
  points,
  readOnly,
  onPointChange,
  onRemove,
}: {
  points: HorizonPoint[];
  readOnly: boolean;
  onPointChange: (index: number, field: keyof HorizonPoint, value: number) => void;
  onRemove: (index: number) => void;
}) {
  return (
    <div className="horizon-table-wrap">
      <table className="horizon-table">
        <caption>
          {points.length} ponto(s) do horizonte em azimute de bússola
        </caption>
        <thead>
          <tr>
            <th scope="col">Ponto</th>
            <th scope="col">Azimute (°)</th>
            <th scope="col">Elevação (°)</th>
            {!readOnly && <th scope="col">Ação</th>}
          </tr>
        </thead>
        <tbody>
          {points.map((point, index) => (
            <tr key={`${index}-${points.length}`}>
              <th scope="row">{index + 1}</th>
              <td>
                {readOnly ? (
                  formatNumber(point.azimuthDeg, 2)
                ) : (
                  <DecimalInput
                    compact
                    label={`Azimute do ponto ${index + 1}`}
                    max={359.999}
                    min={0}
                    onValue={(value) =>
                      onPointChange(index, "azimuthDeg", value)
                    }
                    step={1}
                    value={point.azimuthDeg}
                  />
                )}
              </td>
              <td>
                {readOnly ? (
                  formatNumber(point.elevationDeg, 2)
                ) : (
                  <DecimalInput
                    compact
                    label={`Elevação do ponto ${index + 1}`}
                    max={89.999}
                    min={0}
                    onValue={(value) =>
                      onPointChange(index, "elevationDeg", value)
                    }
                    step={0.1}
                    value={point.elevationDeg}
                  />
                )}
              </td>
              {!readOnly && (
                <td>
                  <button
                    aria-label={`Remover ponto ${index + 1}`}
                    className="horizon-remove-button"
                    onClick={() => onRemove(index)}
                    type="button"
                  >
                    Remover
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function LossesStudio({
  project,
  onBack,
  onSave,
}: LossesStudioProps) {
  const latitude = project.location?.latitude ?? -20;
  const [initialConfiguration] = useState(() => {
    const normalized = normalizeSimulationConfiguration(
      project.simulationConfiguration ?? project.simulation?.configuration,
      latitude,
    );
    if (project.simulationConfiguration || project.simulation?.configuration) {
      return normalized;
    }
    const moduleSpec = project.system ? resolveModule(project.system) : null;
    const recommendation = moduleSpec
      ? moduleQualityLossRecommendationPercent(moduleSpec)
      : undefined;
    return recommendation === undefined
      ? normalized
      : { ...normalized, moduleQualityLossPercent: recommendation };
  });
  const [configuration, setConfiguration] = useState(() =>
    cloneConfiguration(initialConfiguration),
  );
  const [horizonMode, setHorizonMode] = useState<HorizonMode>(() =>
    initialConfiguration.horizonProfile.length ? "manual" : "empty",
  );
  const [soilingMode, setSoilingMode] = useState<SoilingMode>(() => {
    const [first, ...rest] = initialConfiguration.soilingMonthlyPercent;
    return rest.every((value) => value === first) ? "uniform" : "monthly";
  });
  const [horizonContents, setHorizonContents] = useState<string | null>(null);
  const [pvsystAzimuth, setPvsystAzimuth] = useState(false);
  const [horizonDetection, setHorizonDetection] =
    useState<HorizonFormatDetection | null>(null);
  const [needsConventionChoice, setNeedsConventionChoice] = useState(false);
  const activeIamModel: IamModel = configuration.iamModel ?? {
    kind: "ashrae",
    b0: configuration.iamB0,
  };
  const iamKind = activeIamModel.kind;
  // Barato o bastante para rodar a cada render: são poucos números, ou no
  // máximo trinta pares da tabela.
  const iamValidations = validateIamModel(activeIamModel);
  const sunChartSite = useMemo(
    () =>
      climateSiteFromCoordinates(
        project.location?.city ?? "",
        project.location?.state ?? "",
        project.location?.latitude,
        project.location?.longitude,
      ),
    [
      project.location?.city,
      project.location?.latitude,
      project.location?.longitude,
      project.location?.state,
    ],
  );
  const [fileState, setFileState] = useState<HorizonFileState>({
    name: null,
    status: "idle",
    errors: [],
    warnings: [],
  });
  const fileReadIdRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const validations = useMemo(
    () => validateSimulationConfiguration(configuration),
    [configuration],
  );
  const selectedModule = project.system
    ? resolveModule(project.system)
    : null;
  const moduleQualityRecommendation = selectedModule
    ? moduleQualityLossRecommendationPercent(selectedModule)
    : undefined;
  const nTypeLidWarning =
    selectedModule &&
    /\bn[\s-]?type\b/i.test(selectedModule.technology) &&
    configuration.lidLossPercent > 0
    ? `O módulo ${selectedModule.model} é N-type; confirme a premissa de LID com o fabricante.`
    : null;
  const modeErrors =
    horizonMode === "csv" && fileState.status !== "valid"
      ? fileState.errors.length
        ? fileState.errors
        : ["Selecione e valide um arquivo de horizonte para continuar."]
      : [];
  const prerequisiteErrors = [
    ...(!project.location || !project.climate
      ? ["Conclua a etapa Local e clima antes de salvar as perdas."]
      : []),
    ...(!project.system
      ? ["Configure e valide o sistema elétrico antes de salvar as perdas."]
      : []),
    ...(!project.plantConfiguration || project.plantNeedsReview
      ? ["Configure e revise os campos FV antes de salvar as perdas."]
      : []),
  ];
  const errors = uniqueMessages([
    ...validations
      .filter((validation) => validation.severity === "error")
      .map((validation) => validation.message),
    ...modeErrors,
    ...prerequisiteErrors,
  ]);
  const warnings = uniqueMessages([
    ...validations
      .filter((validation) => validation.severity === "warning")
      .map((validation) => validation.message),
    ...(horizonMode === "csv" ? fileState.warnings : []),
    ...(nTypeLidWarning ? [nTypeLidWarning] : []),
  ]);
  const hasBlockingErrors = errors.length > 0;
  const initialSignature = JSON.stringify(initialConfiguration);
  const currentSignature = JSON.stringify(configuration);
  const hasUnsavedChanges = initialSignature !== currentSignature;

  const electrical = useMemo(
    () => (project.system ? calculateElectricalDesign(project.system) : null),
    [project.system],
  );
  const inverter = project.system ? resolveInverter(project.system) : null;
  const nominalDcKw = electrical?.dcPowerKw ?? project.capacityKwp;
  const nominalAcKw = electrical?.acPowerKw ?? null;
  const averageSoiling =
    configuration.soilingMonthlyPercent.reduce(
      (sum, value) => sum + (Number.isFinite(value) ? value : 0),
      0,
    ) / 12;
  const minimumSoiling = Math.min(...configuration.soilingMonthlyPercent);
  const maximumSoiling = Math.max(...configuration.soilingMonthlyPercent);
  const percentLosses = [
    averageSoiling,
    configuration.moduleQualityLossPercent,
    configuration.lidLossPercent,
    configuration.letidLossPercent,
    configuration.mismatchPercent,
    configuration.dcWiringLossPercentAtStc,
    configuration.acWiringLossPercentAtNominal,
    configuration.transformerCopperLossPercentAtNominal,
    configuration.auxiliaryProportionalPercent,
    configuration.availabilityLossPercent,
  ];
  const nominalPercentLoss = Number.isFinite(percentLosses.reduce(
    (factor, loss) => factor * (1 - loss / 100),
    1,
  ))
    ? (1 -
        percentLosses.reduce(
          (factor, loss) => factor * (1 - loss / 100),
          1,
        )) *
      100
    : Number.NaN;
  const optionalValues = [
    configuration.iamB0,
    configuration.thermalU1Wm2KPerMs,
    averageSoiling,
    configuration.moduleQualityLossPercent,
    configuration.lidLossPercent,
    configuration.letidLossPercent,
    configuration.mismatchPercent,
    configuration.dcWiringLossPercentAtStc,
    configuration.acWiringLossPercentAtNominal,
    configuration.transformerIronLossKw,
    configuration.transformerCopperLossPercentAtNominal,
    configuration.auxiliaryDayPowerKw,
    configuration.auxiliaryProportionalPercent,
    configuration.auxiliaryNightPowerKw,
    configuration.availabilityLossPercent,
    configuration.gridPowerLimitKw,
  ];
  const activeAssumptions =
    optionalValues.filter((value) => Number.isFinite(value) && value !== 0)
      .length + (configuration.horizonProfile.length ? 1 : 0);

  const updateNumber = (
    field: NumericConfigurationField,
    value: number,
  ) => {
    setConfiguration((current) => ({ ...current, [field]: value }));
  };

  /**
   * O IAM guarda `iamB0` desde as primeiras versões, e projetos salvos ainda
   * trazem só esse campo. Escolher ASHRAE volta a deixar `iamModel` ausente em
   * vez de gravar um objeto equivalente: assim um projeto antigo reaberto e
   * salvo sem mexer no IAM continua idêntico ao que era, e o fingerprint não
   * muda por causa de uma migração cosmética.
   */
  const updateIamKind = (kind: IamModel["kind"]) => {
    setConfiguration((current) => {
      if (kind === "ashrae") {
        const next = { ...current };
        delete next.iamModel;
        return next;
      }
      if (kind === "physical") {
        return { ...current, iamModel: { ...DEFAULT_PHYSICAL_IAM } };
      }
      return {
        ...current,
        iamModel: {
          kind: "user-table",
          points: [
            { angleDeg: 0, value: 1 },
            { angleDeg: 30, value: 0.998 },
            { angleDeg: 50, value: 0.987 },
            { angleDeg: 60, value: 0.962 },
            { angleDeg: 70, value: 0.892 },
            { angleDeg: 80, value: 0.671 },
            { angleDeg: 90, value: 0 },
          ],
        },
      };
    });
  };

  const updatePhysicalIam = (
    field: "refractiveIndex" | "extinctionCoefficientPerM" | "thicknessM",
    value: number,
  ) => {
    setConfiguration((current) => {
      const model = current.iamModel;
      if (model?.kind !== "physical") return current;
      return { ...current, iamModel: { ...model, [field]: value } };
    });
  };

  const updateIamTablePoint = (
    index: number,
    field: "angleDeg" | "value",
    value: number,
  ) => {
    setConfiguration((current) => {
      const model = current.iamModel;
      if (model?.kind !== "user-table") return current;
      return {
        ...current,
        iamModel: {
          ...model,
          points: model.points.map((point, currentIndex) =>
            currentIndex === index ? { ...point, [field]: value } : point,
          ),
        },
      };
    });
  };

  const addIamTablePoint = () => {
    setConfiguration((current) => {
      const model = current.iamModel;
      if (model?.kind !== "user-table") return current;
      const last = model.points[model.points.length - 1];
      return {
        ...current,
        iamModel: {
          ...model,
          points: [
            ...model.points,
            {
              angleDeg: Math.min(90, (last?.angleDeg ?? 0) + 5),
              value: last?.value ?? 1,
            },
          ],
        },
      };
    });
  };

  const removeIamTablePoint = (index: number) => {
    setConfiguration((current) => {
      const model = current.iamModel;
      if (model?.kind !== "user-table") return current;
      return {
        ...current,
        iamModel: {
          ...model,
          points: model.points.filter(
            (_point, currentIndex) => currentIndex !== index,
          ),
        },
      };
    });
  };

  const updateTranspositionModel = (model: TranspositionModel) => {
    setConfiguration((current) => ({
      ...current,
      transposition: {
        ...current.transposition,
        model,
      },
    }));
  };

  const updateSoilingMonth = (index: number, value: number) => {
    setConfiguration((current) => ({
      ...current,
      soilingMonthlyPercent: current.soilingMonthlyPercent.map(
        (currentValue, currentIndex) =>
          currentIndex === index ? value : currentValue,
      ),
    }));
  };

  const useUniformSoiling = () => {
    const uniformValue = Number.isFinite(averageSoiling)
      ? Number(averageSoiling.toFixed(3))
      : 0;
    setSoilingMode("uniform");
    setConfiguration((current) => ({
      ...current,
      soilingMonthlyPercent: Array.from({ length: 12 }, () => uniformValue),
    }));
  };

  const updateUniformSoiling = (value: number) => {
    setConfiguration((current) => ({
      ...current,
      soilingMonthlyPercent: Array.from({ length: 12 }, () => value),
    }));
  };

  const switchHorizonMode = (mode: HorizonMode) => {
    fileReadIdRef.current += 1;
    setHorizonMode(mode);
    setFileState({ name: null, status: "idle", errors: [], warnings: [] });
    setHorizonContents(null);
    if (fileInputRef.current) fileInputRef.current.value = "";

    if (mode === "empty" || mode === "csv") {
      setConfiguration((current) => ({ ...current, horizonProfile: [] }));
    } else if (configuration.horizonProfile.length === 0) {
      setConfiguration((current) => ({
        ...current,
        horizonProfile: [
          { azimuthDeg: 0, elevationDeg: 0 },
          { azimuthDeg: 180, elevationDeg: 0 },
        ],
      }));
    }
  };

  const updateHorizonPoint = (
    index: number,
    field: keyof HorizonPoint,
    value: number,
  ) => {
    setConfiguration((current) => ({
      ...current,
      horizonProfile: current.horizonProfile.map((point, currentIndex) =>
        currentIndex === index ? { ...point, [field]: value } : point,
      ),
    }));
  };

  const addHorizonPoint = () => {
    setConfiguration((current) => {
      const used = new Set(
        current.horizonProfile
          .filter((point) => Number.isFinite(point.azimuthDeg))
          .map((point) => Number(point.azimuthDeg.toFixed(3))),
      );
      let azimuthDeg = 0;
      while (azimuthDeg < 360 && used.has(azimuthDeg)) azimuthDeg += 10;
      if (azimuthDeg >= 360) {
        azimuthDeg = Number(((current.horizonProfile.length * 0.5) % 360).toFixed(3));
      }
      return {
        ...current,
        horizonProfile: [
          ...current.horizonProfile,
          { azimuthDeg, elevationDeg: 0 },
        ],
      };
    });
  };

  const removeHorizonPoint = (index: number) => {
    setConfiguration((current) => ({
      ...current,
      horizonProfile: current.horizonProfile.filter(
        (_, currentIndex) => currentIndex !== index,
      ),
    }));
  };

  /**
   * A convenção de azimute é o risco real desta importação: lida ao contrário,
   * o horizonte espelha de leste para oeste e a simulação erra as manhãs pelas
   * tardes sem acusar nada. Por isso a detecção decide sozinha quando os dados
   * são conclusivos, e EXIGE escolha quando não são — em vez de assumir.
   */
  const applyHorizonContents = (
    contents: string,
    fileName: string,
    conventionOverride?: HorizonAzimuthConvention,
  ) => {
    const { result, errors } = importHorizonProfile(
      contents,
      conventionOverride ? { azimuthConvention: conventionOverride } : {},
    );
    if (!result) {
      setConfiguration((current) => ({ ...current, horizonProfile: [] }));
      setHorizonDetection(null);
      setNeedsConventionChoice(
        errors.some((error) => error.code === "ambiguous-convention"),
      );
      setFileState({
        name: fileName,
        status: "invalid",
        errors: errors.map((error) => error.message),
        warnings: [],
      });
      return;
    }
    setConfiguration((current) => ({
      ...current,
      horizonProfile: result.points,
    }));
    setHorizonDetection(result.detection);
    setNeedsConventionChoice(result.detection.requiresConventionChoice);
    setFileState({
      name: fileName,
      status: "valid",
      errors: [],
      warnings: result.warnings,
    });
  };

  const readHorizonFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setHorizonContents(null);
      setConfiguration((current) => ({ ...current, horizonProfile: [] }));
      setFileState({
        name: file.name,
        status: "invalid",
        errors: ["O arquivo de horizonte ultrapassa o limite de 2 MB."],
        warnings: [],
      });
      return;
    }
    const readId = fileReadIdRef.current + 1;
    fileReadIdRef.current = readId;
    setFileState({
      name: file.name,
      status: "reading",
      errors: [],
      warnings: [],
    });
    try {
      const contents = await file.text();
      if (fileReadIdRef.current !== readId) return;
      setHorizonContents(contents);
      // Sem convenção informada: a detecção decide, ou pede escolha.
      applyHorizonContents(contents, file.name);
    } catch {
      if (fileReadIdRef.current !== readId) return;
      setHorizonContents(null);
      setConfiguration((current) => ({ ...current, horizonProfile: [] }));
      setFileState({
        name: file.name,
        status: "invalid",
        errors: ["Não foi possível ler o arquivo selecionado."],
        warnings: [],
      });
    }
  };

  const changePvsystConvention = (checked: boolean) => {
    setPvsystAzimuth(checked);
    if (horizonContents && fileState.name) {
      applyHorizonContents(
        horizonContents,
        fileState.name,
        checked ? "pvsyst" : "compass",
      );
    }
  };

  const leaveStudio = () => {
    if (
      !hasUnsavedChanges ||
      window.confirm("Descartar as alterações não salvas de perdas e horizonte?")
    ) {
      onBack();
    }
  };

  const saveConfiguration = () => {
    if (hasBlockingErrors) return;
    const normalized = normalizeSimulationConfiguration(configuration, latitude);
    const horizonProfile = normalized.horizonProfile.every(
      (point) => point.elevationDeg <= 0,
    )
      ? []
      : normalized.horizonProfile;
    onSave(
      cloneConfiguration(
        { ...normalized, horizonProfile },
      ),
    );
  };

  return (
    <>
      <header className="topbar losses-topbar">
        <div className="breadcrumb">
          <button type="button" onClick={leaveStudio}>
            {project.name}
          </button>
          <span>/</span>
          <strong>Perdas e horizonte</strong>
        </div>
        <div className="topbar-actions">
          <span
            aria-live="polite"
            className={`design-state ${
              hasBlockingErrors
                ? "design-state-error"
                : warnings.length
                  ? "design-state-warning"
                  : "design-state-ok"
            }`}
          >
            <span aria-hidden="true">●</span>
            {hasBlockingErrors
              ? `${errors.length} erro(s) bloqueante(s)`
              : warnings.length
                ? `${warnings.length} aviso(s) para revisar`
                : hasUnsavedChanges
                  ? "Alterações não salvas"
                  : "Configuração válida"}
          </span>
          <button className="button button-quiet" onClick={leaveStudio} type="button">
            Sair
          </button>
          <button
            className="button button-primary"
            disabled={hasBlockingErrors}
            onClick={saveConfiguration}
            type="button"
          >
            Salvar perdas <span aria-hidden="true">✓</span>
          </button>
        </div>
      </header>

      <div className="climate-studio-content losses-studio-content">
        <section className="simulation-title-row climate-title-row losses-title-row">
          <div>
            <span className="eyebrow">FASE 9 · MODELO DE PERDAS</span>
            <h1>Perdas e horizonte</h1>
            <p>
              Documente as premissas ópticas, térmicas e elétricas de{" "}
              <strong>{project.name}</strong> antes da simulação.
            </p>
          </div>
          <div className="engine-version-card losses-context-card">
            <span>REFERÊNCIA DO ARRANJO</span>
            <strong>{formatNumber(nominalDcKw, 2)} kWp CC</strong>
            <small>
              {nominalAcKw !== null
                ? `${formatNumber(nominalAcKw, 2)} kW CA · ${inverter?.model ?? "inversor"}`
                : "Sistema elétrico ainda não dimensionado"}
            </small>
          </div>
        </section>

        <ol className="simulation-flow climate-flow losses-flow" aria-label="Etapas da configuração de perdas">
          <li className="flow-done"><span>✓</span><small>Local e sistema</small></li>
          <li aria-hidden="true"><i /></li>
          <li className="flow-done"><span>✓</span><small>Campos FV</small></li>
          <li aria-hidden="true"><i /></li>
          <li className="flow-current" aria-current="step"><span>3</span><small>Perdas e horizonte</small></li>
          <li aria-hidden="true"><i /></li>
          <li><span>4</span><small>Simulação</small></li>
        </ol>

        <div className="climate-studio-grid losses-studio-grid">
          <div className="climate-studio-main losses-studio-main">
            <section className="panel climate-work-section losses-work-section">
              <header className="simulation-section-heading">
                <span>01</span>
                <div>
                  <h2>Horizonte distante</h2>
                  <p>Informe obstruções por azimute de bússola. Sombreamento próximo e 3D serão tratados em etapa própria.</p>
                </div>
              </header>

              <div className="losses-choice-grid horizon-mode-cards" role="group" aria-label="Origem do horizonte">
                <button
                  aria-pressed={horizonMode === "empty"}
                  className={`mode-card ${horizonMode === "empty" ? "is-selected" : ""}`}
                  onClick={() => switchHorizonMode("empty")}
                  type="button"
                >
                  <span aria-hidden="true">○</span>
                  <strong>Sem horizonte</strong>
                  <small>Céu livre, sem obstrução distante.</small>
                </button>
                <button
                  aria-pressed={horizonMode === "manual"}
                  className={`mode-card ${horizonMode === "manual" ? "is-selected" : ""}`}
                  onClick={() => switchHorizonMode("manual")}
                  type="button"
                >
                  <span aria-hidden="true">⌁</span>
                  <strong>Edição manual</strong>
                  <small>Cadastre azimute e elevação ponto a ponto.</small>
                </button>
                <button
                  aria-pressed={horizonMode === "csv"}
                  className={`mode-card ${horizonMode === "csv" ? "is-selected" : ""}`}
                  onClick={() => switchHorizonMode("csv")}
                  type="button"
                >
                  <span aria-hidden="true">⇧</span>
                  <strong>Importar CSV</strong>
                  <small>Use duas colunas: azimute e elevação.</small>
                </button>
              </div>

              {horizonMode === "empty" && (
                <div className="losses-empty-state horizon-status">
                  <span aria-hidden="true">○</span>
                  <div>
                    <strong>Horizonte desativado</strong>
                    <p>O motor considerará 0° de elevação em todos os azimutes.</p>
                  </div>
                </div>
              )}

              {horizonMode === "csv" && (
                <div className="horizon-import-box">
                  <div className="horizon-import-controls horizon-import">
                    <label className="button button-secondary horizon-file-button">
                      Selecionar arquivo
                      <input
                        accept=".csv,.txt,text/csv,text/plain"
                        onChange={readHorizonFile}
                        ref={fileInputRef}
                        type="file"
                      />
                    </label>
                    <div>
                      <strong>{fileState.name ?? "Nenhum arquivo selecionado"}</strong>
                      <small>Meteonorm, PVGIS, PVsyst, horiZON, SunEye · duas colunas ou só elevações</small>
                    </div>
                  </div>
                  {horizonDetection ? (
                    <p className="horizon-detection-summary">
                      <strong>Formato reconhecido</strong>{" "}
                      {horizonDetection.layout === "elevation-only"
                        ? `coluna única de elevações, passo ${formatNumber(horizonDetection.stepDeg ?? 0, 2)}°`
                        : "azimute e elevação"}
                      {" · "}
                      {horizonDetection.pointCount} pontos
                      {horizonDetection.detectedTool
                        ? ` · cabeçalho compatível com ${horizonDetection.detectedTool}`
                        : ""}
                    </p>
                  ) : null}
                  {horizonContents ? (
                    <label className="horizon-convention-check">
                      <input
                        aria-label="O arquivo usa a convenção de azimute do PVsyst"
                        checked={pvsystAzimuth}
                        onChange={(event) => changePvsystConvention(event.target.checked)}
                        type="checkbox"
                      />
                      <span>
                        <strong>
                          {needsConventionChoice
                            ? "Escolha obrigatória: o arquivo tem azimutes negativos"
                            : "Arquivo usa convenção de azimute do PVsyst"}
                        </strong>
                        <small>
                          {needsConventionChoice
                            ? "A origem é ambígua. Lida ao contrário, a manhã vira tarde e nada acusa o erro."
                            : "PVsyst mede 0° no sul; o motor usa 0° no norte e 90° no leste."}
                        </small>
                      </span>
                    </label>
                  ) : null}
                  <div
                    aria-live="polite"
                    className={`horizon-status horizon-file-status horizon-status-${
                      fileState.status === "invalid" ? "error" : fileState.status
                    } horizon-file-${fileState.status}`}
                  >
                    <span aria-hidden="true">
                      {fileState.status === "valid"
                        ? "✓"
                        : fileState.status === "invalid"
                          ? "×"
                          : fileState.status === "reading"
                            ? "…"
                            : "i"}
                    </span>
                    <p>
                      <strong>
                        {fileState.status === "valid"
                          ? `${configuration.horizonProfile.length} pontos validados`
                          : fileState.status === "invalid"
                            ? "Arquivo inválido"
                            : fileState.status === "reading"
                              ? "Lendo arquivo…"
                              : "Formato esperado"}
                      </strong>
                      {fileState.status === "idle" && "O formato e a convenção de azimute são reconhecidos automaticamente."}
                      {fileState.errors.map((message) => (
                        <span key={message}>{message}</span>
                      ))}
                    </p>
                  </div>
                </div>
              )}

              {horizonMode === "manual" && (
                <div className="horizon-manual-actions horizon-actions">
                  <p>Os pontos são interpolados de forma circular entre 0° e 360°.</p>
                  <button
                    className="button button-secondary"
                    disabled={configuration.horizonProfile.length >= 720}
                    onClick={addHorizonPoint}
                    type="button"
                  >
                    + Adicionar ponto
                  </button>
                </div>
              )}

              {horizonMode !== "empty" && configuration.horizonProfile.length > 0 && (
                <div className="horizon-data-grid horizon-editor">
                  <HorizonGraph points={configuration.horizonProfile} />
                  <HorizonTable
                    onPointChange={updateHorizonPoint}
                    onRemove={removeHorizonPoint}
                    points={configuration.horizonProfile}
                    readOnly={horizonMode === "csv"}
                  />
                </div>
              )}

              <div className="horizon-sun-chart">
                <header className="results-section-heading">
                  <div>
                    <span className="eyebrow">CARTA SOLAR</span>
                    <h3>Trajetórias, horizonte e teste pontual</h3>
                  </div>
                  <small>O horizonte editado acima aparece desenhado aqui</small>
                </header>
                {/* A cena 3D vive no estúdio próprio; aqui a carta mostra o
                    horizonte distante, que é o que se edita nesta tela. */}
                <SunChartView
                  site={sunChartSite}
                  horizonProfile={configuration.horizonProfile}
                />
              </div>
            </section>

            <section className="panel climate-work-section losses-work-section">
              <header className="simulation-section-heading">
                <span>02</span>
                <div>
                  <h2>Óptica, temperatura e sujidade</h2>
                  <p>Parâmetros horários do plano dos módulos. Nas perdas opcionais, valor 0 desativa o efeito.</p>
                </div>
              </header>

              <fieldset className="transposition-selector">
                <legend>Modelo de transposição da irradiância</legend>
                <div className="transposition-selector-heading">
                  <div>
                    <strong>Do plano horizontal para o plano dos módulos</strong>
                    <p>
                      Escolha como a radiação difusa será distribuída no céu. O
                      cálculo direto e a reflexão do solo permanecem separados.
                    </p>
                  </div>
                  <span title={TRANSPOSITION_MODEL_VERSION}>Modelo auditável · v{TRANSPOSITION_MODEL_NUMBER}</span>
                </div>

                <div className="transposition-choice-grid">
                  {TRANSPOSITION_CHOICES.map((choice) => {
                    const metadata = TRANSPOSITION_MODEL_METADATA[choice.model];
                    const descriptionId = `transposition-${choice.model}-description`;
                    const limitationId = `transposition-${choice.model}-limitation`;

                    return (
                      <label
                        className={`transposition-choice ${
                          configuration.transposition.model === choice.model
                            ? "transposition-choice-active"
                            : ""
                        }`}
                        key={choice.model}
                      >
                        <input
                          aria-describedby={`${descriptionId} ${limitationId}`}
                          checked={configuration.transposition.model === choice.model}
                          name="transposition-model"
                          onChange={() => updateTranspositionModel(choice.model)}
                          type="radio"
                          value={choice.model}
                        />
                        <span className="transposition-radio" aria-hidden="true" />
                        <span className="transposition-choice-copy">
                          <span className="transposition-choice-title">
                            <strong>{metadata.label}</strong>
                            <em>{choice.badge}</em>
                          </span>
                          <small id={descriptionId}>{metadata.description}</small>
                        </span>
                        <span
                          aria-label={`Componentes: ${choice.components.join(", ")}`}
                          className="transposition-components"
                        >
                          {choice.components.map((component) => (
                            <b key={component}>{component}</b>
                          ))}
                        </span>
                        <span className="transposition-limitation" id={limitationId}>
                          <b>Limite</b>
                          {choice.limitation}
                        </span>
                      </label>
                    );
                  })}
                </div>

                <dl className="transposition-component-key">
                  <div>
                    <dt>Céu isotrópico</dt>
                    <dd>parcela uniforme da abóbada celeste</dd>
                  </div>
                  <div>
                    <dt>Circumsolar</dt>
                    <dd>brilho difuso concentrado ao redor do sol</dd>
                  </div>
                  <div>
                    <dt>Horizonte</dt>
                    <dd>brilho ou escurecimento na faixa baixa do céu</dd>
                  </div>
                </dl>
              </fieldset>

              <fieldset className="iam-editor">
                <legend>Reflexão angular (IAM)</legend>
                <div className="losses-segmented-control">
                  {(
                    [
                      ["ashrae", "ASHRAE"],
                      ["physical", "Físico (Fresnel)"],
                      ["user-table", "Tabela medida"],
                    ] as const
                  ).map(([kind, label]) => (
                    <label key={kind}>
                      <input
                        checked={iamKind === kind}
                        name="iam-model"
                        onChange={() => updateIamKind(kind)}
                        type="radio"
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>

                {iamKind === "ashrae" ? (
                  <div className="losses-parameter-grid losses-field-grid">
                    <LossField active={configuration.iamB0 > 0}>
                      <DecimalInput
                        hint="Coeficiente ASHRAE; 0 desativa o IAM."
                        label="IAM b₀"
                        max={1}
                        min={0}
                        onValue={(value) => updateNumber("iamB0", value)}
                        step={0.01}
                        value={configuration.iamB0}
                      />
                    </LossField>
                  </div>
                ) : null}

                {activeIamModel.kind === "physical" ? (
                  <div className="losses-parameter-grid losses-parameter-grid-three losses-field-grid">
                    <LossField active>
                      <DecimalInput
                        hint="Vidro comum: 1,526."
                        label="Índice de refração"
                        max={2.5}
                        min={1}
                        onValue={(value) =>
                          updatePhysicalIam("refractiveIndex", value)
                        }
                        step={0.001}
                        value={activeIamModel.refractiveIndex}
                      />
                    </LossField>
                    <LossField active>
                      <DecimalInput
                        hint="Vidro claro: 4 /m."
                        label="Coeficiente de extinção"
                        max={100}
                        min={0}
                        onValue={(value) =>
                          updatePhysicalIam("extinctionCoefficientPerM", value)
                        }
                        step={0.1}
                        unit="1/m"
                        value={activeIamModel.extinctionCoefficientPerM}
                      />
                    </LossField>
                    <LossField active>
                      <DecimalInput
                        hint="Espessura do vidro frontal."
                        label="Espessura"
                        max={0.02}
                        min={0.0005}
                        onValue={(value) =>
                          updatePhysicalIam("thicknessM", value)
                        }
                        step={0.0005}
                        unit="m"
                        value={activeIamModel.thicknessM}
                      />
                    </LossField>
                  </div>
                ) : null}

                {activeIamModel.kind === "user-table" ? (
                  <div className="iam-table-editor">
                    <table className="monthly-results-table">
                      <thead>
                        <tr>
                          <th>Ângulo de incidência</th>
                          <th>IAM</th>
                          <th>
                            <span className="sr-only">Remover</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {activeIamModel.points.map((point, index) => (
                          <tr key={index}>
                            <td>
                              <input
                                aria-label={`Ângulo do ponto ${index + 1}`}
                                className="year-select"
                                max={90}
                                min={0}
                                onChange={(event) =>
                                  updateIamTablePoint(
                                    index,
                                    "angleDeg",
                                    Number(event.target.value),
                                  )
                                }
                                step={1}
                                type="number"
                                value={point.angleDeg}
                              />
                            </td>
                            <td>
                              <input
                                aria-label={`IAM do ponto ${index + 1}`}
                                className="year-select"
                                max={1.2}
                                min={0}
                                onChange={(event) =>
                                  updateIamTablePoint(
                                    index,
                                    "value",
                                    Number(event.target.value),
                                  )
                                }
                                step={0.001}
                                type="number"
                                value={point.value}
                              />
                            </td>
                            <td>
                              <button
                                className="button button-quiet"
                                disabled={activeIamModel.points.length <= 2}
                                onClick={() => removeIamTablePoint(index)}
                                type="button"
                              >
                                Remover
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <button
                      className="button button-secondary"
                      disabled={activeIamModel.points.length >= 30}
                      onClick={addIamTablePoint}
                      type="button"
                    >
                      Adicionar ponto
                    </button>
                  </div>
                ) : null}

                <p className="iam-model-summary">{iamModelLabel(activeIamModel)}</p>
                {iamValidations.map((validation) => (
                  <p
                    className={`iam-model-validation iam-model-${validation.severity}`}
                    key={validation.id}
                  >
                    {validation.message}
                  </p>
                ))}
              </fieldset>

              <div className="losses-parameter-grid losses-parameter-grid-three losses-field-grid">
                <LossField active>
                  <DecimalInput
                    hint="Termo constante do modelo Faiman."
                    label="Coeficiente térmico U₀"
                    max={100}
                    min={0.01}
                    onValue={(value) => updateNumber("thermalU0Wm2K", value)}
                    step={0.1}
                    unit="W/m²K"
                    value={configuration.thermalU0Wm2K}
                  />
                </LossField>
                <LossField active={configuration.thermalU1Wm2KPerMs > 0}>
                  <DecimalInput
                    hint="Componente de resfriamento pelo vento."
                    label="Coeficiente térmico U₁"
                    max={50}
                    min={0}
                    onValue={(value) => updateNumber("thermalU1Wm2KPerMs", value)}
                    step={0.01}
                    unit="W/m²K/(m/s)"
                    value={configuration.thermalU1Wm2KPerMs}
                  />
                </LossField>
              </div>

              <fieldset className="soiling-editor">
                <legend>Sujidade</legend>
                <div className="losses-segmented-control">
                  <label>
                    <input
                      checked={soilingMode === "uniform"}
                      name="soiling-mode"
                      onChange={useUniformSoiling}
                      type="radio"
                    />
                    <span>Uniforme no ano</span>
                  </label>
                  <label>
                    <input
                      checked={soilingMode === "monthly"}
                      name="soiling-mode"
                      onChange={() => setSoilingMode("monthly")}
                      type="radio"
                    />
                    <span>Perfil mensal</span>
                  </label>
                </div>
                {soilingMode === "uniform" ? (
                  <div className="losses-uniform-field">
                    <LossField active={averageSoiling > 0}>
                      <DecimalInput
                        hint="O mesmo percentual será aplicado aos doze meses."
                        label="Perda uniforme por sujidade"
                        max={99.9}
                        min={0}
                        onValue={updateUniformSoiling}
                        step={0.1}
                        unit="%"
                        value={configuration.soilingMonthlyPercent[0]}
                      />
                    </LossField>
                  </div>
                ) : (
                  <div className="soiling-month-grid monthly-soiling-grid">
                    {MONTHS.map((month, index) => (
                      <label className="soiling-month-field" key={month}>
                        <span>{month}</span>
                        <div>
                          <DecimalInput
                            compact
                            label={`Sujidade em ${month}`}
                            max={99.9}
                            min={0}
                            onValue={(value) => updateSoilingMonth(index, value)}
                            step={0.1}
                            value={configuration.soilingMonthlyPercent[index]}
                          />
                          <b>%</b>
                        </div>
                      </label>
                    ))}
                  </div>
                )}
              </fieldset>
            </section>

            <section className="panel climate-work-section losses-work-section">
              <header className="simulation-section-heading">
                <span>03</span>
                <div>
                  <h2>Qualidade do gerador e caminho CC</h2>
                  <p>Premissas aplicadas à energia contínua antes da conversão do inversor.</p>
                </div>
              </header>
              {selectedModule && moduleQualityRecommendation !== undefined ? (
                <div className="module-quality-recommendation">
                  <div>
                    <strong>
                      Recomendação do PAN: {moduleQualityRecommendation < 0 ? "ganho" : "perda"} de {formatNumber(Math.abs(moduleQualityRecommendation), 2)}%
                    </strong>
                    <p>
                      Tolerância de potência {(selectedModule.nominalPowerToleranceLowPercent ?? 0) >= 0 ? "+" : ""}
                      {formatNumber(selectedModule.nominalPowerToleranceLowPercent ?? 0, 2)}% … {(selectedModule.nominalPowerToleranceHighPercent ?? 0) >= 0 ? "+" : ""}
                      {formatNumber(selectedModule.nominalPowerToleranceHighPercent ?? 0, 2)}%. A premissa continua editável e separada de LID e mismatch.
                    </p>
                  </div>
                  <button
                    className="button button-secondary"
                    disabled={
                      Math.abs(
                        configuration.moduleQualityLossPercent -
                          moduleQualityRecommendation,
                      ) < 1e-9
                    }
                    onClick={() =>
                      updateNumber(
                        "moduleQualityLossPercent",
                        moduleQualityRecommendation,
                      )
                    }
                    type="button"
                  >
                    Aplicar recomendação PAN
                  </button>
                </div>
              ) : null}
              <div className="losses-parameter-grid losses-field-grid">
                <LossField active={configuration.moduleQualityLossPercent !== 0}>
                  <DecimalInput hint="Valores negativos representam ganho." label="Qualidade dos módulos" max={10} min={-5} onValue={(value) => updateNumber("moduleQualityLossPercent", value)} step={0.1} unit="%" value={configuration.moduleQualityLossPercent} />
                </LossField>
                <LossField active={configuration.lidLossPercent > 0}>
                  <DecimalInput hint="Degradação induzida pela luz." label="LID" max={99.9} min={0} onValue={(value) => updateNumber("lidLossPercent", value)} step={0.1} unit="%" value={configuration.lidLossPercent} />
                </LossField>
                <LossField active={configuration.letidLossPercent > 0}>
                  <DecimalInput hint="Degradação por luz e temperatura." label="LeTID" max={99.9} min={0} onValue={(value) => updateNumber("letidLossPercent", value)} step={0.1} unit="%" value={configuration.letidLossPercent} />
                </LossField>
                <LossField active={configuration.mismatchPercent > 0}>
                  <DecimalInput hint="Dispersão elétrica entre módulos e strings." label="Mismatch" max={99.9} min={0} onValue={(value) => updateNumber("mismatchPercent", value)} step={0.1} unit="%" value={configuration.mismatchPercent} />
                </LossField>
                <LossField active={configuration.dcWiringLossPercentAtStc > 0}>
                  <DecimalInput hint="Perda resistiva na potência STC; varia com I²." label="Cabeamento CC em STC" max={99.9} min={0} onValue={(value) => updateNumber("dcWiringLossPercentAtStc", value)} step={0.1} unit="%" value={configuration.dcWiringLossPercentAtStc} />
                </LossField>
                <div className="climate-field">
                  <span>Seção do Cabo CC (3D)</span>
                  <div className="scene-input-unit">
                    <select
                      value={configuration.dcCableCrossSectionSqMm ?? ""}
                      onChange={(e) => {
                        const val = e.target.value ? Number(e.target.value) : undefined;
                        setConfiguration((curr) => ({ ...curr, dcCableCrossSectionSqMm: val }));
                      }}
                      style={{ padding: '8px', borderRadius: '4px', border: '1px solid #d8e0dc' }}
                    >
                      <option value="">Desativado (usar % STC padrão)</option>
                      <option value="4">4 mm²</option>
                      <option value="6">6 mm²</option>
                      <option value="10">10 mm²</option>
                      <option value="16">16 mm²</option>
                      <option value="25">25 mm²</option>
                      <option value="35">35 mm²</option>
                      <option value="50">50 mm²</option>
                      <option value="70">70 mm²</option>
                      <option value="95">95 mm²</option>
                      <option value="120">120 mm²</option>
                    </select>
                  </div>
                </div>
              </div>
            </section>

            <section className="panel climate-work-section losses-work-section">
              <header className="simulation-section-heading">
                <span>04</span>
                <div>
                  <h2>Caminho CA e ponto de conexão</h2>
                  <p>Perdas após a conversão, consumos auxiliares, indisponibilidade e restrição da rede.</p>
                </div>
              </header>
              <div className="losses-parameter-grid losses-field-grid">
                {electrical?.acWiringLossPercentAtNominal !== undefined ? (
                  <LossField active={true}>
                    <span className="losses-input-label">Cabeamento CA</span>
                    <div className="system-input-unit">
                      <input type="number" disabled value={formatNumber(electrical.acWiringLossPercentAtNominal, 1)} />
                      <b>%</b>
                    </div>
                    <small className="losses-input-hint">Calculado pela física do condutor no Arranjo FV.</small>
                  </LossField>
                ) : (
                  <LossField active={configuration.acWiringLossPercentAtNominal > 0}>
                    <DecimalInput hint="Perda resistiva na potência nominal; varia com I²." label="Cabeamento CA" max={99.9} min={0} onValue={(value) => updateNumber("acWiringLossPercentAtNominal", value)} step={0.1} unit="%" value={configuration.acWiringLossPercentAtNominal} />
                  </LossField>
                )}
                <LossField active={configuration.transformerIronLossKw > 0}>
                  <DecimalInput hint="Perda fixa enquanto o transformador está conectado." label="Transformador · ferro" min={0} onValue={(value) => updateNumber("transformerIronLossKw", value)} step={0.01} unit="kW" value={configuration.transformerIronLossKw} />
                </LossField>
                <LossField active={configuration.transformerCopperLossPercentAtNominal > 0}>
                  <DecimalInput hint="Perda resistiva do transformador na carga nominal." label="Transformador · cobre" max={99.9} min={0} onValue={(value) => updateNumber("transformerCopperLossPercentAtNominal", value)} step={0.1} unit="%" value={configuration.transformerCopperLossPercentAtNominal} />
                </LossField>
                <LossField active={configuration.auxiliaryDayPowerKw > 0}>
                  <DecimalInput hint="Carga auxiliar fixa durante a operação diurna." label="Auxiliares diurnos" min={0} onValue={(value) => updateNumber("auxiliaryDayPowerKw", value)} step={0.01} unit="kW" value={configuration.auxiliaryDayPowerKw} />
                </LossField>
                <LossField active={configuration.auxiliaryProportionalPercent > 0}>
                  <DecimalInput hint="Parcela proporcional à potência CA produzida." label="Auxiliares proporcionais" max={99.9} min={0} onValue={(value) => updateNumber("auxiliaryProportionalPercent", value)} step={0.1} unit="%" value={configuration.auxiliaryProportionalPercent} />
                </LossField>
                <LossField active={configuration.auxiliaryNightPowerKw > 0}>
                  <DecimalInput hint="Consumo fixo nas horas sem geração." label="Auxiliares noturnos" min={0} onValue={(value) => updateNumber("auxiliaryNightPowerKw", value)} step={0.01} unit="kW" value={configuration.auxiliaryNightPowerKw} />
                </LossField>
                <LossField active={configuration.availabilityLossPercent > 0}>
                  <DecimalInput hint="Percentual anual de indisponibilidade equivalente." label="Indisponibilidade" max={99.9} min={0} onValue={(value) => updateNumber("availabilityLossPercent", value)} step={0.1} unit="%" value={configuration.availabilityLossPercent} />
                </LossField>
                <LossField active={configuration.gridPowerLimitKw > 0}>
                  <DecimalInput hint="0 deixa a exportação sem limite de potência." label="Limite da rede" min={0} onValue={(value) => updateNumber("gridPowerLimitKw", value)} step={0.1} unit="kW" value={configuration.gridPowerLimitKw} />
                </LossField>
                {/* Governa a estratégia `peak-shaving` do despacho da bateria.
                    O motor já lia este valor; não havia onde digitá-lo, então
                    ficava sempre em zero e a estratégia nunca recortava ponta. */}
                <LossField active={(configuration.peakShavingThresholdKw ?? 0) > 0}>
                  <DecimalInput hint="Acima deste consumo a bateria descarrega para recortar a ponta. Só age com o despacho em peak shaving." label="Limiar de peak shaving" min={0} onValue={(value) => updateNumber("peakShavingThresholdKw", value)} step={0.1} unit="kW" value={configuration.peakShavingThresholdKw ?? 0} />
                </LossField>
              </div>
              <label className="transformer-night-check">
                <input
                  aria-label="Desconectar transformador à noite"
                  checked={configuration.transformerDisconnectAtNight}
                  onChange={(event) =>
                    setConfiguration((current) => ({
                      ...current,
                      transformerDisconnectAtNight: event.target.checked,
                    }))
                  }
                  type="checkbox"
                />
                <span>
                  <strong>Desconectar transformador à noite</strong>
                  <small>Evita perda no ferro nas horas sem geração.</small>
                </span>
              </label>
            </section>
          </div>

          <aside className="climate-studio-side losses-studio-side">
            <section className="panel climate-approval-panel losses-review-panel losses-approval">
              <span className="eyebrow">REVISÃO DA VARIANTE</span>
              <h2>Premissas prontas para simular</h2>
              <div className="losses-review-kpis">
                <article>
                  <span>Premissas ativas</span>
                  <strong>{activeAssumptions}</strong>
                  <small>valor diferente de zero</small>
                </article>
                <article>
                  <span>Perdas percentuais</span>
                  <strong>{formatNumber(nominalPercentLoss, 2)}%</strong>
                  <small>nominal, sem clima e clipping</small>
                </article>
              </div>
              <div className="run-checklist losses-checklist">
                <div className={hasBlockingErrors ? "run-check run-check-error" : "run-check run-check-ok"}>
                  <span>{hasBlockingErrors ? "×" : "✓"}</span>
                  <div>
                    <strong>Validação</strong>
                    <small>{hasBlockingErrors ? `${errors.length} correção(ões) necessária(s)` : "Sem erros bloqueantes"}</small>
                  </div>
                </div>
                <div className="run-check run-check-ok">
                  <span>✓</span>
                  <div>
                    <strong>Horizonte</strong>
                    <small>{configuration.horizonProfile.length ? `${configuration.horizonProfile.length} pontos ativos` : "Céu livre · desativado"}</small>
                  </div>
                </div>
                <div className="run-check run-check-ok">
                  <span>✓</span>
                  <div>
                    <strong>Sujidade</strong>
                    <small>{soilingMode === "uniform" ? `${formatNumber(averageSoiling, 2)}% uniforme` : `${formatNumber(minimumSoiling, 1)}% a ${formatNumber(maximumSoiling, 1)}% no ano`}</small>
                  </div>
                </div>
                <div className="run-check run-check-ok">
                  <span>✓</span>
                  <div>
                    <strong>Restrição da rede</strong>
                    <small>{configuration.gridPowerLimitKw > 0 ? `${formatNumber(configuration.gridPowerLimitKw, 1)} kW` : "Sem limitação"}</small>
                  </div>
                </div>
              </div>

              {(errors.length > 0 || warnings.length > 0) && (
                <div className="losses-validation-list" id="losses-validation-summary" aria-live="polite">
                  {errors.map((message) => (
                    <div className="losses-validation-error" key={`error-${message}`}>
                      <span aria-hidden="true">×</span><p>{message}</p>
                    </div>
                  ))}
                  {warnings.map((message) => (
                    <div className="losses-validation-warning" key={`warning-${message}`}>
                      <span aria-hidden="true">!</span><p>{message}</p>
                    </div>
                  ))}
                </div>
              )}

              <button
                className="button button-primary run-button"
                disabled={hasBlockingErrors}
                onClick={saveConfiguration}
                type="button"
              >
                Salvar e continuar
              </button>
              <small className="run-disclaimer">Se as premissas mudarem, o resultado anterior da variante será invalidado e a próxima simulação recalculará as 8.760 horas.</small>
            </section>

            <section className="panel methodology-card losses-methodology-card losses-summary">
              <span className="eyebrow">CONTEXTO ELÉTRICO</span>
              <h2>{electrical ? "Arranjo dimensionado" : "Referência preliminar"}</h2>
              <dl className="losses-context-list">
                <div><dt>Potência CC</dt><dd>{formatNumber(nominalDcKw, 2)} kWp</dd></div>
                <div><dt>Potência CA</dt><dd>{nominalAcKw === null ? "—" : `${formatNumber(nominalAcKw, 2)} kW`}</dd></div>
                <div><dt>Inclinação preservada</dt><dd>{formatNumber(configuration.tiltDeg, 1)}°</dd></div>
                <div><dt>Azimute preservado</dt><dd>{formatNumber(configuration.azimuthDeg, 1)}°</dd></div>
              </dl>
              <p>As perdas fixas em kW dependem da potência e do regime horário; por isso não entram no percentual nominal acima.</p>
            </section>
          </aside>
        </div>
      </div>
    </>
  );
}
