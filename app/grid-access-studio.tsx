"use client";

import { useMemo, useState } from "react";
import {
  buildGridAccessDossier,
  createEmptyGridAccessSettings,
  type GridAccessProtocolEvent,
  type GridAccessSettings,
} from "./grid-access";
import type { SolarProject } from "./dashboard";

function formatNumber(value: number | null | undefined, digits = 1) {
  if (value === null || value === undefined) return "-";
  return new Intl.NumberFormat("pt-BR", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

export type GridAccessStudioProject = Omit<
  SolarProject,
  | "annualEnergyMwh"
  | "performanceRatio"
  | "status"
  | "updated"
  | "progress"
  | "systemTypePreference"
  | "plantNeedsReview"
  | "lossesNeedsReview"
  | "sceneNeedsReview"
  | "simulationCompletedAt"
  | "reportSettings"
  | "reportComparisonProjectId"
  | "economic"
> & {
  gridAccessSettings?: GridAccessSettings;
};

type GridAccessStudioProps = {
  project: GridAccessStudioProject;
  onBack: () => void;
  onSave: (settings: GridAccessSettings) => void;
};

type DossierTab = "matrix" | "form" | "protocol";

export default function GridAccessStudio({ project, onBack, onSave }: GridAccessStudioProps) {
  const [tab, setTab] = useState<DossierTab>("matrix");

  const settings = project.gridAccessSettings ?? createEmptyGridAccessSettings();

  const updateSettings = (partial: Partial<GridAccessSettings>) => {
    onSave({ ...settings, ...partial });
  };

  const dossier = useMemo(() => {
    return buildGridAccessDossier({
      projectName: project.name,
      client: project.client,
      location: project.location ?? null,
      capacityKwp: project.capacityKwp,
      system: project.system ?? null,
      simulation: project.simulation ?? null,
      engineeringStudy: project.engineeringStudy ?? null,
      equipmentRegulatoryEvidence: project.equipmentRegulatoryEvidence ?? { schemaVersion: 1, records: [] },
      distributorId: settings.distributorId || null,
      generatorUnitId: settings.consumerUnitCode || null,
      preparedBy: settings.technicalResponsibleName || "Não informado",
      reviewedBy: "Engenharia PVBR",
    });
  }, [
    project.name,
    project.client,
    project.location,
    project.capacityKwp,
    project.system,
    project.simulation,
    project.engineeringStudy,
    project.equipmentRegulatoryEvidence,
    settings.distributorId,
    settings.consumerUnitCode,
    settings.technicalResponsibleName,
  ]);

  const moduleQuantity = (project.system?.modulesPerString ?? 0) * (project.system?.totalStrings ?? 0);
  const moduleCapacityWp = project.system?.moduleSnapshot?.pmaxW ?? 0;
  
  
  const inverterQuantity = project.system?.inverterCount ?? 0;
  const totalInverterKw = inverterQuantity * (project.system?.inverterSnapshot?.nominalAcKw ?? 0);
  
  const totalModuleKwp = (moduleQuantity * moduleCapacityWp) / 1000;

  
  

  const handleAddEvent = () => {
    const newEvent: GridAccessProtocolEvent = {
      id: crypto.randomUUID(),
      date: new Date().toISOString().split("T")[0]!,
      status: "draft",
      notes: "Novo apontamento",
    };
    updateSettings({ trackingHistory: [newEvent, ...settings.trackingHistory] });
  };

  const handleUpdateEvent = (id: string, partial: Partial<GridAccessProtocolEvent>) => {
    updateSettings({
      trackingHistory: settings.trackingHistory.map((ev) => (ev.id === id ? { ...ev, ...partial } : ev)),
    });
  };

  return (
    <div className="workspace-studio grid-access-studio">
      <header className="workspace-studio-header">
        <div className="workspace-studio-header-title">
          <button className="button button-text" onClick={onBack}>Voltar</button>
          <h1>Dossiê de Acesso à Rede</h1>
        </div>
        <p>Acompanhamento regulatório, matriz de prontidão documental e emissão do Formulário ANEEL.</p>
      </header>

      <nav className="engineering-tabs" aria-label="Áreas do dossiê">
        <button type="button" className={tab === "matrix" ? "engineering-tab engineering-tab-active" : "engineering-tab"} onClick={() => setTab("matrix")}>Matriz de Prontidão</button>
        <button type="button" className={tab === "form" ? "engineering-tab engineering-tab-active" : "engineering-tab"} onClick={() => setTab("form")}>Formulário ANEEL</button>
        <button type="button" className={tab === "protocol" ? "engineering-tab engineering-tab-active" : "engineering-tab"} onClick={() => setTab("protocol")}>Protocolo e Acompanhamento</button>
      </nav>

      <main className="grid-access-content">
        {tab === "matrix" && (
          <div className="grid-access-matrix">
            <header>
              <h2>{dossier.classificationLabel}</h2>
              <p>Cobertura do Dossiê: {formatNumber(dossier.coveragePercent)}% ({dossier.readyCount} prontos, {dossier.attentionCount} atenção, {dossier.blockedCount} bloqueados)</p>
            </header>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Categoria</th>
                  <th>Item</th>
                  <th>Status</th>
                  <th>Evidência</th>
                  <th>Ação Necessária</th>
                </tr>
              </thead>
              <tbody>
                {dossier.checklist.map((item) => (
                  <tr key={item.id}>
                    <td>{item.category}</td>
                    <td>{item.label}</td>
                    <td>
                      <span data-status={item.status} className={`badge badge-${item.status}`}>{item.status}</span>
                    </td>
                    <td>{item.evidence}</td>
                    <td>{item.action}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {tab === "form" && (
          <div className="grid-access-form-layout">
            <section className="grid-access-form-inputs form-fields">
              <h3>Dados da Unidade Consumidora</h3>
              <label>
                Nome do Consumidor
                <input type="text" value={settings.consumerName} onChange={(e) => updateSettings({ consumerName: e.target.value })} />
              </label>
              <label>
                CPF / CNPJ
                <input type="text" value={settings.consumerDocument} onChange={(e) => updateSettings({ consumerDocument: e.target.value })} />
              </label>
              <label>
                Endereço
                <input type="text" value={settings.consumerAddress} onChange={(e) => updateSettings({ consumerAddress: e.target.value })} />
              </label>
              <label>
                Código da UC
                <input type="text" value={settings.consumerUnitCode} onChange={(e) => updateSettings({ consumerUnitCode: e.target.value })} />
              </label>
              
              <h3>Responsável Técnico</h3>
              <label>
                Nome
                <input type="text" value={settings.technicalResponsibleName} onChange={(e) => updateSettings({ technicalResponsibleName: e.target.value })} />
              </label>
              <label>
                Documento (CREA/CFT)
                <input type="text" value={settings.technicalResponsibleDocument} onChange={(e) => updateSettings({ technicalResponsibleDocument: e.target.value })} />
              </label>
              <label>
                Nº da ART / TRT
                <input type="text" value={settings.artNumber} onChange={(e) => updateSettings({ artNumber: e.target.value })} />
              </label>

              <button className="button button-primary" onClick={() => window.print()} style={{ marginTop: "1rem" }}>Imprimir Formulário (PDF)</button>
            </section>
            
            <section className="grid-access-form-preview printable-form">
              <div className="aneel-form-header">
                <h2>FORMULÁRIO DE SOLICITAÇÃO DE ACESSO PARA MICROGERAÇÃO DISTRIBUÍDA</h2>
                <p>Anexo da Resolução Homologatória ANEEL nº 3.171/2023</p>
              </div>
              <div className="aneel-form-section">
                <h4>1. IDENTIFICAÇÃO DO CONSUMIDOR</h4>
                <p><strong>Nome:</strong> {settings.consumerName || "_______________________"}</p>
                <p><strong>CPF/CNPJ:</strong> {settings.consumerDocument || "_______________________"}</p>
                <p><strong>Endereço da UC:</strong> {settings.consumerAddress || "_______________________"}</p>
                <p><strong>Nº da Unidade Consumidora:</strong> {settings.consumerUnitCode || "_______________________"}</p>
              </div>
              <div className="aneel-form-section">
                <h4>2. DADOS DA GERAÇÃO</h4>
                <p><strong>Fonte de Energia Primária:</strong> Solar Fotovoltaica</p>
                <p><strong>Potência Instalada de Geração (Módulos):</strong> {formatNumber(totalModuleKwp, 2)} kWp</p>
                <p><strong>Potência Nominal de Conexão (Inversores):</strong> {formatNumber(totalInverterKw, 2)} kW</p>
                <p><strong>Quantidade de Módulos:</strong> {moduleQuantity} un.</p>
                <p><strong>Quantidade de Inversores:</strong> {inverterQuantity} un.</p>
              </div>
              <div className="aneel-form-section">
                <h4>3. RESPONSÁVEL TÉCNICO</h4>
                <p><strong>Nome:</strong> {settings.technicalResponsibleName || "_______________________"}</p>
                <p><strong>Nº Registro (CREA/CFT):</strong> {settings.technicalResponsibleDocument || "_______________________"}</p>
                <p><strong>Nº ART / TRT:</strong> {settings.artNumber || "_______________________"}</p>
              </div>
            </section>
          </div>
        )}

        {tab === "protocol" && (
          <div className="grid-access-protocol">
            <header>
              <h3>Acompanhamento de Protocolo</h3>
              <p>Histórico de interações com a concessionária para o projeto {project.name}.</p>
            </header>
            <div className="form-fields" style={{ maxWidth: "400px", marginBottom: "2rem" }}>
              <label>
                Número do Protocolo
                <input type="text" value={settings.protocolNumber} onChange={(e) => updateSettings({ protocolNumber: e.target.value })} placeholder="Ex: 2026.0123.4567" />
              </label>
              <label>
                Distribuidora
                <input type="text" value={settings.distributorId} onChange={(e) => updateSettings({ distributorId: e.target.value })} placeholder="Ex: CPFL Paulista" />
              </label>
              <button className="button button-secondary" onClick={handleAddEvent}>Adicionar Etapa</button>
            </div>

            <div className="grid-access-timeline">
              {settings.trackingHistory.length === 0 && <p>Nenhum evento registrado no protocolo.</p>}
              {settings.trackingHistory.map((ev) => (
                <div key={ev.id} className="timeline-event">
                  <input type="date" value={ev.date} onChange={(e) => handleUpdateEvent(ev.id, { date: e.target.value })} />
                  <select value={ev.status} onChange={(e) => handleUpdateEvent(ev.id, { status: e.target.value as GridAccessProtocolEvent["status"] })}>
                    <option value="draft">Rascunho</option>
                    <option value="submitted">Submetido</option>
                    <option value="in-review">Em Análise</option>
                    <option value="inspection">Vistoria</option>
                    <option value="approved">Aprovado</option>
                    <option value="rejected">Reprovado</option>
                  </select>
                  <input type="text" value={ev.notes} onChange={(e) => handleUpdateEvent(ev.id, { notes: e.target.value })} style={{ flex: 1 }} />
                </div>
              ))}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
