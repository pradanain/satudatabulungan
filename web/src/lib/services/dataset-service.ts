import { cache } from "react";
import { CkanDatasetAdapter, buildPreviewFromResources } from "@/lib/adapters/ckan-dataset-adapter";
import type { DatasetAdapter } from "@/lib/adapters/dataset-adapter";
import { MockDatasetAdapter } from "@/lib/adapters/mock-dataset-adapter";
import { getRuntimeConfig } from "@/lib/config";
import { ensureLocalDataSyncedToCkan } from "@/lib/services/ckan-local-sync-service";
import {
  getDatasetOrganizationOptions,
  getDatasetTopicOptions,
  getDatasetYearOptions,
} from "@/lib/services/dataset-filter-config";
import type {
  Dataset,
  DatasetFilterOptions,
  DatasetFilters,
  DatasetSort,
  PortalStats,
} from "@/lib/types/dataset";
import { normalizeOrganizationName } from "@/lib/utils/organization";

const config = getRuntimeConfig();

/**
 * Mengembalikan adapter dataset sesuai mode.
 * Mode "ckan" → CkanDatasetAdapter, dengan fallback internal-store saat upstream gagal.
 * Mode "mock" → MockDatasetAdapter (untuk development lokal saja).
 */
function getAdapter(): DatasetAdapter {
  if (config.dataSourceMode === "ckan") {
    return new CkanDatasetAdapter(config.ckanBaseUrl);
  }

  return new MockDatasetAdapter();
}

function canUseLocalDatasetFallback(): boolean {
  return config.dataSourceMode === "ckan";
}

function logLocalDatasetFallback(source: string, error: unknown) {
  const reason = error instanceof Error ? error.message : "Unknown error";
  console.warn(`[dataset-service] ${source} CKAN gagal, fallback ke internal-store: ${reason}`);
}

function normalizeDatasetOrganization(dataset: Dataset): Dataset {
  const normalizedOrganization = normalizeOrganizationName(dataset.organization);

  if (
    normalizedOrganization === dataset.organization &&
    normalizedOrganization === dataset.metadata.opd
  ) {
    return dataset;
  }

  return {
    ...dataset,
    organization: normalizedOrganization,
    metadata: {
      ...dataset.metadata,
      opd: normalizedOrganization,
    },
  };
}

function toPublishedOnly(datasets: Dataset[]): Dataset[] {
  return datasets.filter((dataset) => dataset.status === "Published");
}

export function buildPublicFilterOptionsFromDatasets(datasets: Dataset[]): DatasetFilterOptions {
  const countOccurrences = (values: string[]) => {
    const map = new Map<string, number>();
    values.forEach((v) => {
      if (!v) return;
      map.set(v, (map.get(v) || 0) + 1);
    });
    return [...map.entries()]
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value, "id-ID"));
  };

  const years = countOccurrences(
    datasets.flatMap((item) => {
      const fromUpdated = item.lastUpdated.slice(0, 4);
      const fromPeriod = item.metadata.period.match(/\d{4}/g) ?? [];
      return [fromUpdated, ...fromPeriod];
    }),
  ).filter((item) => /^\d{4}$/.test(item.value));

  const foundTopics = countOccurrences(datasets.map((item) => item.topic));
  const fullTopicLabels = getDatasetTopicOptions();
  const allTopics = fullTopicLabels.map((label: string) => {
    const found = foundTopics.find((t) => t.value === label);
    return found || { value: label, count: 0 };
  }).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value, "id-ID"));

  const foundOrgs = countOccurrences(datasets.map((item) => item.organization));
  const fullOrgNames = getDatasetOrganizationOptions();
  const allOrgs = fullOrgNames.map((name: string) => {
    const found = foundOrgs.find((o) => o.value === name);
    return found || { value: name, count: 0 };
  }).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value, "id-ID"));

  return {
    topics: allTopics,
    organizations: allOrgs,
    formats: countOccurrences(datasets.flatMap((item) => item.formats)),
    frequencies: countOccurrences(datasets.map((item) => item.frequency)),
    statuses: ["Published"],
    years: years.length > 0 ? years : getDatasetYearOptions(2020).map((v) => ({ value: v, count: 0 })),
    tags: countOccurrences(datasets.flatMap((item) => item.metadata.tags)),
  };
}

export function normalizeDatasetFilters(
  filters: Partial<Record<keyof DatasetFilters, string | string[] | undefined>>,
): DatasetFilters {
  const pick = (value: string | string[] | undefined): string | undefined => {
    if (Array.isArray(value)) {
      return value[0]?.trim() || undefined;
    }

    return value?.trim() || undefined;
  };

  const sortCandidate = pick(filters.sort);
  const sort: DatasetSort =
    sortCandidate === "populer" || sortCandidate === "az" ? sortCandidate : "terbaru";

  return {
    q: pick(filters.q),
    topic: pick(filters.topic),
    organization: pick(filters.organization)
      ? normalizeOrganizationName(pick(filters.organization) ?? "")
      : undefined,
    format: pick(filters.format),
    frequency: pick(filters.frequency),
    status: pick(filters.status),
    year: pick(filters.year),
    tag: pick(filters.tag),
    sort,
  };
}

export function normalizePositiveInteger(
  value: string | string[] | undefined,
  fallback: number,
  allowed?: number[],
): number {
  const raw = Array.isArray(value) ? value[0] : value;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }

  const normalized = Math.floor(parsed);
  if (!allowed || allowed.includes(normalized)) {
    return normalized;
  }

  return fallback;
}

function sortMergedDatasets(datasets: Dataset[], sort: DatasetSort = "terbaru"): Dataset[] {
  if (sort === "az") {
    return [...datasets].sort((a, b) => a.title.localeCompare(b.title, "id-ID"));
  }

  if (sort === "populer") {
    return [...datasets].sort((a, b) => b.popularityScore - a.popularityScore);
  }

  return [...datasets].sort((a, b) => {
    const timeA = Date.parse(a.lastUpdated);
    const timeB = Date.parse(b.lastUpdated);
    return (Number.isFinite(timeB) ? timeB : 0) - (Number.isFinite(timeA) ? timeA : 0);
  });
}

export async function getDatasets(filters?: DatasetFilters): Promise<Dataset[]> {
  ensureLocalDataSyncedToCkan();
  const adapter = getAdapter();
  let datasets: Dataset[] = [];

  try {
    datasets = await adapter.listDatasets(filters);
  } catch (error) {
    if (!canUseLocalDatasetFallback()) {
      throw error;
    }

    logLocalDatasetFallback("Listing dataset", error);
    const mockAdapter = new MockDatasetAdapter();
    datasets = await mockAdapter.listDatasets(filters);
  }

  // Gabungkan dataset dari internal-store (workflow internal) yang belum ada di CKAN
  if (config.dataSourceMode === "ckan") {
    try {
      const mockAdapter = new MockDatasetAdapter();
      const mockDatasets = await mockAdapter.listDatasets(filters);
      const existingSlugs = new Set(datasets.map((d) => d.slug));
      const newLocal = mockDatasets.filter((d) => !existingSlugs.has(d.slug));
      datasets = [...datasets, ...newLocal];
    } catch (err) {
      console.warn("[dataset-service] Gagal menggabungkan dataset lokal dari internal-store:", err);
    }
  }

  const normalized = datasets.map(normalizeDatasetOrganization);
  return sortMergedDatasets(normalized, filters?.sort ?? "terbaru");
}

export async function getDatasetBySlug(
  slug: string,
  options?: { includePreview?: boolean },
): Promise<Dataset | null> {
  const adapter = getAdapter();
  let dataset = await adapter.getDatasetBySlug(slug, options).catch((err) => {
    if (canUseLocalDatasetFallback()) {
      logLocalDatasetFallback(`Detail dataset "${slug}"`, err);
      return null;
    }

    if (err.message?.includes("gagal") || err.message?.includes("unavailable")) {
      throw err;
    }
    return null;
  });

  // Jika tidak ditemukan di CKAN, cari di internal-store
  if (!dataset && config.dataSourceMode === "ckan") {
    try {
      const mockAdapter = new MockDatasetAdapter();
      dataset = await mockAdapter.getDatasetBySlug(slug, options);
    } catch (err) {
      console.warn(`[dataset-service] Gagal memuat fallback data lokal untuk slug: ${slug}`, err);
    }
  }

  if (dataset && options?.includePreview !== false && (!dataset.preview || dataset.preview.rows.length === 0) && dataset.resources.length > 0) {
    const fallbackPreview = await buildPreviewFromResources(
      config.ckanBaseUrl,
      dataset.resources,
      dataset.topic,
    ).catch(() => null);
    if (fallbackPreview && fallbackPreview.rows.length > 0) {
      dataset = {
        ...dataset,
        preview: fallbackPreview,
      };
    }
  }

  return dataset ? normalizeDatasetOrganization(dataset) : null;
}

export async function getPublicDatasets(filters?: DatasetFilters): Promise<Dataset[]> {
  const datasets = await getDatasets(filters);
  return toPublishedOnly(datasets);
}

const getCachedFullPublicDatasetBySlug = cache(async (slug: string): Promise<Dataset | null> => {
  const dataset = await getDatasetBySlug(slug, { includePreview: true });
  if (!dataset || dataset.status !== "Published") {
    return null;
  }

  return dataset;
});

export async function getPublicDatasetBySlug(
  slug: string,
  options?: { includePreview?: boolean },
): Promise<Dataset | null> {
  if (options?.includePreview === false) {
    const dataset = await getDatasetBySlug(slug, { includePreview: false });
    if (!dataset || dataset.status !== "Published") {
      return null;
    }

    return dataset;
  }

  return getCachedFullPublicDatasetBySlug(slug);
}

export async function getDatasetFilterOptions(): Promise<DatasetFilterOptions> {
  const adapter = getAdapter();
  let options: DatasetFilterOptions;
  try {
    options = await adapter.getFilterOptions();
  } catch (error) {
    if (!canUseLocalDatasetFallback()) {
      throw error;
    }

    logLocalDatasetFallback("Opsi filter dataset", error);
    const mockAdapter = new MockDatasetAdapter();
    options = await mockAdapter.getFilterOptions();
  }
  const years =
    options.years.length > 0
      ? options.years
      : getDatasetYearOptions(2020).map((v) => ({ value: v, count: 0 }));

  return {
    ...options,
    years,
  };
}

export async function getPublicDatasetFilterOptions(filters?: DatasetFilters): Promise<DatasetFilterOptions> {
  const datasets = await getPublicDatasets(filters);
  return buildPublicFilterOptionsFromDatasets(datasets);
}

export async function getPortalStats(): Promise<PortalStats> {
  const adapter = getAdapter();
  try {
    return await adapter.getPortalStats();
  } catch (error) {
    if (!canUseLocalDatasetFallback()) {
      throw error;
    }

    logLocalDatasetFallback("Statistik portal", error);
    const mockAdapter = new MockDatasetAdapter();
    return mockAdapter.getPortalStats();
  }
}

export function getActiveConfig() {
  return config;
}
