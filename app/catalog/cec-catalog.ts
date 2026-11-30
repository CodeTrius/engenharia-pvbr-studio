import {
  EQUIPMENT_PARSER_VERSION,
  type CatalogModuleRecord,
} from "../equipment-catalog.ts";
import type { PvModule } from "../electrical.ts";

/**
 * Leitura do catálogo público do CEC.
 *
 * O arquivo é tabular e autodescritivo: o cabeçalho nomeia as colunas, declara
 * os campos constantes e a regra dos derivados. A forma por objeto repetia os
 * nomes de campo vinte e um mil vezes e triplicava o tamanho.
 *
 * O carregamento é por importação dinâmica, de propósito: são mais de três
 * megabytes que não podem entrar no pacote inicial da página. Nada é buscado
 * enquanto ninguém pedir a base.
 *
 * Estes módulos NÃO são PAN. Vêm da parametrização De Soto do CEC, traduzida
 * com aproximações declaradas, e carregam `source.kind = "cec"` justamente para
 * que essa diferença sobreviva a qualquer exportação de projeto.
 */

export const CEC_CATALOG_VERSION = "PVBR CEC Catalog 1";

export type CecCatalogMetadata = {
  generator: string;
  approximations: string[];
  moduleCount: number;
  manufacturerCount: number;
  /** Erro medido da tradução contra o pvlib, para exibição honesta. */
  translationError: string;
};

type CecCatalogFile = {
  generator: string;
  constants: {
    maxSystemVoltageV: number;
    oneDiodeModel: "crystalline-silicon";
    shuntExponent: number;
    temperatureCoefficientDiodeQualityPercentC: number;
  };
  approximations: string[];
  columns: string[];
  manufacturers: string[];
  rows: (number | string)[][];
};

/**
 * Erro da tradução medido contra o pvlib com os parâmetros nativos do De Soto,
 * sobre uma amostra de 400 módulos e oito pontos de irradiância e temperatura.
 * Fica aqui porque o usuário precisa vê-lo antes de escolher esta base.
 */
export const CEC_TRANSLATION_ERROR =
  "Mediana 0,9 % e p95 2,2 % contra o pvlib; exato no STC e maior com a célula quente, onde o De Soto modela a deriva térmica da banda proibida e este motor não.";

let cached: { modules: PvModule[]; metadata: CecCatalogMetadata } | null = null;

const slug = (value: string) =>
  value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/**
 * Carrega e reconstrói o catálogo. A segunda chamada devolve o mesmo resultado
 * sem refazer o trabalho — são vinte e um mil objetos.
 */
export async function loadCecCatalog(): Promise<{
  modules: PvModule[];
  metadata: CecCatalogMetadata;
}> {
  if (cached) return cached;

  // Módulo comum, e não `.json` com `with: { type: "json" }`. O atributo é
  // obrigatório no Node e quebra no Vite, que reescreve o especificador e
  // serve JavaScript; em produção o mesmo import aponta para um `.json` que
  // nunca é emitido e o navegador leva 404. Um módulo carrega igual nos três
  // ambientes e continua em chunk separado, porque o import é dinâmico.
  const file = ((await import("./cec-modules.data.ts")) as {
    default: CecCatalogFile;
  }).default;
  const index = new Map(file.columns.map((name, position) => [name, position]));
  const at = (row: (number | string)[], name: string) =>
    Number(row[index.get(name)!]);

  const modules = file.rows.map((row): PvModule => {
    const manufacturer = file.manufacturers[Number(row[0])];
    const model = String(row[1]);
    const alphaIscPercentC = at(row, "alphaIscPercentC");
    const gammaPmaxPercentC = at(row, "gammaPmaxPercentC");
    return {
      id: `cec-${slug(manufacturer)}-${slug(model)}`.slice(0, 96),
      manufacturer,
      model,
      technology: String(row[2]),
      pmaxW: at(row, "pmaxW"),
      vocV: at(row, "vocV"),
      vmpV: at(row, "vmpV"),
      iscA: at(row, "iscA"),
      impA: at(row, "impA"),
      betaVocPercentC: at(row, "betaVocPercentC"),
      // O CEC não publica alphaImp nem betaVmp. A identidade
      // gamma = alphaImp + betaVmp mantém os três coerentes entre si.
      alphaImpPercentC: alphaIscPercentC,
      betaVmpPercentC: gammaPmaxPercentC - alphaIscPercentC,
      alphaIscPercentC,
      gammaPmaxPercentC,
      maxSystemVoltageV: file.constants.maxSystemVoltageV,
      widthM: at(row, "widthM"),
      heightM: at(row, "heightM"),
      cellsInSeries: at(row, "cellsInSeries"),
      oneDiode: {
        model: file.constants.oneDiodeModel,
        seriesResistanceOhm: at(row, "seriesResistanceOhm"),
        shuntResistanceRefOhm: at(row, "shuntResistanceRefOhm"),
        shuntResistanceZeroOhm: at(row, "shuntResistanceZeroOhm"),
        shuntExponent: file.constants.shuntExponent,
        diodeQualityFactor: at(row, "diodeQualityFactor"),
        photocurrentRefA: at(row, "photocurrentRefA"),
        saturationCurrentRefA: at(row, "saturationCurrentRefA"),
        energyGapEv: at(row, "energyGapEv"),
        temperatureCoefficientDiodeQualityPercentC:
          file.constants.temperatureCoefficientDiodeQualityPercentC,
      },
      source: {
        kind: "cec",
        label: "California Energy Commission",
        parserVersion: file.generator,
      },
    };
  });

  cached = {
    modules,
    metadata: {
      generator: file.generator,
      approximations: file.approximations,
      moduleCount: modules.length,
      manufacturerCount: file.manufacturers.length,
      translationError: CEC_TRANSLATION_ERROR,
    },
  };
  return cached;
}

/** Busca sem acento e sem caixa, sobre fabricante, modelo e tecnologia. */
const normalizeForSearch = (value: string) =>
  value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

export type CecSearchResult = {
  module: PvModule;
  /** Posição no catálogo, para chaves estáveis de lista. */
  index: number;
};

/**
 * Procura na base pública sem trazê-la para o catálogo local.
 *
 * Despejar vinte e um mil registros no armazenamento seriam vinte e um mil
 * escritas e um catálogo local que ninguém consegue navegar. O projetista quer
 * ACHAR o módulo que vai especificar — então a busca acontece sobre a base
 * carregada em memória, e só o escolhido é importado.
 */
export async function searchCecCatalog(
  query: string,
  limit = 40,
): Promise<CecSearchResult[]> {
  const { modules } = await loadCecCatalog();
  const terms = normalizeForSearch(query.trim()).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];

  const found: CecSearchResult[] = [];
  for (let index = 0; index < modules.length && found.length < limit; index += 1) {
    const catalogModule = modules[index];    const haystack = normalizeForSearch(
      `${catalogModule.manufacturer} ${catalogModule.model} ${catalogModule.technology}`,    );
    // Todos os termos precisam aparecer: "trina 340" não pode trazer o catálogo
    // inteiro da Trina nem todo módulo de 340 W.
    if (terms.every((term) => haystack.includes(term))) {
      found.push({ module: catalogModule, index });    }
  }
  return found;
}

/**
 * Converte um módulo do CEC num registro do catálogo local.
 *
 * A procedência sai marcada como `cec` — e não como PAN — para que a diferença
 * entre parâmetro de fabricante e tradução aproximada sobreviva ao
 * armazenamento, à exportação de projeto e ao relatório.
 */
export function cecModuleRecord(
  module: PvModule,
  importedAt = new Date().toISOString(),
): CatalogModuleRecord {
  const fingerprint = `cec-${module.id}`;
  return {
    id: module.id,
    revision: 1,
    fingerprint,
    status: "ready",
    issues: [],
    kind: "module",
    normalized: { ...module },
    raw: null,
    provenance: {
      sourceFormat: "cec",
      fileName: `${module.manufacturer} ${module.model}`,
      pvsystVersion: null,
      encoding: "utf-8",
      importedAt,
      parserVersion: EQUIPMENT_PARSER_VERSION,
      rawFingerprint: fingerprint,
      sourceMetadata: {
        source: "California Energy Commission",
        translation: CEC_TRANSLATION_ERROR,
      },
    },
  };
}
