"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  buildLossCascade,
  buildTechnicalReport,
  normalizeReportSettings,
  type ReportProjectSnapshot,
  type ReportSettings,
  type ReportSubarraySummary,
  type TechnicalReport,
} from "./report";
import { BRAZILIAN_ICMS_REFERENCE_DATE } from "./brazilian-icms";
import {
  buildReportNumber,
  formatWorkspaceCurrency,
  formatWorkspaceNumber,
  getActiveLocale,
  type WorkspaceSettings,
} from "./workspace-settings";
import { UnifilarDiagram } from "./unifilar-diagram";
import { generateUnifilarDxf } from "./unifilar-dxf";
import { BRAZILIAN_GROUP_A_REGULATION_VERSION } from "./brazilian-regulation";

export type ReportStudioProject = Omit<
  Partial<ReportProjectSnapshot>,
  "id" | "name" | "schemaVersion"
> & {
  id: string;
  name: string;
  reportSettings?: ReportSettings;
  reportComparisonProjectId?: string;
};

type ReportStudioProps = {
  project: ReportStudioProject;
  /** Marca, padrões e formato do espaço de trabalho. */
  workspaceSettings: WorkspaceSettings;
  comparisonCandidates: ReportStudioProject[];
  onBack: () => void;
  onReviewSimulation: () => void;
  onSave: (settings: ReportSettings, comparisonProjectId?: string) => void;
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
];

const REPORT_PAGE_COUNT = 8;

const INVERTER_POWER_MODEL_LABELS: Record<string, string> = {
  sandia:
    "Coeficientes Sandia do CEC, com dependência explícita da tensão CC",
  "voltage-efficiency-curves":
    "Curvas OND por tensão CC, com interpolação parabólica pela tensão de operação",
  "efficiency-curve": "Curva de eficiência única do OND",
  "nominal-polynomial": "Polinômio nominal (sem curva importada)",
};

/*
 * Os formatadores leem a configuração ATIVA do espaço de trabalho.
 *
 * Eram `pt-BR` cravado. São funções soltas de módulo, chamadas em dezenas de
 * pontos dentro das páginas; `getActiveLocale` lê o cache global em vez de
 * receber a configuração por parâmetro em todas elas.
 */
function formatNumber(value: number | null | undefined, digits?: number) {
  return formatWorkspaceNumber(value, getActiveLocale(), digits);
}

function formatEnergy(value: number | null | undefined) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "-";
  if (Math.abs(value) >= 1_000_000) return `${formatNumber(value / 1_000_000, 2)} GWh`;
  if (Math.abs(value) >= 1000) return `${formatNumber(value / 1000, 2)} MWh`;
  return `${formatNumber(value, 1)} kWh`;
}

function formatPercent(value: number | null | undefined, digits = 1) {
  return value === null || value === undefined || !Number.isFinite(value)
    ? "-"
    : `${formatNumber(value, digits)}%`;
}

function formatDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value || "-";
  return new Date(`${value}T12:00:00`).toLocaleDateString("pt-BR");
}

function gridAccessStatusLabel(status: "ready" | "attention" | "blocked") {
  if (status === "ready") return "Pronto";
  if (status === "attention") return "Conferir";
  return "Bloqueado";
}

function gridAccessOverallLabel(
  status: TechnicalReport["gridAccess"]["overallStatus"],
) {
  if (status === "ready-for-utility-review") return "Pronto para revisão da distribuidora";
  if (status === "attention") return "Documentação exige conferência";
  return "Pacote ainda bloqueado";
}

function fieldOrientationLabel(field: ReportSubarraySummary) {
  if (field.orientation.kind === "fixed") {
    return `Fixo · ${formatNumber(field.orientation.tiltDeg, 1)}° / az. ${formatNumber(field.orientation.azimuthDeg, 1)}°`;
  }
  if (field.orientation.kind === "single-axis") {
    return `Tracker 1 eixo · eixo ${formatNumber(field.orientation.axisTiltDeg, 1)}° / az. ${formatNumber(field.orientation.axisAzimuthDeg, 1)}°`;
  }
  return `Tracker 2 eixos · tilt ${formatNumber(field.orientation.minTiltDeg, 0)}°–${formatNumber(field.orientation.maxTiltDeg, 0)}° / az. ${formatNumber(field.orientation.minAzimuthDeg, 0)}°–${formatNumber(field.orientation.maxAzimuthDeg, 0)}°`;
}

function fieldTrackerRange(field: ReportSubarraySummary) {
  if (field.orientation.kind === "fixed") return null;
  if (field.orientation.kind === "dual-axis") {
    return field.minimumTrackerRotationDeg === null || field.maximumTrackerRotationDeg === null
      ? `tilt ${formatNumber(field.orientation.minTiltDeg, 0)}° a ${formatNumber(field.orientation.maxTiltDeg, 0)}°`
      : `tilt observado ${formatNumber(field.minimumTrackerRotationDeg, 1)}° a ${formatNumber(field.maximumTrackerRotationDeg, 1)}°`;
  }
  const configured = `${formatNumber(field.orientation.minRotationDeg, 0)}° a ${formatNumber(field.orientation.maxRotationDeg, 0)}°`;
  if (
    field.minimumTrackerRotationDeg === null ||
    field.maximumTrackerRotationDeg === null
  ) {
    return `limites ${configured}`;
  }
  return `operação ${formatNumber(field.minimumTrackerRotationDeg, 1)}° a ${formatNumber(field.maximumTrackerRotationDeg, 1)}°`;
}

function fallbackReportNumber(projectId: string) {
  return `PVBR-${projectId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 16).toUpperCase()}`;
}

function ReportPage({
  report,
  page,
  titleId,
  pageRef,
  brand,
  children,
}: {
  report: TechnicalReport;
  page: number;
  titleId: string;
  pageRef: (node: HTMLElement | null) => void;
  brand: WorkspaceSettings["brand"];
  children: ReactNode;
}) {
  return (
    <div className="report-page-stage">
      <article
        aria-labelledby={titleId}
        className={`report-sheet report-page-${page}`}
        data-report-page={page}
        ref={pageRef}
      >
        <header className="report-page-header">
          <div className="report-brand">
            {brand.logoDataUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={brand.logoDataUrl} alt="" className="report-brand-logo" />
            ) : null}
            <div>
              <strong>{brand.companyName}</strong>
              <span>{report.classification.label}</span>
            </div>
          </div>
          <div>
            <strong>{report.settings.reportNumber}</strong>
            <span>Revisão {report.settings.revision} · {formatDate(report.settings.issueDate)}</span>
          </div>
        </header>
        <div className="report-page-body">{children}</div>
        <footer className="report-page-footer">
          <code>{report.reproducibility.fingerprint}</code>
          {brand.documentFooter ? (
            <span className="report-footer-brand">{brand.documentFooter}</span>
          ) : null}
          <span>Página {page} de {REPORT_PAGE_COUNT}</span>
        </footer>
      </article>
    </div>
  );
}

function CoverPage({ report }: { report: TechnicalReport }) {
  const { project, settings, summary } = report;
  const location = project.location;
  const nearSceneApplies = Boolean(
    summary?.nearShadingSceneApplicable,
  );
  const executiveSummary =
    settings.executiveSummary ||
    `Este estudo estima a produção anual do sistema fotovoltaico ${project.variant}, com base em ${project.simulation?.recordCount.toLocaleString("pt-BR") ?? "8.760"} passos de ${project.simulation?.intervalMinutes ?? 60} minutos e nas premissas registradas neste documento.`;

  return (
    <>
      <section className="report-cover-heading">
        <span className="eyebrow">RESUMO EXECUTIVO</span>
        <h1 id="report-page-1-title">{settings.title}</h1>
        <p>{project.name} · {project.client}</p>
      </section>
      <dl className="report-meta-grid">
        <div><dt>Projeto</dt><dd>{project.name}</dd></div>
        <div><dt>Variante</dt><dd>{project.variant}</dd></div>
        <div><dt>Cliente</dt><dd>{project.client}</dd></div>
        <div><dt>Local</dt><dd>{location ? `${location.city}, ${location.state}` : "Não informado"}</dd></div>
        <div><dt>Preparado por</dt><dd>{settings.preparedBy || "Não informado"}{settings.company ? ` · ${settings.company}` : ""}</dd></div>
        <div><dt>Revisado por</dt><dd>{settings.reviewedBy || "Não informado"}</dd></div>
      </dl>
      <section className="report-kpi-grid" aria-label="Indicadores principais">
        <article className="report-kpi report-kpi-primary"><span>Geração FV anual</span><strong>{formatNumber(summary?.annualEnergyMwh, 2)} MWh</strong><small>Saída AC positiva no ponto de conexão</small></article>
        <article className="report-kpi"><span>Produtividade específica</span><strong>{formatNumber(summary?.specificYieldKwhKwp, 0)}</strong><small>kWh/kWp</small></article>
        <article className="report-kpi"><span>Performance Ratio</span><strong>{formatPercent(summary?.performanceRatioPercent)}</strong><small>Desempenho global</small></article>
        {(summary?.annualConsumptionKwh ?? 0) > 0 ? (
          <article className="report-kpi"><span>Fração solar</span><strong>{formatPercent(summary?.solarFractionPercent)}</strong><small>Autoconsumo: {formatPercent(summary?.selfConsumptionPercent)}</small></article>
        ) : (
          <article className="report-kpi"><span>{settings.includeNearShading && nearSceneApplies ? "POA após cena próxima 2.5D" : "POA no plano"}</span><strong>{formatNumber(settings.includeNearShading && nearSceneApplies ? summary?.annualPoaAfterNearShadingKwhM2 : summary?.annualPoaKwhM2, 0)}</strong><small>kWh/m²</small></article>
        )}
      </section>
      <section className="report-section report-section-soft">
        <h2 className="report-section-title">Síntese do estudo</h2>
        <p>{executiveSummary}</p>
      </section>
      <div className="report-status-line">
        <strong>{report.validation.isReady ? "Resultado atual e rastreável" : "Documento bloqueado · resultado desatualizado"}</strong>
        <small>{project.simulation?.recordCount.toLocaleString("pt-BR") ?? "-"} passos · {project.simulation?.intervalMinutes ?? 60} min · {project.simulation?.modelVersion ?? "-"}</small>
      </div>
      <aside className="report-disclaimer">{report.classification.disclaimer}</aside>
    </>
  );
}

function AssumptionsPage({ report }: { report: TechnicalReport }) {
  const { project, summary } = report;
  const climate = project.climate;
  const location = project.location;
  const system = project.system;
  const configuration = project.simulationConfiguration;
  const result = project.simulation;

  return (
    <>
      <h2 id="report-page-2-title">Premissas e configuração</h2>
      <section className="report-section">
        <h3>Local e série climática</h3>
        <dl className="report-definition-grid">
          <div><dt>Local</dt><dd>{location ? `${location.city}, ${location.state}` : "-"}</dd></div>
          <div><dt>Coordenadas WGS84</dt><dd>{location ? `${formatNumber(location.latitude, 5)}°, ${formatNumber(location.longitude, 5)}°` : "-"}</dd></div>
          <div><dt>Altitude</dt><dd>{location?.altitudeM === null || location?.altitudeM === undefined ? "Não informada" : `${formatNumber(location.altitudeM, 0)} m`}</dd></div>
          <div><dt>Fonte</dt><dd>{climate?.label ?? "-"}</dd></div>
          <div><dt>Ano / padrão temporal</dt><dd>{climate?.year ?? "-"} · {climate?.timeStandard ?? result?.climateTimeStandard ?? "civil"}</dd></div>
          <div><dt>Série / GHI</dt><dd>{climate?.recordCount?.toLocaleString("pt-BR") ?? result?.recordCount.toLocaleString("pt-BR") ?? "-"} passos × {climate?.intervalMinutes ?? result?.intervalMinutes ?? 60} min · {formatNumber(summary?.annualGhiKwhM2, 0)} kWh/m²</dd></div>
        </dl>
      </section>
      <section className="report-section">
        <h3>Arranjo elétrico</h3>
        <dl className="report-definition-grid">
          <div><dt>Módulo</dt><dd>{summary?.module ?? "-"}</dd></div>
          <div><dt>Quantidade</dt><dd>{summary?.totalModules.toLocaleString("pt-BR") ?? "-"} módulos</dd></div>
          <div><dt>Strings</dt><dd>{system ? `${system.totalStrings} × ${system.modulesPerString} módulos` : "-"}</dd></div>
          <div><dt>Potência DC</dt><dd>{formatNumber(summary?.dcPowerKwp, 2)} kWp</dd></div>
          <div><dt>Inversor</dt><dd>{summary?.inverter ?? "-"}</dd></div>
          <div><dt>Potência AC / razão</dt><dd>{formatNumber(summary?.acPowerKw, 1)} kW · {formatNumber(summary?.dcAcRatio, 2)}</dd></div>
          <div><dt>Limite aparente / pico Q</dt><dd>{formatNumber(summary?.apparentPowerKva, 1)} kVA · {formatNumber(summary?.peakReactivePowerKvar, 1)} kvar</dd></div>
          <div><dt>Energia reativa / FP mínimo</dt><dd>{formatNumber(summary?.annualReactiveEnergyKvarh, 0)} kvarh · {formatNumber(summary?.minimumOperatingPowerFactor, 3)}</dd></div>
          <div><dt>Controle reativo</dt><dd>{project.system?.reactivePowerMode === "power-factor-curve" ? `cos phi(P) · ${project.system.powerFactorCurve?.length ?? 0} pontos` : project.system?.reactivePowerMode === "voltage-reactive-droop" ? "Q(U)" : project.system?.reactivePowerMode === "fixed-reactive-power" ? "Q fixo" : "Fator de potencia fixo"}</dd></div>
          <div><dt>Corte por reserva reativa</dt><dd>{formatEnergy(summary?.reactivePowerCurtailmentKwh)}</dd></div>
          {system?.gridNetwork?.enabled ? (
            <>
              <div><dt>Rede coletora</dt><dd>{system.gridNetwork.buses.length} barras · {system.gridNetwork.branches.length} ramos</dd></div>
              <div><dt>Perda anual MT/AT</dt><dd>{formatEnergy(summary?.annualGridNetworkLossKwh)}</dd></div>
              <div><dt>Faixa de tensão calculada</dt><dd>{formatNumber(summary?.minimumGridBusVoltagePu, 3)} - {formatNumber(summary?.maximumGridBusVoltagePu, 3)} pu</dd></div>
              <div><dt>Carregamento máximo</dt><dd>{formatPercent(summary?.maximumGridBranchLoadingPercent)}</dd></div>
            </>
          ) : null}
          {(summary?.annualInverterAuxiliaryConsumptionKwh ?? 0) > 0 ? (
            <div><dt>Autoconsumo dos inversores</dt><dd>{formatEnergy(summary?.annualInverterAuxiliaryConsumptionKwh)}</dd></div>
          ) : null}
        </dl>
        {configuration && configuration.batteryCapacityKwh > 0 && (
          <>
            <h4 style={{ marginTop: "1.5rem", fontSize: "0.875rem", textTransform: "uppercase", letterSpacing: "0.05em", color: "#666" }}>Armazenamento (Baterias)</h4>
            <dl className="report-definition-grid" style={{ marginTop: "0.5rem" }}>
              <div><dt>Capacidade Útil</dt><dd>{formatNumber(configuration.batteryCapacityKwh, 1)} kWh</dd></div>
              <div><dt>Potência de Carga Máxima</dt><dd>{formatNumber(configuration.batteryMaxChargeKw, 1)} kW</dd></div>
              <div><dt>Eficiência de ciclo</dt><dd>{formatPercent(configuration.batteryEfficiencyPercent)}</dd></div>
              <div><dt>Estado inicial</dt><dd>{formatPercent(configuration.batteryInitialStateOfChargePercent)}</dd></div>
              <div><dt>Janela de SOC</dt><dd>{formatPercent(configuration.batteryMinimumStateOfChargePercent)} - {formatPercent(configuration.batteryMaximumStateOfChargePercent)}</dd></div>
              <div><dt>SOH / capacidade útil</dt><dd>{formatPercent(summary?.batteryStateOfHealthPercent)} · {formatNumber(summary?.batteryUsableWindowKwh, 1)} kWh</dd></div>
              <div><dt>Ciclos equivalentes</dt><dd>{formatNumber(summary?.annualBatteryEquivalentFullCycles, 1)} EFC/ano</dd></div>
              <div><dt>Estratégia de Despacho</dt><dd>{configuration.batteryDispatchStrategy === "tou" ? "Time-of-Use" : configuration.batteryDispatchStrategy === "peak-shaving" ? "Corte de Pico" : "Autoconsumo"}</dd></div>
            </dl>
          </>
        )}
        {system && (
          <div style={{ marginTop: "1rem", display: "flex", justifyContent: "center" }}>
            <UnifilarDiagram configuration={system} width={650} height={200} />
          </div>
        )}
      </section>
    </>
  );
}

function FieldsPage({ report }: { report: TechnicalReport }) {
  const summary = report.summary;
  const configuration = report.project.simulationConfiguration;
  const scene = report.project.sceneConfiguration;
  const result = report.project.simulation;
  const includeNearShading = report.settings.includeNearShading;
  const nearSceneApplies = Boolean(summary?.nearShadingSceneApplicable);

  return (
    <>
      <h2 id="report-page-3-title">Campos FV e resultados por subarranjo</h2>
      <section className="report-section">
        <dl className="report-definition-grid">
          <div><dt>Total de campos</dt><dd>{summary?.fieldCount ?? report.subarrays.length}</dd></div>
          <div><dt>Estrutura fixa</dt><dd>{summary?.fixedFieldCount ?? "-"}</dd></div>
          <div><dt>Tracker 1 eixo</dt><dd>{summary ? summary.trackerFieldCount - summary.dualAxisFieldCount : "-"}</dd></div>
          <div><dt>Tracker 2 eixos</dt><dd>{summary?.dualAxisFieldCount ?? "-"}</dd></div>
          <div><dt>Campos bifaciais</dt><dd>{summary?.bifacialFieldCount ?? "-"}</dd></div>
        </dl>
      </section>
      {report.subarrays.length ? (
        <div className="report-data-table-wrap">
          <table className="report-data-table report-field-table">
            <caption>Configuração e métricas anuais registradas por campo</caption>
            <thead>
              <tr>
                <th scope="col">Campo</th>
                <th scope="col">Estrutura / geometria</th>
                <th scope="col">Arranjo</th>
                <th scope="col">AC pré-perdas*</th>
                <th scope="col">POA frente / traseira</th>
                <th scope="col">Bifacial</th>
              </tr>
            </thead>
            <tbody>
              {report.subarrays.map((field) => {
                const rows = field.orientation.rows;
                const gcr = rows.pitchM > 0
                  ? (rows.collectorWidthM / rows.pitchM) * 100
                  : null;
                const trackerRange = fieldTrackerRange(field);
                return (
                  <tr key={field.id}>
                    <th scope="row">
                      {field.label}
                      <small>{field.id}</small>
                    </th>
                    <td>
                      {fieldOrientationLabel(field)}
                      <small>
                        {rows.rowCount} fileira(s) · GCR {formatPercent(gcr)}
                        {trackerRange ? ` · ${trackerRange}` : ""}
                        {field.orientation.kind === "single-axis" ? ` · Stow (Noite: ${field.orientation.nightStowAngleDeg}°, Vento: ${field.orientation.windStowAngleDeg}°@${field.orientation.windStowSpeedMs}m/s; aplicado ${formatNumber(field.trackerNightStowHours, 0)} h / ${formatNumber(field.trackerWindStowHours, 0)} h)` : field.orientation.kind === "dual-axis" ? ` · Stow 2D (Noite: ${field.orientation.nightStowTiltDeg}°/${field.orientation.nightStowAzimuthDeg}°, Vento: ${field.orientation.windStowTiltDeg}°/${field.orientation.windStowAzimuthDeg}° @ ${field.orientation.windStowSpeedMs}m/s; aplicado ${formatNumber(field.trackerNightStowHours, 0)} h / ${formatNumber(field.trackerWindStowHours, 0)} h)` : ""}
                      </small>
                    </td>
                    <td>
                      {field.totalStrings} string(s) · {field.inverterCount} inv.
                      <small>{formatNumber(field.totalModules, 0)} módulos · {formatNumber(field.dcPowerKwp, 2)} kWp / {formatNumber(field.acPowerKw, 1)} kWac</small>
                    </td>
                    <td>
                      {formatEnergy(field.annualAcEnergyBeforePlantLossesKwh)}
                      <small>{formatNumber(field.specificYieldBeforePlantLossesKwhKwp, 0)} kWh/kWp · ML {formatNumber(field.moduleLayoutHoursApplied, 0)} h</small>
                      <small>Mismatch série/paralelo {formatEnergy(field.moduleLayoutSeriesMismatchLossKwh)} / {formatEnergy(field.moduleLayoutParallelMismatchLossKwh)}</small>
                    </td>
                    <td>
                      {formatNumber(field.annualFrontPoaKwhM2, 0)} / {formatNumber(field.annualRearPoaKwhM2, 0)} kWh/m²
                    </td>
                    <td>
                      {field.bifacial.enabled ? `Sim · fator ${formatNumber(field.bifacial.bifacialityFactor, 2)}` : "Não"}
                      <small>
                        {field.bifacial.enabled ? `ganho DC ${formatEnergy(field.annualBifacialDcGainKwh)}` : "sem contribuição traseira"}
                        {field.bifacial.enabled ? ` · Sujidade Tras. ${field.bifacial.rearSoilingPercent}% · IAM Tras. ${field.bifacial.rearIamB0}` : ""}
                      </small>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="report-empty-state">
          Este resultado não registra campos FV. Revise a planta e simule novamente.
        </div>
      )}
      <section className="report-section report-section-soft">
        <h3>Base das métricas por campo</h3>
        <p>* Energia e yield por subarranjo são medidos na saída AC antes das perdas comuns da usina. Perdas de transformação, indisponibilidade, auxiliares e limite de exportação aparecem apenas no balanço global.</p>
      </section>
      <div className="report-two-column">
        <section className="report-section">
          <h3>Campos e modelos comuns</h3>
          <dl className="report-definition-grid">
            <div><dt>Campos FV</dt><dd>{summary ? `${summary.fieldCount} total` : "-"}</dd></div>
            <div><dt>Estruturas</dt><dd>{summary ? `${summary.fixedFieldCount} fixo(s) · ${summary.trackerFieldCount - summary.dualAxisFieldCount} tracker(s) 1E · ${summary.dualAxisFieldCount} tracker(s) 2E` : "-"}</dd></div>
            <div><dt>Bifacialidade</dt><dd>{summary ? `${summary.bifacialFieldCount} campo(s)` : "-"}</dd></div>
            <div><dt>Transposição</dt><dd>{report.reproducibility.transpositionModelLabel ?? "-"}</dd></div>
            <div><dt>Albedo</dt><dd>{formatNumber((configuration?.albedo ?? 0) * 100, 1)}%</dd></div>
            <div><dt>IAM b0</dt><dd>{formatNumber(configuration?.iamB0, 3)}</dd></div>
            <div><dt>Modelo térmico</dt><dd>Faiman U0 {formatNumber(configuration?.thermalU0Wm2K, 1)}</dd></div>
            <div><dt>Disponibilidade</dt><dd>{formatPercent(configuration?.availabilityLossPercent)}</dd></div>
          </dl>
        </section>
        <section className="report-section">
          <h3>Horizonte e cena próxima</h3>
          <dl className="report-definition-grid">
            <div><dt>Horizonte</dt><dd>{configuration?.horizonProfile.length ? `${configuration.horizonProfile.length} pontos` : "Livre"}</dd></div>
            <div><dt>Bloqueio distante</dt><dd>{formatNumber(result?.horizonBlockedHours, 1)} h-eq.</dd></div>
            <div><dt>Cena geométrica</dt><dd>{!nearSceneApplies ? "Limite excedido: máximo de 12 campos" : includeNearShading ? scene?.enabled ? `${scene.pvFields.length} campo(s) · ${scene.obstacles.length} objeto(s)` : `${scene?.pvFields.length ?? 0} campo(s) · sem obstáculos` : "Omitida"}</dd></div>
            <div><dt>Terreno</dt><dd>{scene?.terrain.kind === "triangulated" ? `${scene.terrain.vertices.length.toLocaleString("pt-BR")} vértices · ${scene.terrain.triangles.length.toLocaleString("pt-BR")} faces` : "Plano"}</dd></div>
            <div><dt>Malhas OBJ</dt><dd>{scene ? `${scene.obstacles.filter((obstacle) => obstacle.kind === "mesh").length} objeto(s)` : "-"}</dd></div>
            <div><dt>Bloqueio próximo</dt><dd>{nearSceneApplies && includeNearShading ? `${formatNumber(result?.nearShadingBlockedHours, 1)} h-eq.` : "Não aplicado"}</dd></div>
            <div><dt>Visão do céu</dt><dd>{nearSceneApplies && includeNearShading ? formatPercent((result?.nearShadingSkyViewFactor ?? 0) * 100) : "Não aplicada"}</dd></div>
            <div><dt>Efeito elétrico</dt><dd>{nearSceneApplies && includeNearShading ? formatEnergy(result?.nearShadingElectricalLossKwh) : "Não aplicado"}</dd></div>
            <div><dt>Module Layout</dt><dd>{result?.moduleLayoutModelVersion ?? "Não aplicado"}</dd></div>
            <div><dt>Origem da máscara</dt><dd>{result?.moduleLayoutMode === "automatic-2.5d" ? "Cena geométrica" : result?.moduleLayoutMode === "regular-rows" ? "Fileiras regulares" : result?.moduleLayoutMode === "hybrid" ? "Híbrida" : "-"}</dd></div>
            <div><dt>Horas com máscara</dt><dd>{result?.moduleLayoutModelVersion ? `${formatNumber(result.moduleLayoutHoursApplied, 0)} h` : "-"}</dd></div>
            <div><dt>Mismatch série</dt><dd>{result?.moduleLayoutModelVersion ? formatEnergy(result.annualModuleLayoutSeriesMismatchLossKwh) : "-"}</dd></div>
            <div><dt>Mismatch paralelo</dt><dd>{result?.moduleLayoutModelVersion ? formatEnergy(result.annualModuleLayoutParallelMismatchLossKwh) : "-"}</dd></div>
            <div><dt>Interconexao I2R</dt><dd>{result?.moduleLayoutModelVersion ? formatEnergy(result.annualModuleLayoutInterconnectLossKwh) : "-"}</dd></div>
          </dl>
        </section>
      </div>
    </>
  );
}

function ResultsPage({ report }: { report: TechnicalReport }) {
  const configuration = report.project.simulationConfiguration;
  const maximum = Math.max(1, ...report.monthly.map((month) => month.energyKwh));

  return (
    <>
      <h2 id="report-page-4-title">Produção mensal</h2>
      {report.monthly.length ? (
        <>
          {report.monthly.every((month) => month.energyKwh >= 0)
            ? <div className="report-month-bars" aria-hidden="true">
                {report.monthly.map((month, index) => (
                  <div className="report-month-bar" key={month.month}>
                    <i style={{ height: `${Math.max(2, (month.energyKwh / maximum) * 100)}%` }} />
                    <small>{MONTHS[index]}</small>
                  </div>
                ))}
              </div>
            : <div className="report-empty-state">O gráfico foi omitido porque há saldo líquido negativo em pelo menos um mês; consulte os valores assinados na tabela.</div>}
          <div className="report-data-table-wrap">
            <table className="report-data-table">
              <caption>Balanço mensal da variante-base</caption>
              <thead>
                <tr>
                  <th scope="col">Mês</th>
                  <th scope="col">GHI (kWh/m²)</th>
                  <th scope="col">POA efetiva (kWh/m²)</th>
                  <th scope="col">Geração AC</th>
                  {(report.summary?.annualConsumptionKwh ?? 0) > 0 ? <th scope="col">Consumo</th> : null}
                  {configuration?.batteryCapacityKwh ? <th scope="col">Carga Bat.</th> : null}
                  {configuration?.batteryCapacityKwh ? <th scope="col">Descarga Bat.</th> : null}
                  {configuration?.systemType === "off-grid" ? <th scope="col">Sobra</th> : <th scope="col">Exportação</th>}
                  {configuration?.systemType === "off-grid" ? <th scope="col">Déficit</th> : <th scope="col">Importação</th>}
                  <th scope="col">PR</th>
                </tr>
              </thead>
              <tbody>
                {report.monthly.map((month, index) => (
                  <tr key={month.month}>
                    <th scope="row">{MONTHS[index]}</th>
                    <td>{formatNumber(month.ghiKwhM2, 1)}</td>
                    <td>{formatNumber(month.effectivePoaKwhM2, 1)}</td>
                    <td>{formatEnergy(month.energyKwh)}</td>
                    {(report.summary?.annualConsumptionKwh ?? 0) > 0 ? <td>{formatEnergy(month.consumptionKwh)}</td> : null}
                    {configuration?.batteryCapacityKwh ? <td>{formatEnergy(month.batteryChargeKwh ?? 0)}</td> : null}
                    {configuration?.batteryCapacityKwh ? <td>{formatEnergy(month.batteryDischargeKwh ?? 0)}</td> : null}
                    {configuration?.systemType === "off-grid" ? <td>{formatEnergy(month.dumpedEnergyKwh ?? 0)}</td> : <td>{formatEnergy(month.exportKwh ?? month.energyKwh)}</td>}
                    {configuration?.systemType === "off-grid" ? <td>{formatEnergy(month.lossOfLoadKwh ?? 0)}</td> : <td>{formatEnergy(month.gridImportKwh)}</td>}
                    <td>{formatPercent(month.performanceRatioPercent)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : <div className="report-empty-state">A produção mensal foi omitida nas opções do relatório.</div>}
      {report.summary &&
      ((report.summary.annualConsumptionKwh ?? 0) > 0 ||
        (report.summary.annualWaterPumpedM3 ?? 0) > 0) ? (
        <section className="report-section report-section-soft">
          <h3>Balanço operacional anual</h3>
          <dl className="report-definition-grid">
            {(report.summary.annualConsumptionKwh ?? 0) > 0 ? <div><dt>Carga / atendida</dt><dd>{formatEnergy(report.summary.annualConsumptionKwh)} / {formatEnergy(report.summary.annualLoadServedKwh)}</dd></div> : null}
            {(report.summary.annualSelfConsumptionKwh ?? 0) > 0 ? <div><dt>FV consumida no local</dt><dd>{formatEnergy(report.summary.annualSelfConsumptionKwh)}</dd></div> : null}
            {(report.summary.annualBatteryChargeKwh ?? 0) > 0 ? <div><dt>Bateria carga / descarga</dt><dd>{formatEnergy(report.summary.annualBatteryChargeKwh)} / {formatEnergy(report.summary.annualBatteryDischargeKwh)}</dd></div> : null}
            {(report.summary.annualBatteryLossKwh ?? 0) > 0 ? <div><dt>Perdas da bateria</dt><dd>{formatEnergy(report.summary.annualBatteryLossKwh)}</dd></div> : null}
            {(report.summary.annualBatterySelfDischargeKwh ?? 0) > 0 ? <div><dt>Autodescarga</dt><dd>{formatEnergy(report.summary.annualBatterySelfDischargeKwh)}</dd></div> : null}
            {(report.summary.annualGeneratorEnergyKwh ?? 0) > 0 ? <div><dt>Gerador / combustível equivalente</dt><dd>{formatEnergy(report.summary.annualGeneratorEnergyKwh)} / {formatEnergy(report.summary.annualGeneratorFuelInputKwh)}</dd></div> : null}
            {(report.summary.annualGeneratorEnergyKwh ?? 0) > 0 ? <div><dt>Operação do gerador</dt><dd>{formatNumber(report.summary.generatorOperatingHours, 0)} h · {formatNumber(report.summary.generatorStartCount, 0)} partida(s) · sobra {formatEnergy(report.summary.annualGeneratorDumpedEnergyKwh)}</dd></div> : null}
            {(report.summary.annualLossOfLoadKwh ?? 0) > 0 ? <div><dt>Não suprida / LOLP</dt><dd>{formatEnergy(report.summary.annualLossOfLoadKwh)} · {formatNumber(report.summary.lossOfLoadHours, 0)} h · {formatPercent(report.summary.lossOfLoadProbabilityPercent)}</dd></div> : null}
            {(report.summary.annualWaterPumpedM3 ?? 0) > 0 ? <div><dt>Água bombeada / déficit</dt><dd>{formatNumber(report.summary.annualWaterPumpedM3, 1)} / {formatNumber(report.summary.annualWaterShortageM3, 1)} m³</dd></div> : null}
            {(report.summary.annualWaterPumpedM3 ?? 0) > 0 ? <div><dt>Bomba / nível de serviço</dt><dd>{formatEnergy(report.summary.annualPumpElectricalEnergyKwh)} · {formatNumber(report.summary.pumpOperatingHours, 0)} h · {formatPercent(report.summary.waterServiceLevelPercent)}</dd></div> : null}
            {(report.summary.annualWaterPumpedM3 ?? 0) > 0 ? <div><dt>Modelo hidráulico</dt><dd>{report.summary.pumpOperatingModel === "manufacturer-hq-efficiency" ? `Curva H-Q-eta · ${report.summary.pumpOperatingCurvePointCount ?? 0} pontos` : "Eficiência nominal / carga parcial"}</dd></div> : null}
            {(report.summary.annualWaterPumpedM3 ?? 0) > 0 ? <div><dt>Reservatório final</dt><dd>{formatNumber(report.summary.finalWaterTankVolumeM3, 1)} m³</dd></div> : null}
          </dl>
        </section>
      ) : null}
    </>
  );
}

/* O diagrama de perdas ocupa uma folha inteira, como no PVsyst. Não é escolha
   estética: medido na prévia, a cascata pede 731 px e a folha da produção mensal
   tinha 439 px livres. As duas juntas cortam 292 px, e `.report-sheet` é
   `overflow: hidden` — o corte sairia impresso sem avisar ninguém. O estúdio já
   trata transbordo como erro que bloqueia a emissão, e estava certo. */
function LossDiagramPage({ report }: { report: TechnicalReport }) {
  // A cascata é montada sobre a cadeia COMPLETA. Filtrar aqui abriria um buraco
  // no meio dela, e quem somasse os degraus não chegaria no rodapé.
  const cascade = buildLossCascade(
    report.losses,
    report.settings.includeNearShading
      ? undefined
      : { hiddenStepIds: (id) => id.includes("near-shading") },
  );
  const cascadeScale = Math.max(
    0.01,
    ...(cascade?.stages.flatMap((stage) =>
      stage.steps.map((step) => Math.abs(step.percentOfInput)),
    ) ?? []),
  );

  return (
    <>
      <h2 id="report-page-5-title">Diagrama anual de perdas</h2>
      {cascade ? (
        <>
          <div className="report-cascade">
            <div className="report-cascade-node report-cascade-head">
              <span className="report-cascade-node-label">{cascade.head.label}</span>
              <strong>{formatEnergy(cascade.head.energyKwh)}</strong>
              <small>100 %</small>
            </div>
            {cascade.stages.map((stage) => (
              <div className="report-cascade-stage" key={stage.stage}>
                <ol className="report-cascade-steps">
                  {stage.steps.map((step) => (
                    <li
                      key={step.id}
                      className={step.kind === "gain" ? "report-cascade-step report-cascade-step-gain" : "report-cascade-step"}
                    >
                      <span className="report-cascade-step-label">{step.label}</span>
                      <span className="report-cascade-track">
                        {step.energyKwh > 0 ? (
                          <i style={{ width: `${Math.max(0.6, (Math.abs(step.percentOfInput) / cascadeScale) * 100)}%` }} />
                        ) : null}
                      </span>
                      {/* Zero não tem direção. Sem esta guarda uma etapa inerte sai
                          assinada, e "Ganho bifacial efetivo −0,00 %" contradiz o
                          próprio nome da linha. */}
                      <strong>
                        {step.energyKwh > 0 ? (step.kind === "gain" ? "+" : "−") : null}
                        {formatPercent(step.percentOfInput, 2)}
                      </strong>
                      <small>{formatEnergy(step.energyKwh)}</small>
                    </li>
                  ))}
                </ol>
                <div className="report-cascade-node">
                  <span className="report-cascade-node-label">{stage.node.label}</span>
                  <strong>{formatEnergy(stage.node.energyKwh)}</strong>
                  <small>{formatPercent(stage.node.percentOfReference, 1)}</small>
                </div>
              </div>
            ))}
          </div>
          <p className="report-cascade-note">
            Cada degrau traz a fração da energia que <strong>entra naquele ponto</strong>,
            e não da referência: a mesma porcentagem vale menos energia quanto mais
            tarde incide. Os nós em destaque acumulam a descida e fecham na energia
            injetada na rede.
            {cascade.mergedStepCount > 0
              ? " As etapas que as opções do relatório escondem entram agrupadas, e não descartadas, para que a cadeia continue fechando."
              : null}
          </p>
        </>
      ) : (
        <div className="report-empty-state">
          O diagrama de perdas exige uma simulação com energia de referência positiva.
        </div>
      )}
    </>
  );
}

const ICMS_SOURCE_LABELS: Record<string, string> = {
  invoice: "Conferida na fatura",
  "reference-table": "Tabela de referência (a conferir)",
  manual: "Informada manualmente",
};

const BR_TAX_REGIME_LABELS: Record<string, string> = {
  "lucro-real": "Lucro Real",
  "lucro-presumido": "Lucro Presumido",
  "simples-nacional": "Simples Nacional",
  "pessoa-fisica": "Pessoa física",
};
const formatCurrency = (val: number) => formatWorkspaceCurrency(val, getActiveLocale());

function EconomicPage({ report }: { report: TechnicalReport }) {
  const econ = report.economic;

  if (!econ) {
    return (
      <>
        <h2 id="report-page-8-title">Análise Econômica</h2>
        <div className="report-empty-state">
          Os dados econômicos não foram configurados para este projeto.
        </div>
      </>
    );
  }

  const { configuration: config, p50, p75, p90, uncertainty } = econ;
  const { npv, irrPercent, paybackYears, lcoe, totalCapex, carbonBalance } = p50;
  const firstRegulatoryYear = p50.regulatoryYears[0];
  const hasGroupA = Boolean(
    config.scee?.consumerUnits.some((unit) => unit.tariffGroup === "A"),
  );
  const modalityLabel = config.scee
    ? {
        local: "Autoconsumo local",
        "remote-self-consumption": "Autoconsumo remoto",
        "shared-generation": "Geração compartilhada",
        "multiple-consumer-units": "Empreendimento com múltiplas UCs",
      }[config.scee.modality]
    : null;

  return (
    <>
      <h2 id="report-page-8-title">Análise Econômica (Estimativa)</h2>

      <section className="report-section">
        <h3>Indicadores Financeiros</h3>
        <table className="report-data-table">
          <thead>
            <tr>
              <th scope="col">Indicador</th>
              <th scope="col">Valor</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">CAPEX (Investimento Inicial)</th>
              <td>{formatCurrency(totalCapex ?? 0)}</td>
            </tr>
            <tr>
              <th scope="row">Valor Presente Líquido (VPL)</th>
              <td>{formatCurrency(npv)}</td>
            </tr>
            <tr>
              <th scope="row">Taxa Interna de Retorno (TIR)</th>
              <td>{irrPercent ? formatPercent(irrPercent) : 'N/A'}</td>
            </tr>
            <tr>
              <th scope="row">Payback Simples</th>
              <td>{paybackYears ? `${formatNumber(paybackYears, 1)} anos` : 'N/A'}</td>
            </tr>
            <tr>
              <th scope="row">LCOE (Custo Nivelado)</th>
              <td>{formatCurrency(lcoe)} / kWh</td>
            </tr>
          </tbody>
        </table>
      </section>

      {config.scee && firstRegulatoryYear ? (
        <section className="report-section">
          <h3>Compensação detalhada — SCEE</h3>
          <ul className="report-loss-list">
            <li><span>Modalidade</span><strong>{modalityLabel}</strong></li>
            <li><span>Distribuidora</span><strong>{config.scee.distributorId}</strong></li>
            <li><span>Unidades consumidoras</span><strong>{config.scee.consumerUnits.length}</strong></li>
            <li><span>Regra de alocação</span><strong>{config.scee.allocationMode === "percentage" ? "Percentual" : "Ordem de prioridade"}</strong></li>
            <li><span>Metodologia</span><strong>{p50.regulatoryLedger ? "Mensal · FIFO 60 meses" : "Anualizada"}</strong></li>
            <li><span>Versão regulatória</span><strong>{firstRegulatoryYear.regulationVersion}</strong></li>
            {hasGroupA ? <li><span>Faturamento Grupo A</span><strong>{BRAZILIAN_GROUP_A_REGULATION_VERSION}</strong></li> : null}
          </ul>
          <table className="report-data-table">
            <thead>
              <tr>
                <th scope="col">Ano P50</th>
                <th scope="col">Excedente</th>
                <th scope="col">Compensado</th>
                <th scope="col">Crédito final</th>
                <th scope="col">Crédito expirado</th>
                <th scope="col">Cobrança Fio B</th>
                <th scope="col">Benefício SCEE</th>
              </tr>
            </thead>
            <tbody>
              {p50.regulatoryYears
                .filter((year) => year.year <= 5 || year.year === config.analysisPeriodYears)
                .map((year) => (
                  <tr key={year.year}>
                    <th scope="row">{year.year}</th>
                    <td>{formatEnergy(year.exportedEnergyKwh)}</td>
                    <td>{formatEnergy(year.allocatedEnergyKwh)}</td>
                    <td>{formatEnergy(year.endingCreditsKwh)}</td>
                    <td>{formatEnergy(year.expiredCreditsKwh ?? 0)}</td>
                    <td>{formatCurrency(year.fioBChargeR$)}</td>
                    <td>{formatCurrency(year.annualBenefitR$)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
          {hasGroupA ? (
            <>
              <h4>Demanda faturada — Grupo A</h4>
              <table className="report-data-table">
                <thead>
                  <tr>
                    <th scope="col">Ano P50</th>
                    <th scope="col">Demanda regular</th>
                    <th scope="col">Ultrapassagem</th>
                    <th scope="col">Total de demanda</th>
                  </tr>
                </thead>
                <tbody>
                  {p50.regulatoryYears
                    .filter((year) => year.year <= 5 || year.year === config.analysisPeriodYears)
                    .map((year) => (
                      <tr key={year.year}>
                        <th scope="row">{year.year}</th>
                        <td>{formatCurrency(year.groupADemandChargeR$ ?? 0)}</td>
                        <td>{formatCurrency(year.groupADemandOverrunChargeR$ ?? 0)}</td>
                        <td>{formatCurrency(
                          (year.groupADemandChargeR$ ?? 0) +
                            (year.groupADemandOverrunChargeR$ ?? 0),
                        )}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </>
          ) : null}
          <small style={{display: 'block', marginTop: '0.5rem', color: 'var(--text-muted)'}}>
            {p50.regulatoryLedger
              ? `Livro-razão de ${p50.regulatoryLedger.periods.length} ciclos mensais, com lotes de crédito, baixa FIFO e expiração automática após 60 meses.`
              : "Cálculo anualizado: informe os excedentes mensais para habilitar a baixa FIFO exata."}
            {hasGroupA
              ? " A demanda e a ultrapassagem permanecem custos da fatura e não são somadas ao benefício do sistema fotovoltaico."
              : ""}
          </small>
        </section>
      ) : null}

      {config.scee?.icms ? (
        <section className="report-section">
          <h3>ICMS sobre a energia compensada</h3>
          <dl className="report-definition-grid">
            <div><dt>Estado</dt><dd>{config.scee.icms.state}</dd></div>
            <div><dt>Alíquota aplicada</dt><dd>{formatPercent(config.scee.icms.ratePercent, 2)}</dd></div>
            <div><dt>Origem da alíquota</dt><dd>{ICMS_SOURCE_LABELS[config.scee.icms.rateSource]}</dd></div>
            <div><dt>Base da tarifa</dt><dd>{config.scee.icms.basis === "tariff-includes-icms" ? "Tarifa final, com ICMS" : "Tarifa sem tributos"}</dd></div>
            <div><dt>Convênio ICMS 16/2015</dt><dd>{config.scee.icms.compensatedEnergyExempt ? "Energia compensada isenta" : "SEM isenção declarada"}</dd></div>
            <div><dt>ICMS sobre o Fio B</dt><dd>{config.scee.icms.appliesToFioB ? "Incide" : "Não incide"}</dd></div>
            {firstRegulatoryYear?.units?.[0]?.nonAvoidableIcmsRskWh !== undefined ? (
              <div><dt>Não evitado por kWh</dt><dd>{formatCurrency(firstRegulatoryYear.units[0].nonAvoidableIcmsRskWh ?? 0)}</dd></div>
            ) : null}
          </dl>
          <p className="report-cascade-note">
            O ICMS não incide sobre o lucro do projeto, e sim sobre a conta que ele
            deixa de pagar. Onde o estado isenta a energia compensada, a parcela
            entra inteira no benefício; onde não isenta, o imposto segue incidindo
            sobre o consumo bruto e o benefício encolhe.
          </p>
          {!config.scee.icms.compensatedEnergyExempt ||
          config.scee.icms.rateSource === "reference-table" ? (
            <ul className="report-tax-warnings">
              {!config.scee.icms.compensatedEnergyExempt ? (
                <li>
                  {config.scee.icms.state} está declarado SEM a isenção do Convênio ICMS
                  16/2015: o imposto segue incidindo sobre o consumo bruto e essa
                  parcela não é evitada pela compensação.
                </li>
              ) : null}
              {config.scee.icms.rateSource === "reference-table" ? (
                <li>
                  A alíquota veio da tabela de referência de {BRAZILIAN_ICMS_REFERENCE_DATE},
                  e não da fatura. Confirme a alíquota vigente antes de usar este
                  relatório para decidir.
                </li>
              ) : null}
            </ul>
          ) : null}
        </section>
      ) : null}

      {p50.brazilianTaxSummary ? (
        <section className="report-section">
          <h3>Regime tributário e depreciação</h3>
          <dl className="report-definition-grid">
            <div><dt>Regime</dt><dd>{BR_TAX_REGIME_LABELS[p50.brazilianTaxSummary.regime]}</dd></div>
            <div><dt>Modelo de contratação</dt><dd>{p50.brazilianTaxSummary.contractModel}</dd></div>
            <div><dt>Base monetária</dt><dd>{p50.brazilianTaxSummary.monetaryBasis === "real" ? "Real (moeda de hoje)" : "Nominal (com inflação)"}</dd></div>
            <div><dt>Depreciação no horizonte</dt><dd>{formatCurrency(p50.brazilianTaxSummary.totalDepreciationBrl)}</dd></div>
            <div><dt>Tributos sobre o lucro</dt><dd>{formatCurrency(p50.brazilianTaxSummary.totalProfitTaxBrl)}</dd></div>
            <div><dt>Tributos sobre faturamento</dt><dd>{formatCurrency(p50.brazilianTaxSummary.totalRevenueTaxBrl)}</dd></div>
            <div><dt>Carga tributária total</dt><dd>{formatCurrency(p50.brazilianTaxSummary.totalTaxBrl)}</dd></div>
            {p50.brazilianTaxSummary.unusedCarriedLossBrl > 0 ? (
              <div><dt>Prejuízo não compensado</dt><dd>{formatCurrency(p50.brazilianTaxSummary.unusedCarriedLossBrl)}</dd></div>
            ) : null}
            {p50.brazilianTaxSummary.financingComposition ? (
              <div><dt>Linha de financiamento</dt><dd>{p50.brazilianTaxSummary.financingComposition} = {formatPercent(p50.brazilianTaxSummary.financingAllInNominalRatePercent ?? 0, 2)} a.a.</dd></div>
            ) : null}
          </dl>
          <p className="report-cascade-note">
            <strong>{p50.brazilianTaxSummary.contractModel}:</strong>{" "}
            {p50.brazilianTaxSummary.contractRationale}
          </p>
          {p50.brazilianTaxSummary.warnings.length ? (
            <ul className="report-tax-warnings">
              {p50.brazilianTaxSummary.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          ) : null}
          <p className="report-cascade-note">
            Modelo {p50.brazilianTaxSummary.modelVersion}. A aritmética segue as
            alíquotas e prazos informados; enquadramento, atividade e valores
            aplicáveis são responsabilidade da contabilidade do projeto. Este
            documento não é orientação tributária.
          </p>
        </section>
      ) : null}

      <section className="report-section">
        <h3>Premissas adotadas</h3>
        <ul className="report-loss-list">
          <li>
            <span>Horizonte de análise</span>
            <strong>{config.analysisPeriodYears} anos</strong>
          </li>
          <li>
            <span>Taxa de Desconto (TMA)</span>
            <strong>{formatPercent(config.discountRatePercent)}</strong>
          </li>
          <li>
            <span>Tarifa inicial</span>
            <strong>{formatCurrency(config.energyTariff)} / kWh</strong>
          </li>
          <li>
            <span>Inflação Tarifária</span>
            <strong>{formatPercent(config.energyInflationPercent)} a.a.</strong>
          </li>
          <li>
            <span>OPEX Anual Inicial</span>
            <strong>{formatCurrency(config.opexAnnual)}</strong>
          </li>
          <li>
            <span>Inflação OPEX</span>
            <strong>{formatPercent(config.opexInflationPercent)} a.a.</strong>
          </li>
          <li>
            <span>Degradação da Usina</span>
            <strong>{formatPercent(config.annualDegradationPercent)} a.a.</strong>
          </li>
        </ul>
      </section>

      <section className="report-section">
        <h3>Cenários Estatísticos (Risco)</h3>
        <table className="report-data-table">
          <thead>
            <tr>
              <th scope="col">Cenário</th>
              <th scope="col">Energia ano 1</th>
              <th scope="col">VPL (R$)</th>
              <th scope="col">TIR</th>
              <th scope="col">LCOE (R$/kWh)</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">P50 (Média / Base)</th>
              <td>{formatEnergy(uncertainty.p50EnergyKwh)}</td>
              <td>{formatCurrency(p50.npv)}</td>
              <td>{p50.irrPercent ? formatPercent(p50.irrPercent) : 'N/A'}</td>
              <td>{formatCurrency(p50.lcoe)}</td>
            </tr>
            <tr>
              <th scope="row">P75 (Conservador)</th>
              <td>{formatEnergy(uncertainty.p75EnergyKwh)}</td>
              <td>{formatCurrency(p75.npv)}</td>
              <td>{p75.irrPercent ? formatPercent(p75.irrPercent) : 'N/A'}</td>
              <td>{formatCurrency(p75.lcoe)}</td>
            </tr>
            <tr>
              <th scope="row">P90 (Pessimista)</th>
              <td>{formatEnergy(uncertainty.p90EnergyKwh)}</td>
              <td>{formatCurrency(p90.npv)}</td>
              <td>{p90.irrPercent ? formatPercent(p90.irrPercent) : 'N/A'}</td>
              <td>{formatCurrency(p90.lcoe)}</td>
            </tr>
          </tbody>
        </table>
        <small style={{display: 'block', marginTop: '0.5rem', color: 'var(--text-muted)'}}>
          Incerteza-padrão combinada: {formatPercent(uncertainty.combinedStandardUncertaintyPercent, 2)}. {uncertainty.method === "empirical-climate-convolution" ? `A distribuição usa ${uncertainty.climateSampleCount} anos climáticos simulados e convolui as demais incertezas do orçamento. Evidência ${uncertainty.climateEvidenceFingerprint}.` : "O orçamento normal combina a variabilidade interanual informada, fonte climática, transposição, modelo FV, perdas, disponibilidade e correlações configuradas."}
        </small>
        {uncertainty.weatherOnlyP50EnergyKwh !== null && <small style={{display: 'block', marginTop: '0.25rem', color: 'var(--text-muted)'}}>Percentis somente do clima: P50 {formatEnergy(uncertainty.weatherOnlyP50EnergyKwh)}, P75 {formatEnergy(uncertainty.weatherOnlyP75EnergyKwh ?? 0)} e P90 {formatEnergy(uncertainty.weatherOnlyP90EnergyKwh ?? 0)}. Os valores da tabela também incluem as incertezas não climáticas.</small>}
      </section>

      <section className="report-section">
        <h3>Projeção de Fluxo de Caixa (P50) - Resumo</h3>
        <table className="report-data-table" style={{ fontSize: '0.85em' }}>
          <thead>
            <tr>
              <th scope="col">Ano</th>
              <th scope="col">Receita / Economia</th>
              <th scope="col">O&M / Despesas</th>
              <th scope="col">Fluxo Líquido</th>
              <th scope="col">Acumulado</th>
              <th scope="col">Fator energético</th>
            </tr>
          </thead>
          <tbody>
            {p50.cashFlows.filter(cf => cf.year <= 5 || cf.year === config.analysisPeriodYears || cf.year === 10 || cf.year === 15).map((cf) => (
              <tr key={cf.year}>
                <th scope="row">Ano {cf.year} {cf.year === config.analysisPeriodYears ? '(Fim)' : ''}</th>
                <td>{formatCurrency(cf.revenue)}</td>
                <td>{cf.year === 0 ? formatCurrency(cf.netCashFlow) : formatCurrency(-(cf.opex + cf.replacements))}</td>
                <td style={{ color: cf.netCashFlow < 0 ? 'var(--color-red)' : 'var(--color-green)' }}>{formatCurrency(cf.netCashFlow)}</td>
                <td style={{ fontWeight: 600, color: cf.cumulativeCashFlow < 0 ? 'var(--color-red)' : 'var(--color-green)' }}>{formatCurrency(cf.cumulativeCashFlow)}</td>
                <td>{cf.year === 0 ? '-' : formatPercent(cf.degradationFactor * cf.mismatchFactor * cf.availabilityFactor * 100, 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <small style={{display: 'block', marginTop: '0.5rem', color: 'var(--text-muted)'}}>
          * Exibindo apenas anos chave. O fluxo abrange {config.analysisPeriodYears} anos. Valores consideram impostos, O&M e as regras da Lei 14.300 (desconto TUSD Fio B sobre energia injetada).
        </small>
      </section>

      <section className="report-section">
        <h3>Balanço de Carbono e Impacto Ambiental</h3>
        <ul className="report-loss-list">
          <li>
            <span>Emissões brutas evitadas</span>
            <strong>{formatNumber(carbonBalance.grossAvoidedEmissionsKgCO2e, 0)} kg CO₂e</strong>
          </li>
          <li>
            <span>Emissões incorporadas do ciclo de vida</span>
            <strong>{formatNumber(carbonBalance.lifecycleEmissionsKgCO2e, 0)} kg CO₂e</strong>
          </li>
          <li>
            <span>Saldo líquido evitado</span>
            <strong>{formatNumber(carbonBalance.netAvoidedEmissionsKgCO2e, 0)} kg CO₂e</strong>
          </li>
          <li>
            <span>Payback de carbono</span>
            <strong>{carbonBalance.methodology === "lifecycle" && carbonBalance.carbonPaybackYears !== null ? `${formatNumber(carbonBalance.carbonPaybackYears, 1)} anos` : "Dados de ciclo de vida incompletos"}</strong>
          </li>
          <li>
            <span>Árvores Equivalentes</span>
            <strong>{formatNumber(carbonBalance.treesEquivalent, 0)} árvores</strong>
          </li>
          <li>
            <span>Veículos Retirados das Ruas</span>
            <strong>{formatNumber(carbonBalance.carsTakenOffRoad, 0)} carros</strong>
          </li>
        </ul>
      </section>

      <section className="report-section report-section-soft">
        <p>* Esta é uma projeção simplificada pré-viabilidade para fins estimativos. Não considera regimes tributários complexos ou regulamentações tarifárias dinâmicas na íntegra.</p>
      </section>
    </>
  );
}

function AuditPage({ report }: { report: TechnicalReport }) {
  const comparison = report.comparison;
  const metrics = comparison?.metrics;
  const shadowLosses = comparison?.losses.filter((loss) =>
    loss.id.includes("near-shading"),
  ) ?? [];
  const baselineShadowPercent = shadowLosses.reduce(
    (sum, loss) => sum + loss.baselinePercentOfReference,
    0,
  );
  const candidateShadowPercent = shadowLosses.reduce(
    (sum, loss) => sum + loss.candidatePercentOfReference,
    0,
  );
  const warnings = report.settings.includeWarnings
    ? report.validation.warnings.slice(0, 8)
    : [];

  return (
    <>
      <h2 id="report-page-6-title">Comparação e rastreabilidade</h2>
      {comparison && metrics ? (
        <section className="report-section">
          <table className="report-comparison-table">
            <caption>Variantes do mesmo estudo</caption>
            <thead><tr><th scope="col">Variante</th><th scope="col">kWp</th><th scope="col">MWh</th><th scope="col">kWh/kWp</th><th scope="col">PR</th><th scope="col">Sombra</th><th scope="col">Δ energia</th></tr></thead>
            <tbody>
              <tr className="report-base-row" aria-current="true">
                <th scope="row">{comparison.baseline.variant}</th>
                <td>{formatNumber(comparison.baseline.capacityKwp, 2)}</td>
                <td>{formatNumber(metrics.annualEnergyKwh.baseline / 1000, 2)}</td>
                <td>{formatNumber(metrics.specificYieldKwhKwp.baseline, 0)}</td>
                <td>{formatPercent(metrics.performanceRatioPercent.baseline)}</td>
                <td>{report.settings.includeNearShading ? formatPercent(baselineShadowPercent, 2) : "Omitido"}</td>
                <td>Referência</td>
              </tr>
              <tr>
                <th scope="row">{comparison.candidate.variant}</th>
                <td>{formatNumber(comparison.candidate.capacityKwp, 2)}</td>
                <td>{formatNumber(metrics.annualEnergyKwh.candidate / 1000, 2)}</td>
                <td>{formatNumber(metrics.specificYieldKwhKwp.candidate, 0)}</td>
                <td>{formatPercent(metrics.performanceRatioPercent.candidate)}</td>
                <td>{report.settings.includeNearShading ? formatPercent(candidateShadowPercent, 2) : "Omitido"}</td>
                <td>{metrics.annualEnergyKwh.delta >= 0 ? "+" : ""}{formatNumber(metrics.annualEnergyKwh.delta / 1000, 2)} MWh</td>
              </tr>
            </tbody>
          </table>
          <p>{comparison.compatibility.absoluteEnergyComparable ? "As variantes usam o mesmo local e a mesma série climática." : "A comparação absoluta não é equivalente; revise local e clima."}</p>
        </section>
      ) : <div className="report-empty-state">Nenhuma variante comparável incluída.</div>}
      <section className="report-section">
        <h3>Rastreabilidade da execução</h3>
        <dl className="report-trace">
          <div><dt>Motor energético</dt><dd>{report.reproducibility.simulationModelVersion ?? "-"}</dd></div>
          <div><dt>Modelo de transposição</dt><dd>{report.reproducibility.transpositionModelLabel ?? report.reproducibility.transpositionModel ?? "-"}</dd></div>
          <div><dt>Motor de transposição</dt><dd>{report.reproducibility.transpositionModelVersion ?? "-"}</dd></div>
          <div><dt>Ponto de operação</dt><dd>{report.reproducibility.operatingPointModelVersion ?? "Não aplicado (módulo sem curva I–V)"}</dd></div>
          <div><dt>Module Layout anual</dt><dd>{report.reproducibility.moduleLayoutModelVersion ?? "Não aplicado"}</dd></div>
          <div><dt>Origem do Module Layout</dt><dd>{report.reproducibility.moduleLayoutMode ?? "-"}</dd></div>
          <div><dt>Topologia do layout</dt><dd>{report.reproducibility.moduleLayoutTopologyFingerprint ?? "-"}</dd></div>
          <div><dt>Eficiência do inversor</dt><dd>{INVERTER_POWER_MODEL_LABELS[report.reproducibility.inverterPowerModel ?? ""] ?? "-"}</dd></div>
          {report.reproducibility.tmyComposition ? (
            <div>
              <dt>Composição do ano típico</dt>
              <dd>
                {report.reproducibility.tmyComposition.modelVersion}. Meses por
                ano de origem:{" "}
                {report.reproducibility.tmyComposition.monthlySourceYears
                  .map((year, index) => `${MONTHS[index]}/${year}`)
                  .join(", ")}
                .
                {report.reproducibility.tmyComposition.excludedYears.length > 0
                  ? ` Anos excluídos da distribuição: ${report.reproducibility.tmyComposition.excludedYears
                      .map((entry) => entry.year)
                      .join(", ")}.`
                  : ""}
              </dd>
            </div>
          ) : null}
          <div><dt>Motor do relatório</dt><dd>{report.reproducibility.reportEngineVersion}</dd></div>
          {report.engineering ? (
            <div>
              <dt>Laboratório de validação</dt>
              <dd>
                {report.engineering.publicParityCaseCount} caso(s) público(s) P0, dos quais {report.engineering.publicParityClaimEligibleCount} elegível(is) para alegação específica; {report.engineering.hourlyParityCount} diagnóstico(s) horário(s) em até {report.engineering.lastHourlyParityStageCount} estágio(s), {report.engineering.comparisonCount} reconciliação(ões) mensal(is), {report.engineering.sensitivityScenarioCount} cenário(s) de sensibilidade, {report.engineering.optimizationScenarioCount} cenário(s) de otimização multivariável, {report.engineering.multiYearCount} ano(s) físicos, PXX com {report.engineering.climatePxxSampleCount} ano(s) ({report.engineering.climatePxxEvidenceLevel ?? "não executado"}), {report.engineering.moduleLayoutCount} Module Layout e {report.engineering.protectionStudyCount} estudo(s) de proteção.
                {report.engineering.lastHourlyParityCoveragePercent !== null && <> Última cobertura: {formatNumber(report.engineering.lastHourlyParityCoveragePercent, 1)}% · veredito {report.engineering.lastHourlyParityVerdict ?? "não executado"}.</>}
                {report.engineering.lastPublicParityVerdict !== null && <> Último caso público: {report.engineering.lastPublicParityVerdict} · alegação {report.engineering.lastPublicParityClaimEligible ? "elegível somente para o caso" : "não autorizada"} · evidência <code>{report.engineering.lastPublicParityEvidenceFingerprint ?? "—"}</code>.</>}
                {report.engineering.climatePxxEvidenceFingerprint && <> Evidência climática: <code>{report.engineering.climatePxxEvidenceFingerprint}</code>.</>}
              </dd>
            </div>
          ) : null}
          <div><dt>Revisão do módulo</dt><dd><code>{report.reproducibility.moduleRevisionId ?? "catálogo embarcado"}</code></dd></div>
          <div><dt>Revisão do inversor</dt><dd><code>{report.reproducibility.inverterRevisionId ?? "catálogo embarcado"}</code></dd></div>
          <div><dt>Checksum climático</dt><dd><code>{report.reproducibility.climateChecksum ?? "-"}</code></dd></div>
          {report.reproducibility.climateQuality ? (
            <div><dt>QC climático</dt><dd>{report.reproducibility.climateQuality.evidenceLevel} · {report.reproducibility.climateQuality.standardVersion} · {report.reproducibility.climateQuality.flaggedRecordCount} registro(s) sinalizado(s)</dd></div>
          ) : (
            <div><dt>QC climático</dt><dd>Não registrado</dd></div>
          )}
          <div><dt>Fingerprint dos campos</dt><dd><code>{report.reproducibility.plantConfigurationFingerprint ?? "-"}</code></dd></div>
          <div><dt>Fingerprint da cena</dt><dd><code>{report.reproducibility.nearShadingSceneFingerprint ?? "-"}</code></dd></div>
          <div><dt>Modelo de terreno</dt><dd>{report.reproducibility.terrainModelVersion ?? "-"}</dd></div>
          <div><dt>Fingerprint do terreno</dt><dd><code>{report.reproducibility.terrainFingerprint ?? "-"}</code></dd></div>
          <div><dt>Rede radial MT/AT</dt><dd>{report.reproducibility.gridNetworkModelVersion ?? "Modelo agregado"}</dd></div>
          <div><dt>Fingerprint do relatório</dt><dd><code>{report.reproducibility.fingerprint}</code></dd></div>
          <div><dt>Fingerprint da simulação</dt><dd><code>{report.reproducibility.simulationInputDigest ?? "-"}</code></dd></div>
        </dl>
      </section>
      <div className="report-two-column">
        <section className="report-section">
          <h3>Avisos da execução</h3>
          {!report.settings.includeWarnings
            ? <p>{report.validation.warnings.length} aviso(s) omitido(s) por configuração do documento.</p>
            : warnings.length
              ? <ul className="report-warning-list">{warnings.map((warning) => <li key={warning.id}>{warning.message}</li>)}</ul>
              : <p>A execução não registrou avisos adicionais.</p>}
          {report.validation.warnings.length > warnings.length && report.settings.includeWarnings && <p>Mais {report.validation.warnings.length - warnings.length} aviso(s) permanecem disponíveis no projeto digital.</p>}
        </section>
        <section className="report-section">
          <h3>Limitações metodológicas</h3>
          <ul className="report-method-list">
            {report.methodLimitations.map((limitation) => (
              <li key={limitation}>{limitation}</li>
            ))}
          </ul>
        </section>
      </div>
      {report.settings.notes && <section className="report-section report-section-soft"><h3>Observações</h3><p>{report.settings.notes}</p></section>}
    </>
  );
}

function AccessPage({ report }: { report: TechnicalReport }) {
  return (
    <>
      <h2 id="report-page-7-title">Dossiê de prontidão para conexão</h2>
      <section className="report-section report-access-section">
        <div className="report-access-heading">
          <div>
            <h3>{report.gridAccess.classificationLabel}</h3>
            <p>Potência instalada: {formatNumber(report.gridAccess.installedCapacityKwp, 2)} kWp</p>
          </div>
          <strong data-status={report.gridAccess.overallStatus}>
            {gridAccessOverallLabel(report.gridAccess.overallStatus)}
          </strong>
        </div>
        <div className="report-access-summary" aria-label="Resumo da prontidão documental">
          <span><strong>{formatPercent(report.gridAccess.coveragePercent, 0)}</strong> cobertura ponderada</span>
          <span><strong>{report.gridAccess.readyCount}</strong> pronto(s)</span>
          <span><strong>{report.gridAccess.attentionCount}</strong> a conferir</span>
          <span><strong>{report.gridAccess.blockedCount}</strong> bloqueado(s)</span>
        </div>
        <table className="report-access-table">
          <caption>Checklist regulatório e documental</caption>
          <thead>
            <tr><th scope="col">Requisito</th><th scope="col">Estado</th><th scope="col">Evidência e próxima ação</th></tr>
          </thead>
          <tbody>
            {report.gridAccess.checklist.map((item) => (
              <tr key={item.id}>
                <th scope="row">{item.label}</th>
                <td><span data-status={item.status}>{gridAccessStatusLabel(item.status)}</span></td>
                <td>{item.evidence} <strong>Ação:</strong> {item.action}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="report-access-disclaimer">{report.gridAccess.disclaimer} Versão: {report.gridAccess.modelVersion}.</p>
      </section>
      <section className="report-section report-section-soft report-access-sources">
        <h3>Base normativa consultada</h3>
        <ul>
          {report.gridAccess.sources.map((source) => (
            <li key={source.id}><a href={source.url}>{source.label}</a></li>
          ))}
        </ul>
      </section>
    </>
  );
}

export default function ReportStudio({
  project,
  workspaceSettings,
  comparisonCandidates,
  onBack,
  onReviewSimulation,
  onSave,
}: ReportStudioProps) {

  const [settings, setSettings] = useState<ReportSettings>(() => {
    const normalized = normalizeReportSettings(project.reportSettings);
    const defaults = workspaceSettings.reportDefaults;
    // Os padrões só preenchem o que o projeto NÃO gravou. Sobrepor o que foi
    // salvo faria abrir um relatório antigo reescrevê-lo sozinho.
    return {
      ...normalized,
      company: normalized.company || defaults.company,
      preparedBy: normalized.preparedBy || defaults.preparedBy,
      reviewedBy: normalized.reviewedBy || defaults.reviewedBy,
      revision: normalized.revision || defaults.revision,
      includeMonthlyResults: project.reportSettings
        ? normalized.includeMonthlyResults
        : defaults.includeMonthlyResults,
      includeLossDiagram: project.reportSettings
        ? normalized.includeLossDiagram
        : defaults.includeLossDiagram,
      includeNearShading: project.reportSettings
        ? normalized.includeNearShading
        : defaults.includeNearShading,
      includeWarnings: project.reportSettings
        ? normalized.includeWarnings
        : defaults.includeWarnings,
      reportNumber:
        normalized.reportNumber ||
        buildReportNumber(defaults.reportNumberPrefix, project.name) ||
        fallbackReportNumber(project.id),
    };
  });
  const savedComparisonId = project.reportComparisonProjectId ?? "";
  const savedComparisonIsAvailable = comparisonCandidates.some(
    (item) => item.id === savedComparisonId,
  );
  const [comparisonId, setComparisonId] = useState(() => {
    return savedComparisonIsAvailable
      ? savedComparisonId
      : "";
  });
  const [comparisonSelectionConfirmed, setComparisonSelectionConfirmed] =
    useState(!savedComparisonId || savedComparisonIsAvailable);
  const [zoom, setZoom] = useState<"fit" | "75" | "100">("fit");
  const [overflowPages, setOverflowPages] = useState<number[]>([]);
  const pageRefs = useRef<Array<HTMLElement | null>>([]);
  const validationRef = useRef<HTMLElement | null>(null);
  const printButtonRef = useRef<HTMLButtonElement | null>(null);
  const candidate = useMemo(
    () => comparisonCandidates.find((item) => item.id === comparisonId),
    [comparisonCandidates, comparisonId],
  );
  const report = useMemo(
    () => buildTechnicalReport(project, settings, candidate),
    [candidate, project, settings],
  );

  useEffect(() => {
    const checkOverflow = () => {
      const pages = pageRefs.current.flatMap((page, index) => {
        const body = page?.querySelector<HTMLElement>(".report-page-body");
        if (!body) return [];
        // `scrollHeight > clientHeight` sozinho NÃO serve aqui. A folha é medida
        // em milímetros, que viram frações de pixel, e essas duas propriedades
        // são inteiras: o arredondamento sozinho acusava 9 px de transbordo numa
        // página cujo último bloco termina 4 px ACIMA da borda. Como transbordo
        // bloqueia `handlePrint`, o falso positivo impedia emitir um relatório
        // que não cortava nada.
        //
        // Então ele fica só como porta barata — nunca reporta de menos —, e quem
        // decide é a geometria: algum elemento passa da linha onde a folha corta?
        if (body.scrollHeight <= body.clientHeight) return [];
        const limit = body.getBoundingClientRect().bottom;
        const clipped = Array.from(body.querySelectorAll<HTMLElement>("*")).some(
          (node) => node.getBoundingClientRect().bottom > limit + 0.5,
        );
        return clipped ? [index + 1] : [];
      });
      setOverflowPages((current) =>
        current.join(",") === pages.join(",") ? current : pages,
      );
    };
    const frame = window.requestAnimationFrame(checkOverflow);
    const observer = new ResizeObserver(checkOverflow);
    pageRefs.current.forEach((page) => {
      if (page) observer.observe(page);
    });
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [report.reproducibility.fingerprint, zoom]);

  const setField = <Key extends keyof ReportSettings>(
    key: Key,
    value: ReportSettings[Key],
  ) => setSettings((current) => ({ ...current, [key]: value }));

  const metadataErrors = [
    !settings.title.trim() ? "Informe o título do relatório." : null,
    !settings.reportNumber.trim() ? "Informe o número do documento." : null,
    !/^\d{4}-\d{2}-\d{2}$/.test(settings.issueDate)
      ? "Informe uma data de emissão válida."
      : null,
    !settings.preparedBy.trim() ? "Informe o responsável pela preparação." : null,
  ].filter((message): message is string => Boolean(message));
  const comparisonErrors = !comparisonSelectionConfirmed
    ? ["A comparação salva ficou desatualizada. Escolha outra variante ou confirme que deseja emitir sem comparação."]
    : comparisonId && !candidate
      ? ["A variante selecionada não está mais disponível para comparação."]
      : candidate && report.comparison?.compatible !== true
        ? ["A variante selecionada não usa o mesmo local e a mesma série climática da base."]
        : [];
  const overflowErrors = overflowPages.map(
    (page) => `A página ${page} excedeu a área A4. Reduza os textos ou conteúdos opcionais.`,
  );
  const blockingMessages = [
    ...report.validation.errors.map((issue) => issue.message),
    ...metadataErrors,
    ...comparisonErrors,
    ...overflowErrors,
  ];
  const readiness = blockingMessages.length
    ? "blocked"
    : report.validation.warnings.length
      ? "attention"
      : "ready";

  const handlePrint = async () => {
    if (blockingMessages.length) {
      validationRef.current?.focus();
      return;
    }
    onSave(settings, comparisonId || undefined);

    const previousZoom = zoom;
    setZoom("100");

    // Wait for state to apply
    await new Promise(resolve => setTimeout(resolve, 50));

    try {
      const html2pdf = (await import('html2pdf.js')).default;
      const element = document.getElementById('report-document');
      if (!element) {
        setZoom(previousZoom);
        window.print();
        return;
      }

      const filename = `Relatorio_${report.project.name.replace(/[^a-z0-9]/gi, '_').toLowerCase()}.pdf`;
      const opt = {
        margin:       0,
        filename:     filename,
        image:        { type: 'jpeg' as const, quality: 0.98 },
        html2canvas:  { scale: 2, useCORS: true, logging: false },
        jsPDF:        { unit: 'mm' as const, format: 'a4', orientation: 'portrait' as const }
      };

      await html2pdf().set(opt).from(element).save();
    } catch (e) {
      console.error("Failed to generate PDF via html2pdf:", e);
      window.print();
    } finally {
      setZoom(previousZoom);
    }
  };

  const handleDownloadDxf = () => {
    if (!report.project.system) return;
    const dxfContent = generateUnifilarDxf(report.project.system);
    const blob = new Blob([dxfContent], { type: "application/dxf" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `Unifilar_${report.project.name.replace(/[^a-zA-Z0-9_-]/g, "_")}.dxf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <header className="topbar report-topbar report-screen-only">
        <div className="breadcrumb">
          <button type="button" onClick={onBack}>{report.project.name}</button>
          <span>/</span>
          <strong>Relatório técnico</strong>
        </div>
        <div className="topbar-actions report-topbar-actions">
          <span className={`report-readiness report-readiness-${readiness}`}>
            {blockingMessages.length
              ? `${blockingMessages.length} pendência(s)`
              : report.validation.warnings.length
                ? `Pronto com ${report.validation.warnings.length} aviso(s)`
                : "Pronto para imprimir"}
          </span>
          <button className="button button-secondary" type="button" onClick={onBack}>Voltar</button>
          <button className="button button-secondary" type="button" onClick={() => onSave(settings, comparisonId || undefined)}>Salvar metadados</button>
          <button
            className="button button-secondary"
            onClick={handleDownloadDxf}
            type="button"
          >
            Baixar CAD (DXF)
          </button>
          <button
            aria-describedby="report-print-help report-validation-summary"
            aria-disabled={blockingMessages.length > 0}
            className="button button-primary"
            onClick={handlePrint}
            ref={printButtonRef}
            type="button"
          >
            Imprimir / salvar PDF
          </button>
        </div>
      </header>

      <div className="report-studio-content">
        <header className="report-title-row report-screen-only">
          <div>
            <span className="eyebrow">DOCUMENTAÇÃO TÉCNICA · CAMPOS FV</span>
            <h1>Relatório do projeto</h1>
            <p>Edite os metadados, compare uma variante e confira as sete páginas A4 antes de imprimir.</p>
          </div>
        </header>
        <ol className="report-flow report-screen-only" aria-label="Preparação do relatório">
          <li>Metadados</li><li>Comparação</li><li>Validação</li><li aria-current="step">PDF</li>
        </ol>

        <div className="report-layout">
          <aside className="report-editor report-screen-only">
            <form onSubmit={(event) => event.preventDefault()}>
              <section className="report-editor-section">
                <h2>Identificação</h2>
                <div className="report-form-grid">
                  <label className="report-field report-field-full"><span>Título *</span><input aria-invalid={!settings.title.trim()} maxLength={90} required value={settings.title} onChange={(event) => setField("title", event.target.value)} /></label>
                  <label className="report-field"><span>Número *</span><input aria-invalid={!settings.reportNumber.trim()} maxLength={40} required value={settings.reportNumber} onChange={(event) => setField("reportNumber", event.target.value)} /></label>
                  <label className="report-field"><span>Revisão</span><input maxLength={12} value={settings.revision} onChange={(event) => setField("revision", event.target.value)} /></label>
                  <label className="report-field"><span>Data de emissão *</span><input aria-invalid={!settings.issueDate.trim()} required type="date" value={settings.issueDate} onChange={(event) => setField("issueDate", event.target.value)} /></label>
                  <label className="report-field"><span>Empresa</span><input maxLength={80} value={settings.company} onChange={(event) => setField("company", event.target.value)} /></label>
                  <label className="report-field"><span>Preparado por *</span><input aria-invalid={!settings.preparedBy.trim()} maxLength={80} required value={settings.preparedBy} onChange={(event) => setField("preparedBy", event.target.value)} /></label>
                  <label className="report-field"><span>Revisado por</span><input maxLength={80} value={settings.reviewedBy} onChange={(event) => setField("reviewedBy", event.target.value)} /></label>
                  <label className="report-field report-field-full"><span>Resumo executivo</span><textarea maxLength={600} value={settings.executiveSummary} onChange={(event) => setField("executiveSummary", event.target.value)} /><small>{settings.executiveSummary.length}/600</small></label>
                  <label className="report-field report-field-full"><span>Observações</span><textarea maxLength={800} value={settings.notes} onChange={(event) => setField("notes", event.target.value)} /><small>{settings.notes.length}/800</small></label>
                </div>
              </section>

              <fieldset className="report-editor-section report-comparison">
                <legend>Variante comparável</legend>
                <p>Somente resultados atuais do mesmo estudo são listados.</p>
                <div className="report-comparison-list">
                  <label className="report-comparison-option">
                    <input checked={comparisonSelectionConfirmed && !comparisonId} name="comparison" onChange={() => { setComparisonId(""); setComparisonSelectionConfirmed(true); }} type="radio" />
                    <span><strong>Sem comparação</strong><small>Exibir somente a variante-base</small></span><em>Opcional</em>
                  </label>
                  {comparisonCandidates.map((item) => (
                    <label className="report-comparison-option" key={item.id}>
                      <input checked={comparisonSelectionConfirmed && comparisonId === item.id} name="comparison" onChange={() => { setComparisonId(item.id); setComparisonSelectionConfirmed(true); }} type="radio" />
                      <span><strong>{item.variant ?? item.name}</strong><small>{item.name}</small></span><em>Atual</em>
                    </label>
                  ))}
                </div>
              </fieldset>

              <fieldset className="report-editor-section report-comparison">
                <legend>Conteúdo</legend>
                <div className="report-comparison-list">
                  {([
                    ["includeMonthlyResults", "Produção mensal"],
                    ["includeLossDiagram", "Diagrama de perdas"],
                    ["includeNearShading", "Detalhes da cena próxima"],
                    ["includeWarnings", "Avisos da execução"],
                  ] as const).map(([key, label]) => (
                    <label className="report-comparison-option" key={key}>
                      <input aria-label={label} checked={settings[key]} onChange={(event) => setField(key, event.target.checked)} type="checkbox" />
                      <span><strong>{label}</strong><small>Incluir no documento impresso</small></span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <section
                aria-live="polite"
                className="report-validation-summary"
                id="report-validation-summary"
                ref={validationRef}
                tabIndex={-1}
              >
                <h2>Validação do documento</h2>
                <p id="report-print-help">No diálogo de impressão, escolha “Salvar como PDF” e desative cabeçalhos e rodapés do navegador.</p>
                <ul>
                  {blockingMessages.length ? blockingMessages.map((message) => <li className="report-issue report-issue-error" key={message}>{message}</li>) : <li className="report-issue report-issue-success">Todas as verificações obrigatórias foram concluídas.</li>}
                  {report.validation.warnings.slice(0, 4).map((issue) => <li className="report-issue report-issue-warning" key={issue.id}>{issue.message}</li>)}
                </ul>
                {!report.validation.isReady && <button className="button button-secondary" type="button" onClick={onReviewSimulation}>Revisar simulação</button>}
              </section>
            </form>
          </aside>

          <section className="report-preview-region" aria-labelledby="report-preview-title">
            <header className="report-preview-toolbar report-screen-only">
              <h2 id="report-preview-title">Prévia A4</h2>
              <label>Zoom <select value={zoom} onChange={(event) => setZoom(event.target.value as "fit" | "75" | "100")}><option value="fit">Ajustar</option><option value="75">75%</option><option value="100">100%</option></select></label>
            </header>
            <div className="report-preview-scroll" role="region" aria-label="Prévia das oito páginas do relatório">
              <div id="report-document" className="report-preview" data-zoom={zoom}>
                <ReportPage brand={workspaceSettings.brand} report={report} page={1} titleId="report-page-1-title" pageRef={(node) => { pageRefs.current[0] = node; }}><CoverPage report={report} /></ReportPage>
                <ReportPage brand={workspaceSettings.brand} report={report} page={2} titleId="report-page-2-title" pageRef={(node) => { pageRefs.current[1] = node; }}><AssumptionsPage report={report} /></ReportPage>
                <ReportPage brand={workspaceSettings.brand} report={report} page={3} titleId="report-page-3-title" pageRef={(node) => { pageRefs.current[2] = node; }}><FieldsPage report={report} /></ReportPage>
                <ReportPage brand={workspaceSettings.brand} report={report} page={4} titleId="report-page-4-title" pageRef={(node) => { pageRefs.current[3] = node; }}><ResultsPage report={report} /></ReportPage>
                <ReportPage brand={workspaceSettings.brand} report={report} page={5} titleId="report-page-5-title" pageRef={(node) => { pageRefs.current[4] = node; }}><LossDiagramPage report={report} /></ReportPage>
                <ReportPage brand={workspaceSettings.brand} report={report} page={6} titleId="report-page-6-title" pageRef={(node) => { pageRefs.current[5] = node; }}><AuditPage report={report} /></ReportPage>
                <ReportPage brand={workspaceSettings.brand} report={report} page={7} titleId="report-page-7-title" pageRef={(node) => { pageRefs.current[6] = node; }}><AccessPage report={report} /></ReportPage>
                <ReportPage brand={workspaceSettings.brand} report={report} page={8} titleId="report-page-8-title" pageRef={(node) => { pageRefs.current[7] = node; }}><EconomicPage report={report} /></ReportPage>
              </div>
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
