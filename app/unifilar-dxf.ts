import {
  type ElectricalConfiguration,
  resolveInverter,
  calculateElectricalDesign,
} from "./electrical.ts";
import { normalizeGridNetwork } from "./grid-network.ts";

function formatNumber(value: number | undefined, digits = 1) {
  if (value === undefined) return "-";
  return value.toLocaleString("pt-BR", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

class DxfBuilder {
  private lines: string[] = [];
  
  constructor() {
    this.lines.push("  0", "SECTION", "  2", "ENTITIES");
  }

  // In AutoCAD, Y grows upwards. SVG Y grows downwards. We flip Y.
  
  public addLine(x1: number, y1: number, x2: number, y2: number) {
    this.lines.push(
      "  0", "LINE",
      "  8", "0",
      " 10", x1.toFixed(3), " 20", (-y1).toFixed(3), " 30", "0.0",
      " 11", x2.toFixed(3), " 21", (-y2).toFixed(3), " 31", "0.0"
    );
  }

  public addRect(x: number, y: number, width: number, height: number) {
    // Top line
    this.addLine(x, y, x + width, y);
    // Right line
    this.addLine(x + width, y, x + width, y + height);
    // Bottom line
    this.addLine(x + width, y + height, x, y + height);
    // Left line
    this.addLine(x, y + height, x, y);
  }

  public addText(text: string, x: number, y: number, height: number = 10, align: "left" | "center" | "right" = "left") {
    let alignGroup = "";
    if (align === "center") alignGroup = " 72\n  1\n 11\n" + x.toFixed(3) + "\n 21\n" + (-y).toFixed(3) + "\n 31\n0.0";
    if (align === "right") alignGroup = " 72\n  2\n 11\n" + x.toFixed(3) + "\n 21\n" + (-y).toFixed(3) + "\n 31\n0.0";

    this.lines.push(
      "  0", "TEXT",
      "  8", "0",
      " 10", x.toFixed(3), " 20", (-y).toFixed(3), " 30", "0.0",
      " 40", height.toFixed(3),
      "  1", text,
      ...alignGroup.split("\n").filter(Boolean)
    );
  }

  public build(): string {
    this.lines.push("  0", "ENDSEC", "  0", "EOF");
    return this.lines.join("\r\n") + "\r\n";
  }
}

export function generateUnifilarDxf(configuration: ElectricalConfiguration): string {
  const dxf = new DxfBuilder();
  
  const calculation = calculateElectricalDesign(configuration);
  const inverter = resolveInverter(configuration);
  const gridNetwork = normalizeGridNetwork(configuration.gridNetwork);
  const hasGridNetwork = gridNetwork.enabled;
  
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
  const reactiveLabel = `${formatNumber(calculation.reactivePowerKvar, 1)} kvar - FP ${formatNumber(
    calculation.apparentPowerKva > 0
      ? calculation.activePowerAfterReactiveLimitKw / calculation.apparentPowerKva
      : 1,
    3,
  )}`;

  dxf.addText("DIAGRAMA UNIFILAR FUNCIONAL", 24, 24, 12, "left");
  dxf.addText(`${configuration.gridPhaseCount === 1 ? "1f" : "3f"} - ${configuration.gridVoltageV ?? 380} V`, 796, 24, 9, "right");

  dxf.addLine(100, busY, 710, busY);

  const drawDevice = (x: number, y: number, width: number, label: string, detail: string) => {
    dxf.addRect(x, y, width, 58);
    dxf.addText(label, x + width / 2, y + 23, 10, "center");
    dxf.addText(detail, x + width / 2, y + 41, 8.5, "center");
  };

  drawDevice(22, busY - 29, 78, "ARRANJO FV", `${configuration.totalStrings} x ${configuration.modulesPerString} mod.`);
  drawDevice(130, busY - 29, 92, "PROTECAO CC", "Fusivel/DPS");
  drawDevice(252, busY - 29, 106, "INVERSOR", `${configuration.inverterCount} x ${inverter.nominalAcKw} kVA`);
  drawDevice(388, busY - 29, 94, "PROTECAO CA", "Disjuntor/DPS");
  drawDevice(512, busY - 29, 82, "MEDICAO", "P / Q / E");
  drawDevice(624, busY - 29, 94, gridLabel.toUpperCase(), `${configuration.gridVoltageV ?? 380} V`);

  dxf.addText(`${formatNumber(calculation.dcPowerKw, 1)} kWp`, 61, 174, 9, "center");
  dxf.addText(reactiveLabel, 305, 174, 9, "center");
  dxf.addText(`S pico ${formatNumber(calculation.apparentPowerKva, 1)} kVA`, 553, 174, 9, "center");

  if (hasGridNetwork) {
    dxf.addText(`REDE RADIAL MT/AT - ${gridNetwork.buses.length} BARRAS - ${gridNetwork.branches.length} RAMOS`, 24, 198, 9, "left");
    gridNetwork.branches.slice(0, 4).forEach((branch, index) => {
      const x = 24 + index * 193;
      const y = 211;
      dxf.addRect(x, y, 181, 36);
      dxf.addText(`${branch.kind === "cable" ? "LINHA" : "TRAFO"} - ${branch.label.slice(0, 19)}`, x + 8, y + 14, 8.5, "left");
      dxf.addText(`${branch.fromBusId} -> ${branch.toBusId}`, x + 8, y + 28, 7.8, "left");
    });
  }

  if (acSegments.length > 0) {
    const startY = hasGridNetwork ? 270 : 194;
    dxf.addText("CIRCUITO CA POR TRECHO", 128, startY, 9, "left");
    acSegments.slice(0, 4).forEach((segment, index) => {
      const x = 128 + (index % 2) * 330;
      const y = startY + 18 + Math.floor(index / 2) * 17;
      dxf.addText(`${segment.label}: I ${formatNumber(segment.currentA, 1)} A - dV ${formatNumber(segment.voltageDropPercent, 2)}%`, x, y, 8.5, "left");
    });
  }

  return dxf.build();
}
