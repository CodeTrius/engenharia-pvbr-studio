"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadCloudClimateDataset } from "./climate-cloud";
import type { ProjectClimate, ProjectLocation } from "./climate-types";
import {
  SENSITIVITY_PARAMETER_LABELS,
  compareMonthlyReference,
  normalizeEngineeringStudy,
  parseMonthlyReferenceCsv,
  type ComparisonBasis,
  type ComparisonSource,
  type ClimatePxxResult,
  type EngineeringStudy,
  type MonthlyReferenceDataset,
  type MultiYearSimulationResult,
  type ParametricOptimizationResult,
  type SensitivityBatchResult,
  type SensitivityDefinition,
  type SensitivityParameter,
} from "./engineering-lab";
import EngineeringWorker from "./engineering-worker?worker";
import type { EngineeringWorkerRequest, EngineeringWorkerResponse } from "./engineering-worker";
import {
  applyModuleLayoutShadePreset,
  calculateModuleLayout,
  normalizeModuleLayout,
  type ModuleLayoutConfiguration,
} from "./module-layout";
import type { PlantConfiguration } from "./plant";
import type { EconomicsConfiguration } from "./economics.ts";
import {
  mcpEnergyPxxSummaryCsv,
  type McpEnergyPxxResult,
} from "./mcp-energy.ts";
import type { McpLeaveOneYearOutResult } from "./climate-mcp-validation.ts";
import {
  calculateProtectionStudy,
  normalizeProtectionConfiguration,
  type ProtectionConfiguration,
} from "./protection";
import type { NearShadingSceneConfiguration } from "./shading";
import {
  generateDemonstrationClimate,
  parseWeatherCsv,
  resolveClimateSite,
  type ClimateDataset,
  type SimulationConfiguration,
  type SimulationResult,
} from "./simulation";
import type { ElectricalConfiguration } from "./electrical";
import {
  PARITY_STAGE_METADATA,
  parseHourlyReferenceCsv,
  type HourlyReferenceDataset,
  type HourlyTimestampConvention,
} from "./parity";
import {
  PUBLIC_PARITY_SUITE_VERSION,
  parsePublicParityManifestJson,
  type PublicParityCaseManifest,
} from "./public-parity";
import {
  governanceAction,
  loadGovernanceOverview,
  uploadGovernanceAttachment,
  type ApprovalDecision,
  type AttachmentCategory,
  type GovernanceOverview,
  type ProjectAccessRole,
} from "./governance";

export type EngineeringTab = "overview" | "validation" | "batch" | "layout" | "protection" | "collaboration" | "bankable";
type EngineeringWorkerRequestWithoutId =
  EngineeringWorkerRequest extends infer Request
    ? Request extends { id: string }
      ? Omit<Request, "id">
      : never
    : never;

export type EngineeringLabProject = {
  id: string;
  name: string;
  city: string;
  state: string;
  variant: string;
  location?: ProjectLocation;
  climate?: ProjectClimate;
  system?: ElectricalConfiguration;
  plantConfiguration?: PlantConfiguration;
  simulationConfiguration?: SimulationConfiguration;
  sceneConfiguration?: NearShadingSceneConfiguration;
  simulation?: SimulationResult;
  engineeringStudy?: EngineeringStudy;
};

type EngineeringLabStudioProps = {
  project: EngineeringLabProject;
  onBack: () => void;
  onReviewSimulation: () => void;
  onSave: (study: EngineeringStudy) => void;
  initialTab?: EngineeringTab;
};

type CollaborationComment = {
  id: string;
  author_email: string;
  body: string;
  status: "open" | "resolved";
  created_at: number;
};

const MONTHS = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const number = (value: number, digits = 1) => value.toLocaleString("pt-BR", { minimumFractionDigits: digits, maximumFractionDigits: digits });

function statusLabel(status: "within-tolerance" | "attention" | "outside-tolerance") {
  if (status === "within-tolerance") return "Dentro da tolerância";
  if (status === "attention") return "Revisar premissas";
  return "Fora da tolerância";
}

export default function EngineeringLabStudio({ project, onBack, onReviewSimulation, onSave, initialTab = "overview" }: EngineeringLabStudioProps) {
  const [tab, setTab] = useState<EngineeringTab>(initialTab);
  const [study, setStudy] = useState(() => normalizeEngineeringStudy(project.engineeringStudy));
  const [savedFingerprint, setSavedFingerprint] = useState(() => JSON.stringify(normalizeEngineeringStudy(project.engineeringStudy)));
  const [reference, setReference] = useState<MonthlyReferenceDataset | null>(null);
  const [hourlyReference, setHourlyReference] = useState<HourlyReferenceDataset | null>(null);
  const [publicManifest, setPublicManifest] = useState<PublicParityCaseManifest | null>(null);
  const [manifestFileState, setManifestFileState] = useState<{ name: string; error: string | null } | null>(null);
  const [validationResolution, setValidationResolution] = useState<"monthly" | "hourly">("hourly");
  const [timestampConvention, setTimestampConvention] = useState<HourlyTimestampConvention>("interval-end");
  const [referenceSource, setReferenceSource] = useState<ComparisonSource>("pvsyst");
  const [referenceBasis, setReferenceBasis] = useState<ComparisonBasis>("pv-generation");
  const [fileState, setFileState] = useState<{ name: string; error: string | null } | null>(null);
  const [dataset, setDataset] = useState<ClimateDataset | null>(null);
  const [datasetState, setDatasetState] = useState<"loading" | "ready" | "missing" | "error">("loading");
  const [workerState, setWorkerState] = useState<"idle" | "running" | "error">("idle");
  const [workerError, setWorkerError] = useState<string | null>(null);
  const [comments, setComments] = useState<CollaborationComment[]>([]);
  const [commentDraft, setCommentDraft] = useState("");
  const [collaborationState, setCollaborationState] = useState<"loading" | "ready" | "unavailable" | "saving">("loading");
  const [collaborationPermission, setCollaborationPermission] = useState<string | null>(null);
  const [governance, setGovernance] = useState<GovernanceOverview | null>(null);
  const [governanceBusy, setGovernanceBusy] = useState(false);
  const [governanceMessage, setGovernanceMessage] = useState<string | null>(null);
  const [organizationName, setOrganizationName] = useState("");
  const [selectedOrganizationId, setSelectedOrganizationId] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"admin" | "engineer" | "reviewer" | "viewer">("engineer");
  const [acceptanceToken, setAcceptanceToken] = useState("");
  const [issuedInviteToken, setIssuedInviteToken] = useState("");
  const [shareEmail, setShareEmail] = useState("");
  const [shareRole, setShareRole] = useState<ProjectAccessRole>("editor");
  const [reviewDecision, setReviewDecision] = useState<ApprovalDecision>("approved");
  const [reviewNote, setReviewNote] = useState("");
  const [reviewEvidenceUrl, setReviewEvidenceUrl] = useState("");
  const [attachmentCategory, setAttachmentCategory] = useState<AttachmentCategory>("evidence");
  const [retentionDays, setRetentionDays] = useState(3650);
  const [legalHold, setLegalHold] = useState(false);
  const workerRef = useRef<Worker | null>(null);
  const requestIdRef = useRef(0);
  const [sensitivity, setSensitivity] = useState<SensitivityDefinition>({ parameter: "soiling", minimum: 0, maximum: 6, steps: 5 });
  const [optimizationDimensions, setOptimizationDimensions] = useState<SensitivityDefinition[]>([
    { parameter: "soiling", minimum: 0, maximum: 6, steps: 3 },
    { parameter: "mismatch", minimum: 0, maximum: 4, steps: 3 },
  ]);
  /**
   * Premissas econômicas do otimizador.
   *
   * Ligadas por interruptor, e desligadas por padrão. Com elas, o objetivo da
   * grade deixa de ser energia e passa a ser VPL — o motor calcula VPL e LCOE
   * por cenário e ordena pelo maior VPL. Sem elas, nada de econômico aparece,
   * em vez de um número calculado sobre premissas que ninguém escolheu.
   */
  const [optimizationEconomicsEnabled, setOptimizationEconomicsEnabled] =
    useState(false);
  const [optimizationEconomics, setOptimizationEconomics] =
    useState<EconomicsConfiguration>({
      capexBasePerWp: 2.5,
      capexInverterPerW: 0.3,
      capexLandPerSqm: 50,
      opexPerKwpYear: 40,
      energyTariff: 0.65,
      discountRatePercent: 12,
      projectLifetimeYears: 25,
    });
  const [multiYearYears, setMultiYearYears] = useState(5);
  const [multiYearDatasets, setMultiYearDatasets] = useState<ClimateDataset[]>([]);
  const [multiYearFilesMessage, setMultiYearFilesMessage] = useState<string | null>(null);
  const [degradation, setDegradation] = useState(0.5);
  const [mismatchGrowth, setMismatchGrowth] = useState(0.05);
  const subarrays = project.plantConfiguration?.subarrays ?? [];
  const [selectedSubarrayId, setSelectedSubarrayId] = useState(subarrays[0]?.id ?? "");
  const selectedSubarray = subarrays.find((subarray) => subarray.id === selectedSubarrayId) ?? subarrays[0];
  const electrical = selectedSubarray?.electrical ?? project.system;
  const initialLayout = useMemo(() => {
    if (!selectedSubarray || !electrical) return null;
    return normalizeModuleLayout(study.moduleLayouts[selectedSubarray.id], selectedSubarray.id, electrical);
  }, [selectedSubarray, electrical, study.moduleLayouts]);
  const [layout, setLayout] = useState<ModuleLayoutConfiguration | null>(initialLayout);
  const [selectedStringId, setSelectedStringId] = useState(initialLayout?.strings[0]?.id ?? "");
  const initialProtection = useMemo(() =>
    electrical
      ? normalizeProtectionConfiguration(study.protections[selectedSubarrayId], electrical)
      : null,
  [electrical, selectedSubarrayId, study.protections]);
  const [protection, setProtection] = useState<ProtectionConfiguration | null>(initialProtection);
  const dirty = JSON.stringify(study) !== savedFingerprint;

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) setDatasetState("loading");
    });
    const load = async () => {
      try {
        if (project.climate?.cloudDatasetStored && project.climate.checksum) {
          const stored = await loadCloudClimateDataset(project.id, project.climate.checksum);
          if (cancelled) return;
          if (stored) {
            setDataset(stored);
            setDatasetState("ready");
            return;
          }
        }
        if (project.simulation?.climateSource === "demo") {
          const fallback = generateDemonstrationClimate(resolveClimateSite(project.city, project.state));
          if (cancelled) return;
          setDataset(fallback);
          setDatasetState("ready");
          return;
        }
        if (!cancelled) setDatasetState("missing");
      } catch {
        if (!cancelled) setDatasetState("error");
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [project.climate, project.city, project.id, project.simulation?.climateSource, project.state]);

  useEffect(() => () => workerRef.current?.terminate(), []);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/collaboration?projectId=${encodeURIComponent(project.id)}`, {
      headers: { Accept: "application/json" },
      cache: "no-store",
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("unavailable");
        return response.json() as Promise<{ comments?: CollaborationComment[]; permission?: string }>;
      })
      .then((payload) => {
        if (cancelled) return;
        setComments(payload.comments ?? []);
        setCollaborationPermission(payload.permission ?? null);
        setCollaborationState("ready");
      })
      .catch(() => {
        if (!cancelled) setCollaborationState("unavailable");
      });
    return () => { cancelled = true; };
  }, [project.id]);

  const refreshGovernance = useCallback(async () => {
    const payload = await loadGovernanceOverview(project.id);
    setGovernance(payload);
    if (payload && !selectedOrganizationId && payload.organizations[0]) {
      setSelectedOrganizationId(payload.organizations[0].id);
    }
    return payload;
  }, [project.id, selectedOrganizationId]);

  useEffect(() => {
    let cancelled = false;
    void loadGovernanceOverview(project.id)
      .then((payload) => {
        if (cancelled) return;
        setGovernance(payload);
        if (payload?.organizations[0]) setSelectedOrganizationId((current) => current || payload.organizations[0].id);
      })
      .catch(() => {
        if (!cancelled) setGovernance(null);
      });
    return () => { cancelled = true; };
  }, [project.id]);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (!selectedSubarray || !electrical || !initialLayout) {
        setLayout(null);
        setProtection(null);
        return;
      }
      setLayout(initialLayout);
      setSelectedStringId(initialLayout.strings[0]?.id ?? "");
      setProtection(initialProtection);
    });
    return () => { cancelled = true; };
  }, [electrical, initialLayout, initialProtection, selectedSubarray]);

  const updateStudy = (updater: (current: EngineeringStudy) => EngineeringStudy) =>
    setStudy((current) => ({ ...updater(current), updatedAt: new Date().toISOString() }));

  const save = () => {
    onSave(study);
    setSavedFingerprint(JSON.stringify(study));
  };

  const importReference = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      setFileState({ name: file.name, error: "O arquivo ultrapassa 15 MB." });
      return;
    }
    const text = await file.text();
    if (validationResolution === "hourly") {
      const parsed = parseHourlyReferenceCsv(text, {
        source: referenceSource,
        label: file.name,
        basis: referenceBasis,
        timestampConvention,
      });
      if (!parsed.dataset) {
        setFileState({ name: file.name, error: parsed.errors[0] ?? "Arquivo horário inválido." });
        return;
      }
      setHourlyReference(parsed.dataset);
      setPublicManifest(null);
      setManifestFileState(null);
      setReference(null);
      setFileState({ name: file.name, error: null });
      return;
    }
    const parsed = parseMonthlyReferenceCsv(text, {
      source: referenceSource,
      label: file.name,
      basis: referenceBasis,
    });
    if (!parsed.dataset) {
      setFileState({ name: file.name, error: parsed.errors[0] ?? "Arquivo inválido." });
      return;
    }
    setReference(parsed.dataset);
    setHourlyReference(null);
    setPublicManifest(null);
    setManifestFileState(null);
    setFileState({ name: file.name, error: null });
  };

  const importPublicManifest = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 1024 * 1024) {
      setManifestFileState({ name: file.name, error: "O manifesto ultrapassa 1 MB." });
      return;
    }
    const parsed = parsePublicParityManifestJson(await file.text());
    if (!parsed.manifest) {
      setPublicManifest(null);
      setManifestFileState({
        name: file.name,
        error: parsed.errors.join(" ") || "Manifesto público inválido.",
      });
      return;
    }
    setPublicManifest(parsed.manifest);
    setManifestFileState({ name: file.name, error: null });
  };

  const runComparison = () => {
    if (validationResolution === "hourly") {
      const shared = sharedWorkerInput();
      if (!hourlyReference || !shared) return;
      startWorker(
        publicManifest
          ? { kind: "public-parity", ...shared, reference: hourlyReference, manifest: publicManifest }
          : { kind: "hourly-parity", ...shared, reference: hourlyReference },
      );
      return;
    }
    if (!reference || !project.simulation) return;
    const comparison = compareMonthlyReference(project.simulation, reference);
    updateStudy((current) => ({ ...current, comparisons: [...current.comparisons, comparison].slice(-12) }));
  };

  const startWorker = (request: EngineeringWorkerRequestWithoutId) => {
    workerRef.current?.terminate();
    const worker = new EngineeringWorker();
    workerRef.current = worker;
    const id = `engineering-${Date.now()}-${++requestIdRef.current}`;
    setWorkerState("running");
    setWorkerError(null);
    worker.onmessage = (event: MessageEvent<EngineeringWorkerResponse>) => {
      if (event.data.id !== id) return;
      worker.terminate();
      workerRef.current = null;
      if (!event.data.ok) {
        setWorkerState("error");
        setWorkerError(event.data.error);
        return;
      }
      const payload = event.data;
      updateStudy((current) => {
        if (payload.kind === "sensitivity") {
          return { ...current, lastSensitivity: payload.result };
        }
        if (payload.kind === "multi-year") {
          return { ...current, lastMultiYear: payload.result };
        }
        if (payload.kind === "climate-pxx") {
          return { ...current, lastClimatePxx: payload.result };
        }
        if (payload.kind === "optimization") {
          return { ...current, lastOptimization: payload.result };
        }
        if (payload.kind === "mcp-leave-one-out") {
          return { ...current, lastMcpLoy: payload.result };
        }
        if (payload.kind === "mcp-energy-pxx") {
          return { ...current, lastMcpEnergyPxx: payload.result };
        }
        if (payload.kind === "public-parity") {
          return {
            ...current,
            publicParityRuns: [...current.publicParityRuns, payload.result].slice(-12),
          };
        }
        return {
          ...current,
          hourlyComparisons: [...current.hourlyComparisons, payload.result].slice(-12),
        };
      });
      setWorkerState("idle");
    };
    worker.onerror = () => {
      worker.terminate();
      workerRef.current = null;
      setWorkerState("error");
      setWorkerError("O worker de engenharia foi interrompido.");
    };
    worker.postMessage({ ...request, id } as EngineeringWorkerRequest);
  };

  const sharedWorkerInput = () => {
    if (!dataset || !project.system || !project.simulationConfiguration) return null;
    return {
      dataset,
      electrical: project.system,
      configuration: project.simulationConfiguration,
      scene: project.sceneConfiguration,
      plant: project.plantConfiguration,
      moduleLayouts: study.moduleLayouts,
    };
  };

  const runSensitivity = () => {
    const shared = sharedWorkerInput();
    if (!shared) return;
    startWorker({
      kind: "sensitivity",
      ...shared,
      definition: sensitivity,
      ...(referenceSource === "measured" && reference ? { calibrationReference: reference } : {}),
    });
  };

  const runOptimization = () => {
    const shared = sharedWorkerInput();
    if (!shared) return;
    startWorker({
      kind: "optimization",
      ...shared,
      definition: {
        dimensions: optimizationDimensions,
        maximumScenarios: 36,
        ...(optimizationEconomicsEnabled
          ? { economics: optimizationEconomics }
          : {}),
      },
      ...(hourlyReference ? { reference: hourlyReference } : {}),
    });
  };

  const cancelWorker = () => {
    workerRef.current?.terminate();
    workerRef.current = null;
    setWorkerState("idle");
    setWorkerError("Execução cancelada sem alterar o estudo salvo.");
  };

  const runMultiYear = () => {
    const shared = sharedWorkerInput();
    if (!shared) return;
    startWorker({
      kind: "multi-year",
      ...shared,
      datasets: multiYearDatasets.length ? multiYearDatasets : [shared.dataset],
      years: multiYearYears,
      annualDegradationPercent: degradation,
      annualMismatchGrowthPercent: mismatchGrowth,
    });
  };

  const applyLayoutPreset = (preset: "clear" | "bottom-substring" | "one-module" | "row-edge") => {
    if (!layout) return;
    setLayout(applyModuleLayoutShadePreset(layout, preset));
  };

  const toggleSubstring = (moduleId: string, substringIndex: number) => {
    if (!layout) return;
    setLayout({
      ...layout,
      strings: layout.strings.map((string) =>
        string.id !== selectedStringId
          ? string
          : {
              ...string,
              modules: string.modules.map((module) =>
                module.id !== moduleId
                  ? module
                  : {
                      ...module,
                      substringIrradianceFactors: module.substringIrradianceFactors.map((factor, index) =>
                        index === substringIndex ? (factor < 0.5 ? 1 : 0.15) : factor,
                      ),
                    },
              ),
            },
      ),
    });
  };

  const runLayout = () => {
    if (!layout || !electrical || !selectedSubarray) return;
    const result = calculateModuleLayout(layout, electrical);
    updateStudy((current) => ({
      ...current,
      moduleLayouts: { ...current.moduleLayouts, [selectedSubarray.id]: layout },
      moduleLayoutResults: { ...current.moduleLayoutResults, [selectedSubarray.id]: result },
    }));
  };

  const runProtection = () => {
    if (!protection || !electrical || !selectedSubarray) return;
    const result = calculateProtectionStudy(electrical, protection);
    updateStudy((current) => ({
      ...current,
      protections: { ...current.protections, [selectedSubarray.id]: protection },
      protectionResults: { ...current.protectionResults, [selectedSubarray.id]: result },
    }));
  };

  const addComment = async () => {
    const body = commentDraft.trim();
    if (!body || body.length > 4000) return;
    setCollaborationState("saving");
    try {
      const response = await fetch("/api/collaboration", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, body }),
      });
      if (!response.ok) throw new Error("unavailable");
      const payload = (await response.json()) as { id: string; createdAt: number };
      setComments((current) => [
        ...current,
        { id: payload.id, author_email: "Você", body, status: "open", created_at: payload.createdAt },
      ]);
      setCommentDraft("");
      setCollaborationState("ready");
    } catch {
      setCollaborationState("unavailable");
    }
  };

  const runClimatePxx = () => {
    const shared = sharedWorkerInput();
    if (!shared) return;
    startWorker({
      kind: "climate-pxx",
      ...shared,
      datasets: multiYearDatasets,
    });
  };


  const [loyStationDatasets, setLoyStationDatasets] = useState<ClimateDataset[]>([]);
  const [loyReferenceDatasets, setLoyReferenceDatasets] = useState<ClimateDataset[]>([]);
  /**
   * Mensagem desta seção. Substitui os `alert()` que estavam aqui: um modal do
   * navegador não cabe num painel técnico, não é lido por leitor de tela junto
   * do controle que o disparou, e não sobrevive a teste.
   */
  const [mcpMessage, setMcpMessage] = useState<string | null>(null);

  /** Importa séries anuais e diz o que ACEITOU, não só o que tentou. */
  const importMcpDatasets = async (
    files: FileList | null,
    apply: (datasets: ClimateDataset[]) => void,
    label: string,
  ) => {
    if (!files?.length) return;
    const site = resolveClimateSite(project.city, project.state);
    const accepted: ClimateDataset[] = [];
    const rejected: string[] = [];
    for (const file of Array.from(files).slice(0, 30)) {
      if (file.size > 12 * 1024 * 1024) {
        rejected.push(`${file.name}: excede 12 MB`);
        continue;
      }
      const parsed = parseWeatherCsv(await file.text(), file.name, site);
      if (parsed.dataset && parsed.errors.length === 0) accepted.push(parsed.dataset);
      // A recusa vai nomeada. Descartar em silêncio faria o projetista
      // acreditar que subiu dez anos quando subiram sete.
      else rejected.push(`${file.name}: ${parsed.errors[0] ?? "série inválida"}`);
    }
    apply(accepted);
    setMcpMessage(
      `${label}: ${accepted.length} série(s) aceita(s)` +
        (rejected.length > 0 ? ` · ${rejected.length} recusada(s) — ${rejected[0]}` : ""),
    );
  };

  const importLoyStationFiles = (files: FileList | null) =>
    importMcpDatasets(files, setLoyStationDatasets, "Estação");

  const importLoyReferenceFiles = (files: FileList | null) =>
    importMcpDatasets(files, setLoyReferenceDatasets, "Referência");

  /** Anos com estação E referência: só esses podem virar dobra de validação. */
  const loyPairs = useMemo(
    () =>
      loyStationDatasets.flatMap((station) => {
        const reference = loyReferenceDatasets.find(
          (candidate) => candidate.year === station.year,
        );
        return reference ? [{ station, reference }] : [];
      }),
    [loyStationDatasets, loyReferenceDatasets],
  );

  const runLoyValidation = () => {
    if (loyPairs.length < 3) {
      setMcpMessage(
        `São necessários ao menos 3 anos simultâneos de estação e referência; há ${loyPairs.length}.`,
      );
      return;
    }
    setMcpMessage(null);
    startWorker({
      kind: "mcp-leave-one-out",
      pairs: loyPairs,
    });
  };

  const importMcpEnergyJson = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    const shared = sharedWorkerInput();
    if (!shared) {
      setMcpMessage(
        "Faltam clima, sistema ou configuração de simulação para rodar o PXX de energia.",
      );
      return;
    }
    try {
      const mcp = JSON.parse(await file.text());
      // Checagem mínima de forma antes de mandar ao worker: um JSON qualquer
      // atravessaria e falharia lá dentro com mensagem que não ajuda.
      if (!mcp?.adjustedYears || !mcp?.concurrentYear) {
        setMcpMessage(
          `${file.name} não é um resultado de MCP de longo prazo: faltam adjustedYears e concurrentYear.`,
        );
        return;
      }
      setMcpMessage(null);
      startWorker({ kind: "mcp-energy-pxx", ...shared, mcp });
    } catch (error) {
      setMcpMessage(
        `Não foi possível ler ${file.name}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  };

  const downloadMcpEnergyCsv = () => {
    if (!study.lastMcpEnergyPxx) return;
    const csv = mcpEnergyPxxSummaryCsv(study.lastMcpEnergyPxx);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "mcp-energy-pxx-summary.csv";
    anchor.click();
    // Sem revogar, cada download deixa o blob preso na memória da aba.
    URL.revokeObjectURL(url);
  };

  const importMultiYearClimate = async (files: FileList | null) => {
    if (!files?.length) return;
    const site = resolveClimateSite(project.city, project.state);
    const accepted: ClimateDataset[] = [];
    const rejected: string[] = [];
    for (const file of Array.from(files).slice(0, 30)) {
      if (file.size > 12 * 1024 * 1024) {
        rejected.push(`${file.name}: excede 12 MB`);
        continue;
      }
      const parsed = parseWeatherCsv(await file.text(), file.name, site);
      if (parsed.dataset && parsed.errors.length === 0) accepted.push(parsed.dataset);
      else rejected.push(`${file.name}: ${parsed.errors[0] ?? "serie invalida"}`);
    }
    const unique = [...new Map(accepted.map((item) => [item.checksum, item])).values()];
    setMultiYearDatasets(unique);
    setMultiYearFilesMessage(
      `${unique.length} serie(s) anual(is) pronta(s)` +
        (rejected.length ? `; ${rejected.length} rejeitada(s): ${rejected.join(" | ")}` : "."),
    );
  };

  const resolveComment = async (commentId: string, resolved: boolean) => {
    setCollaborationState("saving");
    try {
      const response = await fetch("/api/collaboration", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, commentId, resolved }),
      });
      if (!response.ok) throw new Error("unavailable");
      setComments((current) => current.map((comment) => comment.id === commentId
        ? { ...comment, status: resolved ? "resolved" : "open" }
        : comment));
      setCollaborationState("ready");
    } catch {
      setCollaborationState("unavailable");
    }
  };

  const runGovernanceAction = async (
    action: () => Promise<unknown>,
    successMessage: string,
  ) => {
    setGovernanceBusy(true);
    setGovernanceMessage(null);
    try {
      await action();
      await refreshGovernance();
      setGovernanceMessage(successMessage);
      return true;
    } catch (error) {
      setGovernanceMessage(error instanceof Error ? error.message : "A operação de governança falhou.");
      return false;
    } finally {
      setGovernanceBusy(false);
    }
  };

  const createOrganization = async () => {
    const name = organizationName.trim();
    if (!name) return;
    let createdId = "";
    const ok = await runGovernanceAction(async () => {
      const payload = await governanceAction<{ organization: { id: string } }>({ action: "create-organization", name });
      createdId = payload.organization.id;
    }, "Organização criada e vinculada à sua conta.");
    if (ok) {
      setOrganizationName("");
      if (createdId) setSelectedOrganizationId(createdId);
    }
  };

  const inviteMember = async () => {
    if (!selectedOrganizationId || !inviteEmail.trim()) return;
    let token = "";
    const ok = await runGovernanceAction(async () => {
      const payload = await governanceAction<{ acceptanceToken: string }>({
        action: "invite-member",
        organizationId: selectedOrganizationId,
        email: inviteEmail,
        role: inviteRole,
        expiresInDays: 7,
      });
      token = payload.acceptanceToken;
    }, "Convite criado. Envie o token por um canal seguro; o sistema não envia e-mail automaticamente.");
    if (ok) {
      setIssuedInviteToken(token);
      setInviteEmail("");
    }
  };

  const acceptInvite = async () => {
    if (!acceptanceToken.trim()) return;
    const ok = await runGovernanceAction(
      () => governanceAction({ action: "accept-invite", token: acceptanceToken }),
      "Convite aceito; a organização já está disponível.",
    );
    if (ok) setAcceptanceToken("");
  };

  const shareProject = async () => {
    if (!selectedOrganizationId || !shareEmail.trim()) return;
    const ok = await runGovernanceAction(
      () => governanceAction({ action: "grant-project-access", projectId: project.id, organizationId: selectedOrganizationId, email: shareEmail, role: shareRole }),
      "Acesso ao projeto atualizado.",
    );
    if (ok) setShareEmail("");
  };

  const submitReview = async () => {
    if (!governance?.projectRevision || !reviewNote.trim()) return;
    const ok = await runGovernanceAction(
      () => governanceAction({
        action: "review-project", projectId: project.id,
        projectRevision: governance.projectRevision, decision: reviewDecision,
        note: reviewNote, evidenceUrl: reviewEvidenceUrl,
      }),
      "Decisão registrada contra a revisão imutável do projeto.",
    );
    if (ok) {
      setReviewNote("");
      setReviewEvidenceUrl("");
    }
  };

  const uploadAttachment = async (file: File | undefined) => {
    if (!file || !governance?.projectRevision) return;
    const ok = await runGovernanceAction(
      () => uploadGovernanceAttachment(project.id, governance.projectRevision!, attachmentCategory, file),
      "Anexo preservado no R2 com checksum e revisão de origem.",
    );
    if (!ok) return;
  };

  const saveRetention = async () => {
    if (!selectedOrganizationId) return;
    await runGovernanceAction(
      () => governanceAction({
        action: "set-retention", organizationId: selectedOrganizationId,
        revisionRetentionDays: retentionDays, attachmentRetentionDays: retentionDays,
        deletedProjectRetentionDays: retentionDays, legalHold,
      }),
      "Política de retenção registrada. A execução periódica depende da operação do ambiente.",
    );
  };

  const lastComparison = study.comparisons[study.comparisons.length - 1];
  const lastHourlyComparison = study.hourlyComparisons[study.hourlyComparisons.length - 1];
  const lastPublicParity = study.publicParityRuns[study.publicParityRuns.length - 1];
  const lastHourlyPrimary = lastHourlyComparison?.stages.find((stage) => stage.stage === lastHourlyComparison.primaryStage);
  const sensitivityResult = study.lastSensitivity;
  const optimizationResult = study.lastOptimization;
  const multiYearResult = study.lastMultiYear;
  const layoutResult = selectedSubarray ? study.moduleLayoutResults[selectedSubarray.id] : undefined;
  const protectionResult = selectedSubarray ? study.protectionResults[selectedSubarray.id] : undefined;
  const selectedString = layout?.strings.find((string) => string.id === selectedStringId) ?? layout?.strings[0];
  const prerequisitesReady = Boolean(dataset && project.system && project.simulationConfiguration);
  const selectedOrganization = governance?.organizations.find((organization) => organization.id === selectedOrganizationId) ?? governance?.organizations[0];
  const organizationMembers = governance?.members.filter((member) => member.organizationId === selectedOrganization?.id) ?? [];
  const canManageOrganization = selectedOrganization?.role === "owner" || selectedOrganization?.role === "admin";
  const canReviewProject = governance?.permission === "reviewer";

  return (
    <div className="engineering-studio">
      <header className="engineering-topbar">
        <button className="button button-secondary" type="button" onClick={onBack}>← Projeto</button>
        <div>
          <span>FASE 17 · VALIDAÇÃO E ENGENHARIA</span>
          <strong>{project.name}</strong>
          <small>{project.variant} · laboratório rastreável</small>
        </div>
        <div className="engineering-topbar-actions">
          <span className={dirty ? "engineering-dirty" : "engineering-saved"}>{dirty ? "Alterações pendentes" : "Salvo"}</span>
          <button className="button button-primary" type="button" disabled={!dirty} onClick={save}>Salvar laboratório</button>
        </div>
      </header>

      <section className="engineering-hero">
        <div>
          <span className="engineering-eyebrow">EVIDÊNCIA ANTES DE EQUIVALÊNCIA</span>
          <h1>Laboratório de validação</h1>
          <p>Compara PVBR, medições e projetos PVsyst; executa sensibilidades horárias reais, degradação plurianual, Module Layout I-V e triagem de proteção.</p>
        </div>
        <div className="engineering-hero-kpis">
          <div><span>Casos públicos</span><strong>{study.publicParityRuns.length}</strong><small>suíte P0 versionada</small></div>
          <div><span>Clima horário</span><strong>{datasetState === "ready" ? "8.760" : "—"}</strong><small>{datasetState === "ready" ? "pronto para batch" : "salve a série na nuvem"}</small></div>
          <div><span>Module Layout</span><strong>{Object.keys(study.moduleLayoutResults).length}/{Math.max(1, subarrays.length)}</strong><small>campos analisados</small></div>
        </div>
      </section>

      <nav className="engineering-tabs" aria-label="Áreas do laboratório">
        {([
          ["overview", "Visão geral"],
          ["validation", "Medição e PVsyst"],
          ["batch", "Batch e plurianual"],
          ["layout", "Module Layout"],
          ["protection", "Proteções"],
          ["collaboration", "Colaboração"],
          ["bankable", "Clima Bancável"],
        ] as Array<[EngineeringTab, string]>).map(([id, label]) => (
          <button key={id} type="button" className={tab === id ? "engineering-tab engineering-tab-active" : "engineering-tab"} aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>
        ))}
      </nav>

      {tab === "overview" && (
        <main className="engineering-overview">
          <section className="engineering-readiness-grid">
            <article className={project.simulation ? "engineering-readiness engineering-ready" : "engineering-readiness engineering-blocked"}>
              <span>01</span><div><strong>Referência PVBR</strong><p>{project.simulation ? `${number(project.simulation.annualEnergyMwh)} MWh/ano · motor ${project.simulation.modelVersion}` : "Execute a simulação anual antes de validar."}</p></div>
            </article>
            <article className={study.publicParityRuns.some((result) => result.claimEligible) ? "engineering-readiness engineering-ready" : "engineering-readiness"}>
              <span>02</span><div><strong>Suíte pública PVsyst</strong><p>{study.publicParityRuns.length ? `${study.publicParityRuns.length} execução(ões); ${study.publicParityRuns.filter((result) => result.claimEligible).length} caso(s) elegível(is).` : "Importe CSV e manifesto congelado para executar as portas P0."}</p></div>
            </article>
            <article className={study.lastSensitivity ? "engineering-readiness engineering-ready" : "engineering-readiness"}>
              <span>03</span><div><strong>Sensibilidade real</strong><p>{study.lastSensitivity ? `${study.lastSensitivity.scenarios.length} cenários horários para ${SENSITIVITY_PARAMETER_LABELS[study.lastSensitivity.parameter].label}.` : "Varia um parâmetro e recalcula as 8.760 horas em worker."}</p></div>
            </article>
            <article className={study.lastMultiYear ? "engineering-readiness engineering-ready" : "engineering-readiness"}>
              <span>04</span><div><strong>Clima e plurianual</strong><p>{study.lastClimatePxx ? `PXX com ${study.lastClimatePxx.sampleCount} anos · evidência ${study.lastClimatePxx.evidenceLevel}.` : study.lastMultiYear ? `${study.lastMultiYear.years} anos · ${number(study.lastMultiYear.lifetimeEnergyMwh)} MWh acumulados.` : "Separa a distribuição climática do envelhecimento físico."}</p></div>
            </article>
            <article className={Object.keys(study.moduleLayoutResults).length ? "engineering-readiness engineering-ready" : "engineering-readiness"}>
              <span>05</span><div><strong>Module Layout</strong><p>Curvas I-V por célula e seção de bypass, full-cell/half-cut, interconexão I2R, strings e MPPT. A cena fornece máscara automática para todos os campos, inclusive trackers, bifaciais e terreno.</p></div>
            </article>
            <article className={Object.keys(study.protectionResults).length ? "engineering-readiness engineering-ready" : "engineering-readiness"}>
              <span>06</span><div><strong>Proteção e seletividade</strong><p>Triagem CC/AC, capacidade de interrupção, DPS e curvas tempo-corrente.</p></div>
            </article>
          </section>
          <aside className="engineering-boundaries">
            <span>FRONTEIRA HONESTA</span>
            <h2>O que esta fase não chama de pronto</h2>
            <ul>
              <li>Banco “certificado” exige evidência do Inmetro/fabricante, validade, revisão humana e atualização contínua.</li>
              <li>Module Layout 1.0 cobre a face frontal por célula, half-cut, diodos compartilhados, Zener e triagem concentrada de hot-spot; a distribuição traseira bifacial por célula e a temperatura CFD continuam fora do escopo.</li>
              <li>Colaboração corporativa exige organizações, permissões granulares, comentários e política de backup no servidor.</li>
              <li>A suíte pública autoriza somente alegações por caso e revisão; nunca converte casos isolados em equivalência global.</li>
            </ul>
          </aside>
        </main>
      )}

      {tab === "validation" && (
        <main className="engineering-panel-grid">
          <section className="engineering-card">
            <span className="engineering-card-index">PARIDADE POR ESTÁGIO</span>
            <h2>Importar referência</h2>
            <p>Compare 8.760 horas de PVsyst ou medição com cada estágio físico. A reconciliação mensal permanece disponível para arquivos resumidos.</p>
            <div className="engineering-choice-row">
              <button type="button" aria-pressed={validationResolution === "hourly"} className={validationResolution === "hourly" ? "engineering-choice engineering-choice-active" : "engineering-choice"} onClick={() => { setValidationResolution("hourly"); setReference(null); setFileState(null); }}><strong>Horária por estágio</strong><small>GHI → POA → DC → AC → rede</small></button>
              <button type="button" aria-pressed={validationResolution === "monthly"} className={validationResolution === "monthly" ? "engineering-choice engineering-choice-active" : "engineering-choice"} onClick={() => { setValidationResolution("monthly"); setHourlyReference(null); setPublicManifest(null); setManifestFileState(null); setFileState(null); }}><strong>Mensal resumida</strong><small>12 meses · energia, GHI, POA e PR</small></button>
            </div>
            <div className="engineering-choice-row">
              <button type="button" aria-pressed={referenceSource === "pvsyst"} className={referenceSource === "pvsyst" ? "engineering-choice engineering-choice-active" : "engineering-choice"} onClick={() => { setReferenceSource("pvsyst"); setHourlyReference(null); setPublicManifest(null); setManifestFileState(null); }}><strong>PVsyst</strong><small>Tolerância inicial 2%</small></button>
              <button type="button" aria-pressed={referenceSource === "measured"} className={referenceSource === "measured" ? "engineering-choice engineering-choice-active" : "engineering-choice"} onClick={() => { setReferenceSource("measured"); setHourlyReference(null); setPublicManifest(null); setManifestFileState(null); }}><strong>Medição</strong><small>Tolerância inicial 8%</small></button>
            </div>
            <label className="engineering-field"><span>Grandeza comparada</span><select value={referenceBasis} onChange={(event) => { setReferenceBasis(event.target.value as ComparisonBasis); setHourlyReference(null); setPublicManifest(null); setManifestFileState(null); setFileState(null); }}><option value="pv-generation">Geração FV AC</option><option value="net-grid">Saldo líquido da rede</option><option value="export">Exportação para rede</option></select></label>
            {validationResolution === "hourly" && <label className="engineering-field"><span>Timestamp do arquivo representa</span><select value={timestampConvention} onChange={(event) => { setTimestampConvention(event.target.value as HourlyTimestampConvention); setHourlyReference(null); setPublicManifest(null); setManifestFileState(null); setFileState(null); }}><option value="interval-end">Fim da hora (PVsyst usual: 01:00 = 00:00–01:00)</option><option value="interval-center">Centro da hora (00:30)</option><option value="interval-start">Início da hora (00:00)</option></select></label>}
            <label className="engineering-upload"><input type="file" accept=".csv,.txt" onChange={(event) => void importReference(event.target.files?.[0])} /><span>{validationResolution === "hourly" ? "Selecionar CSV horário" : "Selecionar CSV mensal"}</span><small>{fileState ? fileState.name : "Máximo 15 MB · processado localmente"}</small></label>
            {fileState?.error && <p className="engineering-error" role="alert">{fileState.error}</p>}
            {reference && <div className="engineering-file-ok"><span>✓</span><div><strong>{reference.label}</strong><small>12 meses · {reference.checksum}</small></div></div>}
            {hourlyReference && <div className="engineering-file-ok"><span>✓</span><div><strong>{hourlyReference.label}</strong><small>{hourlyReference.records.length.toLocaleString("pt-BR")} horas · cobertura {number(hourlyReference.coveragePercent, 1)}% · {hourlyReference.availableStages.map((stage) => PARITY_STAGE_METADATA[stage].label).join(" / ")}</small></div></div>}
            {validationResolution === "hourly" && referenceSource === "pvsyst" && <label className="engineering-upload"><input type="file" accept=".json,application/json" onChange={(event) => void importPublicManifest(event.target.files?.[0])} /><span>Manifesto público do caso (opcional)</span><small>{manifestFileState ? manifestFileState.name : `${PUBLIC_PARITY_SUITE_VERSION} · sem manifesto roda apenas diagnóstico`}</small></label>}
            {manifestFileState?.error && <p className="engineering-error" role="alert">{manifestFileState.error}</p>}
            {publicManifest && <div className="engineering-file-ok"><span>✓</span><div><strong>{publicManifest.caseId} · revisão {publicManifest.revision}</strong><small>{publicManifest.review.status === "independently-reviewed" ? "revisão independente" : "candidato sem autorização de alegação"} · {publicManifest.requiredStages.length} estágio(s)</small></div></div>}
            <button className="button button-primary" type="button" disabled={workerState === "running" || (validationResolution === "hourly" ? !hourlyReference || !prerequisitesReady : !reference || !project.simulation)} onClick={runComparison}>{workerState === "running" ? "Recalculando 8.760 horas…" : validationResolution === "hourly" ? publicManifest ? "Executar caso público P0" : "Executar diagnóstico horário" : "Comparar com a simulação atual"}</button>
            {validationResolution === "hourly" && datasetState !== "ready" && <p className="engineering-error" role="alert">A série climática horária do projeto precisa estar disponível na nuvem ou ser o cenário de demonstração.</p>}
            {validationResolution === "monthly" && !project.simulation && <button className="button button-secondary" type="button" onClick={onReviewSimulation}>Executar simulação anual</button>}
          </section>
          <section className="engineering-card engineering-results-card">
            <span className="engineering-card-index">ÚLTIMO RESULTADO</span>
            {validationResolution === "hourly" ? (lastPublicParity ? (
              <PublicParityResults result={lastPublicParity} />
            ) : lastHourlyComparison && lastHourlyPrimary ? (
              <>
                <div className={`engineering-verdict engineering-verdict-${lastHourlyComparison.verdict === "insufficient-data" ? "attention" : lastHourlyComparison.verdict}`}><strong>{lastHourlyComparison.verdict === "within-tolerance" ? "Dentro da tolerância" : lastHourlyComparison.verdict === "attention" ? "Revisar premissas" : lastHourlyComparison.verdict === "outside-tolerance" ? "Fora da tolerância" : "Cobertura insuficiente"}</strong><small>{lastHourlyComparison.label} · {lastHourlyComparison.alignedHourCount.toLocaleString("pt-BR")} horas · {lastHourlyComparison.referenceChecksum}</small></div>
                <div className="engineering-metric-grid">
                  <div><span>Estágio principal</span><strong>{PARITY_STAGE_METADATA[lastHourlyComparison.primaryStage].label}</strong></div>
                  <div><span>Bias total</span><strong>{number(((lastHourlyPrimary.metric.simulatedTotal - lastHourlyPrimary.metric.referenceTotal) / Math.max(1e-9, Math.abs(lastHourlyPrimary.metric.referenceTotal))) * 100, 2)}%</strong></div>
                  <div><span>nRMSE horário</span><strong>{number(lastHourlyPrimary.metric.normalizedRmsePercent, 2)}%</strong></div>
                  <div><span>R²</span><strong>{lastHourlyPrimary.metric.coefficientOfDetermination === null ? "—" : number(lastHourlyPrimary.metric.coefficientOfDetermination, 3)}</strong></div>
                </div>
                <div className="engineering-table-wrap"><table className="engineering-table"><thead><tr><th>Estágio</th><th>Horas</th><th>Bias</th><th>nRMSE</th><th>Validação 30%</th></tr></thead><tbody>{lastHourlyComparison.stages.map((stage) => <tr key={stage.stage}><td>{stage.label}</td><td>{stage.metric.count.toLocaleString("pt-BR")}</td><td>{number(stage.metric.meanBiasPercent, 2)}%</td><td>{number(stage.metric.normalizedRmsePercent, 2)}%</td><td>{stage.validationPartition ? `${number(stage.validationPartition.normalizedRmsePercent, 2)}%` : "—"}</td></tr>)}</tbody></table></div>
                <div className="engineering-method-note"><strong>Sem falso selo de paridade</strong><p>O resultado preserva checksum, fingerprint do motor, convenção temporal e separa 70% das horas para calibração exploratória e 30% finais para validação. Dados incompletos não recebem aprovação.</p></div>
              </>
            ) : <div className="engineering-empty"><span>↔</span><strong>Nenhuma comparação horária</strong><p>Importe um arquivo, confira a convenção temporal e recalcule a série no worker.</p></div>) : lastComparison ? (
              <>
                <div className={`engineering-verdict engineering-verdict-${lastComparison.verdict}`}><strong>{statusLabel(lastComparison.verdict)}</strong><small>{lastComparison.label} · {lastComparison.referenceChecksum}</small></div>
                <div className="engineering-metric-grid">
                  <div><span>Bias anual</span><strong>{number(((lastComparison.energy.simulatedTotal - lastComparison.energy.measuredTotal) / Math.max(1, lastComparison.energy.measuredTotal)) * 100, 2)}%</strong></div>
                  <div><span>nRMSE</span><strong>{number(lastComparison.energy.normalizedRmsePercent, 2)}%</strong></div>
                  <div><span>MAE</span><strong>{number(lastComparison.energy.meanAbsoluteError / 1000, 2)} MWh</strong></div>
                  <div><span>R²</span><strong>{lastComparison.energy.coefficientOfDetermination === null ? "—" : number(lastComparison.energy.coefficientOfDetermination, 3)}</strong></div>
                </div>
                <div className="engineering-table-wrap"><table className="engineering-table"><thead><tr><th>Mês</th><th>Referência</th><th>PVBR</th><th>Δ</th></tr></thead><tbody>{lastComparison.monthly.map((row) => <tr key={row.month}><td>{MONTHS[row.month - 1]}</td><td>{number(row.referenceEnergyKwh / 1000, 2)} MWh</td><td>{number(row.simulatedEnergyKwh / 1000, 2)} MWh</td><td className={Math.abs(row.deltaPercent ?? 0) <= lastComparison.tolerancePercent ? "engineering-positive" : "engineering-negative"}>{row.deltaPercent === null ? "—" : `${number(row.deltaPercent, 1)}%`}</td></tr>)}</tbody></table></div>
              </>
            ) : <div className="engineering-empty"><span>↔</span><strong>Nenhuma comparação</strong><p>Importe uma referência e execute a reconciliação.</p></div>}
          </section>
        </main>
      )}

      {tab === "batch" && (
        <main className="engineering-batch-grid">
          <section className="engineering-card">
            <span className="engineering-card-index">BATCH HORÁRIO</span><h2>Sensibilidade e calibração</h2>
            <p>Cada cenário percorre o motor anual completo. Se uma medição estiver carregada, o melhor nRMSE é apontado como candidato — nunca aplicado silenciosamente.</p>
            <label className="engineering-field"><span>Parâmetro</span><select value={sensitivity.parameter} onChange={(event) => setSensitivity((current) => ({ ...current, parameter: event.target.value as SensitivityParameter }))}>{Object.entries(SENSITIVITY_PARAMETER_LABELS).map(([id, metadata]) => <option key={id} value={id}>{metadata.label}</option>)}</select></label>
            <div className="engineering-field-row"><label className="engineering-field"><span>Mínimo</span><input type="number" value={sensitivity.minimum} onChange={(event) => setSensitivity((current) => ({ ...current, minimum: Number(event.target.value) }))} /></label><label className="engineering-field"><span>Máximo</span><input type="number" value={sensitivity.maximum} onChange={(event) => setSensitivity((current) => ({ ...current, maximum: Number(event.target.value) }))} /></label><label className="engineering-field"><span>Passos</span><input type="number" min="2" max="15" value={sensitivity.steps} onChange={(event) => setSensitivity((current) => ({ ...current, steps: Number(event.target.value) }))} /></label></div>
            <div className={`engineering-dataset-state engineering-dataset-${datasetState}`}><span>{datasetState === "ready" ? "✓" : "!"}</span><div><strong>{datasetState === "ready" ? "Série horária pronta" : "Série horária indisponível"}</strong><small>{datasetState === "ready" ? `${dataset?.label} · ${dataset?.checksum}` : "Salve o clima do projeto na nuvem para liberar batch físico."}</small></div></div>
            <button className="button button-primary" type="button" disabled={!prerequisitesReady || workerState === "running" || sensitivity.minimum >= sensitivity.maximum} onClick={runSensitivity}>{workerState === "running" ? "Calculando…" : `Executar ${Math.max(2, Math.round(sensitivity.steps))} cenários`}</button>
            {workerError && <p className="engineering-error" role="alert">{workerError}</p>}
            {sensitivityResult && <SensitivityResults result={sensitivityResult} />}
          </section>
          <section className="engineering-card">
            <span className="engineering-card-index">OTIMIZAÇÃO MULTIVARIÁVEL</span><h2>Grade com validação 70/30</h2>
            <p>Combina dois parâmetros e recalcula o ano completo. Com referência horária, classifica pelo nRMSE dos 30% finais; sem referência, apenas maximiza energia.</p>
            {optimizationDimensions.map((dimension, index) => (
              <div className="engineering-optimization-dimension" key={index}>
                <label className="engineering-field"><span>Parâmetro {index + 1}</span><select value={dimension.parameter} onChange={(event) => setOptimizationDimensions((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, parameter: event.target.value as SensitivityParameter } : item))}>{Object.entries(SENSITIVITY_PARAMETER_LABELS).map(([id, metadata]) => <option key={id} value={id}>{metadata.label}</option>)}</select></label>
                <div className="engineering-field-row"><label className="engineering-field"><span>Mínimo</span><input type="number" value={dimension.minimum} onChange={(event) => setOptimizationDimensions((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, minimum: Number(event.target.value) } : item))} /></label><label className="engineering-field"><span>Máximo</span><input type="number" value={dimension.maximum} onChange={(event) => setOptimizationDimensions((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, maximum: Number(event.target.value) } : item))} /></label><label className="engineering-field"><span>Passos</span><input type="number" min="2" max="6" value={dimension.steps} onChange={(event) => setOptimizationDimensions((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, steps: Number(event.target.value) } : item))} /></label></div>
              </div>
            ))}
            <label className="engineering-field">
              <span>
                <input
                  type="checkbox"
                  checked={optimizationEconomicsEnabled}
                  onChange={(event) =>
                    setOptimizationEconomicsEnabled(event.target.checked)
                  }
                />{" "}
                Otimizar por VPL, com premissas econômicas
              </span>
            </label>
            {optimizationEconomicsEnabled && (
              <div className="engineering-field-row engineering-economics-grid">
                {(
                  [
                    ["capexBasePerWp", "CAPEX base (R$/Wp)", 0.01],
                    ["capexInverterPerW", "CAPEX inversor (R$/W)", 0.01],
                    ["capexLandPerSqm", "Terreno (R$/m²)", 1],
                    ["opexPerKwpYear", "O&M (R$/kWp·ano)", 1],
                    ["energyTariff", "Tarifa (R$/kWh)", 0.01],
                    ["discountRatePercent", "Taxa de desconto (%)", 0.5],
                    ["projectLifetimeYears", "Vida do projeto (anos)", 1],
                  ] as const
                ).map(([field, label, step]) => (
                  <label className="engineering-field" key={field}>
                    <span>{label}</span>
                    <input
                      type="number"
                      step={step}
                      min="0"
                      value={optimizationEconomics[field]}
                      onChange={(event) =>
                        setOptimizationEconomics((current) => ({
                          ...current,
                          [field]: Number(event.target.value),
                        }))
                      }
                    />
                  </label>
                ))}
              </div>
            )}
            <div className="engineering-method-note"><strong>{hourlyReference ? "Referência horária carregada" : "Semreferência horária"}</strong><p>{hourlyReference ? "O melhor cenário usa somente o trecho de validação; o trecho inicial fica visível para detectar sobreajuste." : "Importe uma referência horária na aba Medição e PVsyst para transformar a grade em calibração auditável."}</p></div>
            <div className="engineering-inline-actions">
              <button className="button button-primary" type="button" disabled={!prerequisitesReady || workerState === "running" || new Set(optimizationDimensions.map((item) => item.parameter)).size !== optimizationDimensions.length || optimizationDimensions.some((item) => item.minimum >= item.maximum) || optimizationDimensions.reduce((total, item) => total * Math.max(2, Math.min(6, Math.round(item.steps))), 1) > 36} onClick={runOptimization}>{workerState === "running" ? "Calculando grade…" : `Executar ${optimizationDimensions.reduce((total, item) => total * Math.max(2, Math.min(6, Math.round(item.steps))), 1)} cenários`}</button>
              {workerState === "running" && <button className="button button-secondary" type="button" onClick={cancelWorker}>Cancelar</button>}
            </div>
            {optimizationResult && <OptimizationResults result={optimizationResult} />}
          </section>
          <section className="engineering-card">
            <span className="engineering-card-index">PLURIANUAL FÍSICO</span><h2>Degradação ano a ano</h2>
            <p>Recalcula as 8.760 horas em cada ano: MPPT, clipping, temperatura, bateria, autoconsumo, reativo e limite da rede.</p>
            <div className="engineering-field-row"><label className="engineering-field"><span>Anos</span><input type="number" min="2" max="30" value={multiYearYears} onChange={(event) => setMultiYearYears(Number(event.target.value))} /></label><label className="engineering-field"><span>Degradação anual (%)</span><input type="number" min="0" max="10" step="0.05" value={degradation} onChange={(event) => setDegradation(Number(event.target.value))} /></label><label className="engineering-field"><span>Crescimento mismatch (%/ano)</span><input type="number" min="0" max="5" step="0.01" value={mismatchGrowth} onChange={(event) => setMismatchGrowth(Number(event.target.value))} /></label></div>
            <label className="engineering-field">
              <span>Series climaticas anuais adicionais (CSV)</span>
              <input type="file" accept=".csv,.txt,text/csv,text/plain" multiple onChange={(event) => void importMultiYearClimate(event.target.files)} />
              <small>Selecione ate 30 anos completos. Cada arquivo passa pela mesma validacao temporal e de unidades do clima anual.</small>
            </label>
            <div className="engineering-method-note"><strong>{multiYearDatasets.length > 1 ? `${multiYearDatasets.length} anos climaticos independentes` : "Clima repetido, fisica recalculada"}</strong><p>{multiYearDatasets.length > 1 ? "As series sao aplicadas em sequencia e seus checksums permanecem no resultado." : "Com uma unica serie, o clima e repetido e a limitacao fica explicita no relatorio."}</p>{multiYearFilesMessage && <small role="status">{multiYearFilesMessage}</small>}</div>
            <div className="engineering-inline-actions">
              <button className="button button-primary" type="button" disabled={!prerequisitesReady || workerState === "running" || multiYearDatasets.length < 1} onClick={runClimatePxx}>{workerState === "running" ? "Calculando…" : `Calcular PXX · ${multiYearDatasets.length + 1} série(s)`}</button>
              <button className="button button-secondary" type="button" disabled={!prerequisitesReady || workerState === "running" || multiYearYears < 2 || multiYearYears > 30} onClick={runMultiYear}>{workerState === "running" ? "Calculando…" : `Simular envelhecimento · ${multiYearYears} anos`}</button>
              {workerState === "running" && <button className="button button-text" type="button" onClick={cancelWorker}>Cancelar</button>}
            </div>
            {study.lastClimatePxx && <ClimatePxxResults result={study.lastClimatePxx} />}
            {multiYearResult && <MultiYearResults result={multiYearResult} />}
          </section>

          <section className="engineering-card">
            <span className="engineering-card-index">LONGO PRAZO EMPÍRICO</span>
            <h2>MCP: validação e PXX de energia</h2>
            <p>
              Correlaciona a medição local com uma referência longa e projeta a
              energia sobre os anos corrigidos. A dispersão entre fontes entra
              como incerteza própria e não é somada à variabilidade interanual.
            </p>

            <label className="engineering-field">
              <span>Anos da estação local (CSV)</span>
              <input
                type="file"
                accept=".csv,.txt,text/csv,text/plain"
                multiple
                onChange={(event) => void importLoyStationFiles(event.target.files)}
              />
            </label>
            <label className="engineering-field">
              <span>Anos da série de referência (CSV)</span>
              <input
                type="file"
                accept=".csv,.txt,text/csv,text/plain"
                multiple
                onChange={(event) => void importLoyReferenceFiles(event.target.files)}
              />
            </label>

            <div className="engineering-method-note">
              <strong>
                {loyPairs.length > 0
                  ? `${loyPairs.length} ano(s) simultâneo(s): ${loyPairs
                      .map((pair) => pair.station.year)
                      .join(", ")}`
                  : "Nenhum ano simultâneo"}
              </strong>
              <p>
                Só anos presentes nas duas séries formam dobra. Cada dobra treina
                nos demais anos e é medida no ano retido, então nenhum ano
                valida a si mesmo. Aprovar aqui é triagem técnica: a
                elegibilidade de certificação continua falsa até revisão externa
                e evidência da campanha de medição.
              </p>
              {mcpMessage && <small role="status">{mcpMessage}</small>}
            </div>

            <label className="engineering-field">
              <span>Resultado de MCP de longo prazo (JSON)</span>
              <input
                type="file"
                accept=".json,application/json"
                onChange={(event) => void importMcpEnergyJson(event.target.files)}
              />
              <small>
                Simula eletricamente cada ano corrigido com a configuração atual
                da planta e vincula os fingerprints climático e elétrico.
              </small>
            </label>

            <div className="engineering-inline-actions">
              <button
                className="button button-primary"
                type="button"
                disabled={workerState === "running" || loyPairs.length < 3}
                onClick={runLoyValidation}
              >
                {workerState === "running"
                  ? "Calculando…"
                  : `Validar leave-one-year-out · ${loyPairs.length} dobra(s)`}
              </button>
              <button
                className="button button-secondary"
                type="button"
                disabled={!study.lastMcpEnergyPxx}
                onClick={downloadMcpEnergyCsv}
              >
                Baixar resumo PXX (CSV)
              </button>
              {workerState === "running" && (
                <button className="button button-text" type="button" onClick={cancelWorker}>
                  Cancelar
                </button>
              )}
            </div>

            {study.lastMcpLoy && <McpLoyResults result={study.lastMcpLoy} />}
            {study.lastMcpEnergyPxx && (
              <McpEnergyPxxResults result={study.lastMcpEnergyPxx} />
            )}
          </section>
        </main>
      )}

      {tab === "layout" && (
        <main className="engineering-layout-grid">
          <section className="engineering-card engineering-layout-controls">
            <span className="engineering-card-index">CURVAS I-V POR SUBMÓDULO</span><h2>Module Layout</h2>
            {!selectedSubarray || !electrical || !layout ? <div className="engineering-empty"><strong>Configure os Campos FV</strong><p>É necessário um subarranjo com equipamento resolvido.</p></div> : <>
              <label className="engineering-field"><span>Campo / subarranjo</span><select value={selectedSubarray.id} onChange={(event) => setSelectedSubarrayId(event.target.value)}>{subarrays.map((subarray) => <option key={subarray.id} value={subarray.id}>{subarray.label}</option>)}</select></label>
              <div className="engineering-method-note"><strong>{layout.strings.length} strings · {layout.strings[0]?.modules.length ?? 0} módulos/string</strong><p>{layout.strings[0]?.modules[0]?.substringIrradianceFactors.length ?? 0} submódulos com diodo de bypass por módulo.</p></div>
              <div className="engineering-preset-grid"><button type="button" onClick={() => applyLayoutPreset("clear")}>Sem sombra</button><button type="button" onClick={() => applyLayoutPreset("bottom-substring")}>Faixa inferior</button><button type="button" onClick={() => applyLayoutPreset("one-module")}>Um módulo</button><button type="button" onClick={() => applyLayoutPreset("row-edge")}>Borda de fileira</button></div>
              <label className="engineering-field"><span>String editada</span><select value={selectedString?.id} onChange={(event) => setSelectedStringId(event.target.value)}>{layout.strings.map((string) => <option key={string.id} value={string.id}>{string.id} · MPPT {string.mpptIndex + 1}</option>)}</select></label>
              <label className="engineering-field"><span>Resistencia de interconexao (ohm/modulo)</span><input type="number" min="0" max="0.25" step="0.001" value={layout.interconnectResistanceOhmPerModule} onChange={(event) => setLayout((current) => current ? { ...current, interconnectResistanceOhmPerModule: Number(event.target.value) } : current)} /><small>Ribbon, caixa de juncao, conectores e chicote interno adicionais a perda do cabo CC.</small></label>
              <p className="engineering-helper">Clique em um submódulo para alternar entre 100% e 15% da irradiância.</p>
              <button className="button button-primary" type="button" onClick={runLayout}>Resolver curvas I-V e mismatch</button>
            </>}
          </section>
          <section className="engineering-card engineering-layout-canvas">
            {selectedString ? <>
              <div className="engineering-layout-head"><div><span>STRING SELECIONADA</span><strong>{selectedString.id}</strong></div><small>MPPT {selectedString.mpptIndex + 1}</small></div>
              <div className="engineering-module-strip">{selectedString.modules.map((module) => <div className="engineering-module" key={module.id}><span>{module.column + 1}</span><div>{module.substringIrradianceFactors.map((factor, index) => <button type="button" key={index} className={factor < 0.5 ? "engineering-substring engineering-substring-shaded" : "engineering-substring"} onClick={() => toggleSubstring(module.id, index)} aria-label={`${module.id}, submódulo ${index + 1}, ${(factor * 100).toFixed(0)}% de irradiância`}><i style={{ opacity: Math.max(0.12, factor) }} /></button>)}</div></div>)}</div>
              {layoutResult ? <div className="engineering-layout-result"><div className="engineering-metric-grid"><div><span>Potência ideal</span><strong>{number(layoutResult.idealUnshadedPowerW / 1000, 2)} kW</strong></div><div><span>Potência no MPPT</span><strong>{number(layoutResult.arrayMppPowerW / 1000, 2)} kW</strong></div><div><span>Perda total</span><strong>{number(layoutResult.totalLossPercent, 2)}%</strong></div><div><span>Mismatch elétrico</span><strong>{number(layoutResult.electricalMismatchPercentOfAvailable, 2)}%</strong></div></div><div className="engineering-loss-stack"><span style={{ width: `${Math.min(100, (layoutResult.opticalShadingLossW / Math.max(1, layoutResult.totalLossW)) * 100)}%` }}>Sombra</span><span style={{ width: `${Math.min(100, (layoutResult.seriesMismatchLossW / Math.max(1, layoutResult.totalLossW)) * 100)}%` }}>Série</span><span style={{ width: `${Math.min(100, (layoutResult.parallelMismatchLossW / Math.max(1, layoutResult.totalLossW)) * 100)}%` }}>MPPT</span></div></div> : <div className="engineering-empty"><strong>Mapa pronto</strong><p>Aplique uma sombra e execute o cálculo.</p></div>}
            </> : <div className="engineering-empty"><strong>Nenhuma string</strong><p>Configure o sistema elétrico e os campos.</p></div>}
          </section>
        </main>
      )}

      {tab === "protection" && (
        <main className="engineering-panel-grid">
          <section className="engineering-card">
            <span className="engineering-card-index">CURTO-CIRCUITO E PROTEÇÃO</span><h2>Premissas dos dispositivos</h2>
            {!selectedSubarray || !electrical || !protection ? <div className="engineering-empty"><strong>Sistema incompleto</strong><p>Configure o arranjo elétrico primeiro.</p></div> : <>
              <label className="engineering-field"><span>Campo / subarranjo</span><select value={selectedSubarray.id} onChange={(event) => setSelectedSubarrayId(event.target.value)}>{subarrays.map((subarray) => <option key={subarray.id} value={subarray.id}>{subarray.label}</option>)}</select></label>
              <div className="engineering-field-row"><label className="engineering-field"><span>Fusível string (A)</span><input type="number" value={protection.dcStringFuseA} onChange={(event) => setProtection((current) => current ? { ...current, dcStringFuseA: Number(event.target.value) } : current)} /></label><label className="engineering-field"><span>Seccionadora CC (A)</span><input type="number" value={protection.dcDisconnectorCurrentA} onChange={(event) => setProtection((current) => current ? { ...current, dcDisconnectorCurrentA: Number(event.target.value) } : current)} /></label><label className="engineering-field"><span>Seccionadora CC (V)</span><input type="number" value={protection.dcDisconnectorVoltageV} onChange={(event) => setProtection((current) => current ? { ...current, dcDisconnectorVoltageV: Number(event.target.value) } : current)} /></label></div>
              <div className="engineering-field-row"><label className="engineering-field"><span>Disjuntor AC (A)</span><input type="number" value={protection.acBreakerA} onChange={(event) => setProtection((current) => current ? { ...current, acBreakerA: Number(event.target.value) } : current)} /></label><label className="engineering-field"><span>Icu/Icn (kA)</span><input type="number" value={protection.acBreakingCapacityKa} onChange={(event) => setProtection((current) => current ? { ...current, acBreakingCapacityKa: Number(event.target.value) } : current)} /></label><label className="engineering-field"><span>Icc presumida (kA)</span><input type="number" value={protection.prospectiveShortCircuitKa} onChange={(event) => setProtection((current) => current ? { ...current, prospectiveShortCircuitKa: Number(event.target.value) } : current)} /></label></div>
              <div className="engineering-field-row"><label className="engineering-field"><span>DPS CC</span><select value={protection.dcSurgeProtectionType} onChange={(event) => setProtection((current) => current ? { ...current, dcSurgeProtectionType: event.target.value as ProtectionConfiguration["dcSurgeProtectionType"] } : current)}><option value="none">Sem DPS</option><option value="type-2">Tipo 2</option><option value="type-1+2">Tipo 1+2</option></select></label><label className="engineering-field"><span>DPS AC</span><select value={protection.acSurgeProtectionType} onChange={(event) => setProtection((current) => current ? { ...current, acSurgeProtectionType: event.target.value as ProtectionConfiguration["acSurgeProtectionType"] } : current)}><option value="none">Sem DPS</option><option value="type-2">Tipo 2</option><option value="type-1+2">Tipo 1+2</option></select></label><label className="engineering-field"><span>DR/RCM (mA)</span><input type="number" value={protection.residualCurrentProtectionMa} onChange={(event) => setProtection((current) => current ? { ...current, residualCurrentProtectionMa: Number(event.target.value) } : current)} /></label></div>
              <button className="button button-primary" type="button" onClick={runProtection}>Verificar proteção e seletividade</button>
            </>}
          </section>
          <section className="engineering-card engineering-results-card">
            <span className="engineering-card-index">MATRIZ DE VERIFICAÇÃO</span>
            {protectionResult ? <><div className={`engineering-protection-status engineering-protection-${protectionResult.status}`}><strong>{protectionResult.status === "blocked" ? "Correções obrigatórias" : protectionResult.status === "attention" ? "Atenção técnica" : "Triagem atendida"}</strong><small>{protectionResult.modelVersion} · margem seletiva mínima {number(protectionResult.selectivityMarginMinimum, 2)}×</small></div><div className="engineering-check-list">{protectionResult.checks.map((check) => <article key={check.id} className={`engineering-check engineering-check-${check.severity}`}><span>{check.severity === "ok" ? "✓" : check.severity === "warning" ? "!" : "×"}</span><div><small>{check.category}</small><strong>{check.label}</strong><p>{check.detail}</p></div><div><b>{check.actual}</b><small>{check.required}</small></div></article>)}</div></> : <div className="engineering-empty"><span>⎍</span><strong>Sem estudo de proteção</strong><p>Revise as premissas e execute a matriz.</p></div>}
          </section>
        </main>
      )}

      {tab === "collaboration" && (
        <main className="engineering-panel-grid">
          <section className="engineering-card engineering-governance-wide">
            <span className="engineering-card-index">OPERAÇÃO PROFISSIONAL · SCHEMA 1</span>
            <div className="engineering-inline-title">
              <div>
                <h2>Organizações, revisão e evidências</h2>
                <p>Convites, acessos e aprovações são verificados no servidor. Toda aprovação aponta para uma revisão imutável; nenhum arquivo PAN/OND vira certificado automaticamente.</p>
              </div>
              <div className={`engineering-dataset-state engineering-dataset-${governance ? "ready" : "missing"}`}>
                <span>{governance ? "✓" : "!"}</span>
                <div>
                  <strong>{governance ? `Revisão ${governance.projectRevision ?? "—"} · acesso ${governance.permission ?? "sem projeto"}` : "Sessão ou D1 indisponível"}</strong>
                  <small>{governance ? `${governance.organizations.length} organização(ões) · ${governance.approvals.length} decisão(ões)` : "Entre com sua conta para operar a governança."}</small>
                </div>
              </div>
            </div>
            {governanceMessage && <div className="engineering-governance-message" role="status">{governanceMessage}</div>}

            <div className="engineering-governance-grid">
              <article className="engineering-governance-panel">
                <span>ORGANIZAÇÃO E MEMBROS</span>
                {governance?.organizations.length ? (
                  <>
                    <label className="engineering-field"><span>Organização ativa</span><select value={selectedOrganization?.id ?? ""} onChange={(event) => setSelectedOrganizationId(event.target.value)}>{governance.organizations.map((organization) => <option key={organization.id} value={organization.id}>{organization.name} · {organization.role}</option>)}</select></label>
                    <div className="engineering-member-list">{organizationMembers.map((member) => <div key={`${member.organizationId}-${member.userId}`}><span>{member.email}</span><small>{member.role} · {member.status}</small>{canManageOrganization && member.role !== "owner" && <div className="engineering-member-actions"><select aria-label={`Papel de ${member.email}`} value={member.role} onChange={(event) => void runGovernanceAction(() => governanceAction({ action: "update-member", organizationId: member.organizationId, userId: member.userId, role: event.target.value, status: member.status }), "Papel do membro atualizado.")}><option value="admin">Administrador</option><option value="engineer">Engenheiro</option><option value="reviewer">Revisor</option><option value="viewer">Visualizador</option></select><button type="button" onClick={() => void runGovernanceAction(() => governanceAction({ action: "update-member", organizationId: member.organizationId, userId: member.userId, role: member.role, status: member.status === "suspended" ? "active" : "suspended" }), member.status === "suspended" ? "Membro reativado." : "Membro suspenso.")}>{member.status === "suspended" ? "Reativar" : "Suspender"}</button></div>}</div>)}</div>
                    {canManageOrganization && <>
                      <div className="engineering-field-row"><label className="engineering-field"><span>E-mail do convite</span><input type="email" value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} /></label><label className="engineering-field"><span>Papel</span><select value={inviteRole} onChange={(event) => setInviteRole(event.target.value as typeof inviteRole)}><option value="admin">Administrador</option><option value="engineer">Engenheiro</option><option value="reviewer">Revisor</option><option value="viewer">Visualizador</option></select></label></div>
                      <button className="button button-secondary" type="button" disabled={governanceBusy || !inviteEmail.trim()} onClick={() => void inviteMember()}>Criar convite por token</button>
                      {issuedInviteToken && <label className="engineering-field"><span>Token — envie por canal seguro</span><textarea readOnly rows={2} value={issuedInviteToken} onFocus={(event) => event.currentTarget.select()} /></label>}
                      <div className="engineering-invite-list">{governance.invites.filter((invite) => invite.organizationId === selectedOrganization.id && invite.status === "pending").map((invite) => <div key={invite.id}><span>{invite.email}</span><small>{invite.role} · expira {new Date(invite.expiresAt).toLocaleDateString("pt-BR")}</small><button type="button" onClick={() => void runGovernanceAction(() => governanceAction({ action: "revoke-invite", organizationId: invite.organizationId, inviteId: invite.id }), "Convite revogado.")}>Revogar</button></div>)}</div>
                    </>}
                  </>
                ) : (
                  <><label className="engineering-field"><span>Nova organização</span><input value={organizationName} onChange={(event) => setOrganizationName(event.target.value)} placeholder="Empresa ou equipe" /></label><button className="button button-secondary" type="button" disabled={governanceBusy || !organizationName.trim()} onClick={() => void createOrganization()}>Criar organização</button></>
                )}
                <label className="engineering-field"><span>Aceitar convite recebido</span><input value={acceptanceToken} onChange={(event) => setAcceptanceToken(event.target.value)} placeholder="Cole o token do convite" /></label>
                <button className="button button-secondary" type="button" disabled={governanceBusy || !acceptanceToken.trim()} onClick={() => void acceptInvite()}>Aceitar convite</button>
              </article>

              <article className="engineering-governance-panel">
                <span>ACESSO E APROVAÇÃO</span>
                {governance?.permission === "owner" && selectedOrganization && <>
                  <div className="engineering-field-row"><label className="engineering-field"><span>Membro ativo</span><input type="email" value={shareEmail} onChange={(event) => setShareEmail(event.target.value)} placeholder="nome@empresa.com" /></label><label className="engineering-field"><span>Acesso ao projeto</span><select value={shareRole} onChange={(event) => setShareRole(event.target.value as ProjectAccessRole)}><option value="editor">Editor</option><option value="reviewer">Revisor</option><option value="viewer">Visualizador</option></select></label></div>
                  <button className="button button-secondary" type="button" disabled={governanceBusy || !shareEmail.trim()} onClick={() => void shareProject()}>Compartilhar projeto</button>
                </>}
                {canReviewProject ? <>
                  <div className="engineering-field-row"><label className="engineering-field"><span>Decisão</span><select value={reviewDecision} onChange={(event) => setReviewDecision(event.target.value as ApprovalDecision)}><option value="approved">Aprovar revisão</option><option value="changes-requested">Solicitar mudanças</option><option value="withdrawn">Retirar decisão</option></select></label><label className="engineering-field"><span>Evidência HTTPS (opcional)</span><input type="url" value={reviewEvidenceUrl} onChange={(event) => setReviewEvidenceUrl(event.target.value)} /></label></div>
                  <label className="engineering-field"><span>Nota técnica obrigatória</span><textarea rows={4} maxLength={4000} value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} /></label>
                  <button className="button button-primary" type="button" disabled={governanceBusy || !reviewNote.trim()} onClick={() => void submitReview()}>Registrar decisão na revisão {governance?.projectRevision}</button>
                </> : <div className="engineering-method-note"><strong>Aprovação independente</strong><p>Somente outro usuário com acesso explícito de revisor pode aprovar. O proprietário não pode aprovar a própria revisão.</p></div>}
                {governance?.access.filter((item) => !item.revokedAt).map((item) => <div className="engineering-access-row" key={item.userId}><span>{item.email}</span><small>{item.role}</small>{governance.permission === "owner" && <button type="button" onClick={() => void runGovernanceAction(() => governanceAction({ action: "revoke-project-access", projectId: project.id, userId: item.userId }), "Acesso revogado.")}>Revogar</button>}</div>)}
                <div className="engineering-approval-list">{governance?.approvals.map((approval) => <div key={approval.id}><strong>{approval.decision === "approved" ? "Aprovado" : approval.decision === "changes-requested" ? "Mudanças solicitadas" : "Decisão retirada"} · rev. {approval.projectRevision}</strong><small>{approval.reviewerEmail} · {new Date(approval.createdAt).toLocaleString("pt-BR")}</small><p>{approval.note}</p></div>)}</div>
              </article>

              <article className="engineering-governance-panel">
                <span>ANEXOS E EXPORTAÇÃO</span>
                <div className="engineering-field-row"><label className="engineering-field"><span>Categoria</span><select value={attachmentCategory} onChange={(event) => setAttachmentCategory(event.target.value as AttachmentCategory)}><option value="evidence">Evidência</option><option value="measurement">Medição</option><option value="report">Relatório</option><option value="climate">Clima</option><option value="component">Componente</option><option value="other">Outro</option></select></label><label className="engineering-file-button"><span>Enviar arquivo · até 25 MB</span><input type="file" disabled={!governance?.projectRevision || governanceBusy || governance?.permission === "viewer"} onChange={(event) => void uploadAttachment(event.target.files?.[0])} /></label></div>
                <div className="engineering-attachment-list">{governance?.attachments.map((attachment) => <a key={attachment.id} href={`/api/governance/attachments?projectId=${encodeURIComponent(project.id)}&id=${encodeURIComponent(attachment.id)}`}><span>{attachment.fileName}</span><small>{attachment.category} · {(attachment.byteSize / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} kB · rev. {attachment.projectRevision}</small></a>)}</div>
                <a className="button button-secondary" href={`/api/governance?projectId=${encodeURIComponent(project.id)}&export=1`} download>Exportar pacote de auditoria JSON</a>
                <small>O pacote inclui projeto, todas as revisões, comentários, decisões, acessos e metadados/checksums dos anexos. Os blobs são baixados separadamente.</small>
              </article>

              <article className="engineering-governance-panel">
                <span>RETENÇÃO E TRILHA</span>
                {canManageOrganization ? <><div className="engineering-field-row"><label className="engineering-field"><span>Retenção (dias)</span><input type="number" min={30} max={3650} value={retentionDays} onChange={(event) => setRetentionDays(Number(event.target.value))} /></label><label className="engineering-check-label"><input type="checkbox" checked={legalHold} onChange={(event) => setLegalHold(event.target.checked)} /><span>Legal hold: impedir expurgo</span></label></div><button className="button button-secondary" type="button" disabled={governanceBusy} onClick={() => void saveRetention()}>Salvar política</button></> : <p>A política de retenção é administrada por owner/admin da organização.</p>}
                <div className="engineering-audit-list">{governance?.auditEvents.map((event) => <div key={event.id}><strong>{event.action}</strong><small>{new Date(event.createdAt).toLocaleString("pt-BR")} · {event.subjectId ?? "projeto"}</small></div>)}</div>
                <div className="engineering-method-note"><strong>Limite operacional honesto</strong><p>A política fica versionada no D1; expurgo programado, cópia externa e restauração de desastre exigem rotina operacional e credenciais do ambiente Cloudflare.</p></div>
              </article>
            </div>
          </section>
          <section className="engineering-card">
            <span className="engineering-card-index">NUVEM E GOVERNANÇA</span>
            <h2>Revisão colaborativa</h2>
            <p>Comentários são associados ao projeto e ao usuário autenticado. Papéis de editor, revisor e visualizador são verificados no servidor.</p>
            <div className={`engineering-dataset-state engineering-dataset-${collaborationState === "ready" ? "ready" : collaborationState === "loading" || collaborationState === "saving" ? "loading" : "missing"}`}>
              <span>{collaborationState === "ready" ? "✓" : collaborationState === "unavailable" ? "!" : "…"}</span>
              <div><strong>{collaborationState === "ready" ? `Acesso ${collaborationPermission ?? "autenticado"}` : collaborationState === "unavailable" ? "Colaboração indisponível" : "Sincronizando colaboração"}</strong><small>{collaborationState === "ready" ? "Auditoria e identidade são mantidas no banco do projeto." : "O banco pode ainda estar recebendo a nova migração ou a sessão não está autenticada."}</small></div>
            </div>
            <label className="engineering-field"><span>Novo comentário</span><textarea maxLength={4000} rows={6} value={commentDraft} onChange={(event) => setCommentDraft(event.target.value)} placeholder="Registre uma premissa, pendência ou decisão técnica…" /></label>
            <button className="button button-primary" type="button" disabled={!commentDraft.trim() || collaborationState === "saving" || collaborationState === "unavailable"} onClick={() => void addComment()}>{collaborationState === "saving" ? "Salvando…" : "Adicionar comentário"}</button>
          </section>
          <section className="engineering-card engineering-results-card">
            <span className="engineering-card-index">TRILHA DE REVISÃO</span>
            {comments.length ? <div className="engineering-comment-list">{comments.map((comment) => <article key={comment.id} className={comment.status === "resolved" ? "engineering-comment engineering-comment-resolved" : "engineering-comment"}><div><strong>{comment.author_email}</strong><small>{new Date(comment.created_at).toLocaleString("pt-BR")} · {comment.status === "resolved" ? "Resolvido" : "Aberto"}</small></div><p>{comment.body}</p><button className="button button-secondary" type="button" disabled={collaborationState === "saving"} onClick={() => void resolveComment(comment.id, comment.status !== "resolved")}>{comment.status === "resolved" ? "Reabrir" : "Resolver"}</button></article>)}</div> : <div className="engineering-empty"><span>○</span><strong>Nenhum comentário</strong><p>Use a trilha para registrar revisão independente e decisões do estudo.</p></div>}
            <div className="engineering-method-note"><strong>Backup e restauração</strong><p>Cada gravação na nuvem já cria uma revisão append-only do projeto. A fundação corporativa adiciona organizações, acesso explícito e evidência de qualificação; política de retenção externa e restauração administrada ainda requer operação do ambiente.</p></div>
          </section>
        </main>
      )}
    </div>
  );
}

function PublicParityResults({
  result,
}: {
  result: EngineeringStudy["publicParityRuns"][number];
}) {
  const verdictClass =
    result.verdict === "passed"
      ? "within-tolerance"
      : result.verdict === "failed"
        ? "outside-tolerance"
        : "attention";
  const verdictLabel =
    result.verdict === "passed"
      ? "Portas numéricas aprovadas"
      : result.verdict === "failed"
        ? "Caso público reprovado"
        : "Caso público bloqueado";
  return <>
    <div className={`engineering-verdict engineering-verdict-${verdictClass}`}>
      <strong>{verdictLabel}</strong>
      <small>{result.caseId} · revisão {result.revision} · {result.referenceChecksum}</small>
    </div>
    <div className="engineering-metric-grid">
      <div><span>Alegação por caso</span><strong>{result.claimEligible ? "Elegível" : "Não autorizada"}</strong></div>
      <div><span>Revisão</span><strong>{result.reviewStatus === "independently-reviewed" ? "Independente" : "Candidato"}</strong></div>
      <div><span>Cobertura</span><strong>{number(result.coveragePercent, 1)}%</strong></div>
      <div><span>Evidência</span><strong>{result.evidenceFingerprint}</strong></div>
    </div>
    <div className="engineering-table-wrap"><table className="engineering-table"><thead><tr><th>Estágio</th><th>Status</th><th>Bias anual</th><th>nRMSE validação</th><th>R² validação</th></tr></thead><tbody>{result.stages.map((stage) => <tr key={stage.stage}><td>{stage.label}</td><td>{stage.status}</td><td>{stage.annualBiasPercent === null ? "—" : `${number(stage.annualBiasPercent, 3)}%`}</td><td>{stage.validationNrmsePercent === null ? "—" : `${number(stage.validationNrmsePercent, 3)}%`}</td><td>{stage.validationR2 === null ? "—" : number(stage.validationR2, 5)}</td></tr>)}</tbody></table></div>
    {result.blockers.length ? <div className="engineering-method-note"><strong>Bloqueios determinísticos</strong><ul>{result.blockers.map((blocker) => <li key={blocker}>{blocker}</li>)}</ul></div> : null}
    <div className="engineering-method-note"><strong>Limite da evidência</strong><p>{result.claimEligible ? "A execução autoriza somente uma alegação referente a este caso e revisão. Não prova equivalência global entre PVBR e PVsyst." : "Resultado candidato, bloqueado ou reprovado: nenhuma alegação pública de equivalência foi liberada."}</p></div>
  </>;
}

function SensitivityResults({ result }: { result: SensitivityBatchResult }) {
  const maximum = Math.max(...result.scenarios.map((scenario) => scenario.annualEnergyKwh), 1);
  return <div className="engineering-inline-results"><div className="engineering-inline-title"><strong>{SENSITIVITY_PARAMETER_LABELS[result.parameter].label}</strong><small>{result.scenarios.length} cenários · {result.climateChecksum}</small></div><div className="engineering-sensitivity-chart">{result.scenarios.map((scenario) => <div key={scenario.index} title={`${scenario.value}: ${number(scenario.annualEnergyKwh / 1000, 2)} MWh`}><span style={{ height: `${Math.max(8, scenario.annualEnergyKwh / maximum * 100)}%` }} /><small>{number(scenario.value, 2)}</small></div>)}</div>{result.bestCalibrationValue !== null && <p><strong>Melhor candidato de calibração:</strong> {number(result.bestCalibrationValue, 3)} · nRMSE {number(result.bestCalibrationNrmsePercent ?? 0, 2)}%. A aplicação continua manual.</p>}</div>;
}

function OptimizationResults({ result }: { result: ParametricOptimizationResult }) {
  const best = result.scenarios.find(
    (scenario) => scenario.index === result.bestScenarioIndex,
  );
  const economicsPresent = result.scenarios.some(
    (scenario) => scenario.npv !== undefined,
  );
  return <div className="engineering-inline-results">
    <div className="engineering-inline-title"><strong>{result.objective === "validation-nrmse" ? "Melhor validação fora da amostra" : result.objective === "npv" ? "Maior VPL na grade" : "Maior energia na grade"}</strong><small>{result.scenarios.length} cenários · {result.climateChecksum}</small></div>
    {best && <div className="engineering-metric-grid"><div><span>Parâmetros</span><strong>{Object.entries(best.values).map(([parameter, value]) => `${SENSITIVITY_PARAMETER_LABELS[parameter as SensitivityParameter].label}: ${number(value, 3)}`).join(" · ")}</strong></div><div><span>Calibração 70%</span><strong>{best.calibrationNrmsePercent === null ? "—" : `${number(best.calibrationNrmsePercent, 2)}%`}</strong></div><div><span>Validação 30%</span><strong>{best.validationNrmsePercent === null ? "—" : `${number(best.validationNrmsePercent, 2)}%`}</strong></div><div><span>Energia</span><strong>{number(best.annualEnergyKwh / 1000, 2)} MWh</strong></div></div>}
    <div className="engineering-table-wrap"><table className="engineering-table"><thead><tr><th>#</th><th>Combinação</th><th>Energia</th><th>Calibração</th><th>Validação</th>{economicsPresent && <><th>LCOE</th><th>VPL</th></>}</tr></thead><tbody>{result.scenarios.map((scenario) => <tr key={scenario.index} className={scenario.index === result.bestScenarioIndex ? "engineering-table-highlight" : undefined}><td>{scenario.index + 1}</td><td>{Object.entries(scenario.values).map(([parameter, value]) => `${parameter}=${number(value, 2)}`).join(" · ")}</td><td>{number(scenario.annualEnergyKwh / 1000, 2)} MWh</td><td>{scenario.calibrationNrmsePercent === null ? "—" : `${number(scenario.calibrationNrmsePercent, 2)}%`}</td><td>{scenario.validationNrmsePercent === null ? "—" : `${number(scenario.validationNrmsePercent, 2)}%`}</td>{economicsPresent && <><td>{scenario.lcoe === undefined ? "—" : scenario.lcoe.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 3 })}</td><td className={scenario.npv !== undefined && scenario.npv < 0 ? "engineering-negative" : undefined}>{scenario.npv === undefined ? "—" : scenario.npv.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 })}</td></>}</tr>)}</tbody></table></div>
    <p>{result.warnings[0]}</p>
  </div>;
}

function MultiYearResults({ result }: { result: MultiYearSimulationResult }) {
  return <div className="engineering-inline-results"><div className="engineering-metric-grid"><div><span>Vida analisada</span><strong>{result.years} anos</strong></div><div><span>Energia acumulada</span><strong>{number(result.lifetimeEnergyMwh, 1)} MWh</strong></div><div><span>Ano 1</span><strong>{number(result.firstYearEnergyMwh, 1)} MWh</strong></div><div><span>Último ano</span><strong>{number(result.lastYearEnergyMwh, 1)} MWh</strong></div></div><div className="engineering-table-wrap"><table className="engineering-table"><thead><tr><th>Ano</th><th>Degradação FV</th><th>Mismatch</th><th>SOH bateria</th><th>Ciclos EFC</th><th>Energia</th></tr></thead><tbody>{result.rows.map((row) => <tr key={row.yearIndex}><td>{row.yearIndex}</td><td>{number(row.cumulativeDegradationPercent, 2)}%</td><td>{number(row.mismatchPercent, 2)}%</td><td>{number(row.batteryStateOfHealthPercent, 2)}%</td><td>{number(row.batteryEquivalentFullCycles, 1)}</td><td>{number(row.annualEnergyMwh, 2)} MWh</td></tr>)}</tbody></table></div></div>;
}

/**
 * Validação leave-one-year-out.
 *
 * O rótulo diz "triagem", nunca "certificado". `certificationEligible` é
 * `false` por construção no modelo, e a tela não pode sugerir o contrário: uma
 * aprovação aqui significa que os critérios estatísticos fecharam, não que a
 * campanha de medição foi auditada.
 */
function McpLoyResults({ result }: { result: McpLeaveOneYearOutResult }) {
  const a = result.aggregate;
  return <div className="engineering-inline-results">
    <div className="engineering-inline-title"><strong>Leave-one-year-out · {result.status === "passed" ? "triagem aprovada" : "triagem reprovada"}</strong><small>{result.passedFoldCount} de {result.pairCount} dobras · anos {result.years.join(", ")}</small></div>
    <div className="engineering-metric-grid"><div><span>Viés GHI médio</span><strong>{number(a.meanAbsoluteAnnualGhiBiasPercent, 2)}%</strong></div><div><span>Viés GHI pior ano</span><strong>{number(a.maximumAbsoluteAnnualGhiBiasPercent, 2)}%</strong></div><div><span>nRMSE médio</span><strong>{number(a.meanNormalizedRmsePercent, 2)}%</strong></div><div><span>nRMSE máximo</span><strong>{number(a.maximumNormalizedRmsePercent, 2)}%</strong></div><div><span>Pearson r mínimo</span><strong>{number(a.minimumPearsonR, 3)}</strong></div><div><span>R² mínimo</span><strong>{number(a.minimumPearsonRSquared, 3)}</strong></div><div><span>Cobertura mínima</span><strong>{number(a.minimumCoveragePercent, 1)}%</strong></div><div><span>Pior ano</span><strong>{a.worstValidationYear}</strong></div></div>
    <div className="engineering-table-wrap"><table className="engineering-table"><thead><tr><th>Ano retido</th><th>Situação</th><th>Viés GHI antes</th><th>Viés GHI depois</th><th>r depois</th></tr></thead><tbody>{result.folds.map((fold) => <tr key={fold.validationYear}><td>{fold.validationYear}</td><td>{fold.status === "passed" ? "passou" : "falhou"}</td><td>{number(fold.annualGhiBiasBeforePercent, 2)}%</td><td>{number(fold.annualGhiBiasAfterPercent, 2)}%</td><td>{number(fold.diagnostics.pearsonRAfter, 3)}</td></tr>)}</tbody></table></div>
    <p><strong>Não é certificação.</strong> Elegibilidade permanece falsa até revisão externa e evidência da campanha de medição.</p>
    {result.warnings.map((warning: string) => <p key={warning}>{warning}</p>)}
  </div>;
}

/**
 * PXX de energia sobre os anos corrigidos pelo MCP.
 *
 * A incerteza de FONTE aparece separada da variabilidade interanual porque são
 * grandezas distintas: uma mede discordância entre provedores no mesmo ano, a
 * outra mede o clima variando de ano para ano. Somá-las contaria a mesma
 * dúvida duas vezes.
 */
function McpEnergyPxxResults({ result }: { result: McpEnergyPxxResult }) {
  return <div className="engineering-inline-results">
    <div className="engineering-inline-title"><strong>PXX de energia · MCP</strong><small>{result.sampleCount} anos corrigidos · evidência {result.energyEvidenceLevel}</small></div>
    <div className="engineering-metric-grid"><div><span>P50</span><strong>{number(result.weatherOnlyP50EnergyKwh / 1000, 2)} MWh</strong></div><div><span>P75</span><strong>{number(result.weatherOnlyP75EnergyKwh / 1000, 2)} MWh</strong></div><div><span>P90</span><strong>{number(result.weatherOnlyP90EnergyKwh / 1000, 2)} MWh</strong></div><div><span>Variabilidade interanual</span><strong>{number(result.interannualVariabilityPercent, 2)}%</strong></div><div><span>Correlação GHI–energia</span><strong>r {number(result.ghiEnergyPearsonR, 3)} · R² {number(result.ghiEnergyPearsonRSquared, 3)}</strong></div>{result.climateSourceUncertaintyPercent !== undefined && <div><span>Incerteza entre fontes</span><strong>{number(result.climateSourceUncertaintyPercent, 2)}%</strong></div>}</div>
    {result.excludedYears.length > 0 && <details><summary>Anos excluídos ({result.excludedYears.length})</summary><ul>{result.excludedYears.map((excluded) => <li key={`${excluded.label}-${excluded.phase}`}>{excluded.calendarYear ?? excluded.label} ({excluded.phase === "mcp" ? "no MCP" : "na simulação"}): {excluded.reason}</li>)}</ul></details>}
    <p>Evidência de longo prazo {result.longTermEvidenceReady ? "pronta" : "ainda não pronta"} · fingerprint {result.evidenceFingerprint.slice(0, 16)}…</p>
  </div>;
}

function ClimatePxxResults({ result }: { result: ClimatePxxResult }) {
  const evidenceLabel = result.evidenceLevel === "long-term-record"
    ? "registro longo"
    : result.evidenceLevel === "indicative"
      ? "indicativo"
      : "insuficiente";
  return <div className="engineering-inline-results">
    <div className="engineering-inline-title"><strong>PXX climático · {evidenceLabel}</strong><small>{result.sampleCount} anos · σ {number(result.interannualVariabilityPercent, 2)}% · <code>{result.evidenceFingerprint}</code></small></div>
    <div className="engineering-metric-grid"><div><span>P50 clima</span><strong>{number(result.weatherOnlyP50EnergyKwh / 1000, 2)} MWh</strong></div><div><span>P75 clima</span><strong>{number(result.weatherOnlyP75EnergyKwh / 1000, 2)} MWh</strong></div><div><span>P90 clima</span><strong>{number(result.weatherOnlyP90EnergyKwh / 1000, 2)} MWh</strong></div><div><span>Anos excluídos</span><strong>{result.excludedDatasets.length}</strong></div></div>
    <div className="engineering-table-wrap"><table className="engineering-table"><thead><tr><th>Ano</th><th>Fonte</th><th>GHI</th><th>PR</th><th>Energia</th></tr></thead><tbody>{result.samples.map((sample) => <tr key={sample.datasetChecksum}><td>{sample.calendarYear ?? "—"}</td><td>{sample.source}</td><td>{number(sample.annualGhiKwhM2, 1)} kWh/m²</td><td>{number(sample.performanceRatioPercent, 2)}%</td><td>{number(sample.annualEnergyMwh, 2)} MWh</td></tr>)}</tbody></table></div>
    {result.excludedDatasets.length > 0 && <details><summary>Séries excluídas ({result.excludedDatasets.length})</summary><ul>{result.excludedDatasets.map((entry, index) => <li key={`${entry.datasetChecksum}:${index}`}><strong>{entry.label}</strong>: {entry.reason}</li>)}</ul></details>}
    {result.warnings.map((warning) => <p key={warning}>{warning}</p>)}
  </div>;
}
