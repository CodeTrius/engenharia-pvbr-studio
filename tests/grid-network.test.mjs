import assert from "node:assert/strict";
import test from "node:test";
import { calculateRadialGridNetwork, createDefaultGridNetwork, validateGridNetwork } from "../app/grid-network.ts";

test("rede radial calcula perdas, queda de tensão e carregamento", () => {
  const network = createDefaultGridNetwork();
  network.enabled = true;
  const result = calculateRadialGridNetwork(network, 500, 120);
  assert.ok(result.activeLossKw > 1.2);
  assert.ok(result.outputActivePowerKw < 500);
  assert.ok(result.maximumVoltagePu > 1);
  assert.equal(result.branchResults.length, 2);
});

test("rede radial bloqueia barra órfã e alocação inconsistente", () => {
  const network = createDefaultGridNetwork();
  network.buses.push({ id: "orfao", label: "Órfã", nominalVoltageKv: 34.5 });
  network.terminalAllocations[0].powerFraction = 0.8;
  const issues = validateGridNetwork(network);
  assert.ok(issues.some((issue) => issue.id === "radial-orfao"));
  assert.ok(issues.some((issue) => issue.id === "terminals"));
});

test("cabo MT paralelo reduz perdas e queda de tensão", () => {
  const network = createDefaultGridNetwork();
  network.enabled = true;
  network.buses = [
    { id: "pcc-13k8", label: "PCC", nominalVoltageKv: 13.8 },
    { id: "coletora", label: "Coletora", nominalVoltageKv: 13.8 },
  ];
  network.branches = [{ id: "cabo", kind: "cable", label: "Alimentador", fromBusId: "pcc-13k8", toBusId: "coletora", lengthKm: 8, parallelCircuits: 1, resistanceOhmPerKm: 0.2, reactanceOhmPerKm: 0.12, ampacityA: 300 }];
  network.terminalAllocations = [{ busId: "coletora", powerFraction: 1 }];
  const single = calculateRadialGridNetwork(network, 5000, 1000);
  network.branches[0].parallelCircuits = 2;
  const parallel = calculateRadialGridNetwork(network, 5000, 1000);
  assert.ok(parallel.activeLossKw < single.activeLossKw);
  assert.ok(parallel.maximumVoltagePu < single.maximumVoltagePu);
});
