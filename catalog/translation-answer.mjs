/**
 * Responde, no motor do PVBR, os mesmos casos que o pvlib respondeu com os
 * parametros nativos do De Soto. Serve a `translation-error.py`, que compara os
 * dois lados; este arquivo nao julga nada, so calcula.
 */

import { readFileSync } from "node:fs";

import { moduleMppPowerW } from "../app/electrical.ts";

const candidates = JSON.parse(
  readFileSync("catalog/cec-candidates.json", "utf8"),
).modules;
const byId = new Map(candidates.map((module) => [module.id, module]));
const { cases } = JSON.parse(
  readFileSync("catalog/translation-cases.json", "utf8"),
);

const powers = cases.map((entry) => {
  const catalogModule = byId.get(entry.id);
  if (!catalogModule) return null;  const power = moduleMppPowerW(
    catalogModule,    entry.irradianceWm2,
    entry.cellTemperatureC,
  );
  return Number.isFinite(power) ? power : null;
});

process.stdout.write(JSON.stringify({ powers }));
