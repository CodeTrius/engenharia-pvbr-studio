import {
  buildInmetroRegistryUrl,
  normalizeInmetroRegistrationNumber,
  parseInmetroRegistryHtml,
} from "../../inmetro-registry.ts";

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 100;
const MAX_RESPONSE_CHARACTERS = 5_000_000;
const responseCache = new Map<
  string,
  { expiresAt: number; html: string; checkedAt: string }
>();

function json(payload: unknown, status = 200, headers?: HeadersInit) {
  return Response.json(payload, {
    status,
    headers: {
      "Cache-Control": "no-store",
      ...headers,
    },
  });
}

function normalizeExpected(value: string | null) {
  return (value ?? "").trim().replace(/\s+/g, " ").slice(0, 160);
}

function trimCache() {
  while (responseCache.size > MAX_CACHE_ENTRIES) {
    const oldest = responseCache.keys().next().value;
    if (!oldest) break;
    responseCache.delete(oldest);
  }
}

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const registrationNumber = normalizeInmetroRegistrationNumber(
    requestUrl.searchParams.get("registration") ?? "",
  );
  const expectedBrand = normalizeExpected(requestUrl.searchParams.get("brand"));
  const expectedModel = normalizeExpected(requestUrl.searchParams.get("model"));
  if (!registrationNumber) {
    return json(
      { error: "Informe o registro no formato 000000/0000." },
      400,
    );
  }
  if (expectedModel.length < 2) {
    return json(
      { error: "Informe o modelo selecionado para reconciliar o registro." },
      400,
    );
  }

  let cached = responseCache.get(registrationNumber);
  let cacheState = "hit";
  if (!cached || cached.expiresAt <= Date.now()) {
    cacheState = "miss";
    const sourceUrl = buildInmetroRegistryUrl(registrationNumber);
    try {
      const upstream = await fetch(sourceUrl, {
        headers: {
          Accept: "text/html,application/xhtml+xml",
          "User-Agent": "PVBR-Studio/0.1 (consulta pontual de registro público)",
        },
        signal: AbortSignal.timeout(12_000),
      });
      if (!upstream.ok) {
        return json(
          { error: "A consulta oficial do Inmetro não respondeu corretamente." },
          upstream.status === 429 ? 429 : 502,
        );
      }
      const html = await upstream.text();
      if (!html || html.length > MAX_RESPONSE_CHARACTERS) {
        return json(
          { error: "A resposta oficial do Inmetro possui tamanho inesperado." },
          502,
        );
      }
      cached = {
        expiresAt: Date.now() + CACHE_TTL_MS,
        html,
        checkedAt: new Date().toISOString(),
      };
      responseCache.set(registrationNumber, cached);
      trimCache();
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      return json(
        {
          error: /limite temporário de acessos/i.test(message)
            ? message
            : "Não foi possível consultar o Registro de Objetos do Inmetro agora.",
        },
        /limite temporário de acessos/i.test(message) ? 503 : 504,
      );
    }
  }

  try {
    const result = parseInmetroRegistryHtml(cached.html, {
      registrationNumber,
      expectedBrand,
      expectedModel,
      checkedAt: cached.checkedAt,
    });
    return json(result, 200, {
      "Cache-Control": "private, max-age=86400",
      "X-PVBR-Cache": cacheState,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    return json(
      {
        error: message || "O conteúdo retornado pelo Inmetro não pôde ser validado.",
      },
      /limite temporário de acessos/i.test(message) ? 503 : 502,
    );
  }
}
