const DEFAULT_POWER_URL = "https://power.larc.nasa.gov";
const APP_URL = "https://pvbr-solar-studio.kirliankitzinger.chatgpt.site/";
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 12;
/**
 * Uma faixa longa vira um único pedido à NASA POWER, mas o corpo cresce
 * linearmente: cada ano são 8.760 registros por parâmetro. O teto protege
 * tanto o provedor quanto a memória do worker.
 */
const MAX_YEAR_SPAN = 20;
const PARAMETERS = [
  "ALLSKY_SFC_SW_DWN",
  "ALLSKY_SFC_SW_DNI",
  "ALLSKY_SFC_SW_DIFF",
  "T2M",
  "WS10M",
].join(",");

const responseCache = new Map<
  string,
  { expiresAt: number; body: string }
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

function parseCoordinate(value: string | null) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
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
  const latitude = parseCoordinate(requestUrl.searchParams.get("lat"));
  const longitude = parseCoordinate(requestUrl.searchParams.get("lon"));
  const year = Number(requestUrl.searchParams.get("year") ?? "2023");
  // Faixa opcional para compor um ano típico. Sem ela, o comportamento de um
  // ano só permanece idêntico ao anterior.
  const startYearParam = requestUrl.searchParams.get("startYear");
  const endYearParam = requestUrl.searchParams.get("endYear");
  const startYear = startYearParam === null ? year : Number(startYearParam);
  const endYear = endYearParam === null ? year : Number(endYearParam);
  const lastCompleteYear = new Date().getUTCFullYear() - 1;

  if (
    latitude === null ||
    longitude === null ||
    latitude < -34 ||
    latitude > 6 ||
    longitude < -75 ||
    longitude > -32
  ) {
    return json(
      { error: "Informe coordenadas válidas dentro do território brasileiro." },
      400,
    );
  }
  if (
    !Number.isInteger(startYear) ||
    !Number.isInteger(endYear) ||
    startYear < 2001 ||
    endYear > lastCompleteYear ||
    endYear < startYear
  ) {
    return json(
      {
        error: `Escolha anos completos entre 2001 e ${lastCompleteYear}, com o inicial antes do final.`,
      },
      400,
    );
  }
  if (endYear - startYear + 1 > MAX_YEAR_SPAN) {
    return json(
      {
        error: `A faixa pedida cobre ${endYear - startYear + 1} anos; o limite é ${MAX_YEAR_SPAN} para não sobrecarregar a NASA POWER nem a memória do worker.`,
      },
      400,
    );
  }

  const cacheKey = `${latitude.toFixed(4)}:${longitude.toFixed(4)}:${startYear}-${endYear}`;
  const cached = responseCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return new Response(cached.body, {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "private, max-age=604800",
        "X-PVBR-Cache": "hit",
      },
    });
  }

  const baseUrl = (
    process.env.NASA_POWER_BASE_URL || DEFAULT_POWER_URL
  ).replace(/\/$/, "");
  const upstreamUrl = new URL(`${baseUrl}/api/temporal/hourly/point`);
  upstreamUrl.searchParams.set("parameters", PARAMETERS);
  upstreamUrl.searchParams.set("community", "RE");
  upstreamUrl.searchParams.set("longitude", longitude.toFixed(5));
  upstreamUrl.searchParams.set("latitude", latitude.toFixed(5));
  upstreamUrl.searchParams.set("start", `${startYear}0101`);
  upstreamUrl.searchParams.set("end", `${endYear}1231`);
  upstreamUrl.searchParams.set("format", "JSON");
  upstreamUrl.searchParams.set("time-standard", "LST");

  try {
    const upstream = await fetch(upstreamUrl, {
      headers: {
        Accept: "application/json",
        Referer: APP_URL,
        "User-Agent": `PVBR-Studio/0.1 (+${APP_URL})`,
      },
      signal: AbortSignal.timeout(45000),
    });
    const body = await upstream.text();
    if (!upstream.ok) {
      const status =
        upstream.status === 422
          ? 422
          : upstream.status === 429
            ? 429
            : upstream.status === 503
              ? 503
              : 502;
      return json(
        {
          error:
            upstream.status === 429
              ? "A NASA POWER limitou temporariamente as consultas. Tente novamente em instantes."
              : upstream.status === 422
                ? "A NASA POWER não aceitou este ponto ou período. Revise o local e o ano."
                : upstream.status === 503
                  ? "A NASA POWER está temporariamente indisponível. Tente novamente mais tarde."
                  : "A NASA POWER não conseguiu fornecer esta série agora.",
        },
        status,
        upstream.status === 429 ? { "Retry-After": "30" } : undefined,
      );
    }

    JSON.parse(body);
    responseCache.set(cacheKey, {
      expiresAt: Date.now() + CACHE_TTL_MS,
      body,
    });
    trimCache();
    return new Response(body, {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "private, max-age=604800",
        "X-PVBR-Cache": "miss",
      },
    });
  } catch {
    return json(
      { error: "Não foi possível baixar a série horária da NASA POWER." },
      504,
    );
  }
}
