"use client";

import { useState } from "react";
import { BATTERY_CATALOG } from "./electrical";
import type { SimulationConfiguration } from "./simulation";

type BatteryStudioProject = {
  simulationConfiguration?: SimulationConfiguration;
};

type BatteryStudioProps = {
  project: BatteryStudioProject;
  onBack: () => void;
  onSave: (configuration: SimulationConfiguration) => void;
};

export function BatteryStudio({
  project,
  onBack,
  onSave,
}: BatteryStudioProps) {
  const [draft, setDraft] = useState<SimulationConfiguration>(() => {
    if (project.simulationConfiguration) {
      return JSON.parse(JSON.stringify(project.simulationConfiguration));
    }
    throw new Error("SimulationConfiguration is missing in project.");
  });

  const [selectedBatteryId, setSelectedBatteryId] = useState<string>("");
  const [batteryCount, setBatteryCount] = useState<number>(1);

  const applyCatalogSelection = () => {
    const bat = BATTERY_CATALOG.find(b => b.id === selectedBatteryId);
    if (!bat) return;

    // Nominal KWh
    const nominalKwh = (bat.nominalVoltageV * bat.capacityAh * batteryCount) / 1000;
    
    // Potências
    const maxChargeKw = (bat.maxChargeCurrentA * bat.nominalVoltageV * batteryCount) / 1000;
    const maxDischargeKw = (bat.maxDischargeCurrentA * bat.nominalVoltageV * batteryCount) / 1000;

    setDraft(prev => ({
      ...prev,
      batteryCapacityKwh: nominalKwh,
      batteryTechnology: bat.technology,
      batteryMaxChargeKw: maxChargeKw,
      batteryMaxDischargeKw: maxDischargeKw,
      batteryEfficiencyPercent: bat.roundTripEfficiencyPercent,
      batteryMinimumStateOfChargePercent: 100 - bat.dodMaxPercent,
      // Default guesses for cycle life based on tech
      batteryCycleLifeFullEquivalent: bat.technology === "lithium-ion" ? 6000 : 1500,
      batteryEndOfLifeCapacityPercent: 70,
    }));
  };

  const handleChange = (field: keyof SimulationConfiguration, value: number | string | boolean) => {
    setDraft((prev) => ({
      ...prev,
      [field]: value,
    }));
  };

  const batteryValid =
    draft.batteryCapacityKwh >= 0 &&
    draft.batteryMinimumStateOfChargePercent >= 0 &&
    draft.batteryMaximumStateOfChargePercent <= 100 &&
    draft.batteryMinimumStateOfChargePercent <
      draft.batteryMaximumStateOfChargePercent &&
    draft.batteryInitialStateOfChargePercent >=
      draft.batteryMinimumStateOfChargePercent &&
    draft.batteryInitialStateOfChargePercent <=
      draft.batteryMaximumStateOfChargePercent &&
    draft.batteryInitialStateOfHealthPercent > 0 &&
    draft.batteryCycleLifeFullEquivalent > 0;

  return (
    <div className="system-studio">
      <header className="system-header">
        <div className="system-header-title">
          <button className="system-back" onClick={onBack} type="button">
            ← Voltar
          </button>
          <h2>Motor Eletroquímico (P1)</h2>
          <p>
            Configure o banco a partir do Catálogo e deixe o motor de fadiga (Wöhler)
            avaliar a termodinâmica.
          </p>
        </div>
        <button
          className="system-primary-action"
          onClick={() => onSave(draft)}
          disabled={!batteryValid}
          type="button"
        >
          Salvar Baterias
        </button>
      </header>

      <div className="system-content">
        <section className="system-section" style={{ backgroundColor: 'var(--color-surface)', padding: '1.5rem', borderRadius: '8px' }}>
          <h3>Catálogo Técnico (Fast-Setup)</h3>
          <p className="system-hint">Escolha um módulo do catálogo para preencher as químicas automaticamente.</p>
          <div style={{ display: 'flex', gap: '1rem', marginTop: '1rem' }}>
            <select className="pv-input" value={selectedBatteryId} onChange={e => setSelectedBatteryId(e.target.value)}>
              <option value="">-- Selecione uma Bateria --</option>
              {BATTERY_CATALOG.map(bat => (
                <option key={bat.id} value={bat.id}>{bat.manufacturer} {bat.model}</option>
              ))}
            </select>
            <input 
              type="number" 
              className="pv-input" 
              value={batteryCount} 
              onChange={e => setBatteryCount(Number(e.target.value))} 
              min={1} 
              placeholder="Qtd" 
              style={{ width: '80px' }}
            />
            <button className="btn-secondary" onClick={applyCatalogSelection} disabled={!selectedBatteryId}>
              Aplicar Catálogo
            </button>
          </div>
        </section>

        <section className="system-section">
          <h3>Banco de Baterias</h3>
          <div className="system-grid">
            <label className="system-field">
              <span>Tecnologia (Eletroquímica)</span>
              <select
                value={draft.batteryTechnology || "lithium-ion"}
                onChange={(e) => handleChange("batteryTechnology", e.target.value)}
                className="pv-input"
              >
                <option value="lithium-ion">Lítio-Íon (NMC/LFP)</option>
                <option value="lead-acid">Chumbo-Ácido</option>
              </select>
            </label>
            <label className="system-field">
              <span>Capacidade Útil (kWh)</span>
              <div className="system-input-unit">
                <input
                  type="number"
                  min="0"
                  step="0.1"
                  value={draft.batteryCapacityKwh}
                  onChange={(e) =>
                    handleChange("batteryCapacityKwh", e.target.valueAsNumber)
                  }
                />
                <span>kWh</span>
              </div>
            </label>
            <label className="system-field">
              <span>Eficiência Round-Trip</span>
              <div className="system-input-unit">
                <input
                  type="number"
                  min="1"
                  max="100"
                  step="0.1"
                  value={draft.batteryEfficiencyPercent}
                  onChange={(e) =>
                    handleChange(
                      "batteryEfficiencyPercent",
                      e.target.valueAsNumber,
                    )
                  }
                />
                <span>%</span>
              </div>
            </label>
            <label className="system-field">
              <span>Vida Útil Nominal (Ciclos 100% DoD)</span>
              <div className="system-input-unit">
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={draft.batteryCycleLifeFullEquivalent}
                  onChange={(e) =>
                    handleChange(
                      "batteryCycleLifeFullEquivalent",
                      e.target.valueAsNumber,
                    )
                  }
                />
                <span>ciclos</span>
              </div>
            </label>
            <label className="system-field">
              <span>Estratégia de Despacho (Time-of-Use)</span>
              <select
                value={draft.batteryDispatchStrategy ?? "self-consumption"}
                onChange={(e) =>
                  handleChange("batteryDispatchStrategy", e.target.value)
                }
                className="pv-input"
              >
                <option value="self-consumption">Autoconsumo Máximo</option>
                <option value="peak-shaving">Corte de Ponta (Peak Shaving)</option>
                <option value="tou">Arbitragem Tarifária (TOU)</option>
              </select>
            </label>
          </div>
        </section>
      </div>
    </div>
  );
}
