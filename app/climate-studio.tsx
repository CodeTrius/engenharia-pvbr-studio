"use client";

import {
  buildMultiSourceClimateConsensus,
  parseEra5HourlyPoints,
  parseNsrdbCsv,
  type Era5HourlyPoint,
  type MultiSourceClimateInput,
  type MultiSourceConsensusResult,
  type MultiSourceValidationError,
} from "./climate-multisource";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  applyMonthlyStationSatelliteAdjustment,
  assessBankableClimate,
  fitMonthlyStationSatelliteAdjustment,
  type MonthlyStationSatelliteAdjustment,
} from "./bankable-climate";
import { CLIMATE_SOURCE_CATALOG } from "./climate-sources";
import { saveCloudClimateDataset } from "./climate-cloud";
import type { ProjectClimate, ProjectLocation } from "./climate-types";
import {
  buildLongTermMcp,
  type LongTermMcpResult,
} from "./climate-mcp";
import {
  INMET_HISTORICAL_DATA_URL,
  parseInmetCsv,
  type InmetDataset,
} from "./inmet";
import LocationPicker, {
  type ProjectLocationDraft,
} from "./location-picker";
import {
  isResolvedClimateSite,
  parseNasaPowerClimate,
  resolveClimateSite,
  type ClimateDataset,
  type NasaPowerPayload,
} from "./simulation";

type ClimateStudioProject = {
  id: string;
  name: string;
  city: string;
  state: string;
  location?: ProjectLocation;
  climate?: ProjectClimate;
};

type ClimateStudioProps = {
  project: ClimateStudioProject;
  onBack: () => void;
  onSave: (location: ProjectLocation, climate: ProjectClimate) => void;
};

type ActiveProvider = "nasa-power" | "pvgis" | "inmet" | "sonda";

/**
 * Uma fonte carregada para o consenso. `dataset` nulo significa que a fonte
 * ainda nao entrou, e nao que ela entrou vazia — a diferenca importa, porque
 * fonte vazia distorceria a media ponderada sem aparecer em lugar nenhum.
 */
type MultiSourceSlot = {
  dataset: ClimateDataset | null;
  fileName: string | null;
  errors: string[];
  warnings: string[];
  weight: number;
};

const EMPTY_MULTI_SOURCE_SLOT: MultiSourceSlot = {
  dataset: null,
  fileName: null,
  errors: [],
  warnings: [],
  weight: 1,
};

/** Limite dos arquivos de fonte, igual ao ja praticado para estacao. */
const MAX_MULTI_SOURCE_FILE_BYTES = 24 * 1024 * 1024;
type BankableReferenceProvider = "nasa-power" | "pvgis";
type BankableStationProvider = "inmet" | "sonda";

type BankableStationEvidence = {
  provider: BankableStationProvider;
  dataset: ClimateDataset;
  fileName: string;
  encoding: InmetFileState["encoding"];
  stationId?: string;
  stationName?: string;
  distanceKm: number | null;
};

type BankableReconciliation = {
  model: MonthlyStationSatelliteAdjustment | null;
  candidate: ClimateDataset | null;
  error: string | null;
};

type McpAnalysis = {
  result: LongTermMcpResult | null;
  error: string | null;
};
type InmetFileState = {
  status: "idle" | "reading" | "valid" | "invalid";
  name: string | null;
  encoding: "UTF-8" | "Windows-1252" | null;
  errors: string[];
};

const YEAR_OPTIONS = [2025, 2024, 2023, 2022, 2021, 2019];
const MONTH_ABBREVIATIONS = [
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
const MAX_INMET_FILE_BYTES = 8 * 1024 * 1024;

function numberFromInput(value: string) {
  const normalized = value.trim().replace(",", ".");
  if (!normalized) return null;
  const number = Number(normalized);
  return Number.isFinite(number) ? number : null;
}

function formatNumber(value: number, digits = 1) {
  return value.toLocaleString("pt-BR", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function defaultMcpRange(concurrentYear: number) {
  const startYear = Math.max(2005, Math.min(concurrentYear, 2011));
  return { startYear, endYear: Math.min(2025, startYear + 14) };
}
function initialLocation(project: ClimateStudioProject): ProjectLocationDraft {
  if (project.location) {
    return {
      address: project.location.address,
      city: project.location.city,
      state: project.location.state,
      latitude: String(project.location.latitude),
      longitude: String(project.location.longitude),
      altitude:
        project.location.altitudeM === null
          ? ""
          : String(project.location.altitudeM),
      source: project.location.source,
    };
  }
  const site = resolveClimateSite(project.city, project.state);
  const resolved = isResolvedClimateSite(site);
  return {
    address: resolved ? `${project.city}, ${project.state}, Brasil` : "",
    city: project.city,
    state: project.state,
    latitude: resolved ? String(site.latitude) : "",
    longitude: resolved ? String(site.longitude) : "",
    altitude: "",
    source: resolved ? "preset" : "manual",
  };
}

function normalizedCsv(dataset: ClimateDataset) {
  const year = dataset.year ?? (dataset.source === "tmy" ? 2001 : 2023);
  const hasComponents = dataset.records.every(
    (record) => record.dniWm2 !== null && record.dhiWm2 !== null,
  );
  const header = hasComponents
    ? "timestamp;ghi;dni;dhi;temp_air;wind_speed"
    : "timestamp;ghi;temp_air;wind_speed";
  const rows = dataset.records.map((record) => {
    const month = String(record.month).padStart(2, "0");
    const day = String(record.dayOfMonth).padStart(2, "0");
    const hour = String(Math.floor(record.hour)).padStart(2, "0");
    const timestamp = `${year}-${month}-${day} ${hour}:30`;
    return (hasComponents
      ? [
          timestamp,
          record.ghiWm2.toFixed(3),
          record.dniWm2!.toFixed(3),
          record.dhiWm2!.toFixed(3),
          record.tempAirC.toFixed(3),
          record.windSpeedMs.toFixed(3),
        ]
      : [
          timestamp,
          record.ghiWm2.toFixed(3),
          record.tempAirC.toFixed(3),
          record.windSpeedMs.toFixed(3),
        ]).join(";");
  });
  return [header, ...rows].join("\n");
}

function downloadLocalText(
  content: string,
  fileName: string,
  type = "text/csv;charset=utf-8",
) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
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

function normalizedInmetClimate(
  dataset: InmetDataset,
  latitude: number,
  longitude: number,
): ClimateDataset {
  const stationDistanceKm =
    dataset.station.latitude !== null && dataset.station.longitude !== null
      ? distanceKm(
          latitude,
          longitude,
          dataset.station.latitude,
          dataset.station.longitude,
        )
      : null;
  return {
    source: "inmet",
    label: dataset.label,
    checksum: dataset.checksum,
    latitude,
    longitude,
    timeZone: 0,
    records: dataset.records.map((record) => ({
      month: record.month,
      dayOfMonth: record.dayOfMonth,
      dayOfYear: record.dayOfYear,
      hour: record.hour,
      ghiWm2: record.ghiWm2!,
      dniWm2: null,
      dhiWm2: null,
      tempAirC: record.tempAirC!,
      windSpeedMs: record.windSpeedMs!,
    })),
    annualGhiKwhM2: dataset.annualGhiKwhM2!,
    meanTemperatureC: dataset.meanTemperatureC!,
    year: dataset.year,
    timeStandard: "UTC",
    apiVersion: dataset.provenance.parserVersion,
    retrievedAt: dataset.provenance.parsedAt ?? undefined,
    warnings: [
      ...dataset.warnings,
      "O INMET fornece GHI; DNI e DHI serão derivados hora a hora pelo método Erbs do motor.",
      ...(stationDistanceKm !== null && stationDistanceKm > 50
        ? [
            `A estação INMET está a ${formatNumber(stationDistanceKm, 1)} km do projeto; avalie sua representatividade espacial.`,
          ]
        : []),
    ],
  };
}

function decodeMeteorologicalFile(buffer: ArrayBuffer) {
  try {
    return {
      text: new TextDecoder("utf-8", { fatal: true }).decode(buffer),
      encoding: "UTF-8" as const,
    };
  } catch {
    return {
      text: new TextDecoder("windows-1252").decode(buffer),
      encoding: "Windows-1252" as const,
    };
  }
}

function catalogPresentation(id: (typeof CLIMATE_SOURCE_CATALOG)[number]["id"]) {
  switch (id) {
    case "nasa-power":
      return {
        label: "Integrado",
        detail: "API direta ativa nesta tela",
      };
    case "inmet":
      return {
        label: "Upload integrado",
        detail: "Arquivo anual oficial validado localmente",
      };
    case "labren-atlas":
    case "cresesb-sundata":
      return {
        label: "Referência",
        detail: "Consulta externa; não é série horária",
      };
    case "sonda":
      return {
        label: "Upload integrado",
        detail: "Arquivo horário oficial validado localmente",
      };
    case "pvgis":
      return {
        label: "Integrado",
        detail: "API TMY ativa nesta tela",
      };
    default:
      return {
        label: "Planejado",
        detail: "Sem conector validado nesta versão",
      };
  }
}

export default function ClimateStudio({
  project,
  onBack,
  onSave,
}: ClimateStudioProps) {
  const [location, setLocation] = useState<ProjectLocationDraft>(() =>
    initialLocation(project),
  );
  const [provider, setProvider] = useState<ActiveProvider>(
    project.climate?.source === "inmet" ? "inmet" : project.climate?.source === "sonda" ? "sonda" : project.climate?.source === "pvgis" ? "pvgis" : "nasa-power",
  );
  const [year, setYear] = useState(project.climate?.year ?? 2023);
  const [nasaDataset, setNasaDataset] = useState<ClimateDataset | null>(null);
  const [nsrdbSlot, setNsrdbSlot] = useState<MultiSourceSlot>(EMPTY_MULTI_SOURCE_SLOT);
  const [era5Slot, setEra5Slot] = useState<MultiSourceSlot>(EMPTY_MULTI_SOURCE_SLOT);
  const [multiSourceConsensus, setMultiSourceConsensus] =
    useState<MultiSourceConsensusResult | null>(null);
  const [multiSourceErrors, setMultiSourceErrors] = useState<
    MultiSourceValidationError[]
  >([]);
  const [multiSourceAdopting, setMultiSourceAdopting] = useState(false);
  const [inmetDataset, setInmetDataset] = useState<InmetDataset | null>(null);
  const [inmetFile, setInmetFile] = useState<InmetFileState>({
    status: "idle",
    name: null,
    encoding: null,
    errors: [],
  });
  const [loadState, setLoadState] = useState<
    "idle" | "loading" | "valid" | "error"
  >("idle");
  const [savePending, setSavePending] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadStage, setLoadStage] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [bankableReferenceProvider, setBankableReferenceProvider] =
    useState<BankableReferenceProvider>(
      project.climate?.referenceProviderId === "nasa-power"
        ? "nasa-power"
        : "pvgis",
    );
  const [bankableStationProvider, setBankableStationProvider] =
    useState<BankableStationProvider>(
      project.climate?.stationId || project.climate?.source === "inmet"
        ? "inmet"
        : "sonda",
    );
  const [bankableYear, setBankableYear] = useState(
    project.climate?.year ?? 2023,
  );
  const [bankableReference, setBankableReference] =
    useState<ClimateDataset | null>(null);
  const [bankableStation, setBankableStation] =
    useState<BankableStationEvidence | null>(null);
  const [bankableFile, setBankableFile] = useState<InmetFileState>({
    status: "idle",
    name: null,
    encoding: null,
    errors: [],
  });
  const [bankableLoadState, setBankableLoadState] = useState<
    "idle" | "loading" | "valid" | "error"
  >("idle");
  const [bankableLoadStage, setBankableLoadStage] = useState<string | null>(
    null,
  );
  const [bankableReferenceError, setBankableReferenceError] = useState<
    string | null
  >(null);
  const [stationRepresentativenessConfirmed, setStationRepresentativenessConfirmed] =
    useState(false);
  const bankableAbortRef = useRef<AbortController | null>(null);
  const [mcpStartYear, setMcpStartYear] = useState(
    () => defaultMcpRange(project.climate?.year ?? 2023).startYear,
  );
  const [mcpEndYear, setMcpEndYear] = useState(
    () => defaultMcpRange(project.climate?.year ?? 2023).endYear,
  );
  const [mcpReferences, setMcpReferences] = useState<ClimateDataset[]>([]);
  const [mcpExcludedYears, setMcpExcludedYears] = useState<
    { year: number; reason: string }[]
  >([]);
  const [mcpLoadState, setMcpLoadState] = useState<
    "idle" | "loading" | "valid" | "error"
  >("idle");
  const [mcpLoadStage, setMcpLoadStage] = useState<string | null>(null);
  const [mcpLoadError, setMcpLoadError] = useState<string | null>(null);
  const [mcpSelectedYear, setMcpSelectedYear] = useState<number | null>(null);
  const mcpAbortRef = useRef<AbortController | null>(null);
  const resetMcpStudy = () => {
    mcpAbortRef.current?.abort();
    setMcpReferences([]);
    setMcpExcludedYears([]);
    setMcpLoadState("idle");
    setMcpLoadStage(null);
    setMcpLoadError(null);
    setMcpSelectedYear(null);
  };

  const fetchPvgis = async (latitude: number, longitude: number, mode: "tmy" | "seriescalc", year: number) => {
    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoadState("loading");
    setLoadError(null);
    setLoadStage("Conectando ao PVGIS");
    try {
      const response = await fetch(
        `/api/climate/pvgis?lat=${latitude}&lon=${longitude}&mode=${mode}&year=${year}`,
        { signal: controller.signal },
      );
      if (abortRef.current !== controller) return;
      setLoadStage("Validando os registros horários PVGIS");
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error || "Série climática indisponível.");
      }
      const { parsePvgisClimate } = await import("./pvgis");
      const parsed = parsePvgisClimate(payload, {
        city: location.city || project.city,
        state: location.state || project.state,
        latitude,
        longitude,
        year,
        retrievedAt: new Date().toISOString(),
      });
      if (!parsed.dataset) {
        throw new Error(
          parsed.errors[0] || "A série climática não passou na validação.",
        );
      }
      if (abortRef.current !== controller) return;
      setNasaDataset(parsed.dataset);
      setLoadState("valid");
      setLoadStage(null);
    } catch (error) {
      if (abortRef.current !== controller) return;
      if (controller.signal.aborted) {
        setLoadState("idle");
        setLoadStage(null);
        return;
      }
      setLoadState("error");
      setLoadStage(null);
      setLoadError(
        error instanceof Error
          ? error.message
          : "Não foi possível preparar a série climática.",
      );
    }
  };
  const fetchNasaPower = async (latitude: number, longitude: number) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoadState("loading");
    setLoadError(null);
    setLoadStage("Conectando à NASA POWER");
    try {
      const response = await fetch(
        `/api/climate/nasa-power?lat=${latitude}&lon=${longitude}&year=${year}`,
        { signal: controller.signal },
      );
      if (abortRef.current !== controller) return;
      setLoadStage("Validando os registros horários");
      const payload = (await response.json()) as NasaPowerPayload & {
        error?: string;
      };
      if (!response.ok) {
        throw new Error(payload.error || "Série climática indisponível.");
      }
      const parsed = parseNasaPowerClimate(payload, {
        city: location.city || project.city,
        state: location.state || project.state,
        latitude,
        longitude,
        year,
        retrievedAt: new Date().toISOString(),
      });
      if (!parsed.dataset) {
        throw new Error(
          parsed.errors[0] || "A série climática não passou na validação.",
        );
      }
      if (abortRef.current !== controller) return;
      setNasaDataset(parsed.dataset);
      setLoadState("valid");
      setLoadStage(null);
    } catch (error) {
      if (abortRef.current !== controller) return;
      if (controller.signal.aborted) {
        setLoadState("idle");
        setLoadStage(null);
        return;
      }
      setLoadState("error");
      setLoadStage(null);
      setLoadError(
        error instanceof Error
          ? error.message
          : "Não foi possível preparar a série climática.",
      );
    }
  };

  const loadBankableReference = async () => {
    if (
      !locationValid ||
      latitude === null ||
      longitude === null ||
      !Number.isInteger(bankableYear) ||
      bankableYear < 2005 ||
      bankableYear > 2025
    ) {
      return;
    }
    resetMcpStudy();
    bankableAbortRef.current?.abort();
    const controller = new AbortController();
    bankableAbortRef.current = controller;
    const requestedProvider = bankableReferenceProvider;
    setBankableLoadState("loading");
    setBankableReferenceError(null);
    setBankableReference(null);
    setBankableLoadStage(
      requestedProvider === "pvgis"
        ? "Obtendo ano histórico PVGIS"
        : "Obtendo ano histórico NASA POWER",
    );
    try {
      const endpoint =
        requestedProvider === "pvgis"
          ? `/api/climate/pvgis?lat=${latitude}&lon=${longitude}&mode=seriescalc&year=${bankableYear}`
          : `/api/climate/nasa-power?lat=${latitude}&lon=${longitude}&year=${bankableYear}`;
      const response = await fetch(endpoint, { signal: controller.signal });
      if (bankableAbortRef.current !== controller) return;
      setBankableLoadStage("Validando 8.760 registros comparáveis");
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(
          payload.error || "A referência histórica não está disponível.",
        );
      }
      let dataset: ClimateDataset | null;
      let errors: string[];
      if (requestedProvider === "pvgis") {
        const { parsePvgisClimate } = await import("./pvgis");
        const parsed = parsePvgisClimate(payload, {
          city: location.city || project.city,
          state: location.state || project.state,
          latitude,
          longitude,
          year: bankableYear,
          product: "historical",
          retrievedAt: new Date().toISOString(),
        });
        dataset = parsed.dataset;
        errors = parsed.errors;
      } else {
        const parsed = parseNasaPowerClimate(payload as NasaPowerPayload, {
          city: location.city || project.city,
          state: location.state || project.state,
          latitude,
          longitude,
          year: bankableYear,
          retrievedAt: new Date().toISOString(),
        });
        dataset = parsed.dataset;
        errors = parsed.errors;
      }
      if (!dataset) {
        throw new Error(
          errors[0] || "A referência não passou na validação horária.",
        );
      }
      if (bankableAbortRef.current !== controller) return;
      setBankableReference(dataset);
      setBankableLoadState("valid");
      setBankableLoadStage(null);
    } catch (error) {
      if (bankableAbortRef.current !== controller) return;
      if (controller.signal.aborted) {
        setBankableLoadState("idle");
        setBankableLoadStage(null);
        return;
      }
      setBankableLoadState("error");
      setBankableLoadStage(null);
      setBankableReferenceError(
        error instanceof Error
          ? error.message
          : "Não foi possível preparar a referência histórica.",
      );
    }
  };

  const loadMcpLongTerm = async () => {
    const requestedYears = mcpEndYear - mcpStartYear + 1;
    if (
      !locationValid ||
      latitude === null ||
      longitude === null ||
      bankableReferenceProvider !== "pvgis" ||
      bankableReference?.source !== "pvgis" ||
      !bankableStation ||
      !Number.isInteger(mcpStartYear) ||
      !Number.isInteger(mcpEndYear) ||
      requestedYears < 10 ||
      requestedYears > 20 ||
      bankableYear < mcpStartYear ||
      bankableYear > mcpEndYear
    ) {
      setMcpLoadState("error");
      setMcpLoadError(
        "Use referência PVGIS e uma faixa de 10 a 20 anos que inclua o ano simultâneo da estação.",
      );
      return;
    }
    mcpAbortRef.current?.abort();
    const controller = new AbortController();
    mcpAbortRef.current = controller;
    setMcpLoadState("loading");
    setMcpLoadStage(
      `Obtendo ${requestedYears} anos históricos do PVGIS`,
    );
    setMcpLoadError(null);
    setMcpReferences([]);
    setMcpExcludedYears([]);
    setMcpSelectedYear(null);
    try {
      const response = await fetch(
        `/api/climate/pvgis?lat=${latitude}&lon=${longitude}&mode=seriescalc&startYear=${mcpStartYear}&endYear=${mcpEndYear}`,
        { signal: controller.signal },
      );
      if (mcpAbortRef.current !== controller) return;
      setMcpLoadStage("Separando e auditando cada ano civil");
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(
          payload.error || "A série histórica longa não está disponível.",
        );
      }
      const { parsePvgisHistoricalYears } = await import("./pvgis");
      const parsed = parsePvgisHistoricalYears(payload, {
        city: location.city || project.city,
        state: location.state || project.state,
        latitude,
        longitude,
        startYear: mcpStartYear,
        endYear: mcpEndYear,
        retrievedAt: new Date().toISOString(),
      });
      if (parsed.errors.length > 0 || parsed.datasets.length < 2) {
        throw new Error(
          parsed.errors[0] ||
            "Menos de dois anos completos passaram pela validação.",
        );
      }
      if (mcpAbortRef.current !== controller) return;
      setMcpReferences(parsed.datasets);
      setMcpExcludedYears(parsed.excludedYears);
      setMcpSelectedYear(
        parsed.datasets.some((dataset) => dataset.year === bankableYear)
          ? bankableYear
          : (parsed.datasets[0]?.year ?? null),
      );
      setMcpLoadState("valid");
      setMcpLoadStage(null);
    } catch (error) {
      if (mcpAbortRef.current !== controller) return;
      if (controller.signal.aborted) {
        setMcpLoadState("idle");
        setMcpLoadStage(null);
        return;
      }
      setMcpLoadState("error");
      setMcpLoadStage(null);
      setMcpLoadError(
        error instanceof Error
          ? error.message
          : "Não foi possível preparar a série longa MCP.",
      );
    }
  };
  /* ---------------------------------------------------------------------- */
  /*  Consenso multi-fonte                                                   */
  /* ---------------------------------------------------------------------- */


  const importBankableStation = async (file: File | undefined) => {
    if (!file) return;
    resetMcpStudy();
    setBankableStation(null);
    setStationRepresentativenessConfirmed(false);
    setBankableFile({
      status: "reading",
      name: file.name,
      encoding: null,
      errors: [],
    });
    if (!locationValid || latitude === null || longitude === null) {
      setBankableFile({
        status: "invalid",
        name: file.name,
        encoding: null,
        errors: ["Confirme o ponto do projeto antes de carregar a estação."],
      });
      return;
    }
    if (file.size > MAX_INMET_FILE_BYTES) {
      setBankableFile({
        status: "invalid",
        name: file.name,
        encoding: null,
        errors: ["O arquivo excede o limite de 8 MB."],
      });
      return;
    }
    try {
      const decoded = decodeMeteorologicalFile(await file.arrayBuffer());
      let evidence: BankableStationEvidence;
      if (bankableStationProvider === "sonda") {
        const { parseSondaCsv } = await import("./sonda");
        const parsed = parseSondaCsv(decoded.text, {
          fileName: file.name,
          parsedAt: new Date().toISOString(),
          latitude,
          longitude,
          stationName: location.city || project.city,
        });
        if (!parsed.dataset) {
          throw new Error(parsed.errors[0] || "O arquivo SONDA é inválido.");
        }
        evidence = {
          provider: "sonda",
          dataset: parsed.dataset,
          fileName: file.name,
          encoding: decoded.encoding,
          stationName: location.city || project.city,
          distanceKm: null,
        };
      } else {
        const parsed = parseInmetCsv(decoded.text, {
          fileName: file.name,
          parsedAt: new Date().toISOString(),
        });
        if (!parsed.dataset) {
          throw new Error(parsed.errors[0] || "O arquivo INMET é inválido.");
        }
        const stationDistance =
          parsed.dataset.station.latitude !== null &&
          parsed.dataset.station.longitude !== null
            ? distanceKm(
                latitude,
                longitude,
                parsed.dataset.station.latitude,
                parsed.dataset.station.longitude,
              )
            : null;
        evidence = {
          provider: "inmet",
          dataset: normalizedInmetClimate(
            parsed.dataset,
            latitude,
            longitude,
          ),
          fileName: file.name,
          encoding: decoded.encoding,
          stationId: parsed.dataset.station.wmoCode ?? undefined,
          stationName: parsed.dataset.station.stationName ?? undefined,
          distanceKm: stationDistance,
        };
      }
      setBankableStation(evidence);
      if (evidence.dataset.year !== undefined) {
        const nextMcpRange = defaultMcpRange(evidence.dataset.year);
        setBankableYear(evidence.dataset.year);
        setMcpStartYear(nextMcpRange.startYear);
        setMcpEndYear(nextMcpRange.endYear);
        setBankableReference((current) =>
          current?.year === evidence.dataset.year ? current : null,
        );
      }
      setBankableFile({
        status: "valid",
        name: file.name,
        encoding: decoded.encoding,
        errors: [],
      });
    } catch (error) {
      setBankableFile({
        status: "invalid",
        name: file.name,
        encoding: null,
        errors: [
          error instanceof Error ? error.message : "Erro desconhecido.",
        ],
      });
    }
  };
  const latitude = numberFromInput(location.latitude);
  const longitude = numberFromInput(location.longitude);
  const altitude = numberFromInput(location.altitude);
  const locationValid = Boolean(
    location.city.trim() &&
      /^[A-Z]{2}$/.test(location.state) &&
      latitude !== null &&
      longitude !== null &&
      latitude >= -34 &&
      latitude <= 6 &&
      longitude >= -75 &&
      longitude <= -32,
  );
  const nasaDatasetIsCurrent = Boolean(
    nasaDataset &&
      latitude !== null &&
      longitude !== null &&
      (provider === "pvgis" || provider === "sonda" || nasaDataset.year === year) &&
      Math.abs(nasaDataset.latitude - latitude) < 0.00001 &&
      Math.abs(nasaDataset.longitude - longitude) < 0.00001,
  );
  const inmetDatasetAccepted = Boolean(
    inmetDataset && inmetFile.status === "valid",
  );
  const inmetStationDistanceKm =
    inmetDataset?.station.latitude !== null &&
    inmetDataset?.station.latitude !== undefined &&
    inmetDataset.station.longitude !== null &&
    latitude !== null &&
    longitude !== null
      ? distanceKm(
          latitude,
          longitude,
          inmetDataset.station.latitude,
          inmetDataset.station.longitude,
        )
      : null;
  const activeDatasetReady = Boolean(
    locationValid &&
      (provider === "nasa-power" || provider === "pvgis"
        ? nasaDatasetIsCurrent
        : provider === "sonda"
          ? nasaDataset?.source === "sonda" && nasaDataset.records.length === 8760
          : inmetDatasetAccepted),
  );
  const meanNasaWindSpeedMs = useMemo(
    () =>
      nasaDataset
        ? nasaDataset.records.reduce(
            (sum, record) => sum + record.windSpeedMs,
            0,
          ) / nasaDataset.records.length
        : null,
    [nasaDataset],
  );

  /**
   * A vaga do PVGIS so e preenchida quando a fonte ativa E PVGIS. Aproveitar
   * aqui uma serie da NASA POWER porque ela esta carregada rotularia como PVGIS
   * um dado que nao e — e esse rotulo entra no fingerprint do consenso, que
   * existe justamente para dizer de onde veio cada parcela.
   */
  const pvgisSlotDataset =
    provider === "pvgis" && nasaDatasetIsCurrent ? nasaDataset : null;

  const multiSourceInputs = useMemo(() => {
    const inputs: MultiSourceClimateInput[] = [];
    if (pvgisSlotDataset) {
      inputs.push({ provider: "pvgis", dataset: pvgisSlotDataset, weight: 1 });
    }
    if (nsrdbSlot.dataset) {
      inputs.push({ provider: "nsrdb", dataset: nsrdbSlot.dataset, weight: nsrdbSlot.weight });
    }
    if (era5Slot.dataset) {
      inputs.push({ provider: "era5", dataset: era5Slot.dataset, weight: era5Slot.weight });
    }
    return inputs;
  }, [pvgisSlotDataset, nsrdbSlot.dataset, nsrdbSlot.weight, era5Slot.dataset, era5Slot.weight]);

  const resetMultiSourceConsensus = () => {
    setMultiSourceConsensus(null);
    setMultiSourceErrors([]);
  };

  const importNsrdbCsv = async (file: File | undefined) => {
    if (!file) return;
    resetMultiSourceConsensus();
    if (file.size > MAX_MULTI_SOURCE_FILE_BYTES) {
      setNsrdbSlot({
        ...EMPTY_MULTI_SOURCE_SLOT,
        fileName: file.name,
        errors: ["O arquivo excede o limite de 24 MB."],
      });
      return;
    }
    try {
      const parsed = parseNsrdbCsv(await file.text(), {
        fileName: file.name,
        latitude: latitude ?? undefined,
        longitude: longitude ?? undefined,
      });
      setNsrdbSlot((previous) => ({
        ...previous,
        dataset: parsed.dataset,
        fileName: file.name,
        errors: parsed.errors,
        warnings: parsed.warnings,
      }));
    } catch (error) {
      setNsrdbSlot({
        ...EMPTY_MULTI_SOURCE_SLOT,
        fileName: file.name,
        errors: [error instanceof Error ? error.message : "Falha ao ler o CSV do NSRDB."],
      });
    }
  };

  const importEra5Points = async (file: File | undefined) => {
    if (!file) return;
    resetMultiSourceConsensus();
    if (file.size > MAX_MULTI_SOURCE_FILE_BYTES) {
      setEra5Slot({
        ...EMPTY_MULTI_SOURCE_SLOT,
        fileName: file.name,
        errors: ["O arquivo excede o limite de 24 MB."],
      });
      return;
    }
    if (latitude === null || longitude === null) {
      setEra5Slot({
        ...EMPTY_MULTI_SOURCE_SLOT,
        fileName: file.name,
        errors: ["Confirme o ponto do projeto antes de carregar o ERA5."],
      });
      return;
    }
    try {
      const raw: unknown = JSON.parse(await file.text());
      const rows = Array.isArray(raw) ? raw : (raw as { rows?: unknown }).rows;
      if (!Array.isArray(rows)) {
        setEra5Slot({
          ...EMPTY_MULTI_SOURCE_SLOT,
          fileName: file.name,
          errors: [
            "O arquivo precisa ser uma lista de pontos horarios decodificados, ou um objeto com a chave `rows`.",
          ],
        });
        return;
      }
      const parsed = parseEra5HourlyPoints(rows as Era5HourlyPoint[], {
        year,
        latitude,
        longitude,
      });
      setEra5Slot((previous) => ({
        ...previous,
        dataset: parsed.dataset,
        fileName: file.name,
        errors: parsed.errors,
        warnings: parsed.warnings,
      }));
    } catch (error) {
      setEra5Slot({
        ...EMPTY_MULTI_SOURCE_SLOT,
        fileName: file.name,
        errors: [error instanceof Error ? error.message : "Falha ao ler os pontos ERA5."],
      });
    }
  };

  const buildConsensus = () => {
    const built = buildMultiSourceClimateConsensus(multiSourceInputs, {
      targetLatitude: latitude ?? undefined,
      targetLongitude: longitude ?? undefined,
    });
    // Os erros de validacao sao mostrados COMO VIERAM. Resumi-los num "falhou"
    // esconderia justamente o que diz por que falhou: ano divergente, ponto
    // distante demais, intervalo diferente, calendario incompativel.
    setMultiSourceErrors(built.errors);
    setMultiSourceConsensus(built.result);
  };

  const adoptConsensus = async () => {
    if (!multiSourceConsensus || latitude === null || longitude === null) return;
    setMultiSourceAdopting(true);
    setLoadError(null);
    try {
      const summary = multiSourceConsensus.summary;
      const quality = assessBankableClimate(multiSourceConsensus.dataset).summary;
      const dataset: ClimateDataset = {
        ...multiSourceConsensus.dataset,
        quality,
        multiSourceConsensus: summary,
      };
      const cloudDatasetStored = await saveCloudClimateDataset(project.id, dataset);
      // A localizacao e remontada aqui porque a do fluxo normal e local
      // ao salvamento por provedor; o consenso tem caminho proprio.
      onSave(
        {
          address: location.address,
          city: location.city || project.city,
          state: location.state || project.state,
          latitude,
          longitude,
          altitudeM: altitude,
          source: location.source,
        },
        {
          source: "multi-source-consensus",
          label: `Consenso ${summary.providers.map((entry: { provider: string }) => entry.provider.toUpperCase()).join(" + ")}`,
          year: multiSourceConsensus.comparison.year,
          checksum: dataset.checksum,
          recordCount: dataset.records.length,
          intervalMinutes: 60,
          annualGhiKwhM2: dataset.annualGhiKwhM2,
          meanTemperatureC: dataset.meanTemperatureC,
          timeStandard: "UTC",
          apiVersion: summary.modelVersion,
          retrievedAt: new Date().toISOString(),
          quality,
          cloudDatasetStored,
        },
      );
    } catch (error) {
      setLoadError(
        error instanceof Error ? error.message : "Falha ao adotar o consenso.",
      );
    } finally {
      setMultiSourceAdopting(false);
    }
  };
  const activeQuality = useMemo(() => {
    if (!activeDatasetReady) return null;
    if (
      (provider === "nasa-power" ||
        provider === "pvgis" ||
        provider === "sonda") &&
      nasaDataset
    ) {
      return assessBankableClimate(nasaDataset).summary;
    }
    const currentLatitude = numberFromInput(location.latitude);
    const currentLongitude = numberFromInput(location.longitude);
    if (
      provider === "inmet" &&
      inmetDataset &&
      currentLatitude !== null &&
      currentLongitude !== null
    ) {
      return assessBankableClimate(
        normalizedInmetClimate(
          inmetDataset,
          currentLatitude,
          currentLongitude,
        ),
      ).summary;
    }
    return null;
  }, [
    activeDatasetReady,
    inmetDataset,
    location.latitude,
    location.longitude,
    nasaDataset,
    provider,
  ]);
  const activeQualityPassed =
    activeQuality?.evidenceLevel === "quality-controlled" ||
    activeQuality?.evidenceLevel === "bankable-candidate";
  const bankableReconciliation = useMemo<BankableReconciliation>(() => {
    if (!bankableReference || !bankableStation) {
      return { model: null, candidate: null, error: null };
    }
    if (
      bankableReference.year === undefined ||
      bankableStation.dataset.year === undefined
    ) {
      return {
        model: null,
        candidate: null,
        error: "Referência e estação precisam declarar um ano histórico completo.",
      };
    }
    if (bankableReference.year !== bankableStation.dataset.year) {
      return {
        model: null,
        candidate: null,
        error: `Os insumos não são do mesmo ano: referência ${bankableReference.year} e estação ${bankableStation.dataset.year}.`,
      };
    }
    try {
      const model = fitMonthlyStationSatelliteAdjustment(
        bankableStation.dataset,
        bankableReference,
      );
      const candidate = applyMonthlyStationSatelliteAdjustment(
        bankableReference,
        model,
      );
      return { model, candidate, error: null };
    } catch (error) {
      return {
        model: null,
        candidate: null,
        error:
          error instanceof Error
            ? error.message
            : "Os insumos não puderam ser reconciliados.",
      };
    }
  }, [bankableReference, bankableStation]);
  const mcpAnalysis = useMemo<McpAnalysis>(() => {
    if (mcpReferences.length === 0) {
      return { result: null, error: null };
    }
    if (!bankableStation || !bankableReference) {
      return {
        result: null,
        error: "A estação e a referência simultânea não estão mais disponíveis.",
      };
    }
    const built = buildLongTermMcp(
      bankableStation.dataset,
      bankableReference,
      mcpReferences,
      { excludedYears: mcpExcludedYears },
    );
    return {
      result: built.result,
      error:
        built.errors.length > 0
          ? built.errors.map((error) => error.message).join(" ")
          : null,
    };
  }, [
    bankableReference,
    bankableStation,
    mcpExcludedYears,
    mcpReferences,
  ]);
  const mcpRequestedYearCount = mcpEndYear - mcpStartYear + 1;
  const mcpRangeValid =
    Number.isInteger(mcpStartYear) &&
    Number.isInteger(mcpEndYear) &&
    mcpRequestedYearCount >= 10 &&
    mcpRequestedYearCount <= 20 &&
    bankableYear >= mcpStartYear &&
    bankableYear <= mcpEndYear;
  const mcpCanLoad = Boolean(
    bankableReferenceProvider === "pvgis" &&
      bankableReference?.source === "pvgis" &&
      bankableStation &&
      bankableReconciliation.candidate &&
      mcpRangeValid,
  );
  const bankableSpatialReviewRequired = Boolean(
    bankableStation &&
      (bankableStation.distanceKm === null || bankableStation.distanceKm > 50),
  );
  const bankableSpatialAccepted =
    !bankableSpatialReviewRequired || stationRepresentativenessConfirmed;
  const bankableCandidateUsable = Boolean(
    bankableReconciliation.candidate &&
      bankableReconciliation.candidate.quality?.evidenceLevel !== "rejected" &&
      bankableSpatialAccepted,
  );

  useEffect(
    () => () => {
      abortRef.current?.abort();
      bankableAbortRef.current?.abort();
      mcpAbortRef.current?.abort();
    },
    [],
  );

  const selectProvider = (nextProvider: ActiveProvider) => {
    abortRef.current?.abort();
    setProvider(nextProvider);
    setLoadError(null);
    setLoadStage(null);
    if (loadState === "loading") setLoadState("idle");
  };

  const updateLocation = (next: ProjectLocationDraft) => {
    abortRef.current?.abort();
    bankableAbortRef.current?.abort();
    resetMcpStudy();
    setLocation(next);
    setLoadStage(null);
    setBankableLoadStage(null);
    setBankableReference(null);
    setBankableStation(null);
    setStationRepresentativenessConfirmed(false);
    if (loadState === "loading") setLoadState("idle");
    if (bankableLoadState === "loading") setBankableLoadState("idle");
  };

  const updateYear = (nextYear: number) => {
    abortRef.current?.abort();
    setYear(nextYear);
    setLoadStage(null);
    if (loadState === "loading") setLoadState("idle");
  };

  const loadClimate = async () => {
    if (!locationValid || latitude === null || longitude === null) return;
    if (provider === "nasa-power") {
      fetchNasaPower(latitude, longitude);
    } else if (provider === "pvgis") {
      fetchPvgis(latitude, longitude, "tmy", year);
    }
  };

  const importInmet = async (file: File | undefined) => {
    if (!file) return;
    setInmetDataset(null);
    setInmetFile({
      status: "reading",
      name: file.name,
      encoding: null,
      errors: [],
    });
    if (file.size > MAX_INMET_FILE_BYTES) {
      setInmetFile({
        status: "invalid",
        name: file.name,
        encoding: null,
        errors: [
          `O arquivo tem ${(file.size / 1024 / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} MB. O limite é 8 MB.`,
        ],
      });
      return;
    }

    const isSonda = provider === "sonda";
    try {
      const decoded = decodeMeteorologicalFile(await file.arrayBuffer());
      if (isSonda) {
        const { parseSondaCsv } = await import("./sonda");
        if (latitude === null || longitude === null) {
          throw new Error(
            "Confirme as coordenadas da estação/projeto antes de importar SONDA.",
          );
        }
        const parsed = parseSondaCsv(decoded.text, {
          fileName: file.name,
          parsedAt: new Date().toISOString(),
          latitude,
          longitude,
          stationName: location.city || project.city,
        });
        if (!parsed.dataset) {
          throw new Error(parsed.errors[0] || "O arquivo SONDA é inválido.");
        }
        setNasaDataset(parsed.dataset);
        setInmetDataset(null);
      } else {
        const parsed = parseInmetCsv(decoded.text, {
          fileName: file.name,
          parsedAt: new Date().toISOString(),
        });
        if (!parsed.dataset) {
          throw new Error(parsed.errors[0] || "O arquivo INMET é inválido.");
        }
        setInmetDataset(parsed.dataset);
        setNasaDataset(null);
      }
      setInmetFile({
        status: "valid",
        name: file.name,
        encoding: decoded.encoding,
        errors: [],
      });
    } catch (error) {
      setInmetFile({
        status: "invalid",
        name: file.name,
        encoding: null,
        errors: [
          error instanceof Error ? error.message : "Erro desconhecido.",
        ],
      });
    }
  };

  const cancelLoad = () => {
    abortRef.current?.abort();
  };

  const selectBankableReferenceProvider = (
    nextProvider: BankableReferenceProvider,
  ) => {
    bankableAbortRef.current?.abort();
    resetMcpStudy();
    setBankableReferenceProvider(nextProvider);
    setBankableReference(null);
    setBankableReferenceError(null);
    setBankableLoadStage(null);
    if (bankableLoadState === "loading") setBankableLoadState("idle");
  };

  const selectBankableStationProvider = (
    nextProvider: BankableStationProvider,
  ) => {
    resetMcpStudy();
    setBankableStationProvider(nextProvider);
    setBankableStation(null);
    setStationRepresentativenessConfirmed(false);
    setBankableFile({
      status: "idle",
      name: null,
      encoding: null,
      errors: [],
    });
  };

  const updateBankableYear = (nextYear: number) => {
    bankableAbortRef.current?.abort();
    resetMcpStudy();
    const nextMcpRange = defaultMcpRange(nextYear);
    setMcpStartYear(nextMcpRange.startYear);
    setMcpEndYear(nextMcpRange.endYear);
    setBankableYear(nextYear);
    setBankableReference(null);
    setBankableReferenceError(null);
    setBankableLoadStage(null);
    if (bankableLoadState === "loading") setBankableLoadState("idle");
  };

  const cancelBankableLoad = () => {
    bankableAbortRef.current?.abort();
  };

  const cancelMcpLoad = () => {
    mcpAbortRef.current?.abort();
  };

  const saveClimate = async () => {
    if (
      !activeDatasetReady ||
      activeQuality?.evidenceLevel === "rejected" ||
      latitude === null ||
      longitude === null
    ) {
      return;
    }
    const projectLocation: ProjectLocation = {
      address: location.address,
      city: location.city || project.city,
      state: location.state || project.state,
      latitude,
      longitude,
      altitudeM: altitude,
      source: location.source,
    };
    let dataset: ClimateDataset;
    let climate: ProjectClimate;
    if ((provider === "nasa-power" || provider === "pvgis" || provider === "sonda") && nasaDataset) {
      dataset = nasaDataset;
      climate = {
        source: provider,
        label: nasaDataset.label,
        year: nasaDataset.year,
        checksum: nasaDataset.checksum,
        recordCount: nasaDataset.records.length,
        intervalMinutes: nasaDataset.intervalMinutes ?? 60,
        annualGhiKwhM2: nasaDataset.annualGhiKwhM2,
        meanTemperatureC: nasaDataset.meanTemperatureC,
        meanWindSpeedMs: meanNasaWindSpeedMs ?? undefined,
        timeStandard: nasaDataset.timeStandard,
        apiVersion: nasaDataset.apiVersion,
        retrievedAt: nasaDataset.retrievedAt,
        providerId: provider,
        variableProvenance: {
          ghi: provider === "sonda" ? "station-observation" : "provider",
          dni: provider === "sonda" && nasaDataset.records.some((record) => record.dniWm2 === null) ? "derived-by-engine" : "provider",
          dhi: provider === "sonda" && nasaDataset.records.some((record) => record.dhiWm2 === null) ? "derived-by-engine" : "provider",
          airTemperature: provider === "sonda" ? "station-observation" : "provider",
          windSpeed: provider === "sonda" ? "station-observation" : "provider",
        },
      };
    } else if (provider === "inmet" && inmetDataset) {
      dataset = normalizedInmetClimate(inmetDataset, latitude, longitude);
      climate = {
        source: provider,
        label: inmetDataset.label,
        year: inmetDataset.year,
        checksum: inmetDataset.checksum,
        recordCount: inmetDataset.quality.annualUniqueTimestampCount,
        intervalMinutes: 60,
        annualGhiKwhM2: inmetDataset.annualGhiKwhM2 ?? undefined,
        meanTemperatureC: inmetDataset.meanTemperatureC ?? undefined,
        meanWindSpeedMs: inmetDataset.meanWindSpeedMs ?? undefined,
        timeStandard: "UTC",
        apiVersion: inmetDataset.provenance.parserVersion,
        retrievedAt: inmetDataset.provenance.parsedAt ?? undefined,
        providerId: provider,
        stationId: inmetDataset.station.wmoCode ?? undefined,
        stationName: inmetDataset.station.stationName ?? undefined,
        originalFileName: inmetFile.name ?? undefined,
        variableProvenance: {
          ghi: "station-observation",
          dni: "derived-by-engine",
          dhi: "derived-by-engine",
          airTemperature: "station-observation",
          windSpeed: "station-observation",
        },
      };
    } else {
      return;
    }

    const quality = assessBankableClimate(dataset).summary;
    dataset = { ...dataset, quality };
    climate = { ...climate, quality };

    setSavePending(true);
    setLoadError(null);
    try {
      const cloudDatasetStored = await saveCloudClimateDataset(project.id, dataset);
      onSave(projectLocation, { ...climate, cloudDatasetStored });
    } catch (error) {
      setLoadError(
        error instanceof Error
          ? `A série foi validada, mas não pôde ser salva na nuvem: ${error.message}`
          : "A série foi validada, mas não pôde ser salva na nuvem.",
      );
    } finally {
      setSavePending(false);
    }
  };

  const downloadBankableCsv = () => {
    const candidate = bankableReconciliation.candidate;
    if (!candidate) return;
    const blob = new Blob([normalizedCsv(candidate)], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `pvbr-clima-bancavel-${candidate.year ?? "ano"}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const downloadMcpSummaryCsv = () => {
    const result = mcpAnalysis.result;
    if (!result) return;
    const metadata = [
      `# model_version=${result.modelVersion}`,
      `# fingerprint=${result.fingerprint}`,
      `# evidence_level=${result.evidenceLevel}`,
      `# concurrent_year=${result.concurrentYear}`,
      `# accepted_years=${result.distribution.yearCount}`,
      `# excluded_years=${result.excludedYears.length}`,
      `# pearson_r_before=${result.diagnostics.pearsonRBefore}`,
      `# pearson_r_after=${result.diagnostics.pearsonRAfter}`,
      `# nrmse_before_percent=${result.diagnostics.normalizedRmsePercentBefore}`,
      `# nrmse_after_percent=${result.diagnostics.normalizedRmsePercentAfter}`,
      `# ghi_p50_kwh_m2=${result.distribution.p50GhiKwhM2}`,
      `# ghi_p75_kwh_m2=${result.distribution.p75GhiKwhM2}`,
      `# ghi_p90_kwh_m2=${result.distribution.p90GhiKwhM2}`,
      `# interannual_variability_percent=${result.distribution.interannualVariabilityPercent}`,
    ];
    const header =
      "year;reference_ghi_kwh_m2;corrected_ghi_kwh_m2;adjustment_percent;deviation_from_mean_percent;reference_checksum;corrected_checksum";
    const rows = result.annualResources.map((entry) =>
      [
        entry.year,
        entry.referenceGhiKwhM2,
        entry.correctedGhiKwhM2,
        entry.adjustmentPercent,
        entry.deviationFromMeanPercent,
        entry.referenceChecksum,
        entry.correctedChecksum,
      ].join(";"),
    );
    downloadLocalText(
      [...metadata, header, ...rows].join("\n"),
      `pvbr-mcp-${result.annualResources[0]?.year}-${result.annualResources.at(-1)?.year}.csv`,
    );
  };

  const downloadMcpTmyCsv = () => {
    const result = mcpAnalysis.result;
    if (!result) return;
    downloadLocalText(
      normalizedCsv(result.tmy.dataset),
      `pvbr-mcp-tmy-${result.annualResources[0]?.year}-${result.annualResources.at(-1)?.year}.csv`,
    );
  };

  const downloadMcpSelectedYearCsv = () => {
    const result = mcpAnalysis.result;
    if (!result || mcpSelectedYear === null) return;
    const dataset = result.adjustedYears.find(
      (candidate) => candidate.year === mcpSelectedYear,
    );
    if (!dataset) return;
    downloadLocalText(
      normalizedCsv(dataset),
      `pvbr-mcp-corrigido-${mcpSelectedYear}.csv`,
    );
  };

  const downloadMcpJson = () => {
    const result = mcpAnalysis.result;
    if (!result) return;
    downloadLocalText(
      JSON.stringify(result),
      `pvbr-mcp-long-term-${result.annualResources[0]?.year}-${result.annualResources.at(-1)?.year}.json`,
      "application/json",
    );
  };

  const downloadCsv = () => {
    if (!nasaDataset) return;
    const blob = new Blob([normalizedCsv(nasaDataset)], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `pvbr-${provider}-${nasaDataset.year ?? "ano"}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const activeYear =
    provider === "pvgis"
      ? "TMY"
      : provider === "nasa-power" || provider === "sonda"
        ? nasaDataset?.year ?? year
        : inmetDataset?.year;
  const activeRecordCount =
    provider === "nasa-power" || provider === "pvgis" || provider === "sonda"
      ? nasaDataset?.records.length
      : inmetDataset?.quality.annualUniqueTimestampCount;

  return (
    <>
      <header className="topbar climate-topbar">
        <div className="breadcrumb">
          <button type="button" onClick={onBack}>Projeto</button>
          <span>/</span>
          <strong>Local e clima</strong>
        </div>
        <div className="topbar-actions">
          <span className="save-state"><span aria-hidden="true">●</span> Rascunho local</span>
          <button className="button button-quiet" type="button" onClick={onBack}>Sair</button>
        </div>
      </header>

      <div className="climate-studio-content">
        <section className="simulation-title-row climate-title-row">
          <div>
            <span className="eyebrow">FASE 10 · CLIMA BRASIL</span>
            <h1>Localização e série climática</h1>
            <p>Escolha uma fonte rastreável e prepare um ano histórico para <strong>{project.name}</strong>.</p>
          </div>
          <div className="engine-version-card climate-source-badge">
            <span>FONTE SELECIONADA</span>
            <strong>{provider === "nasa-power" ? "NASA POWER" : provider === "pvgis" ? "PVGIS" : provider === "sonda" ? "Rede SONDA" : "INMET"}</strong>
            <small>{provider === "nasa-power" ? "API direta · satélite e reanálise" : provider === "pvgis" ? "API europeia · alta performance" : "Upload oficial · estação automática"}</small>
          </div>
        </section>

        <ol className="simulation-flow climate-flow" aria-label="Etapas da preparação climática">
          <li className={locationValid ? "flow-done" : "flow-current"} aria-current={!locationValid ? "step" : undefined}><span>{locationValid ? "✓" : "1"}</span><small>Localização</small></li>
          <li aria-hidden="true"><i /></li>
          <li className={activeDatasetReady ? "flow-done" : locationValid ? "flow-current" : ""} aria-current={locationValid && !activeDatasetReady ? "step" : undefined}><span>{activeDatasetReady ? "✓" : "2"}</span><small>Série horária</small></li>
          <li aria-hidden="true"><i /></li>
          <li className={activeDatasetReady ? "flow-current" : ""} aria-current={activeDatasetReady ? "step" : undefined}><span>3</span><small>Aprovação</small></li>
        </ol>

        <div className="climate-studio-grid">
          <div className="climate-studio-main">
            <section className="panel climate-work-section">
              <header className="simulation-section-heading">
                <span>01</span>
                <div><h2>Localização do projeto</h2><p>Busca explícita por endereço ou coordenadas WGS84 informadas manualmente.</p></div>
              </header>
              <LocationPicker value={location} onChange={updateLocation} />
            </section>

            <section className="panel climate-work-section">
              <header className="simulation-section-heading">
                <span>02</span>
                <div><h2>Fonte e ano meteorológico</h2><p>NASA POWER, PVGIS ou arquivo anual oficial de estação local.</p></div>
              </header>

              <fieldset className="climate-source-choice">
                <legend>Fonte climática</legend>
                <button
                  className={provider === "nasa-power" ? "climate-choice choice-active" : "climate-choice"}
                  type="button"
                  onClick={() => selectProvider("nasa-power")}
                  aria-pressed={provider === "nasa-power"}
                >
                  <span aria-hidden="true">N</span>
                  <strong>NASA POWER</strong>
                  <small>API direta · GHI, DNI e DHI</small>
                </button>
                <button
                  className={provider === "pvgis" ? "climate-choice choice-active" : "climate-choice"}
                  type="button"
                  onClick={() => selectProvider("pvgis")}
                  aria-pressed={provider === "pvgis"}
                >
                  <span aria-hidden="true">P</span>
                  <strong>PVGIS</strong>
                  <small>API europeia · via JRC</small>
                </button>
                <button
                  className={provider === "inmet" ? "climate-choice choice-active" : "climate-choice"}
                  type="button"
                  onClick={() => selectProvider("inmet")}
                  aria-pressed={provider === "inmet"}
                >
                  <span aria-hidden="true">I</span>
                  <strong>INMET</strong>
                  <small>Upload anual · observação local</small>
                </button>
                <button
                  className={provider === "sonda" ? "climate-choice choice-active" : "climate-choice"}
                  type="button"
                  onClick={() => selectProvider("sonda")}
                  aria-pressed={provider === "sonda"}
                >
                  <span aria-hidden="true">S</span>
                  <strong>SONDA</strong>
                  <small>Upload anual · CSV BR</small>
                </button>
              </fieldset>

              {provider === "nasa-power" || provider === "pvgis" ? (
                <div className="climate-api-fetcher">
                  <div className="climate-provider-card provider-selected">
                    <div className="provider-mark" aria-hidden="true">{provider === "nasa-power" ? "N" : "P"}</div>
                    <div><span>INTEGRADO · PRÉ-VIABILIDADE</span><strong>{provider === "nasa-power" ? "NASA POWER Hourly" : "PVGIS"}</strong><small>GHI, DNI, DHI, temperatura e vento</small></div>
                    <span className="provider-status">API direta</span>
                  </div>
                  <div className="climate-download-controls">
                    <label className="field">
                      <span>Ano histórico</span>
                      <select value={year} onChange={(event) => updateYear(Number(event.target.value))}>
                        {YEAR_OPTIONS.map((option) => <option key={option}>{option}</option>)}
                      </select>
                    </label>
                    <div>
                      <button className="button button-primary" type="button" disabled={!locationValid || loadState === "loading"} onClick={loadClimate}>
                        {loadState === "loading" ? "Obtendo série…" : "Obter 8.760 horas"}
                      </button>
                      {loadState === "loading" && <button className="button button-quiet" type="button" onClick={cancelLoad}>Cancelar</button>}
                    </div>
                  </div>
                  {loadState === "loading" && (
                    <div className="climate-loading" aria-live="polite">
                      <progress aria-label="Preparando série climática" />
                      <div><strong>{loadStage}</strong><small>A consulta anual pode levar alguns segundos.</small></div>
                    </div>
                  )}
                  {loadError && <div className="climate-api-error" role="alert"><span>×</span><p><strong>Não foi possível preparar a série</strong>{loadError}</p></div>}
                </div>
              ) : (
                <>
                  <div className="climate-provider-card provider-selected">
                    <div className="provider-mark" aria-hidden="true">{provider === "sonda" ? "S" : "I"}</div>
                    <div><span>UPLOAD INTEGRADO · ESTAÇÃO</span><strong>{provider === "sonda" ? "Rede SONDA — arquivo horário" : "INMET — arquivo anual oficial"}</strong><small>Sem preenchimento silencioso; lacunas, duplicatas e variáveis ausentes bloqueiam o uso</small></div>
                    <span className="provider-status">CSV oficial</span>
                  </div>
                  <div className="csv-import-box">
                    <div>
                      <strong>Arquivo anual da estação</strong>
                      <p>Baixe no <a href={provider === "sonda" ? "https://sonda.ccst.inpe.br/acesso_dados.html" : INMET_HISTORICAL_DATA_URL} target="_blank" rel="noreferrer">portal oficial ↗</a>. Limite de 8 MB; UTF-8 e Windows-1252 aceitos. Não há preenchimento de lacunas.</p>
                    </div>
                    <label className="button button-secondary csv-file-button">
                      {inmetFile.status === "reading" ? "Lendo…" : `Selecionar arquivo ${provider === "sonda" ? "SONDA" : "INMET"}`}
                      <input
                        type="file"
                        accept=".csv,.txt,text/csv,text/plain"
                        disabled={inmetFile.status === "reading"}
                        aria-describedby="inmet-file-status"
                        onChange={(event) => {
                          const file = event.currentTarget.files?.[0];
                          event.currentTarget.value = "";
                          void importInmet(file);
                        }}
                      />
                    </label>
                  </div>
                  {inmetFile.status === "reading" && (
                    <div className="climate-loading" aria-live="polite">
                      <progress aria-label="Analisando arquivo" />
                      <div><strong>Validando 8.760 horas</strong><small>Conferindo timestamps, lacunas, duplicatas e variáveis obrigatórias.</small></div>
                    </div>
                  )}
                  {inmetFile.errors.length > 0 && (
                    <div className="climate-messages messages-error" id="inmet-file-status" role="alert">
                      {inmetFile.errors.map((message) => <p key={message}><span aria-hidden="true">×</span>{message}</p>)}
                    </div>
                  )}
                </>
              )}
            </section>

            {(provider === "nasa-power" || provider === "pvgis" || provider === "sonda") && nasaDataset && (
              <section className={`panel climate-validation-card ${nasaDatasetIsCurrent && locationValid ? "climate-validation-current" : "climate-validation-stale"}`}>
                <header className="simulation-section-heading">
                  <span>{nasaDatasetIsCurrent && locationValid ? "✓" : "!"}</span>
                  <div><h2>{nasaDatasetIsCurrent && locationValid ? "Série validada" : "Série desatualizada"}</h2><p>{nasaDatasetIsCurrent && locationValid ? "Os registros estão prontos para serem associados ao projeto." : "O local ou o ano mudou. Obtenha a série novamente."}</p></div>
                </header>
                <div className="climate-validation-kpis">
                  <article><span>Registros</span><strong>{nasaDataset.records.length.toLocaleString("pt-BR")}</strong><small>1 hora por passo</small></article>
                  <article><span>GHI anual</span><strong>{formatNumber(nasaDataset.annualGhiKwhM2, 0)}</strong><small>kWh/m²</small></article>
                  <article><span>Temperatura média</span><strong>{formatNumber(nasaDataset.meanTemperatureC, 1)} °C</strong><small>{provider === "nasa-power" ? "NASA T2M" : "série de origem"}</small></article>
                  <article><span>Vento médio</span><strong>{formatNumber(meanNasaWindSpeedMs ?? 0, 1)} m/s</strong><small>{provider === "nasa-power" ? "NASA WS10M" : "série de origem"}</small></article>
                </div>
                <dl className="climate-metadata-list">
                  <div><dt>Fonte</dt><dd>{provider === "nasa-power" ? "NASA POWER Hourly" : provider === "pvgis" ? "PVGIS 5.3" : "Rede SONDA"}</dd></div>
                  <div><dt>Período</dt><dd>{provider === "pvgis" ? "Ano meteorológico típico composto" : `01/01/${nasaDataset.year} a 31/12/${nasaDataset.year}`}</dd></div>
                  <div><dt>Padrão temporal</dt><dd>{nasaDataset.timeStandard ?? "não informado"}</dd></div>
                  <div><dt>Versão da API</dt><dd>{nasaDataset.apiVersion ?? "Informada pela fonte"}</dd></div>
                </dl>
                <div className="climate-validation-actions">
                  <button className="button button-secondary" type="button" onClick={downloadCsv}>Baixar CSV normalizado</button>
                </div>
                <div className="climate-messages">
                  {nasaDataset.warnings.map((warning) => <p key={warning}><span aria-hidden="true">i</span>{warning}</p>)}
                </div>
              </section>
            )}

            {provider === "inmet" && inmetDataset && (
              <section className={`panel climate-validation-card ${inmetDatasetAccepted && locationValid ? "climate-validation-current" : "climate-validation-stale"}`}>
                <header className="simulation-section-heading">
                  <span>{inmetDatasetAccepted && locationValid ? "✓" : "!"}</span>
                  <div>
                    <h2>{inmetDatasetAccepted && locationValid ? "Arquivo aceito" : "Arquivo auditado, mas não aceito"}</h2>
                    <p>{inmetDatasetAccepted && locationValid ? "Ano não bissexto, completo e sem preenchimento automático." : "Corrija o local ou selecione um arquivo que cumpra todos os critérios de qualidade."}</p>
                  </div>
                </header>
                <div className="climate-validation-kpis">
                  <article><span>Timestamps únicos</span><strong>{inmetDataset.quality.annualUniqueTimestampCount.toLocaleString("pt-BR")}</strong><small>de 8.760 exigidos</small></article>
                  <article><span>Completude</span><strong>{formatNumber(inmetDataset.quality.completenessPercent, 1)}%</strong><small>sem interpolação</small></article>
                  <article><span>GHI anual observado</span><strong>{formatNumber(inmetDataset.annualGhiKwhM2 ?? inmetDataset.observedGhiKwhM2, 0)}</strong><small>kWh/m²</small></article>
                  <article><span>Falhas</span><strong>{(inmetDataset.quality.missingIntervalCount + inmetDataset.quality.duplicateCount + inmetDataset.quality.invalidRowCount).toLocaleString("pt-BR")}</strong><small>lacunas + duplicatas + inválidas</small></article>
                </div>
                <dl className="climate-metadata-list">
                  <div><dt>Estação</dt><dd>{inmetDataset.station.stationName ?? "Não informada"}</dd></div>
                  <div><dt>Código WMO</dt><dd>{inmetDataset.station.wmoCode ?? "Não informado"}</dd></div>
                  <div><dt>Distância ao projeto</dt><dd>{inmetStationDistanceKm === null ? "Não calculável" : `${formatNumber(inmetStationDistanceKm, 1)} km`}</dd></div>
                  <div><dt>Ano / padrão</dt><dd>{inmetDataset.year} · UTC</dd></div>
                  <div><dt>Codificação</dt><dd>{inmetFile.encoding ?? "Não identificada"}</dd></div>
                  <div><dt>GHI</dt><dd>Observado · kJ/m² ÷ 3,6</dd></div>
                  <div><dt>DNI / DHI</dt><dd>Derivados depois pelo motor</dd></div>
                  <div><dt>Temperatura média</dt><dd>{inmetDataset.meanTemperatureC === null ? "Incompleta" : `${formatNumber(inmetDataset.meanTemperatureC, 1)} °C`}</dd></div>
                  <div><dt>Vento médio</dt><dd>{inmetDataset.meanWindSpeedMs === null ? "Incompleto" : `${formatNumber(inmetDataset.meanWindSpeedMs, 1)} m/s`}</dd></div>
                </dl>
                <div className="climate-messages">
                  <p><span aria-hidden="true">i</span>DNI e DHI permanecem ausentes nesta etapa. A decomposição será feita somente pelo motor de simulação, de forma explícita.</p>
                  {inmetStationDistanceKm !== null && inmetStationDistanceKm > 50 && (
                    <p><span aria-hidden="true">!</span>A estação está a {formatNumber(inmetStationDistanceKm, 1)} km do projeto. Avalie a representatividade espacial e uma correção local antes de usar o resultado em decisões de investimento.</p>
                  )}
                </div>
              </section>
            )}

            <section className="panel climate-work-section bankable-climate-section">
              <header className="simulation-section-heading">
                <span>03</span>
                <div>
                  <h2>Clima bancável</h2>
                  <p>Reconcilie um ano histórico de referência com uma estação do mesmo ano. O processamento desta etapa acontece no navegador e não envia nem persiste os arquivos.</p>
                </div>
              </header>

              <div className="bankable-input-grid">
                <article className="bankable-input-card">
                  <div className="bankable-input-heading">
                    <span>1</span>
                    <div><strong>Referência histórica</strong><small>Série de satélite ou reanálise no ponto do projeto</small></div>
                  </div>
                  <fieldset className="climate-source-choice bankable-source-choice">
                    <legend>Fonte da referência histórica</legend>
                    <button className={`climate-choice ${bankableReferenceProvider === "pvgis" ? "choice-active" : ""}`} type="button" aria-pressed={bankableReferenceProvider === "pvgis"} onClick={() => selectBankableReferenceProvider("pvgis")}>
                      <span>P</span><strong>PVGIS histórico</strong><small>UTC · compatível com estação</small>
                    </button>
                    <button className={`climate-choice ${bankableReferenceProvider === "nasa-power" ? "choice-active" : ""}`} type="button" aria-pressed={bankableReferenceProvider === "nasa-power"} onClick={() => selectBankableReferenceProvider("nasa-power")}>
                      <span>N</span><strong>NASA POWER</strong><small>LST · requer alinhamento futuro</small>
                    </button>
                  </fieldset>
                  <div className="bankable-reference-controls">
                    <label className="field">
                      <span>Ano de comparação</span>
                      <input type="number" min="2005" max="2025" step="1" value={bankableYear} onChange={(event) => updateBankableYear(Number(event.target.value))} />
                    </label>
                    <button className="button button-primary" type="button" disabled={!locationValid || bankableLoadState === "loading" || !Number.isInteger(bankableYear) || bankableYear < 2005 || bankableYear > 2025} onClick={() => void loadBankableReference()}>
                      {bankableLoadState === "loading" ? "Carregando…" : "Obter referência"}
                    </button>
                    {bankableLoadState === "loading" && <button className="button button-quiet" type="button" onClick={cancelBankableLoad}>Cancelar</button>}
                  </div>
                  {bankableLoadState === "loading" && (
                    <div className="climate-loading" aria-live="polite">
                      <progress aria-label="Obtendo referência histórica" />
                      <div><strong>{bankableLoadStage}</strong><small>A série deve conter exatamente 8.760 horas válidas.</small></div>
                    </div>
                  )}
                  {bankableReference && (
                    <div className="bankable-input-status status-ok">
                      <span>✓</span><div><strong>{bankableReference.label}</strong><small>{bankableReference.year} · {bankableReference.timeStandard} · {bankableReference.records.length.toLocaleString("pt-BR")} registros · checksum {bankableReference.checksum.slice(0, 10)}…</small></div>
                    </div>
                  )}
                  {bankableReferenceError && <div className="climate-api-error" role="alert"><span>×</span><p><strong>Referência não aceita</strong>{bankableReferenceError}</p></div>}
                </article>

                <article className="bankable-input-card">
                  <div className="bankable-input-heading">
                    <span>2</span>
                    <div><strong>Evidência de estação</strong><small>Arquivo oficial do mesmo ano da referência</small></div>
                  </div>
                  <fieldset className="climate-source-choice bankable-source-choice">
                    <legend>Fonte da estação</legend>
                    <button className={`climate-choice ${bankableStationProvider === "inmet" ? "choice-active" : ""}`} type="button" aria-pressed={bankableStationProvider === "inmet"} onClick={() => selectBankableStationProvider("inmet")}>
                      <span>I</span><strong>INMET</strong><small>CSV anual · UTC</small>
                    </button>
                    <button className={`climate-choice ${bankableStationProvider === "sonda" ? "choice-active" : ""}`} type="button" aria-pressed={bankableStationProvider === "sonda"} onClick={() => selectBankableStationProvider("sonda")}>
                      <span>S</span><strong>Rede SONDA</strong><small>Arquivo horário · UTC</small>
                    </button>
                  </fieldset>
                  <div className="csv-import-box bankable-station-upload">
                    <div>
                      <strong>Arquivo da estação</strong>
                      <p>O ano detectado no arquivo define automaticamente o ano de comparação. Limite de 8 MB.</p>
                    </div>
                    <label className="button button-secondary csv-file-button">
                      {bankableFile.status === "reading" ? "Analisando…" : `Selecionar ${bankableStationProvider === "sonda" ? "SONDA" : "INMET"}`}
                      <input type="file" accept=".csv,.txt,text/csv,text/plain" disabled={bankableFile.status === "reading"} onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; void importBankableStation(file); }} />
                    </label>
                  </div>
                  {bankableStation && (
                    <div className="bankable-input-status status-ok">
                      <span>✓</span><div><strong>{bankableStation.stationName ?? bankableStation.fileName}</strong><small>{bankableStation.dataset.year} · {bankableStation.dataset.timeStandard} · {bankableStation.dataset.records.length.toLocaleString("pt-BR")} registros · {bankableStation.distanceKm === null ? "distância não informada" : `${formatNumber(bankableStation.distanceKm, 1)} km do projeto`}</small></div>
                    </div>
                  )}
                  {bankableFile.errors.length > 0 && <div className="climate-messages messages-error" role="alert">{bankableFile.errors.map((message) => <p key={message}><span aria-hidden="true">×</span>{message}</p>)}</div>}
                </article>
              </div>

              {(bankableReconciliation.error || bankableReconciliation.candidate) && (
                <div className={`bankable-result ${bankableReconciliation.error ? "bankable-result-error" : "bankable-result-ready"}`}>
                  {bankableReconciliation.error ? (
                    <div className="climate-api-error" role="alert"><span>×</span><p><strong>Insumos incompatíveis</strong>{bankableReconciliation.error}</p></div>
                  ) : bankableReconciliation.model && bankableReconciliation.candidate ? (
                    <>
                      <header className="bankable-result-heading">
                        <div><span className="eyebrow">RECONCILIAÇÃO CONCLUÍDA</span><h3>Série ajustada pronta para revisão</h3><p>Os fatores foram estimados mês a mês usando somente pares horários válidos.</p></div>
                        <span className={`provider-status ${bankableReconciliation.candidate.quality?.evidenceLevel === "rejected" ? "status-rejected" : ""}`}>{bankableReconciliation.candidate.quality?.evidenceLevel ?? "triagem"}</span>
                      </header>
                      <div className="climate-validation-kpis bankable-kpis">
                        <article><span>Viés GHI antes</span><strong>{formatNumber(bankableReconciliation.model.summary.annualGhiBiasBeforePercent, 2)}%</strong><small>referência contra estação</small></article>
                        <article><span>Viés GHI depois</span><strong>{formatNumber(bankableReconciliation.model.summary.annualGhiBiasAfterPercent, 2)}%</strong><small>após ajuste mensal</small></article>
                        <article><span>Ajuste mensal médio</span><strong>{formatNumber(bankableReconciliation.model.summary.meanAbsoluteMonthlyGhiAdjustmentPercent, 2)}%</strong><small>valor absoluto do fator GHI</small></article>
                        <article><span>Pares utilizados</span><strong>{bankableReconciliation.model.summary.sampleCount.toLocaleString("pt-BR")}</strong><small>mínimo de 500 por mês</small></article>
                      </div>
                      <div className="bankable-monthly-wrap">
                        <table className="bankable-monthly-table">
                          <caption>Modelo mensal aplicado à referência</caption>
                          <thead><tr><th>Mês</th><th>Fator GHI</th><th>Δ temperatura</th><th>Fator vento</th><th>Pares</th></tr></thead>
                          <tbody>
                            {MONTH_ABBREVIATIONS.map((month, index) => <tr key={month}><td>{month}</td><td>{formatNumber(bankableReconciliation.model!.monthlyGhiFactors[index]!, 4)}</td><td>{formatNumber(bankableReconciliation.model!.monthlyTemperatureOffsetsC[index]!, 2)} °C</td><td>{formatNumber(bankableReconciliation.model!.monthlyWindFactors[index]!, 4)}</td><td>{bankableReconciliation.model!.pairedSamplesByMonth[index]!.toLocaleString("pt-BR")}</td></tr>)}
                          </tbody>
                        </table>
                      </div>
                      {bankableSpatialReviewRequired && (
                        <label className="bankable-spatial-confirmation" htmlFor="bankable-spatial-confirmation">
                          <input id="bankable-spatial-confirmation" type="checkbox" aria-label="Confirmar representatividade espacial da estação" checked={stationRepresentativenessConfirmed} onChange={(event) => setStationRepresentativenessConfirmed(event.target.checked)} />
                          <span><strong>Confirmo a representatividade espacial desta estação</strong><small>{bankableStation?.distanceKm === null ? "O arquivo não informa coordenadas verificáveis. Registre essa avaliação no estudo." : `A estação está a ${formatNumber(bankableStation!.distanceKm!, 1)} km do projeto, acima do limite de revisão de 50 km.`}</small></span>
                        </label>
                      )}
                      {(bankableReconciliation.candidate.quality?.blockers.length ?? 0) > 0 && <div className="climate-messages messages-error">{bankableReconciliation.candidate.quality!.blockers.map((message) => <p key={message}><span aria-hidden="true">×</span>{message}</p>)}</div>}
                      {(bankableReconciliation.candidate.quality?.warnings.length ?? 0) > 0 && <div className="climate-messages">{bankableReconciliation.candidate.quality!.warnings.map((message) => <p key={message}><span aria-hidden="true">i</span>{message}</p>)}</div>}
                      <div className="bankable-result-actions">
                        <div><strong>Nenhum dado será persistido</strong><small>Baixe o CSV agora; o armazenamento no projeto será implementado em uma etapa posterior.</small></div>
                        <button className="button button-primary" type="button" disabled={!bankableCandidateUsable} onClick={downloadBankableCsv}>Baixar série ajustada</button>
                      </div>

                      <section className="mcp-study" aria-labelledby="mcp-study-title">
                        <header className="mcp-study-heading">
                          <div>
                            <span className="eyebrow">MEASURE · CORRELATE · PREDICT</span>
                            <h3 id="mcp-study-title">MCP de longo prazo</h3>
                            <p>Aplique o modelo mensal do ano simultâneo a 10–20 anos PVGIS no mesmo ponto e gere a distribuição de recurso e um TMY corrigido.</p>
                          </div>
                          <span className="provider-status">local · não persistido</span>
                        </header>

                        {bankableReferenceProvider !== "pvgis" && (
                          <div className="climate-messages">
                            <p><span aria-hidden="true">i</span>O MCP multi-ano está habilitado inicialmente para PVGIS histórico em UTC. Selecione PVGIS como referência simultânea.</p>
                          </div>
                        )}

                        <div className="mcp-controls">
                          <label className="field">
                            <span>Ano inicial</span>
                            <input type="number" min="2005" max="2025" step="1" value={mcpStartYear} onChange={(event) => { resetMcpStudy(); setMcpStartYear(Number(event.target.value)); }} />
                          </label>
                          <label className="field">
                            <span>Ano final</span>
                            <input type="number" min="2005" max="2025" step="1" value={mcpEndYear} onChange={(event) => { resetMcpStudy(); setMcpEndYear(Number(event.target.value)); }} />
                          </label>
                          <div className={`mcp-range-status ${mcpRangeValid ? "status-ok" : "status-error"}`}>
                            <strong>{Number.isFinite(mcpRequestedYearCount) ? mcpRequestedYearCount : 0} anos pedidos</strong>
                            <small>{mcpRangeValid ? `inclui o ano simultâneo ${bankableYear}` : `use 10–20 anos e inclua ${bankableYear}`}</small>
                          </div>
                          <button className="button button-primary" type="button" disabled={!mcpCanLoad || mcpLoadState === "loading"} onClick={() => void loadMcpLongTerm()}>
                            {mcpLoadState === "loading" ? "Processando…" : "Gerar estudo MCP"}
                          </button>
                          {mcpLoadState === "loading" && <button className="button button-quiet" type="button" onClick={cancelMcpLoad}>Cancelar</button>}
                        </div>

                        {mcpLoadState === "loading" && (
                          <div className="climate-loading" aria-live="polite">
                            <progress aria-label="Obtendo série histórica longa para MCP" />
                            <div><strong>{mcpLoadStage}</strong><small>Cada ano é validado separadamente; anos incompletos são excluídos com motivo.</small></div>
                          </div>
                        )}
                        {mcpLoadError && <div className="climate-api-error" role="alert"><span>×</span><p><strong>Estudo MCP não gerado</strong>{mcpLoadError}</p></div>}
                        {mcpAnalysis.error && <div className="climate-api-error" role="alert"><span>×</span><p><strong>Séries incompatíveis</strong>{mcpAnalysis.error}</p></div>}

                        {mcpAnalysis.result && (
                          <div className="mcp-result">
                            <header className="mcp-result-heading">
                              <div><strong>Distribuição corrigida pronta para auditoria</strong><small>Fingerprint {mcpAnalysis.result.fingerprint} · comparação simultânea em {mcpAnalysis.result.concurrentYear}</small></div>
                              <span className={`provider-status ${mcpAnalysis.result.evidenceLevel === "insufficient" ? "status-rejected" : ""}`}>
                                {mcpAnalysis.result.evidenceLevel === "long-term-record" ? "registro longo" : mcpAnalysis.result.evidenceLevel === "indicative" ? "indicativo" : "insuficiente"}
                              </span>
                            </header>

                            <div className="climate-validation-kpis mcp-kpis">
                              <article><span>Anos aceitos</span><strong>{mcpAnalysis.result.distribution.yearCount}</strong><small>{mcpAnalysis.result.excludedYears.length} excluído(s)</small></article>
                              <article><span>Correlação horária</span><strong>{formatNumber(mcpAnalysis.result.diagnostics.pearsonRAfter, 3)}</strong><small>r após ajuste · limiar {mcpAnalysis.result.diagnostics.daylightThresholdWm2} W/m²</small></article>
                              <article><span>nRMSE horário</span><strong>{formatNumber(mcpAnalysis.result.diagnostics.normalizedRmsePercentAfter, 1)}%</strong><small>após ajuste · mesma amostra</small></article>
                              <article><span>Variabilidade</span><strong>{formatNumber(mcpAnalysis.result.distribution.interannualVariabilityPercent, 2)}%</strong><small>desvio-padrão / média</small></article>
                              <article><span>GHI P50</span><strong>{formatNumber(mcpAnalysis.result.distribution.p50GhiKwhM2, 0)}</strong><small>kWh/m²·ano</small></article>
                              <article><span>GHI P75</span><strong>{formatNumber(mcpAnalysis.result.distribution.p75GhiKwhM2, 0)}</strong><small>kWh/m²·ano</small></article>
                              <article><span>GHI P90</span><strong>{formatNumber(mcpAnalysis.result.distribution.p90GhiKwhM2, 0)}</strong><small>kWh/m²·ano</small></article>
                            </div>

                            <div className="mcp-method-note">
                              <strong>Percentis de recurso, não de energia</strong>
                              <p>P75 e P90 usam os quantis inferiores de GHI anual corrigido (25% e 10%). Para obter P50/P90 de energia, cada ano precisa passar pela simulação elétrica completa.</p>
                            </div>

                            <div className="mcp-table-grid">
                              <div className="bankable-monthly-wrap">
                                <table className="bankable-monthly-table mcp-diagnostics-table">
                                  <caption>Diagnóstico horário no período simultâneo</caption>
                                  <thead><tr><th>Métrica</th><th>Antes</th><th>Depois</th></tr></thead>
                                  <tbody>
                                    <tr><td>Pearson r</td><td>{formatNumber(mcpAnalysis.result.diagnostics.pearsonRBefore, 4)}</td><td>{formatNumber(mcpAnalysis.result.diagnostics.pearsonRAfter, 4)}</td></tr>
                                    <tr><td>R² de Pearson</td><td>{formatNumber(mcpAnalysis.result.diagnostics.pearsonRSquaredBefore, 4)}</td><td>{formatNumber(mcpAnalysis.result.diagnostics.pearsonRSquaredAfter, 4)}</td></tr>
                                    <tr><td>Viés médio</td><td>{formatNumber(mcpAnalysis.result.diagnostics.meanBiasPercentBefore, 2)}%</td><td>{formatNumber(mcpAnalysis.result.diagnostics.meanBiasPercentAfter, 2)}%</td></tr>
                                    <tr><td>RMSE</td><td>{formatNumber(mcpAnalysis.result.diagnostics.rmseWm2Before, 1)} W/m²</td><td>{formatNumber(mcpAnalysis.result.diagnostics.rmseWm2After, 1)} W/m²</td></tr>
                                    <tr><td>nRMSE</td><td>{formatNumber(mcpAnalysis.result.diagnostics.normalizedRmsePercentBefore, 1)}%</td><td>{formatNumber(mcpAnalysis.result.diagnostics.normalizedRmsePercentAfter, 1)}%</td></tr>
                                  </tbody>
                                </table>
                              </div>
                              <div className="bankable-monthly-wrap mcp-composition-wrap">
                                <table className="bankable-monthly-table">
                                  <caption>Composição do TMY corrigido</caption>
                                  <thead><tr><th>Mês</th><th>Ano selecionado</th><th>Score FS</th></tr></thead>
                                  <tbody>
                                    {mcpAnalysis.result.tmy.provenance.months.map((entry) => <tr key={entry.month}><td>{MONTH_ABBREVIATIONS[entry.month - 1]}</td><td>{entry.selectedYear}</td><td>{formatNumber(entry.compositeScore, 5)}</td></tr>)}
                                  </tbody>
                                </table>
                              </div>
                            </div>

                            <div className="bankable-monthly-wrap mcp-annual-wrap">
                              <table className="bankable-monthly-table mcp-annual-table">
                                <caption>Distribuição anual de GHI no ponto do projeto</caption>
                                <thead><tr><th>Ano</th><th>Referência</th><th>Corrigido</th><th>Ajuste</th><th>Desvio da média</th></tr></thead>
                                <tbody>
                                  {mcpAnalysis.result.annualResources.map((entry) => <tr key={entry.year}><td>{entry.year}</td><td>{formatNumber(entry.referenceGhiKwhM2, 1)} kWh/m²</td><td>{formatNumber(entry.correctedGhiKwhM2, 1)} kWh/m²</td><td>{entry.adjustmentPercent >= 0 ? "+" : ""}{formatNumber(entry.adjustmentPercent, 2)}%</td><td>{entry.deviationFromMeanPercent >= 0 ? "+" : ""}{formatNumber(entry.deviationFromMeanPercent, 2)}%</td></tr>)}
                                </tbody>
                              </table>
                            </div>

                            {mcpAnalysis.result.excludedYears.length > 0 && (
                              <div className="climate-messages messages-error">
                                {mcpAnalysis.result.excludedYears.map((entry) => <p key={entry.year}><span aria-hidden="true">!</span><strong>{entry.year}:</strong> {entry.reason}</p>)}
                              </div>
                            )}
                            <div className="climate-messages">
                              {mcpAnalysis.result.warnings.map((message) => <p key={message}><span aria-hidden="true">i</span>{message}</p>)}
                            </div>

                            <div className="mcp-export-panel">
                              <div><strong>Exportações locais auditáveis</strong><small>Os arquivos existem somente no seu navegador; nada é salvo no projeto.</small></div>
                              <button className="button button-secondary" type="button" onClick={downloadMcpSummaryCsv}>Baixar resumo MCP</button>
                              <button className="button button-secondary" type="button" disabled={!bankableSpatialAccepted} onClick={downloadMcpTmyCsv}>Baixar TMY corrigido</button>
                              <button className="button button-primary" type="button" disabled={!bankableSpatialAccepted} onClick={downloadMcpJson}>Baixar estudo MCP completo (JSON)</button>
                              <label className="field mcp-year-export">
                                <span>Ano corrigido</span>
                                <select value={mcpSelectedYear ?? ""} onChange={(event) => setMcpSelectedYear(Number(event.target.value))}>
                                  {mcpAnalysis.result.adjustedYears.map((dataset) => <option key={dataset.year} value={dataset.year}>{dataset.year}</option>)}
                                </select>
                              </label>
                              <button className="button button-primary" type="button" disabled={!bankableSpatialAccepted || mcpSelectedYear === null} onClick={downloadMcpSelectedYearCsv}>Baixar ano corrigido</button>
                            </div>
                          </div>
                        )}
                      </section>
                    </>
                  ) : null}
                </div>
              )}
            </section>

            <section className="panel climate-work-section">
              <header className="simulation-section-heading">
                <span>04</span>
                <div>
                  <h2>Consenso multi-fonte</h2>
                  <p>
                    Compara fontes independentes para a mesma hora e monta uma série
                    ponderada. A dispersão entre elas vira incerteza declarada, em vez
                    de desaparecer na escolha de uma delas.
                  </p>
                </div>
              </header>
              <div className="climate-studio-main">
                <div className="multisource-slots">
                  <article className={pvgisSlotDataset ? "multisource-slot multisource-slot-ready" : "multisource-slot"}>
                    <h3>PVGIS</h3>
                    {pvgisSlotDataset ? (
                      <>
                        <strong>{pvgisSlotDataset.annualGhiKwhM2.toFixed(1)} kWh/m²</strong>
                        <small>Ano {pvgisSlotDataset.year} · da série já carregada acima</small>
                      </>
                    ) : (
                      <small className="multisource-empty">
                        Selecione PVGIS como fonte ativa e carregue a série do ponto do
                        projeto. Série de outro provedor não entra como PVGIS: o rótulo
                        vai para o fingerprint do consenso.
                      </small>
                    )}
                  </article>

                  <article className={nsrdbSlot.dataset ? "multisource-slot multisource-slot-ready" : "multisource-slot"}>
                    <h3>NSRDB</h3>
                    {nsrdbSlot.dataset ? (
                      <>
                        <strong>{nsrdbSlot.dataset.annualGhiKwhM2.toFixed(1)} kWh/m²</strong>
                        <small>Ano {nsrdbSlot.dataset.year} · {nsrdbSlot.fileName}</small>
                      </>
                    ) : (
                      <small className="multisource-empty">CSV horário exportado do NSRDB.</small>
                    )}
                    <label className="button button-secondary multisource-file">
                      <input
                        type="file"
                        accept=".csv,text/csv,text/plain"
                        onChange={(event) => {
                          const file = event.currentTarget.files?.[0];
                          event.currentTarget.value = "";
                          void importNsrdbCsv(file);
                        }}
                      />
                      <span>{nsrdbSlot.dataset ? "Trocar CSV" : "Carregar CSV"}</span>
                    </label>
                    {nsrdbSlot.errors.length ? (
                      <ul className="multisource-issues multisource-issues-error">
                        {nsrdbSlot.errors.map((issue) => <li key={issue}>{issue}</li>)}
                      </ul>
                    ) : null}
                    {nsrdbSlot.warnings.length ? (
                      <ul className="multisource-issues">
                        {nsrdbSlot.warnings.map((issue) => <li key={issue}>{issue}</li>)}
                      </ul>
                    ) : null}
                  </article>

                  <article className={era5Slot.dataset ? "multisource-slot multisource-slot-ready" : "multisource-slot"}>
                    <h3>ERA5</h3>
                    {era5Slot.dataset ? (
                      <>
                        <strong>{era5Slot.dataset.annualGhiKwhM2.toFixed(1)} kWh/m²</strong>
                        <small>Ano {era5Slot.dataset.year} · {era5Slot.fileName}</small>
                      </>
                    ) : (
                      <small className="multisource-empty">
                        JSON com os pontos horários já decodificados do GRIB.
                      </small>
                    )}
                    <label className="button button-secondary multisource-file">
                      <input
                        type="file"
                        accept=".json,application/json"
                        onChange={(event) => {
                          const file = event.currentTarget.files?.[0];
                          event.currentTarget.value = "";
                          void importEra5Points(file);
                        }}
                      />
                      <span>{era5Slot.dataset ? "Trocar JSON" : "Carregar JSON"}</span>
                    </label>
                    {era5Slot.errors.length ? (
                      <ul className="multisource-issues multisource-issues-error">
                        {era5Slot.errors.map((issue) => <li key={issue}>{issue}</li>)}
                      </ul>
                    ) : null}
                    {era5Slot.warnings.length ? (
                      <ul className="multisource-issues">
                        {era5Slot.warnings.map((issue) => <li key={issue}>{issue}</li>)}
                      </ul>
                    ) : null}
                  </article>
                </div>

                <div className="multisource-actions">
                  <button
                    type="button"
                    className="button button-primary"
                    disabled={multiSourceInputs.length < 2}
                    onClick={buildConsensus}
                  >
                    Comparar e construir consenso
                  </button>
                  {multiSourceInputs.length < 2 ? (
                    <span className="multisource-hint">
                      São necessárias pelo menos duas fontes independentes: com uma só
                      não há dispersão a medir, e o consenso seria a própria fonte com
                      outro nome.
                    </span>
                  ) : null}
                </div>

                {multiSourceErrors.length ? (
                  <ul className="multisource-issues multisource-issues-error">
                    {multiSourceErrors.map((issue) => (
                      <li key={`${issue.code}-${issue.provider ?? ""}-${issue.message}`}>
                        <code>{issue.code}</code> {issue.message}
                      </li>
                    ))}
                  </ul>
                ) : null}

                {multiSourceConsensus ? (
                  <>
                    <div className="multisource-table-wrap">
                      <table className="multisource-table">
                        <caption>
                          Comparação par a par — triagem{" "}
                          {multiSourceConsensus.comparison.screeningPassed ? "aprovada" : "REPROVADA"}
                        </caption>
                        <thead>
                          <tr>
                            <th scope="col">Par</th>
                            <th scope="col">ΔGHI anual</th>
                            <th scope="col">ΔGHI mensal médio</th>
                            <th scope="col">RMSE horário</th>
                            <th scope="col">Pearson r</th>
                            <th scope="col">Critérios violados</th>
                          </tr>
                        </thead>
                        <tbody>
                          {multiSourceConsensus.comparison.comparisons.map((pair) => (
                            <tr key={`${pair.leftProvider}-${pair.rightProvider}`}>
                              <th scope="row">
                                {pair.leftProvider.toUpperCase()} × {pair.rightProvider.toUpperCase()}
                              </th>
                              <td>{pair.annualGhiDifferencePercent.toFixed(2)} %</td>
                              <td>{pair.meanAbsoluteMonthlyGhiDifferencePercent.toFixed(2)} %</td>
                              <td>{pair.hourlyNormalizedRmsePercent.toFixed(1)} %</td>
                              <td>{pair.hourlyPearsonR.toFixed(3)}</td>
                              <td>
                                {pair.failures.length ? (
                                  <ul className="multisource-failures">
                                    {pair.failures.map((failure) => <li key={failure}>{failure}</li>)}
                                  </ul>
                                ) : "—"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <dl className="multisource-summary">
                      <div>
                        <dt>Dispersão entre fontes</dt>
                        <dd>{multiSourceConsensus.summary.sourceSpreadPercent.toFixed(2)} %</dd>
                      </div>
                      <div>
                        <dt>Incerteza de fonte recomendada</dt>
                        <dd>
                          {multiSourceConsensus.summary.recommendedClimateSourceUncertaintyPercent.toFixed(2)} %
                        </dd>
                      </div>
                      <div>
                        <dt>GHI do consenso</dt>
                        <dd>{multiSourceConsensus.dataset.annualGhiKwhM2.toFixed(1)} kWh/m²</dd>
                      </div>
                      <div>
                        <dt>Pesos normalizados</dt>
                        <dd>
                          {multiSourceConsensus.summary.providers
                            .map((entry) => `${entry.provider.toUpperCase()} ${(entry.normalizedWeight * 100).toFixed(0)} %`)
                            .join(" · ")}
                        </dd>
                      </div>
                      <div>
                        <dt>Modelo</dt>
                        <dd>{multiSourceConsensus.summary.modelVersion}</dd>
                      </div>
                      <div>
                        <dt>Fingerprint</dt>
                        <dd><code>{multiSourceConsensus.summary.fingerprint.slice(0, 16)}</code></dd>
                      </div>
                    </dl>

                    {multiSourceConsensus.warnings.length ? (
                      <ul className="multisource-issues">
                        {multiSourceConsensus.warnings.map((issue) => <li key={issue}>{issue}</li>)}
                      </ul>
                    ) : null}

                    <p className="multisource-note">
                      Consenso <strong>não é série certificável</strong>: o próprio modelo
                      declara <code>certificationEligible: false</code>. Ele reduz o risco de
                      depender de uma fonte só e mede a dispersão, mas não substitui campanha
                      de medição nem conjunto licenciado e revisado por terceiro.
                    </p>

                    <div className="multisource-actions">
                      <button
                        type="button"
                        className="button button-primary"
                        disabled={multiSourceAdopting}
                        onClick={() => { void adoptConsensus(); }}
                      >
                        {multiSourceAdopting ? "Adotando…" : "Adotar consenso como clima do projeto"}
                      </button>
                      {!multiSourceConsensus.comparison.screeningPassed ? (
                        <span className="multisource-hint multisource-hint-warn">
                          A triagem reprovou. Adotar mesmo assim é possível, e fica
                          registrado no fingerprint e nos avisos acima — mas confira os
                          critérios violados antes de simular em cima disto.
                        </span>
                      ) : null}
                    </div>
                  </>
                ) : null}
              </div>
            </section>

            <section className="panel climate-work-section">
              <header className="simulation-section-heading">
                <span>05</span>
                <div><h2>Catálogo de fontes</h2><p>O rótulo indica o que o PVBR Studio realmente oferece hoje. Links de referência e itens planejados não são apresentados como integrações.</p></div>
              </header>
              <div className="climate-studio-main">
                {CLIMATE_SOURCE_CATALOG.map((source) => {
                  const presentation = catalogPresentation(source.id);
                  const officialLink = source.officialLinks[0];
                  return (
                    <article className="climate-provider-card" key={source.id}>
                      <div className="provider-mark" aria-hidden="true">{source.name.slice(0, 1)}</div>
                      <div>
                        <span>{source.organization}</span>
                        <strong>{source.name}</strong>
                        <small>{source.temporalResolution} · {presentation.detail}</small>
                        <small>{source.limitations[0]} {officialLink && <a href={officialLink.url} target="_blank" rel="noreferrer">Fonte oficial ↗</a>}</small>
                      </div>
                      <span className="provider-status">{presentation.label}</span>
                    </article>
                  );
                })}
              </div>
            </section>
          </div>

          <aside className="climate-studio-side">
            <section className="panel climate-approval-panel">
              <span className="eyebrow">APROVAÇÃO</span>
              <h2>Clima ativo do projeto</h2>
              <div className="run-checklist">
                <div className={locationValid ? "run-check run-check-ok" : "run-check run-check-error"}><span>{locationValid ? "✓" : "×"}</span><div><strong>Ponto geográfico</strong><small>{locationValid ? `${formatNumber(latitude!, 4)}°, ${formatNumber(longitude!, 4)}°` : "Informe coordenadas válidas"}</small></div></div>
                <div className={activeDatasetReady ? "run-check run-check-ok" : "run-check run-check-error"}><span>{activeDatasetReady ? "✓" : "×"}</span><div><strong>Série horária</strong><small>{activeDatasetReady ? `${activeYear} · ${activeRecordCount?.toLocaleString("pt-BR")} registros` : provider === "inmet" ? "Selecione um INMET anual válido" : "Obtenha e valide o ano"}</small></div></div>
                <div className={activeDatasetReady ? "run-check run-check-ok" : "run-check"}><span>{activeDatasetReady ? "✓" : "3"}</span><div><strong>Rastreabilidade</strong><small>{activeDatasetReady ? "Fonte, origem e checksum registrados" : "Aguardando série"}</small></div></div>
                <div className={activeQuality?.evidenceLevel === "rejected" ? "run-check run-check-error" : activeQualityPassed ? "run-check run-check-ok" : "run-check"}><span>{activeQuality?.evidenceLevel === "rejected" ? "×" : activeQualityPassed ? "✓" : "4"}</span><div><strong>QC radiométrico</strong><small>{!activeQuality ? "Aguardando série" : activeQuality.evidenceLevel === "rejected" ? `${activeQuality.blockers.length} bloqueio(s) físico(s)` : activeQualityPassed ? `${activeQuality.standardVersion} · sem bloqueios` : `Triagem · ${activeQuality.flaggedRecordCount} registro(s) sinalizado(s)`}</small></div></div>
              </div>
              {loadError && (provider === "inmet" || provider === "sonda") && (
                <div className="climate-messages messages-error" role="alert">
                  <p><span aria-hidden="true">×</span>{loadError}</p>
                </div>
              )}
              <button className="button button-primary run-button" type="button" disabled={!activeDatasetReady || activeQuality?.evidenceLevel === "rejected" || savePending} onClick={() => void saveClimate()}>{savePending ? "Salvando série…" : "Usar esta série no projeto"}</button>
              <small className="run-disclaimer">
                {provider === "inmet" || provider === "sonda"
                  ? "Com sessão autenticada, a série normalizada fica protegida na nuvem; sem sessão, o projeto continua local e o arquivo poderá ser solicitado novamente."
                  : "Série histórica para estimativa preliminar. Não utilizar isoladamente em estudo bancável."}
              </small>
            </section>
            <section className="panel methodology-card">
              <span className="eyebrow">METODOLOGIA</span>
              <h3>{provider === "nasa-power" ? "Grade global rastreável" : provider === "pvgis" ? "Série oficial PVGIS Europeu" : "Estação brasileira auditável"}</h3>
              <p>{provider === "nasa-power" ? "Dados solares por satélite e meteorologia por reanálise, distribuídos em grade global." : provider === "pvgis" ? "Dados climáticos de alta qualidade extraídos via API do PVGIS." : "Arquivo oficial enviado pelo usuário, sem preenchimento silencioso. GHI, temperatura e vento mantêm proveniência de estação; DNI/DHI serão derivados no motor."}</p>
              <a href={provider === "nasa-power" ? "https://power.larc.nasa.gov/docs/services/api/temporal/hourly/" : provider === "pvgis" ? "https://joint-research-centre.ec.europa.eu/photovoltaic-geographical-information-system-pvgis_en" : INMET_HISTORICAL_DATA_URL} target="_blank" rel="noreferrer">Documentação da fonte ↗</a>
            </section>
          </aside>
        </div>
      </div>
    </>
  );
}
