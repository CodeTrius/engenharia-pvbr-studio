const DEFAULT_NOMINATIM_URL = "https://nominatim.openstreetmap.org";
const APP_URL = "https://pvbr-solar-studio.kirliankitzinger.chatgpt.site/";
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

type NominatimAddress = {
  city?: string;
  town?: string;
  village?: string;
  municipality?: string;
  county?: string;
  state?: string;
  state_code?: string;
  country_code?: string;
  "ISO3166-2-lvl4"?: string;
};

type NominatimResult = {
  place_id: number;
  display_name: string;
  lat: string;
  lon: string;
  type?: string;
  address?: NominatimAddress;
};

type GeocodePayload = {
  results: Array<{
    id: string;
    displayName: string;
    latitude: number;
    longitude: number;
    city: string;
    state: string;
    stateCode: string;
    type: string;
  }>;
  attribution: string;
};

const responseCache = new Map<
  string,
  { expiresAt: number; payload: GeocodePayload }
>();
let lastUpstreamRequestAt = 0;

function json(payload: unknown, status = 200, headers?: HeadersInit) {
  return Response.json(payload, {
    status,
    headers: {
      "Cache-Control": "no-store",
      ...headers,
    },
  });
}

function normalizeQuery(value: string) {
  return value.trim().replace(/\s+/g, " ").slice(0, 160);
}

function stateCode(address: NominatimAddress) {
  const code = (
    address.state_code ?? address["ISO3166-2-lvl4"] ?? ""
  )
    .toUpperCase()
    .replace(/^BR-/, "");
  return /^[A-Z]{2}$/.test(code) ? code : "";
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
  const query = normalizeQuery(requestUrl.searchParams.get("q") ?? "");
  if (query.length < 3) {
    return json(
      { error: "Digite ao menos três caracteres para buscar um local." },
      400,
    );
  }

  const cacheKey = query.toLocaleLowerCase("pt-BR");
  const cached = responseCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return json(cached.payload, 200, {
      "Cache-Control": "private, max-age=86400",
      "X-PVBR-Cache": "hit",
    });
  }

  const elapsed = Date.now() - lastUpstreamRequestAt;
  if (elapsed < 1000) {
    return json(
      { error: "Aguarde um instante antes de fazer outra busca." },
      429,
      { "Retry-After": "1" },
    );
  }
  lastUpstreamRequestAt = Date.now();

  const baseUrl = (
    process.env.NOMINATIM_BASE_URL || DEFAULT_NOMINATIM_URL
  ).replace(/\/$/, "");
  const upstreamUrl = new URL(`${baseUrl}/search`);
  upstreamUrl.searchParams.set("q", query);
  upstreamUrl.searchParams.set("format", "jsonv2");
  upstreamUrl.searchParams.set("addressdetails", "1");
  upstreamUrl.searchParams.set("countrycodes", "br");
  upstreamUrl.searchParams.set("limit", "5");
  upstreamUrl.searchParams.set("accept-language", "pt-BR");

  try {
    const upstream = await fetch(upstreamUrl, {
      headers: {
        Accept: "application/json",
        Referer: APP_URL,
        "User-Agent": `PVBR-Studio/0.1 (+${APP_URL})`,
      },
      signal: AbortSignal.timeout(15000),
    });
    if (!upstream.ok) {
      return json(
        { error: "O serviço de localização não respondeu. Tente novamente." },
        upstream.status === 429 ? 429 : 502,
      );
    }

    const raw = (await upstream.json()) as NominatimResult[];
    const payload: GeocodePayload = {
      results: raw
        .map((result) => {
          const latitude = Number(result.lat);
          const longitude = Number(result.lon);
          const address = result.address ?? {};
          return {
            id: String(result.place_id),
            displayName: result.display_name,
            latitude,
            longitude,
            city:
              address.city ??
              address.town ??
              address.village ??
              address.municipality ??
              address.county ??
              query,
            state: address.state ?? "",
            stateCode: stateCode(address),
            type: result.type ?? "local",
          };
        })
        .filter(
          (result) =>
            Number.isFinite(result.latitude) &&
            Number.isFinite(result.longitude),
        ),
      attribution: "© OpenStreetMap contributors",
    };
    responseCache.set(cacheKey, {
      expiresAt: Date.now() + CACHE_TTL_MS,
      payload,
    });
    trimCache();
    return json(payload, 200, {
      "Cache-Control": "private, max-age=86400",
      "X-PVBR-Cache": "miss",
    });
  } catch {
    return json(
      { error: "Não foi possível consultar a localização agora." },
      504,
    );
  }
}
