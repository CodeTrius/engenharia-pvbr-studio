import test from "node:test";
import assert from "node:assert/strict";

import {
  MAXIMUM_INVOICE_OCR_PAGES,
  MINIMUM_INVOICE_CHARACTERS_PER_PAGE,
  extractPdfText,
  invoicePdfPagesRequiringOcr,
} from "../app/invoice-pdf.ts";

test("invoice OCR selects only pages with an insufficient text layer", () => {
  assert.deepEqual(
    invoicePdfPagesRequiringOcr([
      0,
      MINIMUM_INVOICE_CHARACTERS_PER_PAGE - 1,
      MINIMUM_INVOICE_CHARACTERS_PER_PAGE,
      400,
      12,
    ]),
    [1, 2, 5],
  );
});

test("invoice OCR caps work to the configured page limit", () => {
  const pageCounts = Array.from(
    { length: MAXIMUM_INVOICE_OCR_PAGES + 3 },
    () => 0,
  );

  assert.deepEqual(
    invoicePdfPagesRequiringOcr(pageCounts),
    Array.from({ length: MAXIMUM_INVOICE_OCR_PAGES }, (_, index) => index + 1),
  );
  assert.deepEqual(invoicePdfPagesRequiringOcr(pageCounts, 0), []);
});

test("invoice PDF extraction reports cancellation before loading PDF.js", async () => {
  const controller = new AbortController();
  controller.abort();

  const extraction = await extractPdfText(
    new Blob(["%PDF-placeholder"], { type: "application/pdf" }),
    "cancelada.pdf",
    { signal: controller.signal },
  );

  assert.equal(extraction.result, null);
  assert.equal(extraction.errors[0]?.code, "cancelled");
});

test("invoice PDF extraction rejects non-PDF input before loading PDF.js", async () => {
  const extraction = await extractPdfText(
    new Blob(["isto não é um PDF"], { type: "text/plain" }),
    "fatura.txt",
  );

  assert.equal(extraction.result, null);
  assert.equal(extraction.errors[0]?.code, "not-pdf");
});
