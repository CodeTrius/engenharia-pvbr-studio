import { useState, useMemo } from "react";
// `SolarProject` mora em dashboard.tsx; não existe módulo `./projects`. O tipo
// é importado como tipo, então o ciclo entre a tela e o painel que a monta
// desaparece na compilação — mesmo caminho que grid-access-studio já usa.
import type { SolarProject } from "./dashboard";
import {
  calculateRadialShortCircuit,
  SHORT_CIRCUIT_LIMITATIONS,
  type Busbar,
  type CableSegment,
  type ProtectionDevice,
} from "./electrical-grid";

function formatNumber(value: number | null | undefined, digits = 1) {
  if (value === null || value === undefined) return "-";
  return new Intl.NumberFormat("pt-BR", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

export default function ElectricalGridStudio({
  project,
  onBack,
  onSave,
}: {
  project: SolarProject;
  onBack: () => void;
  onSave: (nodes: Busbar[], lines: CableSegment[], protections: ProtectionDevice[]) => void;
}) {
  const [nodes, setNodes] = useState<Busbar[]>(project.system?.gridNodes ?? [
    { id: "pac", name: "Ponto de Acoplamento (PAC)", nominalVoltageV: 13800, type: "ac-pac" },
    { id: "qgbt", name: "QGBT Principal", nominalVoltageV: 380, type: "ac-qgbt" },
    { id: "inv-1", name: "Inversor 1", nominalVoltageV: 380, type: "ac-inverter" },
  ]);

  const [lines, setLines] = useState<CableSegment[]>(project.system?.gridLines ?? [
    { id: "c-pac-qgbt", sourceBusId: "qgbt", targetBusId: "pac", lengthMeters: 50, sectionSqmm: 240, material: "Al", ampacityA: 400, resistanceOhmsPerKm: 0.125, reactanceOhmsPerKm: 0.08 },
    { id: "c-qgbt-inv", sourceBusId: "inv-1", targetBusId: "qgbt", lengthMeters: 100, sectionSqmm: 70, material: "Cu", ampacityA: 200, resistanceOhmsPerKm: 0.268, reactanceOhmsPerKm: 0.08 },
  ]);

  const [protections, setProtections] = useState<ProtectionDevice[]>(project.system?.gridProtections ?? [
    { id: "dj-qgbt", busId: "qgbt", kind: "mccb", name: "Disjuntor Geral QGBT", nominalCurrentA: 400, breakingCapacityKa: 15 },
    { id: "dj-inv1", busId: "qgbt", kind: "mcb", name: "Disjuntor Inversor 1", nominalCurrentA: 125, breakingCapacityKa: 10 },
  ]);


  /**
   * Edição da topologia. `setNodes`, `setLines` e `setProtections` existiam e
   * nunca eram chamados: a tela mostrava a rede e ignorava qualquer alteração,
   * inclusive o botão Salvar, que gravava sempre o padrão.
   *
   * Campo numérico vazio vira 0 e não NaN — um NaN atravessaria até o cálculo
   * de curto e voltaria como recusa de impedância, mensagem que não ajudaria
   * quem só apagou o campo para redigitar.
   */
  const editNode = (id: string, field: keyof Busbar, value: string) =>
    setNodes((current) =>
      current.map((node) =>
        node.id === id
          ? { ...node, [field]: field === "nominalVoltageV" ? Number(value) || 0 : value }
          : node,
      ),
    );

  const editLine = (id: string, field: keyof CableSegment, value: string) =>
    setLines((current) =>
      current.map((line) =>
        line.id === id
          ? {
              ...line,
              [field]:
                field === "material" || field === "sourceBusId" || field === "targetBusId"
                  ? value
                  : Number(value) || 0,
            }
          : line,
      ),
    );

  const editProtection = (id: string, field: keyof ProtectionDevice, value: string) =>
    setProtections((current) =>
      current.map((device) =>
        device.id === id
          ? {
              ...device,
              [field]:
                field === "nominalCurrentA" || field === "breakingCapacityKa"
                  ? Number(value) || 0
                  : value,
            }
          : device,
      ),
    );

  const study = useMemo(
    () => calculateRadialShortCircuit(nodes, lines, protections),
    [nodes, lines, protections],
  );

  return (
    <div className="studio-layout">
      <header className="studio-header">
        <div>
          <button type="button" className="btn-back" onClick={onBack}>
            ← Voltar
          </button>
          <h1>Rede Elétrica Executiva</h1>
          <p className="subtitle">
            Curto-circuito trifásico radial e coordenação de proteção para <strong>{project.name}</strong>.
          </p>
        </div>
        <div style={{ display: "flex", gap: "0.5rem" }}>
          <button
            type="button"
            className="btn-primary"
            onClick={() => onSave(nodes, lines, protections)}
          >
            Salvar Rede
          </button>
        </div>
      </header>

      <main className="studio-main" style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>
        
        <section className="dashboard-panel">
          <h3>Topologia da Rede (Nós e Barras)</h3>
          <p className="subtitle">Os pontos de conexão onde o curto-circuito é avaliado.</p>
          <div className="table-responsive" style={{ marginTop: '1rem' }}>
            <table className="pv-table">
              <thead>
                <tr>
                  <th>Nó / Barra</th>
                  <th>Tipo</th>
                  <th>Tensão (V)</th>
                </tr>
              </thead>
              <tbody>
                {nodes.map(node => (
                  <tr key={node.id}>
                    <td><input aria-label={`Nome de ${node.name}`} value={node.name} onChange={(e) => editNode(node.id, "name", e.target.value)} /></td>
                    <td>{node.type}</td>
                    <td><input aria-label={`Tensão de ${node.name}`} type="number" min="0" value={node.nominalVoltageV} onChange={(e) => editNode(node.id, "nominalVoltageV", e.target.value)} /> V</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="dashboard-panel">
          <h3>Condutores e Linhas</h3>
          <p className="subtitle">Lances de cabo que compõem o unifilar.</p>
          <div className="table-responsive" style={{ marginTop: '1rem' }}>
            <table className="pv-table">
              <thead>
                <tr>
                  <th>Origem</th>
                  <th>Destino</th>
                  <th>Comprimento</th>
                  <th>Bitola / Material</th>
                  <th>Capacidade (Iz)</th>
                </tr>
              </thead>
              <tbody>
                {lines.map(line => {
                  const source = nodes.find(n => n.id === line.sourceBusId)?.name;
                  const target = nodes.find(n => n.id === line.targetBusId)?.name;
                  return (
                    <tr key={line.id}>
                      <td>{source}</td>
                      <td>{target}</td>
                      <td><input aria-label={`Comprimento do cabo ${line.id}`} type="number" min="0" value={line.lengthMeters} onChange={(e) => editLine(line.id, "lengthMeters", e.target.value)} /> m</td>
                      <td><input aria-label={`Bitola do cabo ${line.id}`} type="number" min="0" value={line.sectionSqmm} onChange={(e) => editLine(line.id, "sectionSqmm", e.target.value)} /> mm² {line.material}</td>
                      <td>{formatNumber(line.ampacityA, 0)} A</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="dashboard-panel">
          <h3>Dispositivos de Proteção</h3>
          <p className="subtitle">
            A capacidade de interrupção (Icu/Ics) é o que se compara contra o
            curto calculado abaixo. Editá-la aqui muda o veredito na mesma tela.
          </p>
          <div className="table-responsive" style={{ marginTop: "1rem" }}>
            <table className="pv-table">
              <thead>
                <tr>
                  <th>Dispositivo</th>
                  <th>Barramento</th>
                  <th>Tipo</th>
                  <th>Corrente nominal</th>
                  <th>Interrupção (Icu/Ics)</th>
                </tr>
              </thead>
              <tbody>
                {protections.map((device) => (
                  <tr key={device.id}>
                    <td>
                      <input
                        aria-label={`Nome de ${device.name}`}
                        value={device.name}
                        onChange={(event) =>
                          editProtection(device.id, "name", event.target.value)
                        }
                      />
                    </td>
                    <td>
                      {nodes.find((node) => node.id === device.busId)?.name ??
                        device.busId}
                    </td>
                    <td>{device.kind}</td>
                    <td>
                      <input
                        aria-label={`Corrente nominal de ${device.name}`}
                        type="number"
                        min="0"
                        value={device.nominalCurrentA}
                        onChange={(event) =>
                          editProtection(
                            device.id,
                            "nominalCurrentA",
                            event.target.value,
                          )
                        }
                      />{" "}
                      A
                    </td>
                    <td>
                      <input
                        aria-label={`Capacidade de interrupção de ${device.name}`}
                        type="number"
                        min="0"
                        step="0.5"
                        value={device.breakingCapacityKa}
                        onChange={(event) =>
                          editProtection(
                            device.id,
                            "breakingCapacityKa",
                            event.target.value,
                          )
                        }
                      />{" "}
                      kA
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="dashboard-panel">
          <h3>Curto-circuito trifásico e validação de proteção</h3>
          <p className="subtitle">Corrente de curto (Ik″) pela impedância dos cabos informados, contra a capacidade de ruptura (Icu/Ics) dos dispositivos. <strong>Não é a IEC 60909 completa</strong> — os limites estão listados abaixo da tabela.</p>
          <div className="table-responsive" style={{ marginTop: '1rem' }}>
            <table className="pv-table">
              <thead>
                <tr>
                  <th>Nó de Falta</th>
                  <th>Curto Simétrico (Ik″)</th>
                  <th>Pico (ip)</th>
                  <th>Potência (Sk″)</th>
                  <th>Coordenação de Proteção</th>
                </tr>
              </thead>
              <tbody>
                {study.results.map(res => {
                  const node = nodes.find(n => n.id === res.busId);
                  const fail = res.diagnostics.some(d => d.startsWith("[FALHA]"));
                  return (
                    <tr key={res.busId} className={fail ? "row-danger" : undefined}>
                      <td><strong>{node?.name}</strong></td>
                      <td style={{ color: "var(--color-red)" }}>{formatNumber(res.initialSymmetricalShortCircuitKa, 2)} kA</td>
                      <td>{formatNumber(res.peakShortCircuitKa, 2)} kA</td>
                      <td>{formatNumber(res.shortCircuitPowerMva, 2)} MVA</td>
                      <td>
                        {res.diagnostics.map((d, i) => (
                          <div key={i} style={{ color: d.startsWith("[FALHA]") ? "var(--color-red)" : "var(--color-green)", fontSize: "0.85rem" }}>
                            {d}
                          </div>
                        ))}
                        {res.diagnostics.length === 0 && <span style={{ color: "var(--text-muted)", fontSize: "0.85rem" }}>Nenhuma proteção associada.</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Barramentos que o modelo recusou. Aparecem nomeados porque a
              alternativa — sumir da tabela — deixaria o projetista achar que
              todos os nós foram verificados. */}
          {study.refusals.length > 0 && (
            <div style={{ marginTop: "1rem" }}>
              <h4>Não calculados ({study.refusals.length})</h4>
              <ul>
                {study.refusals.map((refusal) => (
                  <li key={refusal.busId} style={{ fontSize: "0.85rem" }}>
                    <strong>
                      {nodes.find((node) => node.id === refusal.busId)?.name ??
                        refusal.busId}
                    </strong>
                    : {refusal.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <details style={{ marginTop: "1rem" }}>
            <summary>
              O que este cálculo não faz ({SHORT_CIRCUIT_LIMITATIONS.length}{" "}
              limitações declaradas) · {study.modelVersion}
            </summary>
            <ul>
              {SHORT_CIRCUIT_LIMITATIONS.map((limitation) => (
                <li key={limitation} style={{ fontSize: "0.85rem" }}>
                  {limitation}
                </li>
              ))}
            </ul>
          </details>
        </section>
      </main>
    </div>
  );
}
