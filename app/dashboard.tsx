"use client";

// A diretiva TEM de ser a primeira instrução do arquivo. Dois codemods
// prependeram imports acima dela, e sem a diretiva valendo este módulo vira
// componente de servidor — com useState e useEffect dentro, a renderização
// respondia 500. O tsc passa limpo nessa condição; só o teste de render pega.
import ElectricalGridStudio from "./electrical-grid-studio";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import ClimateStudio from "./climate-studio";
import SettingsStudio from "./settings-studio";
import {
  loadWorkspaceSettings,
  saveWorkspaceSettings,
  type WorkspaceSettings,
} from "./workspace-settings";
import {
  exportProjectBundle,
  importProjectBundle,
  mergeWithoutOverwriting,
  serializeProjectBundle,
} from "./project-exchange";
import {
  PVSYST_MAX_FILES,
  PVSYST_MAX_FILE_BYTES,
  createPvsystImportPreview,
  createPvsystProjectDrafts,
  decodePvsystBytes,
  type PvsystImportPreview,
  type PvsystProjectImportProvenance,
} from "./pvsyst-import";
import type { ProjectClimate, ProjectLocation } from "./climate-types";
import EquipmentCatalogStudio from "./equipment-catalog-studio";
import FieldStudio from "./field-studio";
import {
  EMPTY_EQUIPMENT_LIBRARY,
  equipmentRecordMatchesElectricalConfiguration,
  latestInmetroEquipmentEvidence,
  mergeEquipmentLibrary,
  replaceEquipmentLibraryRecord,
  type CatalogEquipmentRecord,
  type EquipmentLibrary,
} from "./equipment-catalog";
import {
  deleteEquipmentRecord,
  loadEquipmentLibrary,
  saveEquipmentInmetroVerification,
  saveEquipmentRecord,
} from "./equipment-storage";
import {
  appendProjectEquipmentRegulatoryEvidence,
  type InmetroLookupResult,
  type ProjectEquipmentRegulatoryEvidence,
} from "./inmetro-registry";
import LocationPicker from "./location-picker";
import PreliminaryDesignStudio from "./preliminary-design-studio";
import LossesStudio from "./losses-studio";
import ReportStudio from "./report-studio";
import SceneStudio from "./scene-studio";
import SystemDesigner from "./system-designer";
import SimulationStudio from "./simulation-studio";
import { ConsumptionStudio } from "./consumption-studio";
import { BatteryStudio } from "./battery-studio";
import { PumpingStudio } from "./pumping-studio";
import ModuleLayoutStudio from "./module-layout-studio";
import { type ModuleLayoutConfiguration } from "./module-layout";
import EconomicStudio from "./economic-studio";
import { type EconomicConfiguration } from "./economic";
import EngineeringLabStudio from "./engineering-lab-studio";
import GridAccessStudio from "./grid-access-studio";
import type { EngineeringTab } from "./engineering-lab-studio";
import {
  normalizeEngineeringStudy,
  type EngineeringStudy,
} from "./engineering-lab";
import {
  findInverter,
  findModule,
  resolveInverter,
  resolveModule,
  resolveBattery,
  validateElectricalDesign,
  withEquipmentSnapshots,
  type ElectricalCalculation,
  type ElectricalConfiguration,
} from "./electrical";
import {
  defaultSimulationConfiguration,
  generateDemonstrationClimate,
  isResolvedClimateSite,
  normalizeSimulationConfiguration,
  resolveClimateSite,
  runHourlySimulation,
  SIMULATION_MODEL_VERSION,
  validateSimulationConfiguration,
  type SimulationConfiguration,
  type SimulationResult,
} from "./simulation";
import {
  createDefaultNearShadingScene,
  nearShadingSceneFingerprint,
  normalizeNearShadingScene,
  normalizeNearShadingSceneForPlant,
  type NearShadingSceneConfiguration,
} from "./shading";
import {
  normalizeReportSettings,
  validateReportProject,
  type ReportSettings,
} from "./report";
import {
  createDefaultPlantConfiguration,
  normalizePlantConfiguration,
  plantConfigurationFingerprint,
  plantSupportsCurrentNearShadingScene,
  primaryFixedOrientation,
  validatePlantConfiguration,
  type PlantConfiguration,
} from "./plant";
import { TRANSPOSITION_MODEL_METADATA } from "./transposition";
import {
  CloudProjectStorageError,
  createCloudProject,
  deleteCloudProject,
  loadCloudProjects,
  updateCloudProject,
  type CloudProjectAccessRole,
} from "./projects-cloud";

type ProjectStatus = "Concluído" | "Em configuração" | "Requer atenção" | "Rascunho";
type ProjectType = "Telhado" | "Solo" | "Carport";
type CloudStorageState = "checking" | "cloud" | "local" | "error";
type WorkspaceView =
  | "overview"
  | "climate"
  | "system"
  | "fields"
  | "module-layout"
  | "consumption"
  | "battery"
  | "losses"
  | "scene"
  | "simulation"
  | "report"
  | "economic"
  | "engineering"
  | "equipment"
  | "pumping"
  /**
   * As duas telas abaixo já tinham ramo de renderização em `dashboard.tsx` e
   * ficavam inalcançáveis por faltarem aqui: sem o valor na união, a comparação
   * `workspaceView === "electrical-grid"` nunca podia ser verdadeira, e o TypeScript
   * apontava isso como comparação sem sentido em vez de tela morta.
   */
  | "electrical-grid"
  | "grid-access"
  /** Ferramenta anterior ao projeto: não depende de haver um selecionado. */
  | "preliminary"
  /** Configurações do espaço de trabalho: valem para todos os projetos. */
  | "settings";

export type SolarProject = {
  id: string;
  studyId: string;
  name: string;
  client: string;
  city: string;
  state: string;
  type: ProjectType;
  capacityKwp: number;
  annualEnergyMwh: number | null;
  performanceRatio: number | null;
  status: ProjectStatus;
  updated: string;
  variant: string;
  progress: number;
  location?: ProjectLocation;
  climate?: ProjectClimate;
  system?: ElectricalConfiguration;
  systemTypePreference?: NonNullable<ElectricalConfiguration["systemType"]>;
  plantConfiguration?: PlantConfiguration;
  plantNeedsReview?: boolean;
  moduleLayouts?: Record<string, ModuleLayoutConfiguration>;
  simulationConfiguration?: SimulationConfiguration;
  lossesNeedsReview?: boolean;
  sceneConfiguration?: NearShadingSceneConfiguration;
  sceneNeedsReview?: boolean;
  simulation?: SimulationResult;
  simulationCompletedAt?: string;
  reportSettings?: ReportSettings;
  reportComparisonProjectId?: string;
  economic?: EconomicConfiguration;
  engineeringStudy?: EngineeringStudy;
  equipmentRegulatoryEvidence?: ProjectEquipmentRegulatoryEvidence;
  gridAccessSettings?: import("./grid-access").GridAccessSettings;
  /** Proveniencia e avisos de um projeto criado a partir de .PRJ/.VCi. */
  pvsystImport?: PvsystProjectImportProvenance;
};

function projectUsesEquipmentRecord(
  project: SolarProject,
  record: CatalogEquipmentRecord,
) {
  const configurations = [
    project.system,
    ...(project.plantConfiguration?.subarrays.map((subarray) => subarray.electrical) ?? []),
  ].filter((item): item is ElectricalConfiguration => Boolean(item));
  return configurations.some((configuration) =>
    equipmentRecordMatchesElectricalConfiguration(record, configuration),
  );
}

type ProjectDraft = {
  name: string;
  client: string;
  type: ProjectType;
  variant: string;
  city: string;
  state: string;
  climateSource: string;
  climateYear: number;
  address: string;
  latitude: string;
  longitude: string;
  altitude: string;
  locationSource: ProjectLocation["source"];
  capacity: string;
  connection: string;
};

const REFERENCE_ELECTRICAL_SYSTEM: ElectricalConfiguration = {
  moduleId: "pvbr-topcon-580",
  inverterId: "pvbr-string-60",
  modulesPerString: 13,
  totalStrings: 10,
  inverterCount: 1,
  minimumAmbientTemperatureC: -5,
  minimumCellOperatingTemperatureC: 20,
  maximumCellTemperatureC: 70,
  shortCircuitSafetyFactor: 1.25,
};

const REFERENCE_CLIMATE_SITE = resolveClimateSite("Piracicaba", "SP");
const REFERENCE_SCENE = createDefaultNearShadingScene(
  REFERENCE_ELECTRICAL_SYSTEM,
  defaultSimulationConfiguration(REFERENCE_CLIMATE_SITE.latitude).tiltDeg,
  defaultSimulationConfiguration(REFERENCE_CLIMATE_SITE.latitude).azimuthDeg,
);
const REFERENCE_PLANT = createDefaultPlantConfiguration(
  REFERENCE_ELECTRICAL_SYSTEM,
  defaultSimulationConfiguration(REFERENCE_CLIMATE_SITE.latitude).tiltDeg,
  defaultSimulationConfiguration(REFERENCE_CLIMATE_SITE.latitude).azimuthDeg,
  defaultSimulationConfiguration(REFERENCE_CLIMATE_SITE.latitude).albedo,
);
const REFERENCE_SIMULATION = runHourlySimulation(
  generateDemonstrationClimate(REFERENCE_CLIMATE_SITE),
  REFERENCE_ELECTRICAL_SYSTEM,
  defaultSimulationConfiguration(REFERENCE_CLIMATE_SITE.latitude),
  REFERENCE_SCENE,
  REFERENCE_PLANT,
);

const SAMPLE_PROJECTS: SolarProject[] = [
  {
    id: "boa-vista",
    studyId: "boa-vista",
    name: "Usina Solar Boa Vista",
    client: "Agro Boa Vista",
    city: "Piracicaba",
    state: "SP",
    type: "Solo",
    capacityKwp: 75.4,
    annualEnergyMwh: REFERENCE_SIMULATION.annualEnergyMwh,
    performanceRatio: REFERENCE_SIMULATION.performanceRatioPercent,
    status: "Concluído",
    updated: "Hoje, 09:42",
    variant: "Sistema base",
    progress: 100,
    location: {
      address: "Piracicaba, SP, Brasil",
      city: "Piracicaba",
      state: "SP",
      latitude: -22.725,
      longitude: -47.649,
      altitudeM: 547,
      source: "preset",
    },
    climate: {
      source: "demo",
      label: REFERENCE_SIMULATION.climateLabel,
      checksum: REFERENCE_SIMULATION.climateChecksum,
      recordCount: REFERENCE_SIMULATION.recordCount,
      annualGhiKwhM2: REFERENCE_SIMULATION.annualGhiKwhM2,
      meanTemperatureC: 22.4,
    },
    system: REFERENCE_ELECTRICAL_SYSTEM,
    plantConfiguration: REFERENCE_PLANT,
    plantNeedsReview: false,
    simulationConfiguration: REFERENCE_SIMULATION.configuration,
    lossesNeedsReview: false,
    sceneConfiguration: REFERENCE_SCENE,
    sceneNeedsReview: false,
    simulation: REFERENCE_SIMULATION,
  },
  {
    id: "cd-guarulhos",
    studyId: "cd-guarulhos",
    name: "CD Guarulhos",
    client: "Logística Horizonte",
    city: "Guarulhos",
    state: "SP",
    type: "Telhado",
    capacityKwp: 482.4,
    annualEnergyMwh: null,
    performanceRatio: null,
    status: "Em configuração",
    updated: "Ontem, 16:18",
    variant: "Cobertura norte",
    progress: 64,
    location: {
      address: "Guarulhos, SP, Brasil",
      city: "Guarulhos",
      state: "SP",
      latitude: -23.454,
      longitude: -46.533,
      altitudeM: 760,
      source: "preset",
    },
  },
  {
    id: "fazenda-sertao",
    studyId: "fazenda-sertao",
    name: "Fazenda Sertão",
    client: "Grupo Serra Azul",
    city: "Petrolina",
    state: "PE",
    type: "Solo",
    capacityKwp: 1280,
    annualEnergyMwh: null,
    performanceRatio: null,
    status: "Requer atenção",
    updated: "04/08/2026",
    variant: "Tracker 1 eixo",
    progress: 48,
    location: {
      address: "Petrolina, PE, Brasil",
      city: "Petrolina",
      state: "PE",
      latitude: -9.389,
      longitude: -40.503,
      altitudeM: 376,
      source: "preset",
    },
  },
  {
    id: "carport-lagoa",
    studyId: "carport-lagoa",
    name: "Carport Lagoa",
    client: "Centro Empresarial Lagoa",
    city: "Belo Horizonte",
    state: "MG",
    type: "Carport",
    capacityKwp: 42.9,
    annualEnergyMwh: null,
    performanceRatio: null,
    status: "Rascunho",
    updated: "01/08/2026",
    variant: "Sistema base",
    progress: 18,
    location: {
      address: "Belo Horizonte, MG, Brasil",
      city: "Belo Horizonte",
      state: "MG",
      latitude: -19.916,
      longitude: -43.934,
      altitudeM: 852,
      source: "preset",
    },
  },
];

const EMPTY_DRAFT: ProjectDraft = {
  name: "",
  client: "",
  type: "Telhado",
  variant: "Sistema base",
  city: "Piracicaba",
  state: "SP",
  climateSource: "NASA POWER",
  climateYear: 2023,
  address: "Piracicaba, SP, Brasil",
  latitude: "-22,725",
  longitude: "-47,649",
  altitude: "547",
  locationSource: "preset",
  capacity: "75,24",
  connection: "on-grid",
};

const STATUS_META: Record<ProjectStatus, { label: string; tone: string }> = {
  Concluído: { label: "Concluído", tone: "success" },
  "Em configuração": { label: "Em configuração", tone: "info" },
  "Requer atenção": { label: "Requer atenção", tone: "warning" },
  Rascunho: { label: "Rascunho", tone: "neutral" },
};

const MONTH_LABELS = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];

function normalize(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function formatPower(value: number) {
  if (value >= 1000) {
    return (value / 1000).toLocaleString("pt-BR", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }) + " MWp";
  }
  return value.toLocaleString("pt-BR", {
    minimumFractionDigits: value % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }) + " kWp";
}

/**
 * Resultado que existe mas não vale mais.
 *
 * O resumo do portfólio já filtrava por `status === "Concluído"`, então uma
 * simulação invalidada some de "Simulações concluídas" e do PR médio. As
 * tabelas, não: seguiam mostrando `annualEnergyMwh` e `performanceRatio` sem
 * olhar o status. O painel dizia "0 de 4 simuladas" e a linha ao lado exibia
 * 125,9 MWh/ano e PR de 82,8 % como se fossem correntes.
 *
 * Esconder o número seria perder informação útil — o projetista quer saber o
 * que deu antes. Então ele aparece marcado como obsoleto, e nunca calado.
 */
function hasStaleResult(project: SolarProject) {
  return (
    project.annualEnergyMwh !== null &&
    project.status !== "Concluído"
  );
}
function formatEnergy(value: number | null) {
  if (value === null) return "Aguardando simulação";
  if (value >= 1000) {
    return (value / 1000).toLocaleString("pt-BR", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }) + " GWh/ano";
  }
  return value.toLocaleString("pt-BR", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }) + " MWh/ano";
}

function isProjectSimulationCurrent(project: SolarProject) {
  return validateReportProject(project).isReady;
}

function StatusBadge({ status }: { status: ProjectStatus }) {
  const meta = STATUS_META[status];
  return (
    <span className={"status-badge status-" + meta.tone}>
      <span className="status-dot" aria-hidden="true" />
      {meta.label}
    </span>
  );
}

function ProjectWorkspace({
  project,
  accessRole,
  storageState,
  cloudStorageState,
  onBack,
  onConfigureClimate,
  onConfigureSystem,
  onConfigureFields,
  onConfigureLosses,
  onConfigureScene,
  onEditProject,
  onSimulate,
  onOpenReport,
  onOpenEngineering,
  onDuplicateVariant,
  onDeleteProject,
  deletingProject,
}: {
  project: SolarProject;
  accessRole: CloudProjectAccessRole;
  storageState: "loading" | "ready" | "recovery-error" | "write-error";
  cloudStorageState: CloudStorageState;
  onBack: () => void;
  onConfigureClimate: () => void;
  onConfigureSystem: () => void;
  onConfigureFields: () => void;
  onConfigureLosses: () => void;
  onConfigureScene: () => void;
  onEditProject: () => void;
  onSimulate: () => void;
  onOpenReport: () => void;
  onOpenEngineering: () => void;
  onDuplicateVariant: () => void;
  onDeleteProject: () => void;
  deletingProject: boolean;
}) {
  const hasValidSystem = Boolean(
    project.system &&
      !validateElectricalDesign(project.system).some(
        (validation) => validation.severity === "error",
      ),
  );
  let moduleLabel = "Aguardando configuração";
  let inverterLabel = "Aguardando configuração";
  if (project.system) {
    try {
      const moduleSpec = resolveModule(project.system);
      const inverterSpec = resolveInverter(project.system);
      moduleLabel = `${moduleSpec.manufacturer} · ${moduleSpec.model}`;
      inverterLabel = `${inverterSpec.manufacturer} · ${inverterSpec.model}`;
    } catch {
      moduleLabel = "Cadastro não resolvido · revisão obrigatória";
      inverterLabel = "Cadastro não resolvido · revisão obrigatória";
    }
  }
  const hasLocation = Boolean(
    project.location &&
      project.location.city.trim() &&
      /^[A-Z]{2}$/.test(project.location.state) &&
      project.location.latitude >= -34 &&
      project.location.latitude <= 6 &&
      project.location.longitude >= -75 &&
      project.location.longitude <= -32,
  );
  const hasClimate = Boolean(project.climate || project.simulation);
  const climateReady = hasLocation && hasClimate;
  const lossesReady = Boolean(
    project.simulationConfiguration && !project.lossesNeedsReview,
  );
  const fieldsReady = Boolean(
    project.system &&
      project.plantConfiguration &&
      !project.plantNeedsReview &&
      !validatePlantConfiguration(
        project.plantConfiguration,
        project.system,
      ).some((validation) => validation.severity === "error"),
  );
  const sceneApplicable = Boolean(
    project.plantConfiguration &&
      plantSupportsCurrentNearShadingScene(project.plantConfiguration),
  );
  const sceneReady = sceneApplicable
    ? Boolean(project.sceneConfiguration && !project.sceneNeedsReview)
    : fieldsReady && lossesReady;
  const currentSimulation = isProjectSimulationCurrent(project);

  /**
   * Estado de cada etapa da variante, para o painel.
   *
   * Deriva dos MESMOS predicados que já governam a navegação — `climateReady`,
   * `fieldsReady`, `lossesReady`, `sceneReady` —, e não de uma cópia. Um
   * segundo critério divergiria do primeiro na primeira correção, e o painel
   * passaria a dizer "pronto" sobre algo que a simulação recusa.
   *
   * `review` é distinto de `pending`: a etapa foi configurada e alguma
   * mudança posterior a invalidou. Dizer só "pendente" faria o projetista
   * refazer do zero o que só precisa ser reconferido.
   */
  const variantSteps: {
    id: string;
    label: string;
    detail: string;
    state: "ready" | "review" | "pending" | "skipped";
    action: string;
    open: () => void;
  }[] = [
    {
      id: "climate",
      label: "Local e clima",
      detail: !hasLocation
        ? "Informe município, UF e coordenadas no Brasil"
        : !hasClimate
          ? "Carregue a série horária da fonte escolhida"
          : `${project.climate?.label ?? "Série carregada"} · ${project.climate?.recordCount?.toLocaleString("pt-BR") ?? "8.760"} registros`,
      state: climateReady ? "ready" : "pending",
      action: climateReady ? "Revisar" : "Configurar",
      open: onConfigureClimate,
    },
    {
      id: "system",
      label: "Arranjo elétrico",
      detail: hasValidSystem
        ? `${formatPower(project.capacityKwp)} · módulos e inversores resolvidos`
        : "Escolha módulo e inversor e dimensione strings e MPPTs",
      state: hasValidSystem ? "ready" : "pending",
      action: hasValidSystem ? "Revisar" : "Configurar",
      open: onConfigureSystem,
    },
    {
      id: "fields",
      label: "Campos e orientação",
      detail: !project.plantConfiguration
        ? "Distribua strings entre campos fixos ou trackers"
        : project.plantNeedsReview
          ? "A configuração mudou: reconfira a distribuição"
          : `${project.plantConfiguration.subarrays.length} subarranjo(s)`,
      state: fieldsReady
        ? "ready"
        : project.plantConfiguration
          ? "review"
          : "pending",
      action: project.plantConfiguration ? "Revisar" : "Configurar",
      open: onConfigureFields,
    },
    {
      id: "losses",
      label: "Perdas e horizonte",
      detail: !project.simulationConfiguration
        ? "Sujidade, mismatch, IAM, térmico e cabeamento"
        : project.lossesNeedsReview
          ? "A configuração mudou: reconfira as premissas"
          : "Premissas salvas e aplicadas hora a hora",
      state: lossesReady
        ? "ready"
        : project.simulationConfiguration
          ? "review"
          : "pending",
      action: project.simulationConfiguration ? "Revisar" : "Configurar",
      open: onConfigureLosses,
    },
    {
      id: "scene",
      label: "Sombreamento próximo",
      detail: !sceneApplicable
        ? "Não se aplica ao arranjo atual"
        : !project.sceneConfiguration
          ? "Monte a cena 3D com obstáculos e terreno"
          : project.sceneNeedsReview
            ? "A cena mudou: reconfira antes de simular"
            : "Cena vinculada aos campos",
      state: !sceneApplicable
        ? "skipped"
        : sceneReady
          ? "ready"
          : project.sceneConfiguration
            ? "review"
            : "pending",
      action: project.sceneConfiguration ? "Revisar" : "Configurar",
      open: onConfigureScene,
    },
    {
      id: "simulation",
      label: "Simulação",
      detail: currentSimulation
        ? `${formatEnergy(project.annualEnergyMwh)} · PR ${project.performanceRatio?.toLocaleString("pt-BR") ?? "—"}%`
        : project.annualEnergyMwh !== null
          ? "Resultado anterior desatualizado: recalcule"
          : "Depende de clima, arranjo, campos e perdas",
      state: currentSimulation
        ? "ready"
        : project.annualEnergyMwh !== null
          ? "review"
          : "pending",
      action: currentSimulation ? "Ver resultados" : "Preparar",
      open: onOpenEngineering,
    },
  ];
  const saveStateHasError =
    storageState === "recovery-error" ||
    storageState === "write-error" ||
    cloudStorageState === "error";
  const saveStateLabel =
    accessRole === "reviewer"
      ? "Compartilhado para revisao - snapshot somente leitura"
      : accessRole === "viewer"
        ? "Compartilhado para visualizacao - somente leitura"
        : accessRole === "editor"
          ? "Compartilhado com permissao de edicao"
    : cloudStorageState === "cloud"
      ? "Salvo na nuvem e neste navegador"
      : cloudStorageState === "checking" || storageState === "loading"
        ? "Verificando armazenamento"
        : cloudStorageState === "error"
          ? "Nuvem indisponível · backup local mantido"
          : storageState === "ready"
            ? "Salvo neste navegador"
            : "Não salvo neste navegador";
  const steps = [
    { label: "Local e clima", state: climateReady ? "done" : "current" },
    { label: "Sistema", state: hasValidSystem ? "done" : climateReady ? "current" : "pending" },
    { label: "Campos FV", state: fieldsReady ? "done" : hasValidSystem && climateReady ? "current" : "pending" },
    { label: "Perdas e horizonte", state: lossesReady ? "done" : fieldsReady ? "current" : "pending" },
    { label: "Cena 3D", state: sceneReady ? "done" : lossesReady ? "current" : "pending" },
    { label: "Simulação", state: currentSimulation ? "done" : sceneReady ? "current" : "pending" },
  ];

  return (
    <>
      <header className="topbar">
        <div className="breadcrumb">
          <button type="button" onClick={onBack}>Projetos</button>
          <span>/</span>
          <strong>{project.name}</strong>
        </div>
        <div className="topbar-actions">
          <span className={saveStateHasError ? "save-state save-state-error" : "save-state"}>
            <span aria-hidden="true">●</span>{" "}
            {saveStateLabel}
          </span>
          {hasValidSystem && (
            <button className="button button-secondary" type="button" onClick={onConfigureSystem}>
              Revisar sistema
            </button>
          )}
          {project.plantConfiguration && (
            <button className="button button-secondary" type="button" onClick={onConfigureFields}>
              Revisar campos
            </button>
          )}
          {climateReady && (
            <button className="button button-secondary" type="button" onClick={onConfigureClimate}>
              Revisar clima
            </button>
          )}
          {project.simulationConfiguration && (
            <button className="button button-secondary" type="button" onClick={onConfigureLosses}>
              Revisar perdas
            </button>
          )}
          {project.sceneConfiguration && sceneApplicable && (
            <button className="button button-secondary" type="button" onClick={onConfigureScene}>
              Revisar cena
            </button>
          )}
          {accessRole === "owner" && (
            <button
              className="button button-danger"
              type="button"
              disabled={deletingProject}
              onClick={onDeleteProject}
            >
              {deletingProject ? "Excluindo…" : "Excluir projeto"}
            </button>
          )}
          <button className="button button-primary" type="button" onClick={!climateReady ? onConfigureClimate : !hasValidSystem ? onConfigureSystem : !fieldsReady ? onConfigureFields : !lossesReady ? onConfigureLosses : !sceneReady ? onConfigureScene : onSimulate}>
            {!climateReady
              ? "Configurar clima"
              : !hasValidSystem
                ? "Configurar sistema"
                : !fieldsReady
                  ? project.plantNeedsReview
                    ? "Revisar campos FV"
                    : "Configurar campos FV"
                : !lossesReady
                  ? project.lossesNeedsReview
                    ? "Revisar perdas e horizonte"
                    : "Configurar perdas e horizonte"
                  : !sceneReady
                    ? project.sceneNeedsReview
                      ? "Revisar cena 3D"
                      : "Configurar cena 3D"
                    : currentSimulation
                      ? "Ver resultados"
                      : "Preparar simulação"}
          </button>
        </div>
      </header>

      <div className="workspace-content">
        {/* Painel da variante.
            Os botões "Revisar X" da barra superior só aparecem quando a etapa
            JÁ está pronta — quem não configurou não vê nem o que falta nem
            como chegar lá. Aqui toda etapa aparece sempre, com seu estado e um
            acesso direto, que é o que o painel do PVsyst faz. */}
        <section className="variant-panel">
          <div className="variant-panel-head">
            <span className="eyebrow">ETAPAS DA VARIANTE</span>
            <strong>
              {variantSteps.filter((step) => step.state === "ready").length} de{" "}
              {variantSteps.filter((step) => step.state !== "skipped").length}{" "}
              prontas
            </strong>
          </div>
          <ol className="variant-step-list">
            {variantSteps.map((step) => (
              <li
                className={`variant-step variant-step-${step.state}`}
                key={step.id}
              >
                <span aria-hidden="true" className="variant-step-mark">
                  {step.state === "ready"
                    ? "✓"
                    : step.state === "review"
                      ? "!"
                      : step.state === "skipped"
                        ? "–"
                        : "○"}
                </span>
                <div className="variant-step-body">
                  <strong>{step.label}</strong>
                  <small>{step.detail}</small>
                </div>
                <button
                  className="button button-quiet"
                  disabled={step.state === "skipped"}
                  onClick={step.open}
                  type="button"
                >
                  {step.action}
                </button>
              </li>
            ))}
          </ol>
        </section>

        <section className="project-title-row">
          <div>
            <div className="eyebrow">PROJETO FOTOVOLTAICO</div>
            <h1>{project.name}</h1>
            <p>{project.client} · {project.city}, {project.state}</p>
          </div>
          <StatusBadge status={project.status} />
        </section>

        <section className="workflow-card" aria-label="Etapas do projeto">
          {steps.map((step, index) => (
            <div className={"workflow-step workflow-" + step.state} key={step.label}>
              <span className="workflow-index" aria-hidden="true">
                {step.state === "done" ? "✓" : index + 1}
              </span>
              <span>{step.label}</span>
              {index < steps.length - 1 && <span className="workflow-line" aria-hidden="true" />}
            </div>
          ))}
        </section>

        <section className="metric-grid metric-grid-project">
          <article className="metric-card">
            <span>Potência instalada</span>
            <strong>{formatPower(project.capacityKwp)}</strong>
            <small>Corrente contínua</small>
          </article>
          <article className="metric-card">
            <span>Energia anual</span>
            <strong>{project.annualEnergyMwh === null ? "—" : formatEnergy(project.annualEnergyMwh)}</strong>
            <small>{project.annualEnergyMwh === null ? "Ainda não simulada" : hasStaleResult(project) ? "Desatualizada: a configuração mudou depois desta simulação" : project.simulation?.climateSource === "nasa-power" ? `Ano histórico ${project.simulation.climateYear}` : "Estimativa anual preliminar"}</small>
          </article>
          <article className="metric-card">
            <span>Performance Ratio</span>
            <strong>{project.performanceRatio === null ? "—" : project.performanceRatio.toLocaleString("pt-BR") + "%"}</strong>
            <small>Desempenho global</small>
          </article>
          <article className="metric-card metric-card-dark">
            <span>Configuração</span>
            <strong>{project.progress}%</strong>
            <div className="mini-progress"><span style={{ width: project.progress + "%" }} /></div>
          </article>
        </section>

        <section className="workspace-grid">
          <article className="panel technical-summary">
            <div className="panel-heading">
              <div>
                <span className="eyebrow">RESUMO TÉCNICO</span>
                <h2>Configuração atual</h2>
              </div>
              <button className="button button-quiet" type="button" onClick={onEditProject}>Editar projeto</button>
            </div>
            <dl className="summary-list">
              <div><dt>Local</dt><dd>{project.city}, {project.state}</dd></div>
              <div><dt>Coordenadas</dt><dd>{project.location ? `${project.location.latitude.toLocaleString("pt-BR", { maximumFractionDigits: 4 })}°, ${project.location.longitude.toLocaleString("pt-BR", { maximumFractionDigits: 4 })}°` : "Aguardando configuração"}</dd></div>
              <div><dt>Fonte climática</dt><dd>{project.climate?.label ?? project.simulation?.climateLabel ?? "Aguardando configuração"}</dd></div>
              <div><dt>Módulo</dt><dd>{moduleLabel}</dd></div>
              <div><dt>Inversor</dt><dd>{inverterLabel}</dd></div>
              <div><dt>Campos FV</dt><dd>{project.plantConfiguration ? `${project.plantConfiguration.subarrays.length} campo(s) · ${project.plantConfiguration.subarrays.some((field) => field.orientation.kind === "single-axis") ? "com tracker" : "estrutura fixa"}${project.plantConfiguration.subarrays.some((field) => field.bifacial.enabled) ? " · bifacial" : ""}` : "Aguardando configuração"}</dd></div>
              <div><dt>Irradiância e perdas</dt><dd>{project.simulationConfiguration ? `${TRANSPOSITION_MODEL_METADATA[project.simulationConfiguration.transposition.model].label} · ${project.simulationConfiguration.horizonProfile.length ? `${project.simulationConfiguration.horizonProfile.length} pontos` : "horizonte livre"}` : "Aguardando configuração"}</dd></div>
              <div><dt>Baterias</dt><dd>{project.simulationConfiguration ? (project.simulationConfiguration.batteryCapacityKwh > 0 ? `${project.simulationConfiguration.batteryCapacityKwh} kWh instalados` : "Sem baterias") : "Aguardando configuração"}</dd></div>
              <div><dt>Sombreamento próximo</dt><dd>{!sceneApplicable && project.plantConfiguration ? "Modelo regular de fileiras · obstáculos externos não aplicados" : project.sceneConfiguration ? project.sceneConfiguration.enabled ? `${project.sceneConfiguration.obstacles.length} objeto(s) · aproximação 3D` : "Sem obstáculos próximos" : "Aguardando configuração"}</dd></div>
              <div><dt>Tipo de instalação</dt><dd>{project.type}</dd></div>
              <div><dt>Variante</dt><dd>{project.variant}</dd></div>
              <div><dt>Conexão</dt><dd>Conectado à rede</dd></div>
            </dl>
          </article>

          <article className="panel checks-panel">
            <div className="panel-heading">
              <div>
                <span className="eyebrow">DIAGNÓSTICO</span>
                <h2>Verificações</h2>
              </div>
              <span className="check-count">6 itens</span>
            </div>
            <div className={hasClimate ? "check-item check-ok" : "check-item check-warn"}>
              <span className="check-icon">{hasClimate ? "✓" : "!"}</span>
              <div><strong>{hasClimate ? "Dados climáticos disponíveis" : "Série climática pendente"}</strong><small>{hasClimate ? `${project.climate?.recordCount?.toLocaleString("pt-BR") ?? "8.760"} registros associados.` : "Use NASA POWER ou um arquivo oficial INMET."}</small></div>
            </div>
            <div className={hasLocation ? "check-item check-ok" : "check-item check-warn"}>
              <span className="check-icon">{hasLocation ? "✓" : "!"}</span>
              <div><strong>{hasLocation ? "Localização consistente" : "Localização incompleta"}</strong><small>{hasLocation ? "Coordenadas WGS84 registradas." : "Busque o endereço ou informe coordenadas."}</small></div>
            </div>
            <div className={fieldsReady ? "check-item check-ok" : "check-item check-warn"}>
              <span className="check-icon">{fieldsReady ? "✓" : "!"}</span>
              <div><strong>{fieldsReady ? "Campos FV revisados" : project.plantNeedsReview ? "Campos exigem revisão" : "Campos ainda não configurados"}</strong><small>{fieldsReady ? `${project.plantConfiguration?.subarrays.length ?? 0} campo(s), strings alocadas e geometria validadas.` : "Defina orientação, tracker e bifacialidade antes das perdas."}</small></div>
            </div>
            <div className={lossesReady ? "check-item check-ok" : "check-item check-warn"}>
              <span className="check-icon">{lossesReady ? "✓" : "!"}</span>
              <div><strong>{lossesReady ? "Perdas e horizonte revisados" : project.lossesNeedsReview ? "Perdas exigem revisão" : "Perdas ainda não configuradas"}</strong><small>{lossesReady ? "Premissas avançadas registradas no projeto." : "Revise as perdas antes de executar o motor horário."}</small></div>
            </div>
            <div className={sceneReady ? "check-item check-ok" : "check-item check-warn"}>
              <span className="check-icon">{sceneReady ? "✓" : "!"}</span>
              <div><strong>{sceneReady ? sceneApplicable ? "Cena 3D revisada" : "Cena excede o limite atual" : project.sceneNeedsReview ? "Cena exige revisão" : "Cena 3D ainda não configurada"}</strong><small>{sceneReady ? !sceneApplicable ? "A cena automática aceita até 12 campos por planta." : project.sceneConfiguration?.enabled ? `${project.sceneConfiguration.obstacles.length} objeto(s) e ${project.sceneConfiguration.pvFields.length} campo(s) mapeado(s).` : `${project.sceneConfiguration?.pvFields.length ?? 0} campo(s) mapeado(s), sem obstáculos próximos.` : "Confirme a posição de todos os campos antes da simulação."}</small></div>
            </div>
            {hasValidSystem ? (
              <div className="check-item check-ok">
                <span className="check-icon">✓</span>
                <div><strong>Arranjo elétrico validado</strong><small>Módulos, strings e inversores configurados.</small></div>
              </div>
            ) : (
              <div className="check-item check-warn">
                <span className="check-icon">!</span>
                <div><strong>Arranjo elétrico incompleto</strong><small>Selecione módulos, inversores e strings.</small></div>
              </div>
            )}
          </article>
        </section>

        <section className="panel simulation-panel">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">SIMULAÇÕES</span>
              <h2>Resultado da variante</h2>
            </div>
            <div className="project-variant-actions">
              <span className="variant-pill">{project.variant}</span>
              <button className="button button-quiet" type="button" onClick={onDuplicateVariant}>Duplicar como variante</button>
            </div>
          </div>
          {project.simulation ? (
            <div className="simulation-row">
              <span className="simulation-status">✓</span>
              <div><strong>Simulação anual concluída</strong><small>{project.simulation.recordCount.toLocaleString("pt-BR")} passos · {project.simulation.modelVersion}</small></div>
              <div><small>Energia entregue</small><strong>{formatEnergy(project.annualEnergyMwh)}</strong></div>
              <div className="simulation-row-actions">
                <button className="button button-secondary" type="button" onClick={onSimulate}>Ver resultados</button>
                <button className="button button-secondary" type="button" disabled={!currentSimulation} onClick={onOpenEngineering}>Validar</button>
                <button className="button button-primary" type="button" disabled={!currentSimulation} onClick={onOpenReport}>Relatório técnico</button>
              </div>
            </div>
          ) : (
            <div className="empty-simulation">
              <span aria-hidden="true">∿</span>
              <div><strong>Nenhuma simulação concluída</strong><small>Finalize a configuração para processar as 8.760 horas do ano.</small></div>
            </div>
          )}
        </section>
      </div>
    </>
  );
}

type StoredProjects = {
  schemaVersion: 9;
  projects: SolarProject[];
};

function migrateElectricalConfiguration(
  configuration: ElectricalConfiguration,
): ElectricalConfiguration {
  const base: ElectricalConfiguration = {
    ...configuration,
    schemaVersion: 5,
  };
  if (
    (configuration.moduleSnapshot &&
      configuration.moduleSnapshot.id !== configuration.moduleId) ||
    (configuration.inverterSnapshot &&
      configuration.inverterSnapshot.id !== configuration.inverterId)
  ) {
    return base;
  }
  try {
    const moduleSpec =
      configuration.moduleSnapshot ?? findModule(configuration.moduleId);
    const inverterSpec =
      configuration.inverterSnapshot ?? findInverter(configuration.inverterId);
    return withEquipmentSnapshots(base, moduleSpec, inverterSpec);
  } catch {
    // Um ID legado desconhecido é preservado para revisão; nunca substituído.
    return base;
  }
}

function migrateProject(project: SolarProject): SolarProject {
  const reference = resolveClimateSite(project.city, project.state);
  const system = project.system
    ? migrateElectricalConfiguration(project.system)
    : undefined;
  const simulationLatitude = project.simulation?.latitude;
  const simulationLongitude = project.simulation?.longitude;
  const hasSimulationCoordinates =
    Number.isFinite(simulationLatitude) && Number.isFinite(simulationLongitude);
  const location =
    project.location ??
    (hasSimulationCoordinates
      ? {
          address: `${project.city}, ${project.state}, Brasil`,
          city: project.city,
          state: project.state,
          latitude: simulationLatitude!,
          longitude: simulationLongitude!,
          altitudeM: null,
          source: "manual" as const,
        }
      : isResolvedClimateSite(reference)
        ? {
            address: `${project.city}, ${project.state}, Brasil`,
            city: project.city,
            state: project.state,
            latitude: reference.latitude,
            longitude: reference.longitude,
            altitudeM: null,
            source: "preset" as const,
          }
        : undefined);
  const climate =
    project.climate ??
    (project.simulation
      ? {
          source: project.simulation.climateSource,
          label: project.simulation.climateLabel,
          checksum:
            project.simulation.climateChecksum ??
            project.simulation.inputFingerprint,
          year: project.simulation.climateYear,
          recordCount: project.simulation.recordCount,
          intervalMinutes: (project.simulation.intervalMinutes ??
            60) as ProjectClimate["intervalMinutes"],
          annualGhiKwhM2: project.simulation.annualGhiKwhM2,
          timeStandard: project.simulation.climateTimeStandard,
          retrievedAt: project.simulation.climateRetrievedAt,
        }
      : undefined);
  const simulationConfiguration =
    project.simulationConfiguration || project.simulation?.configuration
      ? normalizeSimulationConfiguration(
          project.simulationConfiguration ?? project.simulation?.configuration,
          location?.latitude ?? reference.latitude,
        )
      : undefined;
  const plantConfiguration =
    system && simulationConfiguration
      ? normalizePlantConfiguration(
          project.plantConfiguration ?? project.simulation?.plantConfiguration,
          system,
          simulationConfiguration.tiltDeg,
          simulationConfiguration.azimuthDeg,
          simulationConfiguration.albedo,
        )
      : undefined;
  const primaryOrientation = plantConfiguration
    ? primaryFixedOrientation(plantConfiguration)
    : null;
  const sceneConfiguration =
    system && simulationConfiguration
      ? plantConfiguration
        ? normalizeNearShadingSceneForPlant(
            project.sceneConfiguration ??
              createDefaultNearShadingScene(
                system,
                primaryOrientation?.tiltDeg ?? simulationConfiguration.tiltDeg,
                primaryOrientation?.azimuthDeg ?? simulationConfiguration.azimuthDeg,
              ),
            plantConfiguration,
            system,
            primaryOrientation?.tiltDeg ?? simulationConfiguration.tiltDeg,
            primaryOrientation?.azimuthDeg ?? simulationConfiguration.azimuthDeg,
          )
        : normalizeNearShadingScene(
            project.sceneConfiguration,
            system,
            simulationConfiguration.tiltDeg,
            simulationConfiguration.azimuthDeg,
          )
      : undefined;
  const plantNeedsReview = Boolean(
    project.plantNeedsReview === true ||
      (system && simulationConfiguration && !project.plantConfiguration && !project.simulation?.plantConfiguration),
  );
  const sceneNeedsReview = Boolean(
    project.sceneNeedsReview === true ||
      (system && simulationConfiguration && !project.sceneConfiguration),
  );
  const studyId =
    typeof project.studyId === "string" && project.studyId.trim()
      ? project.studyId
      : project.id;
  const simulationCompletedAt =
    typeof project.simulationCompletedAt === "string" &&
    !Number.isNaN(Date.parse(project.simulationCompletedAt))
      ? project.simulationCompletedAt
      : undefined;
  const normalizedProject: SolarProject = {
    ...project,
    studyId,
    system,
    location,
    climate,
    simulationConfiguration,
    plantConfiguration,
    plantNeedsReview,
    sceneConfiguration,
    sceneNeedsReview,
    lossesNeedsReview: project.lossesNeedsReview ?? false,
    simulationCompletedAt,
    reportSettings: project.reportSettings
      ? normalizeReportSettings(project.reportSettings)
      : undefined,
    engineeringStudy: project.engineeringStudy
      ? normalizeEngineeringStudy(project.engineeringStudy)
      : undefined,
  };
  if (project.status === "Concluído" && (!system || !project.simulation)) {
    return {
      ...normalizedProject,
      annualEnergyMwh: null,
      performanceRatio: null,
      simulationCompletedAt: undefined,
      status: "Em configuração",
      progress: system ? 68 : climate ? 56 : 48,
    };
  }
  if (
    project.status === "Concluído" &&
    (plantNeedsReview || !isProjectSimulationCurrent(normalizedProject))
  ) {
    return {
      ...normalizedProject,
      sceneNeedsReview: true,
      status: "Requer atenção",
      progress: plantNeedsReview ? 74 : 84,
    };
  }
  return {
    ...normalizedProject,
  };
}

function migrateStoredProjects(value: unknown) {
  if (
    value &&
    typeof value === "object" &&
    "schemaVersion" in value &&
    typeof (value as { schemaVersion?: unknown }).schemaVersion === "number" &&
    (value as { schemaVersion: number }).schemaVersion > 9
  ) {
    return null;
  }
  const projects = Array.isArray(value)
    ? value
    : value &&
        typeof value === "object" &&
        "projects" in value &&
        Array.isArray((value as StoredProjects).projects)
      ? (value as StoredProjects).projects
      : null;
  return projects?.map((project) => migrateProject(project as SolarProject)) ?? null;
}

export default function Dashboard() {
  // O portfólio começa vazio de propósito. Projetos demonstrativos só entram
  // depois que o navegador confirma que não há uma cópia local; assim o SSR e
  // o primeiro frame nunca apresentam exemplos como se fossem dados do usuário.
  const [projects, setProjects] = useState<SolarProject[]>([]);
  const [equipmentLibrary, setEquipmentLibrary] =
    useState<EquipmentLibrary>(EMPTY_EQUIPMENT_LIBRARY);
  const [equipmentStorageState, setEquipmentStorageState] = useState<
    "loading" | "ready" | "error"
  >("loading");
  const [storageState, setStorageState] = useState<
    "loading" | "ready" | "recovery-error" | "write-error"
  >("loading");
  const [cloudStorageState, setCloudStorageState] =
    useState<CloudStorageState>("checking");
  const hadStoredProjectsRef = useRef(false);
  const cloudHydrationStartedRef = useRef(false);
  const cloudRevisionsRef = useRef(new Map<string, number>());
  const cloudAccessRef = useRef(new Map<string, CloudProjectAccessRole>());
  const [cloudAccessByProject, setCloudAccessByProject] = useState(
    () => new Map<string, CloudProjectAccessRole>(),
  );
  const cloudSnapshotsRef = useRef(new Map<string, string>());
  const cloudSyncSequenceRef = useRef<Promise<void>>(Promise.resolve());
  const projectsRef = useRef(projects);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"Todos" | ProjectStatus>("Todos");
  const [wizardOpen, setWizardOpen] = useState(false);
  const [pvsystImportPreview, setPvsystImportPreview] =
    useState<PvsystImportPreview | null>(null);
  const [wizardStep, setWizardStep] = useState(1);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<ProjectDraft>(EMPTY_DRAFT);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [deletingProjectId, setDeletingProjectId] = useState<string | null>(
    null,
  );
  const [workspaceView, setWorkspaceView] =
    useState<WorkspaceView>("overview");
  // Carregado na primeira renderização a partir do navegador. Configuração
  // corrompida volta ao padrão dentro de `loadWorkspaceSettings`, em vez de
  // derrubar a aplicação inteira numa área acessória.
  const [workspaceSettings, setWorkspaceSettings] = useState<WorkspaceSettings>(
    () => loadWorkspaceSettings(),
  );

  const persistWorkspaceSettings = (next: WorkspaceSettings) => {
    setWorkspaceSettings(next);
    saveWorkspaceSettings(next);
  };
  const [engineeringInitialTab, setEngineeringInitialTab] =
    useState<EngineeringTab>("overview");
  const [equipmentReturnView, setEquipmentReturnView] =
    useState<WorkspaceView>("overview");
  const [toast, setToastState] = useState<string | null>(null);
  const [toastTone, setToastTone] = useState<"success" | "error">("success");
  const setToast = useCallback(
    (message: string | null, tone: "success" | "error" = "success") => {
      setToastState(message);
      setToastTone(tone);
    },
    [],
  );

  useEffect(() => {
    projectsRef.current = projects;
  }, [projects]);

  useEffect(() => {
    let cancelled = false;
    loadEquipmentLibrary()
      .then((library) => {
        if (cancelled) return;
        setEquipmentLibrary(library);
        setEquipmentStorageState("ready");
      })
      .catch(() => {
        if (cancelled) return;
        setEquipmentStorageState("error");
        setToast(
          "O catálogo importado deste navegador não pôde ser aberto. Os equipamentos de referência continuam disponíveis.",
          "error",
        );
      });
    return () => {
      cancelled = true;
    };
  }, [setToast]);

  useEffect(() => {
    const hydrationTimer = window.setTimeout(() => {
      try {
        const saved = window.localStorage.getItem("pvbr-projects");
        hadStoredProjectsRef.current = Boolean(saved);
        if (saved) {
          const parsed = JSON.parse(saved) as unknown;
          if (
            parsed &&
            typeof parsed === "object" &&
            "schemaVersion" in parsed &&
            ((parsed as { schemaVersion?: unknown }).schemaVersion === 5 ||
              (parsed as { schemaVersion?: unknown }).schemaVersion === 6 ||
              (parsed as { schemaVersion?: unknown }).schemaVersion === 7 ||
              (parsed as { schemaVersion?: unknown }).schemaVersion === 8)
          ) {
            const sourceVersion = (parsed as { schemaVersion: number }).schemaVersion;
            const backupKey = `pvbr-projects-v${sourceVersion}-backup`;
            if (!window.localStorage.getItem(backupKey)) {
              window.localStorage.setItem(backupKey, saved);
            }
          }
          const migrated = migrateStoredProjects(parsed);
          if (!migrated) throw new Error("Formato local incompatível.");
          setProjects(migrated);
        } else {
          setProjects(SAMPLE_PROJECTS);
        }
        setStorageState("ready");
      } catch {
        setStorageState("recovery-error");
        setToast("Os projetos locais não puderam ser lidos. O conteúdo original foi preservado e não será sobrescrito.", "error");
      }
    }, 0);

    return () => window.clearTimeout(hydrationTimer);
  }, [setToast]);

  useEffect(() => {
    if (
      (storageState !== "ready" && storageState !== "write-error") ||
      cloudHydrationStartedRef.current
    ) {
      return;
    }
    cloudHydrationStartedRef.current = true;
    let cancelled = false;

    const hydrateCloud = async () => {
      try {
        const response = await loadCloudProjects<SolarProject>();
        if (cancelled) return;
        if (response === null) {
          setCloudStorageState("local");
          return;
        }

        const revisions = new Map<string, number>();
        const access = new Map<string, CloudProjectAccessRole>();
        const snapshots = new Map<string, string>();
        if (response.projects.length > 0) {
          const cloudProjects = response.projects.map((record) => {
            const migrated = migrateStoredProjects({
              schemaVersion: record.payloadSchemaVersion,
              projects: [record.payload],
            })?.[0];
            if (!migrated) {
              throw new Error(`O projeto ${record.name} usa um formato incompatível.`);
            }
            revisions.set(record.id, record.revision);
            access.set(record.id, record.accessRole);
            snapshots.set(record.id, JSON.stringify(migrated));
            return migrated;
          });
          cloudRevisionsRef.current = revisions;
          cloudAccessRef.current = access;
          setCloudAccessByProject(new Map(access));
          cloudSnapshotsRef.current = snapshots;
          setProjects(cloudProjects);
        } else if (hadStoredProjectsRef.current) {
          for (const project of projectsRef.current) {
            const result = await createCloudProject(project, 9, "import-local");
            if (result.status !== "ok") {
              throw new Error("Um projeto local já existe na nuvem com outra revisão.");
            }
            revisions.set(project.id, result.project.revision);
            access.set(project.id, "owner");
            snapshots.set(project.id, JSON.stringify(project));
          }
          cloudRevisionsRef.current = revisions;
          cloudAccessRef.current = access;
          setCloudAccessByProject(new Map(access));
          cloudSnapshotsRef.current = snapshots;
          setToast("Projetos locais migrados para a nuvem com histórico de revisão.");
        } else {
          // Os exemplos não são projetos do usuário. Só serão criados na nuvem
          // depois que forem realmente alterados.
          cloudSnapshotsRef.current = new Map(
            projectsRef.current.map((project) => [project.id, JSON.stringify(project)]),
          );
        }
        if (!cancelled) setCloudStorageState("cloud");
      } catch (error) {
        if (cancelled) return;
        if (error instanceof CloudProjectStorageError && error.status === 401) {
          setCloudStorageState("local");
          return;
        }
        setCloudStorageState("error");
        setToast(
          error instanceof Error
            ? `A nuvem não pôde ser sincronizada: ${error.message}`
            : "A nuvem não pôde ser sincronizada. O backup local foi preservado.",
          "error",
        );
      }
    };

    void hydrateCloud();
    return () => {
      cancelled = true;
    };
  }, [setToast, storageState]);

  useEffect(() => {
    if (cloudStorageState !== "cloud") return;
    const projectsSnapshot = structuredClone(projects);
    const timer = window.setTimeout(() => {
      cloudSyncSequenceRef.current = cloudSyncSequenceRef.current
        .then(async () => {
          const currentIds = new Set(projectsSnapshot.map((project) => project.id));
          for (const [id, revision] of cloudRevisionsRef.current) {
            if (currentIds.has(id)) continue;
            if (cloudAccessRef.current.get(id) !== "owner") continue;
            const result = await deleteCloudProject(id, revision);
            if (result.status === "conflict") {
              throw new Error("Outro dispositivo alterou um projeto removido.");
            }
            cloudRevisionsRef.current.delete(id);
            cloudAccessRef.current.delete(id);
            setCloudAccessByProject((current) => {
              const next = new Map(current);
              next.delete(id);
              return next;
            });
            cloudSnapshotsRef.current.delete(id);
          }

          for (const project of projectsSnapshot) {
            const snapshot = JSON.stringify(project);
            if (cloudSnapshotsRef.current.get(project.id) === snapshot) continue;
            const revision = cloudRevisionsRef.current.get(project.id);
            const accessRole = cloudAccessRef.current.get(project.id);
            if (revision && accessRole !== "owner" && accessRole !== "editor") {
              continue;
            }
            const result = revision
              ? await updateCloudProject(project, 9, revision)
              : await createCloudProject(project, 9);
            if (result.status === "conflict") {
              throw new Error(
                `O projeto “${project.name}” foi alterado em outro dispositivo. Recarregue antes de continuar.`,
              );
            }
            if (result.status !== "ok") {
              throw new Error(`O projeto “${project.name}” não foi encontrado na nuvem.`);
            }
            cloudRevisionsRef.current.set(project.id, result.project.revision);
            cloudAccessRef.current.set(
              project.id,
              result.project.accessRole ?? accessRole ?? "owner",
            );
            setCloudAccessByProject((current) => {
              const next = new Map(current);
              next.set(
                project.id,
                result.project.accessRole ?? accessRole ?? "owner",
              );
              return next;
            });
            cloudSnapshotsRef.current.set(project.id, snapshot);
          }
        })
        .catch((error: unknown) => {
          setCloudStorageState("error");
          setToast(
            error instanceof Error
              ? error.message
              : "A sincronização em nuvem falhou. O backup local foi preservado.",
            "error",
          );
        });
    }, 900);
    return () => window.clearTimeout(timer);
  }, [cloudStorageState, projects, setToast]);

  useEffect(() => {
    if (storageState !== "ready" && storageState !== "write-error") return;
    const stored: StoredProjects = { schemaVersion: 9, projects };
    let noticeTimer: number | undefined;
    try {
      window.localStorage.setItem("pvbr-projects", JSON.stringify(stored));
      if (storageState === "write-error") {
        noticeTimer = window.setTimeout(() => {
          setStorageState("ready");
          setToast("Os projetos voltaram a ser salvos neste navegador.");
        }, 0);
      }
    } catch {
      noticeTimer = window.setTimeout(
        () => {
          setStorageState("write-error");
          setToast("O navegador não conseguiu salvar os projetos localmente. Reduza os dados armazenados e tente novamente.", "error");
        },
        0,
      );
    }
    return () => {
      if (noticeTimer !== undefined) window.clearTimeout(noticeTimer);
    };
  }, [projects, setToast, storageState]);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(null), 3600);
    return () => window.clearTimeout(timeout);
  }, [setToast, toast]);

  useEffect(() => {
    if (!wizardOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setWizardOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [wizardOpen]);

  const filteredProjects = useMemo(() => {
    const search = normalize(query);
    return projects.filter((project) => {
      const matchesFilter = filter === "Todos" || project.status === filter;
      const haystack = normalize(
        project.name + " " + project.client + " " + project.city + " " + project.state,
      );
      return matchesFilter && haystack.includes(search);
    });
  }, [filter, projects, query]);

  const totalCapacity = projects.reduce((sum, project) => sum + project.capacityKwp, 0);
  const completed = projects.filter((project) => project.status === "Concluído").length;
  const attention = projects.filter((project) => project.status === "Requer atenção").length;
  const projectsWithResults = projects.filter(
    (project) =>
      project.status === "Concluído" &&
      project.annualEnergyMwh !== null &&
      project.performanceRatio !== null,
  );
  const portfolioMonthlyEnergy = Array.from({ length: 12 }, (_, monthIndex) =>
    projectsWithResults.reduce(
      (sum, project) =>
        sum + (project.simulation?.monthly[monthIndex]?.energyKwh ?? 0),
      0,
    ),
  );
  const portfolioMonthlyMaximum = Math.max(1, ...portfolioMonthlyEnergy);
  const totalAnnualEnergy = projectsWithResults.reduce(
    (sum, project) => sum + (project.annualEnergyMwh ?? 0),
    0,
  );
  const averagePerformanceRatio = projectsWithResults.length
    ? projectsWithResults.reduce(
        (sum, project) => sum + (project.performanceRatio ?? 0),
        0,
      ) / projectsWithResults.length
    : null;
  const selectedProject = projects.find((project) => project.id === selectedProjectId) ?? null;
  const selectedAccessRole = selectedProjectId
    ? cloudAccessByProject.get(selectedProjectId) ?? "owner"
    : "owner";
  const selectedProjectReadOnly =
    selectedAccessRole === "reviewer" || selectedAccessRole === "viewer";
  const ensureProjectWritable = useCallback(
    (projectId: string | null = selectedProjectId) => {
      if (!projectId) return false;
      const role = cloudAccessRef.current.get(projectId) ?? "owner";
      if (role === "owner" || role === "editor") return true;
      setToast(
        role === "reviewer"
          ? "Este projeto foi compartilhado para revisao. Voce pode comentar e aprovar, mas nao alterar o snapshot tecnico."
          : "Este projeto foi compartilhado somente para visualizacao.",
        "error",
      );
      return false;
    },
    [selectedProjectId, setToast],
  );
  const draftLatitude = Number(draft.latitude.replace(",", "."));
  const draftLongitude = Number(draft.longitude.replace(",", "."));
  const draftLocationValid =
    draft.city.trim().length > 0 &&
    /^[A-Z]{2}$/.test(draft.state) &&
    Number.isFinite(draftLatitude) &&
    Number.isFinite(draftLongitude) &&
    draftLatitude >= -34 &&
    draftLatitude <= 6 &&
    draftLongitude >= -75 &&
    draftLongitude <= -32;

  const openProject = (projectId: string) => {
    setSelectedProjectId(projectId);
    setWorkspaceView("overview");
  };

  const openNewProject = () => {
    setEditingId(null);
    setDraft(EMPTY_DRAFT);
    setWizardStep(1);
    setWizardOpen(true);
  };

  const exportProjectsBundle = () => {
    const payload: StoredProjects = { schemaVersion: 9, projects };
    const { bundle, errors } = exportProjectBundle(payload);
    if (!bundle) {
      setToast(errors[0]?.message ?? "Nada a exportar.", "error");
      return;
    }
    const blob = new Blob([serializeProjectBundle(bundle)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `pvbr-projetos-${bundle.exportedAt.slice(0, 10)}.pvbr.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    setToast(
      `${bundle.projectCount} projeto(s) exportados com checksum ${bundle.checksum}.`,
    );
  };

  /**
   * A importação NUNCA sobrescreve trabalho existente.
   *
   * Um pacote costuma voltar para a mesma máquina de onde saiu, e ali os
   * identificadores colidem. Substituir seria destruir o que o projetista fez
   * desde o backup, de forma irreversível e sem aviso. Então projeto que colide
   * entra como cópia, com identificador novo, e o original fica intacto: o
   * usuário compara e apaga o que não quiser.
   */
  const importProjectsBundle = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length === 0) return;

    const jsonFiles = files.filter((file) => /\.json$/i.test(file.name));
    if (jsonFiles.length > 0 && files.length !== 1) {
      setToast(
        "Importe o pacote PVBR JSON sozinho, ou selecione um .PRJ com suas variantes .VCi.",
        "error",
      );
      return;
    }

    if (jsonFiles.length === 0) {
      if (files.length > PVSYST_MAX_FILES) {
        setToast(
          `Selecione no máximo ${PVSYST_MAX_FILES} arquivos PVsyst por importação.`,
          "error",
        );
        return;
      }
      const oversized = files.find((file) => file.size > PVSYST_MAX_FILE_BYTES);
      if (oversized) {
        setToast(
          `${oversized.name} excede o limite de ${Math.round(PVSYST_MAX_FILE_BYTES / 1024 / 1024)} MB.`,
          "error",
        );
        return;
      }
      try {
        const sources = await Promise.all(
          files.map(async (file) => {
            const decoded = decodePvsystBytes(
              new Uint8Array(await file.arrayBuffer()),
            );
            return {
              name: file.name,
              contents: decoded.contents,
              encoding: decoded.encoding,
            };
          }),
        );
        const { preview, errors } = createPvsystImportPreview(sources);
        if (!preview) {
          setToast(errors[0]?.message ?? "Arquivo PVsyst invalido.", "error");
          return;
        }
        setPvsystImportPreview(preview);
        return;
      } catch {
        setToast("Não foi possível ler os arquivos PVsyst selecionados.", "error");
        return;
      }
    }

    const file = jsonFiles[0];
    let contents: string;
    try {
      contents = await file.text();
    } catch {
      setToast("Não foi possível ler o arquivo selecionado.", "error");
      return;
    }
    const { result, errors } = importProjectBundle(contents);
    if (!result) {
      setToast(errors[0]?.message ?? "Pacote inválido.", "error");
      return;
    }
    // A migração é a MESMA do armazenamento local: o pacote transporta o
    // documento cru justamente para não existir um segundo caminho a divergir.
    const migrated = migrateStoredProjects(result.payload);
    if (!migrated) {
      setToast(
        "O pacote foi aberto, mas seus projetos estão num formato que esta versão não migra.",
        "error",
      );
      return;
    }
    // `projectsRef` acompanha o estado; a junção precisa do valor corrente
    // ANTES de avisar quantas cópias houve.
    const { merged, copies } = mergeWithoutOverwriting(
      projectsRef.current,
      migrated,
    );
    const copyCount = copies;
    setProjects(merged);
    setToast(
      [
        `${migrated.length} projeto(s) importados`,
        copyCount > 0
          ? `${copyCount} como cópia por identificador repetido`
          : null,
        result.modelDrift ? "resultados de outro motor: recalcule" : null,
      ]
        .filter(Boolean)
        .join(" · "),
      result.modelDrift ? "error" : "success",
    );
  };

  const confirmPvsystImport = () => {
    if (!pvsystImportPreview || pvsystImportPreview.blockers.length > 0) return;
    const drafts = createPvsystProjectDrafts(pvsystImportPreview);
    const studyId = `projeto-${crypto.randomUUID()}`;
    const importedAt = new Date().toISOString();
    const importedProjects: SolarProject[] = drafts.map((draft, index) => ({
      id: index === 0 ? studyId : `projeto-${crypto.randomUUID()}`,
      studyId,
      name: draft.name,
      client: "Cliente não informado",
      city: draft.city,
      state: draft.state,
      type: "Solo",
      capacityKwp: draft.capacityKwp,
      annualEnergyMwh: null,
      performanceRatio: null,
      status: "Requer atenção",
      updated: "Hoje, agora",
      variant: draft.variant,
      progress: draft.location ? 48 : 24,
      location: draft.location,
      systemTypePreference: "on-grid",
      pvsystImport: {
        ...draft.provenance,
        importedAt,
      },
    }));
    setProjects((current) => [...importedProjects, ...current]);
    setSelectedProjectId(importedProjects[0]?.id ?? null);
    setWorkspaceView("overview");
    setPvsystImportPreview(null);
    setToast(
      `${importedProjects.length} projeto(s) PVsyst criado(s) sem sobrescrever o portfólio · revise clima, potência e sistema.`,
    );
  };

  const openProjectConfiguration = (project: SolarProject) => {
    if (!ensureProjectWritable(project.id)) return;
    const reference = resolveClimateSite(project.city, project.state);
    const location =
      project.location ??
      (isResolvedClimateSite(reference)
        ? {
            address: `${project.city}, ${project.state}, Brasil`,
            city: project.city,
            state: project.state,
            latitude: reference.latitude,
            longitude: reference.longitude,
            altitudeM: null,
            source: "preset" as const,
          }
        : null);
    setEditingId(project.id);
    setDraft({
      name: project.name,
      client: project.client,
      type: project.type,
      variant: project.variant,
      city: project.city,
      state: project.state,
      climateSource:
        project.climate?.source === "nasa-power"
          ? "NASA POWER"
          : project.climate?.source === "demo"
            ? "Cenário demonstrativo"
            : project.climate?.source === "inmet"
              ? "INMET (arquivo oficial)"
            : project.climate?.source === "csv"
              ? "Importar CSV"
              : "NASA POWER",
      climateYear: project.climate?.year ?? 2023,
      address: location?.address ?? "",
      latitude: location ? String(location.latitude) : "",
      longitude: location ? String(location.longitude) : "",
      altitude:
        location?.altitudeM === null || location?.altitudeM === undefined
          ? ""
          : String(location.altitudeM),
      locationSource: location?.source ?? "manual",
      capacity: project.capacityKwp.toLocaleString("pt-BR"),
      connection:
        (project.system?.systemType ?? project.systemTypePreference) === "off-grid"
          ? "off-grid"
          : (project.system?.systemType ?? project.systemTypePreference) === "hybrid"
            ? "hybrid"
            : (project.system?.systemType ?? project.systemTypePreference) === "pumping"
              ? "pumping"
              : "on-grid",
    });
    setWizardStep(project.progress >= 48 ? 3 : 2);
    setWizardOpen(true);
  };

  const saveProject = () => {
    if (editingId && !ensureProjectWritable(editingId)) return;
    if (!draftLocationValid) {
      setWizardStep(2);
      setToast("Revise as coordenadas do projeto antes de salvar.");
      return;
    }
    const capacity = Number.parseFloat(draft.capacity.replace(".", "").replace(",", ".")) || 0;
    const latitude = Number(draft.latitude.replace(",", "."));
    const longitude = Number(draft.longitude.replace(",", "."));
    const altitudeValue = draft.altitude.trim()
      ? Number(draft.altitude.replace(",", "."))
      : null;
    const location: ProjectLocation = {
      address: draft.address,
      city: draft.city,
      state: draft.state,
      latitude,
      longitude,
      altitudeM:
        altitudeValue !== null && Number.isFinite(altitudeValue)
          ? altitudeValue
          : null,
      source: draft.locationSource,
    };
    if (editingId) {
      const previousProject = projects.find((project) => project.id === editingId);
      const systemTypePreference = draft.connection as NonNullable<
        ElectricalConfiguration["systemType"]
      >;
      const invalidatesSystem = Boolean(
        previousProject &&
          (previousProject.type !== draft.type ||
            Math.abs(previousProject.capacityKwp - capacity) > 0.001 ||
            (previousProject.system?.systemType ?? previousProject.systemTypePreference ?? "on-grid") !== systemTypePreference),
      );
      const desiredClimateSource =
        draft.climateSource === "NASA POWER"
          ? "nasa-power"
          : draft.climateSource === "INMET (arquivo oficial)"
            ? "inmet"
          : draft.climateSource === "Cenário demonstrativo"
            ? "demo"
            : "csv";
      const invalidatesLocation = Boolean(
        previousProject &&
          (previousProject.city !== draft.city ||
            previousProject.state !== draft.state ||
            !previousProject.location ||
            Math.abs(previousProject.location.latitude - latitude) > 0.00001 ||
            Math.abs(previousProject.location.longitude - longitude) > 0.00001),
      );
      const invalidatesClimate = Boolean(
        previousProject &&
          (invalidatesLocation ||
            previousProject.climate?.source !== desiredClimateSource ||
            (desiredClimateSource === "nasa-power" &&
              previousProject.climate?.year !== draft.climateYear)),
      );
      setProjects((current) =>
        current.map((project) =>
          project.id === editingId
            ? {
                ...project,
                name: draft.name,
                client: draft.client || "Cliente não informado",
                city: draft.city,
                state: draft.state,
                type: draft.type,
                capacityKwp: capacity,
                variant: draft.variant,
                systemTypePreference,
                location,
                ...(invalidatesSystem
                  ? {
                      system: undefined,
                      plantConfiguration: undefined,
                      plantNeedsReview: false,
                      climate: invalidatesClimate ? undefined : project.climate,
                      lossesNeedsReview: Boolean(project.simulationConfiguration),
                      sceneNeedsReview: Boolean(project.sceneConfiguration),
                      simulation: undefined,
                      simulationCompletedAt: undefined,
                      annualEnergyMwh: null,
                      performanceRatio: null,
                      status: "Em configuração" as const,
                      progress: invalidatesClimate ? 48 : 56,
                    }
                  : invalidatesClimate
                    ? {
                        climate: undefined,
                        lossesNeedsReview: Boolean(project.simulationConfiguration),
                        sceneNeedsReview: Boolean(
                          project.sceneNeedsReview ||
                            (invalidatesLocation && project.sceneConfiguration),
                        ),
                        simulation: undefined,
                        simulationCompletedAt: undefined,
                        annualEnergyMwh: null,
                        performanceRatio: null,
                        status: "Em configuração" as const,
                        progress: 48,
                      }
                  : {
                      status:
                        project.status === "Rascunho"
                          ? ("Em configuração" as const)
                          : project.status,
                      progress: Math.max(project.progress, 48),
                    }),
                updated: "Hoje, agora",
              }
            : project,
        ),
      );
      setToast(
        invalidatesSystem
          ? "Dados de engenharia alterados. Sistema e resultados anteriores foram invalidados."
          : invalidatesClimate
            ? "Local ou fonte climática alterados. O sistema foi preservado e a simulação foi invalidada."
          : "Configuração atualizada com sucesso.",
      );
      if (invalidatesClimate) setWorkspaceView("climate");
    } else {
      const newProjectId = `projeto-${crypto.randomUUID()}`;
      const newProject: SolarProject = {
        id: newProjectId,
        studyId: newProjectId,
        name: draft.name,
        client: draft.client || "Cliente não informado",
        city: draft.city,
        state: draft.state,
        type: draft.type,
        capacityKwp: capacity,
        annualEnergyMwh: null,
        performanceRatio: null,
        status: "Em configuração",
        updated: "Hoje, agora",
        variant: draft.variant,
        progress: 48,
        location,
        systemTypePreference: draft.connection as NonNullable<
          ElectricalConfiguration["systemType"]
        >,
      };
      setProjects((current) => [newProject, ...current]);
      setSelectedProjectId(newProject.id);
      setWorkspaceView("climate");
      setToast("Projeto criado. Agora vamos validar a série climática do local.");
    }
    setWizardOpen(false);
  };

  const saveElectricalSystem = (
    configuration: ElectricalConfiguration,
    calculation: ElectricalCalculation,
  ) => {
    if (!ensureProjectWritable()) return;
    if (!selectedProjectId) return;
    const currentProject = projects.find(
      (project) => project.id === selectedProjectId,
    );
    const normalizedConfiguration =
      migrateElectricalConfiguration(configuration);
    const selectedBattery = resolveBattery(normalizedConfiguration);
    const baseSimulation = normalizeSimulationConfiguration(
      currentProject?.simulationConfiguration,
      currentProject?.location?.latitude ?? -20,
    );
    const syncedSimulationConfiguration: SimulationConfiguration = {
      ...baseSimulation,
      systemType: normalizedConfiguration.systemType ?? "on-grid",
      batteryCapacityKwh: selectedBattery
        ? (calculation.batteryUsableCapacityKwh ?? 0)
        : 0,
      batteryEfficiencyPercent:
        selectedBattery?.roundTripEfficiencyPercent ??
        baseSimulation.batteryEfficiencyPercent,
      batteryMaxChargeKw: selectedBattery
        ? (calculation.batteryMaxChargePowerKw ?? 0)
        : 0,
      batteryMaxDischargeKw: selectedBattery
        ? (calculation.batteryMaxDischargePowerKw ?? 0)
        : 0,
      auxiliaryGeneratorCapacityKw:
        normalizedConfiguration.auxiliaryGeneratorCapacityKw ?? 0,
      auxiliaryGeneratorMinimumLoadPercent:
        normalizedConfiguration.auxiliaryGeneratorMinimumLoadPercent ??
        baseSimulation.auxiliaryGeneratorMinimumLoadPercent,
      waterDemandM3PerDay:
        normalizedConfiguration.waterDemandM3PerDay ??
        baseSimulation.waterDemandM3PerDay,
      waterHeadM:
        normalizedConfiguration.waterHeadM ?? baseSimulation.waterHeadM,
      pumpEfficiencyPercent:
        normalizedConfiguration.pumpEfficiencyPercent ??
        baseSimulation.pumpEfficiencyPercent,
      pumpNominalPowerKw:
        normalizedConfiguration.pumpNominalPowerKw ??
        baseSimulation.pumpNominalPowerKw,
      pumpMinimumPowerPercent:
        normalizedConfiguration.pumpMinimumPowerPercent ??
        baseSimulation.pumpMinimumPowerPercent,
      pumpMaximumFlowM3h:
        normalizedConfiguration.pumpMaximumFlowM3h ??
        baseSimulation.pumpMaximumFlowM3h,
      waterTankCapacityM3:
        normalizedConfiguration.waterTankCapacityM3 ??
        baseSimulation.waterTankCapacityM3,
      waterTankInitialFillPercent:
        normalizedConfiguration.waterTankInitialFillPercent ??
        baseSimulation.waterTankInitialFillPercent,
      pumpOperatingCurve:
        normalizedConfiguration.pumpOperatingCurve ??
        baseSimulation.pumpOperatingCurve,
    };
    const changed =
      !currentProject?.system ||
      JSON.stringify(currentProject.system) !==
        JSON.stringify(normalizedConfiguration) ||
      JSON.stringify(currentProject.simulationConfiguration) !==
        JSON.stringify(syncedSimulationConfiguration);
    setProjects((current) =>
      current.map((project) =>
        project.id === selectedProjectId
          ? changed
            ? {
              ...project,
              system: normalizedConfiguration,
              simulationConfiguration: syncedSimulationConfiguration,
              capacityKwp: calculation.dcPowerKw,
              plantNeedsReview: true,
              lossesNeedsReview: Boolean(project.simulationConfiguration),
              sceneNeedsReview: Boolean(project.sceneConfiguration),
              annualEnergyMwh: null,
              performanceRatio: null,
              simulation: undefined,
              simulationCompletedAt: undefined,
              status: "Em configuração",
              progress: 68,
              updated: "Hoje, agora",
            }
            : {
                ...project,
                system: normalizedConfiguration,
                updated: "Hoje, agora",
              }
          : project,
      ),
    );
    setWorkspaceView(changed ? "fields" : "overview");
    setToast(
      changed
        ? "Sistema elétrico salvo. Agora distribua strings e inversores entre os campos FV."
        : "Sistema conferido sem alterar o resultado existente.",
    );
  };

  const saveClimateSetup = (
    location: ProjectLocation,
    climate: ProjectClimate,
  ) => {
    if (!ensureProjectWritable()) return;
    if (!selectedProjectId) return;
    const currentProject = projects.find(
      (project) => project.id === selectedProjectId,
    );
    const locationChanged = Boolean(
      !currentProject?.location ||
        currentProject.location.city !== location.city ||
        currentProject.location.state !== location.state ||
        Math.abs(currentProject.location.latitude - location.latitude) > 0.00001 ||
        Math.abs(currentProject.location.longitude - location.longitude) > 0.00001,
    );
    const climateChanged = Boolean(
      locationChanged ||
        !currentProject?.climate ||
        currentProject.climate.source !== climate.source ||
        currentProject.climate.year !== climate.year ||
        currentProject.climate.checksum !== climate.checksum,
    );
    setProjects((current) =>
      current.map((project) =>
        project.id === selectedProjectId
          ? climateChanged
            ? {
                ...project,
                city: location.city || project.city,
                state: location.state || project.state,
                location,
                climate,
                lossesNeedsReview: Boolean(project.simulationConfiguration),
                sceneNeedsReview: Boolean(
                  project.sceneNeedsReview ||
                    (locationChanged && project.sceneConfiguration),
                ),
                simulation: undefined,
                simulationCompletedAt: undefined,
                annualEnergyMwh: null,
                performanceRatio: null,
                status: "Em configuração",
                progress: project.system
                  ? project.plantConfiguration && !project.plantNeedsReview
                    ? 74
                    : 68
                  : 56,
                updated: "Hoje, agora",
              }
            : {
                ...project,
                location,
                climate,
                updated: "Hoje, agora",
              }
          : project,
      ),
    );
    setWorkspaceView(
      currentProject?.system
        ? !currentProject.plantConfiguration || currentProject.plantNeedsReview
          ? "fields"
          : climateChanged
            ? "losses"
            : "overview"
        : "system",
    );
    setToast(
      !climateChanged
        ? "Série climática conferida. O resultado existente foi preservado."
        : currentProject?.system
        ? !currentProject.plantConfiguration || currentProject.plantNeedsReview
          ? "Local e série climática salvos. O sistema foi preservado; agora configure os campos FV."
          : "Local e série climática salvos. O sistema e os campos foram preservados; revise perdas e horizonte."
        : "Clima validado. Agora vamos configurar o arranjo elétrico.",
    );
  };

  const savePlantSetup = (configuration: PlantConfiguration) => {
    if (!ensureProjectWritable()) return;
    if (!selectedProjectId) return;
    const currentProject = projects.find(
      (project) => project.id === selectedProjectId,
    );
    if (!currentProject?.system) return;
    const baseLosses = normalizeSimulationConfiguration(
      currentProject.simulationConfiguration,
      currentProject.location?.latitude ?? -20,
    );
    const normalized = normalizePlantConfiguration(
      configuration,
      currentProject.system,
      baseLosses.tiltDeg,
      baseLosses.azimuthDeg,
      baseLosses.albedo,
    );
    const blocking = validatePlantConfiguration(
      normalized,
      currentProject.system,
    ).find((validation) => validation.severity === "error");
    if (blocking) {
      setToast(blocking.message, "error");
      return;
    }
    const changed = Boolean(
      currentProject.plantNeedsReview ||
        !currentProject.plantConfiguration ||
        plantConfigurationFingerprint(currentProject.plantConfiguration) !==
          plantConfigurationFingerprint(normalized) ||
        (currentProject.simulation &&
          currentProject.simulation.modelVersion !== SIMULATION_MODEL_VERSION),
    );
    const primary = primaryFixedOrientation(normalized);
    const syncedLosses = currentProject.simulationConfiguration
      ? {
          ...baseLosses,
          tiltDeg: primary?.tiltDeg ?? baseLosses.tiltDeg,
          azimuthDeg: primary?.azimuthDeg ?? baseLosses.azimuthDeg,
        }
      : undefined;
    const sceneApplicable = plantSupportsCurrentNearShadingScene(normalized);
    const sceneTilt = primary?.tiltDeg ?? baseLosses.tiltDeg;
    const sceneAzimuth = primary?.azimuthDeg ?? baseLosses.azimuthDeg;
    const normalizedScene = normalizeNearShadingSceneForPlant(
      currentProject.sceneConfiguration ??
        createDefaultNearShadingScene(
          currentProject.system,
          sceneTilt,
          sceneAzimuth,
        ),
      normalized,
      currentProject.system,
      sceneTilt,
      sceneAzimuth,
    );
    const nextScene = sceneApplicable
      ? normalizedScene
      : { ...normalizedScene, enabled: false };
    const sceneNeedsReview = sceneApplicable
      ? changed || currentProject.sceneNeedsReview !== false
      : false;
    setProjects((current) =>
      current.map((project) =>
        project.id === selectedProjectId
          ? changed
            ? {
                ...project,
                plantConfiguration: normalized,
                plantNeedsReview: false,
                simulationConfiguration: syncedLosses,
                sceneConfiguration: nextScene,
                sceneNeedsReview,
                simulation: undefined,
                simulationCompletedAt: undefined,
                annualEnergyMwh: null,
                performanceRatio: null,
                status: "Em configuração",
                progress: project.simulationConfiguration
                  ? sceneNeedsReview
                    ? 84
                    : 92
                  : 74,
                updated: "Hoje, agora",
              }
            : {
                ...project,
                plantConfiguration: normalized,
                plantNeedsReview: false,
                updated: "Hoje, agora",
              }
          : project,
      ),
    );
    const nextView =
      !currentProject.simulationConfiguration || currentProject.lossesNeedsReview
        ? "consumption"
        : sceneNeedsReview
          ? "scene"
          : "overview";
    setWorkspaceView(nextView);
    setToast(
      changed
        ? "Campos atualizados e sincronizados com perdas, horizonte e cenário 3D. Em seguida configure o consumo da instalação."
        : nextView === "consumption"
          ? "Campos revisados sem mudanças. Agora configure o perfil de consumo."
          : "Campos conferidos sem alterar o resultado existente.",
    );
  };

  const openConsumptionFromSidebar = () => {
    if (!selectedProjectId) return;
    const project = projects.find((p) => p.id === selectedProjectId);
    if (!project?.system) {
      setToast("Configure primeiro o arranjo elétrico.");
      return;
    }
    if (!project.plantConfiguration || project.plantNeedsReview) {
      setToast("Configure os campos FV antes de ir para o consumo.");
      return;
    }
    setWorkspaceView("consumption");
  };

  const saveConsumptionSetup = (configuration: SimulationConfiguration) => {
    if (!ensureProjectWritable()) return;
    if (!selectedProjectId) return;
    const currentProject = projects.find(
      (project) => project.id === selectedProjectId,
    );
    if (!currentProject) return;
    const changed = Boolean(
      !currentProject.simulationConfiguration ||
        JSON.stringify(currentProject.simulationConfiguration.consumptionProfile) !==
        JSON.stringify(configuration.consumptionProfile) ||
        (currentProject.simulation &&
          currentProject.simulation.modelVersion !== SIMULATION_MODEL_VERSION),
    );
    setProjects((current) =>
      current.map((project) =>
        project.id === selectedProjectId
          ? changed
            ? {
                ...project,
                simulationConfiguration: configuration,
                simulation: undefined,
                simulationCompletedAt: undefined,
                annualEnergyMwh: null,
                performanceRatio: null,
                status: "Em configuração",
                updated: "Hoje, agora",
              }
            : project
          : project,
      ),
    );
    const nextView = currentProject.lossesNeedsReview ? "losses" : "overview";
    setWorkspaceView(nextView);
    setToast(
      changed
        ? "Perfil de consumo atualizado. Agora revise as perdas do sistema."
        : nextView === "losses"
          ? "Perfil conferido. Por favor, revise as configurações de perdas e horizonte."
          : "Consumo conferido sem alterar o resultado existente."
    );
  };

  const openModuleLayoutFromSidebar = () => {
    if (!selectedProjectId) return;
    const project = projects.find((p) => p.id === selectedProjectId);
    if (!project) return;
    if (!project.system || !project.system.moduleId || !project.system.inverterId) {
      setToast("Configure primeiro o arranjo elétrico.");
      return;
    }
    if (!project.plantConfiguration || project.plantNeedsReview) {
      setToast("Configure os campos FV primeiro.");
      return;
    }
    setWorkspaceView("module-layout");
  };

  const saveModuleLayouts = (moduleLayouts: Record<string, ModuleLayoutConfiguration>) => {
    if (!selectedProjectId) return;
    setProjects((current) =>
      current.map((project) =>
        project.id === selectedProjectId
          ? {
              ...project,
              moduleLayouts,
              simulation: undefined,
              simulationCompletedAt: undefined,
              annualEnergyMwh: null,
              performanceRatio: null,
              status: "Em configuração",
              updated: "Hoje, agora",
            }
          : project
      )
    );
    setWorkspaceView("overview");
    setToast("Arranjo físico (Module Layout) salvo. Resultados precisarão ser reprocessados.");
  };

  const openBatteryFromSidebar = () => {
    if (!selectedProjectId) return;
    const project = projects.find((p) => p.id === selectedProjectId);
    if (!project) return;
    if (!project.system || !project.system.moduleId || !project.system.inverterId) {
      setToast("Configure primeiro o arranjo elétrico.");
      return;
    }
    if (!project.plantConfiguration || project.plantNeedsReview) {
      setToast("Configure os campos FV primeiro.");
      return;
    }
    setWorkspaceView("battery");
  };

  const saveBatterySetup = (configuration: SimulationConfiguration) => {
    if (!ensureProjectWritable()) return;
    if (!selectedProjectId) return;
    const currentProject = projects.find((p) => p.id === selectedProjectId);
    if (!currentProject) return;
    const blocking = validateSimulationConfiguration(configuration).find(
      (validation) => validation.severity === "error",
    );
    if (blocking) {
      setToast(blocking.message, "error");
      return;
    }
    const changed = Boolean(
      !currentProject.simulationConfiguration ||
        currentProject.simulationConfiguration.batteryCapacityKwh !== configuration.batteryCapacityKwh ||
        currentProject.simulationConfiguration.batteryDispatchStrategy !== configuration.batteryDispatchStrategy ||
        currentProject.simulationConfiguration.batteryMaxChargeKw !== configuration.batteryMaxChargeKw ||
        currentProject.simulationConfiguration.batteryMaxDischargeKw !== configuration.batteryMaxDischargeKw ||
        currentProject.simulationConfiguration.batteryEfficiencyPercent !== configuration.batteryEfficiencyPercent ||
        currentProject.simulationConfiguration.batteryInitialStateOfChargePercent !== configuration.batteryInitialStateOfChargePercent ||
        currentProject.simulationConfiguration.batteryMinimumStateOfChargePercent !== configuration.batteryMinimumStateOfChargePercent ||
        currentProject.simulationConfiguration.batteryMaximumStateOfChargePercent !== configuration.batteryMaximumStateOfChargePercent ||
        currentProject.simulationConfiguration.batterySelfDischargePercentPerMonth !== configuration.batterySelfDischargePercentPerMonth ||
        currentProject.simulationConfiguration.batteryInitialStateOfHealthPercent !== configuration.batteryInitialStateOfHealthPercent ||
        currentProject.simulationConfiguration.batteryCalendarDegradationPercentPerYear !== configuration.batteryCalendarDegradationPercentPerYear ||
        currentProject.simulationConfiguration.batteryCycleLifeFullEquivalent !== configuration.batteryCycleLifeFullEquivalent ||
        currentProject.simulationConfiguration.batteryEndOfLifeCapacityPercent !== configuration.batteryEndOfLifeCapacityPercent ||
        currentProject.simulationConfiguration.batteryChargeFromGrid !== configuration.batteryChargeFromGrid ||
        currentProject.simulationConfiguration.peakShavingThresholdKw !== configuration.peakShavingThresholdKw ||
        currentProject.simulationConfiguration.touPeakStartHour !== configuration.touPeakStartHour ||
        currentProject.simulationConfiguration.touPeakEndHour !== configuration.touPeakEndHour
    );
    setProjects((current) =>
      current.map((project) =>
        project.id === selectedProjectId
          ? changed
            ? {
                ...project,
                simulationConfiguration: configuration,
                simulation: undefined,
                simulationCompletedAt: undefined,
                annualEnergyMwh: null,
                performanceRatio: null,
                status: "Em configuração",
                updated: "Hoje, agora",
              }
            : project
          : project
      )
    );
    const nextView = currentProject.lossesNeedsReview ? "losses" : "overview";
    setWorkspaceView(nextView);
    setToast(
      changed
        ? "Baterias atualizadas. Agora revise as perdas do sistema."
        : nextView === "losses"
          ? "Baterias conferidas. Por favor, revise as configurações de perdas e horizonte."
          : "Baterias conferidas sem alterar o resultado existente."
    );
  };

  const openPumpingFromSidebar = () => {
    if (!selectedProjectId) return;
    const project = projects.find((p) => p.id === selectedProjectId);
    if (!project) return;
    if (!project.system || !project.system.moduleId || !project.system.inverterId) {
      setToast("Configure primeiro o arranjo elétrico.");
      return;
    }
    if (!project.plantConfiguration || project.plantNeedsReview) {
      setToast("Configure os campos FV primeiro.");
      return;
    }
    setWorkspaceView("pumping");
  };

  const savePumpingSetup = (configuration: SimulationConfiguration) => {
    if (!ensureProjectWritable()) return;
    if (!selectedProjectId) return;
    const currentProject = projects.find((p) => p.id === selectedProjectId);
    if (!currentProject) return;
    
    setProjects((current) =>
      current.map((project) =>
        project.id === selectedProjectId
          ? {
              ...project,
              simulationConfiguration: configuration,
              simulation: undefined,
              simulationCompletedAt: undefined,
              annualEnergyMwh: null,
              performanceRatio: null,
              status: "Em configuração",
              updated: "Hoje, agora",
            }
          : project
      )
    );
    const nextView = currentProject.lossesNeedsReview ? "losses" : "overview";
    setWorkspaceView(nextView);
    setToast("Bombeamento atualizado. Resultados precisarão ser reprocessados.");
  };

  const saveLossesSetup = (configuration: SimulationConfiguration) => {
    if (!ensureProjectWritable()) return;
    if (!selectedProjectId) return;
    const currentProject = projects.find(
      (project) => project.id === selectedProjectId,
    );
    const normalized = normalizeSimulationConfiguration(
      configuration,
      currentProject?.location?.latitude ?? -20,
    );
    const sceneSupported = Boolean(
      currentProject?.plantConfiguration &&
        plantSupportsCurrentNearShadingScene(
          currentProject.plantConfiguration,
        ),
    );
    const sceneAffected = Boolean(
      sceneSupported &&
        (!currentProject?.sceneConfiguration ||
          currentProject.sceneNeedsReview),
    );
    const changed = Boolean(
      currentProject?.lossesNeedsReview ||
        !currentProject?.simulationConfiguration ||
        JSON.stringify(currentProject.simulationConfiguration) !==
          JSON.stringify(normalized) ||
        (currentProject.simulation &&
          currentProject.simulation.modelVersion !== SIMULATION_MODEL_VERSION),
    );
    setProjects((current) =>
      current.map((project) =>
        project.id === selectedProjectId
          ? changed
            ? {
                ...project,
                simulationConfiguration: normalized,
                lossesNeedsReview: false,
                sceneNeedsReview: sceneAffected,
                simulation: undefined,
                simulationCompletedAt: undefined,
                annualEnergyMwh: null,
                performanceRatio: null,
                status: "Em configuração",
                progress: sceneAffected ? 84 : 92,
                updated: "Hoje, agora",
              }
            : {
                ...project,
                simulationConfiguration: normalized,
                lossesNeedsReview: false,
                sceneNeedsReview: sceneAffected,
                updated: "Hoje, agora",
              }
          : project,
      ),
    );
    setWorkspaceView(sceneAffected ? "scene" : "overview");
    setToast(
      sceneAffected
        ? "Perdas e horizonte salvos. Agora confirme a cena de sombreamento próximo."
        : changed
          ? sceneSupported
            ? "Perdas e horizonte salvos. O projeto está pronto para uma nova simulação."
            : "Perdas e horizonte salvos. A planta excede o limite atual de 12 campos para a cena automática."
          : "Perdas e horizonte conferidos sem alterar o resultado existente.",
    );
  };

  const saveSceneSetup = (scene: NearShadingSceneConfiguration) => {
    if (!ensureProjectWritable()) return;
    if (!selectedProjectId) return;
    const currentProject = projects.find(
      (project) => project.id === selectedProjectId,
    );
    if (!currentProject?.system || !currentProject.simulationConfiguration) return;
    if (
      !currentProject.plantConfiguration ||
      !plantSupportsCurrentNearShadingScene(currentProject.plantConfiguration)
    ) {
      setWorkspaceView("overview");
      setToast(
        "A cena automática aceita no máximo 12 campos por planta.",
      );
      return;
    }
    const primary = primaryFixedOrientation(currentProject.plantConfiguration);
    const sceneTilt =
      primary?.tiltDeg ?? currentProject.simulationConfiguration.tiltDeg;
    const sceneAzimuth =
      primary?.azimuthDeg ?? currentProject.simulationConfiguration.azimuthDeg;
    // Havia aqui um canal lateral: a configuração de simulação viajava
    // escondida dentro do objeto da cena, num campo `_simUpdate` que o tipo
    // não declara, lido com `as any` e apagado em seguida. Nada no projeto
    // jamais o escrevia — a condição nunca era verdadeira e o ramo era código
    // morto. Se algum dia a cena precisar carregar a configuração junto, o
    // caminho é a assinatura do callback, não um campo clandestino que
    // qualquer clonagem ou serialização descarta em silêncio.
    const newSimConfig = currentProject.simulationConfiguration;
    const normalized = normalizeNearShadingSceneForPlant(
      scene,
      currentProject.plantConfiguration,
      currentProject.system,
      sceneTilt,
      sceneAzimuth,
    );
    const changed = Boolean(
      currentProject.sceneNeedsReview ||
        !currentProject.sceneConfiguration ||
        nearShadingSceneFingerprint(currentProject.sceneConfiguration) !==
          nearShadingSceneFingerprint(normalized) ||
        (currentProject.simulation &&
          currentProject.simulation.modelVersion !== SIMULATION_MODEL_VERSION),
    );
    setProjects((current) =>
      current.map((project) =>
        project.id === selectedProjectId
          ? changed
            ? {
                ...project,
                sceneConfiguration: normalized,
                simulationConfiguration: newSimConfig,
                sceneNeedsReview: false,
                simulation: undefined,
                simulationCompletedAt: undefined,
                annualEnergyMwh: null,
                performanceRatio: null,
                status: "Em configuração",
                progress: 92,
                updated: "Hoje, agora",
              }
            : {
                ...project,
                sceneConfiguration: normalized,
                sceneNeedsReview: false,
                updated: "Hoje, agora",
              }
          : project,
      ),
    );
    setWorkspaceView("overview");
    setToast(
      changed
        ? normalized.enabled
          ? "Cena 3D salva. A simulação agora incluirá as sombras dos objetos próximos."
          : "Ausência de obstáculos próximos confirmada. O projeto está pronto para simular."
        : "Cena conferida sem alterar o resultado existente.",
    );
  };

  const completeSimulation = (result: SimulationResult) => {
    if (!ensureProjectWritable()) return;
    if (!selectedProjectId) return;
    setProjects((current) =>
      current.map((project) =>
        project.id === selectedProjectId
          ? {
              ...project,
              climate:
                project.climate?.source === result.climateSource &&
                project.climate.checksum === result.climateChecksum
                  ? project.climate
                  : {
                      source: result.climateSource,
                      label: result.climateLabel,
                      year: result.climateYear,
                      checksum: result.climateChecksum,
                      recordCount: result.recordCount,
                      intervalMinutes: result.intervalMinutes as ProjectClimate["intervalMinutes"],
                      annualGhiKwhM2: result.annualGhiKwhM2,
                      timeStandard: result.climateTimeStandard,
                      retrievedAt: result.climateRetrievedAt,
                      tmyComposition: result.climateTmyComposition,
                    },
              simulation: result,
              plantConfiguration: result.plantConfiguration,
              plantNeedsReview: false,
              simulationConfiguration: result.configuration,
              lossesNeedsReview: false,
              sceneConfiguration: result.sceneConfiguration,
              sceneNeedsReview: false,
              simulationCompletedAt: new Date().toISOString(),
              annualEnergyMwh: result.annualEnergyMwh,
              performanceRatio: result.performanceRatioPercent,
              status: "Concluído",
              progress: 100,
              updated: "Hoje, agora",
            }
          : project,
      ),
    );
    setToast("Simulação horária concluída e resultados salvos no projeto.");
  };

  const openFieldsFromSidebar = () => {
    if (!selectedProject) {
      setToast("Abra um projeto para configurar os campos FV.");
      return;
    }
    if (!selectedProject.location || !selectedProject.climate) {
      setWorkspaceView("climate");
      setToast("Conclua Local e clima antes de configurar os campos FV.");
      return;
    }
    if (
      !selectedProject.system ||
      validateElectricalDesign(selectedProject.system).some(
        (validation) => validation.severity === "error",
      )
    ) {
      setWorkspaceView("system");
      setToast("Valide o sistema elétrico antes de configurar os campos FV.");
      return;
    }
    setWorkspaceView("fields");
  };

  const openLossesFromSidebar = () => {
    if (!selectedProject) {
      setToast("Abra um projeto para configurar perdas e horizonte.");
      return;
    }
    if (!selectedProject.location || !selectedProject.climate) {
      setWorkspaceView("climate");
      setToast("Conclua Local e clima antes de configurar as perdas.");
      return;
    }
    if (
      !selectedProject.system ||
      validateElectricalDesign(selectedProject.system).some(
        (validation) => validation.severity === "error",
      )
    ) {
      setWorkspaceView("system");
      setToast("Valide o sistema elétrico antes de configurar as perdas.");
      return;
    }
    if (!selectedProject.plantConfiguration || selectedProject.plantNeedsReview) {
      setWorkspaceView("fields");
      setToast("Revise os campos FV antes de configurar as perdas.");
      return;
    }
    setWorkspaceView("losses");
  };

  const openSceneFromSidebar = () => {
    if (!selectedProject) {
      setToast("Abra um projeto para configurar a cena 3D.");
      return;
    }
    if (!selectedProject.location || !selectedProject.climate) {
      setWorkspaceView("climate");
      setToast("Conclua Local e clima antes de configurar a cena.");
      return;
    }
    if (
      !selectedProject.system ||
      validateElectricalDesign(selectedProject.system).some(
        (validation) => validation.severity === "error",
      )
    ) {
      setWorkspaceView("system");
      setToast("Valide o sistema elétrico antes de configurar a cena.");
      return;
    }
    if (!selectedProject.plantConfiguration || selectedProject.plantNeedsReview) {
      setWorkspaceView("fields");
      setToast("Revise os campos FV antes de configurar a cena.");
      return;
    }
    if (!selectedProject.simulationConfiguration || selectedProject.lossesNeedsReview) {
      setWorkspaceView("losses");
      setToast("Revise perdas e horizonte antes de configurar a cena.");
      return;
    }
    if (!plantSupportsCurrentNearShadingScene(selectedProject.plantConfiguration)) {
      setWorkspaceView("overview");
      setToast(
        "A cena automática aceita no máximo 12 campos por planta.",
      );
      return;
    }
    setWorkspaceView("scene");
  };

  const openReport = (projectId = selectedProjectId) => {
    if (!projectId) {
      setToast("Abra um projeto com simulação concluída para preparar o relatório.");
      return;
    }
    const project = projects.find((item) => item.id === projectId);
    if (!project) return;
    const validation = validateReportProject(project);
    if (!validation.isReady) {
      const firstError = validation.errors[0];
      const recoveryView =
        firstError?.category === "project" || firstError?.category === "climate"
          ? "climate"
          : firstError?.category === "system"
            ? "system"
            : firstError?.category === "plant"
              ? "fields"
            : firstError?.category === "scene"
              ? "scene"
              : firstError?.id.includes("losses") ||
                  firstError?.id.includes("configuration")
                ? "losses"
                : "simulation";
      setSelectedProjectId(project.id);
      setWorkspaceView(recoveryView);
      setToast(
        `Relatório bloqueado: ${firstError?.message ?? "execute novamente a simulação anual."}`,
        "error",
      );
      return;
    }
    setSelectedProjectId(project.id);
    setWorkspaceView("report");
  };

  const saveReportSettings = (
    settings: ReportSettings,
    comparisonProjectId?: string,
  ) => {
    if (!ensureProjectWritable()) return;
    if (!selectedProjectId) return;
    setProjects((current) =>
      current.map((project) =>
        project.id === selectedProjectId
          ? {
              ...project,
              reportSettings: normalizeReportSettings(settings),
              reportComparisonProjectId: comparisonProjectId,
              updated: "Hoje, agora",
            }
          : project,
      ),
    );
    setToast("Metadados do relatório salvos neste navegador.");
  };

  const duplicateSelectedVariant = () => {
    if (!selectedProject) return;
    const cloneId = `projeto-${crypto.randomUUID()}`;
    const siblingCount = projects.filter(
      (project) => project.studyId === selectedProject.studyId,
    ).length;
    const clonedProject: SolarProject = {
      ...structuredClone(selectedProject),
      id: cloneId,
      studyId: selectedProject.studyId,
      variant: `Variante ${siblingCount + 1}`,
      reportComparisonProjectId: selectedProject.id,
      updated: "Hoje, agora",
    };
    setProjects((current) => [clonedProject, ...current]);
    setSelectedProjectId(cloneId);
    setWorkspaceView("overview");
    setToast("Variante duplicada. Altere as premissas que deseja comparar.");
  };

  const deleteProjectFromPortfolio = async (project: SolarProject) => {
    const accessRole = cloudAccessRef.current.get(project.id) ?? "owner";
    if (accessRole !== "owner") {
      setToast(
        "Somente o proprietário pode excluir este projeto. Editores podem alterar o conteúdo, mas não remover o projeto compartilhado.",
        "error",
      );
      return;
    }
    const revision = cloudRevisionsRef.current.get(project.id);
    if (
      revision &&
      cloudStorageState !== "cloud"
    ) {
      setToast(
        "A nuvem está indisponível. O projeto foi preservado para evitar que uma cópia remota reapareça depois.",
        "error",
      );
      return;
    }
    const confirmed = window.confirm(
      'Excluir o projeto "' +
        project.name +
        '"?\n\nEle será removido deste navegador' +
        (revision ? " e da nuvem" : "") +
        ". Esta ação não pode ser desfeita pela interface.",
    );
    if (!confirmed) return;

    setDeletingProjectId(project.id);
    try {
      if (revision) {
        const result = await deleteCloudProject(project.id, revision);
        if (result.status === "conflict") {
          setToast(
            "O projeto foi alterado em outro dispositivo. Recarregue a página antes de tentar excluí-lo.",
            "error",
          );
          return;
        }
        if (result.status === "forbidden") {
          setToast(
            "O servidor recusou a exclusão porque você não é o proprietário.",
            "error",
          );
          return;
        }
        if (result.status !== "ok" && result.status !== "not-found") {
          setToast("O projeto não pôde ser excluído da nuvem.", "error");
          return;
        }
      }

      cloudRevisionsRef.current.delete(project.id);
      cloudAccessRef.current.delete(project.id);
      cloudSnapshotsRef.current.delete(project.id);
      setCloudAccessByProject((current) => {
        const next = new Map(current);
        next.delete(project.id);
        return next;
      });
      setProjects((current) =>
        current.filter((candidate) => candidate.id !== project.id),
      );
      setSelectedProjectId(null);
      setWorkspaceView("overview");
      setToast('Projeto "' + project.name + '" excluído.');
    } catch (error) {
      setToast(
        error instanceof Error
          ? error.message
          : "Não foi possível excluir o projeto.",
        "error",
      );
    } finally {
      setDeletingProjectId(null);
    }
  };

  const openEconomicFromSidebar = useCallback(() => {
    if (!selectedProjectId) {
      setToast("Selecione ou crie um projeto primeiro.");
      return;
    }
    setWorkspaceView("economic");
  }, [selectedProjectId, setToast]);

  const openEquipmentCatalog = useCallback((returnView: WorkspaceView = selectedProject ? "overview" : "overview") => {
    setEquipmentReturnView(returnView);
    setWorkspaceView("equipment");
  }, [selectedProject]);

  const importEquipmentRecords = async (
    records: CatalogEquipmentRecord[],
  ) => {
    const savedRecords: CatalogEquipmentRecord[] = [];
    try {
      for (const record of records) {
        savedRecords.push(await saveEquipmentRecord(record));
      }
      setEquipmentLibrary((current) =>
        mergeEquipmentLibrary(current, savedRecords),
      );
      setEquipmentStorageState("ready");
      setToast(
        savedRecords.length === 1
          ? "Componente importado para o catálogo local."
          : `${savedRecords.length} componentes importados para o catálogo local.`,
      );
    } catch {
      try {
        setEquipmentLibrary(await loadEquipmentLibrary());
      } catch {
        // A mensagem abaixo cobre tanto a escrita quanto a recuperação local.
      }
      setEquipmentStorageState("error");
      setToast(
        "O navegador não conseguiu salvar os componentes importados.",
        "error",
      );
      throw new Error("Falha ao persistir o catálogo local.");
    }
  };

  const persistInmetroVerification = async (
    record: CatalogEquipmentRecord,
    result: InmetroLookupResult,
  ) => {
    try {
      const saved = await saveEquipmentInmetroVerification(record, result);
      const evidence = latestInmetroEquipmentEvidence(saved);
      if (!evidence) throw new Error("Evidência Inmetro ausente após a gravação.");
      setEquipmentLibrary((current) =>
        replaceEquipmentLibraryRecord(current, saved),
      );
      setProjects((current) =>
        current.map((project) =>
          projectUsesEquipmentRecord(project, saved)
            ? {
                ...project,
                equipmentRegulatoryEvidence:
                  appendProjectEquipmentRegulatoryEvidence(
                    project.equipmentRegulatoryEvidence,
                    evidence,
                  ),
              }
            : project,
        ),
      );
      setEquipmentStorageState("ready");
      setToast(
        result.isRegisteredForUse
          ? "Registro Inmetro vinculado ao catálogo e aos projetos compatíveis."
          : "Consulta Inmetro preservada como pendência regulatória.",
      );
    } catch {
      setEquipmentStorageState("error");
      setToast("A consulta Inmetro não pôde ser persistida.", "error");
      throw new Error("Falha ao persistir a consulta Inmetro.");
    }
  };

  const removeEquipmentRecord = async (revisionKey: string) => {
    try {
      await deleteEquipmentRecord(revisionKey);
      const library = await loadEquipmentLibrary();
      setEquipmentLibrary(library);
      setEquipmentStorageState("ready");
      setToast(
        "Revisão removida do catálogo. Projetos que guardam seu snapshot foram preservados.",
      );
    } catch {
      setEquipmentStorageState("error");
      setToast("Não foi possível remover a revisão do catálogo local.", "error");
      throw new Error("Falha ao excluir a revisão do catálogo.");
    }
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true"><span /></span>
          <div><strong>PVBR</strong><small>STUDIO</small></div>
          <span className="beta-pill">BETA</span>
        </div>

        <nav className="main-nav" aria-label="Navegação principal">
          <span className="nav-label">ESPAÇO DE TRABALHO</span>
          <button className={workspaceView === "climate" || workspaceView === "fields" || workspaceView === "module-layout" || workspaceView === "consumption" || workspaceView === "battery" || workspaceView === "losses" || workspaceView === "scene" || workspaceView === "report" || workspaceView === "economic" || workspaceView === "engineering" || workspaceView === "equipment" ? "nav-item" : "nav-item nav-active"} type="button" aria-current={workspaceView === "climate" || workspaceView === "fields" || workspaceView === "module-layout" || workspaceView === "consumption" || workspaceView === "battery" || workspaceView === "losses" || workspaceView === "scene" || workspaceView === "report" || workspaceView === "economic" || workspaceView === "engineering" || workspaceView === "equipment" ? undefined : "page"} onClick={() => { setSelectedProjectId(null); setWorkspaceView("overview"); }}>
            <span className="nav-symbol" aria-hidden="true">▦</span>
            Projetos
            <span className="nav-count" aria-label={storageState === "loading" ? "Carregando projetos" : `${projects.length} projetos`}>
              {storageState === "loading" ? "…" : projects.length}
            </span>
          </button>
          <button className={workspaceView === "climate" ? "nav-item nav-active" : "nav-item"} type="button" aria-current={workspaceView === "climate" ? "page" : undefined} onClick={() => selectedProjectId ? setWorkspaceView("climate") : setToast("Abra um projeto para configurar o local e a série climática.")}>
            <span className="nav-symbol" aria-hidden="true">⌁</span>
            Dados climáticos
          </button>
          <button className={workspaceView === "fields" ? "nav-item nav-active" : "nav-item"} type="button" aria-current={workspaceView === "fields" ? "page" : undefined} onClick={openFieldsFromSidebar}>
            <span className="nav-symbol" aria-hidden="true">⌁</span>
            Campos FV
          </button>
          <button className={workspaceView === "module-layout" ? "nav-item nav-active" : "nav-item"} type="button" aria-current={workspaceView === "module-layout" ? "page" : undefined} onClick={openModuleLayoutFromSidebar}>
            <span className="nav-symbol" aria-hidden="true">▦</span>
            Arranjo Físico
          </button>
          <button className={workspaceView === "consumption" ? "nav-item nav-active" : "nav-item"} type="button" aria-current={workspaceView === "consumption" ? "page" : undefined} onClick={openConsumptionFromSidebar}>
            <span className="nav-symbol" aria-hidden="true">⌂</span>
            Autoconsumo
          </button>
          <button className={workspaceView === "battery" ? "nav-item nav-active" : "nav-item"} type="button" aria-current={workspaceView === "battery" ? "page" : undefined} onClick={openBatteryFromSidebar}>
            <span className="nav-symbol" aria-hidden="true">🔋</span>
            Baterias
          </button>
          <button className={workspaceView === "pumping" ? "nav-item nav-active" : "nav-item"} type="button" aria-current={workspaceView === "pumping" ? "page" : undefined} onClick={openPumpingFromSidebar}>
            <span className="nav-symbol" aria-hidden="true">💧</span>
            Bombeamento
          </button>
          <button className={workspaceView === "losses" ? "nav-item nav-active" : "nav-item"} type="button" aria-current={workspaceView === "losses" ? "page" : undefined} onClick={openLossesFromSidebar}>
            <span className="nav-symbol" aria-hidden="true">◒</span>
            Perdas e horizonte
          </button>
          <button className={workspaceView === "economic" ? "nav-item nav-active" : "nav-item"} type="button" aria-current={workspaceView === "economic" ? "page" : undefined} onClick={openEconomicFromSidebar}>
            <span className="nav-symbol" aria-hidden="true">💰</span>
            Análise Econômica
          </button>
          <button className={workspaceView === "scene" ? "nav-item nav-active" : "nav-item"} type="button" aria-current={workspaceView === "scene" ? "page" : undefined} onClick={openSceneFromSidebar}>
            <span className="nav-symbol" aria-hidden="true">◫</span>
            Cena 3D
          </button>
          <button className={workspaceView === "equipment" ? "nav-item nav-active" : "nav-item"} type="button" aria-current={workspaceView === "equipment" ? "page" : undefined} onClick={() => openEquipmentCatalog("overview")}>
            <span className="nav-symbol" aria-hidden="true">◇</span>
            Equipamentos
            <span className="nav-count">
              {equipmentLibrary.records.length + 6}
            </span>
          </button>
          <button className={workspaceView === "report" ? "nav-item nav-active" : "nav-item"} type="button" aria-current={workspaceView === "report" ? "page" : undefined} onClick={() => openReport()}>
            <span className="nav-symbol" aria-hidden="true">▤</span>
            Relatórios
          </button>
          <button className={workspaceView === "engineering" && engineeringInitialTab !== "collaboration" ? "nav-item nav-active" : "nav-item"} type="button" aria-current={workspaceView === "engineering" && engineeringInitialTab !== "collaboration" ? "page" : undefined} onClick={() => selectedProjectId ? (setEngineeringInitialTab("overview"), setWorkspaceView("engineering")) : setToast("Abra um projeto para usar o laboratorio de validacao.")}>
            <span className="nav-symbol" aria-hidden="true">⇄</span>
            Validação
          </button>
          <span className="nav-label nav-label-second">GESTÃO</span>
          <button className={workspaceView === "engineering" && engineeringInitialTab === "collaboration" ? "nav-item nav-active" : "nav-item"} type="button" aria-current={workspaceView === "engineering" && engineeringInitialTab === "collaboration" ? "page" : undefined} onClick={() => selectedProjectId ? (setEngineeringInitialTab("collaboration"), setWorkspaceView("engineering")) : setToast("Abra um projeto para administrar equipe, revisoes e evidencias.")}>
            <span className="nav-symbol" aria-hidden="true">◎</span>
            Equipe
          </button>
          <button
            className={workspaceView === "settings" ? "nav-item nav-active" : "nav-item"}
            type="button"
            aria-current={workspaceView === "settings" ? "page" : undefined}
            onClick={() => setWorkspaceView("settings")}
          >
            <span className="nav-symbol" aria-hidden="true">⚙</span>
            Configurações
          </button>
        </nav>

        <div className="sidebar-note">
          <div className="sidebar-note-icon" aria-hidden="true">↗</div>
          <strong>Roteiro do produto</strong>
          <p>O núcleo de simulação será liberado por etapas.</p>
          <span>Fase 23 · Sistemas especiais, rede e governança</span>
        </div>

        <div className="user-card">
          <span className="avatar">KS</span>
          <div><strong>Kirlian</strong><small>Administrador</small></div>
          <button type="button" aria-label="Opções do usuário">•••</button>
        </div>
      </aside>

      <main className="main-area">
        {storageState === "loading" ? (
          <section className="portfolio-loading" role="status" aria-live="polite" aria-busy="true">
            <span className="portfolio-loading-mark" aria-hidden="true"><i /></span>
            <span className="eyebrow">PORTFÓLIO PROTEGIDO</span>
            <h1>Carregando projetos</h1>
            <p>Validando a cópia local antes de mostrar exemplos ou dados sincronizados.</p>
            <small>PVBR Studio · Engenharia fotovoltaica integrada · {SIMULATION_MODEL_VERSION}</small>
          </section>
        ) : storageState === "recovery-error" ? (
          <section className="portfolio-loading portfolio-recovery-error" role="alert">
            <span className="portfolio-loading-mark" aria-hidden="true">!</span>
            <span className="eyebrow">RECUPERAÇÃO NECESSÁRIA</span>
            <h1>Os projetos locais não puderam ser abertos</h1>
            <p>O conteúdo original foi preservado. O PVBR não exibirá exemplos nem salvará por cima desse arquivo.</p>
            <small>Exporte ou restaure a cópia de segurança antes de continuar.</small>
          </section>
        ) : workspaceView === "settings" ? (
          <SettingsStudio
            settings={workspaceSettings}
            onBack={() => setWorkspaceView("overview")}
            onSave={persistWorkspaceSettings}
          />
        ) : workspaceView === "preliminary" ? (
          <PreliminaryDesignStudio onBack={() => setWorkspaceView("overview")} />
        ) : workspaceView === "equipment" ? (
          <EquipmentCatalogStudio
            library={equipmentLibrary}
            storageState={equipmentStorageState}
            onBack={() => setWorkspaceView(equipmentReturnView)}
            onImport={importEquipmentRecords}
            onDelete={removeEquipmentRecord}
            onInmetroVerification={persistInmetroVerification}
          />
        ) : selectedProject ? (
          workspaceView === "climate" ? (
            <ClimateStudio
              key={selectedProject.id}
              project={selectedProject}
              onBack={() => setWorkspaceView("overview")}
              onSave={saveClimateSetup}
            />
          ) : workspaceView === "system" ? (
            <SystemDesigner
              key={selectedProject.id}
              project={selectedProject}
              equipmentLibrary={equipmentLibrary}
              onBack={() => setWorkspaceView("overview")}
              onOpenCatalog={() => openEquipmentCatalog("system")}
              onSave={saveElectricalSystem}
            />
          ) : workspaceView === "fields" ? (
            <FieldStudio
              key={selectedProject.id}
              project={selectedProject}
              onBack={() => setWorkspaceView("overview")}
              onSave={savePlantSetup}
            />
          ) : workspaceView === "module-layout" ? (
            <ModuleLayoutStudio
              key={selectedProject.id}
              project={selectedProject}
              onBack={() => setWorkspaceView("overview")}
              onSave={saveModuleLayouts}
            />
          ) : workspaceView === "consumption" ? (
            <ConsumptionStudio
              key={selectedProject.id}
              project={selectedProject}
              onBack={() => setWorkspaceView("overview")}
              onSave={saveConsumptionSetup}
            />
          ) : workspaceView === "battery" ? (
            <BatteryStudio
              key={selectedProject.id}
              project={selectedProject}
              onBack={() => setWorkspaceView("overview")}
              onSave={saveBatterySetup}
            />
          ) : workspaceView === "pumping" ? (
            <PumpingStudio
              key={selectedProject.id}
              project={selectedProject}
              onBack={() => setWorkspaceView("overview")}
              onSave={savePumpingSetup}
            />
          ) : workspaceView === "losses" ? (
            <LossesStudio
              key={selectedProject.id}
              project={selectedProject}
              onBack={() => setWorkspaceView("overview")}
              onSave={saveLossesSetup}
            />
          ) : workspaceView === "economic" ? (
            selectedProject ? (
              <EconomicStudio
                project={selectedProject}
                onSave={(econ) => {
                  if (!ensureProjectWritable()) return;
                  setProjects((current) =>
                    current.map((p) =>
                      p.id === selectedProject.id ? { ...p, economic: econ } : p
                    )
                  );
                  setToast("Configurações econômicas salvas com sucesso!");
                  setWorkspaceView("overview");
                }}
                onBack={() => setWorkspaceView("overview")}
              />
            ) : null
          ) : workspaceView === "scene" ? (
            <SceneStudio
              key={selectedProject.id}
              project={selectedProject}
              onBack={() => setWorkspaceView("overview")}
              onSave={saveSceneSetup}
            />
          ) : workspaceView === "report" ? (
            <ReportStudio
              key={selectedProject.id}
              project={selectedProject}
              workspaceSettings={workspaceSettings}
              comparisonCandidates={projects.filter(
                (candidate) =>
                  candidate.id !== selectedProject.id &&
                  candidate.studyId === selectedProject.studyId &&
                  isProjectSimulationCurrent(candidate),
              )}
              onBack={() => setWorkspaceView("overview")}
              onReviewSimulation={() => setWorkspaceView("simulation")}
              onSave={saveReportSettings}
            />
) : workspaceView === "electrical-grid" ? (
            <ElectricalGridStudio
              key={selectedProject.id}
              project={selectedProject}
              onBack={() => setWorkspaceView("overview")}
              onSave={(nodes, lines, protections) => {
                if (!ensureProjectWritable()) return;
                setProjects((current) =>
                  current.map((p) =>
                    p.id === selectedProject.id
                      ? {
                          ...p,
                          system: p.system
                            ? { ...p.system, gridNodes: nodes, gridLines: lines, gridProtections: protections }
                            : undefined,
                        }
                      : p
                  )
                );
                setToast("Rede elétrica executiva salva com sucesso!");
                setWorkspaceView("overview");
              }}
            />
          ) : workspaceView === "grid-access" ? (
            <GridAccessStudio
              key={selectedProject.id}
              project={selectedProject}
              onBack={() => setWorkspaceView("overview")}
              onSave={(settings) => {
                if (!ensureProjectWritable()) return;
                setProjects((current) =>
                  current.map((p) =>
                    p.id === selectedProject.id ? { ...p, gridAccessSettings: settings } : p
                  )
                );
                setToast("Configurações de acesso à rede salvas!");
                setWorkspaceView("overview");
              }}
            />
          ) : workspaceView === "engineering" ? (
            <EngineeringLabStudio
              key={`${selectedProject.id}:${engineeringInitialTab}`}
              project={selectedProject}
              initialTab={engineeringInitialTab}
              onBack={() => setWorkspaceView("overview")}
              onReviewSimulation={() => setWorkspaceView("simulation")}
              onSave={(engineeringStudy) => {
                if (!ensureProjectWritable()) return;
                const normalized = normalizeEngineeringStudy(engineeringStudy);
                setProjects((current) =>
                  current.map((project) =>
                    project.id === selectedProject.id
                      ? { ...project, engineeringStudy: normalized, updated: "Agora" }
                      : project,
                  ),
                );
                setToast("Laboratório de validação salvo no projeto.");
              }}
            />
          ) : workspaceView === "simulation" ? (
            <SimulationStudio
              key={selectedProject.id}
              project={selectedProject}
              onBack={() => setWorkspaceView("overview")}
              onReviewFields={() => setWorkspaceView("fields")}
              onReviewLosses={() => setWorkspaceView("losses")}
              onReviewScene={() => setWorkspaceView("scene")}
              onReviewBattery={() => setWorkspaceView("battery")}
              onReviewEconomics={() => setWorkspaceView("economic")}
              onComplete={completeSimulation}
              onOpenReport={() => openReport(selectedProject.id)}
            />
          ) : (
            <ProjectWorkspace
              project={selectedProject}
              accessRole={selectedAccessRole}
              storageState={storageState}
              cloudStorageState={cloudStorageState}
              onBack={() => setSelectedProjectId(null)}
              onConfigureClimate={() => setWorkspaceView("climate")}
              onConfigureSystem={() => setWorkspaceView("system")}
              onConfigureFields={() => setWorkspaceView("fields")}
              onConfigureLosses={() => setWorkspaceView("losses")}
              onConfigureScene={() => setWorkspaceView("scene")}
              onEditProject={() => openProjectConfiguration(selectedProject)}
              onSimulate={() =>
                selectedProjectReadOnly
                  ? ensureProjectWritable(selectedProject.id)
                  : setWorkspaceView("simulation")
              }
              onOpenReport={() => openReport(selectedProject.id)}
              onOpenEngineering={() => setWorkspaceView("engineering")}
              onDuplicateVariant={duplicateSelectedVariant}
              onDeleteProject={() =>
                void deleteProjectFromPortfolio(selectedProject)
              }
              deletingProject={deletingProjectId === selectedProject.id}
            />
          )
        ) : (
          <>
            <header className="topbar">
              <div className="page-title">
                <span className="eyebrow">ESPAÇO DE TRABALHO</span>
                <h1>Projetos</h1>
              </div>
              <div className="topbar-actions">
                <label className="global-search">
                  <span aria-hidden="true">⌕</span>
                  <span className="sr-only">Buscar projetos</span>
                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Buscar projeto, cliente ou cidade"
                  />
                  <kbd>⌘ K</kbd>
                </label>
                <button
                  className="button button-secondary"
                  type="button"
                  onClick={() => setWorkspaceView("preliminary")}
                  title="Estimativa de ordem de grandeza, sem criar projeto"
                >
                  Pré-dimensionar
                </button>
                <button
                  className="button button-secondary"
                  type="button"
                  onClick={exportProjectsBundle}
                  title="Baixa todos os projetos num arquivo com checksum"
                >
                  Exportar
                </button>
                <label className="button button-secondary bundle-import-button">
                  Importar
                  <input
                    accept=".json,.prj,.vc0,.vc1,.vc2,.vc3,.vc4,.vc5,.vc6,.vc7,.vc8,.vc9,.vci,application/json"
                    multiple
                    onChange={(event) => void importProjectsBundle(event)}
                    type="file"
                  />
                </label>
                <button className="icon-button" type="button" aria-label="Central de ajuda">?</button>
                <button className="button button-primary" type="button" onClick={openNewProject}>
                  <span aria-hidden="true">＋</span> Novo projeto
                </button>
              </div>
            </header>

            <div className="dashboard-content">
              <section className="welcome-row">
                <div>
                  <h2>Bom dia, Kirlian.</h2>
                  <p>Seu portfólio solar está organizado e pronto para avançar.</p>
                </div>
                <div className="portfolio-health">
                  <span className="health-ring"><strong>{attention}</strong></span>
                  <div><strong>{attention === 1 ? "1 projeto pede atenção" : attention + " projetos pedem atenção"}</strong><small>Revise os alertas antes de simular.</small></div>
                </div>
              </section>

              <section className="metric-grid" aria-label="Resumo do portfólio">
                <article className="metric-card">
                  <div className="metric-top"><span>Projetos ativos</span><span className="metric-glyph">▦</span></div>
                  <strong>{projects.length}</strong>
                  <small><b>+1</b> nos últimos 30 dias</small>
                </article>
                <article className="metric-card">
                  <div className="metric-top"><span>Potência total</span><span className="metric-glyph">⌁</span></div>
                  <strong>{formatPower(totalCapacity)}</strong>
                  <small>Capacidade CC do portfólio</small>
                </article>
                <article className="metric-card">
                  <div className="metric-top"><span>Simulações concluídas</span><span className="metric-glyph">✓</span></div>
                  <strong>{completed}</strong>
                  <small>De {projects.length} projetos ativos</small>
                </article>
                <article className="metric-card metric-card-accent">
                  <div className="metric-top"><span>PR médio</span><span className="metric-glyph">∿</span></div>
                  <strong>
                    {averagePerformanceRatio === null
                      ? "—"
                      : averagePerformanceRatio.toLocaleString("pt-BR", {
                          minimumFractionDigits: 1,
                          maximumFractionDigits: 1,
                        }) + "%"}
                  </strong>
                  <small>
                    {projectsWithResults.length
                      ? "Projetos com resultado válido"
                      : "Aguardando simulações válidas"}
                  </small>
                </article>
              </section>

              <section className="overview-grid">
                <article className="panel production-panel">
                  <div className="panel-heading">
                    <div><span className="eyebrow">PORTFÓLIO SIMULADO</span><h2>Energia mensal</h2></div>
                    <span className="year-select">2026 <span aria-hidden="true">⌄</span></span>
                  </div>
                  <div className="energy-total">
                    <strong>
                      {totalAnnualEnergy.toLocaleString("pt-BR", {
                        minimumFractionDigits: 1,
                        maximumFractionDigits: 1,
                      })}
                    </strong><span>MWh/ano</span><small>Produção estimada consolidada</small>
                  </div>
                  <div className="bar-chart" aria-label="Gráfico de energia mensal">
                    {portfolioMonthlyEnergy.map((energyKwh, index) => (
                      <div className="bar-column" key={MONTH_LABELS[index]}>
                        <span className="bar-value">
                          {energyKwh
                            ? (energyKwh / 1000).toLocaleString("pt-BR", {
                                minimumFractionDigits: 1,
                                maximumFractionDigits: 1,
                              }) + " MWh"
                            : "Sem dados"}
                        </span>
                        <span className="bar-track"><span style={{ height: Math.max(2, (energyKwh / portfolioMonthlyMaximum) * 100).toFixed(4) + "%" }} /></span>
                        <small>{MONTH_LABELS[index]}</small>
                      </div>
                    ))}
                  </div>
                </article>

                <article className="panel next-steps-panel">
                  <div className="panel-heading">
                    <div><span className="eyebrow">PRÓXIMOS PASSOS</span><h2>Continue de onde parou</h2></div>
                  </div>
                  <button className="next-step-item" type="button" onClick={() => openProject("cd-guarulhos")}>
                    <span className="step-project-mark mark-teal">CG</span>
                    <span><strong>Definir arranjo elétrico</strong><small>CD Guarulhos · Sistema</small></span>
                    <b>→</b>
                  </button>
                  <button className="next-step-item" type="button" onClick={() => openProject("fazenda-sertao")}>
                    <span className="step-project-mark mark-amber">FS</span>
                    <span><strong>Resolver 2 alertas técnicos</strong><small>Fazenda Sertão · Validação</small></span>
                    <b>→</b>
                  </button>
                  <button className="next-step-item" type="button" onClick={() => openProject("carport-lagoa")}>
                    <span className="step-project-mark mark-slate">CL</span>
                    <span><strong>Completar localização</strong><small>Carport Lagoa · Dados climáticos</small></span>
                    <b>→</b>
                  </button>
                </article>
              </section>

              <section className="panel projects-panel">
                <div className="projects-header">
                  <div><span className="eyebrow">PORTFÓLIO</span><h2>Todos os projetos</h2></div>
                  <div className="filter-chips" aria-label="Filtrar projetos">
                    {(["Todos", "Em configuração", "Concluído", "Requer atenção", "Rascunho"] as const).map((status) => (
                      <button
                        className={filter === status ? "filter-chip filter-active" : "filter-chip"}
                        type="button"
                        key={status}
                        onClick={() => setFilter(status)}
                      >
                        {status}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="project-table" role="table" aria-label="Projetos fotovoltaicos">
                  <div className="project-table-head" role="row">
                    <span role="columnheader">PROJETO</span>
                    <span role="columnheader">STATUS</span>
                    <span role="columnheader">POTÊNCIA</span>
                    <span role="columnheader">ENERGIA ANUAL</span>
                    <span role="columnheader">PR</span>
                    <span role="columnheader">ATUALIZADO</span>
                    <span aria-hidden="true" />
                  </div>
                  {filteredProjects.map((project) => (
                    <button
                      className="project-row"
                      type="button"
                      role="row"
                      key={project.id}
                      onClick={() => openProject(project.id)}
                    >
                      <span className="project-identity" role="cell">
                        <span className={"project-monogram project-" + project.type.toLowerCase()}>{project.name.split(" ").slice(0, 2).map((word) => word[0]).join("")}</span>
                        <span><strong>{project.name}</strong><small>{project.client} · {project.city}, {project.state}</small></span>
                      </span>
                      <span role="cell"><StatusBadge status={project.status} /></span>
                      <span className="table-value" role="cell">{formatPower(project.capacityKwp)}</span>
                      <span className={project.annualEnergyMwh === null || hasStaleResult(project) ? "table-value table-muted" : "table-value"} role="cell" title={hasStaleResult(project) ? "Resultado de uma simulação anterior; a configuração mudou desde então." : undefined}>{formatEnergy(project.annualEnergyMwh)}{hasStaleResult(project) ? " (desatualizado)" : ""}</span>
                      <span className={project.performanceRatio === null || hasStaleResult(project) ? "table-value table-muted" : "table-value"} role="cell" title={hasStaleResult(project) ? "Resultado de uma simulação anterior; a configuração mudou desde então." : undefined}>{project.performanceRatio === null ? "—" : project.performanceRatio.toLocaleString("pt-BR") + "%"}</span>
                      <span className="table-updated" role="cell">{project.updated}</span>
                      <span className="row-arrow" aria-hidden="true">→</span>
                    </button>
                  ))}
                  {filteredProjects.length === 0 && (
                    <div className="empty-results">
                      <strong>Nenhum projeto encontrado</strong>
                      <span>Ajuste a busca ou escolha outro filtro.</span>
                    </div>
                  )}
                </div>
              </section>

              <footer className="dashboard-footer">
                <span>PVBR Studio · Engenharia fotovoltaica integrada · {SIMULATION_MODEL_VERSION}</span>
                <span>Unidades e formatos configurados para o Brasil</span>
              </footer>
            </div>
          </>
        )}
      </main>

      {pvsystImportPreview && (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setPvsystImportPreview(null);
          }}
        >
          <section
            className="project-modal pvsyst-import-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pvsyst-import-title"
          >
            <header className="modal-header">
              <div>
                <span className="eyebrow">IMPORTAR PROJETO PVSYST</span>
                <h2 id="pvsyst-import-title">Revise antes de criar</h2>
              </div>
              <button
                className="modal-close"
                type="button"
                aria-label="Fechar"
                onClick={() => setPvsystImportPreview(null)}
              >
                ×
              </button>
            </header>

            <div className="pvsyst-import-body">
              <div className="pvsyst-import-summary">
                <div className="pvsyst-import-heading">
                  <div>
                    <span className="eyebrow">PROJETO RECONHECIDO</span>
                    <h3>{pvsystImportPreview.projectName}</h3>
                    <p>
                      {pvsystImportPreview.sourceFiles.join(" · ")}
                    </p>
                  </div>
                  <span className="pvsyst-version-badge">
                    PVsyst {pvsystImportPreview.pvsystVersion ?? "versão não informada"}
                  </span>
                </div>

                <dl className="pvsyst-import-grid">
                  <div>
                    <dt>Local</dt>
                    <dd>{pvsystImportPreview.site.name ?? "Não informado"}</dd>
                  </div>
                  <div>
                    <dt>País / região</dt>
                    <dd>
                      {[pvsystImportPreview.site.country, pvsystImportPreview.site.region]
                        .filter(Boolean)
                        .join(" · ") || "Não informado"}
                    </dd>
                  </div>
                  <div>
                    <dt>Coordenadas</dt>
                    <dd>
                      {pvsystImportPreview.site.latitude !== null &&
                      pvsystImportPreview.site.longitude !== null
                        ? `${pvsystImportPreview.site.latitude.toLocaleString("pt-BR")}°, ${pvsystImportPreview.site.longitude.toLocaleString("pt-BR")}°`
                        : "Não informadas"}
                    </dd>
                  </div>
                  <div>
                    <dt>Arquivo meteorológico</dt>
                    <dd>{pvsystImportPreview.meteoFileName ?? "Não informado"}</dd>
                  </div>
                  <div>
                    <dt>Campos mapeados</dt>
                    <dd>{pvsystImportPreview.mappedFields.length}</dd>
                  </div>
                  <div>
                    <dt>Campos para revisão</dt>
                    <dd>{pvsystImportPreview.unmappedFields.length}</dd>
                  </div>
                </dl>

                <section className="pvsyst-variant-section" aria-labelledby="pvsyst-variants-title">
                  <div className="pvsyst-section-title">
                    <div>
                      <span className="eyebrow">VARIANTES</span>
                      <h4 id="pvsyst-variants-title">
                        {pvsystImportPreview.variants.length > 0
                          ? `${pvsystImportPreview.variants.length} arquivo(s) .VCi`
                          : "Variante base do projeto"}
                      </h4>
                    </div>
                    <small>
                      Será criado {Math.max(1, pvsystImportPreview.variants.length)} projeto
                      {Math.max(1, pvsystImportPreview.variants.length) === 1 ? "" : "s"} no mesmo estudo
                    </small>
                  </div>
                  <div className="pvsyst-variant-list">
                    {pvsystImportPreview.variants.length > 0 ? (
                      pvsystImportPreview.variants.map((variant) => (
                        <article key={variant.fileName}>
                          <span aria-hidden="true">VC</span>
                          <div>
                            <strong>{variant.label}</strong>
                            <small>
                              {variant.fileName} · {variant.unmappedFieldCount} campo(s) técnico(s) para revisão
                            </small>
                          </div>
                        </article>
                      ))
                    ) : (
                      <article>
                        <span aria-hidden="true">PRJ</span>
                        <div>
                          <strong>Variante base importada</strong>
                          <small>Sem arquivo .VCi selecionado</small>
                        </div>
                      </article>
                    )}
                  </div>
                </section>
              </div>

              <aside className="pvsyst-import-review">
                <span className="eyebrow">REVISÃO OBRIGATÓRIA</span>
                <h3>O que ainda não será assumido</h3>
                <p>
                  O formato interno de variantes não é uma API pública. O PVBR
                  cria o estudo, mas não valida silenciosamente dados que não
                  consegue comprovar.
                </p>
                <ul>
                  {pvsystImportPreview.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              </aside>
            </div>

            <footer className="modal-footer">
              <button
                className="button button-quiet"
                type="button"
                onClick={() => setPvsystImportPreview(null)}
              >
                Cancelar
              </button>
              <div>
                <button
                  className="button button-primary"
                  type="button"
                  disabled={pvsystImportPreview.blockers.length > 0}
                  onClick={confirmPvsystImport}
                >
                  Criar {Math.max(1, pvsystImportPreview.variants.length)} projeto(s)
                  <span aria-hidden="true">→</span>
                </button>
              </div>
            </footer>
          </section>
        </div>
      )}

      {wizardOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setWizardOpen(false);
        }}>
          <section className="project-modal" role="dialog" aria-modal="true" aria-labelledby="wizard-title">
            <header className="modal-header">
              <div>
                <span className="eyebrow">{editingId ? "CONFIGURAÇÃO DO PROJETO" : "NOVO PROJETO"}</span>
                <h2 id="wizard-title">{editingId ? draft.name : "Comece uma nova simulação"}</h2>
              </div>
              <button className="modal-close" type="button" aria-label="Fechar" onClick={() => setWizardOpen(false)}>×</button>
            </header>

            <div className="modal-progress" aria-label={"Etapa " + wizardStep + " de 3"}>
              {[
                ["1", "Projeto"],
                ["2", "Local e clima"],
                ["3", "Escopo inicial"],
              ].map(([number, label], index) => (
                <div className={wizardStep > index + 1 ? "progress-step progress-done" : wizardStep === index + 1 ? "progress-step progress-current" : "progress-step"} key={number}>
                  <span>{wizardStep > index + 1 ? "✓" : number}</span>
                  <small>{label}</small>
                  {index < 2 && <i />}
                </div>
              ))}
            </div>

            <div className="modal-body">
              <div className="form-area">
                {wizardStep === 1 && (
                  <div className="form-step">
                    <div className="step-heading"><span>01</span><div><h3>Identificação</h3><p>Dê um nome claro ao estudo e escolha o tipo de instalação.</p></div></div>
                    <label className="field">
                      <span>Nome do projeto <b>*</b></span>
                      <input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="Ex.: Usina Solar Boa Vista" />
                    </label>
                    <div className="form-grid">
                      <label className="field">
                        <span>Cliente</span>
                        <input value={draft.client} onChange={(event) => setDraft({ ...draft, client: event.target.value })} placeholder="Empresa ou proprietário" />
                      </label>
                      <label className="field">
                        <span>Nome da variante</span>
                        <input value={draft.variant} onChange={(event) => setDraft({ ...draft, variant: event.target.value })} />
                      </label>
                    </div>
                    <fieldset className="choice-field">
                      <legend>Tipo de instalação</legend>
                      <div className="choice-grid">
                        {(["Telhado", "Solo", "Carport"] as ProjectType[]).map((type) => (
                          <button className={draft.type === type ? "choice-card choice-selected" : "choice-card"} type="button" key={type} onClick={() => setDraft({ ...draft, type })}>
                            <span className="choice-visual" aria-hidden="true">{type === "Telhado" ? "⌂" : type === "Solo" ? "▱" : "Π"}</span>
                            <strong>{type}</strong>
                            <small>{type === "Telhado" ? "Sobre cobertura" : type === "Solo" ? "Estrutura no solo" : "Cobertura veicular"}</small>
                          </button>
                        ))}
                      </div>
                    </fieldset>
                  </div>
                )}

                {wizardStep === 2 && (
                  <div className="form-step">
                    <div className="step-heading"><span>02</span><div><h3>Local e dados climáticos</h3><p>Busque o endereço ou informe as coordenadas exatas do sistema.</p></div></div>
                    <LocationPicker
                      value={{
                        address: draft.address,
                        city: draft.city,
                        state: draft.state,
                        latitude: draft.latitude,
                        longitude: draft.longitude,
                        altitude: draft.altitude,
                        source: draft.locationSource,
                      }}
                      onChange={(next) => setDraft({
                        ...draft,
                        address: next.address,
                        city: next.city,
                        state: next.state,
                        latitude: next.latitude,
                        longitude: next.longitude,
                        altitude: next.altitude,
                        locationSource: next.source,
                      })}
                    />
                    <div className="wizard-climate-preference">
                      <label className="field">
                        <span>Fonte meteorológica</span>
                        <select value={draft.climateSource} onChange={(event) => setDraft({ ...draft, climateSource: event.target.value })}>
                          {editingId && draft.climateSource !== "NASA POWER" && (
                            <option value={draft.climateSource}>{draft.climateSource} · atual</option>
                          )}
                          <option>NASA POWER</option>
                        </select>
                      </label>
                      {draft.climateSource === "NASA POWER" && (
                        <label className="field">
                          <span>Ano histórico inicial</span>
                          <select value={draft.climateYear} onChange={(event) => setDraft({ ...draft, climateYear: Number(event.target.value) })}>
                            {[2025, 2024, 2023, 2022, 2021, 2019].map((year) => <option key={year}>{year}</option>)}
                          </select>
                        </label>
                      )}
                      <div className="climate-quality">
                        <span className="quality-icon">i</span>
                        <div><strong>Validação na próxima etapa</strong><small>{draft.climateSource === "NASA POWER" ? "A série NASA POWER será baixada, verificada e aprovada antes do sistema elétrico." : "A fonte atual será preservada enquanto o local não mudar. CSV e cenário demonstrativo também ficam disponíveis na Simulação."}</small></div>
                      </div>
                    </div>
                  </div>
                )}

                {wizardStep === 3 && (
                  <div className="form-step">
                    <div className="step-heading"><span>03</span><div><h3>Escopo inicial</h3><p>Informe a escala desejada. O arranjo elétrico será validado na tela seguinte.</p></div></div>
                    <div className="form-grid">
                      <label className="field">
                        <span>Potência DC desejada <b>*</b></span>
                        <span className="input-unit"><input value={draft.capacity} onChange={(event) => setDraft({ ...draft, capacity: event.target.value })} inputMode="decimal" /><b>kWp</b></span>
                      </label>
                      <label className="field">
                        <span>Tipo de conexão</span>
                        <select value={draft.connection} onChange={(event) => setDraft({ ...draft, connection: event.target.value })}>
                          <option value="on-grid">Conectado à rede</option>
                          <option value="off-grid">Sistema autônomo</option>
                          <option value="hybrid">Híbrido com bateria</option>
                          <option value="pumping">Bombeamento fotovoltaico</option>
                        </select>
                      </label>
                    </div>
                    <div className="system-preview">
                      <div className="system-diagram">
                        <span className="diagram-sun">●</span>
                        <span className="diagram-panel"><i /><i /><i /></span>
                        <span className="diagram-line" />
                        <span className="diagram-inverter">INV</span>
                        <span className="diagram-line diagram-line-two" />
                        <span className="diagram-grid">REDE</span>
                      </div>
                      <div className="system-copy">
                        <span className="eyebrow">ESCOPO DO SISTEMA</span>
<strong>{draft.connection === "off-grid" ? "Sistema autônomo" : draft.connection === "hybrid" ? "Híbrido com bateria" : draft.connection === "pumping" ? "Bombeamento fotovoltaico" : "Conectado à rede"}</strong>
                        <p>{draft.connection === "off-grid" ? "Balanço intervalar de carga, bateria, gerador e energia não suprida." : draft.connection === "pumping" ? "Curva H-Q-eta, limiar da bomba, reservatório e demanda hídrica." : draft.connection === "hybrid" ? "Autoconsumo, importação/exportação e despacho da bateria." : "Produção intervalar, rede, reativo e diagrama de perdas."}</p>
                        <ul><li>Campos fixos ou tracker</li><li>Bifacial opcional</li><li>Modelo versionado</li></ul>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <aside className="wizard-summary">
                <span className="eyebrow">RESUMO</span>
                <h3>{draft.name || "Novo projeto"}</h3>
                <p>{draft.client || "Cliente não informado"}</p>
                <dl>
                  <div><dt>Local</dt><dd>{draft.city}, {draft.state}</dd></div>
                  <div><dt>Instalação</dt><dd>{draft.type}</dd></div>
                  <div><dt>Variante</dt><dd>{draft.variant}</dd></div>
                  <div><dt>Potência</dt><dd>{draft.capacity} kWp</dd></div>
                  <div><dt>Clima</dt><dd>{draft.climateSource}</dd></div>
                </dl>
                <div className="summary-readiness">
                  <span><i style={{ width: (wizardStep / 3) * 100 + "%" }} /></span>
                  <small>{Math.round((wizardStep / 3) * 100)}% desta configuração</small>
                </div>
                <div className="summary-info"><span>i</span><p>Você poderá revisar todos os parâmetros antes da primeira simulação.</p></div>
              </aside>
            </div>

            <footer className="modal-footer">
              <button className="button button-quiet" type="button" onClick={() => setWizardOpen(false)}>Salvar e sair</button>
              <div>
                {wizardStep > 1 && <button className="button button-secondary" type="button" onClick={() => setWizardStep((step) => step - 1)}>Voltar</button>}
                {wizardStep < 3 ? (
                  <button
                    className="button button-primary"
                    type="button"
                    disabled={(wizardStep === 1 && !draft.name.trim()) || (wizardStep === 2 && !draftLocationValid)}
                    onClick={() => setWizardStep((step) => step + 1)}
                  >
                    Continuar <span aria-hidden="true">→</span>
                  </button>
                ) : (
                  <button className="button button-primary" type="button" disabled={!draft.capacity.trim()} onClick={saveProject}>
                    {editingId ? "Salvar configuração" : "Salvar e configurar arranjo"} <span aria-hidden="true">✓</span>
                  </button>
                )}
              </div>
            </footer>
          </section>
        </div>
      )}

      {toast && (
        <div
          className={toastTone === "error" ? "toast toast-error" : "toast"}
          role={toastTone === "error" ? "alert" : "status"}
        >
          <span>{toastTone === "error" ? "!" : "✓"}</span>
          {toast}
        </div>
      )}
    </div>
  );
}
