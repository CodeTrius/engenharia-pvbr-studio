export const GRID_NETWORK_MODEL_VERSION = "PVBR Radial Grid 0.1";

export type GridBus = {
  id: string;
  label: string;
  nominalVoltageKv: number;
};

export type GridCableBranch = {
  id: string;
  kind: "cable";
  label: string;
  fromBusId: string;
  toBusId: string;
  lengthKm: number;
  parallelCircuits: number;
  resistanceOhmPerKm: number;
  reactanceOhmPerKm: number;
  ampacityA: number;
};

export type GridTransformerBranch = {
  id: string;
  kind: "transformer";
  label: string;
  fromBusId: string;
  toBusId: string;
  nominalPowerKva: number;
  ironLossKw: number;
  copperLossKwAtNominal: number;
  impedancePercent: number;
  resistiveSharePercent: number;
};

export type GridBranch = GridCableBranch | GridTransformerBranch;

export type GridTerminalAllocation = {
  busId: string;
  powerFraction: number;
};

export type GridNetworkConfiguration = {
  schemaVersion: 1;
  enabled: boolean;
  sourceBusId: string;
  buses: GridBus[];
  branches: GridBranch[];
  terminalAllocations: GridTerminalAllocation[];
  sourceVoltagePu: number;
  minimumVoltagePu: number;
  maximumVoltagePu: number;
};

export type GridNetworkIssue = {
  id: string;
  severity: "error" | "warning";
  message: string;
};

export type GridBranchResult = {
  id: string;
  kind: GridBranch["kind"];
  label: string;
  fromBusId: string;
  toBusId: string;
  inputActivePowerKw: number;
  inputReactivePowerKvar: number;
  outputActivePowerKw: number;
  outputReactivePowerKvar: number;
  activeLossKw: number;
  currentA: number;
  ampacityUtilizationPercent: number | null;
  sendingVoltagePu: number;
  receivingVoltagePu: number;
};

export type GridNetworkResult = {
  modelVersion: typeof GRID_NETWORK_MODEL_VERSION;
  inputActivePowerKw: number;
  inputReactivePowerKvar: number;
  outputActivePowerKw: number;
  outputReactivePowerKvar: number;
  activeLossKw: number;
  minimumVoltagePu: number;
  maximumVoltagePu: number;
  maximumAmpacityUtilizationPercent: number;
  branchResults: GridBranchResult[];
  busVoltagesPu: Record<string, number>;
  warnings: string[];
};

const clamp = (value: number, minimum: number, maximum: number) =>
  Math.min(maximum, Math.max(minimum, value));

export function createDefaultGridNetwork(): GridNetworkConfiguration {
  return {
    schemaVersion: 1,
    enabled: false,
    sourceBusId: "pcc-13k8",
    sourceVoltagePu: 1,
    minimumVoltagePu: 0.95,
    maximumVoltagePu: 1.05,
    buses: [
      { id: "pcc-13k8", label: "Ponto de conexão 13,8 kV", nominalVoltageKv: 13.8 },
      { id: "collector-13k8", label: "Barramento coletor 13,8 kV", nominalVoltageKv: 13.8 },
      { id: "qgbt-038", label: "QGBT 380 V", nominalVoltageKv: 0.38 },
    ],
    branches: [
      {
        id: "feeder-1",
        kind: "cable",
        label: "Alimentador coletor MT",
        fromBusId: "pcc-13k8",
        toBusId: "collector-13k8",
        lengthKm: 1,
        parallelCircuits: 1,
        resistanceOhmPerKm: 0.125,
        reactanceOhmPerKm: 0.1,
        ampacityA: 300,
      },
      {
        id: "trafo-1",
        kind: "transformer",
        label: "Transformador elevador",
        fromBusId: "collector-13k8",
        toBusId: "qgbt-038",
        nominalPowerKva: 1000,
        ironLossKw: 1.2,
        copperLossKwAtNominal: 9,
        impedancePercent: 6,
        resistiveSharePercent: 18,
      },
    ],
    terminalAllocations: [{ busId: "qgbt-038", powerFraction: 1 }],
  };
}

export function normalizeGridNetwork(
  input: GridNetworkConfiguration | null | undefined,
): GridNetworkConfiguration {
  const fallback = createDefaultGridNetwork();
  if (!input || typeof input !== "object") return fallback;
  return {
    schemaVersion: 1,
    enabled: input.enabled === true,
    sourceBusId: String(input.sourceBusId || fallback.sourceBusId),
    sourceVoltagePu: Number.isFinite(input.sourceVoltagePu) ? input.sourceVoltagePu : 1,
    minimumVoltagePu: Number.isFinite(input.minimumVoltagePu) ? input.minimumVoltagePu : 0.95,
    maximumVoltagePu: Number.isFinite(input.maximumVoltagePu) ? input.maximumVoltagePu : 1.05,
    buses: Array.isArray(input.buses) ? input.buses.map((bus) => ({
      id: String(bus.id), label: String(bus.label), nominalVoltageKv: Number(bus.nominalVoltageKv),
    })) : fallback.buses,
    branches: Array.isArray(input.branches) ? input.branches.map((branch) =>
      branch.kind === "cable"
        ? { ...branch, kind: "cable", lengthKm: Number(branch.lengthKm), parallelCircuits: Math.round(Number(branch.parallelCircuits)), resistanceOhmPerKm: Number(branch.resistanceOhmPerKm), reactanceOhmPerKm: Number(branch.reactanceOhmPerKm), ampacityA: Number(branch.ampacityA) }
        : { ...branch, kind: "transformer", nominalPowerKva: Number(branch.nominalPowerKva), ironLossKw: Number(branch.ironLossKw), copperLossKwAtNominal: Number(branch.copperLossKwAtNominal), impedancePercent: Number(branch.impedancePercent), resistiveSharePercent: Number(branch.resistiveSharePercent) },
    ) : fallback.branches,
    terminalAllocations: Array.isArray(input.terminalAllocations)
      ? input.terminalAllocations.map((terminal) => ({ busId: String(terminal.busId), powerFraction: Number(terminal.powerFraction) }))
      : fallback.terminalAllocations,
  };
}

export function validateGridNetwork(configuration: GridNetworkConfiguration) {
  const network = normalizeGridNetwork(configuration);
  const issues: GridNetworkIssue[] = [];
  const busIds = new Set(network.buses.map((bus) => bus.id));
  if (busIds.size !== network.buses.length) issues.push({ id: "bus-id", severity: "error", message: "Os IDs das barras devem ser únicos." });
  if (!busIds.has(network.sourceBusId)) issues.push({ id: "source-bus", severity: "error", message: "A barra fonte não existe." });
  if (network.buses.some((bus) => !Number.isFinite(bus.nominalVoltageKv) || bus.nominalVoltageKv <= 0)) issues.push({ id: "bus-voltage", severity: "error", message: "Toda barra exige tensão nominal positiva." });
  const incoming = new Map<string, number>();
  for (const branch of network.branches) {
    if (!busIds.has(branch.fromBusId) || !busIds.has(branch.toBusId) || branch.fromBusId === branch.toBusId) issues.push({ id: `branch-${branch.id}`, severity: "error", message: `${branch.label}: revise as barras de origem e destino.` });
    incoming.set(branch.toBusId, (incoming.get(branch.toBusId) ?? 0) + 1);
    if (branch.kind === "cable" && (branch.lengthKm < 0 || branch.parallelCircuits < 1 || branch.resistanceOhmPerKm < 0 || branch.reactanceOhmPerKm < 0 || branch.ampacityA <= 0)) issues.push({ id: `cable-${branch.id}`, severity: "error", message: `${branch.label}: parâmetros de cabo inválidos.` });
    if (branch.kind === "transformer" && (branch.nominalPowerKva <= 0 || branch.ironLossKw < 0 || branch.copperLossKwAtNominal < 0 || branch.impedancePercent <= 0)) issues.push({ id: `transformer-${branch.id}`, severity: "error", message: `${branch.label}: parâmetros do transformador inválidos.` });
  }
  for (const bus of network.buses) if (bus.id !== network.sourceBusId && incoming.get(bus.id) !== 1) issues.push({ id: `radial-${bus.id}`, severity: "error", message: `${bus.label}: a rede radial exige exatamente um ramo de entrada.` });
  const terminalSum = network.terminalAllocations.reduce((sum, terminal) => sum + terminal.powerFraction, 0);
  if (network.terminalAllocations.some((terminal) => !busIds.has(terminal.busId) || terminal.powerFraction < 0) || Math.abs(terminalSum - 1) > 1e-6) issues.push({ id: "terminals", severity: "error", message: "As alocações terminais devem usar barras válidas e somar 100%." });
  if (!(network.minimumVoltagePu > 0 && network.minimumVoltagePu < network.maximumVoltagePu)) issues.push({ id: "voltage-band", severity: "error", message: "A faixa de tensão em pu é inválida." });
  return issues;
}

export function calculateRadialGridNetwork(
  configuration: GridNetworkConfiguration,
  terminalActivePowerKw: number,
  terminalReactivePowerKvar: number,
): GridNetworkResult {
  const network = normalizeGridNetwork(configuration);
  const error = validateGridNetwork(network).find((issue) => issue.severity === "error");
  if (error) throw new Error(error.message);
  if (!network.enabled) return { modelVersion: GRID_NETWORK_MODEL_VERSION, inputActivePowerKw: terminalActivePowerKw, inputReactivePowerKvar: terminalReactivePowerKvar, outputActivePowerKw: terminalActivePowerKw, outputReactivePowerKvar: terminalReactivePowerKvar, activeLossKw: 0, minimumVoltagePu: 1, maximumVoltagePu: 1, maximumAmpacityUtilizationPercent: 0, branchResults: [], busVoltagesPu: { [network.sourceBusId]: 1 }, warnings: [] };
  const buses = new Map(network.buses.map((bus) => [bus.id, bus]));
  const outgoing = new Map<string, GridBranch[]>();
  for (const branch of network.branches) outgoing.set(branch.fromBusId, [...(outgoing.get(branch.fromBusId) ?? []), branch]);
  const allocation = new Map(network.terminalAllocations.map((terminal) => [terminal.busId, terminal.powerFraction]));
  const order: GridBranch[] = [];
  const visited = new Set<string>();
  const visit = (busId: string) => {
    if (visited.has(busId)) throw new Error("A topologia contém ciclo ou ramo duplicado.");
    visited.add(busId);
    for (const branch of outgoing.get(busId) ?? []) { order.push(branch); visit(branch.toBusId); }
  };
  visit(network.sourceBusId);
  if (visited.size !== network.buses.length) throw new Error("Há barras desconectadas da fonte.");
  const downstreamFraction = new Map<string, number>();
  const fractionAt = (busId: string): number => {
    const cached = downstreamFraction.get(busId); if (cached !== undefined) return cached;
    const value = (allocation.get(busId) ?? 0) + (outgoing.get(busId) ?? []).reduce((sum, branch) => sum + fractionAt(branch.toBusId), 0);
    downstreamFraction.set(busId, value); return value;
  };
  fractionAt(network.sourceBusId);
  const busVoltagesPu: Record<string, number> = { [network.sourceBusId]: network.sourceVoltagePu };
  const branchResults: GridBranchResult[] = [];
  for (const branch of order) {
    const from = buses.get(branch.fromBusId)!;
    const to = buses.get(branch.toBusId)!;
    const fraction = fractionAt(branch.toBusId);
    const activeKw = terminalActivePowerKw * fraction;
    const reactiveKvar = terminalReactivePowerKvar * fraction;
    const apparentKva = Math.hypot(activeKw, reactiveKvar);
    const sendingPu = busVoltagesPu[branch.fromBusId] ?? 1;
    const currentA = apparentKva / (Math.sqrt(3) * Math.max(1e-6, to.nominalVoltageKv));
    let activeLossKw = 0;
    let voltageDropPu = 0;
    let ampacityUtilizationPercent: number | null = null;
    if (branch.kind === "cable") {
      const parallel = Math.max(1, branch.parallelCircuits);
      const resistance = branch.resistanceOhmPerKm * branch.lengthKm / parallel;
      const reactance = branch.reactanceOhmPerKm * branch.lengthKm / parallel;
      activeLossKw = (3 * currentA * currentA * resistance) / 1000;
      voltageDropPu = (activeKw * resistance + reactiveKvar * reactance) / Math.max(1e-6, from.nominalVoltageKv * from.nominalVoltageKv * 1000);
      ampacityUtilizationPercent = currentA / (branch.ampacityA * parallel) * 100;
    } else {
      const loading = apparentKva / branch.nominalPowerKva;
      activeLossKw = branch.ironLossKw + branch.copperLossKwAtNominal * loading * loading;
      const resistancePu = branch.impedancePercent / 100 * branch.resistiveSharePercent / 100;
      const reactancePu = Math.sqrt(Math.max(0, Math.pow(branch.impedancePercent / 100, 2) - resistancePu * resistancePu));
      const base = Math.max(1e-6, branch.nominalPowerKva);
      voltageDropPu = (activeKw / base) * resistancePu + (reactiveKvar / base) * reactancePu;
      ampacityUtilizationPercent = loading * 100;
    }
    // Potência ativa positiva representa geração injetada no terminal. Em uma
    // rede radial exportadora, a tensão cresce em direção à usina.
    const receivingPu = clamp(sendingPu + voltageDropPu, 0, 2);
    busVoltagesPu[branch.toBusId] = receivingPu;
    branchResults.push({ id: branch.id, kind: branch.kind, label: branch.label, fromBusId: branch.fromBusId, toBusId: branch.toBusId, inputActivePowerKw: activeKw, inputReactivePowerKvar: reactiveKvar, outputActivePowerKw: Math.max(0, activeKw - activeLossKw), outputReactivePowerKvar: reactiveKvar, activeLossKw, currentA, ampacityUtilizationPercent, sendingVoltagePu: sendingPu, receivingVoltagePu: receivingPu });
  }
  const activeLossKw = branchResults.reduce((sum, result) => sum + result.activeLossKw, 0);
  const voltages = Object.values(busVoltagesPu);
  const minimumVoltagePu = Math.min(...voltages);
  const maximumVoltagePu = Math.max(...voltages);
  const maximumAmpacityUtilizationPercent = Math.max(0, ...branchResults.map((result) => result.ampacityUtilizationPercent ?? 0));
  const warnings = [
    ...(minimumVoltagePu < network.minimumVoltagePu || maximumVoltagePu > network.maximumVoltagePu ? [`A tensão calculada ficou entre ${minimumVoltagePu.toFixed(3)} e ${maximumVoltagePu.toFixed(3)} pu, fora da faixa configurada.`] : []),
    ...(maximumAmpacityUtilizationPercent > 100 ? [`A utilização máxima de cabo/transformador atingiu ${maximumAmpacityUtilizationPercent.toFixed(1)}%.`] : []),
  ];
  return { modelVersion: GRID_NETWORK_MODEL_VERSION, inputActivePowerKw: terminalActivePowerKw, inputReactivePowerKvar: terminalReactivePowerKvar, outputActivePowerKw: Math.max(0, terminalActivePowerKw - activeLossKw), outputReactivePowerKvar: terminalReactivePowerKvar, activeLossKw, minimumVoltagePu, maximumVoltagePu, maximumAmpacityUtilizationPercent, branchResults, busVoltagesPu, warnings };
}
