/**
 * Verificação de ponta a ponta da leitura de fatura em PDF.
 *
 * Os testes unitários cobrem as partes puras — seleção de páginas para OCR,
 * corte por rótulo, número brasileiro. O que eles não cobrem é o caminho
 * inteiro: um PDF de verdade, extraído por pdfjs, agrupado em linhas e lido
 * pelo extrator. Foi assim que apareceu o caso das duas leituras na mesma
 * linha, que nenhum teste sintético tinha provocado.
 *
 * Roda com a build `legacy` do pdfjs, que é a suportada em Node; o navegador
 * usa a normal. O agrupamento por linha é reproduzido aqui de propósito, porque
 * `invoice-pdf.ts` depende de APIs de navegador e não importa neste ambiente.
 *
 * Uso:
 *   python catalog/make-test-pdf.py <pasta>
 *   node catalog/verify-invoice-pdf.mjs <pasta>
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { netTariffRsPerKwh, parseInvoiceText } from "../app/invoice-import.ts";

const directory = process.argv[2];
if (!directory) {
  console.error("informe a pasta com os PDFs gerados por make-test-pdf.py");
  process.exit(1);
}

const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");

/** Mesmo agrupamento por linha que `invoice-pdf.ts` aplica no navegador. */
async function extract(file) {
  const data = new Uint8Array(readFileSync(join(directory, file)));
  const document = await pdfjs.getDocument({ data }).promise;
  const pages = [];
  for (let number = 1; number <= document.numPages; number += 1) {
    const content = await (await document.getPage(number)).getTextContent();
    const byLine = [];
    for (const item of content.items) {
      if (!("str" in item) || !item.str.trim()) continue;
      const transform = item.transform;
      const line = byLine.find((entry) => Math.abs(entry.y - transform[5]) < 4);
      if (line) line.parts.push({ x: transform[4], text: item.str });
      else byLine.push({ y: transform[5], parts: [{ x: transform[4], text: item.str }] });
    }
    pages.push(
      byLine
        .sort((left, right) => right.y - left.y)
        .map((line) =>
          line.parts
            .sort((left, right) => left.x - right.x)
            .map((part) => part.text)
            .join(" ")
            .replace(/\s+/g, " ")
            .trim(),
        )
        .filter(Boolean)
        .join("\n"),
    );
  }
  return { text: pages.join("\n"), pageCount: document.numPages, perPage: pages.map((p) => p.length) };
}

const texto = await extract("fatura-texto.pdf");
console.log("=== TEXTO EXTRAÍDO ===");
console.log(texto.text);
console.log(`\npáginas: ${texto.pageCount} · caracteres por página: ${texto.perPage}`);

console.log("\n=== EXTRATOR SOBRE O TEXTO DO PDF ===");
const invoice = parseInvoiceText(texto.text, [
  "CPFL-PAULISTA",
  "CEMIG-D",
  "LIGHT SESA",
]);
const rows = [
  ["distribuidora", invoice.distributor],
  ["unidade consumidora", invoice.consumerUnit],
  ["referência", invoice.referenceMonth],
  ["consumo", invoice.consumptionKwh],
  ["injetada", invoice.injectedKwh],
  ["compensada", invoice.compensatedKwh],
  ["saldo de créditos", invoice.creditBalanceKwh],
  ["ICMS", invoice.icmsRs],
  ["PIS", invoice.pisRs],
  ["COFINS", invoice.cofinsRs],
  ["bandeira", invoice.flag],
  ["leitura anterior", invoice.readingStart],
  ["leitura atual", invoice.readingEnd],
  ["dias faturados", invoice.billedDays],
  ["total", invoice.totalAmountRs],
];
for (const [label, field] of rows) {
  console.log(
    `  ${label.padEnd(20)} ${String(field.value ?? "—").padEnd(14)} ${field.confidence}`,
  );
}
console.log(
  `  tributos: ${invoice.totalTaxesRs} · líquida: ${netTariffRsPerKwh(invoice)?.toFixed(5)}`,
);

// As duas leituras saem na mesma linha do PDF. Se voltarem iguais, o corte por
// rótulo regrediu e o período faturado sairia com zero dias.
if (invoice.readingStart.value === invoice.readingEnd.value) {
  console.error("\nREGRESSÃO: as duas leituras devolveram a mesma data.");
  process.exit(1);
}

const imagem = await extract("fatura-imagem.pdf");
console.log("\n=== PDF SEM CAMADA DE TEXTO ===");
console.log(`caracteres por página: ${imagem.perPage}`);

const duas = await extract("fatura-duas-paginas.pdf");
console.log("\n=== DUAS PÁGINAS, A SEGUNDA VAZIA ===");
console.log(`páginas: ${duas.pageCount} · caracteres por página: ${duas.perPage}`);
