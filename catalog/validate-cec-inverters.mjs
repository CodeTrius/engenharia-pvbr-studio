/**
 * Confere a base extraída do CEC contra o pvlib, pelo motor do PVBR.
 *
 * A lição do catálogo de módulos está no centro deste arquivo: lá o primeiro
 * portão media o Pmax no STC, deu 100 % de acerto, e isso não provava nada —
 * é justamente o ponto onde as duas formulações concordam por construção. O
 * erro real, de 17 %, só apareceu quando a medição saiu do ponto nominal.
 *
 * Aqui, portanto, a varredura é deliberadamente ruim para o modelo: carga de
 * 2 % a 115 % e tensão CC de 0,7 a 1,4 vezes a de referência, incluindo
 * regiões onde o polinômio de Sandia não é físico. Se os dois lados
 * discordarem em qualquer ponto, o motor não está avaliando a mesma coisa.
 *
 * Diferença esperada e declarada: abaixo da potência de partida o pvlib
 * devolve `-Pnt`, o consumo da noite, e o PVBR devolve zero — a noite é
 * contabilizada separadamente por `nightPowerKw`. O comparador reconhece esse
 * caso em vez de escondê-lo com uma tolerância larga.
 *
 * Uso:
 *   py -3.13 catalog/dump-pvlib-inverters.py <arquivo.json>
 *   node catalog/validate-cec-inverters.mjs <arquivo.json>
 */

import { readFileSync } from "node:fs";

import { inverterAcPowerKw, inverterPowerModel } from "../app/electrical.ts";

const referencePath = process.argv[2];
if (!referencePath) {
  console.error(
    "informe o JSON de referência gerado por catalog/dump-pvlib-inverters.py",
  );
  process.exit(1);
}

const cases = JSON.parse(readFileSync(referencePath, "utf8"));

/**
 * Um `Inverter` mínimo: só o que o modelo Sandia consome.
 *
 * `thresholdPowerKw` fica de fora DE PROPÓSITO, embora o carregador sempre o
 * defina a partir de `Pso`. Com ele, o corte de partida aconteceria antes de
 * a expressão de Sandia ser avaliada, e o portão passaria a medir o campo em
 * vez do modelo — escondendo justamente o erro que ele existe para pegar.
 */
function inverterFrom(kase) {
  const p = kase.params;
  return {
    id: kase.name,
    manufacturer: "referência",
    model: kase.name,
    topology: "referência",
    nominalAcKw: p.Paco / 1000,
    maxDcPowerKw: p.Pdco / 1000,
    maxDcVoltageV: 1500,
    mpptMinVoltageV: 1,
    mpptMaxVoltageV: 1500,
    mpptCount: 1,
    inputPortsPerMppt: 1,
    maxInputCurrentPerMpptA: 1000,
    maxShortCircuitCurrentPerMpptA: 1200,
    nominalEfficiencyPercent: (100 * p.Paco) / p.Pdco,
    maxEfficiencyPercent: 99,
    sandiaModel: {
      nominalAcPowerW: p.Paco,
      nominalDcPowerW: p.Pdco,
      referenceDcVoltageV: p.Vdco,
      startPowerW: p.Pso,
      nightTarePowerW: Math.abs(p.Pnt),
      c0: p.C0,
      c1: p.C1,
      c2: p.C2,
      c3: p.C3,
    },
  };
}

let checked = 0;
let nightPoints = 0;
let modelNotSandia = 0;
let worst = 0;
let worstAt = null;
const failures = [];

for (const kase of cases) {
  const inverter = inverterFrom(kase);
  if (inverterPowerModel(inverter) !== "sandia") {
    modelNotSandia += 1;
    failures.push({ name: kase.name, reason: "modelo não reconhecido" });
    continue;
  }
  for (const [dcPowerW, dcVoltageV, pvlibAcPowerW] of kase.points) {
    checked += 1;
    const engineAcPowerW =
      inverterAcPowerKw(inverter, dcPowerW / 1000, true, dcVoltageV) * 1000;

    if (pvlibAcPowerW < 0) {
      // Abaixo da partida. O motor tem de devolver exatamente zero aqui; se
      // devolvesse o consumo negativo, a noite entraria duas vezes no balanço.
      nightPoints += 1;
      if (engineAcPowerW !== 0) {
        failures.push({
          name: kase.name,
          dcPowerW,
          dcVoltageV,
          reason: `abaixo da partida deveria ser 0, veio ${engineAcPowerW}`,
        });
      }
      continue;
    }

    // Escala pela potência nominal para que inversores de 175 W e de 3,2 MW
    // sejam medidos com o mesmo critério.
    const scale = Math.max(kase.params.Paco * 1e-3, Math.abs(pvlibAcPowerW));
    const relative = Math.abs(engineAcPowerW - pvlibAcPowerW) / scale;
    if (relative > worst) {
      worst = relative;
      worstAt = {
        name: kase.name,
        dcPowerW,
        dcVoltageV,
        pvlib: pvlibAcPowerW,
        motor: engineAcPowerW,
      };
    }
    if (relative > 1e-9) {
      failures.push({
        name: kase.name,
        dcPowerW,
        dcVoltageV,
        pvlib: pvlibAcPowerW,
        motor: engineAcPowerW,
        relative,
      });
    }
  }
}

console.log(`inversores conferidos:      ${cases.length}`);
console.log(`pontos conferidos:          ${checked}`);
console.log(`pontos abaixo da partida:   ${nightPoints}`);
console.log(`modelo não reconhecido:     ${modelNotSandia}`);
console.log(`pior discordância relativa: ${(worst * 100).toExponential(3)} %`);
if (worstAt) console.log(`  em ${JSON.stringify(worstAt)}`);
console.log(`pontos acima de 1e-9:       ${failures.length}`);

for (const failure of failures.slice(0, 8)) {
  console.log("  ", JSON.stringify(failure));
}

if (failures.length > 0) {
  console.error(
    "\nA extração NÃO reproduz o pvlib. Não publique esta base: um coeficiente " +
      "trocado continua produzindo números plausíveis.",
  );
  process.exit(1);
}

console.log("\nA extração reproduz o pvlib dentro do ponto flutuante.");
