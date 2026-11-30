"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ClimateSourceKind,
  ProjectClimate,
  ProjectLocation,
} from "./climate-types";
import {
  OPERATING_POINT_MODEL_VERSION,
  moduleUsesOneDiode,
  resolveModule,
  validateElectricalDesign,
  type ElectricalConfiguration,
} from "./electrical";
import {
  normalizeNearShadingScene,
  normalizeNearShadingSceneForPlant,
  nearShadingSceneForSubarray,
  nearShadingSceneFingerprint,
  validateNearShadingScene,
  type NearShadingSceneConfiguration,
} from "./shading";
import {
  climateSiteFromCoordinates,
  defaultSimulationConfiguration,
  generateDemonstrationClimate,
  isResolvedClimateSite,
  normalizeSimulationConfiguration,
  parseNasaPowerClimate,
  parseWeatherCsv,
  runHourlySimulation,
  SIMULATION_MODEL_VERSION,
  simulationInputFingerprint,
  validateSimulationConfiguration,
  withoutHourlyTrace,
  type ClimateDataset,
  type NasaPowerPayload,
  type SimulationConfiguration,
  type SimulationResult,
} from "./simulation";

import {
  compareStoredHourlyTraces,
  deleteHourlyTrace,
  HOURLY_TRACE_LIMITATIONS,
  HOURLY_TRACE_RETENTION_PER_PROJECT,
  listStoredHourlyTraces,
  saveHourlyTrace,
  type HourlyTraceComparison,
  type StoredTraceIdentity,
} from "./simulation-trace-store";
import type {
  SimulationWorkerRequest,
  SimulationWorkerResponse,
} from "./simulation-worker";
import SimulationWorker from "./simulation-worker?worker";
import { buildChart, listCharts } from "./chart-library";
import OrientationOptimizerPanel from "./orientation-optimizer-panel";
import SystemOptimizerPanel from "./system-optimizer-panel";
import DcGridPanel from "./dc-grid-panel";
import { ChartView } from "./chart-view";
import {
  HOURLY_EXPORT_COLUMNS,
  buildHourlyExport,
} from "./hourly-export";
import {
  normalizePlantConfiguration,
  plantConfigurationFingerprint,
  plantSupportsCurrentNearShadingScene,
  validatePlantConfiguration,
  type PlantConfiguration,
} from "./plant";
import {
  TRANSPOSITION_MODEL_METADATA,
  TRANSPOSITION_MODEL_VERSION,
} from "./transposition";
import { parseInmetCsv } from "./inmet";
import { parsePvgisClimate, type PvgisPayload } from "./pvgis";
import { buildTmyFromNasaPowerPayload } from "./tmy";
import { loadCloudClimateDataset } from "./climate-cloud";
import type { EngineeringStudy } from "./engineering-lab";
import type { ModuleLayoutConfiguration } from "./module-layout";
import type { EconomicConfiguration } from "./economic";

export type SimulationStudioProject = {
  id: string;
  name: string;
  city: string;
  state: string;
  capacityKwp: number;
  variant: string;
  type: string;
  location?: ProjectLocation;
  climate?: ProjectClimate;
  system?: ElectricalConfiguration;
  plantConfiguration?: PlantConfiguration;
  plantNeedsReview?: boolean;
  simulationConfiguration?: SimulationConfiguration;
  lossesNeedsReview?: boolean;
  sceneConfiguration?: NearShadingSceneConfiguration;
  sceneNeedsReview?: boolean;
  moduleLayouts?: Record<string, ModuleLayoutConfiguration>;
  simulation?: SimulationResult;
  engineeringStudy?: EngineeringStudy;
  economic?: EconomicConfiguration;
};

type SimulationStudioProps = {
  project: SimulationStudioProject;
  onBack: () => void;
  onReviewLosses: () => void;
  onReviewFields: () => void;
  onReviewScene: () => void;
  onReviewBattery: () => void;
  onReviewEconomics: () => void;
  onComplete: (result: SimulationResult) => void;
  onOpenReport: () => void;
};

const MONTH_NAMES = [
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

async function readMeteorologicalText(file: File) {
  const bytes = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

function formatNumber(value: number, digits = 1) {
  return value.toLocaleString("pt-BR", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function formatEnergy(energyKwh: number) {
  const magnitude = Math.abs(energyKwh);
  if (magnitude >= 1_000_000) {
    return `${formatNumber(energyKwh / 1_000_000, 2)} GWh`;
  }
  if (magnitude >= 1000) {
    return `${formatNumber(energyKwh / 1000, 2)} MWh`;
  }
  return `${formatNumber(energyKwh, 1)} kWh`;
}

function distanceKm(
  latitudeA: number,
  longitudeA: number,
  latitudeB: number,
  longitudeB: number,
) {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const latitudeDelta = radians(latitudeB - latitudeA);
  const longitudeDelta = radians(longitudeB - longitudeA);
  const a =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(radians(latitudeA)) *
      Math.cos(radians(latitudeB)) *
      Math.sin(longitudeDelta / 2) ** 2;
  const clamped = Math.min(1, Math.max(0, a));
  return 6371 * 2 * Math.atan2(Math.sqrt(clamped), Math.sqrt(1 - clamped));
}

export default function SimulationStudio({
  project,
  onBack,
  onReviewLosses,
  onReviewFields,
  onReviewScene,
  onReviewBattery,
  onReviewEconomics,
  onComplete,
  onOpenReport,
}: SimulationStudioProps) {
  const site = useMemo(
    () =>
      climateSiteFromCoordinates(
        project.city,
        project.state,
        project.location?.latitude,
        project.location?.longitude,
      ),
    [
      project.city,
      project.location?.latitude,
      project.location?.longitude,
      project.state,
    ],
  );
  const demonstrationDataset = useMemo(
    () => generateDemonstrationClimate(site),
    [site],
  );
  const [dataset, setDataset] = useState<ClimateDataset>(demonstrationDataset);
  const [sourceMode, setSourceMode] = useState<ClimateSourceKind>(
    () => project.climate?.source ?? "demo",
  );
  const [configuration] = useState<SimulationConfiguration>(
    () =>
      normalizeSimulationConfiguration(
        project.simulationConfiguration ??
          project.simulation?.configuration ??
          defaultSimulationConfiguration(site.latitude),
        site.latitude,
      ),
  );
  const [result, setResult] = useState<SimulationResult | null>(
    project.simulation ?? null,
  );
  const [activeTab, setActiveTab] = useState<"setup" | "results">(
    project.simulation?.modelVersion === SIMULATION_MODEL_VERSION
      ? "results"
      : "setup",
  );
  const [fileState, setFileState] = useState<{
    name: string | null;
    status: "idle" | "reading" | "valid" | "invalid";
    errors: string[];
    warnings: string[];
  }>({ name: null, status: "idle", errors: [], warnings: [] });
  const [nasaYear, setNasaYear] = useState(project.climate?.year ?? 2023);
  const [nasaState, setNasaState] = useState<{
    status: "idle" | "loading" | "valid" | "invalid";
    error: string | null;
  }>({ status: "idle", error: null });
  const [pvgisState, setPvgisState] = useState<{
    status: "idle" | "loading" | "valid" | "invalid";
    error: string | null;
  }>({ status: "idle", error: null });
  const [cloudClimateState, setCloudClimateState] = useState<{
    status: "idle" | "loading" | "valid" | "invalid";
    error: string | null;
  }>({ status: "idle", error: null });
  const lastCompleteYear = new Date().getUTCFullYear() - 1;
  const [tmyRange, setTmyRange] = useState(() => ({
    startYear: Math.max(2001, lastCompleteYear - 9),
    endYear: lastCompleteYear,
  }));
  const [tmyState, setTmyState] = useState<{
    status: "idle" | "loading" | "valid" | "invalid";
    error: string | null;
  }>({ status: "idle", error: null });
  const tmyRequestIdRef = useRef(0);
  const [runState, setRunState] = useState<"idle" | "running" | "failed">(
    "idle",
  );
  const [runError, setRunError] = useState<string | null>(null);
  const [storedTraces, setStoredTraces] = useState<StoredTraceIdentity[]>([]);
  const [traceStorageError, setTraceStorageError] = useState<string | null>(null);
  const [traceLeftKey, setTraceLeftKey] = useState<string>("");
  const [traceRightKey, setTraceRightKey] = useState<string>("");
  const [traceComparison, setTraceComparison] = useState<HourlyTraceComparison | null>(null);
  const [traceComparisonErrors, setTraceComparisonErrors] = useState<string[]>([]);
  const [chartId, setChartId] = useState("monthly-energy");
  const [exportSeparator, setExportSeparator] = useState<"," | ";">(";");
  const [exportDecimal, setExportDecimal] = useState<"." | ",">(",");
  const [exportFlags, setExportFlags] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const resultsHeadingRef = useRef<HTMLHeadingElement>(null);
  const nasaRequestIdRef = useRef(0);
  const pvgisRequestIdRef = useRef(0);
  const simulationWorkerRef = useRef<Worker | null>(null);
  const simulationWatchdogRef = useRef<number | null>(null);
  const simulationRequestIdRef = useRef(0);

  useEffect(() => {
    const climate = project.climate;
    if (
      !climate?.cloudDatasetStored ||
      !climate.checksum ||
      sourceMode !== climate.source
    ) {
      return;
    }
    let cancelled = false;
    loadCloudClimateDataset(project.id, climate.checksum)
      .then((storedDataset) => {
        if (cancelled) return;
        if (!storedDataset || storedDataset.source !== climate.source) {
          throw new Error(
            "A série aprovada não está disponível nesta sessão. Abra Clima e salve-a novamente.",
          );
        }
        setDataset(storedDataset);
        setCloudClimateState({ status: "valid", error: null });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setCloudClimateState({
          status: "invalid",
          error:
            error instanceof Error
              ? error.message
              : "Não foi possível recuperar a série climática da nuvem.",
        });
      });
    return () => {
      cancelled = true;
    };
  }, [project.climate, project.id, sourceMode]);

  useEffect(
    () => () => {
      simulationWorkerRef.current?.terminate();
      if (simulationWatchdogRef.current !== null) {
        window.clearTimeout(simulationWatchdogRef.current);
      }
    },
    [],
  );

  const electricalValidations = project.system
    ? validateElectricalDesign(project.system)
    : [];
  // A corrente de operacao acima do limite do MPPT so impede simular quando o
  // modulo resolve pelo modelo linear: ali nao ha curva I-V, o recorte nao pode
  // ser quantificado e o resultado sairia otimista sem dizer. Com um diodo, o
  // motor calcula o recorte hora a hora na janela de operacao, e o aviso passa
  // a ser informativo em vez de bloqueante.
  const unsupportedCurrentModel =
    electricalValidations.some(
      (validation) => validation.id === "mppt-operating-current",
    ) && !(project.system && moduleUsesOneDiode(resolveModule(project.system)));
  const electricalValid = Boolean(
    project.system &&
      !electricalValidations.some(
        (validation) => validation.severity === "error",
      ) &&
      !unsupportedCurrentModel,
  );
  const configurationValidations = validateSimulationConfiguration(configuration);
  const configurationErrors = configurationValidations.filter(
    (validation) => validation.severity === "error",
  );
  const locationResolved = isResolvedClimateSite(site);
  const datasetIntervalMinutes = dataset.intervalMinutes ?? 60;
  const datasetDurationReady =
    Math.abs(
      dataset.records.length * (datasetIntervalMinutes / 60) - 8760,
    ) < 1e-9;
  const cloudDatasetReady = Boolean(
    project.climate?.cloudDatasetStored &&
      cloudClimateState.status === "valid" &&
      sourceMode === project.climate.source &&
      dataset.source === sourceMode &&
      dataset.checksum === project.climate.checksum &&
      datasetDurationReady,
  );
  const sourceDatasetReady =
    cloudDatasetReady ||
    (sourceMode === "demo" && dataset.source === "demo") ||
    (sourceMode === "csv" &&
      fileState.status === "valid" &&
      dataset.source === "csv") ||
    (sourceMode === "inmet" &&
      fileState.status === "valid" &&
      dataset.source === "inmet") ||
    (sourceMode === "sonda" &&
      fileState.status === "valid" &&
      dataset.source === "sonda") ||
    (sourceMode === "nasa-power" &&
      nasaState.status === "valid" &&
      dataset.source === "nasa-power" &&
      dataset.year === nasaYear) ||
    (sourceMode === "pvgis" &&
      pvgisState.status === "valid" &&
      dataset.source === "pvgis") ||
    (sourceMode === "tmy" &&
      tmyState.status === "valid" &&
      dataset.source === "tmy");
  const climateReady = sourceDatasetReady && locationResolved;
  const lossesReady = Boolean(
    project.simulationConfiguration && !project.lossesNeedsReview,
  );
  const plantConfiguration = project.system
    ? normalizePlantConfiguration(
        project.plantConfiguration ?? project.simulation?.plantConfiguration,
        project.system,
        configuration.tiltDeg,
        configuration.azimuthDeg,
        configuration.albedo,
      )
    : null;
  const plantValidations =
    project.system && plantConfiguration
      ? validatePlantConfiguration(plantConfiguration, project.system)
      : [];
  const fieldsReady = Boolean(
    plantConfiguration &&
      !project.plantNeedsReview &&
      !plantValidations.some((validation) => validation.severity === "error"),
  );
  const sceneApplicable = Boolean(
    plantConfiguration &&
      plantSupportsCurrentNearShadingScene(plantConfiguration),
  );
  const sceneConfiguration = project.system
    ? plantConfiguration
      ? normalizeNearShadingSceneForPlant(
          project.sceneConfiguration,
          plantConfiguration,
          project.system,
          configuration.tiltDeg,
          configuration.azimuthDeg,
        )
      : normalizeNearShadingScene(
          project.sceneConfiguration,
          project.system,
          configuration.tiltDeg,
          configuration.azimuthDeg,
        )
    : null;
  const sceneValidations =
    sceneApplicable && plantConfiguration && sceneConfiguration
      ? plantConfiguration.subarrays.flatMap((subarray) => {
          const fieldScene = nearShadingSceneForSubarray(
            sceneConfiguration,
            subarray.id,
          );
          return fieldScene
            ? validateNearShadingScene(fieldScene, subarray.electrical)
            : [
                {
                  id: `scene-field-${subarray.id}`,
                  severity: "error" as const,
                  message: `${subarray.label}: campo sem vínculo na cena.`,
                },
              ];
        })
      : [];
  const sceneOrientationMatches = true;
  const sceneReady = Boolean(
    fieldsReady &&
      (!sceneApplicable ||
        (sceneConfiguration &&
          !project.sceneNeedsReview &&
          sceneOrientationMatches &&
          !sceneValidations.some((validation) => validation.severity === "error"))),
  );
  const currentFingerprint = project.system && climateReady && plantConfiguration
    ? simulationInputFingerprint(
        dataset,
        project.system,
        configuration,
        sceneConfiguration ?? undefined,
        plantConfiguration,
        project.moduleLayouts ?? project.engineeringStudy?.moduleLayouts,
      )
    : "";
  const persistedResultCurrent = Boolean(
    result &&
      result.modelVersion === SIMULATION_MODEL_VERSION &&
      !sourceDatasetReady &&
      sourceMode === result.climateSource &&
      project.climate?.source === result.climateSource &&
      project.climate.checksum === result.climateChecksum &&
      (result.climateSource !== "nasa-power" ||
        result.climateYear === nasaYear) &&
      JSON.stringify(result.configuration) === JSON.stringify(configuration) &&
      plantConfiguration &&
      result.plantConfiguration &&
      plantConfigurationFingerprint(result.plantConfiguration) ===
        plantConfigurationFingerprint(plantConfiguration) &&
      sceneConfiguration &&
      result.nearShadingSceneFingerprint ===
        nearShadingSceneFingerprint(sceneConfiguration),
  );
  const resultIsCurrent = Boolean(
    result &&
      result.modelVersion === SIMULATION_MODEL_VERSION &&
      (result.inputFingerprint === currentFingerprint ||
        persistedResultCurrent),
  );
  const canRun =
    electricalValid &&
    climateReady &&
    fieldsReady &&
    lossesReady &&
    sceneReady &&
    datasetDurationReady &&
    configurationErrors.length === 0 &&
    runState !== "running";
  const optimizationReady =
    electricalValid &&
    climateReady &&
    fieldsReady &&
    lossesReady &&
    sceneReady &&
    datasetDurationReady &&
    configurationErrors.length === 0;
  const datasetWarnings = sourceDatasetReady ? dataset.warnings : [];
  const locationErrors = locationResolved
    ? []
    : [
        `A localização ${project.city}, ${project.state} ainda não possui coordenadas válidas. Revise a etapa Local e clima.`,
      ];
  const localSourceErrors =
    sourceMode === "csv" || sourceMode === "inmet" || sourceMode === "sonda"
      ? fileState.errors
      : sourceMode === "nasa-power" && nasaState.error
        ? [nasaState.error]
        : sourceMode === "pvgis" && pvgisState.error
          ? [pvgisState.error]
        : sourceMode === "tmy" && tmyState.error
          ? [tmyState.error]
          : [];
  const sourceErrors = [
    ...localSourceErrors,
    ...(project.climate?.cloudDatasetStored &&
    sourceMode === project.climate.source &&
    !sourceDatasetReady &&
    cloudClimateState.error
      ? [cloudClimateState.error]
      : []),
  ];
  const sourceWarnings =
    sourceMode === "csv" || sourceMode === "inmet" || sourceMode === "sonda"
      ? fileState.warnings
      : [];

  const selectDemonstration = () => {
    nasaRequestIdRef.current += 1;
    pvgisRequestIdRef.current += 1;
    tmyRequestIdRef.current += 1;
    setSourceMode("demo");
    setDataset(demonstrationDataset);
    setFileState({ name: null, status: "idle", errors: [], warnings: [] });
  };

  const selectCsv = () => {
    nasaRequestIdRef.current += 1;
    pvgisRequestIdRef.current += 1;
    tmyRequestIdRef.current += 1;
    setSourceMode("csv");
    setFileState({ name: null, status: "idle", errors: [], warnings: [] });
  };

  const selectInmet = () => {
    nasaRequestIdRef.current += 1;
    pvgisRequestIdRef.current += 1;
    tmyRequestIdRef.current += 1;
    setSourceMode("inmet");
    setFileState({ name: null, status: "idle", errors: [], warnings: [] });
  };

  const selectSonda = () => {
    nasaRequestIdRef.current += 1;
    pvgisRequestIdRef.current += 1;
    tmyRequestIdRef.current += 1;
    setSourceMode("sonda");
    setFileState({ name: null, status: "idle", errors: [], warnings: [] });
  };

  const selectPvgis = () => {
    nasaRequestIdRef.current += 1;
    tmyRequestIdRef.current += 1;
    setSourceMode("pvgis");
    setPvgisState((current) => ({ ...current, error: null }));
  };

  const selectNasaPower = () => {
    pvgisRequestIdRef.current += 1;
    tmyRequestIdRef.current += 1;
    setSourceMode("nasa-power");
    setNasaState((current) => ({ ...current, error: null }));
  };

  const loadNasaPower = async () => {
    if (!locationResolved) return;
    const requestId = nasaRequestIdRef.current + 1;
    nasaRequestIdRef.current = requestId;
    const requestedYear = nasaYear;
    setNasaState({ status: "loading", error: null });
    try {
      const response = await fetch(
        `/api/climate/nasa-power?lat=${site.latitude}&lon=${site.longitude}&year=${requestedYear}`,
      );
      const payload = (await response.json()) as NasaPowerPayload & {
        error?: string;
      };
      if (!response.ok) {
        throw new Error(payload.error || "Série NASA POWER indisponível.");
      }
      if (nasaRequestIdRef.current !== requestId) return;
      const parsed = parseNasaPowerClimate(payload, {
        city: project.city,
        state: project.state,
        latitude: site.latitude,
        longitude: site.longitude,
        year: requestedYear,
        retrievedAt: new Date().toISOString(),
      });
      if (!parsed.dataset) {
        throw new Error(
          parsed.errors[0] || "A série NASA POWER não passou na validação.",
        );
      }
      if (nasaRequestIdRef.current !== requestId) return;
      setDataset(parsed.dataset);
      setNasaState({ status: "valid", error: null });
    } catch (error) {
      if (nasaRequestIdRef.current !== requestId) return;
      setNasaState({
        status: "invalid",
        error:
          error instanceof Error
            ? error.message
            : "Não foi possível obter a série NASA POWER.",
      });
    }
  };

  const loadPvgis = async () => {
    if (!locationResolved) return;
    const requestId = pvgisRequestIdRef.current + 1;
    pvgisRequestIdRef.current = requestId;
    setPvgisState({ status: "loading", error: null });
    try {
      const response = await fetch(
        `/api/climate/pvgis?lat=${site.latitude}&lon=${site.longitude}&mode=tmy`,
      );
      const payload = (await response.json()) as PvgisPayload & {
        error?: string;
      };
      if (!response.ok) {
        throw new Error(payload.error || "Série PVGIS indisponível.");
      }
      if (pvgisRequestIdRef.current !== requestId) return;
      const parsed = parsePvgisClimate(payload, {
        city: project.city,
        state: project.state,
        latitude: site.latitude,
        longitude: site.longitude,
        retrievedAt: new Date().toISOString(),
      });
      if (!parsed.dataset) {
        throw new Error(
          parsed.errors[0] || "A série PVGIS não passou na validação.",
        );
      }
      if (pvgisRequestIdRef.current !== requestId) return;
      setDataset(parsed.dataset);
      setPvgisState({ status: "valid", error: null });
    } catch (error) {
      if (pvgisRequestIdRef.current !== requestId) return;
      setPvgisState({
        status: "invalid",
        error:
          error instanceof Error
            ? error.message
            : "Não foi possível obter a série PVGIS.",
      });
    }
  };

  const selectTmy = () => {
    nasaRequestIdRef.current += 1;
    pvgisRequestIdRef.current += 1;
    tmyRequestIdRef.current += 1;
    setSourceMode("tmy");
    setTmyState((current) => ({ ...current, error: null }));
  };

  const loadTmy = async () => {
    if (!locationResolved) return;
    const requestId = tmyRequestIdRef.current + 1;
    tmyRequestIdRef.current = requestId;
    const { startYear, endYear } = tmyRange;
    setTmyState({ status: "loading", error: null });
    try {
      const response = await fetch(
        `/api/climate/nasa-power?lat=${site.latitude}&lon=${site.longitude}&startYear=${startYear}&endYear=${endYear}`,
      );
      const payload = (await response.json()) as NasaPowerPayload & {
        error?: string;
      };
      if (!response.ok) {
        throw new Error(payload.error || "Série NASA POWER indisponível.");
      }
      if (tmyRequestIdRef.current !== requestId) return;
      const { result, errors } = buildTmyFromNasaPowerPayload(payload, {
        city: project.city,
        state: project.state,
        latitude: site.latitude,
        longitude: site.longitude,
        startYear,
        endYear,
        retrievedAt: new Date().toISOString(),
      });
      if (!result) {
        throw new Error(errors[0] || "Não foi possível compor o ano típico.");
      }
      if (tmyRequestIdRef.current !== requestId) return;
      setDataset(result.dataset);
      setTmyState({ status: "valid", error: null });
    } catch (error) {
      if (tmyRequestIdRef.current !== requestId) return;
      setTmyState({
        status: "invalid",
        error:
          error instanceof Error
            ? error.message
            : "Não foi possível compor o ano típico.",
      });
    }
  };

  const importCsv = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 32 * 1024 * 1024) {
      setFileState({
        name: file.name,
        status: "invalid",
        errors: ["O arquivo ultrapassa o limite de 32 MB."],
        warnings: [],
      });
      return;
    }
    setFileState({
      name: file.name,
      status: "reading",
      errors: [],
      warnings: [],
    });
    try {
      const contents = await file.text();
      const parsed = parseWeatherCsv(contents, file.name, site);
      if (parsed.dataset) {
        setDataset(parsed.dataset);
        setFileState({
          name: file.name,
          status: "valid",
          errors: [],
          warnings: [],
        });
      } else {
        setFileState({
          name: file.name,
          status: "invalid",
          errors: parsed.errors,
          warnings: parsed.warnings,
        });
      }
    } catch {
      setFileState({
        name: file.name,
        status: "invalid",
        errors: ["Não foi possível ler o arquivo selecionado."],
        warnings: [],
      });
    }
  };

  const importInmet = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      setFileState({
        name: file.name,
        status: "invalid",
        errors: ["O arquivo INMET ultrapassa o limite de 8 MB."],
        warnings: [],
      });
      return;
    }
    setFileState({
      name: file.name,
      status: "reading",
      errors: [],
      warnings: [],
    });
    try {
      const contents = await readMeteorologicalText(file);
      const parsed = parseInmetCsv(contents, {
        fileName: file.name,
        expectedYear: project.climate?.year,
      });
      const source = parsed.dataset;
      const qualityErrors: string[] = [];
      if (source) {
        if (source.quality.isLeapYear) {
          qualityErrors.push(
            "O motor atual exige 8.760 horas; selecione um ano INMET não bissexto.",
          );
        }
        if (
          source.quality.recordCount !== 8760 ||
          source.quality.uniqueTimestampCount !== 8760 ||
          source.quality.missingIntervalCount > 0 ||
          source.quality.duplicateCount > 0 ||
          source.quality.invalidRowCount > 0
        ) {
          qualityErrors.push(
            `A série possui ${source.quality.uniqueTimestampCount.toLocaleString("pt-BR")} horas únicas; são necessárias 8.760 sem lacunas ou duplicatas.`,
          );
        }
        if (
          source.quality.missingGhiCount > 0 ||
          source.quality.missingTemperatureCount > 0 ||
          source.quality.missingWindCount > 0
        ) {
          qualityErrors.push(
            "GHI, temperatura ou vento possuem valores ausentes; o PVBR não os preenche silenciosamente.",
          );
        }
        if (
          source.quality.negativeGhiCount > 0 ||
          source.quality.implausibleGhiCount > 0 ||
          source.quality.implausibleTemperatureCount > 0 ||
          source.quality.implausibleWindCount > 0
        ) {
          qualityErrors.push(
            "A série contém valores fora das faixas físicas aceitas; revise o arquivo e o controle de qualidade da estação.",
          );
        }
      }
      if (!source || parsed.errors.length > 0 || qualityErrors.length > 0) {
        setFileState({
          name: file.name,
          status: "invalid",
          errors: [...parsed.errors, ...qualityErrors],
          warnings: parsed.warnings,
        });
        return;
      }
      const records = source.records.map((record) => ({
        month: record.month,
        dayOfMonth: record.dayOfMonth,
        dayOfYear: record.dayOfYear,
        hour: record.hour,
        ghiWm2: record.ghiWm2!,
        dniWm2: null,
        dhiWm2: null,
        tempAirC: record.tempAirC!,
        windSpeedMs: record.windSpeedMs!,
      }));
      const stationDistanceKm =
        source.station.latitude !== null && source.station.longitude !== null
          ? distanceKm(
              site.latitude,
              site.longitude,
              source.station.latitude,
              source.station.longitude,
            )
          : null;
      const normalized: ClimateDataset = {
        source: "inmet",
        label: source.label,
        checksum: source.checksum,
        latitude: site.latitude,
        longitude: site.longitude,
        timeZone: 0,
        records,
        annualGhiKwhM2: source.annualGhiKwhM2!,
        meanTemperatureC: source.meanTemperatureC!,
        year: source.year,
        timeStandard: "UTC",
        apiVersion: source.provenance.parserVersion,
        retrievedAt: source.provenance.parsedAt ?? undefined,
        warnings: [
          ...parsed.warnings,
          "O INMET fornece GHI; DNI e DHI serão derivados hora a hora pelo método Erbs do motor.",
          ...(stationDistanceKm !== null && stationDistanceKm > 50
            ? [
                `A estação INMET está a ${formatNumber(stationDistanceKm, 1)} km do projeto; avalie a representatividade espacial e uma correção local.`,
              ]
            : []),
        ],
      };
      setDataset(normalized);
      setFileState({
        name: file.name,
        status: "valid",
        errors: [],
        warnings: normalized.warnings,
      });
    } catch {
      setFileState({
        name: file.name,
        status: "invalid",
        errors: ["Não foi possível ler o arquivo oficial do INMET."],
        warnings: [],
      });
    }
  };

  const importSonda = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      setFileState({
        name: file.name,
        status: "invalid",
        errors: ["O arquivo SONDA ultrapassa o limite de 8 MB."],
        warnings: [],
      });
      return;
    }
    setFileState({
      name: file.name,
      status: "reading",
      errors: [],
      warnings: [],
    });
    try {
      const contents = await readMeteorologicalText(file);
      const { parseSondaCsv } = await import("./sonda");
      const parsed = parseSondaCsv(contents, {
        fileName: file.name,
        parsedAt: new Date().toISOString(),
        latitude: site.latitude,
        longitude: site.longitude,
        stationName: project.city,
      });
      if (!parsed.dataset) {
        setFileState({
          name: file.name,
          status: "invalid",
          errors: parsed.errors,
          warnings: parsed.warnings,
        });
        return;
      }
      setDataset(parsed.dataset);
      setFileState({
        name: file.name,
        status: "valid",
        errors: [],
        warnings: parsed.warnings,
      });
    } catch (error) {
      setFileState({
        name: file.name,
        status: "invalid",
        errors: [
          error instanceof Error
            ? error.message
            : "Não foi possível ler o arquivo SONDA.",
        ],
        warnings: [],
      });
    }
  };

  /* ---------------------------------------------------------------------- */
  /*  Trilha horária guardada                                                */
  /* ---------------------------------------------------------------------- */

  const refreshStoredTraces = useCallback(async () => {
    try {
      setStoredTraces(await listStoredHourlyTraces(project.id));
      setTraceStorageError(null);
    } catch (error) {
      // IndexedDB indisponível não é defeito do cálculo: a simulação segue,
      // e a tela diz que a trilha não está sendo guardada em vez de fingir.
      setStoredTraces([]);
      setTraceStorageError(
        error instanceof Error ? error.message : "Armazenamento local indisponível.",
      );
    }
  }, [project.id]);

  useEffect(() => {
    // A bandeira não é cerimônia: trocando de projeto com uma leitura em voo,
    // a resposta antiga chegaria depois e sobrescreveria a lista do projeto
    // novo — com trilhas que não são dele.
    let cancelled = false;
    void (async () => {
      try {
        const rows = await listStoredHourlyTraces(project.id);
        if (cancelled) return;
        setStoredTraces(rows);
        setTraceStorageError(null);
      } catch (error) {
        if (cancelled) return;
        setStoredTraces([]);
        setTraceStorageError(
          error instanceof Error ? error.message : "Armazenamento local indisponível.",
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [project.id]);

  const persistHourlyTrace = async (nextResult: SimulationResult) => {
    try {
      await saveHourlyTrace(
        project.id,
        `${project.name} · ${new Date().toLocaleString("pt-BR")}`,
        nextResult,
      );
      await refreshStoredTraces();
    } catch (error) {
      setTraceStorageError(
        error instanceof Error ? error.message : "Não foi possível guardar a trilha.",
      );
    }
  };

  const runTraceComparison = async () => {
    setTraceComparison(null);
    setTraceComparisonErrors([]);
    try {
      const outcome = await compareStoredHourlyTraces(
        project.id,
        traceLeftKey,
        traceRightKey,
      );
      setTraceComparison(outcome.comparison);
      setTraceComparisonErrors(outcome.errors);
    } catch (error) {
      setTraceComparisonErrors([
        error instanceof Error ? error.message : "Falha ao comparar as trilhas.",
      ]);
    }
  };

  const removeStoredTrace = async (variantKey: string) => {
    try {
      await deleteHourlyTrace(project.id, variantKey);
      if (traceLeftKey === variantKey) setTraceLeftKey("");
      if (traceRightKey === variantKey) setTraceRightKey("");
      setTraceComparison(null);
      await refreshStoredTraces();
    } catch (error) {
      setTraceStorageError(
        error instanceof Error ? error.message : "Não foi possível apagar a trilha.",
      );
    }
  };


  const runSimulation = () => {
    if (
      !canRun ||
      !project.system ||
      !sceneConfiguration ||
      !plantConfiguration
    ) return;
    const capturedDataset = dataset;
    const capturedConfiguration = { ...configuration };
    const capturedSystem = { ...project.system };
    const capturedScene = sceneConfiguration;
    const capturedPlant = plantConfiguration;
    const capturedModuleLayouts = project.moduleLayouts ?? project.engineeringStudy?.moduleLayouts;
    setRunState("running");
    setRunError(null);

    const completeRun = (nextResult: SimulationResult) => {
      // O traço horário fica só na memória desta tela, alimentando os gráficos
      // e a exportação. O que sobe para o projeto vai SEM ele: o projeto é
      // serializado inteiro no armazenamento local, e um ano de traço estoura
      // a cota sozinho. O invariante está testado em `withoutHourlyTrace`.
      setResult(nextResult);
      setRunState("idle");
      setActiveTab("results");
      onComplete(withoutHourlyTrace(nextResult));
      // A trilha sai do projeto, mas deixa de ser descartada: vai para o
      // IndexedDB, que não tem a cota de 5 MB do `localStorage`. Guardar
      // automaticamente é o ponto — trilha que depende de lembrar de
      // clicar não está lá na hora de comparar variantes.
      void persistHourlyTrace(nextResult);
      window.setTimeout(() => resultsHeadingRef.current?.focus(), 0);
    };
    const failRun = (message: string) => {
      setRunState("failed");
      setRunError(message);
    };
    const runOnMainThread = () => {
      window.setTimeout(() => {
        try {
          const nextResult = runHourlySimulation(
            capturedDataset,
            capturedSystem,
            capturedConfiguration,
            capturedScene,
            capturedPlant,
            capturedModuleLayouts,
            { includeHourlyTrace: true },
          );
          completeRun(nextResult);
        } catch (error) {
          failRun(
            error instanceof Error
              ? error.message
              : "A simulação não pôde ser concluída.",
          );
        }
      }, 120);
    };

    if (typeof Worker !== "undefined") {
      simulationWorkerRef.current?.terminate();
      if (simulationWatchdogRef.current !== null) {
        window.clearTimeout(simulationWatchdogRef.current);
        simulationWatchdogRef.current = null;
      }
      let worker: Worker | null = null;
      try {
        worker = new SimulationWorker();
      } catch {
        worker = null;
      }
      if (worker) {
        const activeWorker = worker;
        simulationWorkerRef.current = activeWorker;
        const requestId = simulationRequestIdRef.current + 1;
        simulationRequestIdRef.current = requestId;
        let settled = false;
        let watchdog = 0;
        const releaseWorker = () => {
          window.clearTimeout(watchdog);
          if (simulationWatchdogRef.current === watchdog) {
            simulationWatchdogRef.current = null;
          }
          activeWorker.terminate();
          if (simulationWorkerRef.current === activeWorker) {
            simulationWorkerRef.current = null;
          }
        };
        const fallbackToMainThread = () => {
          if (settled) return;
          settled = true;
          releaseWorker();
          runOnMainThread();
        };
        const failWorker = (message: string) => {
          if (settled) return;
          settled = true;
          releaseWorker();
          failRun(message);
        };
        watchdog = window.setTimeout(
          () =>
            failWorker(
              "O cálculo ultrapassou dois minutos e foi cancelado. Reduza a quantidade de campos ou tente novamente.",
            ),
          120_000,
        );
        simulationWatchdogRef.current = watchdog;
        activeWorker.onmessage = (event: MessageEvent<SimulationWorkerResponse>) => {
          if (event.data.id !== requestId || settled) return;
          settled = true;
          releaseWorker();
          if (event.data.ok) completeRun(event.data.result);
          else failRun(event.data.error);
        };
        activeWorker.onerror = () =>
          failWorker("O Worker da simulação encontrou um erro durante o cálculo.");
        activeWorker.onmessageerror = () =>
          failWorker("A resposta do Worker da simulação não pôde ser lida.");
        const request: SimulationWorkerRequest = {
          id: requestId,
          dataset: capturedDataset,
          electricalConfiguration: capturedSystem,
          configuration: capturedConfiguration,
          sceneConfiguration: capturedScene,
          plantConfiguration: capturedPlant,
          moduleLayouts: capturedModuleLayouts,
          includeHourlyTrace: true,
        };
        try {
          activeWorker.postMessage(request);
          return;
        } catch {
          fallbackToMainThread();
          return;
        }
      }
    }
    runOnMainThread();
  };

  // O traço só existe na execução desta sessão. Um resultado recarregado do
  // armazenamento chega sem ele, e é por isso que os gráficos horários e a
  // exportação aparecem indisponíveis até rodar de novo — em vez de sumirem
  // da tela sem explicação.
  const hourlyTraceAvailable = Boolean(result?.hourlyTrace?.length);
  const chartOutcome = useMemo(
    () => (result ? buildChart(chartId, result) : null),
    [chartId, result],
  );

  const downloadHourlyCsv = () => {
    if (!result) return;
    const { export: hourlyCsv, errors } = buildHourlyExport(result, {
      separator: exportSeparator,
      decimal: exportDecimal,
      includeFlags: exportFlags,
    });
    if (!hourlyCsv) {
      setExportError(
        errors[0]?.message ?? "A exportação horária não pôde ser gerada.",
      );
      return;
    }
    setExportError(null);
    const slug =
      project.name
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-zA-Z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .toLowerCase() || "projeto";
    // BOM: faz o Excel assumir UTF-8 em vez da codificação local do sistema.
    const blob = new Blob(["\uFEFF", hourlyCsv.csv], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    // O fingerprint no nome liga o arquivo ao cálculo que o produziu, mesmo
    // depois de anos numa planilha longe do projeto.
    anchor.download = `pvbr-horario-${slug}-${result.inputFingerprint}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    // Revogar no mesmo tique cancelaria o download em alguns navegadores.
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  const reviewLosses = () => {
    const savedConfiguration = normalizeSimulationConfiguration(
      project.simulationConfiguration ?? project.simulation?.configuration,
      site.latitude,
    );
    const geometryChanged =
      configuration.tiltDeg !== savedConfiguration.tiltDeg ||
      configuration.azimuthDeg !== savedConfiguration.azimuthDeg ||
      configuration.albedo !== savedConfiguration.albedo;
    if (
      !geometryChanged ||
      window.confirm(
        "A orientação alterada nesta tela ainda não foi simulada. Descartar essas mudanças e abrir perdas e horizonte?",
      )
    ) {
      onReviewLosses();
    }
  };

  const leaveStudio = () => {
    const savedConfiguration = normalizeSimulationConfiguration(
      project.simulationConfiguration ?? project.simulation?.configuration,
      site.latitude,
    );
    const configurationChanged =
      JSON.stringify(configuration) !== JSON.stringify(savedConfiguration);
    const hasUncommittedInputs =
      configurationChanged || (!resultIsCurrent && activeTab === "setup");
    if (
      !hasUncommittedInputs ||
      window.confirm("Sair sem executar a simulação com estas premissas?")
    ) {
      onBack();
    }
  };

  const monthlyMaximum = Math.max(
    1,
    ...(result?.monthly.map((month) => month.energyKwh) ?? [1]),
  );
  const lossMaximum = Math.max(
    0.01,
    ...(result?.losses.map((loss) => loss.percentOfReference) ?? [0.01]),
  );
  const averageSoilingPercent =
    configuration.soilingMonthlyPercent.reduce((sum, value) => sum + value, 0) /
    configuration.soilingMonthlyPercent.length;

  return (
    <>
      <header className="topbar simulation-topbar">
        <div className="breadcrumb">
          <button type="button" onClick={leaveStudio}>
            {project.name}
          </button>
          <span>/</span>
          <strong>Simulação</strong>
        </div>
        <div className="topbar-actions simulation-tabs" role="tablist" aria-label="Simulação">
          <button
            className={activeTab === "setup" ? "simulation-tab tab-active" : "simulation-tab"}
            type="button"
            role="tab"
            id="simulation-tab-setup"
            aria-controls="simulation-panel-setup"
            aria-selected={activeTab === "setup"}
            onClick={() => setActiveTab("setup")}
          >
            Preparação
          </button>
          <button
            className={activeTab === "results" ? "simulation-tab tab-active" : "simulation-tab"}
            type="button"
            role="tab"
            id="simulation-tab-results"
            aria-controls="simulation-panel-results"
            aria-selected={activeTab === "results"}
            disabled={!result}
            onClick={() => setActiveTab("results")}
          >
            Resultados
            {result && <span>{resultIsCurrent ? "Atual" : "Desatualizado"}</span>}
          </button>
        </div>
      </header>

      <div
        className="simulation-page"
        id={activeTab === "setup" ? "simulation-panel-setup" : "simulation-panel-results"}
        role="tabpanel"
        aria-labelledby={activeTab === "setup" ? "simulation-tab-setup" : "simulation-tab-results"}
      >
        {activeTab === "setup" ? (
          <>
            <section className="simulation-page-heading">
              <div>
                <span className="eyebrow">FASE 9 · ESTIMATIVA MULTICAMPO</span>
                <h1>Simulação horária</h1>
                <p>
                  Confirme clima, campos fixos ou trackers e bifacialidade para processar <strong>{project.name}</strong>.
                </p>
              </div>
              <div className="engine-version-card">
                <span>MOTOR ATUAL</span>
                <strong>{SIMULATION_MODEL_VERSION}</strong>
                <small>{plantConfiguration?.subarrays.length ?? 0} campo(s) · tracker/bifacial · 8.760 passos</small>
              </div>
            </section>

            <ol className="simulation-flow" aria-label="Etapas da simulação">
              <li className="flow-done"><span>✓</span><small>Sistema</small></li>
              <li aria-hidden="true"><i /></li>
              <li className={fieldsReady ? "flow-done" : "flow-current"}><span>{fieldsReady ? "✓" : "2"}</span><small>Campos</small></li>
              <li aria-hidden="true"><i /></li>
              <li className={lossesReady ? "flow-done" : fieldsReady ? "flow-current" : ""}><span>{lossesReady ? "✓" : "3"}</span><small>Perdas</small></li>
              <li aria-hidden="true"><i /></li>
              <li className={sceneReady ? "flow-done" : lossesReady ? "flow-current" : ""} aria-current={!sceneReady && lossesReady ? "step" : undefined}><span>{sceneReady ? "✓" : "4"}</span><small>Cena</small></li>
              <li aria-hidden="true"><i /></li>
              <li className={sceneReady ? "flow-current" : ""} aria-current={sceneReady ? "step" : undefined}><span>5</span><small>Processamento</small></li>
              <li aria-hidden="true"><i /></li>
              <li><span>6</span><small>Resultados</small></li>
            </ol>

            <div className="simulation-layout">
              <div className="simulation-main-column">
                <section className="panel simulation-config-section">
                  <header className="simulation-section-heading">
                    <span>01</span>
                    <div>
                      <h2>Dados climáticos</h2>
                      <p>Use NASA POWER, PVGIS, arquivos oficiais INMET/SONDA, um CSV próprio ou o cenário demonstrativo.</p>
                    </div>
                  </header>

                  <fieldset className="climate-source-choice">
                    <legend>Origem dos dados</legend>
                    <button
                      className={sourceMode === "tmy" ? "climate-choice choice-active" : "climate-choice"}
                      disabled={runState === "running"}
                      type="button"
                      onClick={selectTmy}
                      aria-pressed={sourceMode === "tmy"}
                    >
                      <span aria-hidden="true">T</span>
                      <strong>Ano típico (TMY)</strong>
                      <small>Composto de vários anos</small>
                    </button>
                    <button
                      className={sourceMode === "nasa-power" ? "climate-choice choice-active" : "climate-choice"}
                      disabled={runState === "running"}
                      type="button"
                      onClick={selectNasaPower}
                      aria-pressed={sourceMode === "nasa-power"}
                    >
                      <span aria-hidden="true">N</span>
                      <strong>NASA POWER</strong>
                      <small>Ano histórico rastreável</small>
                    </button>
                    <button
                      className={sourceMode === "inmet" ? "climate-choice choice-active" : "climate-choice"}
                      disabled={runState === "running"}
                      type="button"
                      onClick={selectInmet}
                      aria-pressed={sourceMode === "inmet"}
                    >
                      <span aria-hidden="true">I</span>
                      <strong>INMET oficial</strong>
                      <small>CSV anual de estação</small>
                    </button>
                    <button
                      className={sourceMode === "pvgis" ? "climate-choice choice-active" : "climate-choice"}
                      disabled={runState === "running"}
                      type="button"
                      onClick={selectPvgis}
                      aria-pressed={sourceMode === "pvgis"}
                    >
                      <span aria-hidden="true">P</span>
                      <strong>PVGIS TMY</strong>
                      <small>API 5.3 · ano típico UTC</small>
                    </button>
                    <button
                      className={sourceMode === "sonda" ? "climate-choice choice-active" : "climate-choice"}
                      disabled={runState === "running"}
                      type="button"
                      onClick={selectSonda}
                      aria-pressed={sourceMode === "sonda"}
                    >
                      <span aria-hidden="true">S</span>
                      <strong>Rede SONDA</strong>
                      <small>Arquivo horário de estação</small>
                    </button>
                    <button
                      className={sourceMode === "demo" ? "climate-choice choice-active" : "climate-choice"}
                      disabled={runState === "running"}
                      type="button"
                      onClick={selectDemonstration}
                      aria-pressed={sourceMode === "demo"}
                    >
                      <span aria-hidden="true">◉</span>
                      <strong>Cenário demonstrativo</strong>
                      <small>Pronto para testar o motor</small>
                    </button>
                    <button
                      className={sourceMode === "csv" ? "climate-choice choice-active" : "climate-choice"}
                      disabled={runState === "running"}
                      type="button"
                      onClick={selectCsv}
                      aria-pressed={sourceMode === "csv"}
                    >
                      <span aria-hidden="true">⇧</span>
                      <strong>Importar CSV</strong>
                      <small>8.760 registros horários</small>
                    </button>
                  </fieldset>

                  {sourceMode === "tmy" && (
                    <div className="csv-import-box nasa-import-box">
                      <div>
                        <strong>Ano típico a partir da NASA POWER</strong>
                        <p>
                          Cada mês vem do ano cuja distribuição diária é a mais próxima da distribuição de longo prazo. São meses reais medidos, não série sintética.
                        </p>
                      </div>
                      <label className="nasa-year-select">
                        <span className="sr-only">Ano inicial</span>
                        <select disabled={runState === "running"} value={tmyRange.startYear} onChange={(event) => {
                          tmyRequestIdRef.current += 1;
                          const startYear = Number(event.target.value);
                          setTmyRange((current) => ({
                            startYear,
                            endYear: Math.max(startYear + 1, current.endYear),
                          }));
                          setTmyState({ status: "idle", error: null });
                        }}>
                          {Array.from({ length: lastCompleteYear - 2001 }, (_, index) => 2001 + index).map((year) => <option key={year}>{year}</option>)}
                        </select>
                      </label>
                      <label className="nasa-year-select">
                        <span className="sr-only">Ano final</span>
                        <select disabled={runState === "running"} value={tmyRange.endYear} onChange={(event) => {
                          tmyRequestIdRef.current += 1;
                          const endYear = Number(event.target.value);
                          setTmyRange((current) => ({
                            startYear: Math.min(endYear - 1, current.startYear),
                            endYear,
                          }));
                          setTmyState({ status: "idle", error: null });
                        }}>
                          {Array.from({ length: lastCompleteYear - 2001 }, (_, index) => 2002 + index).map((year) => <option key={year}>{year}</option>)}
                        </select>
                      </label>
                      <button className="button button-secondary" type="button" disabled={!locationResolved || tmyState.status === "loading" || runState === "running"} onClick={loadTmy}>
                        {tmyState.status === "loading" ? "Compondo…" : `Compor ${tmyRange.endYear - tmyRange.startYear + 1} anos`}
                      </button>
                    </div>
                  )}

                  {sourceMode === "nasa-power" && (
                    <div className="csv-import-box nasa-import-box">
                      <div>
                        <strong>Ano histórico NASA POWER</strong>
                        <p>
                          Ponto {formatNumber(site.latitude, 4)}°, {formatNumber(site.longitude, 4)}° · hora solar local.
                        </p>
                      </div>
                      <label className="nasa-year-select">
                        <span className="sr-only">Ano histórico</span>
                        <select disabled={runState === "running"} value={nasaYear} onChange={(event) => {
                          nasaRequestIdRef.current += 1;
                          setNasaYear(Number(event.target.value));
                          setNasaState({ status: "idle", error: null });
                        }}>
                          {[2025, 2024, 2023, 2022, 2021, 2019].map((year) => <option key={year}>{year}</option>)}
                        </select>
                      </label>
                      <button className="button button-secondary" type="button" disabled={!locationResolved || nasaState.status === "loading" || runState === "running"} onClick={loadNasaPower}>
                        {nasaState.status === "loading" ? "Obtendo…" : "Carregar série"}
                      </button>
                    </div>
                  )}

                  {sourceMode === "pvgis" && (
                    <div className="csv-import-box nasa-import-box">
                      <div>
                        <strong>Ano meteorológico típico PVGIS 5.3</strong>
                        <p>
                          Ponto {formatNumber(site.latitude, 4)}°, {formatNumber(site.longitude, 4)}° · 8.760 horas em UTC.
                        </p>
                      </div>
                      <button
                        className="button button-secondary"
                        type="button"
                        disabled={!locationResolved || pvgisState.status === "loading" || runState === "running"}
                        onClick={loadPvgis}
                      >
                        {pvgisState.status === "loading" ? "Obtendo…" : "Carregar PVGIS"}
                      </button>
                    </div>
                  )}

                  {sourceMode === "csv" && (
                    <div className="csv-import-box">
                      <div>
                        <strong>Arquivo meteorológico</strong>
                        <p>
                          Cabeçalhos mínimos: <code>timestamp</code>, <code>ghi</code>, <code>temp_air</code>.
                          DNI, DHI e vento são recomendados.
                        </p>
                      </div>
                      <label className="button button-secondary csv-file-button">
                        Selecionar CSV
                        <input
                          type="file"
                          disabled={runState === "running"}
                          accept=".csv,.txt,text/csv,text/plain"
                          onChange={(event) => importCsv(event.target.files?.[0])}
                          aria-describedby="climate-status"
                        />
                      </label>
                    </div>
                  )}

                  {sourceMode === "inmet" && (
                    <div className="csv-import-box">
                      <div>
                        <strong>Arquivo anual de estação automática INMET</strong>
                        <p>
                          O importador valida DATA, HORA UTC, radiação global em kJ/m²,
                          temperatura e vento. Lacunas e duplicatas bloqueiam o cálculo.
                        </p>
                      </div>
                      <label className="button button-secondary csv-file-button">
                        Selecionar CSV INMET
                        <input
                          type="file"
                          disabled={runState === "running"}
                          accept=".csv,.txt,text/csv,text/plain"
                          onChange={(event) => importInmet(event.target.files?.[0])}
                          aria-describedby="climate-status"
                        />
                      </label>
                    </div>
                  )}

                  {sourceMode === "sonda" && (
                    <div className="csv-import-box">
                      <div>
                        <strong>Arquivo horário da Rede SONDA</strong>
                        <p>
                          O importador aceita série anual UTC e exige 8.760 horas sem lacunas ou duplicatas. As coordenadas aprovadas do projeto identificam o ponto da série.
                        </p>
                      </div>
                      <label className="button button-secondary csv-file-button">
                        Selecionar arquivo SONDA
                        <input
                          type="file"
                          disabled={runState === "running"}
                          accept=".csv,.dat,.txt,text/csv,text/plain"
                          onChange={(event) => importSonda(event.target.files?.[0])}
                          aria-describedby="climate-status"
                        />
                      </label>
                    </div>
                  )}

                  {sourceDatasetReady ? (
                    <div className="climate-dataset-card" id="climate-status" aria-live="polite">
                      <div className="dataset-status-icon" aria-hidden="true">✓</div>
                      <div className="dataset-copy">
                        <span>{dataset.source === "demo" ? "DADOS DEMONSTRATIVOS" : dataset.source === "tmy" ? "ANO TÍPICO COMPOSTO" : dataset.source === "nasa-power" ? "ANO HISTÓRICO NASA POWER" : dataset.source === "pvgis" ? "ANO TÍPICO PVGIS" : dataset.source === "sonda" ? "ESTAÇÃO SONDA · UTC" : dataset.source === "inmet" ? "ESTAÇÃO INMET · UTC" : "ARQUIVO IMPORTADO"}</span>
                        <strong>{dataset.label}</strong>
                        <small>
                          {dataset.records.length.toLocaleString("pt-BR")} registros · GHI anual {formatNumber(dataset.annualGhiKwhM2, 0)} kWh/m²
                        </small>
                      </div>
                      <dl>
                        <div><dt>Latitude</dt><dd>{formatNumber(dataset.latitude, 3)}°</dd></div>
                        <div><dt>Longitude</dt><dd>{formatNumber(dataset.longitude, 3)}°</dd></div>
                        <div><dt>Tempo</dt><dd>{dataset.timeStandard === "LST" ? `LST · faixa UTC${dataset.timeZone >= 0 ? "+" : ""}${dataset.timeZone}` : `UTC${dataset.timeZone >= 0 ? "+" : ""}${dataset.timeZone}`}</dd></div>
                        <div><dt>Temp. média</dt><dd>{formatNumber(dataset.meanTemperatureC, 1)} °C</dd></div>
                      </dl>
                    </div>
                  ) : (
                    <div className="climate-dataset-card" id="climate-status" aria-live="polite">
                      {sourceMode === "tmy" ? (
                        <>
                          <div className="dataset-status-icon" aria-hidden="true">{tmyState.status === "invalid" ? "!" : tmyState.status === "loading" ? "…" : "T"}</div>
                          <div className="dataset-copy"><span>ANO TÍPICO</span><strong>{tmyRange.startYear}–{tmyRange.endYear}</strong><small>{tmyState.status === "loading" ? "Baixando os anos e compondo os meses…" : dataset.source === "tmy" && dataset.tmyComposition ? `Meses de ${new Set(dataset.tmyComposition.monthlySourceYears).size} ano(s) distintos.` : "Componha o ano típico para recalcular."}</small></div>
                        </>
                      ) : project.climate?.cloudDatasetStored && sourceMode === project.climate.source ? (
                        <>
                          <div className="dataset-status-icon" aria-hidden="true">{cloudClimateState.status === "invalid" ? "!" : "…"}</div>
                          <div className="dataset-copy"><span>SÉRIE EM NUVEM</span><strong>{project.climate.label}</strong><small>{cloudClimateState.status === "loading" ? "Recuperando e verificando 8.760 horas…" : "Abra Clima e salve novamente se a série não puder ser recuperada."}</small></div>
                        </>
                      ) : sourceMode === "nasa-power" ? (
                        <>
                          <div className="dataset-status-icon" aria-hidden="true">{nasaState.status === "invalid" ? "!" : nasaState.status === "loading" ? "…" : "N"}</div>
                          <div className="dataset-copy"><span>NASA POWER</span><strong>Ano histórico {nasaYear}</strong><small>{nasaState.status === "loading" ? "Baixando e validando os registros…" : "Carregue a série aprovada para recalcular."}</small></div>
                        </>
                      ) : sourceMode === "pvgis" ? (
                        <>
                          <div className="dataset-status-icon" aria-hidden="true">{pvgisState.status === "invalid" ? "!" : pvgisState.status === "loading" ? "…" : "P"}</div>
                          <div className="dataset-copy"><span>PVGIS 5.3</span><strong>Ano meteorológico típico</strong><small>{pvgisState.status === "loading" ? "Baixando e validando 8.760 horas…" : "Carregue o TMY aprovado para recalcular."}</small></div>
                        </>
                      ) : sourceMode === "inmet" ? (
                        <>
                          <div className="dataset-status-icon" aria-hidden="true">{fileState.status === "invalid" ? "!" : fileState.status === "reading" ? "…" : "I"}</div>
                          <div className="dataset-copy"><span>INMET OFICIAL</span><strong>{fileState.name ?? project.climate?.originalFileName ?? "Nenhum arquivo selecionado"}</strong><small>{fileState.status === "reading" ? "Validando estação, unidades e 8.760 intervalos…" : "Selecione novamente o arquivo anual aprovado no Clima."}</small></div>
                        </>
                      ) : sourceMode === "sonda" ? (
                        <>
                          <div className="dataset-status-icon" aria-hidden="true">{fileState.status === "invalid" ? "!" : fileState.status === "reading" ? "…" : "S"}</div>
                          <div className="dataset-copy"><span>REDE SONDA</span><strong>{fileState.name ?? project.climate?.originalFileName ?? "Nenhum arquivo selecionado"}</strong><small>{fileState.status === "reading" ? "Validando a estação e 8.760 horas…" : "Selecione novamente o arquivo horário aprovado no Clima."}</small></div>
                        </>
                      ) : (
                        <>
                          <div className="dataset-status-icon" aria-hidden="true">{fileState.status === "invalid" ? "!" : fileState.status === "reading" ? "…" : "⇧"}</div>
                          <div className="dataset-copy"><span>ARQUIVO CSV</span><strong>{fileState.name ?? "Nenhum arquivo selecionado"}</strong><small>{fileState.status === "reading" ? "Validando a série horária…" : "Selecione um arquivo válido com 8.760 registros."}</small></div>
                        </>
                      )}
                    </div>
                  )}

                  {(sourceErrors.length > 0 || locationErrors.length > 0 || datasetWarnings.length > 0 || sourceWarnings.length > 0) && (
                    <div className={sourceErrors.length || locationErrors.length ? "climate-messages messages-error" : "climate-messages"}>
                      {[...sourceErrors, ...locationErrors, ...datasetWarnings, ...sourceWarnings].map((message) => (
                        <p key={message}><span aria-hidden="true">{sourceErrors.includes(message) || locationErrors.includes(message) ? "×" : "i"}</span>{message}</p>
                      ))}
                    </div>
                  )}
                </section>

                <section className="panel simulation-config-section">
                  <header className="simulation-section-heading">
                    <span>02</span>
                    <div>
                      <h2>Campos FV aprovados</h2>
                      <p>Cada campo tem banco de inversores próprio nesta versão.</p>
                    </div>
                  </header>
                  <div className="simulation-field-grid">
                    {plantConfiguration?.subarrays.map((field) => (
                      <article className="system-field" key={field.id}>
                        <span>{field.label}</span>
                        <strong>
                          {field.orientation.kind === "fixed"
                            ? `${formatNumber(field.orientation.tiltDeg, 1)}° · az. ${formatNumber(field.orientation.azimuthDeg, 1)}°`
                            : field.orientation.kind === "single-axis"
                              ? `Tracker 1 eixo · eixo ${formatNumber(field.orientation.axisAzimuthDeg, 1)}°`
                              : `Tracker 2 eixos · tilt ${formatNumber(field.orientation.minTiltDeg, 0)}–${formatNumber(field.orientation.maxTiltDeg, 0)}°`}
                        </strong>
                        <small>
                          {field.electrical.totalStrings} string(s) · {field.electrical.inverterCount} inversor(es)
                          {field.bifacial.enabled ? ` · bifacial ${formatNumber(field.bifacial.bifacialityFactor, 2)}` : " · monofacial"}
                        </small>
                      </article>
                    ))}
                  </div>
                  <div className={fieldsReady ? "simulation-loss-summary summary-ready" : "simulation-loss-summary summary-pending"}>
                    <div>
                      <span aria-hidden="true">{fieldsReady ? "✓" : "!"}</span>
                      <p><strong>{fieldsReady ? "Campos prontos" : "Revisão necessária"}</strong>{fieldsReady ? "A geometria dinâmica será resolvida em cada subpasso solar." : "Distribua strings e inversores antes de simular."}</p>
                      <button className="button button-secondary" disabled={runState === "running"} type="button" onClick={onReviewFields}>{fieldsReady ? "Editar campos FV" : "Configurar campos FV"}</button>
                    </div>
                  </div>
                  {plantValidations.map((validation) => (
                    <p className={`simulation-inline-validation validation-${validation.severity}`} key={`${validation.subarrayId ?? "plant"}-${validation.id}`}>
                      <span aria-hidden="true">{validation.severity === "error" ? "×" : "!"}</span>
                      {validation.message}
                    </p>
                  ))}
                </section>

                <section className="panel simulation-config-section">
                  <header className="simulation-section-heading">
                    <span>03</span>
                    <div>
                      <h2>Perdas e horizonte aprovados</h2>
                      <p>Premissas salvas no projeto e aplicadas hora a hora pelo motor.</p>
                    </div>
                  </header>
                  <div className={lossesReady ? "simulation-loss-summary summary-ready" : "simulation-loss-summary summary-pending"}>
                    <dl>
                      <div><dt>Horizonte distante</dt><dd>{configuration.horizonProfile.length ? `${configuration.horizonProfile.length} pontos` : "Livre"}</dd></div>
                      <div><dt>Transposição</dt><dd>{TRANSPOSITION_MODEL_METADATA[configuration.transposition.model].label}</dd></div>
                      <div><dt>Sujidade média</dt><dd>{formatNumber(averageSoilingPercent, 1)}%</dd></div>
                      <div><dt>Modelo térmico</dt><dd>U₀ {formatNumber(configuration.thermalU0Wm2K, 1)} · U₁ {formatNumber(configuration.thermalU1Wm2KPerMs, 2)}</dd></div>
                      <div><dt>IAM ASHRAE</dt><dd>b₀ {formatNumber(configuration.iamB0, 3)}</dd></div>
                      <div><dt>Cabeamento</dt><dd>CC {formatNumber(configuration.dcWiringLossPercentAtStc, 1)}% · CA {formatNumber(configuration.acWiringLossPercentAtNominal, 1)}%</dd></div>
                      <div><dt>Disponibilidade</dt><dd>{formatNumber(configuration.availabilityLossPercent, 2)}% eq.</dd></div>
                    </dl>
                    <div>
                      <span aria-hidden="true">{lossesReady ? "✓" : "!"}</span>
                      <p><strong>{lossesReady ? "Configuração pronta" : "Revisão necessária"}</strong>{lossesReady ? "Edite no estúdio dedicado se quiser alterar qualquer premissa." : "Salve a etapa de perdas e horizonte antes de simular."}</p>
                      <button className="button button-secondary" disabled={runState === "running"} type="button" onClick={reviewLosses}>{lossesReady ? "Editar perdas e horizonte" : "Configurar perdas e horizonte"}</button>
                    </div>
                  </div>
                  {configurationValidations.map((validation) => (
                    <p className={`simulation-inline-validation validation-${validation.severity}`} key={validation.id}>
                      <span aria-hidden="true">{validation.severity === "error" ? "×" : "!"}</span>
                      {validation.message}
                    </p>
                  ))}
                </section>

                <section className="panel simulation-config-section">
                  <header className="simulation-section-heading">
                    <span>04</span>
                    <div>
                      <h2>Cena de sombreamento próximo</h2>
                      <p>{sceneApplicable ? "Todos os campos são vinculados à cena 3D; trackers são orientados em cada passo solar." : "A cena automática aceita até 12 campos por planta."}</p>
                    </div>
                  </header>
                  <div className={sceneReady ? "simulation-loss-summary summary-ready" : "simulation-loss-summary summary-pending"}>
                    <dl>
                      <div><dt>Estado</dt><dd>{!sceneApplicable ? "Acima de 12 campos" : sceneConfiguration?.enabled ? "Cena modelada" : sceneConfiguration ? "Sem obstáculos" : "Pendente"}</dd></div>
                      <div><dt>Objetos próximos</dt><dd>{sceneConfiguration?.obstacles.length ?? 0}</dd></div>
                      <div><dt>Campos FV</dt><dd>{sceneConfiguration ? `${sceneConfiguration.pvFields.length} campo(s) · ${sceneConfiguration.pvFields.reduce((total, field) => total + field.rows * field.modulesPerRow, 0)} módulos` : "—"}</dd></div>
                      <div><dt>Efeito elétrico</dt><dd>{sceneConfiguration ? `Module Layout automático quando houver one-diode; fallback ${formatNumber(sceneConfiguration.electricalEffectPercent, 0)}% por strings` : "Pendente"}</dd></div>
                    </dl>
                    <div>
                      <span aria-hidden="true">{sceneReady ? "✓" : "!"}</span>
                      <p><strong>{sceneReady ? sceneApplicable ? "Cena pronta" : "Limite excedido" : "Revisão necessária"}</strong>{sceneReady ? sceneApplicable ? "Geometria e máscara elétrica serão processadas em cada passo solar." : "Reduza a planta para até 12 campos para usar a cena automática." : "Confirme a posição de todos os campos e a presença ou ausência de obstáculos próximos."}</p>
                      {sceneApplicable && <button className="button button-secondary" disabled={runState === "running"} type="button" onClick={onReviewScene}>{sceneReady ? "Editar cena 3D" : "Configurar cena 3D"}</button>}
                    </div>
                  </div>
                  {sceneValidations.map((validation) => (
                    <p className={`simulation-inline-validation validation-${validation.severity}`} key={validation.id}>
                      <span aria-hidden="true">{validation.severity === "error" ? "×" : "!"}</span>
                      {validation.message}
                    </p>
                  ))}
                </section>
              </div>

              <aside className="simulation-side-column">
                <section className="panel run-panel">
                  <header>
                    <span className="eyebrow">PRONTO PARA PROCESSAR</span>
                    <h2>Checklist da execução</h2>
                  </header>
                  <div className="run-checklist">
                    <div className={electricalValid ? "run-check run-check-ok" : "run-check run-check-error"}><span>{electricalValid ? "✓" : "×"}</span><div><strong>Sistema elétrico</strong><small>{electricalValid ? "Compatibilidade validada" : unsupportedCurrentModel ? "Corrente MPPT ainda não modelada" : "Configure antes de simular"}</small></div></div>
                    <div className={climateReady && datasetDurationReady ? "run-check run-check-ok" : "run-check run-check-error"}><span>{climateReady && datasetDurationReady ? "✓" : "×"}</span><div><strong>Série climática</strong><small>{!locationResolved ? "Localização sem coordenadas validadas" : climateReady ? `${dataset.records.length.toLocaleString("pt-BR")} passos de ${datasetIntervalMinutes} min · 8.760 h cobertas` : sourceMode === "tmy" ? `Componha o ano típico ${tmyRange.startYear}–${tmyRange.endYear}` : sourceMode === "nasa-power" ? (project.climate?.source === "nasa-power" && project.climate.year === nasaYear ? `Ano ${nasaYear} registrado no projeto (${(project.climate.recordCount ?? 0).toLocaleString("pt-BR")} registros, checksum ${(project.climate.checksum ?? "").slice(0, 8)}), mas a série horária não fica salva no navegador: recarregue-a aqui para simular.` : `Carregue o ano histórico ${nasaYear}`) : sourceMode === "pvgis" ? "Carregue o ano meteorológico típico PVGIS" : sourceMode === "inmet" ? "Selecione o CSV anual INMET aprovado" : sourceMode === "sonda" ? "Selecione o arquivo horário SONDA aprovado" : "Selecione um CSV válido"}</small></div></div>
                    <div className={fieldsReady ? "run-check run-check-ok" : "run-check run-check-error"}><span>{fieldsReady ? "✓" : "×"}</span><div><strong>Campos FV</strong><small>{fieldsReady ? `${plantConfiguration?.subarrays.length ?? 0} campo(s) validado(s)` : "Distribua strings e inversores"}</small></div></div>
                    <div className={lossesReady ? "run-check run-check-ok" : "run-check run-check-error"}><span>{lossesReady ? "✓" : "×"}</span><div><strong>Perdas e horizonte</strong><small>{lossesReady ? "Premissas avançadas aprovadas" : "Conclua a etapa anterior"}</small></div></div>
                    <div className={sceneReady ? "run-check run-check-ok" : "run-check run-check-error"}><span>{sceneReady ? "✓" : "×"}</span><div><strong>Cena externa</strong><small>{sceneReady ? !sceneApplicable ? "Não aplicada a esta composição" : sceneConfiguration?.enabled ? `${sceneConfiguration.obstacles.length} objeto(s) modelado(s)` : "Sem obstáculos próximos confirmado" : "Conclua a etapa de sombreamento"}</small></div></div>
                    <div className={configurationErrors.length === 0 ? "run-check run-check-ok" : "run-check run-check-error"}><span>{configurationErrors.length === 0 ? "✓" : "×"}</span><div><strong>Parâmetros globais</strong><small>{configurationErrors.length ? `${configurationErrors.length} erro(s)` : "Horizonte e perdas válidos"}</small></div></div>
                  </div>

                  {result && !resultIsCurrent && (
                    <div className="stale-result-note"><span aria-hidden="true">!</span><p><strong>Resultado desatualizado</strong>As premissas mudaram desde a última execução.</p></div>
                  )}

                  <button className="button button-primary run-button" type="button" disabled={!canRun} onClick={runSimulation}>
                    {runState === "running" ? `Processando ${dataset.records.length.toLocaleString("pt-BR")} passos…` : result ? "Recalcular simulação" : `Simular ${dataset.records.length.toLocaleString("pt-BR")} passos`}
                  </button>
                  {runState === "running" && <progress className="simulation-progress" aria-label="Processando simulação" />}
                  <div className="run-state-message" aria-live="polite">
                    {runError && <p><span aria-hidden="true">×</span>{runError}</p>}
                  </div>
                  <small className="run-disclaimer">Estimativa preliminar. Não utilizar como relatório bancável.</small>
                </section>

                <section className="panel methodology-card">
                  <span className="eyebrow">METODOLOGIA</span>
                  <h3>Modelo aberto e rastreável</h3>
                  <p>Posição solar NOAA, {TRANSPOSITION_MODEL_METADATA[configuration.transposition.model].label}, tracker pvlib/NREL, fileiras bifaciais 2D, IAM, temperatura iterativa e perdas I²R.</p>
                  <a href="https://docs.nrel.gov/docs/fy20osti/76626.pdf" target="_blank" rel="noreferrer">Backtracking NREL ↗</a>
                </section>
              </aside>
            </div>

            <section className="panel monthly-results-panel">
              <header className="results-section-heading">
                <div>
                  <span className="eyebrow">ORIENTAÇÃO</span>
                  <h2>Quanto a orientação atual deixa na mesa</h2>
                </div>
                <small>Grade de inclinação × azimute sobre a série carregada</small>
              </header>
              {/* Esta tela executa, não edita: a orientação é escolhida em
                  Campos FV, então o botão leva até lá em vez de alterar aqui
                  uma configuração que esta tela não é dona de salvar. */}
              <OrientationOptimizerPanel
                dataset={dataset}
                configuration={configuration}
                onUseOptimum={() => onReviewFields()}
                useOptimumLabel="Ajustar em Campos FV"
              />
              <p className="orientation-scope-note">
                O ótimo é calculado sobre a série climática carregada acima. A
                orientação de cada campo é definida em Campos FV.
              </p>
            </section>

            <section className="panel monthly-results-panel">
              <header className="results-section-heading">
                <div>
                  <span className="eyebrow">SIMULAÇÃO AVANÇADA</span>
                  <h2>Otimização do sistema completo</h2>
                </div>
                <small>Energia · PR · VPL · LCOE</small>
              </header>
              {project.system && plantConfiguration && sceneConfiguration ? (
                <SystemOptimizerPanel
                  dataset={dataset}
                  electricalConfiguration={project.system}
                  configuration={configuration}
                  sceneConfiguration={sceneConfiguration}
                  plantConfiguration={plantConfiguration}
                  moduleLayouts={project.moduleLayouts ?? project.engineeringStudy?.moduleLayouts}
                  economicConfiguration={project.economic}
                  disabled={!optimizationReady || runState === "running"}
                  disabledReason={
                    runState === "running"
                      ? "Aguarde a simulação horária atual terminar."
                      : !optimizationReady
                        ? "Conclua o checklist acima antes de executar cenários avançados."
                        : undefined
                  }
                  onReviewFields={onReviewFields}
                  onReviewLosses={onReviewLosses}
                  onReviewBattery={onReviewBattery}
                  onReviewEconomics={onReviewEconomics}
                />
              ) : (
                <p className="system-optimizer-message message-warning">
                  Configure sistema, campos FV e cena antes de otimizar.
                </p>
              )}
            </section>
          </>
        ) : result ? (
          <section className="simulation-results" aria-label="Resultados da simulação">
            <header className="results-heading">
              <div>
                <span className="eyebrow">RESULTADO ENERGÉTICO · {result.modelVersion.toUpperCase()}</span>
                <h1 ref={resultsHeadingRef} tabIndex={-1}>Produção anual estimada</h1>
                <p>{project.name} · {result.climateLabel}</p>
              </div>
              <div className="results-heading-actions">
                <div className={resultIsCurrent ? "result-validity result-current" : "result-validity result-stale"}>
                  <span aria-hidden="true">{resultIsCurrent ? "✓" : "!"}</span>
                  <div><strong>{resultIsCurrent ? "Resultado atual" : "Resultado desatualizado"}</strong><small>{result.recordCount.toLocaleString("pt-BR")} passos horários</small></div>
                </div>
                <button className="button button-primary" type="button" disabled={!resultIsCurrent} onClick={onOpenReport}>Preparar relatório</button>
              </div>
            </header>

            <div className="result-kpi-grid">
              <article className="result-kpi result-kpi-primary"><span>Geração FV anual</span><strong>{formatNumber(result.annualEnergyMwh, 2)} MWh</strong><small>Produção AC antes do atendimento da carga</small></article>
              <article className="result-kpi"><span>Produtividade específica</span><strong>{formatNumber(result.specificYieldKwhKwp, 0)} kWh/kWp</strong><small>Energia por potência instalada</small></article>
              <article className="result-kpi"><span>Performance Ratio</span><strong>{formatNumber(result.performanceRatioPercent, 1)}%</strong><small>Referência pela irradiação no plano</small></article>
              <article className="result-kpi result-kpi-dark"><span>{result.bifacialModelVersion ? "Ganho bifacial DC" : "Irradiação efetiva"}</span><strong>{result.bifacialModelVersion ? formatEnergy(result.annualBifacialDcGainKwh ?? 0) : `${formatNumber(result.annualEffectivePoaKwhM2 ?? result.annualPoaKwhM2, 0)} kWh/m²`}</strong><small>{result.bifacialModelVersion ? `Rear: ${formatNumber(result.annualRearPoaKwhM2 ?? 0, 0)} kWh/m² ponderados` : `Plano bruto: ${formatNumber(result.annualPoaKwhM2, 0)} kWh/m²`}</small></article>
            </div>

            <div className="results-grid">
              <section className="panel monthly-results-panel">
                <header className="results-section-heading"><div><span className="eyebrow">BALANÇO MENSAL</span><h2>Energia líquida</h2></div><strong>{formatNumber(result.capacityFactorPercent, 1)}% <small>fator de capacidade CA</small></strong></header>
                <div className="monthly-energy-chart" aria-label="Gráfico mensal de energia">
                  {result.monthly.map((month, index) => (
                    <div className="monthly-energy-column" key={month.month}>
                      <span className="monthly-tooltip">{formatEnergy(month.energyKwh)}</span>
                      <span className="monthly-bar-track"><i style={{ height: `${Math.max(2, (month.energyKwh / monthlyMaximum) * 100)}%` }} /></span>
                      <small>{MONTH_NAMES[index]}</small>
                    </div>
                  ))}
                </div>
                <div className="monthly-table-wrap">
                  <table className="monthly-results-table">
                    <thead><tr><th>Mês</th><th>Energia líquida</th><th>GHI</th><th>Plano bruto</th><th>Após horizonte</th><th>Após cena 3D</th><th>Efetiva</th><th>PR</th></tr></thead>
                    <tbody>
                      {result.monthly.map((month, index) => (
                        <tr key={month.month}><th scope="row">{MONTH_NAMES[index]}</th><td>{formatEnergy(month.energyKwh)}</td><td>{formatNumber(month.ghiKwhM2, 1)} kWh/m²</td><td>{formatNumber(month.poaKwhM2, 1)} kWh/m²</td><td>{formatNumber(month.poaAfterHorizonKwhM2 ?? month.poaKwhM2, 1)} kWh/m²</td><td>{formatNumber(month.poaAfterNearShadingKwhM2 ?? month.poaAfterHorizonKwhM2 ?? month.poaKwhM2, 1)} kWh/m²</td><td>{formatNumber(month.effectivePoaKwhM2 ?? month.poaKwhM2, 1)} kWh/m²</td><td>{formatNumber(month.performanceRatioPercent, 1)}%</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <aside className="panel result-summary-panel">
                <span className="eyebrow">RESUMO DA EXECUÇÃO</span>
                <h2>Premissas calculadas</h2>
                <dl>
                  <div><dt>Potência DC</dt><dd>{formatNumber(project.capacityKwp, 2)} kWp</dd></div>
                  <div><dt>Pico AC</dt><dd>{formatNumber(result.peakAcPowerKw, 1)} kW</dd></div>
                  <div><dt>Pico aparente</dt><dd>{formatNumber(result.peakApparentPowerKva ?? result.peakAcPowerKw, 1)} kVA</dd></div>
                  <div><dt>Energia reativa</dt><dd>{formatNumber(result.annualReactiveEnergyKvarh ?? 0, 0)} kvarh</dd></div>
                  <div><dt>FP mínimo em operação</dt><dd>{formatNumber(result.minimumOperatingPowerFactor ?? 1, 3)}</dd></div>
                  <div><dt>Corte por reserva reativa</dt><dd>{formatEnergy(result.reactivePowerCurtailmentKwh ?? 0)}</dd></div>
                  <div><dt>Campos FV</dt><dd>{result.subarrays?.length ?? 1}</dd></div>
                  <div><dt>Trackers</dt><dd>{result.subarrays?.filter((field) => field.orientationKind === "single-axis").length ?? 0}</dd></div>
                  <div><dt>Bifacialidade</dt><dd>{result.bifacialModelVersion ? `${formatEnergy(result.annualBifacialDcGainKwh ?? 0)} de ganho DC` : "Não aplicada"}</dd></div>
                  <div><dt>Transposição</dt><dd>{TRANSPOSITION_MODEL_METADATA[result.configuration.transposition?.model ?? "isotropic"].label}</dd></div>
                  <div><dt>Horizonte</dt><dd>{(result.configuration.horizonProfile?.length ?? 0) > 0 ? `${result.configuration.horizonProfile.length} pontos · ${formatNumber(result.horizonBlockedHours ?? 0, 1)} h-eq. de feixe` : "Livre"}</dd></div>
                  <div><dt>Cena 3D</dt><dd>{result.sceneConfiguration?.enabled ? `${result.sceneConfiguration.obstacles.length} objeto(s) · ${formatNumber(result.nearShadingBlockedHours ?? 0, 1)} h-eq.` : "Sem obstáculos próximos"}</dd></div>
                  <div><dt>Module Layout anual</dt><dd>{result.moduleLayoutModelVersion ? `${result.moduleLayoutModelVersion} · ${formatNumber(result.moduleLayoutHoursApplied, 0)} h` : "Não aplicado"}</dd></div>
                  <div><dt>Mismatch série / paralelo</dt><dd>{result.moduleLayoutModelVersion ? `${formatEnergy(result.annualModuleLayoutSeriesMismatchLossKwh)} / ${formatEnergy(result.annualModuleLayoutParallelMismatchLossKwh)}` : "-"}</dd></div>
                  <div><dt>Exportação bruta</dt><dd>{formatEnergy(result.annualExportEnergyKwh ?? result.annualEnergyKwh)}</dd></div>
                  <div><dt>Importação da rede</dt><dd>{formatEnergy(result.annualGridImportKwh ?? 0)}</dd></div>
                  <div><dt>Energia líquida</dt><dd>{formatEnergy(result.annualNetGridEnergyKwh ?? result.annualEnergyKwh)}</dd></div>
                  <div><dt>Fechamento do balanço</dt><dd>{result.energyBalanceResidualKwh === undefined ? "Versão anterior" : `${formatNumber(Math.abs(result.energyBalanceResidualKwh), 3)} kWh`}</dd></div>
                  <div><dt>Fonte</dt><dd>{result.climateSource === "demo" ? "Demonstrativa" : result.climateSource === "nasa-power" ? `NASA POWER ${result.climateYear ?? ""}` : result.climateSource === "pvgis" ? "PVGIS TMY" : result.climateSource === "sonda" ? `SONDA ${result.climateYear ?? ""}` : result.climateSource === "inmet" ? `INMET ${result.climateYear ?? ""}` : "CSV importado"}</dd></div>
                </dl>
                <button className="button button-secondary" type="button" onClick={() => setActiveTab("setup")}>Revisar premissas</button>
              </aside>
            </div>

            {result.subarrays?.length > 0 && (
              <section className="panel monthly-results-panel">
                <header className="results-section-heading"><div><span className="eyebrow">CAMPOS FV</span><h2>Contribuição por subarranjo</h2></div><small>Bancos de inversores independentes</small></header>
                <div className="monthly-table-wrap">
                  <table className="monthly-results-table">
                    <thead><tr><th>Campo</th><th>Estrutura</th><th>Potência CC</th><th>Energia AC antes das perdas comuns</th><th>POA frontal</th><th>POA traseira</th><th>Ganho bifacial DC</th><th>Rotação / stow</th></tr></thead>
                    <tbody>{result.subarrays.map((field) => (
                      <tr key={field.id}>
                        <th scope="row">{field.label}</th>
                        <td>{field.orientationKind === "single-axis" ? "Tracker" : "Fixo"}</td>
                        <td>{formatNumber(field.dcPowerKw, 2)} kWp</td>
                        <td>{formatEnergy(field.annualAcEnergyBeforePlantLossesKwh)}</td>
                        <td>{formatNumber(field.annualFrontPoaKwhM2, 0)} kWh/m²</td>
                        <td>{formatNumber(field.annualRearPoaKwhM2, 0)} kWh/m²</td>
                        <td>{formatEnergy(field.annualBifacialDcGainKwh)}</td>
                        <td>{field.minimumTrackerRotationDeg === null ? "—" : `${formatNumber(field.minimumTrackerRotationDeg, 1)}° a ${formatNumber(field.maximumTrackerRotationDeg ?? 0, 1)}° · noite ${formatNumber(field.trackerNightStowHours ?? 0, 0)} h · vento ${formatNumber(field.trackerWindStowHours ?? 0, 0)} h`}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              </section>
            )}

            <section className="panel loss-results-panel">
              <header className="results-section-heading"><div><span className="eyebrow">DIAGRAMA DE PERDAS</span><h2>Do plano dos módulos à rede</h2></div><small>Ganhos e perdas sobre a referência anual</small></header>
              <div className="loss-result-list">
                {result.losses.map((loss) => (
                  <div className="loss-result-row" key={loss.id}>
                    <span>{loss.label}</span>
                    <span className="loss-track"><i className={loss.kind === "gain" ? "loss-gain" : ""} style={{ width: `${Math.max(1, (loss.percentOfReference / lossMaximum) * 100)}%` }} /></span>
                    <strong>{loss.kind === "gain" ? "+" : "−"}{formatNumber(loss.percentOfReference, 2)}%</strong>
                    <small>{formatEnergy(loss.energyKwh)}</small>
                  </div>
                ))}
              </div>
            </section>

            <section className="panel monthly-results-panel">
              <header className="results-section-heading">
                <div><span className="eyebrow">GRÁFICOS</span><h2>Catálogo de gráficos</h2></div>
                <small>{hourlyTraceAvailable ? "Traço horário disponível nesta sessão" : "Sem traço horário nesta sessão"}</small>
              </header>
              <label style={{ display: "grid", gap: 4, fontSize: 12, maxWidth: 520, marginBottom: 16 }}>
                <span>Gráfico</span>
                <select
                  className="year-select"
                  value={chartId}
                  onChange={(event) => setChartId(event.target.value)}
                >
                  {listCharts().map((definition) => (
                    <option
                      key={definition.id}
                      value={definition.id}
                      disabled={definition.requiresHourlyTrace && !hourlyTraceAvailable}
                    >
                      {definition.title}
                      {definition.requiresHourlyTrace && !hourlyTraceAvailable
                        ? " — exige o traço horário"
                        : ""}
                    </option>
                  ))}
                </select>
              </label>
              {chartOutcome?.chart ? (
                <ChartView chart={chartOutcome.chart} />
              ) : (
                <p style={{ fontSize: 13, color: "var(--ink-600)", margin: 0 }}>
                  {chartOutcome?.errors[0]?.message ?? "Selecione um gráfico."}
                </p>
              )}
            </section>

            <section className="panel monthly-results-panel">
              <header className="results-section-heading">
                <div><span className="eyebrow">EXPORTAÇÃO HORÁRIA</span><h2>Série hora a hora em CSV</h2></div>
                <small>{HOURLY_EXPORT_COLUMNS.length} colunas · {formatNumber(result.hourlyTrace?.length ?? 0, 0)} linhas</small>
              </header>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 18, alignItems: "flex-end" }}>
                <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
                  <span>Separador de coluna</span>
                  <select
                    className="year-select"
                    value={exportSeparator}
                    onChange={(event) => setExportSeparator(event.target.value as "," | ";")}
                  >
                    <option value=";">Ponto e vírgula (padrão brasileiro)</option>
                    <option value=",">Vírgula</option>
                  </select>
                </label>
                <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
                  <span>Separador decimal</span>
                  <select
                    className="year-select"
                    value={exportDecimal}
                    onChange={(event) => setExportDecimal(event.target.value as "." | ",")}
                  >
                    <option value=",">Vírgula</option>
                    <option value=".">Ponto</option>
                  </select>
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={exportFlags}
                    onChange={(event) => setExportFlags(event.target.checked)}
                  />
                  <span>Incluir marcas de indisponibilidade e limitação</span>
                </label>
                <button
                  className="button"
                  type="button"
                  disabled={!hourlyTraceAvailable}
                  onClick={downloadHourlyCsv}
                >
                  Baixar CSV horário
                </button>
              </div>
              {!hourlyTraceAvailable ? (
                <p style={{ fontSize: 12.5, color: "var(--ink-600)", marginBottom: 0 }}>
                  O traço horário não é gravado junto do projeto — são 8.760 registros e
                  o armazenamento local não comporta. Rode a simulação novamente nesta
                  tela para gerar a série e exportá-la.
                </p>
              ) : null}
              {exportError ? (
                <p style={{ fontSize: 12.5, color: "var(--red)", marginBottom: 0 }}>{exportError}</p>
              ) : null}
            </section>

            <section className="panel monthly-results-panel">
              <header className="results-section-heading">
                <div><span className="eyebrow">REDE CC DE TRAÇÃO</span><h2>Alimentar trólebus, VLT ou metrô</h2></div>
                <small>Conversor CC-CC ligado ao barramento, sem inversor</small>
              </header>
              <DcGridPanel result={result} />
            </section>

            <section className="panel monthly-results-panel">
              <header className="results-section-heading">
                <div>
                  <span className="eyebrow">TRILHA HORÁRIA GUARDADA</span>
                  <h2>Comparar variantes sem recalcular</h2>
                </div>
                <small>
                  {storedTraces.length} de {HOURLY_TRACE_RETENTION_PER_PROJECT} ·
                  {" "}2,48 MB por variante-ano
                </small>
              </header>

              {traceStorageError ? (
                <p className="trace-storage-error">
                  A trilha não está sendo guardada: {traceStorageError} O cálculo não
                  foi afetado, e a comparação entre variantes fica indisponível até o
                  armazenamento local voltar.
                </p>
              ) : null}

              {storedTraces.length ? (
                <ul className="trace-list">
                  {storedTraces.map((entry) => (
                    <li key={entry.variantKey} className="trace-list-item">
                      <div className="trace-list-main">
                        <strong>{entry.label}</strong>
                        <small>
                          {(entry.annualEnergyKwh / 1000).toFixed(1)} MWh/ano ·{" "}
                          {entry.modelVersion}
                        </small>
                        <code>{entry.variantKey.slice(0, 44)}</code>
                      </div>
                      <button
                        type="button"
                        className="button button-text"
                        onClick={() => { void removeStoredTrace(entry.variantKey); }}
                      >
                        Apagar
                      </button>
                    </li>
                  ))}
                </ul>
              ) : traceStorageError ? null : (
                <p className="trace-empty">
                  Nenhuma trilha guardada ainda. Cada simulação concluída guarda a sua
                  automaticamente, e a mais antiga sai quando o teto é atingido.
                </p>
              )}

              {storedTraces.length >= 2 ? (
                <div className="trace-compare-controls">
                  <label className="field">
                    <span>Variante de referência</span>
                    <select value={traceLeftKey} onChange={(event) => setTraceLeftKey(event.target.value)}>
                      <option value="">Selecione…</option>
                      {storedTraces.map((entry) => (
                        <option key={entry.variantKey} value={entry.variantKey}>{entry.label}</option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Variante comparada</span>
                    <select value={traceRightKey} onChange={(event) => setTraceRightKey(event.target.value)}>
                      <option value="">Selecione…</option>
                      {storedTraces.map((entry) => (
                        <option key={entry.variantKey} value={entry.variantKey}>{entry.label}</option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    className="button button-primary"
                    disabled={!traceLeftKey || !traceRightKey || traceLeftKey === traceRightKey}
                    onClick={() => { void runTraceComparison(); }}
                  >
                    Comparar hora a hora
                  </button>
                </div>
              ) : null}

              {traceComparisonErrors.length ? (
                <ul className="trace-issues">
                  {traceComparisonErrors.map((issue) => <li key={issue}>{issue}</li>)}
                </ul>
              ) : null}

              {traceComparison ? (
                <>
                  <div className="trace-table-wrap">
                    <table className="trace-table">
                      <caption>
                        {traceComparison.recordCount} horas pareadas ·{" "}
                        {traceComparison.flagDivergenceHours.length} hora(s) com
                        sinalizador divergente
                      </caption>
                      <thead>
                        <tr>
                          <th scope="col">Estágio</th>
                          <th scope="col">Referência</th>
                          <th scope="col">Comparada</th>
                          <th scope="col">Δ</th>
                          <th scope="col">Δ %</th>
                          <th scope="col">Pior hora</th>
                        </tr>
                      </thead>
                      <tbody>
                        {traceComparison.fields
                          .filter((entry) => Math.abs(entry.deltaTotal) > 1e-9)
                          .sort((left, right) => Math.abs(right.deltaTotal) - Math.abs(left.deltaTotal))
                          .map((entry) => (
                            <tr key={entry.field}>
                              <th scope="row">{entry.field}</th>
                              <td>{entry.leftTotal.toFixed(1)}</td>
                              <td>{entry.rightTotal.toFixed(1)}</td>
                              <td>{entry.deltaTotal > 0 ? "+" : ""}{entry.deltaTotal.toFixed(1)}</td>
                              <td>{entry.deltaPercent > 0 ? "+" : ""}{entry.deltaPercent.toFixed(3)} %</td>
                              <td>h{entry.worstHourIndex} ({entry.worstHourDelta > 0 ? "+" : ""}{entry.worstHourDelta.toFixed(3)})</td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="trace-note">
                    Só os estágios que mudaram aparecem, ordenados pela diferença
                    absoluta. Estágio com delta nulo é ruído na leitura: ele empurraria
                    para baixo exatamente o que você veio ver.
                  </p>
                </>
              ) : null}

              <details className="trace-limitations">
                <summary>O que a trilha guardada NÃO faz ({HOURLY_TRACE_LIMITATIONS.length})</summary>
                <ul>
                  {HOURLY_TRACE_LIMITATIONS.map((limitation) => (
                    <li key={limitation}>{limitation}</li>
                  ))}
                </ul>
              </details>
            </section>

            <section className="result-caveats">
              <div><span aria-hidden="true">i</span><div><strong>Escopo desta versão</strong><p>A transposição usa {TRANSPOSITION_MODEL_VERSION}. A cena orienta todos os campos e trackers e alimenta o Module Layout 1.0 por célula, seção de bypass, full-cell/half-cut, string e MPPT. Ramo reverso, clamp Zener e triagem térmica Rth·P participam quando há dados; a face traseira bifacial por célula, CFD e compartilhamento de MPPT entre campos permanecem limitações declaradas. O ponto de operação usa {OPERATING_POINT_MODEL_VERSION}.</p></div></div>
              <ul>{result.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
            </section>
          </section>
        ) : null}
      </div>
    </>
  );
}
