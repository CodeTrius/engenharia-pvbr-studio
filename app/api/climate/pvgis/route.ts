const DEFAULT_PVGIS_URL = "https://re.jrc.ec.europa.eu/api/v5_3";
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 12;
const MAX_YEAR_SPAN = 20;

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
  const mode = requestUrl.searchParams.get("mode") ?? "tmy"; // 'tmy' or 'seriescalc'
  const year = Number(requestUrl.searchParams.get("year") ?? "2020");
  
  const startYearParam = requestUrl.searchParams.get("startYear");
  const endYearParam = requestUrl.searchParams.get("endYear");
  const startYear = startYearParam === null ? year : Number(startYearParam);
  const endYear = endYearParam === null ? year : Number(endYearParam);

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

  if (mode === "seriescalc") {
    if (
      !Number.isInteger(startYear) ||
      !Number.isInteger(endYear) ||
      startYear < 2005 ||
      endYear < startYear
    ) {
      return json(
        {
          error: `Escolha anos completos a partir de 2005, com o inicial antes do final.`,
        },
        400,
      );
    }
    if (endYear - startYear + 1 > MAX_YEAR_SPAN) {
      return json(
        {
          error: `A faixa pedida cobre ${endYear - startYear + 1} anos; o limite é ${MAX_YEAR_SPAN}.`,
        },
        400,
      );
    }
  }

  const cacheKey = `${latitude.toFixed(4)}:${longitude.toFixed(4)}:${mode}:${startYear}-${endYear}`;
  const cached = responseCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return new Response(cached.body, {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    });
  }

  const pvgisUrl = new URL(`${DEFAULT_PVGIS_URL}/${mode}`);
  pvgisUrl.searchParams.set("lat", latitude.toString());
  pvgisUrl.searchParams.set("lon", longitude.toString());
  pvgisUrl.searchParams.set("outputformat", "json");

  if (mode === "seriescalc") {
    pvgisUrl.searchParams.set("startyear", startYear.toString());
    pvgisUrl.searchParams.set("endyear", endYear.toString());
    // PVGIS requires these parameters for irradiance
    pvgisUrl.searchParams.set("pvcalculation", "0"); // Somente dados meteorológicos
    pvgisUrl.searchParams.set("components", "1"); // Feixe, difusa e refletida no plano
    pvgisUrl.searchParams.set("angle", "0"); // Plano horizontal: G(i) representa GHI
    pvgisUrl.searchParams.set("aspect", "0");
    pvgisUrl.searchParams.set("localtime", "0"); // UTC explícito para alinhar a estação
  }

  try {
    const upstreamResponse = await fetch(pvgisUrl.toString(), {
      headers: {
        Accept: "application/json",
        "User-Agent": "PVBR Studio",
      },
    });

    if (!upstreamResponse.ok) {
      const errorText = await upstreamResponse.text();
      let message = "A API PVGIS rejeitou o pedido.";
      try {
        const errorJson = JSON.parse(errorText);
        if (errorJson.message) {
          message = errorJson.message;
        }
      } catch {
        // Ignorar se não for JSON
      }
      return json(
        {
          error: message,
          status: upstreamResponse.status,
        },
        upstreamResponse.status === 400 || upstreamResponse.status === 404
          ? 400
          : 502,
      );
    }

    const payload = await upstreamResponse.json();
    const bodyString = JSON.stringify(payload);

    trimCache();
    responseCache.set(cacheKey, {
      expiresAt: Date.now() + CACHE_TTL_MS,
      body: bodyString,
    });

    return new Response(bodyString, {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return json(
      {
        error:
          "Falha de conexão com a infraestrutura PVGIS. O serviço pode estar temporariamente fora do ar.",
      },
      504,
    );
  }
}
