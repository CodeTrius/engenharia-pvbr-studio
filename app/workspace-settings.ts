/**
 * Configurações do espaço de trabalho: marca, padrões de relatório e moeda.
 *
 * A regra que define este arquivo é negativa: **nada entra aqui sem já ter quem
 * leia**. O defeito que eu mais encontrei nesta base foi motor que produz
 * número e tela que o descarta; uma área de configurações é o caminho perfeito
 * para o defeito inverso — campo bonito que o usuário preenche, salva, e que
 * não muda coisa alguma. Isso é pior que a ausência do campo, porque promete.
 *
 * Por isso cada campo abaixo aponta para o seu leitor:
 *
 * - `brand.companyName` e `brand.logoDataUrl` substituem o "PVBR STUDIO"
 *   cravado no cabeçalho de todas as páginas do relatório;
 * - `brand.documentFooter` entra no rodapé, ao lado do fingerprint;
 * - `reportDefaults.*` alimentam um relatório NOVO, que hoje nasce vazio e
 *   bloqueia a emissão até alguém redigitar o responsável a cada vez;
 * - `locale.currencyCode` e `locale.localeTag` governam a formatação de
 *   dinheiro, hoje presa em `pt-BR`/`BRL` em três telas;
 * - `locale.decimalDigits` governa a precisão padrão dos números do relatório.
 *
 * O QUE DELIBERADAMENTE NÃO EXISTE AQUI: seletor de sistema de unidades. O
 * produto é métrico de ponta a ponta, a energia já escala sozinha entre kWh,
 * MWh e GWh, e não há um único cálculo que leia uma preferência imperial.
 * Oferecer o seletor criaria a impressão de que trocar nele muda alguma coisa.
 */

export const WORKSPACE_SETTINGS_SCHEMA_VERSION = 1 as const;
export const WORKSPACE_SETTINGS_STORAGE_KEY = "pvbr-workspace-settings";

export const WORKSPACE_SETTINGS_LIMITATIONS = [
  "Não há sistema de unidades configurável. O produto é métrico de ponta a ponta e nenhum cálculo lê preferência imperial; um seletor aqui prometeria o que não existe.",
  "A moeda troca o símbolo e o formato, e NÃO converte valor. Mudar de BRL para USD passa a escrever US$ sobre os mesmos números, sem aplicar câmbio nenhum.",
  "A marca entra no cabeçalho e no rodapé do relatório. Ela não altera a classificação do documento nem as declarações de limitação, que seguem o motor e não o emissor.",
  "Os padrões alimentam relatórios NOVOS. Relatório já salvo mantém o que foi gravado nele, para que abrir um documento antigo não o reescreva sozinho.",
  "As configurações ficam no navegador, junto dos projetos. Não acompanham o usuário entre dispositivos, e limpar os dados do site as apaga.",
] as const;

export type WorkspaceBrandSettings = {
  /** Substitui "PVBR STUDIO" no cabeçalho de cada página do relatório. */
  companyName: string;
  /** Imagem embutida como data URL; nula mantém só o nome. */
  logoDataUrl: string | null;
  /** Linha livre no rodapé, ao lado do fingerprint. */
  documentFooter: string;
};

export type WorkspaceReportDefaults = {
  company: string;
  preparedBy: string;
  reviewedBy: string;
  /** Prefixo do número do documento, antes do identificador do projeto. */
  reportNumberPrefix: string;
  revision: string;
  includeMonthlyResults: boolean;
  includeLossDiagram: boolean;
  includeNearShading: boolean;
  includeWarnings: boolean;
};

export type WorkspaceLocaleSettings = {
  /** Código ISO 4217. Troca símbolo e formato; não converte valor. */
  currencyCode: string;
  /** Marcação BCP 47 usada na formatação de números e datas. */
  localeTag: string;
  decimalDigits: number;
};

export type WorkspaceSettings = {
  schemaVersion: typeof WORKSPACE_SETTINGS_SCHEMA_VERSION;
  brand: WorkspaceBrandSettings;
  reportDefaults: WorkspaceReportDefaults;
  locale: WorkspaceLocaleSettings;
};

export const DEFAULT_WORKSPACE_SETTINGS: WorkspaceSettings = Object.freeze({
  schemaVersion: WORKSPACE_SETTINGS_SCHEMA_VERSION,
  brand: Object.freeze({
    companyName: "PVBR STUDIO",
    logoDataUrl: null,
    documentFooter: "",
  }),
  reportDefaults: Object.freeze({
    company: "",
    preparedBy: "",
    reviewedBy: "",
    reportNumberPrefix: "PVBR",
    revision: "R00",
    includeMonthlyResults: true,
    includeLossDiagram: true,
    includeNearShading: true,
    includeWarnings: true,
  }),
  locale: Object.freeze({
    currencyCode: "BRL",
    localeTag: "pt-BR",
    decimalDigits: 1,
  }),
}) as WorkspaceSettings;

/** Limite do logotipo. Ele viaja embutido em cada projeto exportado. */
export const MAX_BRAND_LOGO_BYTES = 256 * 1024;

const text = (value: unknown, fallback: string, maxLength = 120): string => {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  return trimmed.length ? trimmed.slice(0, maxLength) : fallback;
};

const flag = (value: unknown, fallback: boolean): boolean =>
  typeof value === "boolean" ? value : fallback;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/**
 * Códigos aceitos. Lista curta e explícita em vez de aceitar qualquer string:
 * um código inválido faz `Intl.NumberFormat` lançar, e o erro apareceria longe
 * daqui, no meio de uma tabela de fluxo de caixa.
 */
export const SUPPORTED_CURRENCIES = [
  { code: "BRL", label: "Real brasileiro (R$)" },
  { code: "USD", label: "Dólar americano (US$)" },
  { code: "EUR", label: "Euro (€)" },
] as const;

export const SUPPORTED_LOCALES = [
  { tag: "pt-BR", label: "Português do Brasil" },
  { tag: "en-US", label: "English (United States)" },
  { tag: "es-AR", label: "Español (Argentina)" },
] as const;

export function normalizeWorkspaceSettings(input: unknown): WorkspaceSettings {
  const base = DEFAULT_WORKSPACE_SETTINGS;
  if (!isRecord(input)) return base;

  const brandRaw = isRecord(input.brand) ? input.brand : {};
  const defaultsRaw = isRecord(input.reportDefaults) ? input.reportDefaults : {};
  const localeRaw = isRecord(input.locale) ? input.locale : {};

  const currency = SUPPORTED_CURRENCIES.some(
    (entry) => entry.code === localeRaw.currencyCode,
  )
    ? (localeRaw.currencyCode as string)
    : base.locale.currencyCode;
  const localeTag = SUPPORTED_LOCALES.some(
    (entry) => entry.tag === localeRaw.localeTag,
  )
    ? (localeRaw.localeTag as string)
    : base.locale.localeTag;
  const digitsRaw = localeRaw.decimalDigits;
  const decimalDigits =
    typeof digitsRaw === "number" && Number.isInteger(digitsRaw) && digitsRaw >= 0 && digitsRaw <= 4
      ? digitsRaw
      : base.locale.decimalDigits;

  const logo =
    typeof brandRaw.logoDataUrl === "string" &&
    brandRaw.logoDataUrl.startsWith("data:image/") &&
    brandRaw.logoDataUrl.length <= MAX_BRAND_LOGO_BYTES * 2
      ? brandRaw.logoDataUrl
      : null;

  return {
    schemaVersion: WORKSPACE_SETTINGS_SCHEMA_VERSION,
    brand: {
      companyName: text(brandRaw.companyName, base.brand.companyName, 60),
      logoDataUrl: logo,
      documentFooter: text(brandRaw.documentFooter, base.brand.documentFooter, 160),
    },
    reportDefaults: {
      company: text(defaultsRaw.company, base.reportDefaults.company, 80),
      preparedBy: text(defaultsRaw.preparedBy, base.reportDefaults.preparedBy, 80),
      reviewedBy: text(defaultsRaw.reviewedBy, base.reportDefaults.reviewedBy, 80),
      reportNumberPrefix: text(
        defaultsRaw.reportNumberPrefix,
        base.reportDefaults.reportNumberPrefix,
        16,
      ),
      revision: text(defaultsRaw.revision, base.reportDefaults.revision, 12),
      includeMonthlyResults: flag(
        defaultsRaw.includeMonthlyResults,
        base.reportDefaults.includeMonthlyResults,
      ),
      includeLossDiagram: flag(
        defaultsRaw.includeLossDiagram,
        base.reportDefaults.includeLossDiagram,
      ),
      includeNearShading: flag(
        defaultsRaw.includeNearShading,
        base.reportDefaults.includeNearShading,
      ),
      includeWarnings: flag(
        defaultsRaw.includeWarnings,
        base.reportDefaults.includeWarnings,
      ),
    },
    locale: { currencyCode: currency, localeTag, decimalDigits },
  };
}

/* -------------------------------------------------------------------------- */
/*  Leitores                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Formata dinheiro na moeda configurada.
 *
 * Troca símbolo e formato, e NÃO converte: passar de BRL para USD escreve US$
 * sobre os mesmos números. Converter exigiria câmbio com data, que o programa
 * não tem — e inventar um daria número pior que nenhum.
 */
export function formatWorkspaceCurrency(
  value: number,
  locale: WorkspaceLocaleSettings,
): string {
  if (!Number.isFinite(value)) return "-";
  return new Intl.NumberFormat(locale.localeTag, {
    style: "currency",
    currency: locale.currencyCode,
  }).format(value);
}

export function formatWorkspaceNumber(
  value: number | null | undefined,
  locale: WorkspaceLocaleSettings,
  digits?: number,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "-";
  const fractionDigits = digits ?? locale.decimalDigits;
  return value.toLocaleString(locale.localeTag, {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  });
}

/**
 * Monta o número do documento a partir do prefixo configurado.
 *
 * O identificador do projeto entra em caixa alta e sem acento porque ele vai
 * para a capa, para o nome do arquivo e para o protocolo da distribuidora.
 */
export function buildReportNumber(prefix: string, projectName: string): string {
  const slug = projectName
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "")
    .toUpperCase()
    .slice(0, 16);
  const cleanPrefix = prefix.trim().toUpperCase();
  if (!cleanPrefix) return slug || "RELATORIO";
  return slug ? `${cleanPrefix}-${slug}` : cleanPrefix;
}

/* -------------------------------------------------------------------------- */
/*  Persistência                                                               */
/* -------------------------------------------------------------------------- */

/*
 * Cache do espaço de trabalho ativo.
 *
 * Os formatadores do relatório são funções soltas de módulo, chamadas em 87
 * pontos dentro de oito componentes de página. Passar a configuração por
 * parâmetro em todos eles seria uma mudança mecânica grande e arriscada; e
 * atribuir um ponteiro durante a renderização é efeito colateral em render,
 * que o React proíbe com razão.
 *
 * A saída é reconhecer onde este estado realmente vive: ele é GLOBAL do espaço
 * de trabalho, não de um componente. O cache é preenchido por leitura — nunca
 * por escrita durante render — e invalidado quando a configuração é salva.
 */
let cachedSettings: WorkspaceSettings | null = null;

export function getActiveWorkspaceSettings(): WorkspaceSettings {
  if (!cachedSettings) cachedSettings = loadWorkspaceSettings();
  return cachedSettings;
}

export function getActiveLocale(): WorkspaceLocaleSettings {
  return getActiveWorkspaceSettings().locale;
}

export function loadWorkspaceSettings(): WorkspaceSettings {
  if (typeof window === "undefined") return DEFAULT_WORKSPACE_SETTINGS;
  try {
    const raw = window.localStorage.getItem(WORKSPACE_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_WORKSPACE_SETTINGS;
    return normalizeWorkspaceSettings(JSON.parse(raw));
  } catch {
    // Configuração corrompida não pode derrubar o programa: ela volta ao
    // padrão, que é sempre utilizável, em vez de propagar a exceção.
    return DEFAULT_WORKSPACE_SETTINGS;
  }
}

export function saveWorkspaceSettings(settings: WorkspaceSettings): void {
  const normalized = normalizeWorkspaceSettings(settings);
  cachedSettings = normalized;
  if (typeof window === "undefined") return;
  window.localStorage.setItem(
    WORKSPACE_SETTINGS_STORAGE_KEY,
    JSON.stringify(normalized),
  );
}
