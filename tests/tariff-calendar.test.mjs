import assert from "node:assert/strict";
import test from "node:test";

import { isBrazilianTariffPeakPeriod } from "../app/simulation.ts";

test("aplica ponta somente em dia útil fora dos feriados nacionais", () => {
  assert.equal(isBrazilianTariffPeakPeriod(2026, 8, 21, 19, 18, 21), true);
  assert.equal(isBrazilianTariffPeakPeriod(2026, 8, 22, 19, 18, 21), false);
  assert.equal(isBrazilianTariffPeakPeriod(2026, 9, 7, 19, 18, 21), false);
  assert.equal(isBrazilianTariffPeakPeriod(2026, 8, 21, 17, 18, 21), false);
});
