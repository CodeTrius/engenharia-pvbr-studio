import {
  EQUIPMENT_PARSER_VERSION,
  hashText,
  type CatalogInverterRecord,
  type CatalogIssue,
} from "../equipment-catalog.ts";
import type { Inverter } from "../electrical.ts";

/**
 * Leitura da base pública de inversores do CEC.
 *
 * A diferença para o catálogo de módulos é a natureza do que falta. Lá havia
 * TRADUÇÃO: o De Soto do CEC virava a parametrização deste motor com erro
 * medido. Aqui não há tradução nenhuma — o motor avalia a mesma expressão de
 * Sandia com os mesmos coeficientes, e o resultado coincide com o pvlib até o
 * ponto flutuante.
 *
 * O que há é AUSÊNCIA. O CEC publica o ensaio elétrico, não a folha de dados,
 * e cinco campos que o PVBR exige de um inversor utilizável não existem nessa
 * base. Por isso todo registro nasce em `review`: ele traz a curva, que é o
 * que ninguém obtém sem laboratório, e espera cinco números que estão na
 * primeira página de qualquer catálogo de fabricante.
 *
 * O carregamento é por importação dinâmica, como o dos módulos: meio megabyte
 * não entra no pacote inicial da página.
 */

export const CEC_INVERTER_CATALOG_VERSION = "PVBR CEC Inverter Catalog 1";

/**
 * Campos que a base do CEC não contém e que este carregador NÃO inventa.
 *
 * `maxDcPowerKw` está aqui de propósito. O `Pdco` do CEC é a potência CC que
 * produz a nominal CA — cerca de 1,03 vezes a nominal — enquanto este campo
 * guarda o teto recomendado de sobredimensionamento, que os inversores de
 * referência trazem em 1,5 vezes. Mapear um no outro faria todo projeto
 * brasileiro, onde 1,3 a 1,5 é rotina, disparar um aviso falso permanente.
 */
export const CEC_INVERTER_ABSENT_FIELDS = [
  "topology",
  "maxDcPowerKw",
  "mpptCount",
  "inputPortsPerMppt",
  "maxShortCircuitCurrentPerMpptA",
] as const;

const ABSENT_FIELD_LABELS: Record<string, string> = {
  topology: "topologia (monofásico ou trifásico)",
  maxDcPowerKw: "potência CC máxima recomendada",
  mpptCount: "número de MPPTs",
  inputPortsPerMppt: "entradas por MPPT",
  maxShortCircuitCurrentPerMpptA: "corrente de curto admissível por MPPT",
};

/**
 * Diferença declarada contra o pvlib, para exibição honesta ao lado da base.
 *
 * O texto diz "coincide" e não "aproxima" porque foi medido: 3.000 pontos
 * sobre 60 inversores, longe do nominal, com pior erro na décima quarta casa.
 */
export const CEC_INVERTER_AGREEMENT =
  "Coincide com o pvlib até o ponto flutuante: o motor avalia a mesma expressão de Sandia com os mesmos coeficientes, sem conversão. Abaixo da potência de partida o pvlib devolve o consumo noturno negativo e este motor devolve zero, porque a noite é contabilizada em separado.";

export type CecInverterCatalogMetadata = {
  generator: string;
  approximations: string[];
  inverterCount: number;
  manufacturerCount: number;
  absentFields: readonly string[];
  agreement: string;
};

type CecInverterCatalogFile = {
  generator: string;
  columns: string[];
  absentFields: string[];
  approximations: string[];
  manufacturers: string[];
  rows: (number | string)[][];
};

/**
 * Um inversor do CEC antes de virar `Inverter`.
 *
 * O tipo `Inverter` exige os cinco campos ausentes, então um registro do CEC
 * não é um `Inverter` — é o que se sabe sobre ele. Modelar isso como
 * `Partial<Inverter>` esconderia quais campos faltam por ausência da fonte e
 * quais faltam por descuido.
 */
export type CecInverter = {
  id: string;
  manufacturer: string;
  model: string;
  /** Tensão CA da homologação americana; veja `approximations`. */
  acVoltageV: number;
  cecType: string;
  known: Omit<
    Inverter,
    | "topology"
    | "maxDcPowerKw"
    | "mpptCount"
    | "inputPortsPerMppt"
    | "maxShortCircuitCurrentPerMpptA"
  >;
};

let cached: {
  inverters: CecInverter[];
  metadata: CecInverterCatalogMetadata;
} | null = null;

const slug = (value: string) =>
  value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

export async function loadCecInverterCatalog(): Promise<{
  inverters: CecInverter[];
  metadata: CecInverterCatalogMetadata;
}> {
  if (cached) return cached;

  // Módulo comum, e não `.json` com `with: { type: "json" }`. O atributo é
  // obrigatório no Node e quebra no Vite, que reescreve o especificador e
  // serve JavaScript; em produção o mesmo import aponta para um `.json` que
  // nunca é emitido e o navegador leva 404. Um módulo carrega igual nos três
  // ambientes e continua em chunk separado, porque o import é dinâmico.
  const file = ((await import("./cec-inverters.data.ts")) as {
    default: CecInverterCatalogFile;
  }).default;
  const index = new Map(file.columns.map((name, position) => [name, position]));
  const at = (row: (number | string)[], name: string) =>
    Number(row[index.get(name)!]);

  const inverters = file.rows.map((row): CecInverter => {
    const manufacturer = file.manufacturers[Number(row[0])];
    const model = String(row[1]);
    const acVoltageV = at(row, "acVoltageV");
    // A tensão CA entra na identidade porque entra na do CEC: a mesma ABB
    // "PVI 3.0 OUTD S US" é listada em 208, 240 e 277 V com Pdco, Vdco e C0
    // diferentes. Sem ela, 809 registros colidiriam e importar um apagaria
    // outro — em silêncio, e com a curva errada.
    const id = `cec-inv-${slug(manufacturer)}-${slug(model)}-${slug(
      String(acVoltageV),
    )}v`.slice(0, 96);
    const nominalAcPowerW = at(row, "nominalAcPowerW");
    return {
      id,
      manufacturer,
      model,
      acVoltageV,
      cecType: String(row[index.get("cecType")!] ?? ""),
      known: {
        id,
        manufacturer,
        model,
        nominalAcKw: nominalAcPowerW / 1000,
        maxDcVoltageV: at(row, "maxDcVoltageV"),
        mpptMinVoltageV: at(row, "mpptMinVoltageV"),
        mpptMaxVoltageV: at(row, "mpptMaxVoltageV"),
        maxInputCurrentPerMpptA: at(row, "maxDcCurrentA"),
        nominalEfficiencyPercent: at(row, "nominalEfficiencyPercent"),
        maxEfficiencyPercent: at(row, "maxEfficiencyPercent"),
        nominalDcVoltageV: at(row, "referenceDcVoltageV"),
        // `Pso` é a potência CC de partida, o mesmo papel do limiar do OND.
        thresholdPowerKw: at(row, "startPowerW") / 1000,
        maximumDcInputCurrentA: at(row, "maxDcCurrentA"),
        nightPowerKw: at(row, "nightTarePowerW") / 1000,
        sandiaModel: {
          nominalAcPowerW,
          nominalDcPowerW: at(row, "nominalDcPowerW"),
          referenceDcVoltageV: at(row, "referenceDcVoltageV"),
          startPowerW: at(row, "startPowerW"),
          nightTarePowerW: at(row, "nightTarePowerW"),
          c0: at(row, "c0"),
          c1: at(row, "c1"),
          c2: at(row, "c2"),
          c3: at(row, "c3"),
        },
        source: {
          kind: "cec",
          label: "California Energy Commission",
          parserVersion: file.generator,
        },
      },
    };
  });

  // Vinte e um pares ainda colidem depois da tensão: a base lista o mesmo
  // produto duas vezes com caixa diferente — "GROWATT" e "Growatt" — sob dois
  // rótulos de certificação. Os nove coeficientes de Sandia são idênticos nos
  // dois, então é o MESMO equipamento, e manter ambos daria ao projetista dois
  // resultados de busca que ele não tem como distinguir.
  //
  // A colisão é resolvida por conteúdo, e só quando o conteúdo é de fato igual:
  // se algum dia duas homologações trouxerem curvas diferentes, elas ganham
  // identificadores distintos em vez de uma sumir em silêncio.
  const byIdentity = new Map<string, CecInverter>();
  const deduplicated: CecInverter[] = [];
  for (const inverter of inverters) {
    const sandia = inverter.known.sandiaModel!;
    const physics = hashText(
      [
        sandia.nominalAcPowerW,
        sandia.nominalDcPowerW,
        sandia.referenceDcVoltageV,
        sandia.startPowerW,
        sandia.c0,
        sandia.c1,
        sandia.c2,
        sandia.c3,
      ].join("|"),
    );
    const identity = `${inverter.id}|${physics}`;
    const previous = byIdentity.get(identity);
    if (previous) {
      // Mesma física, rótulos de certificação diferentes: preserva os dois no
      // registro, porque é a única diferença que sobrou.
      if (inverter.cecType && !previous.cecType.includes(inverter.cecType)) {
        previous.cecType = `${previous.cecType} · ${inverter.cecType}`;
      }
      continue;
    }
    byIdentity.set(identity, inverter);
    deduplicated.push(inverter);
  }

  // Sobrando colisão de identificador com física diferente, o desempate usa o
  // conteúdo — nunca a posição na lista, para o identificador sobreviver a uma
  // reordenação da base.
  const occurrences = new Map<string, number>();
  for (const inverter of deduplicated) {
    occurrences.set(inverter.id, (occurrences.get(inverter.id) ?? 0) + 1);
  }
  for (const inverter of deduplicated) {
    if ((occurrences.get(inverter.id) ?? 0) < 2) continue;
    const sandia = inverter.known.sandiaModel!;
    const suffix = hashText(
      `${sandia.nominalDcPowerW}|${sandia.referenceDcVoltageV}|${sandia.startPowerW}|${sandia.c0}|${sandia.c1}|${sandia.c2}|${sandia.c3}`,
    ).slice(-8);
    inverter.id = `${inverter.id}-${suffix}`.slice(0, 96);
    inverter.known.id = inverter.id;
  }

  inverters.length = 0;
  inverters.push(...deduplicated);

  cached = {
    inverters,
    metadata: {
      generator: file.generator,
      approximations: file.approximations,
      inverterCount: inverters.length,
      manufacturerCount: file.manufacturers.length,
      absentFields: file.absentFields,
      agreement: CEC_INVERTER_AGREEMENT,
    },
  };
  return cached;
}

const normalizeForSearch = (value: string) =>
  value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

export type CecInverterSearchResult = {
  inverter: CecInverter;
  index: number;
};

/**
 * Procura na base sem trazê-la para o catálogo local, como a dos módulos: o
 * projetista quer ACHAR o inversor que vai especificar, não importar 3.264.
 */
export async function searchCecInverterCatalog(
  query: string,
  limit = 40,
): Promise<CecInverterSearchResult[]> {
  const { inverters } = await loadCecInverterCatalog();
  const terms = normalizeForSearch(query.trim()).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];

  const found: CecInverterSearchResult[] = [];
  for (
    let index = 0;
    index < inverters.length && found.length < limit;
    index += 1
  ) {
    const candidate = inverters[index];
    const haystack = normalizeForSearch(
      `${candidate.manufacturer} ${candidate.model}`,
    );
    if (terms.every((term) => haystack.includes(term))) {
      found.push({ inverter: candidate, index });
    }
  }
  return found;
}

/**
 * Converte um inversor do CEC num registro do catálogo local.
 *
 * `completion` traz os cinco campos que a base não tem. Sem eles o registro
 * sai em `review` com uma pendência nomeando cada ausência — e
 * `isUsableInverterRecord` o recusa, que é o comportamento correto: projetar
 * strings contra um número de MPPT inventado produz um erro silencioso de
 * engenharia, não um aviso.
 */
export function cecInverterRecord(
  inverter: CecInverter,
  completion: Partial<
    Pick<
      Inverter,
      | "topology"
      | "maxDcPowerKw"
      | "mpptCount"
      | "inputPortsPerMppt"
      | "maxShortCircuitCurrentPerMpptA"
    >
  > = {},
  importedAt = new Date().toISOString(),
): CatalogInverterRecord {
  const fingerprint = `cec-inv-${inverter.id}`;
  const normalized: Partial<Inverter> = { ...inverter.known };

  const issues: CatalogIssue[] = [];
  for (const field of CEC_INVERTER_ABSENT_FIELDS) {
    const supplied = completion[field];
    const present =
      field === "topology"
        ? typeof supplied === "string" && supplied.trim() !== ""
        : Number.isFinite(Number(supplied)) && Number(supplied) > 0;
    if (present) {
      // O índice é seguro: `field` percorre exatamente as chaves de completion.
      (normalized as Record<string, unknown>)[field] = supplied;
      continue;
    }
    issues.push({
      code: "absent-in-cec-inverter-base",
      severity: "warning",
      field,
      message: `A base do CEC não publica ${ABSENT_FIELD_LABELS[field]}; informe pela folha de dados do fabricante antes de usar este inversor em um projeto.`,
    });
  }

  // Corrente por MPPT vem de `Idcmax`, do inversor inteiro. Com o número de
  // MPPTs informado, dividir é o que a folha de dados descreve.
  if (
    Number.isFinite(Number(completion.mpptCount)) &&
    Number(completion.mpptCount) > 1 &&
    Number.isFinite(inverter.known.maximumDcInputCurrentA)
  ) {
    normalized.maxInputCurrentPerMpptA =
      inverter.known.maximumDcInputCurrentA! / Number(completion.mpptCount);
  }

  return {
    id: inverter.id,
    revision: 1,
    fingerprint,
    status: issues.length === 0 ? "ready" : "review",
    issues,
    kind: "inverter",
    normalized,
    operatingModel: {
      powerUnit: "w",
      nominalAcPowerW: inverter.known.sandiaModel!.nominalAcPowerW,
      startPowerW: inverter.known.sandiaModel!.startPowerW,
      nightPowerW: inverter.known.sandiaModel!.nightTarePowerW,
      maximumDcInputCurrentA: inverter.known.maximumDcInputCurrentA,
    },
    raw: null,
    provenance: {
      sourceFormat: "cec",
      fileName: `${inverter.manufacturer} ${inverter.model}`,
      pvsystVersion: null,
      encoding: "utf-8",
      importedAt,
      parserVersion: EQUIPMENT_PARSER_VERSION,
      rawFingerprint: fingerprint,
      sourceMetadata: {
        source: "California Energy Commission",
        model: "sandia",
        agreement: CEC_INVERTER_AGREEMENT,
        acVoltageV: inverter.acVoltageV,
        cecType: inverter.cecType,
      },
    },
  };
}
