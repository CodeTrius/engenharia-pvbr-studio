"use client";

import { useState } from "react";
import type { SimulationConfiguration } from "./simulation";

type PumpingStudioProject = {
  simulationConfiguration?: SimulationConfiguration;
};

type PumpingStudioProps = {
  project: PumpingStudioProject;
  onBack: () => void;
  onSave: (configuration: SimulationConfiguration) => void;
};

export function PumpingStudio({
  project,
  onBack,
  onSave,
}: PumpingStudioProps) {
  const [draft, setDraft] = useState<SimulationConfiguration>(() => {
    if (project.simulationConfiguration) {
      return JSON.parse(JSON.stringify(project.simulationConfiguration));
    }
    throw new Error("SimulationConfiguration is missing in project.");
  });

  const handleChange = (field: keyof SimulationConfiguration, value: number) => {
    setDraft((prev) => ({
      ...prev,
      [field]: value,
    }));
  };

  const pumpingValid =
    (draft.waterDemandM3PerDay ?? 0) >= 0 &&
    (draft.waterHeadM ?? 0) >= 0 &&
    (draft.pumpNominalPowerKw ?? 0) > 0 &&
    (draft.pumpEfficiencyPercent ?? 0) > 0 &&
    (draft.pumpMinimumPowerPercent ?? 0) >= 0 &&
    (draft.pumpMinimumPowerPercent ?? 0) <= 100 &&
    (draft.waterTankCapacityM3 ?? 0) >= 0;

  return (
    <div className="system-studio">
      <header className="system-header">
        <div className="system-header-title">
          <button className="system-back" onClick={onBack} type="button">
            ← Voltar
          </button>
          <h2>Bombeamento Fotovoltaico</h2>
          <p>
            Configure a motobomba, a demanda de água e o reservatório do sistema.
          </p>
        </div>
        <button
          className="system-primary-action"
          onClick={() => onSave(draft)}
          disabled={!pumpingValid}
          type="button"
        >
          Salvar Bombeamento
        </button>
      </header>

      <div className="system-content">
        <section className="system-section">
          <h3>Necessidade Hídrica e Geometria</h3>
          <p className="system-hint">
            Volume de água a ser bombeado diariamente e o desnível vertical (altura manométrica total).
          </p>
          <div className="system-grid">
            <label className="system-field">
              <span>Demanda Diária (m³/dia)</span>
              <div className="system-input-unit">
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={draft.waterDemandM3PerDay?.toString() ?? "0"}
                  onChange={(e) => handleChange("waterDemandM3PerDay", Number(e.target.value))}
                />
                <b>m³</b>
              </div>
            </label>
            <label className="system-field">
              <span>Altura Manométrica (mca)</span>
              <div className="system-input-unit">
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={draft.waterHeadM?.toString() ?? "0"}
                  onChange={(e) => handleChange("waterHeadM", Number(e.target.value))}
                />
                <b>m</b>
              </div>
            </label>
          </div>
        </section>

        <section className="system-section">
          <h3>Motobomba e Rendimento</h3>
          <p className="system-hint">
            O motor consome energia CC ou CA (inversor/driver) para vencer a gravidade. Defina a eficiência e a potência elétrica nominal.
          </p>
          <div className="system-grid">
            <label className="system-field">
              <span>Potência Nominal (kW)</span>
              <div className="system-input-unit">
                <input
                  type="number"
                  min="0.1"
                  step="0.1"
                  value={draft.pumpNominalPowerKw?.toString() ?? "0"}
                  onChange={(e) => handleChange("pumpNominalPowerKw", Number(e.target.value))}
                />
                <b>kW</b>
              </div>
            </label>
            <label className="system-field">
              <span>Eficiência Global (%)</span>
              <div className="system-input-unit">
                <input
                  type="number"
                  min="1"
                  max="100"
                  step="1"
                  value={draft.pumpEfficiencyPercent?.toString() ?? "40"}
                  onChange={(e) => handleChange("pumpEfficiencyPercent", Number(e.target.value))}
                />
                <b>%</b>
              </div>
            </label>
            <label className="system-field" style={{ gridColumn: "1 / -1" }}>
              <span>Potência Mínima para Acionamento (%)</span>
              <div className="system-input-unit">
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="1"
                  value={draft.pumpMinimumPowerPercent?.toString() ?? "15"}
                  onChange={(e) => handleChange("pumpMinimumPowerPercent", Number(e.target.value))}
                />
                <b>%</b>
              </div>
            </label>
          </div>
          <p className="system-hint" style={{ marginTop: "8px" }}>
            Muitas bombas só começam a girar com pelo menos 15-20% da potência elétrica nominal para superar o atrito e a pressão estática.
          </p>
        </section>

        <section className="system-section">
          <h3>Reservatório (Caixa D&apos;água)</h3>          <p className="system-hint">
            A caixa d&apos;água atua como uma &ldquo;bateria gravitacional&rdquo;, acumulando excesso de água produzida durante o sol para uso à noite.          </p>
          <div className="system-grid">
            <label className="system-field">
              <span>Capacidade Total (m³)</span>
              <div className="system-input-unit">
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={draft.waterTankCapacityM3?.toString() ?? "0"}
                  onChange={(e) => handleChange("waterTankCapacityM3", Number(e.target.value))}
                />
                <b>m³</b>
              </div>
            </label>
            <label className="system-field">
              <span>Volume Inicial de Simulação (%)</span>
              <div className="system-input-unit">
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="1"
                  value={draft.waterTankInitialFillPercent?.toString() ?? "50"}
                  onChange={(e) => handleChange("waterTankInitialFillPercent", Number(e.target.value))}
                />
                <b>%</b>
              </div>
            </label>
          </div>
        </section>
      </div>
    </div>
  );
}
