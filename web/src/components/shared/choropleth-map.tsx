"use client";

/**
 * ChoroplethMap — Peta Choropleth Kabupaten Bulungan
 *
 * - Menggunakan GeoJSON polygon asli dari /geo/bulungan-kecamatan.geojson
 * - TIDAK menggunakan rectangle, grid, atau kotak
 * - Join dataset ke GeoJSON berdasarkan kode atau nama wilayah
 * - Warna berdasarkan nilai data (skala biru)
 */

import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import { RotateCcw, Tag, Layers, SlidersHorizontal, X } from "lucide-react";
import {
  normalizeRegionName,
  getGeoRegionCode,
  getGeoRegionName,
  getChoroplethColor,
  getQuantileChoroplethColor,
  formatNumber,
} from "@/lib/utils/dataset-schema";

// ─── Types ────────────────────────────────────────────────────────────────────

interface RegionValue {
  value: number;
  regionName: string;
}

export interface ChoroplethMapProps {
  /** Map dari regionKey → { value, regionName } */
  valuesByRegion: Map<string, RegionValue>;
  /** Label indikator aktif */
  metricLabel?: string;
  /** Label periode aktif */
  periodLabel?: string;
  /** Label satuan */
  unitLabel?: string;
  className?: string;
}

// ─── GeoJSON Feature type (minimal) ──────────────────────────────────────────

interface GeoFeature {
  type: "Feature";
  properties: Record<string, unknown>;
  geometry: {
    type: string;
    coordinates: unknown;
  };
}

interface GeoFeatureCollection {
  type: "FeatureCollection";
  features: GeoFeature[];
}

// ─── Geometry & Tooltip Helpers ──────────────────────────────────────────────

type CoordRing = Array<[number, number]>;

function getRingCentroid(ring: CoordRing): { lat: number; lng: number; area: number } | null {
  if (!ring || ring.length === 0) return null;

  let signedArea = 0;
  let cx = 0;
  let cy = 0;
  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;

  for (let i = 0; i < ring.length; i++) {
    const [x0, y0] = ring[i];
    const [x1, y1] = ring[(i + 1) % ring.length];
    if (x0 < minLng) minLng = x0;
    if (x0 > maxLng) maxLng = x0;
    if (y0 < minLat) minLat = y0;
    if (y0 > maxLat) maxLat = y0;

    const cross = x0 * y1 - x1 * y0;
    signedArea += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }

  const area = Math.abs(signedArea) * 0.5;
  if (area > 1e-10) {
    const factor = 1 / (3 * signedArea);
    return { lng: cx * factor, lat: cy * factor, area };
  }

  return {
    lng: (minLng + maxLng) / 2,
    lat: (minLat + maxLat) / 2,
    area: (maxLng - minLng) * (maxLat - minLat),
  };
}

/** Hitung titik tengah visual pada polygon utama agar label angka pas di daratan wilayah */
function getFeatureLabelLatLng(feature: GeoFeature): [number, number] | null {
  const { type, coordinates } = feature.geometry || {};
  if (!coordinates) return null;

  if (type === "Polygon") {
    const rings = coordinates as CoordRing[];
    const center = getRingCentroid(rings[0]);
    return center ? [center.lat, center.lng] : null;
  }

  if (type === "MultiPolygon") {
    const polygons = coordinates as CoordRing[][];
    let best: { lat: number; lng: number; area: number } | null = null;
    for (const poly of polygons) {
      const candidate = getRingCentroid(poly[0]);
      if (candidate && (!best || candidate.area > best.area)) {
        best = candidate;
      }
    }
    return best ? [best.lat, best.lng] : null;
  }

  return null;
}

function buildTooltipHtml(
  geoName: string,
  matched: RegionValue | null,
  metricLabel?: string,
  periodLabel?: string,
  unitLabel?: string,
): string {
  if (!matched) {
    return `<div style="font-family:system-ui,sans-serif">
      <p style="margin:0 0 4px;font-weight:700;font-size:13px">${geoName}</p>
      <p style="margin:0;font-size:11px;color:#9ca3af">Data tidak tersedia.</p>
    </div>`;
  }

  return `<div style="font-family:system-ui,sans-serif;min-width:160px">
    <p style="margin:0 0 4px;font-weight:700;font-size:13px">${geoName}</p>
    ${metricLabel ? `<p style="margin:0 0 2px;font-size:11px;color:#6b7280">Indikator: ${metricLabel}</p>` : ""}
    ${periodLabel ? `<p style="margin:0 0 2px;font-size:11px;color:#6b7280">Periode: ${periodLabel}</p>` : ""}
    <p style="margin:0;font-size:13px;font-weight:600;color:#1d4ed8">
      ${formatNumber(matched.value)}${unitLabel ? " " + unitLabel : ""}
    </p>
  </div>`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getFeatureKey(feature: GeoFeature): string {
  const code = getGeoRegionCode(feature);
  if (code) return String(code);
  const name = getGeoRegionName(feature);
  return name ? normalizeRegionName(name) : "";
}

const BASEMAPS = {
  minimal: {
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}",
    attribution:
      'Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ | &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  },
  osm: {
    url: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  },
} as const;

type BasemapMode = keyof typeof BASEMAPS;
type ColorScaleMode = "quantile" | "linear";

// ─── Component ────────────────────────────────────────────────────────────────

export default function ChoroplethMap({
  valuesByRegion,
  metricLabel,
  periodLabel,
  unitLabel,
  className,
}: ChoroplethMapProps) {
  const mapRef = useRef<HTMLDivElement>(null);
  const leafletMapRef = useRef<L.Map | null>(null);
  const leafletLibRef = useRef<typeof import("leaflet") | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const geoLayerRef = useRef<L.GeoJSON | null>(null);
  const labelLayerRef = useRef<L.LayerGroup | null>(null);

  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [errorMsg, setErrorMsg] = useState("");
  const [basemap, setBasemap] = useState<BasemapMode>("minimal");
  const [colorScale, setColorScale] = useState<ColorScaleMode>("quantile");
  const [showRegionNames, setShowRegionNames] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  // Hitung skala nilai & peringkat wilayah
  const sortedValues = useMemo(
    () =>
      [...valuesByRegion.values()]
        .map((d) => d.value)
        .filter((v) => isFinite(v))
        .sort((a, b) => a - b),
    [valuesByRegion],
  );
  const minVal = sortedValues.length > 0 ? sortedValues[0] : 0;
  const maxVal =
    sortedValues.length > 0 ? sortedValues[sortedValues.length - 1] : 1;

  // ── Helper join: cocokkan GeoJSON feature ke dataset ─────────────────────

  const getMatchedValue = useCallback(
    (feature: GeoFeature): RegionValue | null => {
      // 1. Coba kode wilayah
      const geoCode = getGeoRegionCode(feature);
      if (geoCode) {
        const hit = valuesByRegion.get(String(geoCode));
        if (hit) return hit;
      }

      // 2. Coba nama wilayah (normalized)
      const geoName = getGeoRegionName(feature);
      if (geoName) {
        const normGeo = normalizeRegionName(geoName);
        for (const [key, val] of valuesByRegion) {
          if (normalizeRegionName(key) === normGeo) return val;
          if (normalizeRegionName(val.regionName) === normGeo) return val;
        }
      }

      return null;
    },
    [valuesByRegion],
  );

  const getRegionColor = useCallback(
    (value: number) =>
      colorScale === "quantile"
        ? getQuantileChoroplethColor(value, sortedValues)
        : getChoroplethColor(value, minVal, maxVal),
    [colorScale, sortedValues, minVal, maxVal],
  );

  const getFeatureStyle = useCallback(
    (feature?: GeoFeature): L.PathOptions => {
      if (!feature) return {};
      const matched = getMatchedValue(feature);
      const isSelected = selectedKey !== null && getFeatureKey(feature) === selectedKey;
      const fillColor = matched ? getRegionColor(matched.value) : "#e2e8f0";

      return {
        fillColor,
        weight: isSelected ? 3 : 1.5,
        opacity: 1,
        color: isSelected ? "#0f172a" : "#ffffff",
        fillOpacity: isSelected ? 0.85 : matched ? 0.68 : 0.35,
      };
    },
    [getMatchedValue, getRegionColor, selectedKey],
  );

  const getFeatureStyleRef = useRef(getFeatureStyle);
  getFeatureStyleRef.current = getFeatureStyle;

  const getMatchedValueRef = useRef(getMatchedValue);
  getMatchedValueRef.current = getMatchedValue;

  // ── Helper label angka di atas wilayah ─────────────────────────────────────

  const syncValueLabels = useCallback(
    (
      L: typeof import("leaflet"),
      map: L.Map,
      geoLayer: L.GeoJSON,
    ) => {
      const labelGroup = labelLayerRef.current ?? L.layerGroup().addTo(map);
      labelLayerRef.current = labelGroup;
      labelGroup.clearLayers();

      geoLayer.eachLayer((l) => {
        const layerWithFeature = l as L.Polygon & { feature?: GeoFeature };
        const feature = layerWithFeature.feature;
        if (!feature) return;

        const matched = getMatchedValue(feature);
        if (!matched) return;

        const latLng =
          getFeatureLabelLatLng(feature) ??
          (() => {
            const center = layerWithFeature.getBounds?.().getCenter();
            return center ? ([center.lat, center.lng] as [number, number]) : null;
          })();
        if (!latLng) return;

        const geoName = getGeoRegionName(feature) ?? matched.regionName;
        const nameHtml = showRegionNames
          ? `<span class="choropleth-value-pill-name">${escapeHtml(geoName)}</span>`
          : "";

        const icon = L.divIcon({
          className: "choropleth-value-marker",
          html: `<span class="choropleth-value-pill">${nameHtml}<span>${formatNumber(matched.value)}</span></span>`,
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        });

        L.marker(latLng, {
          icon,
          interactive: false,
          keyboard: false,
        }).addTo(labelGroup);
      });
    },
    [getMatchedValue, showRegionNames],
  );

  // ── Inisialisasi Leaflet ──────────────────────────────────────────────────

  useEffect(() => {
    if (!mapRef.current || typeof window === "undefined") return;

    let cancelled = false;

    async function init() {
      const L = (await import("leaflet")).default;
      await import("leaflet/dist/leaflet.css");

      if (cancelled || !mapRef.current) return;
      leafletLibRef.current = L;

      // Buat map jika belum ada
      if (!leafletMapRef.current) {
        const map = L.map(mapRef.current, {
          zoomControl: true,
          attributionControl: true,
          scrollWheelZoom: false,
        });

        const base = BASEMAPS[basemap];
        tileLayerRef.current = L.tileLayer(base.url, {
          attribution: base.attribution,
          maxZoom: 18,
        }).addTo(map);

        leafletMapRef.current = map;
      }

      // Fetch GeoJSON dari public URL
      let geojson: GeoFeatureCollection;
      try {
        const res = await fetch("/geo/bulungan-kecamatan.geojson");
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        geojson = await res.json();
      } catch {
        if (!cancelled) {
          setStatus("error");
          setErrorMsg("Data batas wilayah belum tersedia.");
        }
        return;
      }

      if (cancelled) return;

      // Debug log
      const matchCount = geojson.features.filter((f) => getMatchedValue(f) !== null).length;
      const totalGeo = geojson.features.length;
      console.debug(
        `[ChoroplethMap] GeoJSON: ${totalGeo} fitur | Dataset join: ${matchCount} match | ${totalGeo - matchCount} unmatch`,
      );

      // Hapus layer lama
      if (geoLayerRef.current) {
        geoLayerRef.current.remove();
      }

      const map = leafletMapRef.current!;

      // Buat layer GeoJSON baru
      const geoLayer = L.geoJSON(geojson as unknown as GeoJSON.GeoJsonObject, {
        style(feature) {
          return getFeatureStyleRef.current(feature as GeoFeature);
        },
        onEachFeature(feature, layer) {
          if (!feature) return;
          const typedFeature = feature as GeoFeature;
          const matched = getMatchedValue(typedFeature);
          const geoName = getGeoRegionName(typedFeature) ?? "Wilayah";

          const tooltip = buildTooltipHtml(
            geoName,
            matched,
            metricLabel,
            periodLabel,
            unitLabel,
          );

          layer.bindTooltip(tooltip, {
            sticky: true,
            opacity: 0.97,
          });

          // Hover effect (selalu pakai data terbaru via ref)
          layer.on("mouseover", function (this: L.Layer & { setStyle?: (s: object) => void }) {
            const currentMatched = getMatchedValueRef.current(typedFeature);
            this.setStyle?.({
              weight: 2.5,
              color: "#1d4ed8",
              fillOpacity: currentMatched ? 0.85 : 0.5,
            });
          });
          layer.on("mouseout", function (this: L.Layer & { setStyle?: (s: object) => void }) {
            this.setStyle?.(getFeatureStyleRef.current(typedFeature));
          });
          layer.on("click", function () {
            const key = getFeatureKey(typedFeature);
            setSelectedKey((prev) => (prev === key ? null : key));
          });
        },
      }).addTo(map);

      geoLayerRef.current = geoLayer;
      syncValueLabels(L, map, geoLayer);

      // fitBounds ke seluruh wilayah Bulungan
      const bounds = geoLayer.getBounds();
      if (bounds.isValid()) {
        map.fitBounds(bounds, { padding: [20, 20] });
      }

      // Pastikan ukuran map dihitung ulang (karena bisa muncul di tab tersembunyi)
      setTimeout(() => {
        map.invalidateSize();
      }, 100);

      setStatus("ready");
    }

    init();

    return () => {
      cancelled = true;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Ganti basemap saat toggle berubah
  useEffect(() => {
    const map = leafletMapRef.current;
    const L = leafletLibRef.current;
    if (!map || !L || status !== "ready") return;

    if (tileLayerRef.current) {
      tileLayerRef.current.remove();
    }
    const base = BASEMAPS[basemap];
    tileLayerRef.current = L.tileLayer(base.url, {
      attribution: base.attribution,
      maxZoom: 18,
    }).addTo(map);
    tileLayerRef.current.bringToBack();
  }, [basemap, status]);

  // Update layer warna, tooltip, dan label saat data / skala / pilihan berubah
  useEffect(() => {
    const layer = geoLayerRef.current;
    const map = leafletMapRef.current;
    const L = leafletLibRef.current;
    if (!layer || !map || !L || status !== "ready") return;

    layer.setStyle((feature) => getFeatureStyle(feature as GeoFeature));

    // Update tooltip
    layer.eachLayer((l) => {
      const path = l as L.Path & { feature?: GeoFeature };
      if (!path.feature) return;
      const matched = getMatchedValue(path.feature);
      const geoName = getGeoRegionName(path.feature) ?? "Wilayah";

      const tooltip = buildTooltipHtml(
        geoName,
        matched,
        metricLabel,
        periodLabel,
        unitLabel,
      );

      (l as L.Layer & { bindTooltip?: (content: string, opts?: object) => void }).bindTooltip?.(tooltip, { sticky: true, opacity: 0.97 });
    });

    syncValueLabels(L, map, layer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    valuesByRegion,
    minVal,
    maxVal,
    metricLabel,
    periodLabel,
    unitLabel,
    status,
    colorScale,
    showRegionNames,
    selectedKey,
  ]);

  // Invalidate size saat komponen visible
  useEffect(() => {
    const timer = setTimeout(() => {
      leafletMapRef.current?.invalidateSize();
    }, 200);
    return () => clearTimeout(timer);
  }, []);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (leafletMapRef.current) {
        leafletMapRef.current.remove();
        leafletMapRef.current = null;
      }
    };
  }, []);

  const handleResetView = useCallback(() => {
    const map = leafletMapRef.current;
    const layer = geoLayerRef.current;
    if (map && layer) {
      const bounds = layer.getBounds();
      if (bounds.isValid()) {
        map.fitBounds(bounds, { padding: [20, 20] });
      }
    }
    setSelectedKey(null);
  }, []);

  // Detail wilayah terpilih untuk kartu ringkas
  const selectedInfo = useMemo(() => {
    if (status !== "ready" || !selectedKey || !geoLayerRef.current) return null;
    let regionName = "";
    let matched: RegionValue | null = null;

    geoLayerRef.current.eachLayer((l) => {
      const feature = (l as L.Path & { feature?: GeoFeature }).feature;
      if (!feature) return;
      if (getFeatureKey(feature) === selectedKey) {
        regionName = getGeoRegionName(feature) ?? "Wilayah";
        matched = getMatchedValue(feature);
      }
    });

    if (!regionName) return null;

    let rank: number | null = null;
    if (matched) {
      const descValues = [...sortedValues].reverse();
      const idx = descValues.indexOf((matched as RegionValue).value);
      if (idx !== -1) rank = idx + 1;
    }

    return {
      name: regionName,
      value: matched ? (matched as RegionValue).value : null,
      rank,
      totalRanked: sortedValues.length,
    };
  }, [selectedKey, getMatchedValue, sortedValues, status]);

  return (
    <div className={`relative ${className ?? ""}`}>
      {/* Peta */}
      <div
        ref={mapRef}
        className="h-full w-full"
        style={{ minHeight: "340px" }}
        aria-label="Peta choropleth Kabupaten Bulungan"
      />

      {/* Kontrol peta mengambang (kanan atas) */}
      {status === "ready" && (
        <div className="absolute right-3 top-3 z-[450] flex flex-wrap items-center justify-end gap-1.5">
          <button
            type="button"
            onClick={() => setShowRegionNames((v) => !v)}
            aria-pressed={showRegionNames}
            title="Tampilkan atau sembunyikan nama kecamatan pada label peta"
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium shadow-sm backdrop-blur-sm transition-colors ${
              showRegionNames
                ? "border-blue-600 bg-blue-600 text-white"
                : "border-slate-200 bg-white/95 text-slate-700 hover:bg-slate-50"
            }`}
          >
            <Tag className="size-3" aria-hidden />
            <span>Nama Wilayah</span>
          </button>

          <button
            type="button"
            onClick={() =>
              setColorScale((prev) => (prev === "quantile" ? "linear" : "quantile"))
            }
            title="Ubah metode klasifikasi warna (Kuantil vs Linear)"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white/95 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 shadow-sm backdrop-blur-sm transition-colors hover:bg-slate-50"
          >
            <SlidersHorizontal className="size-3 text-blue-600" aria-hidden />
            <span>Skala: {colorScale === "quantile" ? "Kuantil" : "Linear"}</span>
          </button>

          <button
            type="button"
            onClick={() =>
              setBasemap((prev) => (prev === "minimal" ? "osm" : "minimal"))
            }
            title="Ganti gaya peta dasar (Minimal vs OpenStreetMap)"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white/95 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 shadow-sm backdrop-blur-sm transition-colors hover:bg-slate-50"
          >
            <Layers className="size-3 text-slate-500" aria-hidden />
            <span>{basemap === "minimal" ? "Peta Minimal" : "Peta OSM"}</span>
          </button>

          <button
            type="button"
            onClick={handleResetView}
            title="Kembalikan tampilan ke seluruh Kabupaten Bulungan"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white/95 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 shadow-sm backdrop-blur-sm transition-colors hover:bg-slate-50"
          >
            <RotateCcw className="size-3 text-slate-500" aria-hidden />
            <span>Reset</span>
          </button>
        </div>
      )}

      {/* Kartu ringkasan wilayah terpilih (kiri bawah) */}
      {status === "ready" && selectedInfo && (
        <div className="absolute bottom-4 left-3 z-[450] w-[250px] max-w-[calc(100%-24px)] rounded-xl border border-slate-200/90 bg-white/95 p-3 shadow-lg backdrop-blur-sm">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="m-0 text-[10px] font-semibold uppercase tracking-wider text-blue-600">
                Wilayah Terpilih
              </p>
              <h4 className="m-0 mt-0.5 text-sm font-bold text-slate-900">
                {selectedInfo.name}
              </h4>
            </div>
            <button
              type="button"
              onClick={() => setSelectedKey(null)}
              aria-label="Tutup detail wilayah"
              className="rounded-md p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </div>

          <div className="mt-2 border-t border-slate-100 pt-2">
            {metricLabel && (
              <p className="m-0 text-[11px] text-slate-500">
                Indikator: <span className="font-medium text-slate-700">{metricLabel}</span>
              </p>
            )}
            {periodLabel && (
              <p className="m-0 mt-0.5 text-[11px] text-slate-500">
                Periode: <span className="font-medium text-slate-700">{periodLabel}</span>
              </p>
            )}
            {selectedInfo.value !== null ? (
              <div className="mt-1.5 flex items-baseline justify-between gap-2">
                <span className="text-base font-bold text-blue-700">
                  {formatNumber(selectedInfo.value)}
                  {unitLabel ? ` ${unitLabel}` : ""}
                </span>
                {selectedInfo.rank !== null && (
                  <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700">
                    Peringkat #{selectedInfo.rank} / {selectedInfo.totalRanked}
                  </span>
                )}
              </div>
            ) : (
              <p className="m-0 mt-1 text-xs text-slate-400">
                Data tidak tersedia untuk wilayah ini.
              </p>
            )}
          </div>
        </div>
      )}

      {/* Loading overlay */}
      {status === "loading" && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-xl bg-slate-100/80 backdrop-blur-sm">
          <div className="flex items-center gap-2 text-sm text-slate-500">
            <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-blue-500" />
            Memuat peta…
          </div>
        </div>
      )}

      {/* Error state */}
      {status === "error" && (
        <div className="absolute inset-0 flex items-center justify-center rounded-xl bg-slate-50">
          <p className="text-sm text-slate-500">{errorMsg}</p>
        </div>
      )}
    </div>
  );
}
