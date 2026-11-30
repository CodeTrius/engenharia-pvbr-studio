/**
 * Extrai um instantâneo das tarifas homologadas da ANEEL.
 *
 * A base pública tem 88 MB e cobre todo o histórico desde 2010. O que serve ao
 * SCEE é um recorte: as tarifas **de aplicação** — as que aparecem na fatura —
 * vigentes na data de referência.
 *
 * A VIGÊNCIA é o ponto que decide o desenho. Tarifa homologada expira, e uma
 * tarifa vencida usada em silêncio produz um faturamento errado com aparência
 * de cálculo correto. Por isso cada entrada carrega a resolução homologatória e
 * a janela de validade, e o instantâneo declara a data em que foi tirado.
 *
 * Uso:
 *   node catalog/build-aneel-tariffs.mjs [caminho-do-csv]
 *
 * Sem caminho, baixa a base da ANEEL para um arquivo temporário.
 */

import { createReadStream, existsSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createWriteStream } from "node:fs";

const DATASET_URL =
  "https://dadosabertos.aneel.gov.br/dataset/5a583f3e-1646-4f67-bf0f-69db4203e89e/resource/fcf2906c-7c32-4b9b-a637-054e7a5234f4/download/tarifas-homologadas-distribuidoras-energia-eletrica.csv";

/**
 * Só a tarifa de aplicação entra. "Base Econômica" é a tarifa antes dos ajustes
 * financeiros e não é a que o consumidor paga; usá-la subestimaria a conta.
 */
const APPLIED_TARIFF = "Tarifa de Aplicação";

const referenceDate = new Date().toISOString().slice(0, 10);

/** A ANEEL publica com vírgula decimal; `",00"` significa zero. */
function parseDecimal(value) {
  if (!value) return 0;
  const parsed = Number(value.trim().replace(/\./g, "").replace(",", "."));
  return Number.isFinite(parsed) ? parsed : 0;
}

function splitCsvLine(line) {
  const cells = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"') {
      if (quoted && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
      continue;
    }
    if (character === ";" && !quoted) {
      cells.push(current);
      current = "";
      continue;
    }
    current += character;
  }
  cells.push(current);
  return cells;
}

async function ensureDataset(path) {
  if (path && existsSync(path)) return path;
  const target = join(tmpdir(), "aneel-tarifas-homologadas.csv");
  if (existsSync(target)) {
    console.log(`usando cache: ${target}`);
    return target;
  }
  console.log("baixando a base da ANEEL (88 MB)…");
  const response = await fetch(DATASET_URL);
  if (!response.ok) {
    throw new Error(`ANEEL respondeu ${response.status}`);
  }
  await pipeline(Readable.fromWeb(response.body), createWriteStream(target));
  return target;
}

async function main() {
  const path = await ensureDataset(process.argv[2]);

  const distributors = [];
  const distributorIndex = new Map();
  const validities = [];
  const validityIndex = new Map();
  const rows = [];

  let header = null;
  let total = 0;
  let datasetGeneratedAt = null;

  const reader = createInterface({
    input: createReadStream(path, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });

  for await (const line of reader) {
    if (!line.trim()) continue;
    const cells = splitCsvLine(line);
    if (!header) {
      header = new Map(cells.map((name, position) => [name, position]));
      continue;
    }
    total += 1;
    const at = (name) => cells[header.get(name)] ?? "";

    if (at("DscBaseTarifaria") !== APPLIED_TARIFF) continue;

    const start = at("DatInicioVigencia");
    const end = at("DatFimVigencia") || "9999-12-31";
    // Vigente na data de referência. Fora disso a linha é histórico.
    if (!(start <= referenceDate && referenceDate <= end)) continue;

    datasetGeneratedAt ??= at("DatGeracaoConjuntoDados");

    const sigla = at("SigAgente");
    const cnpj = at("NumCNPJDistribuidora");
    const distributorKey = `${sigla}|${cnpj}`;
    if (!distributorIndex.has(distributorKey)) {
      distributorIndex.set(distributorKey, distributors.length);
      distributors.push({ sigla, cnpj });
    }

    const validityKey = `${at("DscREH")}|${start}|${end}`;
    if (!validityIndex.has(validityKey)) {
      validityIndex.set(validityKey, validities.length);
      validities.push({ resolution: at("DscREH"), start, end });
    }

    rows.push([
      distributorIndex.get(distributorKey),
      validityIndex.get(validityKey),
      at("DscSubGrupo"),
      at("DscModalidadeTarifaria"),
      at("DscClasse"),
      at("DscSubClasse"),
      at("DscDetalhe"),
      at("NomPostoTarifario"),
      at("DscUnidadeTerciaria"),
      parseDecimal(at("VlrTUSD")),
      parseDecimal(at("VlrTE")),
    ]);
  }

  const output = {
    source: "aneel-tarifas-homologadas",
    generator: "PVBR ANEEL Tariffs 1",
    datasetUrl: DATASET_URL,
    datasetGeneratedAt,
    /** Data em que o recorte foi tirado; tudo aqui era vigente neste dia. */
    referenceDate,
    notes: [
      "Somente Tarifa de Aplicacao: a Base Economica nao e a tarifa faturada.",
      "Valores em R$/MWh quando a unidade e MWh, e em R$/kW quando e kW.",
      "Tarifas homologadas expiram. Confira a vigencia antes de usar em proposta.",
      "TUSD e TE vem separados de proposito: o Fio B incide sobre a parcela TUSD.",
    ],
    columns: [
      "distributorIndex",
      "validityIndex",
      "subgroup",
      "modality",
      "class",
      "subclass",
      "detail",
      "post",
      "unit",
      "tusd",
      "te",
    ],
    distributors,
    validities,
    rows,
  };

  // Módulo, não .json: veja a nota em app/catalog/aneel-tariffs.ts.
  writeFileSync(
    "app/catalog/aneel-tariffs.data.ts",
    `// Gerado por catalog/build-aneel-tariffs.mjs. Nao edite a mao.\nexport default ${JSON.stringify(output)};\n`,
    "utf8",
  );

  const bytes = Buffer.byteLength(JSON.stringify(output));
  console.log(`linhas lidas    : ${total.toLocaleString("pt-BR")}`);
  console.log(`vigentes hoje   : ${rows.length.toLocaleString("pt-BR")}`);
  console.log(`distribuidoras  : ${distributors.length}`);
  console.log(`vigencias       : ${validities.length}`);
  console.log(`base gerada em  : ${datasetGeneratedAt}`);
  console.log(
    `saida           : app/catalog/aneel-tariffs.data.ts (${(bytes / 1048576).toFixed(2)} MB)`,
  );
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
