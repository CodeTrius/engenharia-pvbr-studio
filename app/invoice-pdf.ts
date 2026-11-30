/**
 * Extração de texto de faturas em PDF.
 *
 * Fica separado de `invoice-import.ts` de propósito: aquele módulo é lógica
 * pura sobre texto e roda em qualquer lugar, inclusive na suíte de testes. Este
 * depende do navegador e de bibliotecas pesadas, carregadas sob demanda.
 *
 * Primeiro tentamos a camada de texto nativa. Somente páginas insuficientes são
 * renderizadas e enviadas ao OCR, mantendo faturas digitais rápidas e deixando
 * explícito quando o resultado veio de reconhecimento de imagem.
 */

export const INVOICE_PDF_VERSION = "PVBR Invoice PDF 0.2";

export type PdfExtractionError = {
  code:
    | "not-pdf"
    | "no-text-layer"
    | "too-large"
    | "unreadable"
    | "ocr-unavailable"
    | "cancelled";
  message: string;
};

export type PdfExtractionMethod = "text-layer" | "ocr" | "hybrid";

export type PdfExtractionProgress = {
  stage: "reading-pdf" | "loading-ocr" | "rendering-page" | "recognizing-page";
  message: string;
  pageNumber?: number;
  pageCount?: number;
  progress?: number;
};

export type PdfExtractionOptions = {
  /** Executa OCR somente nas páginas cuja camada de texto é insuficiente. */
  enableOcr?: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: PdfExtractionProgress) => void;
};

export type PdfExtraction = {
  version: typeof INVOICE_PDF_VERSION;
  text: string;
  pageCount: number;
  method: PdfExtractionMethod;
  /** Páginas, em base 1, cujo texto final veio do OCR. */
  ocrPages: number[];
  /** Caracteres antes do OCR, para auditar por que o fallback foi acionado. */
  nativeCharactersPerPage: number[];
  /** Caracteres finais por página, depois do fallback quando aplicado. */
  charactersPerPage: number[];
  warnings: string[];
};

/** Acima disso o arquivo quase certamente não é uma fatura. */
const MAXIMUM_BYTES = 25 * 1024 * 1024;

/**
 * Uma fatura de texto tem centenas de caracteres por página; digitalizações
 * costumam devolver zero, ou meia dúzia vindos de um carimbo vetorial.
 */
export const MINIMUM_INVOICE_CHARACTERS_PER_PAGE = 80;
export const MAXIMUM_INVOICE_OCR_PAGES = 6;

/** 2,5 pontos por ponto PDF equivale a aproximadamente 180 DPI. */
const OCR_RENDER_SCALE = 2.5;
const MAXIMUM_OCR_CANVAS_PIXELS = 10_000_000;

export function invoicePdfPagesRequiringOcr(
  charactersPerPage: readonly number[],
  maximumPages = MAXIMUM_INVOICE_OCR_PAGES,
): number[] {
  return charactersPerPage
    .map((count, index) =>
      count < MINIMUM_INVOICE_CHARACTERS_PER_PAGE ? index + 1 : null,
    )
    .filter((pageNumber): pageNumber is number => pageNumber !== null)
    .slice(0, Math.max(0, maximumPages));
}

function normalizeOcrText(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join("\n")
    .trim();
}

export async function extractPdfText(
  file: File | Blob,
  fileName = "fatura.pdf",
  options: PdfExtractionOptions = {},
): Promise<{ result: PdfExtraction | null; errors: PdfExtractionError[] }> {
  const enableOcr = options.enableOcr ?? true;
  const report = (progress: PdfExtractionProgress) => {
    if (!options.signal?.aborted) options.onProgress?.(progress);
  };
  const cancelled = () => ({
    result: null,
    errors: [
      { code: "cancelled" as const, message: "A leitura da fatura foi cancelada." },
    ],
  });

  if (options.signal?.aborted) return cancelled();

  if (file.size > MAXIMUM_BYTES) {
    return {
      result: null,
      errors: [
        {
          code: "too-large",
          message: `O arquivo tem ${(file.size / 1048576).toFixed(1)} MB, acima do limite de 25 MB. Uma fatura não costuma passar de poucos megabytes.`,
        },
      ],
    };
  }

  const data = new Uint8Array(await file.arrayBuffer());
  if (options.signal?.aborted) return cancelled();

  const signature = String.fromCharCode(...data.slice(0, 4));
  if (signature !== "%PDF") {
    return {
      result: null,
      errors: [
        {
          code: "not-pdf",
          message: `${fileName} não começa com a assinatura %PDF. Se for uma imagem ou um HTML salvo, exporte a segunda via em PDF.`,
        },
      ],
    };
  }

  let pdfjs: typeof import("pdfjs-dist");
  try {
    pdfjs = await import("pdfjs-dist");
    pdfjs.GlobalWorkerOptions.workerSrc = (
      await import("pdfjs-dist/build/pdf.worker.mjs?url")
    ).default;
  } catch (error) {
    return {
      result: null,
      errors: [
        {
          code: "unreadable",
          message: `O leitor de PDF não pôde ser carregado: ${
            error instanceof Error ? error.message : "erro desconhecido"
          }`,
        },
      ],
    };
  }

  let pdfDocument: Awaited<ReturnType<typeof pdfjs.getDocument>["promise"]>;
  try {
    pdfDocument = await pdfjs.getDocument({ data }).promise;
  } catch (error) {
    return {
      result: null,
      errors: [
        {
          code: "unreadable",
          message: `O PDF não pôde ser aberto: ${
            error instanceof Error ? error.message : "erro desconhecido"
          }. Arquivos protegidos por senha precisam ser desbloqueados antes.`,
        },
      ],
    };
  }

  const pages: string[] = [];
  const charactersPerPage: number[] = [];

  for (let number = 1; number <= pdfDocument.numPages; number += 1) {
    if (options.signal?.aborted) return cancelled();
    report({
      stage: "reading-pdf",
      message: `Lendo texto da página ${number} de ${pdfDocument.numPages}.`,
      pageNumber: number,
      pageCount: pdfDocument.numPages,
      progress: (number - 1) / Math.max(1, pdfDocument.numPages),
    });

    const page = await pdfDocument.getPage(number);
    const textContent = await page.getTextContent();
    const byLine: { y: number; parts: { x: number; text: string }[] }[] = [];

    for (const item of textContent.items) {
      if (!("str" in item) || !item.str.trim()) continue;
      const transform = item.transform as number[];
      const y = transform[5];
      const line = byLine.find((candidate) => Math.abs(candidate.y - y) < 4);
      if (line) {
        line.parts.push({ x: transform[4], text: item.str });
      } else {
        byLine.push({ y, parts: [{ x: transform[4], text: item.str }] });
      }
    }

    const lines = byLine
      .sort((left, right) => right.y - left.y)
      .map((line) =>
        line.parts
          .sort((left, right) => left.x - right.x)
          .map((part) => part.text)
          .join(" ")
          .replace(/\s+/g, " ")
          .trim(),
      )
      .filter(Boolean);
    const pageText = lines.join("\n");
    pages.push(pageText);
    charactersPerPage.push(pageText.length);
  }

  report({
    stage: "reading-pdf",
    message: "Camada de texto analisada.",
    pageCount: pdfDocument.numPages,
    progress: 1,
  });
  if (options.signal?.aborted) return cancelled();

  const nativeCharactersPerPage = [...charactersPerPage];
  const lowTextPageCount = nativeCharactersPerPage.filter(
    (count) => count < MINIMUM_INVOICE_CHARACTERS_PER_PAGE,
  ).length;
  const candidatePages = enableOcr
    ? invoicePdfPagesRequiringOcr(nativeCharactersPerPage)
    : [];
  const ocrPages: number[] = [];
  let ocrFailure: string | null = null;

  if (candidatePages.length > 0) {
    if (typeof document === "undefined") {
      ocrFailure = "OCR indisponível fora do navegador.";
    } else {
      let worker: import("tesseract.js").Worker | null = null;
      let activePageNumber: number | undefined;

      try {
        report({
          stage: "loading-ocr",
          message: "Carregando OCR em português.",
          pageCount: pdfDocument.numPages,
          progress: 0,
        });

        const tesseract = await import("tesseract.js");
        if (options.signal?.aborted) return cancelled();

        worker = await tesseract.createWorker("por", tesseract.OEM.LSTM_ONLY, {
          logger: (message) => {
            if (activePageNumber === undefined) {
              report({
                stage: "loading-ocr",
                message: "Preparando o mecanismo de OCR.",
                pageCount: pdfDocument.numPages,
                progress: message.progress,
              });
              return;
            }
            report({
              stage: "recognizing-page",
              message: `Reconhecendo página ${activePageNumber} de ${pdfDocument.numPages}.`,
              pageNumber: activePageNumber,
              pageCount: pdfDocument.numPages,
              progress: message.progress,
            });
          },
        });
        await worker.setParameters({
          tessedit_pageseg_mode: tesseract.PSM.AUTO,
          preserve_interword_spaces: "1",
          user_defined_dpi: "180",
        });

        for (const pageNumber of candidatePages) {
          if (options.signal?.aborted) return cancelled();
          activePageNumber = pageNumber;
          report({
            stage: "rendering-page",
            message: `Preparando página ${pageNumber} de ${pdfDocument.numPages} para OCR.`,
            pageNumber,
            pageCount: pdfDocument.numPages,
            progress: 0,
          });

          const page = await pdfDocument.getPage(pageNumber);
          const requestedViewport = page.getViewport({
            scale: OCR_RENDER_SCALE,
          });
          const requestedPixels =
            requestedViewport.width * requestedViewport.height;
          const safeScale =
            requestedPixels > MAXIMUM_OCR_CANVAS_PIXELS
              ? OCR_RENDER_SCALE *
                Math.sqrt(MAXIMUM_OCR_CANVAS_PIXELS / requestedPixels)
              : OCR_RENDER_SCALE;
          const viewport = page.getViewport({ scale: safeScale });
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(viewport.width));
          canvas.height = Math.max(1, Math.round(viewport.height));

          try {
            await page.render({ canvas, viewport }).promise;
            if (options.signal?.aborted) return cancelled();

            report({
              stage: "recognizing-page",
              message: `Reconhecendo página ${pageNumber} de ${pdfDocument.numPages}.`,
              pageNumber,
              pageCount: pdfDocument.numPages,
              progress: 0,
            });
            const recognized = await worker.recognize(canvas, {
              rotateAuto: true,
            });
            if (options.signal?.aborted) return cancelled();

            const ocrText = normalizeOcrText(recognized.data.text);
            const index = pageNumber - 1;
            if (ocrText.length > pages[index].length) {
              pages[index] = ocrText;
              charactersPerPage[index] = ocrText.length;
              ocrPages.push(pageNumber);
            }
          } finally {
            canvas.width = 0;
            canvas.height = 0;
          }
        }
      } catch (error) {
        if (options.signal?.aborted) return cancelled();
        ocrFailure =
          error instanceof Error ? error.message : "erro desconhecido no OCR";
      } finally {
        if (worker) {
          await worker.terminate().catch(() => undefined);
        }
      }
    }
  }

  const text = pages.join("\n").trim();
  const average =
    charactersPerPage.reduce((total, count) => total + count, 0) /
    Math.max(1, charactersPerPage.length);

  if (average < MINIMUM_INVOICE_CHARACTERS_PER_PAGE) {
    const message = ocrFailure
      ? `${fileName} não tem camada de texto aproveitável e o OCR não pôde ser concluído (${ocrFailure}). Verifique a conexão ou use a segunda via em PDF nativo.`
      : enableOcr
        ? `${fileName} tem ${pdfDocument.numPages} página(s), mas o OCR não encontrou texto suficiente. Use uma digitalização mais nítida ou a segunda via em PDF nativo.`
        : `${fileName} não tem camada de texto aproveitável. Ative o OCR ou use a segunda via em PDF nativo.`;
    return {
      result: null,
      errors: [
        {
          code: ocrFailure ? "ocr-unavailable" : "no-text-layer",
          message,
        },
      ],
    };
  }

  const method: PdfExtractionMethod =
    ocrPages.length === 0
      ? "text-layer"
      : ocrPages.length === pdfDocument.numPages
        ? "ocr"
        : "hybrid";
  const warnings: string[] = [
    `${INVOICE_PDF_VERSION}: ${pdfDocument.numPages} página(s), ${text.length} caracteres, método ${method}.`,
  ];

  if (ocrPages.length > 0) {
    warnings.push(
      `OCR aplicado ${ocrPages.length === 1 ? "à página" : "às páginas"} ${ocrPages.join(", ")}.`,
    );
  }
  if (ocrFailure) {
    warnings.push(
      `O OCR não foi concluído (${ocrFailure}); o texto nativo disponível foi mantido.`,
    );
  }
  if (enableOcr && lowTextPageCount > candidatePages.length) {
    warnings.push(
      `O OCR foi limitado a ${MAXIMUM_INVOICE_OCR_PAGES} páginas; ${lowTextPageCount - candidatePages.length} página(s) de baixa densidade não foram processadas.`,
    );
  }
  const remainingLowTextPages = charactersPerPage.filter(
    (count) => count < MINIMUM_INVOICE_CHARACTERS_PER_PAGE,
  ).length;
  if (remainingLowTextPages > 0) {
    warnings.push(
      `${remainingLowTextPages} página(s) continuaram sem texto suficiente; confira os campos importados.`,
    );
  }

  return {
    result: {
      version: INVOICE_PDF_VERSION,
      text,
      pageCount: pdfDocument.numPages,
      method,
      ocrPages,
      nativeCharactersPerPage,
      charactersPerPage,
      warnings,
    },
    errors: [],
  };
}
