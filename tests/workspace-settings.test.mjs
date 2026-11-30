import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  buildReportNumber,
  DEFAULT_WORKSPACE_SETTINGS,
  formatWorkspaceCurrency,
  formatWorkspaceNumber,
  normalizeWorkspaceSettings,
  SUPPORTED_CURRENCIES,
  SUPPORTED_LOCALES,
  WORKSPACE_SETTINGS_LIMITATIONS,
} from "../app/workspace-settings.ts";

/* -------------------------------------------------------------------------- */
/*  Normalização defensiva                                                     */
/* -------------------------------------------------------------------------- */

test("entrada inválida vira o padrão, em vez de derrubar o programa", () => {
  for (const garbage of [null, undefined, 42, "texto", [], { brand: 7 }]) {
    const settings = normalizeWorkspaceSettings(garbage);
    assert.equal(settings.schemaVersion, 1);
    assert.equal(settings.locale.currencyCode, "BRL");
    assert.equal(settings.brand.companyName, "PVBR STUDIO");
  }
});

test("moeda fora da lista cai no padrão: código inválido faz o Intl lançar", () => {
  const settings = normalizeWorkspaceSettings({
    locale: { currencyCode: "XYZ", localeTag: "xx-YY" },
  });
  // O erro apareceria longe daqui, no meio de uma tabela de fluxo de caixa.
  assert.equal(settings.locale.currencyCode, "BRL");
  assert.equal(settings.locale.localeTag, "pt-BR");
});

test("toda moeda e todo idioma oferecidos são aceitos de volta", () => {
  for (const currency of SUPPORTED_CURRENCIES) {
    const settings = normalizeWorkspaceSettings({
      locale: { currencyCode: currency.code },
    });
    assert.equal(settings.locale.currencyCode, currency.code);
  }
  for (const locale of SUPPORTED_LOCALES) {
    const settings = normalizeWorkspaceSettings({ locale: { localeTag: locale.tag } });
    assert.equal(settings.locale.localeTag, locale.tag);
  }
});

test("casas decimais fora de 0 a 4 voltam ao padrão", () => {
  for (const digits of [-1, 5, 1.5, "2", NaN]) {
    assert.equal(
      normalizeWorkspaceSettings({ locale: { decimalDigits: digits } }).locale
        .decimalDigits,
      1,
    );
  }
  assert.equal(
    normalizeWorkspaceSettings({ locale: { decimalDigits: 3 } }).locale.decimalDigits,
    3,
  );
});

test("logotipo só é aceito como data URL de imagem", () => {
  assert.equal(
    normalizeWorkspaceSettings({ brand: { logoDataUrl: "https://exemplo/x.png" } })
      .brand.logoDataUrl,
    null,
  );
  assert.equal(
    normalizeWorkspaceSettings({ brand: { logoDataUrl: "javascript:alert(1)" } })
      .brand.logoDataUrl,
    null,
  );
  const valido = "data:image/png;base64,iVBORw0KGgo=";
  assert.equal(
    normalizeWorkspaceSettings({ brand: { logoDataUrl: valido } }).brand.logoDataUrl,
    valido,
  );
});

test("texto em branco não apaga o padrão, e texto longo é cortado", () => {
  assert.equal(
    normalizeWorkspaceSettings({ brand: { companyName: "   " } }).brand.companyName,
    "PVBR STUDIO",
  );
  const longo = "A".repeat(500);
  assert.ok(
    normalizeWorkspaceSettings({ brand: { companyName: longo } }).brand.companyName
      .length <= 60,
  );
});

/* -------------------------------------------------------------------------- */
/*  Formatação                                                                 */
/* -------------------------------------------------------------------------- */

test("a moeda troca símbolo e formato, e NÃO converte valor", () => {
  const brl = formatWorkspaceCurrency(1234.5, {
    currencyCode: "BRL",
    localeTag: "pt-BR",
    decimalDigits: 1,
  });
  const usd = formatWorkspaceCurrency(1234.5, {
    currencyCode: "USD",
    localeTag: "en-US",
    decimalDigits: 1,
  });
  assert.match(brl, /R\$/);
  assert.match(usd, /\$/);
  // Mesmo número nos dois: converter exigiria câmbio com data, que não há.
  assert.ok(brl.includes("234"));
  assert.ok(usd.includes("234"));
});

test("valor não finito vira traço, e não NaN na tela", () => {
  const locale = { currencyCode: "BRL", localeTag: "pt-BR", decimalDigits: 1 };
  assert.equal(formatWorkspaceCurrency(Number.NaN, locale), "-");
  assert.equal(formatWorkspaceNumber(Number.POSITIVE_INFINITY, locale), "-");
  assert.equal(formatWorkspaceNumber(null, locale), "-");
});

test("a precisão padrão vem da configuração, e o chamador pode sobrepor", () => {
  const locale = { currencyCode: "BRL", localeTag: "pt-BR", decimalDigits: 3 };
  assert.equal(formatWorkspaceNumber(1.23456, locale), "1,235");
  assert.equal(formatWorkspaceNumber(1.23456, locale, 1), "1,2");
});

/* -------------------------------------------------------------------------- */
/*  Número do documento                                                        */
/* -------------------------------------------------------------------------- */

test("o número do documento perde acento e caixa, porque vai para o protocolo", () => {
  // O corte em 16 caracteres é o que produz "…BOAVIS": o número vai para a
  // capa, para o nome do arquivo e para o protocolo, onde cabe pouco.
  assert.equal(buildReportNumber("PVBR", "Usina Solar Boa Vista"), "PVBR-USINASOLARBOAVIS");
  assert.equal(buildReportNumber("eng", "Fazenda Sertão"), "ENG-FAZENDASERTAO");
});

test("prefixo vazio não deixa o número começar com hífen", () => {
  assert.equal(buildReportNumber("", "Carport Lagoa"), "CARPORTLAGOA");
  assert.equal(buildReportNumber("  ", "Carport Lagoa"), "CARPORTLAGOA");
});

test("projeto sem caracteres aproveitáveis ainda produz número utilizável", () => {
  assert.equal(buildReportNumber("PVBR", "——"), "PVBR");
  assert.equal(buildReportNumber("", "——"), "RELATORIO");
});

/* -------------------------------------------------------------------------- */
/*  A regra negativa do módulo                                                 */
/* -------------------------------------------------------------------------- */

test("todo campo configurável tem um leitor no código", () => {
  const sources = [
    "app/report-studio.tsx",
    "app/dashboard.tsx",
    "app/workspace-settings.ts",
  ]
    .map((path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8"))
    .join("\n");

  // Uma área de configurações é o caminho perfeito para o defeito inverso ao
  // que esta base vive consertando: campo que o usuário preenche, salva, e que
  // não muda coisa alguma. Isso é pior que a ausência do campo, porque promete.
  for (const field of [
    "companyName",
    "logoDataUrl",
    "documentFooter",
    "preparedBy",
    "reviewedBy",
    "reportNumberPrefix",
    "includeLossDiagram",
    "currencyCode",
    "localeTag",
    "decimalDigits",
  ]) {
    const uses = sources.split(field).length - 1;
    assert.ok(uses >= 2, `${field} precisa de um leitor fora do próprio módulo`);
  }
});

test("não existe seletor de unidades, e o módulo diz por quê", () => {
  const source = readFileSync(
    new URL("../app/workspace-settings.ts", import.meta.url),
    "utf8",
  );
  // A ausencia e verificada no CODIGO, e nao na prosa: um campo de unidades
  // teria de aparecer como propriedade de tipo, e nenhuma existe.
  assert.ok(!/unitSystem\s*:/.test(source), 'nao deve haver campo de sistema de unidades');
  assert.ok(!/measurementSystem\s*:/.test(source));
  assert.ok(!/unitSystem/.test(source), "um seletor de unidades não deve existir");
  const texto = WORKSPACE_SETTINGS_LIMITATIONS.join(" ");
  assert.match(texto, /métrico de ponta a ponta/);
  assert.match(texto, /NÃO converte/);
});

test("os padrões de fábrica são coerentes e congelados", () => {
  assert.equal(DEFAULT_WORKSPACE_SETTINGS.locale.currencyCode, "BRL");
  assert.equal(DEFAULT_WORKSPACE_SETTINGS.reportDefaults.revision, "R00");
  assert.ok(Object.isFrozen(DEFAULT_WORKSPACE_SETTINGS));
  assert.ok(WORKSPACE_SETTINGS_LIMITATIONS.length >= 5);
});
