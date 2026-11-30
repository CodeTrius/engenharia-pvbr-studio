import { useMemo, useState } from "react";import type { SolarProject } from "./dashboard";
import {
  type ModuleLayoutConfiguration,
  type ModuleLayoutResult,
  normalizeModuleLayout,
  calculateModuleLayout,
  applyModuleLayoutShadePreset,
} from "./module-layout";

type ModuleLayoutStudioProps = {
  project: SolarProject;
  onBack: () => void;
  onSave: (moduleLayouts: Record<string, ModuleLayoutConfiguration>) => void;
};

export default function ModuleLayoutStudio({
  project,
  onBack,
  onSave,
}: ModuleLayoutStudioProps) {
  const subarrays = project.plantConfiguration?.subarrays ?? [];
  const [selectedSubarrayId, setSelectedSubarrayId] = useState(
    subarrays[0]?.id ?? "",
  );
  
  // State for all layouts in this session
  const [moduleLayouts, setModuleLayouts] = useState<Record<string, ModuleLayoutConfiguration>>(
    project.moduleLayouts ?? {}
  );
  
  const [moduleLayoutResults, setModuleLayoutResults] = useState<Record<string, ModuleLayoutResult>>({});

  const selectedSubarray = subarrays.find((s) => s.id === selectedSubarrayId) ?? subarrays[0];
  const electrical = selectedSubarray?.electrical ?? project.system;

  const layout = useMemo(() => {
    if (!selectedSubarray || !electrical) return null;
    return normalizeModuleLayout(moduleLayouts[selectedSubarray.id], selectedSubarray.id, electrical);
  }, [selectedSubarray, electrical, moduleLayouts]);

  const [preferredStringId, setPreferredStringId] = useState("");
  const selectedStringId = layout?.strings.some((string) => string.id === preferredStringId)
    ? preferredStringId
    : layout?.strings[0]?.id ?? "";
  const handleSave = () => {
    onSave(moduleLayouts);
  };

  const applyLayoutPreset = (preset: "clear" | "bottom-substring" | "one-module" | "row-edge") => {
    if (!layout || !selectedSubarray) return;
    const updated = applyModuleLayoutShadePreset(layout, preset);
    setModuleLayouts((curr) => ({ ...curr, [selectedSubarray.id]: updated }));
  };

  const toggleSubstring = (moduleId: string, substringIndex: number) => {
    if (!layout || !selectedSubarray) return;
    const updated = {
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
    };
    setModuleLayouts((curr) => ({ ...curr, [selectedSubarray.id]: updated }));
  };

  const runLayout = () => {
    if (!layout || !electrical || !selectedSubarray) return;
    const result = calculateModuleLayout(layout, electrical);
    setModuleLayoutResults((current) => ({
      ...current,
      [selectedSubarray.id]: result,
    }));
  };

  const number = (val: number | undefined, decimals = 1) =>
    val === undefined || isNaN(val)
      ? "-"
      : new Intl.NumberFormat("pt-BR", {
          minimumFractionDigits: decimals,
          maximumFractionDigits: decimals,
        }).format(val);

  if (!selectedSubarray || !electrical) {
    return (
      <div className="workspace-panel">
        <header className="workspace-header">
          <button className="button button-ghost" onClick={onBack}>← Voltar</button>
          <h2>Arranjo Físico (Module Layout)</h2>
        </header>
        <div className="engineering-empty">
          <strong>Nenhum campo configurado</strong>
          <p>Configure os campos FV e o arranjo elétrico primeiro.</p>
        </div>
      </div>
    );
  }

  const selectedString = layout?.strings.find((s) => s.id === selectedStringId) ?? layout?.strings[0];
  const layoutResult = moduleLayoutResults[selectedSubarray.id];

  return (
    <div className="workspace-panel">
      <header className="workspace-header">
        <div>
          <button className="button button-ghost" onClick={onBack}>← Voltar</button>
          <div className="title-group">
            <span className="eyebrow">ESTÚDIO DE DETALHAMENTO</span>
            <h2>Arranjo Físico e Sombreamento</h2>
          </div>
        </div>
        <button className="button button-primary" onClick={handleSave}>
          Salvar Configurações
        </button>
      </header>

      <main className="engineering-panel-grid" style={{ padding: '2rem' }}>
        <section className="engineering-card" style={{ gridColumn: '1 / -1' }}>
          <span className="engineering-card-index">CONFIGURAÇÃO DE STRINGS</span>
          <h2>Atribuição e Análise de Mismatch</h2>
          
          <div className="engineering-field-row" style={{ marginTop: '1rem', marginBottom: '1rem' }}>
            <label className="engineering-field">
              <span>Campo (Subarranjo)</span>
              <select value={selectedSubarrayId} onChange={(e) => setSelectedSubarrayId(e.target.value)}>
                {subarrays.map((s) => (
                  <option key={s.id} value={s.id}>{s.label}</option>
                ))}
              </select>
            </label>
            
            <label className="engineering-field">
              <span>Selecionar String</span>
              <select value={selectedStringId} onChange={(e) => setPreferredStringId(e.target.value)}>                {layout?.strings.map((s) => (
                  <option key={s.id} value={s.id}>{s.id}</option>
                ))}
              </select>
            </label>
            
            <div className="engineering-field">
              <span>Testes Rápidos de Sombra</span>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <button className="button button-outline" onClick={() => applyLayoutPreset("clear")}>Limpar</button>
                <button className="button button-outline" onClick={() => applyLayoutPreset("bottom-substring")}>Sombra Base</button>
                <button className="button button-outline" onClick={() => applyLayoutPreset("one-module")}>Módulo 1</button>
              </div>
            </div>
            
            <div className="engineering-field">
              <span>Cálculo I-V</span>
              <button className="button button-primary" onClick={runLayout}>Analisar Mismatch</button>
            </div>
          </div>

          {selectedString ? (
            <>
              <div className="engineering-layout-head">
                <div>
                  <span>STRING SELECIONADA</span>
                  <strong>{selectedString.id}</strong>
                </div>
                <small>MPPT {selectedString.mpptIndex + 1}</small>
              </div>
              <div className="engineering-module-strip">
                {selectedString.modules.map((module) => (
                  <div className="engineering-module" key={module.id}>
                    <span>{module.column + 1}</span>
                    <div>
                      {module.substringIrradianceFactors.map((factor, index) => (
                        <button
                          type="button"
                          key={index}
                          className={factor < 0.5 ? "engineering-substring engineering-substring-shaded" : "engineering-substring"}
                          onClick={() => toggleSubstring(module.id, index)}
                          title={`Clique para sombrear o Diodo ${index + 1}`}
                        >
                          <i style={{ opacity: Math.max(0.12, factor) }} />
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              {layoutResult ? (
                <div className="engineering-layout-result" style={{ marginTop: '2rem' }}>
                  <div className="engineering-metric-grid">
                    <div><span>Potência ideal</span><strong>{number(layoutResult.idealUnshadedPowerW / 1000, 2)} kW</strong></div>
                    <div><span>Potência no MPPT</span><strong>{number(layoutResult.arrayMppPowerW / 1000, 2)} kW</strong></div>
                    <div><span>Perda total</span><strong>{number(layoutResult.totalLossPercent, 2)}%</strong></div>
                    <div><span>Mismatch elétrico</span><strong>{number(layoutResult.electricalMismatchPercentOfAvailable, 2)}%</strong></div>
                  </div>
                  <div className="engineering-loss-stack" style={{ marginTop: '1rem' }}>
                    <span style={{ width: `${Math.min(100, (layoutResult.opticalShadingLossW / Math.max(1, layoutResult.totalLossW)) * 100)}%`, background: '#f59e0b' }} title="Sombra Ótica">Sombra</span>
                    <span style={{ width: `${Math.min(100, (layoutResult.seriesMismatchLossW / Math.max(1, layoutResult.totalLossW)) * 100)}%`, background: '#ef4444' }} title="Mismatch Série">Série</span>
                    <span style={{ width: `${Math.min(100, (layoutResult.parallelMismatchLossW / Math.max(1, layoutResult.totalLossW)) * 100)}%`, background: '#3b82f6' }} title="Mismatch Paralelo MPPT">MPPT</span>
                  </div>
                  <p style={{ marginTop: '1rem', fontSize: '0.85rem', color: '#666' }}>
                    * Estes testes ilustram o acionamento dos diodos de bypass e a perda não-linear. O cálculo real de perda elétrica ao longo do ano utilizará esta topologia.
                  </p>
                </div>
              ) : (
                <div className="engineering-empty" style={{ marginTop: '2rem' }}>
                  <strong>Pronto para análise</strong>
                  <p>Aplique uma sombra nos módulos acima e clique em &quot;Analisar Mismatch&quot; para calcular a perda exata baseada na curva I-V e nos diodos de bypass.</p>                </div>
              )}
            </>
          ) : (
            <div className="engineering-empty">
              <strong>Nenhuma string</strong>
              <p>O campo elétrico não possui módulos configurados.</p>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
