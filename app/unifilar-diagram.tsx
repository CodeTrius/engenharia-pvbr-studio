import {
  type ElectricalConfiguration,
  resolveInverter,
  resolveBattery,
  calculateElectricalDesign,
} from "./electrical";
import { normalizeGridNetwork } from "./grid-network";

function formatNumber(value: number | undefined, digits = 1) {
  if (value === undefined) return "-";
  return value.toLocaleString("pt-BR", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export interface UnifilarDiagramProps {
  configuration: ElectricalConfiguration;
  width?: number;
  height?: number;
}

function Device({
  x,
  y,
  width,
  label,
  detail,
  color,
}: {
  x: number;
  y: number;
  width: number;
  label: string;
  detail: string;
  color: string;
}) {
  return (
    <g transform={`translate(${x}, ${y})`}>
      <rect width={width} height="58" rx="5" fill="#fff" stroke={color} strokeWidth="1.6" />
      <text x={width / 2} y="23" textAnchor="middle" fontSize="10" fontWeight="700" fill={color}>{label}</text>
      <text x={width / 2} y="41" textAnchor="middle" fontSize="8.5" fill="#55606f">{detail}</text>
    </g>
  );
}

export function UnifilarDiagram({
  configuration,
  width = 760,
  height = 280,
}: UnifilarDiagramProps) {
  const calculation = calculateElectricalDesign(configuration);
  const inverter = resolveInverter(configuration);
  const battery = resolveBattery(configuration);
  const hasBattery = Boolean(
    battery &&
      configuration.batteryId &&
      (configuration.systemType === "off-grid" || configuration.systemType === "hybrid"),
  );
  const gridNetwork = normalizeGridNetwork(configuration.gridNetwork);
  const hasGridNetwork = gridNetwork.enabled;
  const viewWidth = 820;
  const viewHeight = hasBattery || hasGridNetwork ? 330 : 235;
  const busY = 105;
  const gridLabel =
    configuration.systemType === "off-grid"
      ? "Quadro de cargas"
      : configuration.systemType === "pumping"
        ? "Motobomba"
        : hasGridNetwork
          ? "Rede MT/AT"
          : "Rede / PCC";
  const acSegments = calculation.acCircuit?.segments ?? [];
  const reactiveLabel = `${formatNumber(calculation.reactivePowerKvar, 1)} kvar · FP ${formatNumber(
    calculation.apparentPowerKva > 0
      ? calculation.activePowerAfterReactiveLimitKw / calculation.apparentPowerKva
      : 1,
    3,
  )}`;

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${viewWidth} ${viewHeight}`}
      role="img"
      aria-labelledby="unifilar-title unifilar-description"
      style={{ fontFamily: "Arial, sans-serif", background: "#fff", border: "1px solid #dfe4ea", borderRadius: 8 }}
    >
      <title id="unifilar-title">Diagrama unifilar do sistema fotovoltaico</title>
      <desc id="unifilar-description">
        Arranjo fotovoltaico, proteção em corrente contínua, inversores, proteção em corrente alternada, medição, circuitos e ponto de conexão.
      </desc>
      <defs>
        <marker id="unifilar-arrow" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">
          <polygon points="0 0, 8 3, 0 6" fill="#344054" />
        </marker>
      </defs>

      <text x="24" y="24" fontSize="12" fontWeight="700" fill="#182230">DIAGRAMA UNIFILAR FUNCIONAL</text>
      <text x="796" y="24" textAnchor="end" fontSize="9" fill="#667085">
        {configuration.gridPhaseCount === 1 ? "1φ" : "3φ"} · {configuration.gridVoltageV ?? 380} V
      </text>

      <line x1="100" y1={busY} x2="710" y2={busY} stroke="#344054" strokeWidth="2" markerEnd="url(#unifilar-arrow)" />

      <Device x={22} y={busY - 29} width={78} label="ARRANJO FV" detail={`${configuration.totalStrings} × ${configuration.modulesPerString} módulos`} color="#175cd3" />
      <Device x={130} y={busY - 29} width={92} label="PROTEÇÃO CC" detail="Fusível · DPS · Seccionador" color="#b42318" />
      <Device x={252} y={busY - 29} width={106} label="INVERSOR" detail={`${configuration.inverterCount} × ${inverter.nominalAcKw} kVA`} color="#b54708" />
      <Device x={388} y={busY - 29} width={94} label="PROTEÇÃO CA" detail="Disjuntor · DPS · Relé" color="#7a5af8" />
      <Device x={512} y={busY - 29} width={82} label="MEDIÇÃO" detail="P · Q · energia" color="#087e8b" />
      <Device x={624} y={busY - 29} width={94} label={gridLabel.toUpperCase()} detail={`${configuration.gridVoltageV ?? 380} V`} color="#067647" />

      <text x="61" y="174" textAnchor="middle" fontSize="9" fill="#475467">
        {formatNumber(calculation.dcPowerKw, 1)} kWp
      </text>
      <text x="305" y="174" textAnchor="middle" fontSize="9" fill="#475467">
        {reactiveLabel}
      </text>
      <text x="553" y="174" textAnchor="middle" fontSize="9" fill="#475467">
        S pico {formatNumber(calculation.apparentPowerKva, 1)} kVA
      </text>

      {hasGridNetwork && (
        <g transform="translate(24, 198)">
          <text x="0" y="0" fontSize="9" fontWeight="700" fill="#344054">
            REDE RADIAL MT/AT · {gridNetwork.buses.length} BARRAS · {gridNetwork.branches.length} RAMOS
          </text>
          {gridNetwork.branches.slice(0, 4).map((branch, index) => (
            <g key={branch.id} transform={`translate(${index * 193}, 13)`}>
              <rect width="181" height="36" rx="4" fill="#f8fafc" stroke="#cbd5e1" />
              <text x="8" y="14" fontSize="8.5" fontWeight="700" fill="#344054">
                {branch.kind === "cable" ? "LINHA" : "TRAFO"} · {branch.label.slice(0, 19)}
              </text>
              <text x="8" y="28" fontSize="7.8" fill="#667085">
                {branch.fromBusId} → {branch.toBusId}
              </text>
            </g>
          ))}
        </g>
      )}

      {acSegments.length > 0 ? (
        <g transform={`translate(128, ${hasGridNetwork ? 270 : 194})`}>
          <text x="0" y="0" fontSize="9" fontWeight="700" fill="#344054">CIRCUITO CA POR TRECHO</text>
          {acSegments.slice(0, 4).map((segment, index) => (
            <text key={segment.id} x={(index % 2) * 330} y={18 + Math.floor(index / 2) * 17} fontSize="8.5" fill="#475467">
              {segment.label}: I {formatNumber(segment.currentA, 1)} A · ΔV {formatNumber(segment.voltageDropPercent, 2)}% · perda {formatNumber(segment.activeLossKw, 2)} kW
            </text>
          ))}
        </g>
      ) : (
        <text x="410" y={hasGridNetwork ? 286 : 210} textAnchor="middle" fontSize="9" fill="#667085">
          Circuito CA detalhado não informado; a simulação usa a perda percentual configurada em Perdas.
        </text>
      )}

      {hasBattery && battery && (
        <g>
          <line x1="305" y1={busY + 29} x2="305" y2={hasGridNetwork ? 300 : 255} stroke="#175cd3" strokeWidth="2" />
          <Device
            x={250}
            y={hasGridNetwork ? 275 : 230}
            width={110}
            label="BATERIA + BMS"
            detail={`${configuration.batteryCount ?? 1} × ${battery.capacityAh} Ah`}
            color="#175cd3"
          />
          <text x="372" y={hasGridNetwork ? 308 : 263} fontSize="8.5" fill="#475467">proteção e conversor bidirecional</text>
        </g>
      )}
    </svg>
  );
}
