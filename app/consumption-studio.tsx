"use client";

import { useState } from "react";
import type { SimulationConfiguration, ConsumptionProfileKind } from "./simulation";

type ConsumptionStudioProject = {
  simulationConfiguration?: SimulationConfiguration;
};

type ConsumptionStudioProps = {
  project: ConsumptionStudioProject;
  onBack: () => void;
  onSave: (configuration: SimulationConfiguration) => void;
};

const MONTHS = [
  "Jan", "Fev", "Mar", "Abr", "Mai", "Jun",
  "Jul", "Ago", "Set", "Out", "Nov", "Dez",
];

export function ConsumptionStudio({
  project,
  onBack,
  onSave,
}: ConsumptionStudioProps) {
  const [draft, setDraft] = useState<SimulationConfiguration>(() => {
    if (project.simulationConfiguration) {
      return JSON.parse(JSON.stringify(project.simulationConfiguration));
    }
    throw new Error("SimulationConfiguration is missing in project.");
  });

  const [mode, setMode] = useState<ConsumptionProfileKind>(() => 
    draft.consumptionProfile.kind
  );
  
  const [averageMonthlyKwh, setAverageMonthlyKwh] = useState<string>(() => {
    if (draft.consumptionProfile.kind !== "zero") {
      return draft.consumptionProfile.monthlyKwh[0].toString();
    }
    return "500";
  });

  const handleModeChange = (newMode: ConsumptionProfileKind) => {
    setMode(newMode);
    if (newMode === "zero") {
      setDraft((prev) => ({
        ...prev,
        consumptionProfile: { kind: "zero" },
      }));
    } else {
      const val = parseFloat(averageMonthlyKwh) || 0;
      setDraft((prev) => ({
        ...prev,
        consumptionProfile: {
          kind: newMode,
          monthlyKwh: Array(12).fill(val),
        },
      }));
    }
  };

  const handleAverageChange = (value: string) => {
    setAverageMonthlyKwh(value);
    const val = parseFloat(value) || 0;
    if (mode !== "zero") {
      setDraft((prev) => ({
        ...prev,
        consumptionProfile: {
          kind: mode,
          monthlyKwh: Array(12).fill(val),
        },
      }));
    }
  };

  const handleMonthChange = (index: number, value: string) => {
    const val = parseFloat(value) || 0;
    setDraft((prev) => {
      if (prev.consumptionProfile.kind === "zero") return prev;
      const newMonthly = [...prev.consumptionProfile.monthlyKwh];
      newMonthly[index] = val;
      return {
        ...prev,
        consumptionProfile: {
          kind: prev.consumptionProfile.kind,
          monthlyKwh: newMonthly,
        },
      };
    });
  };

  return (
    <div className="system-studio">
      <header className="system-header">
        <button className="system-back" onClick={onBack} type="button">
          Voltar
        </button>
        <div>
          <h2>Perfil de Consumo</h2>
          <p>
            Defina a curva de demanda horária do cliente para cálculo de
            autoconsumo e injeção na rede.
          </p>
        </div>
        <button
          className="system-primary-action"
          onClick={() => onSave(draft)}
          type="button"
        >
          Salvar Consumo
        </button>
      </header>

      <div className="system-content">
        <section className="system-section">
          <h3>Estratégia de Consumo</h3>
          <div className="system-grid">
            <label className="system-field">
              <span>Tipo de Perfil</span>
              <select
                value={mode}
                onChange={(e) => handleModeChange(e.target.value as ConsumptionProfileKind)}
              >
                <option value="zero">Sem consumo (Somente injeção)</option>
                <option value="constant">Fatura Mensal (Média diária constante)</option>
                <option value="residential">Perfil Residencial (Pico Manhã/Noite)</option>
                <option value="commercial">Perfil Comercial (Horário Comercial)</option>
                <option value="industrial">Perfil Industrial (Constante/Turnos)</option>
              </select>
            </label>
          </div>
        </section>

        {mode !== "zero" && (
          <section className="system-section">
            <h3>Fatura Mensal (kWh)</h3>
            <p className="system-hint">
              O consumo mensal total será rateado ao longo dos dias e horas usando a curva característica do perfil {mode}.
            </p>
            
            <div className="system-grid">
              <label className="system-field">
                <span>Aplicar média a todos os meses</span>
                <div className="system-input-unit">
                  <input
                    type="number"
                    min="0"
                    step="10"
                    value={averageMonthlyKwh}
                    onChange={(e) => handleAverageChange(e.target.value)}
                  />
                  <b>kWh</b>
                </div>
              </label>
            </div>

            <div className="system-grid" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(120px, 1fr))", marginTop: "1rem" }}>
              {draft.consumptionProfile.kind !== "zero" &&
                draft.consumptionProfile.monthlyKwh.map((val, i) => (
                  <label key={i} className="system-field">
                    <span>{MONTHS[i]}</span>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={Number.isFinite(val) ? val.toString() : ""}
                      onChange={(e) => handleMonthChange(i, e.target.value)}
                    />
                  </label>
                ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
