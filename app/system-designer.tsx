"use client";

import { useMemo, useState } from "react";
import {
  BATTERY_CATALOG,
  INVERTER_CATALOG,
  MODULE_CATALOG,
  autoSizeElectricalConfiguration,
  calculateElectricalDesign,
  inverterEffectiveMaxInputCurrentPerMpptA,
  inverterPowerModel,
  modulePowerModel,
  resolveInverter,
  resolveModule,
  resolveBattery,
  validateElectricalDesign,
  withEquipmentSnapshots,
  type ElectricalCalculation,
  type ElectricalConfiguration,
  type ElectricalSeverity,
} from "./electrical";
import {
  getInverterCatalogRecords,
  getModuleCatalogRecords,
  type EquipmentLibrary,
} from "./equipment-catalog";
import {
  MODULE_ELECTRONICS_MODEL_VERSION,
  moduleElectronicsLabel,
  validateModuleElectronics,
  type ModuleElectronicsKind,
} from "./module-electronics";
import { UnifilarDiagram } from "./unifilar-diagram";
import {
  createDefaultGridNetwork,
  normalizeGridNetwork,
  validateGridNetwork,
  type GridBranch,
  type GridNetworkConfiguration,
} from "./grid-network";

export type SystemDesignerProject = {
  id: string;
  name: string;
  city: string;
  state: string;
  capacityKwp: number;
  variant: string;
  system?: ElectricalConfiguration;
  systemTypePreference?: NonNullable<ElectricalConfiguration["systemType"]>;
};

type SystemDesignerProps = {
  project: SystemDesignerProject;
  equipmentLibrary: EquipmentLibrary;
  onBack: () => void;
  onOpenCatalog: () => void;
  onSave: (
    configuration: ElectricalConfiguration,
    calculation: ElectricalCalculation,
  ) => void;
};

function formatNumber(value: number | undefined, digits = 1) {
  if (value === undefined) return "-";
  return value.toLocaleString("pt-BR", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function formatPercent(value: number | undefined, digits = 1) {
  if (value === undefined) return "-";
  return (value / 100).toLocaleString("pt-BR", {
    style: "percent",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function severityLabel(severity: ElectricalSeverity) {
  if (severity === "error") return "Erro";
  if (severity === "warning") return "Aviso";
  return "Adequado";
}

function readNumber(value: string, fallback: number | undefined) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : (fallback ?? 0);
}

export default function SystemDesigner({
  project,
  equipmentLibrary,
  onBack,
  onOpenCatalog,
  onSave,
}: SystemDesignerProps) {
  const moduleRecords = useMemo(
    () => getModuleCatalogRecords(equipmentLibrary),
    [equipmentLibrary],
  );
  const inverterRecords = useMemo(
    () => getInverterCatalogRecords(equipmentLibrary),
    [equipmentLibrary],
  );
  const [catalogRecoveryRequired, setCatalogRecoveryRequired] = useState(
    () =>
      Boolean(
        project.system &&
          validateElectricalDesign(project.system).some(
            (item) => item.id === "catalog-item-missing",
          ),
      ),
  );
  const [initialConfiguration] = useState<ElectricalConfiguration>(() =>
    project.system
      ? validateElectricalDesign(project.system).some(
          (item) => item.id === "catalog-item-missing",
        )
        ? autoSizeElectricalConfiguration(
            project.capacityKwp,
            MODULE_CATALOG[0],
            INVERTER_CATALOG[0],
          )
        : withEquipmentSnapshots(
            project.system,
            resolveModule(project.system),
            resolveInverter(project.system),
          )
      : {
          ...autoSizeElectricalConfiguration(
            project.capacityKwp,
            MODULE_CATALOG[0],
            INVERTER_CATALOG[0],
          ),
          systemType: project.systemTypePreference ?? "on-grid",
        },
  );
  const [configuration, setConfiguration] =
    useState<ElectricalConfiguration>(initialConfiguration);

  const selectedModule = resolveModule(configuration);
  const electronics = configuration.moduleElectronics;
  const electronicsValidations = electronics
    ? validateModuleElectronics(electronics, {
        modulePmaxW: selectedModule.pmaxW,
        moduleVmpV: selectedModule.vmpV,
        moduleVocV: selectedModule.vocV,
        hasCentralInverter: electronics.kind === "optimizer",
      })
    : [];
  const inverter = resolveInverter(configuration);
  const selectedBattery = resolveBattery(configuration);
  const currentModuleRecord = moduleRecords.find(
    (record) =>
      record.normalized.id === configuration.moduleId &&
      (record.provenance.sourceFormat === "builtin"
        ? !selectedModule.source
        : record.provenance.rawFingerprint === selectedModule.source?.checksum),
  );
  const currentInverterRecord = inverterRecords.find(
    (record) =>
      record.normalized.id === configuration.inverterId &&
      (record.provenance.sourceFormat === "builtin"
        ? !inverter.source
        : record.provenance.rawFingerprint === inverter.source?.checksum),
  );
  const moduleSelectionValue =
    currentModuleRecord?.fingerprint ??
    `snapshot:${configuration.moduleRevisionId ?? configuration.moduleId}`;
  const inverterSelectionValue =
    currentInverterRecord?.fingerprint ??
    `snapshot:${configuration.inverterRevisionId ?? configuration.inverterId}`;
  const calculation = useMemo(
    () => calculateElectricalDesign(configuration),
    [configuration],
  );
  const validations = useMemo(() => {
    const current = validateElectricalDesign(configuration);
    return catalogRecoveryRequired
      ? [
          {
            id: "catalog-recovery-required",
            severity: "error" as const,
            title: "Equipamento legado indisponível",
            detail:
              "O cadastro anterior foi preservado, mas não pôde ser resolvido. Revise os dois equipamentos e use o dimensionamento automático antes de salvar.",
          },
          ...current,
        ]
      : current;
  }, [catalogRecoveryRequired, configuration]);
  const errorCount = validations.filter(
    (item) => item.severity === "error",
  ).length;
  const warningCount = validations.filter(
    (item) => item.severity === "warning",
  ).length;
  const okCount = validations.filter((item) => item.severity === "ok").length;
  const gridNetwork = normalizeGridNetwork(configuration.gridNetwork);
  const gridNetworkIssues = gridNetwork.enabled
    ? validateGridNetwork(gridNetwork)
    : [];
  const hasBlockingErrors =
    errorCount > 0 ||
    gridNetworkIssues.some((issue) => issue.severity === "error");
  const hasUnsavedChanges =
    JSON.stringify(configuration) !== JSON.stringify(initialConfiguration);

  const leaveDesigner = () => {
    if (
      !hasUnsavedChanges ||
      window.confirm("Descartar as alterações não salvas do sistema?")
    ) {
      onBack();
    }
  };

  const openCatalog = () => {
    if (
      !hasUnsavedChanges ||
      window.confirm(
        "Abrir o catálogo descartará as alterações não salvas do sistema. Continuar?",
      )
    ) {
      onOpenCatalog();
    }
  };

  const updateNumber = (
    field:
      | "modulesPerString"
      | "totalStrings"
      | "inverterCount"
      | "batteryCount"
      | "minimumAmbientTemperatureC"
      | "minimumCellOperatingTemperatureC"
      | "maximumCellTemperatureC"
      | "shortCircuitSafetyFactor"
      | "acWiringDistanceM"
      | "acWiringCrossSectionMm2"
      | "gridVoltageV"
      | "gridPhaseCount"
      | "powerFactor"
      | "reactivePowerSetpointKvar"
      | "gridOperatingVoltagePu"
      | "qAtUnderVoltagePercent"
      | "qAtOverVoltagePercent"
      | "auxiliaryGeneratorCapacityKw"
      | "auxiliaryGeneratorMinimumLoadPercent"
      | "waterDemandM3PerDay"
      | "waterHeadM"
      | "pumpEfficiencyPercent"
      | "pumpNominalPowerKw"
      | "pumpMinimumPowerPercent"
      | "pumpMaximumFlowM3h"
      | "waterTankCapacityM3"
      | "waterTankInitialFillPercent",
    value: string,
  ) => {
    setConfiguration((current) => ({
      ...current,
      [field]: readNumber(value, current[field] as number),
    }));
  };


  /**
   * Ausência de dispositivo é `undefined`, não um objeto zerado: o motor
   * distingue "sem eletrônica por módulo" de "dispositivo mal preenchido", e
   * gravar zeros faria a segunda coisa parecer a primeira.
   */
  const updateElectronicsKind = (
    kind: ModuleElectronicsKind | "none",
  ) => {
    setConfiguration((current) => {
      if (kind === "none") {
        const next = { ...current };
        delete next.moduleElectronics;
        return next;
      }
      const previous = current.moduleElectronics;
      const modulePmaxW = selectedModule.pmaxW;
      return {
        ...current,
        moduleElectronics: {
          kind,
          id: previous?.id ?? `${kind}-personalizado`,
          manufacturer: previous?.manufacturer ?? "",
          model: previous?.model ?? "",
          // Partida coerente com o módulo escolhido, não com um número mágico:
          // um dispositivo abaixo do módulo recorta desde a primeira hora.
          maxInputPowerW:
            previous?.maxInputPowerW ?? Math.round(modulePmaxW * 1.15),
          maxOutputPowerW:
            previous?.maxOutputPowerW ?? Math.round(modulePmaxW * 1.1),
          nominalEfficiencyPercent:
            previous?.nominalEfficiencyPercent ??
            (kind === "optimizer" ? 98.8 : 96.5),
          inputMinVoltageV: previous?.inputMinVoltageV,
          inputMaxVoltageV: previous?.inputMaxVoltageV,
          nightConsumptionW: previous?.nightConsumptionW,
        },
      };
    });
  };

  const updateElectronicsNumber = (
    field:
      | "maxInputPowerW"
      | "maxOutputPowerW"
      | "nominalEfficiencyPercent"
      | "inputMinVoltageV"
      | "inputMaxVoltageV"
      | "nightConsumptionW",
    value: string,
  ) => {
    setConfiguration((current) => {
      const device = current.moduleElectronics;
      if (!device) return current;
      const parsed = Number(value.replace(",", "."));
      return {
        ...current,
        moduleElectronics: {
          ...device,
          [field]: Number.isFinite(parsed) ? parsed : undefined,
        },
      };
    });
  };

  const updateElectronicsText = (
    field: "manufacturer" | "model",
    value: string,
  ) => {
    setConfiguration((current) => {
      const device = current.moduleElectronics;
      if (!device) return current;
      return { ...current, moduleElectronics: { ...device, [field]: value } };
    });
  };

  const selectBattery = (batteryId: string) => {
    setConfiguration((prev) => ({
      ...prev,
      batteryId,
      batterySnapshot: undefined,
      batteryRevisionId: undefined,
    }));
  };

  const updateSystemType = (
    systemType: NonNullable<ElectricalConfiguration["systemType"]>,
  ) => {
    setConfiguration((prev) => ({
      ...prev,
      systemType,
      batteryCount: prev.batteryCount ?? 1,
    }));
  };

  const updateString = (
    field:
      | "acWiringMaterial"
      | "reactivePowerMode"
      | "reactivePowerDirection",
    value:
      | "copper"
      | "aluminum"
      | "fixed-power-factor"
      | "power-factor-curve"
      | "fixed-reactive-power"
      | "voltage-reactive-droop"
      | "inductive"
      | "capacitive",
  ) => {
    setConfiguration((current) => ({
      ...current,
      [field]: value,
    }));
  };

  const updateGridNetwork = (
    updater: (current: GridNetworkConfiguration) => GridNetworkConfiguration,
  ) => {
    setConfiguration((current) => ({
      ...current,
      gridNetwork: updater(normalizeGridNetwork(current.gridNetwork)),
    }));
  };

  const updateGridBranch = (
    branchId: string,
    updater: (branch: GridBranch) => GridBranch,
  ) => {
    updateGridNetwork((current) => ({
      ...current,
      branches: current.branches.map((branch) =>
        branch.id === branchId ? updater(branch) : branch,
      ),
    }));
  };

  const autoSize = () => {
    setConfiguration(
      autoSizeElectricalConfiguration(
        project.capacityKwp,
        selectedModule,
        inverter,
        configuration.minimumAmbientTemperatureC,
        configuration.minimumCellOperatingTemperatureC,
        configuration.maximumCellTemperatureC,
        configuration.shortCircuitSafetyFactor,
      ),
    );
    setCatalogRecoveryRequired(false);
  };

  const selectModule = (recordFingerprint: string) => {
    const record = moduleRecords.find(
      (item) => item.fingerprint === recordFingerprint,
    );
    if (!record) return;
    setConfiguration((current) =>
      withEquipmentSnapshots(
        { ...current, moduleId: record.normalized.id },
        record.normalized,
        resolveInverter(current),
      ),
    );
  };

  const selectInverter = (recordFingerprint: string) => {
    const record = inverterRecords.find(
      (item) => item.fingerprint === recordFingerprint,
    );
    if (!record) return;
    setConfiguration((current) =>
      withEquipmentSnapshots(
        { ...current, inverterId: record.normalized.id },
        resolveModule(current),
        record.normalized,
      ),
    );
  };

  const effectiveMaximumVoltage = Math.min(
    inverter.maxDcVoltageV,
    selectedModule.maxSystemVoltageV,
  );
  const voltageMargin =
    effectiveMaximumVoltage - calculation.stringVocColdV;
  const effectiveMaxInputCurrentPerMpptA =
    inverterEffectiveMaxInputCurrentPerMpptA(inverter);
  const currentMargin =
    effectiveMaxInputCurrentPerMpptA -
    calculation.operatingCurrentPerMpptA;
  const shortCircuitMargin =
    inverter.maxShortCircuitCurrentPerMpptA -
    calculation.shortCircuitCurrentPerMpptA;
  const mpptUsage =
    (calculation.usedMppts / calculation.availableMppts) * 100;

  return (
    <>
      <header className="topbar system-topbar">
        <div className="breadcrumb">
          <button type="button" onClick={leaveDesigner}>
            {project.name}
          </button>
          <span>/</span>
          <strong>Sistema</strong>
        </div>
        <div className="topbar-actions">
          <span
            aria-live="polite"
            className={
              hasBlockingErrors
                ? "design-state design-state-error"
                : warningCount > 0
                  ? "design-state design-state-warning"
                  : "design-state design-state-ok"
            }
          >
            <span aria-hidden="true">●</span>
            {hasBlockingErrors
              ? errorCount + " erro(s) bloqueante(s)"
              : warningCount > 0
                ? warningCount + " aviso(s) para revisar"
                : "Configuração válida"}
          </span>
          <button
            className="button button-secondary"
            type="button"
            onClick={autoSize}
          >
            Dimensionar automaticamente
          </button>
          <button
            className="button button-primary"
            type="button"
            disabled={hasBlockingErrors}
            onClick={() => onSave(configuration, calculation)}
          >
            Salvar sistema <span aria-hidden="true">✓</span>
          </button>
        </div>
      </header>

      <div className="system-page">
        <section className="system-page-heading">
          <div>
            <span className="eyebrow">ETAPA 2 · PROJETO ELÉTRICO</span>
            <h1>Arranjo elétrico</h1>
            <p>
              Configure módulos, strings, MPPTs e inversores para{" "}
              <strong>{project.name}</strong>.
            </p>
          </div>
          <div className="system-context">
            <span>{project.city}, {project.state}</span>
            <strong>{formatNumber(project.capacityKwp, 2)} kWp</strong>
            <small>Meta inicial do projeto</small>
          </div>
        </section>

        <section className="engineering-flow" aria-label="Fluxo de engenharia">
          <div className="engineering-flow-done">
            <span>✓</span>
            <small>Local e clima</small>
          </div>
          <i />
          <div className="engineering-flow-current">
            <span>2</span>
            <small>Sistema</small>
          </div>
          <i />
          <div>
            <span>3</span>
            <small>Campos FV</small>
          </div>
          <i />
          <div>
            <span>4</span>
            <small>Perdas</small>
          </div>
          <i />
          <div>
            <span>5</span>
            <small>Simulação</small>
          </div>
        </section>

        <section className="system-live-metrics" aria-label="Resumo elétrico">
          <article>
            <span>Potência DC</span>
            <strong>{formatNumber(calculation.dcPowerKw, 2)} kWp</strong>
            <small>{calculation.totalModules} módulos</small>
          </article>
          <article>
            <span>Potência AC</span>
            <strong>{formatNumber(calculation.acPowerKw, 1)} kW</strong>
            <small>{configuration.inverterCount} inversor(es)</small>
          </article>
          <article
            className={
              calculation.dcAcRatio >= 1.1 &&
              calculation.dcAcRatio <= 1.35
                ? "live-metric-good"
                : "live-metric-review"
            }
          >
            <span>Relação DC/AC</span>
            <strong>{formatNumber(calculation.dcAcRatio, 2)}</strong>
            <small>Referência inicial: 1,10–1,35</small>
          </article>
          <article className="live-metric-dark">
            <span>Janela da string</span>
            <strong>
              {formatNumber(calculation.stringVmpHotV, 0)}–
              {formatNumber(calculation.stringVmpColdV, 0)} V
            </strong>
            <small>Vmp entre quente e frio</small>
          </article>
        </section>

        <div className="system-layout">
          <div className="system-main-column">
            <section className="panel system-section">
              <header className="system-section-heading">
                <span>01</span>
                <div>
                  <h2>Equipamentos</h2>
                  <p>
                    Selecione uma revisão técnica imutável ou importe seus
                    arquivos PAN e OND no catálogo local.
                  </p>
                </div>
                <button
                  className="button button-quiet system-catalog-button"
                  type="button"
                  onClick={openCatalog}
                >
                  Abrir catálogo
                </button>
              </header>

              <div className="equipment-grid">
                <article className="equipment-card">
                  <div className="equipment-type">
                    <span className="equipment-icon" aria-hidden="true">▦</span>
                    <div>
                      <small>MÓDULO FOTOVOLTAICO</small>
                      <strong>{selectedModule.model}</strong>
                    </div>
                  </div>
                  <label className="system-field">
                    <span>Modelo</span>
                    <select
                      value={moduleSelectionValue}
                      onChange={(event) => selectModule(event.target.value)}
                    >
                      {!currentModuleRecord && (
                        <option value={moduleSelectionValue}>
                          {selectedModule.manufacturer} · {selectedModule.model} · snapshot do projeto
                        </option>
                      )}
                      {moduleRecords.map((item) => (
                        <option
                          value={item.fingerprint}
                          key={item.fingerprint}
                        >
                          {item.normalized.manufacturer} · {item.normalized.model}
                          {item.provenance.sourceFormat === "builtin"
                            ? ""
                            : ` · PAN · rev. ${item.revision}`}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="equipment-specs">
                    <div><span>Pmax</span><strong>{selectedModule.pmaxW} W</strong></div>
                    <div><span>Voc / Vmp</span><strong>{selectedModule.vocV} / {selectedModule.vmpV} V</strong></div>
                    <div><span>Isc / Imp</span><strong>{selectedModule.iscA} / {selectedModule.impA} A</strong></div>
                    <div><span>Coef. Voc</span><strong>{selectedModule.betaVocPercentC}%/°C</strong></div>
                  </div>
                  <footer>
                    <span>{selectedModule.technology}</span>
                    <span>
                      {modulePowerModel(selectedModule) === "one-diode-csi"
                        ? "One-diode c-Si"
                        : modulePowerModel(selectedModule) === "one-diode-amorphous"
                          ? "One-diode amorfo (recombinação)"
                          : "Modelo linear declarado"}
                    </span>
                  </footer>
                </article>

                <article className="equipment-card">
                  <div className="equipment-type">
                    <span className="equipment-icon equipment-icon-inverter" aria-hidden="true">∿</span>
                    <div>
                      <small>INVERSOR</small>
                      <strong>{inverter.model}</strong>
                    </div>
                  </div>
                  <label className="system-field">
                    <span>Modelo</span>
                    <select
                      value={inverterSelectionValue}
                      onChange={(event) => selectInverter(event.target.value)}
                    >
                      {!currentInverterRecord && (
                        <option value={inverterSelectionValue}>
                          {inverter.manufacturer} · {inverter.model} · snapshot do projeto
                        </option>
                      )}
                      {inverterRecords.map((item) => (
                        <option
                          value={item.fingerprint}
                          key={item.fingerprint}
                        >
                          {item.normalized.manufacturer} · {item.normalized.model}
                          {item.provenance.sourceFormat === "builtin"
                            ? ""
                            : ` · OND · rev. ${item.revision}`}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="equipment-specs">
                    <div><span>Potência AC</span><strong>{inverter.nominalAcKw} kW</strong></div>
                    <div><span>Tensão CC</span><strong>{inverter.maxDcVoltageV} V</strong></div>
                    <div><span>MPPTs</span><strong>{inverter.mpptCount}</strong></div>
                    <div><span>Corrente efetiva / MPPT</span><strong>{formatNumber(effectiveMaxInputCurrentPerMpptA, 1)} A</strong></div>
                  </div>
                  <footer>
                    <span>{inverter.topology}</span>
                    <span>
                      {inverterPowerModel(inverter) === "efficiency-curve"
                        ? "Curva Pout=f(Pin)"
                        : `η máx. ${inverter.maxEfficiencyPercent}%`}
                    </span>
                  </footer>
                </article>
              </div>
            </section>

            <section className="panel system-section">
              <header className="system-section-heading">
                <span>02</span>
                <div>
                  <h2>Topologia do arranjo</h2>
                  <p>
                    Os valores abaixo atualizam tensões, correntes e potência em
                    tempo real.
                  </p>
                </div>
              </header>

              <div className="topology-fields">
                <label className="system-field">
                  <span>Módulos por string</span>
                  <div className="system-input-unit">
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={configuration.modulesPerString}
                      onChange={(event) =>
                        updateNumber("modulesPerString", event.target.value)
                      }
                    />
                    <b>un.</b>
                  </div>
                </label>
                <label className="system-field">
                  <span>Total de strings</span>
                  <div className="system-input-unit">
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={configuration.totalStrings}
                      onChange={(event) =>
                        updateNumber("totalStrings", event.target.value)
                      }
                    />
                    <b>un.</b>
                  </div>
                </label>
                <label className="system-field">
                  <span>Quantidade de inversores</span>
                  <div className="system-input-unit">
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={configuration.inverterCount}
                      onChange={(event) =>
                        updateNumber("inverterCount", event.target.value)
                      }
                    />
                    <b>un.</b>
                  </div>
                </label>
                <label className="system-field">
                  <span>Temperatura ambiente mínima</span>
                  <div className="system-input-unit">
                    <input
                      type="number"
                      step="1"
                      value={configuration.minimumAmbientTemperatureC}
                      onChange={(event) =>
                        updateNumber(
                          "minimumAmbientTemperatureC",
                          event.target.value,
                        )
                      }
                    />
                    <b>°C</b>
                  </div>
                </label>
                <label className="system-field">
                  <span>Temperatura máxima da célula</span>
                  <div className="system-input-unit">
                    <input
                      type="number"
                      step="1"
                      value={configuration.maximumCellTemperatureC}
                      onChange={(event) =>
                        updateNumber(
                          "maximumCellTemperatureC",
                          event.target.value,
                        )
                      }
                    />
                    <b>°C</b>
                  </div>
                </label>
                <label className="system-field">
                  <span>Temperatura mínima da célula em operação</span>
                  <div className="system-input-unit">
                    <input
                      type="number"
                      step="1"
                      value={configuration.minimumCellOperatingTemperatureC}
                      onChange={(event) =>
                        updateNumber(
                          "minimumCellOperatingTemperatureC",
                          event.target.value,
                        )
                      }
                    />
                    <b>°C</b>
                  </div>
                </label>
                <label className="system-field">
                  <span>Fator de projeto Isc</span>
                  <div className="system-input-unit">
                    <input
                      type="number"
                      min="1"
                      step="0.05"
                      value={configuration.shortCircuitSafetyFactor}
                      onChange={(event) =>
                        updateNumber(
                          "shortCircuitSafetyFactor",
                          event.target.value,
                        )
                      }
                    />
                    <b>×</b>
                  </div>
                </label>
              </div>

              <div className="wiring-flow" aria-label="Resumo da topologia">
                <div>
                  <span className="wiring-symbol">▦</span>
                  <strong>{calculation.totalModules}</strong>
                  <small>módulos</small>
                </div>
                <i>→</i>
                <div>
                  <span className="wiring-symbol">≡</span>
                  <strong>{configuration.totalStrings} × {configuration.modulesPerString}</strong>
                  <small>strings × módulos</small>
                </div>
                <i>→</i>
                <div>
                  <span className="wiring-symbol">∿</span>
                  <strong>{configuration.inverterCount} × {inverter.nominalAcKw} kW</strong>
                  <small>inversores</small>
                </div>
                <i>→</i>
                <div>
                  <span className="wiring-symbol">⌁</span>
                  <strong>{formatNumber(calculation.acPowerKw, 0)} kW</strong>
                  <small>rede CA</small>
                </div>
              </div>

              <div className="mppt-distribution">
                <div className="mppt-heading">
                  <div>
                    <strong>Ocupação dos MPPTs</strong>
                    <small>
                      {calculation.usedMppts} utilizados de{" "}
                      {calculation.availableMppts} disponíveis
                    </small>
                  </div>
                  <b>{formatNumber(mpptUsage, 0)}%</b>
                </div>
                <span className="mppt-track">
                  <i style={{ width: Math.min(100, mpptUsage) + "%" }} />
                </span>
                <div className="mppt-tags">
                  <span>{calculation.stringsPerInverter} strings/inversor no pior caso</span>
                  <span>{calculation.parallelStringsPerMppt} strings/MPPT no pior caso</span>
                </div>

                <div style={{ marginTop: "1rem" }}>
                  <h4 style={{ fontSize: "14px", fontWeight: "bold", marginBottom: "0.5rem" }}>Distribuição por MPPT (Inversor Tipo)</h4>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(120px, 1fr))", gap: "0.5rem" }}>
                    {Array.from({ length: inverter.mpptCount }).map((_, i) => {
                      const mpptAlloc = configuration.mpptAllocations?.find(m => m.mpptIndex === i) ?? { mpptIndex: i, strings: calculation.parallelStringsPerMppt };
                      return (
                        <label key={i} className="system-field" style={{ margin: 0 }}>
                          <span style={{ fontSize: "11px" }}>MPPT {i + 1}</span>
                          <div className="system-input-unit">
                            <input
                              type="number"
                              min="0"
                              step="1"
                              value={mpptAlloc.strings}
                              onChange={(e) => {
                                const newAlloc = [...(configuration.mpptAllocations ?? Array.from({ length: inverter.mpptCount }).map((_, j) => ({
                                  mpptIndex: j,
                                  strings: calculation.parallelStringsPerMppt
                                })))];
                                newAlloc[i] = { mpptIndex: i, strings: Number(e.target.value) };
                                setConfiguration({ ...configuration, mpptAllocations: newAlloc });
                              }}
                            />
                            <b style={{ padding: "0 4px" }}>str.</b>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      // Remove custom allocations to fallback to auto behavior
                      const rest = { ...configuration };
                      delete rest.mpptAllocations;
                      setConfiguration(rest);
                    }}
                    style={{ marginTop: "0.5rem", background: "none", color: "#64748b", border: "1px solid #cbd5e1", borderRadius: 4, padding: "4px 8px", cursor: "pointer", fontSize: "11px" }}
                  >
                    Restaurar Automático
                  </button>
                </div>
              </div>
            </section>

            <section className="panel system-section">
              <header className="system-section-heading">
                <span>03</span>
                <div>
                  <h2>Eletrônica por módulo</h2>
                  <p>
                    Otimizadores ou microinversores atuam módulo a módulo, antes
                    do arranjo. Deixe desativado para strings convencionais.
                  </p>
                </div>
              </header>

              <div className="losses-segmented-control electronics-kind">
                {(
                  [
                    ["none", "Sem eletrônica por módulo"],
                    ["optimizer", "Otimizador"],
                    ["microinverter", "Microinversor"],
                  ] as const
                ).map(([kind, label]) => (
                  <label key={kind}>
                    <input
                      checked={(electronics?.kind ?? "none") === kind}
                      name="module-electronics-kind"
                      onChange={() => updateElectronicsKind(kind)}
                      type="radio"
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>

              {electronics ? (
                <>
                  <div className="electronics-grid">
                    <label>
                      <span>Fabricante</span>
                      <input
                        className="year-select"
                        onChange={(event) =>
                          updateElectronicsText("manufacturer", event.target.value)
                        }
                        type="text"
                        value={electronics.manufacturer}
                      />
                    </label>
                    <label>
                      <span>Modelo</span>
                      <input
                        className="year-select"
                        onChange={(event) =>
                          updateElectronicsText("model", event.target.value)
                        }
                        type="text"
                        value={electronics.model}
                      />
                    </label>
                    <label>
                      <span>Entrada máxima (W)</span>
                      <input
                        className="year-select"
                        min={0}
                        onChange={(event) =>
                          updateElectronicsNumber("maxInputPowerW", event.target.value)
                        }
                        step={5}
                        type="number"
                        value={electronics.maxInputPowerW}
                      />
                    </label>
                    <label>
                      <span>
                        Saída máxima ({electronics.kind === "microinverter" ? "CA" : "CC"}, W)
                      </span>
                      <input
                        className="year-select"
                        min={0}
                        onChange={(event) =>
                          updateElectronicsNumber("maxOutputPowerW", event.target.value)
                        }
                        step={5}
                        type="number"
                        value={electronics.maxOutputPowerW}
                      />
                    </label>
                    <label>
                      <span>Rendimento nominal (%)</span>
                      <input
                        className="year-select"
                        max={100}
                        min={0}
                        onChange={(event) =>
                          updateElectronicsNumber(
                            "nominalEfficiencyPercent",
                            event.target.value,
                          )
                        }
                        step={0.1}
                        type="number"
                        value={electronics.nominalEfficiencyPercent}
                      />
                    </label>
                    <label>
                      <span>Consumo noturno (W)</span>
                      <input
                        className="year-select"
                        min={0}
                        onChange={(event) =>
                          updateElectronicsNumber(
                            "nightConsumptionW",
                            event.target.value,
                          )
                        }
                        step={0.1}
                        type="number"
                        value={electronics.nightConsumptionW ?? ""}
                      />
                    </label>
                  </div>
                  <p className="electronics-summary">
                    Módulo de {selectedModule.pmaxW} W ·{" "}
                    {moduleElectronicsLabel(electronics.kind)} ·{" "}
                    {MODULE_ELECTRONICS_MODEL_VERSION}
                  </p>
                  {electronicsValidations.map((validation) => (
                    <p
                      className={`electronics-validation electronics-${validation.severity}`}
                      key={validation.id}
                    >
                      {validation.message}
                    </p>
                  ))}
                </>
              ) : null}
            </section>

            <section className="panel system-section">
              <header className="system-section-heading">
                <span>04</span>
                <div>
                  <h2>Modo de Operação e Baterias</h2>
                  <p>Defina o modo de operação e o banco de baterias acoplado (se aplicável).</p>
                </div>
              </header>
              <div className="topology-fields">
                <label className="system-field">
                  <span>Tipo de Sistema</span>
                  <div className="system-input-unit">
                    <select
                      className="system-select"
                      value={configuration.systemType ?? "on-grid"}
                      onChange={(event) =>
                        updateSystemType(
                          event.target.value as NonNullable<
                            ElectricalConfiguration["systemType"]
                          >,
                        )
                      }
                    >
                      <option value="on-grid">Conectado à Rede (On-Grid)</option>
                      <option value="off-grid">Isolado (Off-Grid)</option>
                      <option value="hybrid">Híbrido (On-Grid c/ Bateria)</option>
                      <option value="pumping">Bombeamento FV (Off-Grid)</option>
                    </select>
                  </div>
                </label>

                {configuration.systemType && configuration.systemType !== "on-grid" && configuration.systemType !== "pumping" && (
                  <>
                    <label className="system-field">
                      <span>Modelo de Bateria</span>
                      <select
                        value={configuration.batteryId ?? ""}
                        onChange={(event) => selectBattery(event.target.value)}
                      >
                        <option value="" disabled>Selecione uma bateria</option>
                        {BATTERY_CATALOG.map((bat) => (
                          <option key={bat.id} value={bat.id}>
                            {bat.manufacturer} · {bat.model}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="system-field">
                      <span>Quantidade de baterias</span>
                      <div className="system-input-unit">
                        <input
                          type="number"
                          min="1"
                          step="1"
                          value={configuration.batteryCount ?? 1}
                          onChange={(event) =>
                            updateNumber("batteryCount", event.target.value)
                          }
                        />
                        <b>un.</b>
                      </div>
                    </label>
                  </>
                )}

                {configuration.systemType === "off-grid" && (
                  <>
                    <label className="system-field">
                      <span>Gerador Backup</span>
                      <div className="system-input-unit">
                        <input
                          type="number" min="0" step="0.1"
                          value={configuration.auxiliaryGeneratorCapacityKw ?? 0}
                          onChange={(e) => updateNumber("auxiliaryGeneratorCapacityKw", e.target.value)}
                        />
                        <b>kW</b>
                      </div>
                    </label>
                  </>
                )}

                {configuration.systemType === "pumping" && (
                  <>
                    <label className="system-field">
                      <span>Demanda Diária</span>
                      <div className="system-input-unit">
                        <input type="number" min="0" step="1" value={configuration.waterDemandM3PerDay ?? 10} onChange={(e) => updateNumber("waterDemandM3PerDay", e.target.value)} />
                        <b>m³/dia</b>
                      </div>
                    </label>
                    <label className="system-field">
                      <span>Altura Manométrica</span>
                      <div className="system-input-unit">
                        <input type="number" min="1" step="1" value={configuration.waterHeadM ?? 20} onChange={(e) => updateNumber("waterHeadM", e.target.value)} />
                        <b>m</b>
                      </div>
                    </label>
                    <label className="system-field">
                      <span>Eficiência Bomba</span>
                      <div className="system-input-unit">
                        <input type="number" min="10" max="100" step="1" value={configuration.pumpEfficiencyPercent ?? 50} onChange={(e) => updateNumber("pumpEfficiencyPercent", e.target.value)} />
                        <b>%</b>
                      </div>
                    </label>
                    <label className="system-field">
                      <span>Carga mínima do gerador</span>
                      <div className="system-input-unit"><input type="number" min="0" max="99" step="1" value={configuration.auxiliaryGeneratorMinimumLoadPercent ?? 25} onChange={(e) => updateNumber("auxiliaryGeneratorMinimumLoadPercent", e.target.value)} /><b>%</b></div>
                    </label>
                    <label className="system-field">
                      <span>Potência nominal da bomba</span>
                      <div className="system-input-unit"><input type="number" min="0.1" step="0.1" value={configuration.pumpNominalPowerKw ?? 10} onChange={(e) => updateNumber("pumpNominalPowerKw", e.target.value)} /><b>kW</b></div>
                    </label>
                    <label className="system-field">
                      <span>Potência mínima de partida</span>
                      <div className="system-input-unit"><input type="number" min="0" max="99" step="1" value={configuration.pumpMinimumPowerPercent ?? 20} onChange={(e) => updateNumber("pumpMinimumPowerPercent", e.target.value)} /><b>%</b></div>
                    </label>
                    <label className="system-field">
                      <span>Vazão máxima (0 = curva hidráulica)</span>
                      <div className="system-input-unit"><input type="number" min="0" step="0.1" value={configuration.pumpMaximumFlowM3h ?? 0} onChange={(e) => updateNumber("pumpMaximumFlowM3h", e.target.value)} /><b>m³/h</b></div>
                    </label>
                    <label className="system-field">
                      <span>Reservatório</span>
                      <div className="system-input-unit">
                        <input type="number" min="0" step="1" value={configuration.waterTankCapacityM3 ?? 5} onChange={(e) => updateNumber("waterTankCapacityM3", e.target.value)} />
                        <b>m³</b>
                      </div>
                    </label>
                    <label className="system-field">
                      <span>Enchimento inicial</span>
                      <div className="system-input-unit"><input type="number" min="0" max="100" step="1" value={configuration.waterTankInitialFillPercent ?? 50} onChange={(e) => updateNumber("waterTankInitialFillPercent", e.target.value)} /><b>%</b></div>
                    </label>
                    <label className="system-field system-field-wide">
                      <span>Curva H-Q-η da bomba (opcional)</span>
                      <textarea
                        aria-label="Curva da bomba: vazão, altura e eficiência"
                        rows={4}
                        value={(configuration.pumpOperatingCurve ?? []).map((point) => `${point.flowM3h};${point.headM};${point.efficiencyPercent}`).join("\n")}
                        placeholder={"vazão_m3h;altura_m;eficiência_%\n5;42;58\n10;35;65\n15;25;60"}
                        onChange={(event) => {
                          const points = event.target.value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
                            const [flowM3h, headM, efficiencyPercent] = line.split(/[;,\t]/).map((value) => Number(value.trim().replace(",", ".")));
                            return { flowM3h, headM, efficiencyPercent };
                          });
                          setConfiguration((current) => ({ ...current, pumpOperatingCurve: points }));
                        }}
                      />
                      <small>Dois ou mais pontos, um por linha. O motor interpola a potência hidráulica e usa o modelo nominal quando vazio.</small>
                    </label>
                  </>
                )}
              </div>

              {configuration.systemType && configuration.systemType !== "on-grid" && configuration.systemType !== "pumping" && calculation.batteryUsableCapacityKwh !== undefined && (
                <div className="system-live-metrics" style={{ marginTop: "1rem", backgroundColor: "transparent" }}>
                  <article>
                    <span>Capacidade Útil</span>
                    <strong>{formatNumber(calculation.batteryUsableCapacityKwh, 1)} kWh</strong>
                    <small>Considerando DoD de {selectedBattery?.dodMaxPercent}%</small>
                  </article>
                  <article>
                    <span>Carga Máxima</span>
                    <strong>{formatNumber(calculation.batteryMaxChargePowerKw ?? 0, 1)} kW</strong>
                    <small>Limitação de corrente</small>
                  </article>
                  <article>
                    <span>Tensão Banco</span>
                    <strong>{formatNumber((selectedBattery?.nominalVoltageV ?? 0) * (configuration.batteryCount ?? 1), 0)} V</strong>
                    <small>Ligação em série estimada</small>
                  </article>
                </div>
              )}
            </section>

            <section className="panel system-section">
              <header className="system-section-heading">
                <span>05</span>
                <div>
                  <h2>Configuração da Rede CA (Opcional)</h2>
                  <p>Defina a bitola e distância para simular detalhadamente a queda de tensão e perda ôhmica CA.</p>
                </div>
              </header>
              <div className="topology-fields">
                <label className="system-field">
                  <span>Tensão de conexão (F-F ou F-N)</span>
                  <div className="system-input-unit">
                    <input
                      type="number"
                      step="1"
                      value={configuration.gridVoltageV ?? ""}
                      onChange={(event) =>
                        updateNumber("gridVoltageV", event.target.value)
                      }
                    />
                    <b>V</b>
                  </div>
                </label>
                <label className="system-field">
                  <span>Sistema</span>
                  <div className="system-input-unit">
                    <select
                      className="system-select"
                      value={configuration.gridPhaseCount ?? 3}
                      onChange={(event) =>
                        updateNumber("gridPhaseCount", event.target.value)
                      }
                    >
                      <option value="1">Monofásico (ou 2F)</option>
                      <option value="3">Trifásico</option>
                    </select>
                  </div>
                </label>
                <label className="system-field">
                  <span>Fator de Potência (Opcional)</span>
                  <div className="system-input-unit">
                    <input
                      type="number"
                      min="0"
                      max="1"
                      step="0.01"
                      placeholder="Ex: 0.95"
                      value={configuration.powerFactor ?? ""}
                      onChange={(event) =>
                        updateNumber("powerFactor", event.target.value)
                      }
                    />
                    <b> </b>
                  </div>
                </label>
                <label className="system-field">
                  <span>Controle de potência reativa</span>
                  <div className="system-input-unit">
                    <select
                      className="system-select"
                      value={configuration.reactivePowerMode ?? "fixed-power-factor"}
                      onChange={(event) => {
                        const mode = event.target.value as NonNullable<
                          ElectricalConfiguration["reactivePowerMode"]
                        >;
                        if (mode === "power-factor-curve") {
                          setConfiguration((current) => ({
                            ...current,
                            reactivePowerMode: mode,
                            powerFactorCurve: current.powerFactorCurve?.length
                              ? current.powerFactorCurve
                              : [
                                  { loadingPercent: 0, powerFactor: 1 },
                                  { loadingPercent: 50, powerFactor: 0.98 },
                                  { loadingPercent: 100, powerFactor: 0.95 },
                                ],
                          }));
                        } else {
                          updateString("reactivePowerMode", mode);
                        }
                      }}
                    >
                      <option value="fixed-power-factor">Fator de potência fixo</option>
                      <option value="power-factor-curve">Curva cos phi(P)</option>
                      <option value="fixed-reactive-power">Q fixo</option>
                      <option value="voltage-reactive-droop">Curva Q(U)</option>
                    </select>
                  </div>
                </label>
                <label className="system-field">
                  <span>Direção reativa</span>
                  <div className="system-input-unit">
                    <select
                      className="system-select"
                      value={configuration.reactivePowerDirection ?? "inductive"}
                      onChange={(event) =>
                        updateString(
                          "reactivePowerDirection",
                          event.target.value as NonNullable<ElectricalConfiguration["reactivePowerDirection"]>,
                        )
                      }
                    >
                      <option value="inductive">Indutiva (+Q)</option>
                      <option value="capacitive">Capacitiva (-Q)</option>
                    </select>
                  </div>
                </label>
                {configuration.reactivePowerMode === "power-factor-curve" && (
                  <label className="system-field system-field-wide">
                    <span>Curva carregamento;cos phi</span>
                    <textarea
                      rows={5}
                      value={(configuration.powerFactorCurve ?? [
                        { loadingPercent: 0, powerFactor: 1 },
                        { loadingPercent: 50, powerFactor: 0.98 },
                        { loadingPercent: 100, powerFactor: 0.95 },
                      ]).map((point) => `${point.loadingPercent};${point.powerFactor}`).join("\n")}
                      onChange={(event) => {
                        const points = event.target.value
                          .split(/\r?\n/)
                          .map((line) => line.trim().split(/[;\t]/).map(Number))
                          .filter((values) => values.length >= 2 && values.every(Number.isFinite))
                          .map(([loadingPercent, powerFactor]) => ({ loadingPercent, powerFactor }));
                        setConfiguration((current) => ({ ...current, powerFactorCurve: points }));
                      }}
                      aria-describedby="power-factor-curve-help"
                    />
                    <small id="power-factor-curve-help">Um ponto por linha: carregamento percentual e fator de potencia. A direcao indutiva/capacitiva define o sinal de Q.</small>
                  </label>
                )}
                {configuration.reactivePowerMode === "fixed-reactive-power" && (
                  <label className="system-field">
                    <span>Setpoint de Q</span>
                    <div className="system-input-unit">
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={configuration.reactivePowerSetpointKvar ?? 0}
                        onChange={(event) => updateNumber("reactivePowerSetpointKvar", event.target.value)}
                      />
                      <b>kvar</b>
                    </div>
                  </label>
                )}
                {configuration.reactivePowerMode === "voltage-reactive-droop" && (
                  <>
                    <label className="system-field">
                      <span>Tensão de operação</span>
                      <div className="system-input-unit">
                        <input type="number" min="0.8" max="1.2" step="0.01" value={configuration.gridOperatingVoltagePu ?? 1} onChange={(event) => updateNumber("gridOperatingVoltagePu", event.target.value)} />
                        <b>pu</b>
                      </div>
                    </label>
                    <label className="system-field">
                      <span>Q em subtensão / sobretensão</span>
                      <div className="system-input-unit">
                        <input type="number" min="-100" max="100" step="1" value={configuration.qAtUnderVoltagePercent ?? 40} onChange={(event) => updateNumber("qAtUnderVoltagePercent", event.target.value)} aria-label="Q em subtensão" />
                        <input type="number" min="-100" max="100" step="1" value={configuration.qAtOverVoltagePercent ?? -40} onChange={(event) => updateNumber("qAtOverVoltagePercent", event.target.value)} aria-label="Q em sobretensão" />
                        <b>% kVA</b>
                      </div>
                    </label>
                  </>
                )}
                <label className="system-field">
                  <span>Material do condutor</span>
                  <div className="system-input-unit">
                    <select
                      className="system-select"
                      value={configuration.acWiringMaterial ?? "copper"}
                      onChange={(event) =>
                        updateString("acWiringMaterial", event.target.value as "copper" | "aluminum")
                      }
                    >
                      <option value="copper">Cobre (Cu)</option>
                      <option value="aluminum">Alumínio (Al)</option>
                    </select>
                  </div>
                </label>
              </div>

              <div style={{ marginTop: "1rem" }}>
                <h4 style={{ fontSize: "14px", fontWeight: "bold", marginBottom: "0.5rem" }}>Trechos CA</h4>
                {(configuration.acSegments ?? []).map((segment, index) => (
                  <div key={index} style={{ display: "flex", flexWrap: "wrap", gap: "1rem", marginBottom: "0.5rem", alignItems: "center" }}>
                    <div className="system-input-unit" style={{ flex: 1 }}>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        placeholder="Distância"
                        value={segment.distanceM}
                        onChange={(e) => {
                          const segs = [...(configuration.acSegments ?? [])];
                          segs[index] = { ...segs[index], distanceM: Number(e.target.value) };
                          setConfiguration({ ...configuration, acSegments: segs });
                        }}
                      />
                      <b>m</b>
                    </div>
                    <div className="system-input-unit" style={{ flex: 1 }}>
                      <input
                        type="number"
                        min="0.5"
                        step="0.5"
                        placeholder="Bitola"
                        value={segment.crossSectionMm2}
                        onChange={(e) => {
                          const segs = [...(configuration.acSegments ?? [])];
                          segs[index] = { ...segs[index], crossSectionMm2: Number(e.target.value) };
                          setConfiguration({ ...configuration, acSegments: segs });
                        }}
                      />
                      <b>mm²</b>
                    </div>
                    <div className="system-input-unit" style={{ flex: 1 }}>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder="Reatância"
                        value={segment.reactanceOhmPerKm ?? 0.08}
                        onChange={(e) => {
                          const segs = [...(configuration.acSegments ?? [])];
                          segs[index] = { ...segs[index], reactanceOhmPerKm: Number(e.target.value) };
                          setConfiguration({ ...configuration, acSegments: segs });
                        }}
                        aria-label={`Reatância do trecho ${index + 1}`}
                      />
                      <b>Ω/km</b>
                    </div>
                    <div className="system-input-unit" style={{ flex: 1 }}>
                      <input
                        type="number"
                        min="1"
                        step="1"
                        placeholder="Paralelos"
                        value={segment.parallelConductors ?? 1}
                        onChange={(e) => {
                          const segs = [...(configuration.acSegments ?? [])];
                          segs[index] = { ...segs[index], parallelConductors: Number(e.target.value) };
                          setConfiguration({ ...configuration, acSegments: segs });
                        }}
                        aria-label={`Condutores paralelos do trecho ${index + 1}`}
                      />
                      <b>×</b>
                    </div>
                    <div className="system-input-unit" style={{ flex: 1 }}>
                      <input
                        type="number"
                        min="1"
                        step="1"
                        placeholder="Ampacidade"
                        value={segment.ampacityA ?? ""}
                        onChange={(e) => {
                          const segs = [...(configuration.acSegments ?? [])];
                          segs[index] = { ...segs[index], ampacityA: e.target.value === "" ? undefined : Number(e.target.value) };
                          setConfiguration({ ...configuration, acSegments: segs });
                        }}
                        aria-label={`Ampacidade do trecho ${index + 1}`}
                      />
                      <b>A</b>
                    </div>
                    <div className="system-input-unit" style={{ flex: 1 }}>
                      <select
                        className="system-select"
                        value={segment.material}
                        onChange={(e) => {
                          const segs = [...(configuration.acSegments ?? [])];
                          segs[index] = { ...segs[index], material: e.target.value as "copper" | "aluminum" };
                          setConfiguration({ ...configuration, acSegments: segs });
                        }}
                        aria-label={`Material do trecho ${index + 1}`}
                      >
                        <option value="copper">Cobre</option>
                        <option value="aluminum">Alumínio</option>
                      </select>
                    </div>
                    <div className="system-input-unit" style={{ flex: 1 }}>
                      <input
                        type="number"
                        min="-20"
                        max="120"
                        step="1"
                        placeholder="Temperatura"
                        value={segment.operatingTemperatureC ?? 70}
                        onChange={(e) => {
                          const segs = [...(configuration.acSegments ?? [])];
                          segs[index] = { ...segs[index], operatingTemperatureC: Number(e.target.value) };
                          setConfiguration({ ...configuration, acSegments: segs });
                        }}
                        aria-label={`Temperatura do trecho ${index + 1}`}
                      />
                      <b>°C</b>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const segs = [...(configuration.acSegments ?? [])];
                        segs.splice(index, 1);
                        setConfiguration({ ...configuration, acSegments: segs });
                      }}
                      style={{ background: "#fee2e2", color: "#b91c1c", border: "none", borderRadius: 4, padding: "4px 8px", cursor: "pointer" }}
                    >
                      Remover
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    const segs = [...(configuration.acSegments ?? [])];
                    segs.push({
                      id: Math.random().toString(36).slice(2, 9),
                      label: `Trecho CA ${segs.length + 1}`,
                      distanceM: 10,
                      crossSectionMm2: 4,
                      material: "copper",
                      reactanceOhmPerKm: 0.08,
                      parallelConductors: 1,
                      operatingTemperatureC: 70,
                    });
                    setConfiguration({ ...configuration, acSegments: segs });
                  }}
                  style={{ background: "#e0f2fe", color: "#0369a1", border: "none", borderRadius: 4, padding: "6px 12px", cursor: "pointer", fontSize: "12px", fontWeight: "bold" }}
                >
                  + Adicionar Trecho
                </button>
              </div>

              {calculation.acVoltageDropPercent !== undefined && Math.abs(calculation.acVoltageDropPercent) > 0 && (
                <div className={`system-status-banner ${Math.abs(calculation.acVoltageDropPercent) > 5 ? "margin-error" : Math.abs(calculation.acVoltageDropPercent) > 3 ? "margin-warning" : "margin-good"}`}>
                  A resistência CA total é {formatNumber(calculation.acWiringResistanceOhm, 4)} Ω.
                  Queda de tensão calculada: <strong>{formatPercent(calculation.acVoltageDropPercent, 2)}</strong>;
                  perda ativa: <strong>{formatNumber(calculation.acCircuit?.totalActiveLossKw, 2)} kW</strong>;
                  corrente crítica: <strong>{formatNumber(calculation.acCircuit?.maximumCurrentA, 1)} A</strong>.
                </div>
              )}

              <div className="grid-network-editor">
                <div className="grid-network-heading">
                  <div>
                    <h3>Rede coletora MT/AT e transformação</h3>
                    <p>
                      Fluxo radial balanceado, perdas I²R, reatância, carregamento,
                      transformadores e elevação de tensão até o PCC.
                    </p>
                  </div>
                  <label className="loss-toggle-card">
                    <input
                      type="checkbox"
                      checked={gridNetwork.enabled}
                      onChange={(event) =>
                        updateGridNetwork((current) => ({
                          ...current,
                          enabled: event.target.checked,
                        }))
                      }
                    />
                    <span>{gridNetwork.enabled ? "Modelo radial ativo" : "Usar modelo legado"}</span>
                  </label>
                </div>

                {gridNetwork.enabled ? (
                  <>
                    <div className="system-form-grid grid-network-settings">
                      <label className="system-field">
                        <span>Tensão na barra fonte</span>
                        <div className="system-input-unit">
                          <input
                            type="number"
                            min="0.8"
                            max="1.2"
                            step="0.001"
                            value={gridNetwork.sourceVoltagePu}
                            onChange={(event) =>
                              updateGridNetwork((current) => ({
                                ...current,
                                sourceVoltagePu: Number(event.target.value),
                              }))
                            }
                          />
                          <b>pu</b>
                        </div>
                      </label>
                      <label className="system-field">
                        <span>Faixa admissível</span>
                        <div className="system-input-unit">
                          <input
                            aria-label="Tensão mínima da rede em pu"
                            type="number"
                            min="0.8"
                            max="1.2"
                            step="0.001"
                            value={gridNetwork.minimumVoltagePu}
                            onChange={(event) =>
                              updateGridNetwork((current) => ({
                                ...current,
                                minimumVoltagePu: Number(event.target.value),
                              }))
                            }
                          />
                          <input
                            aria-label="Tensão máxima da rede em pu"
                            type="number"
                            min="0.8"
                            max="1.2"
                            step="0.001"
                            value={gridNetwork.maximumVoltagePu}
                            onChange={(event) =>
                              updateGridNetwork((current) => ({
                                ...current,
                                maximumVoltagePu: Number(event.target.value),
                              }))
                            }
                          />
                          <b>pu</b>
                        </div>
                      </label>
                    </div>

                    <div className="grid-network-subsection">
                      <h4>Barras</h4>
                      <div className="grid-network-table" role="table" aria-label="Barras da rede radial">
                        {gridNetwork.buses.map((bus) => (
                          <div className="grid-network-row" role="row" key={bus.id}>
                            <code>{bus.id}</code>
                            <input
                              aria-label={`Nome da barra ${bus.id}`}
                              value={bus.label}
                              onChange={(event) =>
                                updateGridNetwork((current) => ({
                                  ...current,
                                  buses: current.buses.map((candidate) =>
                                    candidate.id === bus.id
                                      ? { ...candidate, label: event.target.value }
                                      : candidate,
                                  ),
                                }))
                              }
                            />
                            <div className="system-input-unit">
                              <input
                                aria-label={`Tensão nominal da barra ${bus.id}`}
                                type="number"
                                min="0.1"
                                step="0.01"
                                value={bus.nominalVoltageKv}
                                onChange={(event) =>
                                  updateGridNetwork((current) => ({
                                    ...current,
                                    buses: current.buses.map((candidate) =>
                                      candidate.id === bus.id
                                        ? { ...candidate, nominalVoltageKv: Number(event.target.value) }
                                        : candidate,
                                    ),
                                  }))
                                }
                              />
                              <b>kV</b>
                            </div>
                            <span>{bus.id === gridNetwork.sourceBusId ? "PCC / fonte" : gridNetwork.terminalAllocations.some((terminal) => terminal.busId === bus.id) ? "Terminal FV" : "Intermediária"}</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="grid-network-subsection">
                      <h4>Ramos radiais</h4>
                      <div className="grid-network-branches">
                        {gridNetwork.branches.map((branch) => (
                          <article className="grid-network-branch" key={branch.id}>
                            <header>
                              <div>
                                <strong>{branch.kind === "cable" ? "Cabo / linha" : "Transformador"}</strong>
                                <small>{branch.fromBusId} → {branch.toBusId}</small>
                              </div>
                              <code>{branch.id}</code>
                            </header>
                            <label className="system-field">
                              <span>Identificação</span>
                              <input
                                value={branch.label}
                                onChange={(event) =>
                                  updateGridBranch(branch.id, (current) => ({
                                    ...current,
                                    label: event.target.value,
                                  }))
                                }
                              />
                            </label>
                            {branch.kind === "cable" ? (
                              <div className="grid-network-parameter-grid">
                                {([
                                  ["lengthKm", "Comprimento", "km", 0.001],
                                  ["parallelCircuits", "Circuitos paralelos", "×", 1],
                                  ["resistanceOhmPerKm", "Resistência", "Ω/km", 0.001],
                                  ["reactanceOhmPerKm", "Reatância", "Ω/km", 0.001],
                                  ["ampacityA", "Ampacidade", "A", 1],
                                ] as const).map(([field, label, unit, step]) => (
                                  <label className="system-field" key={field}>
                                    <span>{label}</span>
                                    <div className="system-input-unit">
                                      <input
                                        type="number"
                                        min={field === "parallelCircuits" || field === "ampacityA" ? 1 : 0}
                                        step={step}
                                        value={branch[field]}
                                        onChange={(event) =>
                                          updateGridBranch(branch.id, (current) =>
                                            current.kind === "cable"
                                              ? {
                                                  ...current,
                                                  [field]: field === "parallelCircuits"
                                                    ? Math.max(1, Math.round(Number(event.target.value)))
                                                    : Number(event.target.value),
                                                }
                                              : current,
                                          )
                                        }
                                      />
                                      <b>{unit}</b>
                                    </div>
                                  </label>
                                ))}
                              </div>
                            ) : (
                              <div className="grid-network-parameter-grid">
                                {([
                                  ["nominalPowerKva", "Potência nominal", "kVA", 1],
                                  ["ironLossKw", "Perda em vazio", "kW", 0.01],
                                  ["copperLossKwAtNominal", "Perda em carga", "kW", 0.01],
                                  ["impedancePercent", "Impedância", "%", 0.01],
                                  ["resistiveSharePercent", "Parcela resistiva de Z", "%", 0.1],
                                ] as const).map(([field, label, unit, step]) => (
                                  <label className="system-field" key={field}>
                                    <span>{label}</span>
                                    <div className="system-input-unit">
                                      <input
                                        type="number"
                                        min="0"
                                        step={step}
                                        value={branch[field]}
                                        onChange={(event) =>
                                          updateGridBranch(branch.id, (current) =>
                                            current.kind === "transformer"
                                              ? { ...current, [field]: Number(event.target.value) }
                                              : current,
                                          )
                                        }
                                      />
                                      <b>{unit}</b>
                                    </div>
                                  </label>
                                ))}
                              </div>
                            )}
                          </article>
                        ))}
                      </div>
                    </div>

                    {gridNetworkIssues.length > 0 ? (
                      <div className="grid-network-issues" role="alert">
                        {gridNetworkIssues.map((issue) => (
                          <p key={issue.id}>{issue.message}</p>
                        ))}
                      </div>
                    ) : (
                      <div className="system-status-banner margin-good">
                        Topologia radial válida · {gridNetwork.buses.length} barras · {gridNetwork.branches.length} ramos · terminal alocado em {gridNetwork.terminalAllocations.length} barra(s).
                      </div>
                    )}
                    <button
                      type="button"
                      className="ghost-button"
                      onClick={() => {
                        if (window.confirm("Restaurar a rede radial de referência 13,8 kV / 380 V?")) {
                          setConfiguration((current) => ({
                            ...current,
                            gridNetwork: { ...createDefaultGridNetwork(), enabled: true },
                          }));
                        }
                      }}
                    >
                      Restaurar topologia de referência
                    </button>
                  </>
                ) : (
                  <p className="grid-network-disabled-copy">
                    Com o modelo desativado, a simulação mantém o transformador e a perda CA agregada configurados em Perdas.
                  </p>
                )}
              </div>
            </section>

            <section className="panel system-section">
              <header className="system-section-heading">
                <span>06</span>
                <div>
                  <h2>Janela elétrica calculada</h2>
                  <p>
                    Verificação preliminar com coeficientes de temperatura do
                    módulo selecionado.
                  </p>
                </div>
              </header>

              <div className="electrical-table" role="table" aria-label="Janela elétrica">
                <div className="electrical-table-head" role="row">
                  <span>PARÂMETRO</span>
                  <span>CALCULADO</span>
                  <span>LIMITE DO INVERSOR</span>
                  <span>MARGEM</span>
                </div>
                <div className="electrical-table-row" role="row">
                  <span><strong>Voc da string a frio</strong><small>{configuration.minimumAmbientTemperatureC} °C</small></span>
                  <b>{formatNumber(calculation.stringVocColdV, 0)} V</b>
                  <span>≤ {effectiveMaximumVoltage} V</span>
                  <span className={voltageMargin >= 0 ? "margin-good" : "margin-error"}>
                    {voltageMargin >= 0 ? "+" : ""}
                    {formatNumber(voltageMargin, 0)} V
                  </span>
                </div>
                <div className="electrical-table-row" role="row">
                  <span><strong>Vmp da string a quente</strong><small>{configuration.maximumCellTemperatureC} °C</small></span>
                  <b>{formatNumber(calculation.stringVmpHotV, 0)} V</b>
                  <span>≥ {inverter.mpptMinVoltageV} V</span>
                  <span className={calculation.stringVmpHotV >= inverter.mpptMinVoltageV ? "margin-good" : "margin-error"}>
                    {formatNumber(calculation.stringVmpHotV - inverter.mpptMinVoltageV, 0)} V
                  </span>
                </div>
                <div className="electrical-table-row" role="row">
                  <span><strong>Vmp da string a frio</strong><small>{configuration.minimumCellOperatingTemperatureC} °C da célula</small></span>
                  <b>{formatNumber(calculation.stringVmpColdV, 0)} V</b>
                  <span>≤ {inverter.mpptMaxVoltageV} V</span>
                  <span className={calculation.stringVmpColdV <= inverter.mpptMaxVoltageV ? "margin-good" : "margin-error"}>
                    {formatNumber(inverter.mpptMaxVoltageV - calculation.stringVmpColdV, 0)} V
                  </span>
                </div>
                <div className="electrical-table-row" role="row">
                  <span><strong>Corrente por MPPT</strong><small>Pior distribuição</small></span>
                  <b>{formatNumber(calculation.operatingCurrentPerMpptA, 1)} A</b>
                  <span>≤ {formatNumber(effectiveMaxInputCurrentPerMpptA, 1)} A</span>
                  <span className={currentMargin >= 0 ? "margin-good" : "margin-error"}>
                    {formatNumber(currentMargin, 1)} A
                  </span>
                </div>
                <div className="electrical-table-row" role="row">
                  <span><strong>Isc de projeto por MPPT</strong><small>Fator {formatNumber(configuration.shortCircuitSafetyFactor, 2)}×</small></span>
                  <b>{formatNumber(calculation.shortCircuitCurrentPerMpptA, 1)} A</b>
                  <span>≤ {inverter.maxShortCircuitCurrentPerMpptA} A</span>
                  <span className={shortCircuitMargin >= 0 ? "margin-good" : "margin-error"}>
                    {formatNumber(shortCircuitMargin, 1)} A
                  </span>
                </div>
              </div>
            </section>

            <section className="panel system-section">
              <header className="system-section-heading">
                <span>07</span>
                <div>
                  <h2>Diagrama Unifilar</h2>
                  <p>Esquema elétrico resumido do sistema projetado.</p>
                </div>
              </header>
              <div style={{ display: "flex", justifyContent: "center", padding: "1rem", overflowX: "auto" }}>
                <UnifilarDiagram configuration={configuration} width={650} height={200} />
              </div>
            </section>

          </div>

          <aside className="system-side-column">
            <section className="panel validation-panel">
              <header>
                <div>
                  <span className="eyebrow">DIAGNÓSTICO EM TEMPO REAL</span>
                  <h2>Validações</h2>
                </div>
                <span className={hasBlockingErrors ? "validation-score score-error" : "validation-score score-ok"}>
                  {hasBlockingErrors ? "Revisar" : "Apto"}
                </span>
              </header>

              <div className="validation-counts">
                <div className="count-error"><strong>{errorCount}</strong><small>Erros</small></div>
                <div className="count-warning"><strong>{warningCount}</strong><small>Avisos</small></div>
                <div className="count-ok"><strong>{okCount}</strong><small>Adequados</small></div>
              </div>

              <div className="validation-list">
                {validations.map((validation) => (
                  <article
                    className={"validation-item validation-" + validation.severity}
                    key={validation.id}
                  >
                    <span className="validation-icon" aria-hidden="true">
                      {validation.severity === "error"
                        ? "×"
                        : validation.severity === "warning"
                          ? "!"
                          : "✓"}
                    </span>
                    <div>
                      <small>{severityLabel(validation.severity)}</small>
                      <strong>{validation.title}</strong>
                      <p>{validation.detail}</p>
                    </div>
                  </article>
                ))}
              </div>

              <footer className="validation-note">
                <span aria-hidden="true">i</span>
                <p>
                  Esta etapa verifica compatibilidade elétrica. Perdas por
                  clipping, temperatura e eficiência serão quantificadas no
                  motor horário.
                </p>
              </footer>
            </section>
          </aside>
        </div>
      </div>
    </>
  );
}
