/**
 * Importador defensivo para os arquivos textuais de projeto do PVsyst.
 *
 * O formato e interno ao PVsyst e nao possui contrato publico de campos. Por
 * isso este modulo reconhece somente a estrutura textual documentada e os
 * campos de projeto mostrados no exemplo oficial. Todo o restante continua
 * contado como nao mapeado e exige revisao no PVBR Studio.
 */

export const PVSYST_IMPORT_VERSION = "PVBR PVsyst Import 0.1";
export const PVSYST_MAX_FILE_BYTES = 5 * 1024 * 1024;
export const PVSYST_MAX_FILES = 32;

export type PvsystTextEncoding = "utf-8" | "windows-1252";
export type PvsystFileKind = "project" | "variant";

export type PvsystSourceFile = {
  name: string;
  contents: string;
  encoding?: PvsystTextEncoding;
};

export type PvsystImportErrorCode =
  | "empty-file"
  | "unsupported-extension"
  | "binary-format"
  | "invalid-root"
  | "malformed-object"
  | "unsupported-version"
  | "duplicate-project-file"
  | "duplicate-source-file"
  | "too-many-files";

export type PvsystImportError = {
  code: PvsystImportErrorCode;
  message: string;
  fileName?: string;
  line?: number;
};

export type PvsystField = {
  fileName: string;
  path: string;
  key: string;
  value: string;
};

export type PvsystObjectNode = {
  key: string;
  type: string;
  path: string;
  fields: PvsystField[];
  children: PvsystObjectNode[];
};

export type ParsedPvsystFile = {
  name: string;
  kind: PvsystFileKind;
  encoding: PvsystTextEncoding;
  version: string | null;
  root: PvsystObjectNode;
  fields: PvsystField[];
};

export type PvsystImportedSite = {
  name: string | null;
  country: string | null;
  region: string | null;
  source: string | null;
  latitude: number | null;
  longitude: number | null;
  altitudeM: number | null;
  timeZoneHours: number | null;
  albedo: number[];
};

export type PvsystImportedVariant = {
  fileName: string;
  label: string;
  version: string | null;
  mappedFieldCount: number;
  unmappedFieldCount: number;
};

export type PvsystImportPreview = {
  generator: typeof PVSYST_IMPORT_VERSION;
  projectFileName: string | null;
  projectName: string;
  pvsystVersion: string | null;
  projectDate: string | null;
  meteoFileName: string | null;
  site: PvsystImportedSite;
  designTemperatures: {
    minimumC: number | null;
    operatingC: number | null;
    operatingMinimumC: number | null;
    operatingMaximumC: number | null;
  };
  variants: PvsystImportedVariant[];
  sourceFiles: string[];
  mappedFields: PvsystField[];
  unmappedFields: PvsystField[];
  warnings: string[];
  blockers: string[];
};

export type PvsystProjectImportProvenance = {
  generator: typeof PVSYST_IMPORT_VERSION;
  importedAt: string;
  projectFileName: string | null;
  variantFileName: string | null;
  pvsystVersion: string | null;
  meteoFileName: string | null;
  mappedFieldCount: number;
  unmappedFieldCount: number;
  warnings: string[];
};

export type PvsystProjectDraft = {
  name: string;
  variant: string;
  city: string;
  state: string;
  capacityKwp: number;
  location?: {
    address: string;
    city: string;
    state: string;
    latitude: number;
    longitude: number;
    altitudeM: number | null;
    source: "manual";
  };
  provenance: Omit<PvsystProjectImportProvenance, "importedAt">;
};

const PROJECT_EXTENSION = /\.prj$/i;
const VARIANT_EXTENSION = /\.vc[a-z0-9]$/i;
const OBJECT_OPEN = /^PVObject_(.*?)\s*=\s*(.+)$/i;
const OBJECT_CLOSE = /^End\s+of\s+PVObject(?:\s+(.+))?$/i;

const PROJECT_FIELD_KEYS = new Set(
  [
    "Version",
    "ProjectDate",
    "MeteoFileName",
    "Albedo",
    "DesignTempMin",
    "TempOper",
    "TempOperMin",
    "TempOperMax",
  ].map((key) => key.toLocaleLowerCase("en-US")),
);

const SITE_FIELD_KEYS = new Set(
  [
    "Site",
    "Country",
    "Region",
    "Source",
    "Latitude",
    "Longitude",
    "Altitude",
    "TimeZone",
    "Albedo",
  ].map((key) => key.toLocaleLowerCase("en-US")),
);

function normalizedKey(value: string) {
  return value.trim().toLocaleLowerCase("en-US");
}

function fileKind(name: string): PvsystFileKind | null {
  if (PROJECT_EXTENSION.test(name)) return "project";
  if (VARIANT_EXTENSION.test(name)) return "variant";
  return null;
}

function fileStem(name: string) {
  return name.replace(/\.(?:prj|vc[a-z0-9])$/i, "").trim() || "Projeto PVsyst";
}

function containsBinaryData(contents: string) {
  if (contents.includes("\0")) return true;
  const sample = contents.slice(0, 8192);
  if (!sample) return false;
  let controls = 0;
  for (const character of sample) {
    const code = character.charCodeAt(0);
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) controls += 1;
  }
  return controls / sample.length > 0.02;
}

export function decodePvsystBytes(bytes: Uint8Array): {
  contents: string;
  encoding: PvsystTextEncoding;
} {
  try {
    return {
      contents: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      encoding: "utf-8",
    };
  } catch {
    return {
      contents: new TextDecoder("windows-1252").decode(bytes),
      encoding: "windows-1252",
    };
  }
}

function firstField(
  fields: PvsystField[],
  keys: string[],
): PvsystField | null {
  const wanted = new Set(keys.map(normalizedKey));
  return fields.find((field) => wanted.has(normalizedKey(field.key))) ?? null;
}

function parseFinite(value: string | undefined): number | null {
  if (!value) return null;
  const parsed = Number(value.trim().replace(",", "."));
  return Number.isFinite(parsed) ? parsed : null;
}

function parseNumberList(value: string | undefined) {
  if (!value) return [];
  return value
    .split(/[;,]/)
    .map((item) => parseFinite(item))
    .filter((item): item is number => item !== null);
}

function parseVersionNumber(version: string | null) {
  if (!version) return null;
  const match = version.match(/\d+(?:[.,]\d+)?/);
  return match ? Number(match[0].replace(",", ".")) : null;
}

export function parsePvsystTextFile(source: PvsystSourceFile): {
  result: ParsedPvsystFile | null;
  errors: PvsystImportError[];
} {
  const kind = fileKind(source.name);
  if (!kind) {
    return {
      result: null,
      errors: [
        {
          code: "unsupported-extension",
          fileName: source.name,
          message: `${source.name}: selecione um arquivo .PRJ ou uma variante .VCi.`,
        },
      ],
    };
  }
  const contents = source.contents.replace(/^\uFEFF/, "");
  if (!contents.trim()) {
    return {
      result: null,
      errors: [
        {
          code: "empty-file",
          fileName: source.name,
          message: `${source.name}: o arquivo esta vazio.`,
        },
      ],
    };
  }
  if (containsBinaryData(contents)) {
    return {
      result: null,
      errors: [
        {
          code: "binary-format",
          fileName: source.name,
          message: `${source.name}: formato binario nao suportado. Exporte o projeto em uma versao textual do PVsyst (6.40 ou posterior).`,
        },
      ],
    };
  }

  let root: PvsystObjectNode | null = null;
  const stack: PvsystObjectNode[] = [];
  const fields: PvsystField[] = [];
  const lines = contents.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (!line) continue;
    const opening = line.match(OBJECT_OPEN);
    if (opening) {
      const key = opening[1] || "root";
      const type = opening[2].trim();
      const parent = stack.at(-1);
      const path = parent ? `${parent.path}/${key}` : key;
      const node: PvsystObjectNode = { key, type, path, fields: [], children: [] };
      if (parent) parent.children.push(node);
      else if (!root) root = node;
      else {
        return {
          result: null,
          errors: [
            {
              code: "malformed-object",
              fileName: source.name,
              line: index + 1,
              message: `${source.name}: segundo objeto raiz na linha ${index + 1}.`,
            },
          ],
        };
      }
      stack.push(node);
      continue;
    }
    const closing = line.match(OBJECT_CLOSE);
    if (closing) {
      const owner = stack.at(-1);
      if (!owner) {
        return {
          result: null,
          errors: [
            {
              code: "malformed-object",
              fileName: source.name,
              line: index + 1,
              message: `${source.name}: fechamento de objeto sem abertura na linha ${index + 1}.`,
            },
          ],
        };
      }
      const closingType = closing[1]?.trim();
      if (
        closingType &&
        normalizedKey(closingType) !== normalizedKey(owner.type)
      ) {
        return {
          result: null,
          errors: [
            {
              code: "malformed-object",
              fileName: source.name,
              line: index + 1,
              message: `${source.name}: o fechamento ${closingType} nao corresponde ao objeto ${owner.type} na linha ${index + 1}.`,
            },
          ],
        };
      }
      stack.pop();
      continue;
    }
    const separator = line.indexOf("=");
    if (separator < 1 || stack.length === 0) continue;
    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim();
    const owner = stack.at(-1)!;
    const field: PvsystField = {
      fileName: source.name,
      path: owner.path,
      key,
      value,
    };
    owner.fields.push(field);
    fields.push(field);
  }

  if (!root) {
    return {
      result: null,
      errors: [
        {
          code: "invalid-root",
          fileName: source.name,
          message: `${source.name}: nenhum objeto PVObject foi encontrado.`,
        },
      ],
    };
  }
  if (stack.length > 0) {
    return {
      result: null,
      errors: [
        {
          code: "malformed-object",
          fileName: source.name,
          message: `${source.name}: ha ${stack.length} objeto(s) sem fechamento.`,
        },
      ],
    };
  }
  if (kind === "project" && normalizedKey(root.type) !== "pvproject") {
    return {
      result: null,
      errors: [
        {
          code: "invalid-root",
          fileName: source.name,
          message: `${source.name}: o objeto raiz do .PRJ deveria ser pvProject, mas foi encontrado ${root.type}.`,
        },
      ],
    };
  }

  const version = firstField(fields, ["Version"])?.value ?? null;
  const numericVersion = parseVersionNumber(version);
  if (numericVersion !== null && numericVersion < 6.4) {
    return {
      result: null,
      errors: [
        {
          code: "unsupported-version",
          fileName: source.name,
          message: `${source.name}: PVsyst ${version} e anterior ao formato textual 6.40 suportado.`,
        },
      ],
    };
  }

  return {
    result: {
      name: source.name,
      kind,
      encoding: source.encoding ?? "utf-8",
      version,
      root,
      fields,
    },
    errors: [],
  };
}

function findSiteNode(root: PvsystObjectNode): PvsystObjectNode | null {
  const queue = [root];
  while (queue.length > 0) {
    const candidate = queue.shift()!;
    if (normalizedKey(candidate.type) === "pvsite") return candidate;
    queue.push(...candidate.children);
  }
  return null;
}

function fieldValue(fields: PvsystField[], key: string) {
  return firstField(fields, [key])?.value ?? null;
}

function mappedProjectFields(file: ParsedPvsystFile, site: PvsystObjectNode | null) {
  return file.fields.filter((field) => {
    const normalized = normalizedKey(field.key);
    if (site && field.path === site.path) return SITE_FIELD_KEYS.has(normalized);
    return field.path === file.root.path && PROJECT_FIELD_KEYS.has(normalized);
  });
}

function variantLabel(file: ParsedPvsystFile) {
  const explicit = firstField(file.fields, ["VariantName", "Variant", "Comment"]);
  if (explicit?.value.trim()) return explicit.value.trim();
  const extension = file.name.match(/\.([^.]+)$/)?.[1]?.toLocaleUpperCase("en-US");
  return extension ? `Variante ${extension}` : "Variante importada";
}

export function createPvsystImportPreview(sources: PvsystSourceFile[]): {
  preview: PvsystImportPreview | null;
  errors: PvsystImportError[];
} {
  if (sources.length > PVSYST_MAX_FILES) {
    return {
      preview: null,
      errors: [
        {
          code: "too-many-files",
          message: `Selecione no maximo ${PVSYST_MAX_FILES} arquivos por importacao.`,
        },
      ],
    };
  }
  const normalizedNames = sources.map((source) =>
    source.name.trim().toLocaleLowerCase("en-US"),
  );
  const duplicateName = normalizedNames.find(
    (name, index) => normalizedNames.indexOf(name) !== index,
  );
  if (duplicateName) {
    return {
      preview: null,
      errors: [
        {
          code: "duplicate-source-file",
          fileName: duplicateName,
          message: `${duplicateName}: o mesmo arquivo foi selecionado mais de uma vez.`,
        },
      ],
    };
  }
  const parsed: ParsedPvsystFile[] = [];
  const errors: PvsystImportError[] = [];
  for (const source of sources) {
    const outcome = parsePvsystTextFile(source);
    if (outcome.result) parsed.push(outcome.result);
    errors.push(...outcome.errors);
  }
  if (errors.length > 0) return { preview: null, errors };

  const projects = parsed.filter((file) => file.kind === "project");
  if (projects.length > 1) {
    return {
      preview: null,
      errors: [
        {
          code: "duplicate-project-file",
          message: "Selecione apenas um arquivo .PRJ por importacao. As variantes .VCi podem ser selecionadas junto dele.",
        },
      ],
    };
  }
  const project = projects[0] ?? null;
  const variantFiles = parsed.filter((file) => file.kind === "variant");
  const baseFile = project ?? variantFiles[0];
  if (!baseFile) {
    return {
      preview: null,
      errors: [{ code: "empty-file", message: "Nenhum arquivo PVsyst foi selecionado." }],
    };
  }

  const siteNode = project ? findSiteNode(project.root) : null;
  const siteFields = siteNode?.fields ?? [];
  const projectRootFields = project?.root.fields ?? [];
  const mappedFields = project ? mappedProjectFields(project, siteNode) : [];
  const mappedIdentity = new Set(
    mappedFields.map((field) => `${field.fileName}\u0000${field.path}\u0000${field.key}\u0000${field.value}`),
  );
  const allFields = parsed.flatMap((file) => file.fields);
  const unmappedFields = allFields.filter(
    (field) =>
      !mappedIdentity.has(`${field.fileName}\u0000${field.path}\u0000${field.key}\u0000${field.value}`),
  );

  const albedo = parseNumberList(
    fieldValue(projectRootFields, "Albedo") ?? fieldValue(siteFields, "Albedo") ?? undefined,
  );
  const warnings: string[] = [];
  if (!project) {
    warnings.push("A variante foi selecionada sem o arquivo .PRJ; local, meteo e parametros gerais nao poderao ser preenchidos.");
  }
  if (!baseFile.version) {
    warnings.push("O arquivo nao declara a versao do PVsyst; confirme a origem antes de usar os dados.");
  }
  if (parsed.some((file) => file.encoding === "windows-1252")) {
    warnings.push("Ao menos um arquivo foi lido como Windows-1252, codificacao usada antes da padronizacao UTF-8 do PVsyst 6.80.");
  }
  if (variantFiles.length > 0) {
    warnings.push("Os campos internos das variantes .VCi nao possuem contrato publico; nesta versao, a variante e criada e seus parametros tecnicos ficam para revisao manual.");
  }
  if (fieldValue(projectRootFields, "MeteoFileName")) {
    warnings.push("A referencia ao arquivo meteorologico foi preservada, mas a serie horaria precisa ser importada separadamente no Clima bancavel.");
  }
  warnings.push("O tipo de instalacao nao existe no .PRJ e sera iniciado como Solo; revise antes de dimensionar o sistema.");

  return {
    preview: {
      generator: PVSYST_IMPORT_VERSION,
      projectFileName: project?.name ?? null,
      projectName: fileStem(project?.name ?? baseFile.name),
      pvsystVersion: project?.version ?? baseFile.version,
      projectDate: fieldValue(projectRootFields, "ProjectDate"),
      meteoFileName: fieldValue(projectRootFields, "MeteoFileName"),
      site: {
        name: fieldValue(siteFields, "Site"),
        country: fieldValue(siteFields, "Country"),
        region: fieldValue(siteFields, "Region"),
        source: fieldValue(siteFields, "Source"),
        latitude: parseFinite(fieldValue(siteFields, "Latitude") ?? undefined),
        longitude: parseFinite(fieldValue(siteFields, "Longitude") ?? undefined),
        altitudeM: parseFinite(fieldValue(siteFields, "Altitude") ?? undefined),
        timeZoneHours: parseFinite(fieldValue(siteFields, "TimeZone") ?? undefined),
        albedo,
      },
      designTemperatures: {
        minimumC: parseFinite(fieldValue(projectRootFields, "DesignTempMin") ?? undefined),
        operatingC: parseFinite(fieldValue(projectRootFields, "TempOper") ?? undefined),
        operatingMinimumC: parseFinite(fieldValue(projectRootFields, "TempOperMin") ?? undefined),
        operatingMaximumC: parseFinite(fieldValue(projectRootFields, "TempOperMax") ?? undefined),
      },
      variants: variantFiles.map((file) => ({
        fileName: file.name,
        label: variantLabel(file),
        version: file.version,
        mappedFieldCount: 0,
        unmappedFieldCount: file.fields.length,
      })),
      sourceFiles: parsed.map((file) => file.name),
      mappedFields,
      unmappedFields,
      warnings,
      blockers: [],
    },
    errors: [],
  };
}

/**
 * Converte a pre-visualizacao somente no nivel que o formato publico permite.
 * Arranjo, equipamentos e potencia nao recebem valores de referencia: isso
 * faria o projeto parecer validado quando o .VCi ainda nao foi interpretado.
 */
export function createPvsystProjectDrafts(
  preview: PvsystImportPreview,
): PvsystProjectDraft[] {
  const city = preview.site.name?.trim() || "Local nao informado";
  const state =
    preview.site.region?.trim() || preview.site.country?.trim() || "Exterior";
  const latitude = preview.site.latitude;
  const longitude = preview.site.longitude;
  const validCoordinates =
    latitude !== null &&
    longitude !== null &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180;
  const location = validCoordinates
    ? {
        address: [city, state, preview.site.country]
          .filter(
            (part, index, all) =>
              Boolean(part) &&
              all.findIndex((candidate) => candidate === part) === index,
          )
          .join(", "),
        city,
        state,
        latitude,
        longitude,
        altitudeM: preview.site.altitudeM,
        source: "manual" as const,
      }
    : undefined;
  const variants =
    preview.variants.length > 0
      ? preview.variants
      : [
          {
            fileName: null,
            label: "Variante base importada",
            version: preview.pvsystVersion,
            mappedFieldCount: 0,
            unmappedFieldCount: 0,
          },
        ];

  return variants.map((variant) => {
    const relevantFileNames = new Set(
      [preview.projectFileName, variant.fileName].filter(
        (fileName): fileName is string => Boolean(fileName),
      ),
    );
    const unmappedFieldCount = preview.unmappedFields.filter((field) =>
      relevantFileNames.has(field.fileName),
    ).length;
    return {
      name:
        variants.length > 1
          ? `${preview.projectName} · ${variant.label}`
          : preview.projectName,
      variant: variant.label,
      city,
      state,
      capacityKwp: 0,
      location,
      provenance: {
        generator: PVSYST_IMPORT_VERSION,
        projectFileName: preview.projectFileName,
        variantFileName: variant.fileName,
        pvsystVersion: variant.version ?? preview.pvsystVersion,
        meteoFileName: preview.meteoFileName,
        mappedFieldCount: preview.mappedFields.length + variant.mappedFieldCount,
        unmappedFieldCount,
        warnings: [
          ...preview.warnings,
          ...(!location
            ? ["As coordenadas do local estao ausentes ou fora da faixa valida."]
            : []),
          "Potencia, equipamentos e arranjo eletrico devem ser confirmados no System.",
        ],
      },
    };
  });
}
