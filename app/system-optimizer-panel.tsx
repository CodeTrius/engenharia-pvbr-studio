"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ElectricalConfiguration } from "./electrical";
import {
  getCapexTotal,
  type EconomicConfiguration,
} from "./economic";
import type { ModuleLayoutConfiguration } from "./module-layout";
import type { PlantConfiguration } from "./plant";
import type { NearShadingSceneConfiguration } from "./shading";
import {
  assessSystemArea,
  type SystemAreaConstraint,
} from "./system-area";
import {
  batteryUnitCostAvailable,
  fieldSizeUnitCostsAvailable,
  inverterUnitCostAvailable,
  type SystemOptimizationUnitCosts,
} from "./system-costs";
import type {
  ClimateDataset,
  SimulationConfiguration,
} from "./simulation";
import {
  optimizeSystem,
  type SystemOptimizationInput,
  type SystemOptimizationObjective,
  type SystemOptimizationOptions,
  type SystemOptimizationProgress,
  type SystemOptimizationResult,
  type SystemOptimizationSearch,
} from "./system-optimizer";
import type {
  SystemOptimizerWorkerRequest,
  SystemOptimizerWorkerResponse,
} from "./system-optimizer-worker";
import SystemOptimizerWorker from "./system-optimizer-worker?worker";

type SystemOptimizerPanelProps = {
  dataset: ClimateDataset;
  electricalConfiguration: ElectricalConfiguration;
  configuration: SimulationConfiguration;
  sceneConfiguration: NearShadingSceneConfiguration;
  plantConfiguration: PlantConfiguration;
  moduleLayouts?: Record<string, ModuleLayoutConfiguration>;
  economicConfiguration?: EconomicConfiguration;
  disabled?: boolean;
  disabledReason?: string;
  onReviewFields: () => void;
  onReviewLosses: () => void;
  onReviewBattery: () => void;
  onReviewEconomics: () => void;
};

const OBJECTIVES: Array<{
  id: SystemOptimizationObjective;
  label: string;
  detail: string;
  economic?: boolean;
}> = [
  {
    id: "annual-energy",
    label: "Energia anual",
    detail: "Maximiza a geração AC no ponto de conexão.",
  },
  {
    id: "performance-ratio",
    label: "Performance Ratio",
    detail: "Maximiza o aproveitamento do recurso no plano.",
  },
  {
    id: "npv",
    label: "VPL",
    detail: "Maximiza o valor presente líquido com as premissas salvas.",
    economic: true,
  },
  {
    id: "lcoe",
    label: "LCOE",
    detail: "Minimiza o custo nivelado da energia.",
    economic: true,
  },
];

function formatNumber(value: number, digits = 1) {
  return value.toLocaleString("pt-BR", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function formatEnergy(valueKwh: number) {
  return Math.abs(valueKwh) >= 1000
    ? `${formatNumber(valueKwh / 1000, 2)} MWh`
    : `${formatNumber(valueKwh, 1)} kWh`;
}

function formatCurrency(value: number) {
  return value.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    maximumFractionDigits: 0,
  });
}

function formatSignedCurrency(value: number) {
  return (value >= 0 ? "+" : "−") + formatCurrency(Math.abs(value));
}

function objectiveValueLabel(
  result: SystemOptimizationResult,
  value: number,
) {
  if (result.objective === "annual-energy") return formatEnergy(value);
  if (result.objective === "performance-ratio") {
    return `${formatNumber(value, 2)}%`;
  }
  if (result.objective === "npv") return formatCurrency(value);
  return `${formatCurrency(value)}/kWh`;
}

function orientationSearchAvailable(plant: PlantConfiguration) {
  if (plant.subarrays.length !== 1) return false;
  const field = plant.subarrays[0];
  return (
    field.orientation.kind === "fixed" &&
    !(field.sharedOrientations?.length)
  );
}

function fieldSizeSearchAvailable(plant: PlantConfiguration) {
  return (
    plant.subarrays.length === 1 &&
    !(plant.subarrays[0].sharedOrientations?.length)
  );
}

export default function SystemOptimizerPanel({
  dataset,
  electricalConfiguration,
  configuration,
  sceneConfiguration,
  plantConfiguration,
  moduleLayouts,
  economicConfiguration,
  disabled = false,
  disabledReason,
  onReviewFields,
  onReviewLosses,
  onReviewBattery,
  onReviewEconomics,
}: SystemOptimizerPanelProps) {
  const orientationAvailable = orientationSearchAvailable(plantConfiguration);
  const fieldSizeAvailable = fieldSizeSearchAvailable(plantConfiguration);
  const batteryAvailable = configuration.batteryCapacityKwh > 0;
  const gridLimitAvailable = configuration.gridPowerLimitKw > 0;
  const economicsAvailable = Boolean(
    economicConfiguration && getCapexTotal(economicConfiguration) > 0,
  );
  const baselineQuantities = useMemo(
    () => ({
      moduleCount: plantConfiguration.subarrays.reduce(
        (sum, subarray) =>
          sum +
          subarray.electrical.modulesPerString *
            subarray.electrical.totalStrings,
        0,
      ),
      inverterCount: plantConfiguration.subarrays.reduce(
        (sum, subarray) => sum + subarray.electrical.inverterCount,
        0,
      ),
      batteryCapacityKwh: configuration.batteryCapacityKwh,
    }),
    [plantConfiguration, configuration.batteryCapacityKwh],
  );
  const derivedUnitCosts = useMemo<SystemOptimizationUnitCosts>(
    () => ({
      moduleUnitCost:
        economicConfiguration?.capexModules && baselineQuantities.moduleCount > 0
          ? economicConfiguration.capexModules / baselineQuantities.moduleCount
          : 0,
      structurePerModuleCost:
        economicConfiguration?.capexStructure &&
        baselineQuantities.moduleCount > 0
          ? economicConfiguration.capexStructure /
            baselineQuantities.moduleCount
          : 0,
      inverterUnitCost:
        economicConfiguration?.capexInverters &&
        baselineQuantities.inverterCount > 0
          ? economicConfiguration.capexInverters /
            baselineQuantities.inverterCount
          : 0,
      batteryPerKwhCost: 0,
    }),
    [economicConfiguration, baselineQuantities],
  );
  const [pricingEnabled, setPricingEnabled] = useState(
    () =>
      derivedUnitCosts.moduleUnitCost > 0 ||
      derivedUnitCosts.structurePerModuleCost > 0 ||
      derivedUnitCosts.inverterUnitCost > 0,
  );
  const [unitCosts, setUnitCosts] =
    useState<SystemOptimizationUnitCosts>(derivedUnitCosts);
  const activeUnitCosts =
    pricingEnabled && economicsAvailable ? unitCosts : undefined;
  const fieldSizeCostsAvailable =
    fieldSizeUnitCostsAvailable(activeUnitCosts);
  const inverterCostAvailable = inverterUnitCostAvailable(activeUnitCosts);
  const batteryCostAvailable = batteryUnitCostAvailable(activeUnitCosts);
  const [objective, setObjective] =
    useState<SystemOptimizationObjective>("annual-energy");
  const [search, setSearch] = useState<SystemOptimizationSearch>(() => ({
    fieldSize: false,
    orientation: orientationAvailable,
    dcAcRatio: true,
    gridLimit: false,
    battery: false,
  }));
  const defaultArea = useMemo(
    () =>
      assessSystemArea({
        plantConfiguration,
        sceneConfiguration,
        constraint: {
          grossAreaM2: 1,
          fieldSetbackM: 0.5,
          respectSceneObstacles: true,
        },
      }),
    [plantConfiguration, sceneConfiguration],
  );
  const [areaEnabled, setAreaEnabled] = useState(false);
  const [grossAreaM2, setGrossAreaM2] = useState(() =>
    Math.ceil(
      defaultArea.occupiedAreaM2 + defaultArea.obstacleReservedAreaM2,
    ),
  );
  const [fieldSetbackM, setFieldSetbackM] = useState(0.5);
  const [respectSceneObstacles, setRespectSceneObstacles] = useState(true);
  const areaConstraint: SystemAreaConstraint = useMemo(
    () => ({
      grossAreaM2,
      fieldSetbackM,
      respectSceneObstacles,
    }),
    [grossAreaM2, fieldSetbackM, respectSceneObstacles],
  );
  const areaPreview = useMemo(
    () =>
      assessSystemArea({
        plantConfiguration,
        sceneConfiguration,
        constraint: areaConstraint,
      }),
    [plantConfiguration, sceneConfiguration, areaConstraint],
  );
  const [globalSearch, setGlobalSearch] = useState(false);
  const [state, setState] = useState<"idle" | "running" | "complete" | "error">(
    "idle",
  );
  const [progress, setProgress] = useState<SystemOptimizationProgress | null>(
    null,
  );
  const [result, setResult] = useState<SystemOptimizationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const watchdogRef = useRef<number | null>(null);
  const requestIdRef = useRef(0);

  useEffect(
    () => () => {
      workerRef.current?.terminate();
      if (watchdogRef.current !== null) {
        window.clearTimeout(watchdogRef.current);
      }
    },
    [],
  );

  const updateSearch = (
    field: keyof SystemOptimizationSearch,
    checked: boolean,
  ) => {
    setSearch((current) => ({ ...current, [field]: checked }));
  };

  const selectObjective = (next: SystemOptimizationObjective) => {
    setObjective(next);
    if (next === "npv" || next === "lcoe") {
      setSearch((current) => ({
        ...current,
        fieldSize: fieldSizeCostsAvailable ? current.fieldSize : false,
        dcAcRatio: inverterCostAvailable ? current.dcAcRatio : false,
        battery: batteryCostAvailable ? current.battery : false,
      }));
    }
  };

  const updateUnitCost = (
    field: keyof SystemOptimizationUnitCosts,
    value: number,
  ) => {
    setUnitCosts((current) => ({ ...current, [field]: value }));
  };

  const toggleIncrementalPricing = (checked: boolean) => {
    setPricingEnabled(checked);
    if (
      !checked &&
      (objective === "npv" || objective === "lcoe")
    ) {
      setSearch((current) => ({
        ...current,
        fieldSize: false,
        dcAcRatio: false,
        battery: false,
      }));
    }
  };

  const toggleAreaConstraint = (checked: boolean) => {
    setAreaEnabled(checked);
    setSearch((current) => ({
      ...current,
      fieldSize:
        checked &&
        fieldSizeAvailable &&
        (objective !== "npv" && objective !== "lcoe"
          ? true
          : fieldSizeCostsAvailable),
    }));
  };

  const releaseWorker = () => {
    workerRef.current?.terminate();
    workerRef.current = null;
    if (watchdogRef.current !== null) {
      window.clearTimeout(watchdogRef.current);
      watchdogRef.current = null;
    }
  };

  const runOptimization = () => {
    if (disabled || state === "running") return;
    if ((objective === "npv" || objective === "lcoe") && !economicsAvailable) {
      setState("error");
      setError("Salve CAPEX e premissas econômicas antes de usar este objetivo.");
      return;
    }
    if (
      areaEnabled &&
      (!(grossAreaM2 > 0) ||
        !Number.isFinite(grossAreaM2) ||
        fieldSetbackM < 0 ||
        fieldSetbackM > 100 ||
        !Number.isFinite(fieldSetbackM))
    ) {
      setState("error");
      setError(
        "Informe uma área bruta positiva e um recuo entre 0 e 100 m.",
      );
      return;
    }
    if (
      pricingEnabled &&
      Object.values(unitCosts).some(
        (value) => !Number.isFinite(value) || value < 0,
      )
    ) {
      setState("error");
      setError("Os preços marginais precisam ser números maiores ou iguais a zero.");
      return;
    }
    releaseWorker();
    setState("running");
    setProgress(null);
    setResult(null);
    setError(null);
    const input: SystemOptimizationInput = {
      dataset,
      electricalConfiguration,
      configuration,
      sceneConfiguration,
      plantConfiguration,
      moduleLayouts,
      economicConfiguration,
    };
    const options: SystemOptimizationOptions = {
      objective,
      search,
      searchStrategy: globalSearch ? "global" : "coordinated",
      maxIterations: 1,
      orientationCandidateCount: globalSearch ? 5 : 3,
      ...(globalSearch ? { globalCandidateBudget: 48 } : {}),
      ...(areaEnabled ? { areaConstraint } : {}),
      ...(activeUnitCosts ? { unitCosts: activeUnitCosts } : {}),
    };
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;

    const complete = (nextResult: SystemOptimizationResult) => {
      releaseWorker();
      setResult(nextResult);
      setState("complete");
    };
    const fail = (message: string) => {
      releaseWorker();
      setError(message);
      setState("error");
    };
    const runOnMainThread = () => {
      window.setTimeout(() => {
        const outcome = optimizeSystem(input, options, setProgress);
        if (outcome.result) complete(outcome.result);
        else {
          fail(
            outcome.errors[0]?.message ??
              "A otimização avançada não pôde ser concluída.",
          );
        }
      }, 80);
    };

    if (typeof Worker === "undefined") {
      runOnMainThread();
      return;
    }
    let worker: Worker | null = null;
    try {
      worker = new SystemOptimizerWorker();
    } catch {
      worker = null;
    }
    if (!worker) {
      runOnMainThread();
      return;
    }
    workerRef.current = worker;
    watchdogRef.current = window.setTimeout(
      () =>
        fail(
          globalSearch
            ? "A busca global ultrapassou quinze minutos. Reduza as dimensões avaliadas ou use o modo rápido."
            : "A busca ultrapassou cinco minutos. Reduza as dimensões avaliadas.",
        ),
      globalSearch ? 900_000 : 300_000,
    );
    worker.onmessage = (event: MessageEvent<SystemOptimizerWorkerResponse>) => {
      if (event.data.id !== requestId) return;
      if (event.data.kind === "progress") {
        setProgress(event.data.progress);
      } else if (event.data.kind === "complete") {
        complete(event.data.result);
      } else {
        fail(event.data.error);
      }
    };
    worker.onerror = () =>
      fail("O Worker da otimização encontrou um erro durante o cálculo.");
    worker.onmessageerror = () =>
      fail("A resposta do Worker da otimização não pôde ser lida.");
    const request: SystemOptimizerWorkerRequest = {
      id: requestId,
      input,
      options,
    };
    try {
      worker.postMessage(request);
    } catch {
      releaseWorker();
      runOnMainThread();
    }
  };

  const cancelOptimization = () => {
    requestIdRef.current += 1;
    releaseWorker();
    setState("idle");
    setProgress(null);
    setError(null);
  };

  return (
    <div className="system-optimizer">
      <div className="system-optimizer-controls">
        <fieldset className="system-optimizer-objectives">
          <legend>Objetivo</legend>
          {OBJECTIVES.map((item) => {
            const unavailable = Boolean(item.economic && !economicsAvailable);
            return (
              <label key={item.id} className={objective === item.id ? "is-active" : ""}>
                <input
                  aria-label={item.label}
                  checked={objective === item.id}
                  disabled={unavailable || state === "running"}
                  name="system-optimization-objective"
                  onChange={() => selectObjective(item.id)}
                  type="radio"
                />
                <span>
                  <strong>{item.label}</strong>
                  <small>{unavailable ? "Exige CAPEX salvo." : item.detail}</small>
                </span>
              </label>
            );
          })}
        </fieldset>

        <fieldset className="system-optimizer-dimensions">
          <legend>Parâmetros avaliados</legend>
          <label>
            <input
              aria-label="Variar potência pela área"
              checked={search.fieldSize}
              disabled={
                !areaEnabled ||
                !fieldSizeAvailable ||
                ((objective === "npv" || objective === "lcoe") &&
                  !fieldSizeCostsAvailable) ||
                state === "running"
              }
              onChange={(event) =>
                updateSearch("fieldSize", event.target.checked)
              }
              type="checkbox"
            />
            <span>
              <strong>Potência pela área</strong>
              <small>
                {!areaEnabled
                  ? "Ative a restrição geométrica."
                  : (objective === "npv" || objective === "lcoe") &&
                      !fieldSizeCostsAvailable
                    ? "Exige preços unitários incrementais."
                    : fieldSizeAvailable
                      ? "Varia strings, módulos e inversores até o limite físico."
                      : "Disponível para um único campo sem orientação compartilhada."}
              </small>
            </span>
          </label>
          <label>
            <input
              aria-label="Variar orientação"
              checked={search.orientation}
              disabled={!orientationAvailable || state === "running"}
              onChange={(event) => updateSearch("orientation", event.target.checked)}
              type="checkbox"
            />
            <span><strong>Orientação</strong><small>{orientationAvailable ? "Pré-filtro solar; final pelo motor completo." : "Disponível para um campo fixo simples."}</small></span>
          </label>
          <label>
            <input
              aria-label="Variar relação CC/CA"
              checked={search.dcAcRatio}
              disabled={
                state === "running" ||
                ((objective === "npv" || objective === "lcoe") &&
                  !inverterCostAvailable)
              }
              onChange={(event) => updateSearch("dcAcRatio", event.target.checked)}
              type="checkbox"
            />
            <span><strong>Relação CC/CA</strong><small>{(objective === "npv" || objective === "lcoe") && !inverterCostAvailable ? "Informe o preço unitário do inversor." : "Compara bancos válidos de inversores."}</small></span>
          </label>
          <label>
            <input
              aria-label="Variar limite de rede"
              checked={search.gridLimit}
              disabled={!gridLimitAvailable || state === "running"}
              onChange={(event) => updateSearch("gridLimit", event.target.checked)}
              type="checkbox"
            />
            <span><strong>Limite de rede</strong><small>{gridLimitAvailable ? "Diagnóstico ao redor do limite atual." : "Nenhum limite foi informado."}</small></span>
          </label>
          <label>
            <input
              aria-label="Variar bateria"
              checked={search.battery}
              disabled={
                !batteryAvailable ||
                state === "running" ||
                ((objective === "npv" || objective === "lcoe") &&
                  !batteryCostAvailable)
              }
              onChange={(event) => updateSearch("battery", event.target.checked)}
              type="checkbox"
            />
            <span><strong>Bateria</strong><small>{!batteryAvailable ? "Configure uma bateria de referência." : (objective === "npv" || objective === "lcoe") && !batteryCostAvailable ? "Informe o preço marginal por kWh." : "0%, 50%, 100% e 150% da referência."}</small></span>
          </label>
        </fieldset>

        <fieldset className="system-optimizer-area">
          <legend>Restrição geométrica</legend>
          <label className="system-optimizer-area-toggle">
            <input
              aria-label="Limitar pela área disponível"
              checked={areaEnabled}
              disabled={state === "running"}
              onChange={(event) =>
                toggleAreaConstraint(event.target.checked)
              }
              type="checkbox"
            />
            <span>
              <strong>Limitar pela área disponível</strong>
              <small>
                Entrada temporária desta busca; não altera nem persiste o projeto.
              </small>
            </span>
          </label>
          {areaEnabled ? (
            <>
              <div className="system-optimizer-area-fields">
                <label>
                  <span>Área bruta disponível</span>
                  <span className="system-optimizer-number">
                    <input
                      disabled={state === "running"}
                      min={1}
                      onChange={(event) =>
                        setGrossAreaM2(Number(event.target.value))
                      }
                      step={10}
                      type="number"
                      value={grossAreaM2}
                    />
                    <small>m²</small>
                  </span>
                </label>
                <label>
                  <span>Recuo ao redor de cada campo</span>
                  <span className="system-optimizer-number">
                    <input
                      disabled={state === "running"}
                      max={100}
                      min={0}
                      onChange={(event) =>
                        setFieldSetbackM(Number(event.target.value))
                      }
                      step={0.1}
                      type="number"
                      value={fieldSetbackM}
                    />
                    <small>m</small>
                  </span>
                </label>
                <label className="system-optimizer-obstacles">
                  <input
                    aria-label="Reservar obstáculos da cena"
                    checked={respectSceneObstacles}
                    disabled={state === "running"}
                    onChange={(event) =>
                      setRespectSceneObstacles(event.target.checked)
                    }
                    type="checkbox"
                  />
                  <span>
                    <strong>Reservar obstáculos da cena</strong>
                    <small>
                      Desconta os footprints e bloqueia sobreposições físicas.
                    </small>
                  </span>
                </label>
              </div>
              <dl
                className={
                  areaPreview.feasible
                    ? "system-optimizer-area-preview"
                    : "system-optimizer-area-preview is-invalid"
                }
              >
                <div>
                  <dt>Ocupação atual</dt>
                  <dd>{formatNumber(areaPreview.occupiedAreaM2, 1)} m²</dd>
                </div>
                <div>
                  <dt>Área útil</dt>
                  <dd>{formatNumber(areaPreview.usableAreaM2 ?? 0, 1)} m²</dd>
                </div>
                <div>
                  <dt>Reserva de obstáculos</dt>
                  <dd>
                    {formatNumber(areaPreview.obstacleReservedAreaM2, 1)} m²
                  </dd>
                </div>
                <div>
                  <dt>Uso atual</dt>
                  <dd>
                    {Number.isFinite(areaPreview.utilizationPercent)
                      ? formatNumber(areaPreview.utilizationPercent ?? 0, 1) +
                        "%"
                      : "inviável"}
                  </dd>
                </div>
              </dl>
              {!areaPreview.feasible ? (
                <p className="system-optimizer-area-alert">
                  A configuração atual não cabe ou cruza outro elemento. Com
                  “Potência pela área”, ela será mantida apenas como referência
                  enquanto a busca procura um arranjo viável.
                </p>
              ) : null}
              <p className="system-optimizer-area-note">
                A área útil é a área bruta menos os obstáculos cadastrados. O
                envelope inclui largura das mesas, pitch, projeção do coletor e
                recuo; campos sobrepostos também são recusados.
              </p>
            </>
          ) : null}
        </fieldset>

        <fieldset className="system-optimizer-costs">
          <legend>CAPEX incremental</legend>
          <label className="system-optimizer-costs-toggle">
            <input
              aria-label="Aplicar preços marginais"
              checked={pricingEnabled && economicsAvailable}
              disabled={!economicsAvailable || state === "running"}
              onChange={(event) =>
                toggleIncrementalPricing(event.target.checked)
              }
              type="checkbox"
            />
            <span>
              <strong>Aplicar preços marginais aos cenários</strong>
              <small>
                {economicsAvailable
                  ? "Parte do CAPEX salvo e precifica apenas a diferença de equipamentos."
                  : "Salve primeiro um CAPEX-base na avaliação econômica."}
              </small>
            </span>
          </label>
          {pricingEnabled && economicsAvailable ? (
            <>
              <div className="system-optimizer-cost-fields">
                <label>
                  <span>Preço do módulo</span>
                  <span className="system-optimizer-number">
                    <input
                      disabled={state === "running"}
                      min={0}
                      onChange={(event) =>
                        updateUnitCost(
                          "moduleUnitCost",
                          Number(event.target.value),
                        )
                      }
                      step={10}
                      type="number"
                      value={unitCosts.moduleUnitCost}
                    />
                    <small>R$/módulo</small>
                  </span>
                </label>
                <label>
                  <span>Estrutura por módulo</span>
                  <span className="system-optimizer-number">
                    <input
                      disabled={state === "running"}
                      min={0}
                      onChange={(event) =>
                        updateUnitCost(
                          "structurePerModuleCost",
                          Number(event.target.value),
                        )
                      }
                      step={10}
                      type="number"
                      value={unitCosts.structurePerModuleCost}
                    />
                    <small>R$/módulo</small>
                  </span>
                </label>
                <label>
                  <span>Preço do inversor</span>
                  <span className="system-optimizer-number">
                    <input
                      disabled={state === "running"}
                      min={0}
                      onChange={(event) =>
                        updateUnitCost(
                          "inverterUnitCost",
                          Number(event.target.value),
                        )
                      }
                      step={100}
                      type="number"
                      value={unitCosts.inverterUnitCost}
                    />
                    <small>R$/unidade</small>
                  </span>
                </label>
                <label>
                  <span>Bateria instalada</span>
                  <span className="system-optimizer-number">
                    <input
                      disabled={state === "running"}
                      min={0}
                      onChange={(event) =>
                        updateUnitCost(
                          "batteryPerKwhCost",
                          Number(event.target.value),
                        )
                      }
                      step={50}
                      type="number"
                      value={unitCosts.batteryPerKwhCost}
                    />
                    <small>R$/kWh</small>
                  </span>
                </label>
              </div>
              <dl className="system-optimizer-cost-preview">
                <div>
                  <dt>CAPEX-base salvo</dt>
                  <dd>
                    {formatCurrency(
                      economicConfiguration
                        ? getCapexTotal(economicConfiguration)
                        : 0,
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Configuração-base</dt>
                  <dd>
                    {baselineQuantities.moduleCount} módulos ·{" "}
                    {baselineQuantities.inverterCount} inversor(es)
                  </dd>
                </div>
                <div>
                  <dt>Bateria-base</dt>
                  <dd>
                    {formatNumber(
                      baselineQuantities.batteryCapacityKwh,
                      1,
                    )}{" "}
                    kWh
                  </dd>
                </div>
              </dl>
              <p className="system-optimizer-cost-note">
                Valores temporários desta execução. OPEX, financiamento,
                impostos e reposições permanecem iguais aos da avaliação
                econômica salva.
              </p>
            </>
          ) : null}
        </fieldset>
      </div>

      <div className="system-optimizer-runbar">
        <label>
          <input
            aria-label="Ativar busca global limitada"
            checked={globalSearch}
            disabled={state === "running"}
            onChange={(event) => setGlobalSearch(event.target.checked)}
            type="checkbox"
          />
          <span>
            <strong>Busca global limitada</strong>
            <small>
              Combina simultaneamente as dimensões em até 48 cenários físicos.
            </small>
          </span>
        </label>
        <div>
          {state === "running" ? (
            <button className="button button-secondary" type="button" onClick={cancelOptimization}>
              Cancelar
            </button>
          ) : null}
          <button
            className="button button-primary"
            disabled={disabled || state === "running"}
            onClick={runOptimization}
            type="button"
          >
            {state === "running" ? "Otimizando sistema…" : "Executar simulação avançada"}
          </button>
        </div>
      </div>

      {disabled && disabledReason ? (
        <p className="system-optimizer-message message-warning">{disabledReason}</p>
      ) : null}
      {state === "running" ? (
        <div className="system-optimizer-progress" aria-live="polite">
          <progress
            aria-label="Executando cenários completos"
            max={progress?.totalScenarios}
            value={
              progress?.totalScenarios
                ? progress.completedScenarios
                : undefined
            }
          />
          <p>
            <strong>
              {progress?.completedScenarios ?? 0}
              {progress?.totalScenarios
                ? ` de ${progress.totalScenarios}`
                : ""}{" "}
              cenário(s) concluído(s)
            </strong>
            <small>{progress?.label ?? "Preparando configuração atual…"}</small>
          </p>
        </div>
      ) : null}
      {error ? (
        <p className="system-optimizer-message message-error" role="alert">{error}</p>
      ) : null}

      {result ? (
        <div className="system-optimizer-results">
          <div className="system-optimizer-kpis">
            <article>
              <span>Melhor objetivo</span>
              <strong>{objectiveValueLabel(result, result.optimum.objectiveValue)}</strong>
              <small>{result.optimum.label}</small>
            </article>
            <article>
              <span>Geração recomendada</span>
              <strong>{formatEnergy(result.optimum.annualEnergyKwh)}</strong>
              <small>{result.optimum.deltaEnergyFromBaselineKwh >= 0 ? "+" : ""}{formatEnergy(result.optimum.deltaEnergyFromBaselineKwh)} contra a atual</small>
            </article>
            <article>
              <span>PR recomendado</span>
              <strong>{formatNumber(result.optimum.performanceRatioPercent, 2)}%</strong>
              <small>CC/CA {formatNumber(result.optimum.dcAcRatio, 2)}</small>
            </article>
            <article>
              <span>Estratégia</span>
              <strong>
                {result.searchStrategy === "global"
                  ? "Global limitada"
                  : "Coordenada"}
              </strong>
              <small>
                {result.searchSpaceSize !== null
                  ? `${result.evaluatedScenarioCount} de ${result.searchSpaceSize} combinações processadas`
                  : `${result.evaluatedScenarioCount} cenários processados`}
              </small>
            </article>
            <article>
              <span>Cenários válidos</span>
              <strong>
                {
                  result.scenarios.filter((scenario) => scenario.areaFeasible)
                    .length
                }
              </strong>
              <small>{result.discardedScenarios.length} descartado(s) por validação</small>
            </article>
            {result.areaConstraint ? (
              <article>
                <span>Uso da área recomendado</span>
                <strong>
                  {formatNumber(result.optimum.occupiedAreaM2, 1)} /{" "}
                  {formatNumber(result.optimum.usableAreaM2 ?? 0, 1)} m²
                </strong>
                <small>
                  {formatNumber(
                    result.optimum.areaUtilizationPercent ?? 0,
                    1,
                  )}
                  % · {result.optimum.moduleCount} módulos
                </small>
              </article>
            ) : null}
            {result.unitCosts && result.optimum.economics ? (
              <article>
                <span>CAPEX recomendado</span>
                <strong>
                  {formatCurrency(result.optimum.economics.totalCapex)}
                </strong>
                <small>
                  {result.optimum.economics.capexAdjustment
                    ? formatSignedCurrency(
                        result.optimum.economics.capexAdjustment
                          .incrementalCapex,
                      ) + " contra a configuração atual"
                    : "Sem ajuste marginal"}
                </small>
              </article>
            ) : null}
          </div>

          {result.optimum.economics?.capexAdjustment ? (
            <dl className="system-optimizer-cost-breakdown">
              <div>
                <dt>CAPEX-base</dt>
                <dd>
                  {formatCurrency(
                    result.optimum.economics.capexAdjustment.baseCapex,
                  )}
                </dd>
              </div>
              <div>
                <dt>Δ módulos</dt>
                <dd>
                  {formatSignedCurrency(
                    result.optimum.economics.capexAdjustment.breakdown.modules,
                  )}
                </dd>
              </div>
              <div>
                <dt>Δ estrutura</dt>
                <dd>
                  {formatSignedCurrency(
                    result.optimum.economics.capexAdjustment.breakdown
                      .structure,
                  )}
                </dd>
              </div>
              <div>
                <dt>Δ inversores</dt>
                <dd>
                  {formatSignedCurrency(
                    result.optimum.economics.capexAdjustment.breakdown
                      .inverters,
                  )}
                </dd>
              </div>
              <div>
                <dt>Δ bateria</dt>
                <dd>
                  {formatSignedCurrency(
                    result.optimum.economics.capexAdjustment.breakdown.battery,
                  )}
                </dd>
              </div>
              <div>
                <dt>CAPEX ajustado</dt>
                <dd>
                  {formatCurrency(
                    result.optimum.economics.capexAdjustment.adjustedCapex,
                  )}
                </dd>
              </div>
            </dl>
          ) : null}

          <div className="system-optimizer-table-wrap">
            <table className="system-optimizer-table">
              <caption>Classificação dos cenários completos avaliados</caption>
              <thead>
                <tr>
                  <th>Posição</th>
                  <th>Cenário</th>
                  <th>Energia</th>
                  <th>PR</th>
                  <th>CC/CA</th>
                  {result.areaConstraint ? <th>Módulos / área</th> : null}
                  <th>Clipping</th>
                  <th>Limite rede</th>
                  {result.scenarios.some((scenario) => scenario.economics) ? <th>VPL / LCOE</th> : null}
                </tr>
              </thead>
              <tbody>
                {result.scenarios.map((scenario) => (
                  <tr
                    key={scenario.id}
                    aria-current={scenario.rank === 1 ? "true" : undefined}
                    data-area-feasible={scenario.areaFeasible ? "true" : "false"}
                  >
                    <td>{scenario.rank > 0 ? "#" + scenario.rank : "Atual"}</td>
                    <th scope="row">
                      {scenario.label}
                      {scenario.isBaseline ? <small>Configuração atual</small> : null}
                    </th>
                    <td>{formatEnergy(scenario.annualEnergyKwh)}<small>{scenario.deltaEnergyFromBaselineKwh >= 0 ? "+" : ""}{formatEnergy(scenario.deltaEnergyFromBaselineKwh)}</small></td>
                    <td>{formatNumber(scenario.performanceRatioPercent, 2)}%</td>
                    <td>{formatNumber(scenario.dcAcRatio, 2)}<small>{scenario.inverterCount} inversor(es)</small></td>
                    {result.areaConstraint ? (
                      <td>
                        {scenario.moduleCount} módulos
                        <small>
                          {formatNumber(scenario.occupiedAreaM2, 1)} /{" "}
                          {formatNumber(scenario.usableAreaM2 ?? 0, 1)} m²
                          {scenario.areaFeasible ? "" : " · fora do limite"}
                        </small>
                      </td>
                    ) : null}
                    <td>{formatEnergy(scenario.clippingLossKwh)}</td>
                    <td>{formatEnergy(scenario.gridLimitLossKwh)}</td>
                    {result.scenarios.some((entry) => entry.economics) ? (
                      <td>
                        {scenario.economics
                          ? formatCurrency(scenario.economics.npv)
                          : "—"}
                        <small>
                          {scenario.economics
                            ? `${formatCurrency(scenario.economics.lcoe)}/kWh`
                            : ""}
                        </small>
                        {scenario.economics?.capexAdjustment ? (
                          <small>
                            CAPEX {formatCurrency(scenario.economics.totalCapex)} (
                            {formatSignedCurrency(
                              scenario.economics.capexAdjustment.incrementalCapex,
                            )}
                            )
                          </small>
                        ) : null}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="system-optimizer-actions">
            <p><strong>Leve a recomendação para as telas responsáveis</strong><small>A comparação não altera o projeto automaticamente; cada mudança continua auditável.</small></p>
            <div>
              <button className="button button-secondary" onClick={onReviewFields} type="button">Campos FV</button>
              <button className="button button-secondary" onClick={onReviewLosses} type="button">Perdas e rede</button>
              {batteryAvailable ? <button className="button button-secondary" onClick={onReviewBattery} type="button">Bateria</button> : null}
              <button className="button button-secondary" onClick={onReviewEconomics} type="button">Econômico</button>
            </div>
          </div>

          <ul className="system-optimizer-notes">
            {result.warnings.map((warning) => <li key={warning}>{warning}</li>)}
            {result.discardedScenarios.slice(0, 4).map((discarded) => (
              <li key={`${discarded.label}-${discarded.reason}`}><strong>{discarded.label}:</strong> {discarded.reason}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
