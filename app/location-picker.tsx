"use client";

import { useMemo, useState } from "react";
import type { FormEvent } from "react";

export type ProjectLocationDraft = {
  address: string;
  city: string;
  state: string;
  latitude: string;
  longitude: string;
  altitude: string;
  source: "preset" | "geocoder" | "manual" | "device";
};

type GeocodeResult = {
  id: string;
  displayName: string;
  latitude: number;
  longitude: number;
  city: string;
  state: string;
  stateCode: string;
  type: string;
};

type LocationPickerProps = {
  value: ProjectLocationDraft;
  onChange: (next: ProjectLocationDraft) => void;
};

function formatCoordinate(value: number) {
  return value.toFixed(5).replace(".", ",");
}

function readCoordinate(value: string) {
  const normalized = value.trim().replace(",", ".");
  if (!normalized) return null;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

export default function LocationPicker({ value, onChange }: LocationPickerProps) {
  const [query, setQuery] = useState(value.address || `${value.city}, ${value.state}`);
  const [results, setResults] = useState<GeocodeResult[]>([]);
  const [searchState, setSearchState] = useState<
    "idle" | "searching" | "success" | "error"
  >("idle");
  const [message, setMessage] = useState<string | null>(null);

  const latitude = readCoordinate(value.latitude);
  const longitude = readCoordinate(value.longitude);
  const coordinatesValid = Boolean(
    latitude !== null &&
      longitude !== null &&
      latitude >= -34 &&
      latitude <= 6 &&
      longitude >= -75 &&
      longitude <= -32,
  );
  const mapUrl = useMemo(() => {
    if (latitude === null || longitude === null || !coordinatesValid) return null;
    const west = longitude - 0.035;
    const east = longitude + 0.035;
    const south = latitude - 0.025;
    const north = latitude + 0.025;
    const url = new URL("https://www.openstreetmap.org/export/embed.html");
    url.searchParams.set("bbox", `${west},${south},${east},${north}`);
    url.searchParams.set("layer", "mapnik");
    url.searchParams.set("marker", `${latitude},${longitude}`);
    return url.toString();
  }, [coordinatesValid, latitude, longitude]);

  const update = (patch: Partial<ProjectLocationDraft>) => {
    onChange({ ...value, ...patch });
  };

  const updateCoordinate = (
    field: "latitude" | "longitude",
    nextValue: string,
  ) => {
    update({ [field]: nextValue, address: "", source: "manual" });
  };

  const search = async (event: FormEvent) => {
    event.preventDefault();
    const normalized = query.trim();
    if (normalized.length < 3) {
      setSearchState("error");
      setMessage("Digite um município, endereço ou coordenada de referência.");
      return;
    }
    setSearchState("searching");
    setMessage(null);
    setResults([]);
    try {
      const response = await fetch(`/api/geocode?q=${encodeURIComponent(normalized)}`);
      const payload = (await response.json()) as {
        results?: GeocodeResult[];
        error?: string;
      };
      if (!response.ok) throw new Error(payload.error || "Busca indisponível.");
      const nextResults = payload.results ?? [];
      setResults(nextResults);
      setSearchState("success");
      setMessage(
        nextResults.length
          ? "Selecione o resultado que representa o ponto do projeto."
          : "Nenhum local encontrado. Revise a busca ou informe as coordenadas.",
      );
    } catch (error) {
      setSearchState("error");
      setMessage(
        error instanceof Error
          ? error.message
          : "Não foi possível buscar o endereço agora.",
      );
    }
  };

  const selectResult = (result: GeocodeResult) => {
    update({
      address: result.displayName,
      city: result.city,
      state: result.stateCode,
      latitude: String(result.latitude),
      longitude: String(result.longitude),
      source: "geocoder",
    });
    setQuery(result.displayName);
    setResults([]);
    setMessage("Localização aplicada. Confira o marcador e as coordenadas.");
  };

  const useDeviceLocation = () => {
    if (!("geolocation" in navigator)) {
      setSearchState("error");
      setMessage("Este navegador não oferece localização do dispositivo.");
      return;
    }
    setSearchState("searching");
    setMessage("Solicitando a localização do dispositivo…");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        update({
          address: "Localização do dispositivo",
          city: "",
          state: "",
          latitude: String(position.coords.latitude),
          longitude: String(position.coords.longitude),
          altitude:
            position.coords.altitude === null
              ? value.altitude
              : String(Math.round(position.coords.altitude)),
          source: "device",
        });
        setSearchState("success");
        setMessage("Coordenadas do dispositivo aplicadas. Informe o município e a UF antes de continuar.");
      },
      () => {
        setSearchState("error");
        setMessage("A localização não foi autorizada. Você pode digitá-la manualmente.");
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 300000 },
    );
  };

  return (
    <div className="location-picker">
      <div className="location-picker-controls">
        <form className="address-search" onSubmit={search}>
          <label htmlFor="project-address-search">Buscar local no Brasil</label>
          <div>
            <input
              id="project-address-search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Ex.: Rua, município e UF"
              autoComplete="off"
              aria-describedby="location-search-status"
            />
            <button
              className="button button-primary"
              type="submit"
              disabled={searchState === "searching"}
            >
              {searchState === "searching" ? "Buscando…" : "Buscar"}
            </button>
          </div>
          <small>A busca ocorre somente quando você pressiona “Buscar”. Não informe dados pessoais sigilosos.</small>
        </form>

        {results.length > 0 && (
          <ul className="geocode-results" aria-label="Resultados de localização">
            {results.map((result) => (
              <li key={result.id}>
                <button type="button" onClick={() => selectResult(result)}>
                  <span aria-hidden="true">⌖</span>
                  <span>
                    <strong>{result.city || "Local encontrado"}{result.stateCode ? `, ${result.stateCode}` : ""}</strong>
                    <small>{result.displayName}</small>
                  </span>
                  <b>Aplicar</b>
                </button>
              </li>
            ))}
          </ul>
        )}

        <div
          id="location-search-status"
          className={`location-status ${searchState === "error" ? "location-status-error" : ""}`}
          aria-live="polite"
        >
          {message && <p><span aria-hidden="true">{searchState === "error" ? "×" : "i"}</span>{message}</p>}
        </div>

        <div className="manual-location-heading">
          <div><strong>Coordenadas do projeto</strong><small>WGS84 em graus decimais</small></div>
          <button className="button button-quiet" type="button" onClick={useDeviceLocation}>
            Usar minha localização
          </button>
        </div>
        <div className="manual-location-grid">
          <label className="field">
            <span>Município <b>*</b></span>
            <input
              value={value.city}
              onChange={(event) => update({ city: event.target.value, address: "", source: "manual" })}
              placeholder="Município"
            />
          </label>
          <label className="field">
            <span>UF <b>*</b></span>
            <select
              value={value.state}
              onChange={(event) => update({ state: event.target.value, address: "", source: "manual" })}
            >
              <option value="">Selecione</option>
              {[
                "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO",
                "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI",
                "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO",
              ].map((state) => <option key={state}>{state}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Latitude <b>*</b></span>
            <input
              value={value.latitude}
              inputMode="decimal"
              onChange={(event) => updateCoordinate("latitude", event.target.value)}
              placeholder="-22,72500"
              aria-invalid={latitude !== null && (latitude < -34 || latitude > 6)}
            />
          </label>
          <label className="field">
            <span>Longitude <b>*</b></span>
            <input
              value={value.longitude}
              inputMode="decimal"
              onChange={(event) => updateCoordinate("longitude", event.target.value)}
              placeholder="-47,64900"
              aria-invalid={longitude !== null && (longitude < -75 || longitude > -32)}
            />
          </label>
          <label className="field">
            <span>Altitude</span>
            <span className="input-unit">
              <input
                value={value.altitude}
                inputMode="decimal"
                onChange={(event) => update({ altitude: event.target.value, source: "manual" })}
                placeholder="547"
              />
              <b>m</b>
            </span>
          </label>
        </div>
        <small className={coordinatesValid ? "coordinate-valid" : "coordinate-invalid"}>
          {coordinatesValid
            ? `Ponto válido: ${formatCoordinate(latitude!)}°, ${formatCoordinate(longitude!)}°`
            : "Informe um ponto dentro do território brasileiro."}
        </small>
      </div>

      <div className="location-map-card">
        {mapUrl ? (
          <iframe
            title={`Mapa de ${value.city || "localização do projeto"}`}
            src={mapUrl}
            loading="lazy"
            referrerPolicy="strict-origin-when-cross-origin"
          />
        ) : (
          <div className="map-empty-state">
            <span aria-hidden="true">⌖</span>
            <strong>Mapa aguardando coordenadas</strong>
            <small>Busque um local ou informe latitude e longitude.</small>
          </div>
        )}
        <div className="map-attribution">
          <span>{value.city || "Projeto"}{value.state ? `, ${value.state}` : ""}</span>
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
            © OpenStreetMap contributors
          </a>
        </div>
      </div>
    </div>
  );
}
