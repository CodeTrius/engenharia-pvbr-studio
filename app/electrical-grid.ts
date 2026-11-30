import type { Transformer } from "./electrical.ts";

/**
 * Representa um barramento (nó) topológico da planta.
 */
export type Busbar = {
  id: string;
  name: string;
  nominalVoltageV: number;
  type: "dc-string" | "dc-combiner" | "ac-inverter" | "ac-qgbt" | "ac-pac";
};

/**
 * Representa um cabo de conexão (linha).
 */
export type CableSegment = {
  id: string;
  sourceBusId: string;
  targetBusId: string;
  lengthMeters: number;
  sectionSqmm: number;
  material: "Cu" | "Al";
  /** Corrente máxima suportada pelo cabo na instalação (Ampacity) */
  ampacityA: number;
  /** Resistência em ohms/km (a 20°C ou temperatura operacional) */
  resistanceOhmsPerKm: number;
  /** Reatância em ohms/km */
  reactanceOhmsPerKm: number;
};

/**
 * Curvas TCC de proteção.
 */
export type ProtectionCurve = {
  points: { currentA: number; timeSec: number }[];
};

export type ProtectionDevice = {
  id: string;
  busId: string;
  kind: "fuse" | "mcb" | "mccb" | "relay";
  name: string;
  nominalCurrentA: number;
  /** Capacidade de Interrupção de Curto-Circuito (Icu / Ics) em kA */
  breakingCapacityKa: number;
  tccCurve?: ProtectionCurve;
};

export const SHORT_CIRCUIT_MODEL_VERSION = "PVBR Radial Short Circuit 0.2";

/**
 * O que este modelo NÃO faz.
 *
 * A lista existe porque a versão anterior desta função devolvia corrente de
 * curto com impedância chumbada em 0,05 Ω, ignorando comprimento, seção e
 * material dos cabos, e com fator de pico fixo em 1,8. O resultado alimentava
 * a comparação contra a capacidade de interrupção dos disjuntores: quem
 * dimensionasse por ele especificaria proteção que não interrompe a falta
 * real. Um número de curto-circuito errado não é um relatório impreciso, é um
 * equipamento que não abre.
 *
 * O que está aqui agora é a falta trifásica simétrica em rede RADIAL, de
 * sequência positiva, com a impedância dos cabos que o usuário informou. É um
 * subconjunto da IEC 60909, e por isso a função não se chama mais assim.
 */
export const SHORT_CIRCUIT_LIMITATIONS = [
  "Só falta trifásica simétrica. Faltas fase-terra e fase-fase exigem as redes de sequência negativa e zero, que este modelo não monta.",
  "Só topologia radial. Havendo mais de um caminho entre um barramento e a fonte, o cálculo é recusado em vez de escolher um deles.",
  "A contribuição de curto dos inversores não entra. Num sistema fotovoltaico ela é limitada por eletrônica, tipicamente 1,1 a 1,5 vez a nominal, e depende de dado do fabricante que este cadastro não tem. A corrente real no lado CA é MAIOR que a calculada aqui.",
  "O transformador entra por dados de placa — potência, tensão de curto percentual e perda no cobre — e só quando as tensões primária e secundária fecham com a fonte e o barramento. Sem ele declarado, o lado de baixa continua RECUSADO: referir a fonte só pela relação de espiras assumiria transformador ideal, e é a impedância própria dele que domina o curto ali.",
  "Motores e cargas rotativas não contribuem.",
  "Barramentos CC são recusados: curto em corrente contínua tem física própria e não se calcula por esta expressão.",
  "A resistência dos cabos é a informada no cadastro. A IEC 60909 pede a resistência na temperatura de curto, maior que a de operação, o que torna este resultado ligeiramente otimista.",
] as const;

export type ShortCircuitResult = {
  modelVersion: typeof SHORT_CIRCUIT_MODEL_VERSION;
  busId: string;
  /** Corrente de curto-circuito simétrica inicial (Ik") em kA. */
  initialSymmetricalShortCircuitKa: number;
  /** Corrente de pico assimétrica (ip) em kA. */
  peakShortCircuitKa: number;
  /** Potência de curto (Sk") em MVA. */
  shortCircuitPowerMva: number;
  /** Resistência e reatância acumuladas até a fonte, em ohms. */
  loopResistanceOhm: number;
  loopReactanceOhm: number;
  /** Fator de pico calculado a partir do R/X real do laço. */
  peakFactor: number;
  diagnostics: string[];
};

/**
 * Barramento cujo curto NÃO pôde ser calculado, com o motivo.
 *
 * Existe para que a tela possa dizer "não calculado" em vez de exibir um
 * número inventado. Recusar é o comportamento correto: a alternativa é um
 * disjuntor especificado contra uma corrente que ninguém mediu.
 */
export type ShortCircuitRefusal = {
  busId: string;
  reason: string;
};

export type ShortCircuitStudy = {
  modelVersion: typeof SHORT_CIRCUIT_MODEL_VERSION;
  limitations: readonly string[];
  results: ShortCircuitResult[];
  refusals: ShortCircuitRefusal[];
};

const finite = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value);

/**
 * Caminho radial de um barramento até a fonte, somando R e X dos cabos.
 *
 * Devolve a recusa em vez de um número sempre que o caminho não existe, se
 * ramifica ou traz cabo sem impedância. Um caminho ambíguo não vira média nem
 * primeiro-encontrado.
 */
function loopImpedanceToSource(
  busId: string,
  sourceBusId: string,
  cables: CableSegment[],
): { resistanceOhm: number; reactanceOhm: number } | string {
  let resistanceOhm = 0;
  let reactanceOhm = 0;
  let current = busId;
  const visited = new Set<string>([current]);

  // Teto de segurança: uma topologia com ciclo pararia aqui em vez de girar.
  for (let step = 0; step < cables.length + 1; step += 1) {
    if (current === sourceBusId) return { resistanceOhm, reactanceOhm };

    const upstream = cables.filter(
      (cable) => cable.sourceBusId === current || cable.targetBusId === current,
    );
    const candidates = upstream.filter((cable) => {
      const other =
        cable.sourceBusId === current ? cable.targetBusId : cable.sourceBusId;
      return !visited.has(other);
    });

    if (candidates.length === 0) {
      return `nenhum caminho de cabo liga este barramento à fonte`;
    }
    if (candidates.length > 1) {
      return `há ${candidates.length} caminhos possíveis até a fonte; a rede não é radial e este modelo não resolve malha`;
    }

    const cable = candidates[0]!;
    if (
      !finite(cable.lengthMeters) ||
      !finite(cable.resistanceOhmsPerKm) ||
      !finite(cable.reactanceOhmsPerKm) ||
      cable.lengthMeters < 0 ||
      cable.resistanceOhmsPerKm < 0 ||
      cable.reactanceOhmsPerKm < 0
    ) {
      return `o cabo ${cable.id} não traz comprimento e impedância utilizáveis`;
    }

    const lengthKm = cable.lengthMeters / 1000;
    resistanceOhm += cable.resistanceOhmsPerKm * lengthKm;
    reactanceOhm += cable.reactanceOhmsPerKm * lengthKm;

    current =
      cable.sourceBusId === current ? cable.targetBusId : cable.sourceBusId;
    visited.add(current);
  }
  return `o caminho até a fonte excedeu o número de cabos da topologia`;
}

/**
 * Falta trifásica simétrica em rede radial, sequência positiva.
 *
 * NÃO é a IEC 60909 completa — veja `SHORT_CIRCUIT_LIMITATIONS`. O que segue a
 * norma é a forma: fator de tensão `c` de 1,05 para máxima corrente em baixa
 * tensão, e fator de pico κ = 1,02 + 0,98·e^(−3R/X) a partir do R/X REAL do
 * laço, em vez do 1,8 que a versão anterior fixava.
 *
 * A impedância da fonte no ponto de acoplamento vem do nível de curto da
 * concessionária: Z = c·U²/S. Esse dado precisa vir da distribuidora; o padrão
 * de 250 MVA é um valor de partida e está declarado como tal.
 */
export function calculateRadialShortCircuit(
  buses: Busbar[],
  cables: CableSegment[],
  protections: ProtectionDevice[],
  gridShortCircuitLevelMva = 250,
  transformer?: Transformer,
): ShortCircuitStudy {
  const results: ShortCircuitResult[] = [];
  const refusals: ShortCircuitRefusal[] = [];

  const source = buses.find((bus) => bus.type === "ac-pac");
  if (!source) {
    return {
      modelVersion: SHORT_CIRCUIT_MODEL_VERSION,
      limitations: SHORT_CIRCUIT_LIMITATIONS,
      results: [],
      refusals: buses.map((bus) => ({
        busId: bus.id,
        reason:
          "a topologia não tem ponto de acoplamento; sem a fonte não há de onde vir a corrente de falta",
      })),
    };
  }
  if (!finite(gridShortCircuitLevelMva) || gridShortCircuitLevelMva <= 0) {
    return {
      modelVersion: SHORT_CIRCUIT_MODEL_VERSION,
      limitations: SHORT_CIRCUIT_LIMITATIONS,
      results: [],
      refusals: buses.map((bus) => ({
        busId: bus.id,
        reason:
          "o nível de curto-circuito da concessionária não foi informado; ele define a impedância da fonte",
      })),
    };
  }

  // Fator de tensão da IEC 60909 para corrente máxima em baixa tensão.
  const voltageFactor = 1.05;
  const sourceImpedanceOhm =
    (voltageFactor * source.nominalVoltageV * source.nominalVoltageV) /
    (gridShortCircuitLevelMva * 1e6);
  // Redes de distribuição têm R/X baixo; 0,1 é o valor usual quando a
  // distribuidora informa apenas o módulo. Fica declarado por ser hipótese.
  const sourceResistanceOhm = sourceImpedanceOhm * 0.0995;
  const sourceReactanceOhm = sourceImpedanceOhm * 0.995;

  for (const bus of buses) {
    if (bus.type === "dc-string" || bus.type === "dc-combiner") {
      refusals.push({
        busId: bus.id,
        reason:
          "barramento de corrente contínua: o curto CC não se calcula por esta expressão",
      });
      continue;
    }
    if (!finite(bus.nominalVoltageV) || bus.nominalVoltageV <= 0) {
      refusals.push({
        busId: bus.id,
        reason: "tensão nominal ausente ou não positiva",
      });
      continue;
    }
    // Tensão diferente da fonte implica transformação. Sem o transformador
    // declarado, recusar é o único caminho honesto: referir a impedância da
    // fonte só pela relação de espiras assume transformador ideal, e a
    // impedância de transformação é justamente o que DOMINA o curto em baixa.
    const transformed =
      Math.abs(bus.nominalVoltageV - source.nominalVoltageV) > 1;
    let upstreamResistanceOhm = sourceResistanceOhm;
    let upstreamReactanceOhm = sourceReactanceOhm;

    if (transformed) {
      if (!transformer) {
        refusals.push({
          busId: bus.id,
          reason: `opera em ${bus.nominalVoltageV} V contra ${source.nominalVoltageV} V da fonte, o que implica um transformador; informe potência, impedância percentual e perda no cobre para calcular o curto deste lado`,
        });
        continue;
      }
      const matchesTransformer =
        Math.abs(transformer.primaryVoltageV - source.nominalVoltageV) <= 1 &&
        Math.abs(transformer.secondaryVoltageV - bus.nominalVoltageV) <= 1;
      if (!matchesTransformer) {
        refusals.push({
          busId: bus.id,
          reason: `o transformador declarado é ${transformer.primaryVoltageV}/${transformer.secondaryVoltageV} V e este barramento está em ${bus.nominalVoltageV} V atrás de uma fonte de ${source.nominalVoltageV} V; as tensões não fecham`,
        });
        continue;
      }
      if (
        !finite(transformer.nominalPowerKva) ||
        transformer.nominalPowerKva <= 0 ||
        !finite(transformer.shortCircuitVoltagePercent) ||
        transformer.shortCircuitVoltagePercent <= 0
      ) {
        refusals.push({
          busId: bus.id,
          reason:
            "o transformador não traz potência e tensão de curto-circuito percentual utilizáveis",
        });
        continue;
      }

      // Impedância da fonte referida ao secundário pela relação de espiras ao
      // quadrado. Aqui a hipótese de transformador ideal é aceitável: o que ela
      // omite — a impedância própria — entra logo abaixo, medida.
      const turnsRatioSquared =
        (bus.nominalVoltageV / source.nominalVoltageV) ** 2;
      upstreamResistanceOhm = sourceResistanceOhm * turnsRatioSquared;
      upstreamReactanceOhm = sourceReactanceOhm * turnsRatioSquared;

      // IEC 60909 para o transformador, tudo na base do secundário:
      //   Z = (ukr/100)·U²/S    da tensão de curto de placa
      //   R = Pkr·U²/S²         da perda no cobre a plena carga
      //   X = √(Z² − R²)
      const ratedPowerVa = transformer.nominalPowerKva * 1000;
      const secondaryVoltageSquared = bus.nominalVoltageV * bus.nominalVoltageV;
      const transformerImpedanceOhm =
        (transformer.shortCircuitVoltagePercent / 100) *
        (secondaryVoltageSquared / ratedPowerVa);
      const copperLossW = Math.max(0, transformer.fullLoadLossKw) * 1000;
      const transformerResistanceOhm =
        (copperLossW * secondaryVoltageSquared) / (ratedPowerVa * ratedPowerVa);
      // A perda no cobre não pode exceder a impedância total; se exceder, o
      // dado de placa está inconsistente e inventar X seria pior que recusar.
      if (transformerResistanceOhm >= transformerImpedanceOhm) {
        refusals.push({
          busId: bus.id,
          reason: `a perda no cobre do transformador (${transformer.fullLoadLossKw} kW) implica resistência maior que a impedância de ${transformer.shortCircuitVoltagePercent}%; os dados de placa não fecham`,
        });
        continue;
      }
      upstreamResistanceOhm += transformerResistanceOhm;
      upstreamReactanceOhm += Math.sqrt(
        transformerImpedanceOhm * transformerImpedanceOhm -
          transformerResistanceOhm * transformerResistanceOhm,
      );
    }

    const loop = loopImpedanceToSource(bus.id, source.id, cables);
    if (typeof loop === "string") {
      refusals.push({ busId: bus.id, reason: loop });
      continue;
    }

    const loopResistanceOhm = upstreamResistanceOhm + loop.resistanceOhm;
    const loopReactanceOhm = upstreamReactanceOhm + loop.reactanceOhm;
    const impedanceOhm = Math.hypot(loopResistanceOhm, loopReactanceOhm);
    if (!(impedanceOhm > 0)) {
      refusals.push({
        busId: bus.id,
        reason: "a impedância do laço resultou nula; verifique os cabos",
      });
      continue;
    }

    const currentA =
      (voltageFactor * bus.nominalVoltageV) / (Math.sqrt(3) * impedanceOhm);
    const initialSymmetricalShortCircuitKa = currentA / 1000;

    const resistanceOverReactance =
      loopReactanceOhm > 0 ? loopResistanceOhm / loopReactanceOhm : 0;
    const peakFactor = 1.02 + 0.98 * Math.exp(-3 * resistanceOverReactance);
    const peakShortCircuitKa =
      initialSymmetricalShortCircuitKa * peakFactor * Math.SQRT2;

    const diagnostics: string[] = [];
    for (const device of protections.filter((item) => item.busId === bus.id)) {
      if (!finite(device.breakingCapacityKa) || device.breakingCapacityKa <= 0) {
        diagnostics.push(
          `[SEM DADO] ${device.name} não informa capacidade de interrupção; não é possível comparar.`,
        );
        continue;
      }
      if (device.breakingCapacityKa < initialSymmetricalShortCircuitKa) {
        diagnostics.push(
          `[FALHA] ${device.name} interrompe ${device.breakingCapacityKa} kA, abaixo dos ${initialSymmetricalShortCircuitKa.toFixed(2)} kA calculados. A contribuição dos inversores não está inclusa, então a corrente real é ainda maior.`,
        );
      } else {
        diagnostics.push(
          `[OK] ${device.name} interrompe ${device.breakingCapacityKa} kA contra ${initialSymmetricalShortCircuitKa.toFixed(2)} kA calculados, sem a contribuição dos inversores.`,
        );
      }
    }

    results.push({
      modelVersion: SHORT_CIRCUIT_MODEL_VERSION,
      busId: bus.id,
      initialSymmetricalShortCircuitKa,
      peakShortCircuitKa,
      shortCircuitPowerMva:
        (Math.sqrt(3) * bus.nominalVoltageV * currentA) / 1e6,
      loopResistanceOhm,
      loopReactanceOhm,
      peakFactor,
      diagnostics,
    });
  }

  return {
    modelVersion: SHORT_CIRCUIT_MODEL_VERSION,
    limitations: SHORT_CIRCUIT_LIMITATIONS,
    results,
    refusals,
  };
}
