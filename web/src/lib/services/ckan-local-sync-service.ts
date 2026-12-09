import "server-only";

import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { isAutomatedTestSlug } from "@/lib/data/real-local-datasets";
import { getBappedaDigitalPublications } from "@/lib/services/bappeda-publication-service";
import { syncInternalDatasetToCkan } from "@/lib/services/ckan-dataset-sync";
import { loadInternalPortalStore } from "@/lib/services/internal-store";
import type { ContentStatus, InternalOrganization, InternalPublication } from "@/lib/types/internal";
import { normalizeDatasetStatus } from "@/lib/types/workflow";
import { getCandidateLocalUploadsDirs, getProjectRoot } from "@/lib/utils/local-store-path";
import { fetchWithTimeout, summarizeUpstreamError } from "@/lib/utils/upstream-error";

export type SyncCategoryCounters = {
  totalLocal: number;
  created: number;
  updated: number;
  skipped: number;
  errors: number;
};

export type CkanConnectionStatus = {
  configured: boolean;
  apiKeyConfigured: boolean;
  dataSourceMode: string;
  baseUrl: string;
  reachable: boolean;
  ckanVersion?: string;
  siteTitle?: string;
  latencyMs?: number;
  checkedAt: string;
  error?: string;
};

export type CkanLocalSyncReport = {
  ok: boolean;
  connection: CkanConnectionStatus;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  categories: {
    organizations: SyncCategoryCounters;
    datasets: SyncCategoryCounters;
    news: SyncCategoryCounters;
    infografis: SyncCategoryCounters;
    books: SyncCategoryCounters;
  };
  warnings: string[];
};

type CkanLocalSyncRuntimeState = {
  completed: boolean;
  completedAt: string | null;
  lastAttemptAt: number;
  inFlightPromise: Promise<CkanLocalSyncReport> | null;
  lastReport: CkanLocalSyncReport | null;
};

type CkanActionEnvelope<T> = {
  success?: boolean;
  result?: T;
  error?: Record<string, unknown>;
};

type CkanExtra = {
  key: string;
  value: string;
};

type CkanOrgRaw = {
  id: string;
  name: string;
  title?: string;
  description?: string;
};

type CkanResourceRaw = {
  id?: string;
  name?: string;
  format?: string;
  description?: string;
  url?: string;
};

type CkanPackageRaw = {
  id: string;
  name: string;
  title?: string;
  notes?: string;
  private?: boolean;
  owner_org?: string;
  organization?: { id?: string; name?: string; title?: string };
  tags?: Array<{ name?: string; display_name?: string }>;
  extras?: CkanExtra[];
  resources?: CkanResourceRaw[];
};

type CkanSearchRaw = {
  count: number;
  results: CkanPackageRaw[];
};

type StaticInfografisEntry = {
  title?: string;
  postUrl?: string;
  imageUrl?: string;
  date?: string;
};

const AUTO_SYNC_RETRY_COOLDOWN_MS = 45_000;
const CKAN_WRITE_TIMEOUT_MS = 20_000;
const BERITA_IMAGE_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp"];

const MONTH_MAP: Record<string, string> = {
  januari: "01",
  january: "01",
  jan: "01",
  februari: "02",
  february: "02",
  feb: "02",
  maret: "03",
  march: "03",
  mar: "03",
  april: "04",
  apr: "04",
  mei: "05",
  may: "05",
  juni: "06",
  june: "06",
  jun: "06",
  juli: "07",
  july: "07",
  jul: "07",
  agustus: "08",
  august: "08",
  aug: "08",
  agu: "08",
  september: "09",
  sep: "09",
  sept: "09",
  oktober: "10",
  october: "10",
  oct: "10",
  okt: "10",
  november: "11",
  nov: "11",
  desember: "12",
  december: "12",
  dec: "12",
  des: "12",
};

function createEmptyCounters(totalLocal = 0): SyncCategoryCounters {
  return {
    totalLocal,
    created: 0,
    updated: 0,
    skipped: 0,
    errors: 0,
  };
}

function getRuntimeSyncState(): CkanLocalSyncRuntimeState {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const g = globalThis as any;
  if (!g.__ckanLocalSyncRuntimeState) {
    g.__ckanLocalSyncRuntimeState = {
      completed: false,
      completedAt: null,
      lastAttemptAt: 0,
      inFlightPromise: null,
      lastReport: null,
    } satisfies CkanLocalSyncRuntimeState;
  }
  return g.__ckanLocalSyncRuntimeState as CkanLocalSyncRuntimeState;
}

function getCkanEnv() {
  const baseUrl = (
    process.env.CKAN_BASE_URL?.trim() ||
    process.env.NEXT_PUBLIC_CKAN_BASE_URL?.trim() ||
    ""
  ).replace(/\/+$/, "");
  const apiKey = process.env.CKAN_API_KEY?.trim() || "";
  const dataSourceMode = (
    process.env.DATA_SOURCE_MODE?.trim() ||
    process.env.NEXT_PUBLIC_DATA_SOURCE_MODE?.trim() ||
    "mock"
  ).toLowerCase();

  return {
    baseUrl,
    apiKey,
    dataSourceMode,
  };
}

function normalizeLegacyText(text: string): string {
  return text
    .replaceAll("\u00e2\u0080\u0093", "-")
    .replaceAll("\u00e2\u0080\u009c", '"')
    .replaceAll("\u00e2\u0080\u009d", '"')
    .replaceAll("\u00e2\u0080\u0099", "'")
    .replaceAll("\u00c2", "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeComparableTitle(value: string): string {
  return normalizeLegacyText(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function normalizeComparableUrl(value: string | undefined): string {
  if (!value) return "";
  return value.trim().toLowerCase().replace(/\/+$/, "");
}

function toCkanSafeSlug(prefix: string, rawText: string, maxLen = 92): string {
  const cleanedPrefix = prefix
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const base = normalizeLegacyText(rawText)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const combined = cleanedPrefix ? `${cleanedPrefix}-${base || "item"}` : base || "item";
  const sliced = combined.slice(0, maxLen).replace(/-+$/g, "");
  return sliced.length >= 2 ? sliced : `${sliced}-blg`;
}

function toCkanOrgSlug(rawSlugOrName: string): string {
  const slug = rawSlugOrName
    .toLowerCase()
    .trim()
    .replace(/^opd-/, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 95)
    .replace(/-+$/g, "");
  return slug.length >= 2 ? slug : `opd-${slug || "bulungan"}`;
}

export function parseFlexibleDateToYmd(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  }

  const urlMatch = trimmed.match(/\/(\d{4})\/(\d{2})\/(\d{2})\//);
  if (urlMatch) {
    return `${urlMatch[1]}-${urlMatch[2]}-${urlMatch[3]}`;
  }

  const textMatch = trimmed.match(/\b(\d{1,2})\s+([a-zA-Z]+)\s+(\d{4})\b/);
  if (textMatch) {
    const day = textMatch[1].padStart(2, "0");
    const month = MONTH_MAP[textMatch[2].toLowerCase()];
    const year = textMatch[3];
    if (month) {
      return `${year}-${month}-${day}`;
    }
  }

  const parsed = Date.parse(trimmed);
  if (Number.isFinite(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }

  return null;
}

function toExtrasMap(extras?: CkanExtra[]): Record<string, string> {
  return Object.fromEntries((extras ?? []).map((item) => [item.key, String(item.value ?? "")]));
}

function detectPackageContentType(extras: Record<string, string>): "dataset" | "news" | "infografis" | "publikasi" | "accounts" {
  const raw = (extras.content_type || extras.tipe_konten || "dataset").toLowerCase();
  if (raw.includes("news") || raw.includes("berita")) return "news";
  if (raw.includes("infografis")) return "infografis";
  if (raw.includes("publikasi") || raw.includes("buku")) return "publikasi";
  if (raw.includes("account") || raw.includes("akun")) return "accounts";
  return "dataset";
}

function getCandidateBeritaDirs(): string[] {
  const projectRoot = getProjectRoot();
  return Array.from(
    new Set([
      path.resolve(process.cwd(), "public", "berita"),
      path.resolve(process.cwd(), "web", "public", "berita"),
      path.resolve(projectRoot, "web", "public", "berita"),
      path.resolve(projectRoot, "public", "berita"),
    ]),
  );
}

function getCandidateInfografisJsonPaths(): string[] {
  const projectRoot = getProjectRoot();
  return Array.from(
    new Set([
      path.resolve(process.cwd(), "infografis.json"),
      path.resolve(process.cwd(), "public", "infografis.json"),
      path.resolve(process.cwd(), "..", "infografis.json"),
      path.resolve(projectRoot, "web", "infografis.json"),
      path.resolve(projectRoot, "infografis.json"),
    ]),
  );
}

function inferNewsOrg(sourceUrl: string): { organizationId: string; organizationName: string; preferredCkanSlug: string } {
  const lower = sourceUrl.toLowerCase();
  if (lower.includes("bulungankab.bps.go.id")) {
    return {
      organizationId: "opd-bps",
      organizationName: "Badan Pusat Statistik Kabupaten Bulungan",
      preferredCkanSlug: "bps-kabupaten-bulungan",
    };
  }
  if (lower.includes("diskominfo.bulungan.go.id")) {
    return {
      organizationId: "opd-dkip",
      organizationName: "Dinas Komunikasi, Informatika dan Persandian",
      preferredCkanSlug: "dkip-kabupaten-bulungan",
    };
  }
  return {
    organizationId: "opd-dkip",
    organizationName: "Dinas Komunikasi, Informatika dan Persandian",
    preferredCkanSlug: "dkip-kabupaten-bulungan",
  };
}

// ─── Local Publication Readers (Shared with Internal Pages Fallback) ──────────

export type LocalNewsRecord = InternalPublication & {
  sourceUrl: string;
  preferredCkanOrgSlug: string;
  localImageAbsolutePath?: string;
};

export async function loadLocalNewsPublications(): Promise<LocalNewsRecord[]> {
  for (const dir of getCandidateBeritaDirs()) {
    try {
      const entries = await readdir(dir, { withFileTypes: true });
      const txtEntries = entries.filter((entry) => entry.isFile() && entry.name.endsWith(".txt"));
      if (txtEntries.length === 0) {
        continue;
      }

      const items: LocalNewsRecord[] = [];
      for (const entry of txtEntries) {
        const fileSlug = entry.name.replace(/\.txt$/i, "");
        const rawText = await readFile(path.join(dir, entry.name), "utf8");
        const lines = rawText
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean);
        if (lines.length < 2) continue;

        const sourceUrl = lines[0];
        if (!/^https?:\/\//i.test(sourceUrl)) continue;

        const title = normalizeLegacyText(lines[1]);
        if (!title) continue;

        const contentParagraphs = lines.slice(2).map((line) => normalizeLegacyText(line)).filter(Boolean);
        const content = contentParagraphs.join("\n\n");
        const joinedPlain = contentParagraphs.join(" ");
        const description =
          joinedPlain.length > 200 ? `${joinedPlain.slice(0, 197).trimEnd()}...` : joinedPlain || title;

        const dateYmd =
          parseFlexibleDateToYmd(sourceUrl) ??
          parseFlexibleDateToYmd(rawText) ??
          "2024-01-01";
        const publishedAt = `${dateYmd}T00:00:00.000Z`;

        const imageFileName =
          BERITA_IMAGE_EXTENSIONS.map((ext) => `${fileSlug}${ext}`).find((candidate) =>
            entries.some((file) => file.isFile() && file.name.toLowerCase() === candidate.toLowerCase()),
          ) ?? null;

        const orgInfo = inferNewsOrg(sourceUrl);
        const ckanSlug = toCkanSafeSlug("berita", title, 92);

        items.push({
          id: `local-news-${fileSlug}`,
          title,
          slug: ckanSlug,
          type: "news",
          description,
          content: content || description,
          fileUrl: sourceUrl,
          sourceUrl,
          imageUrl: imageFileName ? `/berita/${imageFileName}` : undefined,
          localImageAbsolutePath: imageFileName ? path.join(dir, imageFileName) : undefined,
          organizationId: orgInfo.organizationId,
          organizationName: orgInfo.organizationName,
          preferredCkanOrgSlug: orgInfo.preferredCkanSlug,
          status: "Published",
          visibility: "public",
          publishedAt,
          year: dateYmd.slice(0, 4),
          createdByUserId: "system",
          updatedByUserId: "system",
          createdAt: publishedAt,
          updatedAt: publishedAt,
        });
      }

      return items.sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""));
    } catch {
      // Try next candidate directory
    }
  }

  return [];
}

export type LocalBookRecord = InternalPublication & {
  sourceUrl: string;
  downloadCount: number;
  preferredCkanOrgSlug: string;
};

export async function loadLocalBookPublications(): Promise<LocalBookRecord[]> {
  const bappedaItems = await getBappedaDigitalPublications().catch(() => []);
  return bappedaItems.map((item) => {
    const ymd = parseFlexibleDateToYmd(item.publishedDate) ?? "2025-01-01";
    const publishedAt = `${ymd}T00:00:00.000Z`;
    const slug = toCkanSafeSlug("buku", item.title || item.id, 92);
    const dlCount = item.downloadCount ?? 0;
    const description =
      dlCount > 0
        ? `Dokumen publikasi resmi Bappeda dan Litbang Kabupaten Bulungan (${dlCount.toLocaleString("id-ID")}x diunduh).`
        : "Dokumen publikasi resmi Bappeda dan Litbang Kabupaten Bulungan.";

    return {
      id: `local-book-${item.id}`,
      title: normalizeLegacyText(item.title),
      slug,
      type: "digital_publication",
      description,
      content: description,
      fileUrl: item.viewUrl || item.downloadUrl,
      sourceUrl: item.sourcePageUrl || item.viewUrl,
      downloadCount: dlCount,
      organizationId: "opd-bappedalitbang",
      organizationName: "Badan Perencanaan Pembangunan Daerah Dan Penelitian Pengembangan",
      preferredCkanOrgSlug: "bappeda-litbang-kabupaten-bulungan",
      status: "Published",
      visibility: "public",
      publishedAt,
      year: ymd.slice(0, 4),
      createdByUserId: "system",
      updatedByUserId: "system",
      createdAt: publishedAt,
      updatedAt: publishedAt,
    };
  });
}

export type LocalInfografisRecord = InternalPublication & {
  postUrl: string;
  publishedDateText: string;
  preferredCkanOrgSlug: string;
};

export async function loadLocalInfografisPublications(): Promise<LocalInfografisRecord[]> {
  for (const filePath of getCandidateInfografisJsonPaths()) {
    try {
      const raw = await readFile(filePath, "utf8");
      const parsed = JSON.parse(raw.replace(/^\uFEFF/, "")) as StaticInfografisEntry[];
      if (!Array.isArray(parsed) || parsed.length === 0) {
        continue;
      }

      const seenPostUrls = new Set<string>();
      const items: LocalInfografisRecord[] = [];

      parsed.forEach((entry, index) => {
        const title = normalizeLegacyText(entry.title ?? "");
        const postUrl = (entry.postUrl ?? "").trim();
        const imageUrl = (entry.imageUrl ?? "").trim();
        if (!title || !postUrl || !imageUrl) {
          return;
        }

        const urlKey = normalizeComparableUrl(postUrl);
        if (seenPostUrls.has(urlKey)) {
          return;
        }
        seenPostUrls.add(urlKey);

        const ymd =
          parseFlexibleDateToYmd(entry.date) ??
          parseFlexibleDateToYmd(imageUrl) ??
          "2025-01-01";
        const publishedAt = `${ymd}T00:00:00.000Z`;
        const slug = toCkanSafeSlug("infografis", title, 92);

        items.push({
          id: `local-infografis-${index + 1}`,
          title,
          slug,
          type: "infographic",
          description: `Infografis resmi Satu Data Kabupaten Bulungan: ${title}.`,
          content: `Infografis resmi Satu Data Kabupaten Bulungan: ${title}.`,
          fileUrl: postUrl,
          postUrl,
          imageUrl,
          publishedDateText: (entry.date ?? ymd).trim(),
          organizationId: "opd-dkip",
          organizationName: "Dinas Komunikasi, Informatika dan Persandian",
          preferredCkanOrgSlug: "dkip-kabupaten-bulungan",
          status: "Published",
          visibility: "public",
          publishedAt,
          year: ymd.slice(0, 4),
          createdByUserId: "system",
          updatedByUserId: "system",
          createdAt: publishedAt,
          updatedAt: publishedAt,
        });
      });

      return items.sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""));
    } catch {
      // Try next candidate path
    }
  }

  return [];
}

export async function getMergedInternalPublicationsForType(
  type: "news" | "digital_publication" | "infographic",
  ckanItems: InternalPublication[],
): Promise<InternalPublication[]> {
  const store = await loadInternalPortalStore().catch(() => null);
  const storeItems = (store?.publications ?? []).filter(
    (pub) => pub.type === type && !isAutomatedTestSlug(pub.slug),
  );

  let staticLocalItems: InternalPublication[] = [];
  if (type === "news") {
    staticLocalItems = await loadLocalNewsPublications();
  } else if (type === "digital_publication") {
    staticLocalItems = await loadLocalBookPublications();
  } else if (type === "infographic") {
    staticLocalItems = await loadLocalInfografisPublications();
  }

  const seenSlugs = new Set<string>();
  const seenTitles = new Set<string>();
  const merged: InternalPublication[] = [];

  for (const item of [...ckanItems, ...storeItems, ...staticLocalItems]) {
    if (isAutomatedTestSlug(item.slug) || isAutomatedTestSlug(item.title)) {
      continue;
    }
    const slugKey = item.slug.trim().toLowerCase();
    const titleKey = normalizeComparableTitle(item.title);
    if (!titleKey || seenSlugs.has(slugKey) || seenTitles.has(titleKey)) {
      continue;
    }
    seenSlugs.add(slugKey);
    seenTitles.add(titleKey);
    merged.push(item);
  }

  return merged.sort((a, b) => (b.publishedAt ?? b.updatedAt).localeCompare(a.publishedAt ?? a.updatedAt));
}

// ─── Direct CKAN HTTP Helpers (Bypass Cooldown for Sync & Health Probe) ───────

export async function checkCkanConnectionStatus(): Promise<CkanConnectionStatus> {
  const { baseUrl, apiKey, dataSourceMode } = getCkanEnv();
  const checkedAt = new Date().toISOString();

  if (!baseUrl) {
    return {
      configured: false,
      apiKeyConfigured: Boolean(apiKey),
      dataSourceMode,
      baseUrl: "",
      reachable: false,
      checkedAt,
      error: "CKAN_BASE_URL belum dikonfigurasi.",
    };
  }

  const started = Date.now();
  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/api/3/action/status_show`,
      {
        method: "GET",
        headers: {
          Accept: "application/json",
          ...(apiKey ? { Authorization: apiKey } : {}),
        },
        cache: "no-store",
      },
      2_500,
    );

    const latencyMs = Date.now() - started;
    if (!res.ok) {
      return {
        configured: true,
        apiKeyConfigured: Boolean(apiKey),
        dataSourceMode,
        baseUrl,
        reachable: false,
        latencyMs,
        checkedAt,
        error: `HTTP ${res.status} dari CKAN status_show.`,
      };
    }

    const body = (await res.json()) as CkanActionEnvelope<{
      ckan_version?: string;
      site_title?: string;
    }>;

    if (!body.success) {
      return {
        configured: true,
        apiKeyConfigured: Boolean(apiKey),
        dataSourceMode,
        baseUrl,
        reachable: false,
        latencyMs,
        checkedAt,
        error: "CKAN status_show mengembalikan success=false.",
      };
    }

    return {
      configured: true,
      apiKeyConfigured: Boolean(apiKey),
      dataSourceMode,
      baseUrl,
      reachable: true,
      ckanVersion: body.result?.ckan_version,
      siteTitle: body.result?.site_title,
      latencyMs,
      checkedAt,
    };
  } catch (error) {
    return {
      configured: true,
      apiKeyConfigured: Boolean(apiKey),
      dataSourceMode,
      baseUrl,
      reachable: false,
      latencyMs: Date.now() - started,
      checkedAt,
      error: summarizeUpstreamError(error),
    };
  }
}

async function callCkanWriteAction<T>(
  baseUrl: string,
  apiKey: string,
  action: string,
  payload: Record<string, unknown>,
): Promise<T> {
  const res = await fetchWithTimeout(
    `${baseUrl}/api/3/action/${action}`,
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: apiKey,
      },
      body: JSON.stringify(payload),
      cache: "no-store",
    },
    CKAN_WRITE_TIMEOUT_MS,
  );

  const json = (await res.json().catch(() => null)) as CkanActionEnvelope<T> | null;
  if (!res.ok || !json?.success || json.result === undefined) {
    const detail = json?.error ? JSON.stringify(json.error).slice(0, 220) : `HTTP ${res.status}`;
    throw new Error(`CKAN ${action} gagal: ${detail}`);
  }

  return json.result;
}

async function uploadLocalFileResourceToCkan(input: {
  baseUrl: string;
  apiKey: string;
  packageId: string;
  name: string;
  format: string;
  description: string;
  fileBuffer: Buffer;
  fileName: string;
  mimeType: string;
}): Promise<void> {
  const form = new FormData();
  form.set("package_id", input.packageId);
  form.set("name", input.name);
  form.set("format", input.format);
  form.set("description", input.description);
  form.set(
    "upload",
    new Blob([new Uint8Array(input.fileBuffer)], { type: input.mimeType }),
    input.fileName,
  );

  const res = await fetchWithTimeout(
    `${input.baseUrl}/api/3/action/resource_create`,
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        Authorization: input.apiKey,
      },
      body: form,
      cache: "no-store",
    },
    CKAN_WRITE_TIMEOUT_MS,
  );

  if (!res.ok) {
    throw new Error(`Upload resource_create gagal (HTTP ${res.status})`);
  }
}

async function readLocalUploadIfPresent(rawUrl?: string): Promise<{ buffer: Buffer; fileName: string; mimeType: string; format: string } | null> {
  if (!rawUrl || !rawUrl.startsWith("/uploads/")) {
    return null;
  }
  const fileName = rawUrl.slice("/uploads/".length).trim();
  if (!/^[a-zA-Z0-9._-]+$/.test(fileName)) {
    return null;
  }

  const ext = path.extname(fileName).toLowerCase();
  const format =
    ext === ".pdf"
      ? "PDF"
      : ext === ".xlsx"
        ? "XLSX"
        : ext === ".png"
          ? "PNG"
          : ext === ".jpg" || ext === ".jpeg"
            ? "JPG"
            : ext === ".webp"
              ? "WEBP"
              : "CSV";
  const mimeType =
    ext === ".pdf"
      ? "application/pdf"
      : ext === ".xlsx"
        ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        : ext === ".png"
          ? "image/png"
          : ext === ".jpg" || ext === ".jpeg"
            ? "image/jpeg"
            : ext === ".webp"
              ? "image/webp"
              : "text/csv";

  for (const dir of getCandidateLocalUploadsDirs()) {
    const candidate = path.resolve(dir, fileName);
    if (!candidate.startsWith(path.resolve(dir))) continue;
    try {
      const buffer = await readFile(candidate);
      return { buffer, fileName, mimeType, format };
    } catch {
      // Try next dir
    }
  }
  return null;
}

function getImageMimeAndFormat(filePath: string): { mimeType: string; format: string } {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".png") return { mimeType: "image/png", format: "PNG" };
  if (ext === ".webp") return { mimeType: "image/webp", format: "WEBP" };
  return { mimeType: "image/jpeg", format: "JPG" };
}

async function fetchAllCkanPackagesSnapshot(baseUrl: string, apiKey: string): Promise<CkanPackageRaw[]> {
  const collected: CkanPackageRaw[] = [];
  const pageSize = 500;
  let start = 0;

  while (start < 5000) {
    const page = await callCkanWriteAction<CkanSearchRaw>(baseUrl, apiKey, "package_search", {
      q: "*:*",
      rows: pageSize,
      start,
      include_private: true,
    });
    const batch = page.results ?? [];
    collected.push(...batch);
    if (batch.length === 0 || collected.length >= (page.count ?? 0)) {
      break;
    }
    start += batch.length;
  }

  return collected;
}

type PackageIndex = {
  bySlug: Map<string, CkanPackageRaw>;
  byTypeAndTitle: Map<string, CkanPackageRaw>;
  byTypeAndUrl: Map<string, CkanPackageRaw>;
};

function buildPackageIndex(packages: CkanPackageRaw[]): PackageIndex {
  const bySlug = new Map<string, CkanPackageRaw>();
  const byTypeAndTitle = new Map<string, CkanPackageRaw>();
  const byTypeAndUrl = new Map<string, CkanPackageRaw>();

  for (const pkg of packages) {
    bySlug.set(pkg.name.toLowerCase(), pkg);
    const extras = toExtrasMap(pkg.extras);
    const contentType = detectPackageContentType(extras);
    const titleKey = normalizeComparableTitle(pkg.title ?? pkg.name);
    if (titleKey) {
      byTypeAndTitle.set(`${contentType}::${titleKey}`, pkg);
    }

    for (const candidateUrl of [extras.post_url, extras.source_url, extras.file_url]) {
      const normUrl = normalizeComparableUrl(candidateUrl);
      if (normUrl && normUrl !== "#") {
        byTypeAndUrl.set(`${contentType}::${normUrl}`, pkg);
      }
    }
  }

  return { bySlug, byTypeAndTitle, byTypeAndUrl };
}

function registerInPackageIndex(index: PackageIndex, pkg: CkanPackageRaw): void {
  index.bySlug.set(pkg.name.toLowerCase(), pkg);
  const extras = toExtrasMap(pkg.extras);
  const contentType = detectPackageContentType(extras);
  const titleKey = normalizeComparableTitle(pkg.title ?? pkg.name);
  if (titleKey) {
    index.byTypeAndTitle.set(`${contentType}::${titleKey}`, pkg);
  }
  for (const candidateUrl of [extras.post_url, extras.source_url, extras.file_url]) {
    const normUrl = normalizeComparableUrl(candidateUrl);
    if (normUrl && normUrl !== "#") {
      index.byTypeAndUrl.set(`${contentType}::${normUrl}`, pkg);
    }
  }
}

function findUniqueAvailableSlug(desiredSlug: string, index: PackageIndex): string {
  const clean = desiredSlug.toLowerCase();
  if (!index.bySlug.has(clean)) {
    return clean;
  }
  for (let i = 2; i <= 50; i += 1) {
    const candidate = `${clean.slice(0, 88)}-${i}`;
    if (!index.bySlug.has(candidate)) {
      return candidate;
    }
  }
  return `${clean.slice(0, 84)}-${Date.now().toString(36).slice(-5)}`;
}

function buildSanitizedTags(rawTags: string[]): Array<{ name: string }> {
  const seen = new Set<string>();
  const output: Array<{ name: string }> = [];
  for (const raw of rawTags) {
    const cleaned = raw
      .toLowerCase()
      .replace(/[^a-z0-9\- ]/g, "")
      .trim()
      .slice(0, 90);
    if (cleaned.length >= 2 && !seen.has(cleaned)) {
      seen.add(cleaned);
      output.push({ name: cleaned });
    }
  }
  return output;
}

// ─── Core Organizations Sync ──────────────────────────────────────────────────

async function syncOrganizationsToCkan(
  baseUrl: string,
  apiKey: string,
  localOrgs: InternalOrganization[],
  warnings: string[],
): Promise<{
  counters: SyncCategoryCounters;
  resolveOwnerOrgId: (hints: Array<string | undefined>) => string;
}> {
  const coreSpecs: Array<{
    slug: string;
    name: string;
    description: string;
    aliases: string[];
  }> = [
    {
      slug: "dkip-kabupaten-bulungan",
      name: "Dinas Komunikasi, Informatika dan Persandian Kabupaten Bulungan",
      description: "Walidata Daerah Pemerintah Kabupaten Bulungan.",
      aliases: ["opd-dkip", "dinas-komunikasi-informatika-dan-persandian", "diskominfo kabupaten bulungan"],
    },
    {
      slug: "bappeda-litbang-kabupaten-bulungan",
      name: "Badan Perencanaan Pembangunan Daerah dan Penelitian Pengembangan Kabupaten Bulungan",
      description: "Koordinator Forum Satu Data Indonesia Tingkat Kabupaten Bulungan.",
      aliases: ["opd-bappedalitbang", "badan-perencanaan-pembangunan-daerah-dan-penelitian-pengembangan"],
    },
    {
      slug: "bps-kabupaten-bulungan",
      name: "Badan Pusat Statistik Kabupaten Bulungan",
      description: "Pembina Data Statistik Tingkat Kabupaten Bulungan.",
      aliases: ["opd-bps", "bps6502"],
    },
    {
      slug: "pemerintah-kabupaten-bulungan",
      name: "Pemerintah Kabupaten Bulungan",
      description: "Instansi Pemerintah Daerah Kabupaten Bulungan.",
      aliases: ["opd-setda", "opd-sekretariat-daerah", "sekretariat-daerah"],
    },
  ];

  const counters = createEmptyCounters(localOrgs.length);

  let existingOrgs: CkanOrgRaw[] = [];
  try {
    existingOrgs = await callCkanWriteAction<CkanOrgRaw[]>(baseUrl, apiKey, "organization_list", {
      all_fields: true,
      include_extras: false,
      limit: 500,
    });
  } catch (error) {
    warnings.push(`Gagal mengambil daftar organisasi CKAN: ${summarizeUpstreamError(error)}`);
  }

  const orgBySlug = new Map<string, CkanOrgRaw>();
  const orgByTitleNorm = new Map<string, CkanOrgRaw>();
  const aliasToOrgId = new Map<string, string>();

  const indexOrg = (org: CkanOrgRaw, aliases: Array<string | undefined> = []) => {
    orgBySlug.set(org.name.toLowerCase(), org);
    const titleNorm = normalizeComparableTitle(org.title ?? org.name);
    if (titleNorm) {
      orgByTitleNorm.set(titleNorm, org);
    }
    aliasToOrgId.set(org.id.toLowerCase(), org.id);
    aliasToOrgId.set(org.name.toLowerCase(), org.id);
    if (titleNorm) {
      aliasToOrgId.set(titleNorm, org.id);
    }
    for (const alias of aliases) {
      if (!alias) continue;
      aliasToOrgId.set(alias.toLowerCase().trim(), org.id);
      const normAlias = normalizeComparableTitle(alias);
      if (normAlias) {
        aliasToOrgId.set(normAlias, org.id);
      }
    }
  };

  for (const org of existingOrgs) {
    indexOrg(org);
  }

  for (const core of coreSpecs) {
    const existing =
      orgBySlug.get(core.slug) ??
      orgByTitleNorm.get(normalizeComparableTitle(core.name));
    if (existing) {
      indexOrg(existing, [core.slug, core.name, ...core.aliases]);
      continue;
    }

    try {
      const created = await callCkanWriteAction<CkanOrgRaw>(baseUrl, apiKey, "organization_create", {
        name: core.slug,
        title: core.name,
        description: core.description,
      });
      indexOrg(created, [core.slug, core.name, ...core.aliases]);
      counters.created += 1;
    } catch (error) {
      warnings.push(`Gagal membuat organisasi inti ${core.slug}: ${summarizeUpstreamError(error)}`);
    }
  }

  for (const localOrg of localOrgs) {
    const desiredSlug = toCkanOrgSlug(localOrg.slug || localOrg.id);
    const normName = normalizeComparableTitle(localOrg.name);
    const normShort = normalizeComparableTitle(localOrg.shortName);

    const existing =
      aliasToOrgId.get(localOrg.id.toLowerCase())
        ? existingOrgs.find((o) => o.id === aliasToOrgId.get(localOrg.id.toLowerCase())) ?? orgBySlug.get(desiredSlug)
        : orgBySlug.get(desiredSlug) ??
          (normName ? orgByTitleNorm.get(normName) : undefined) ??
          (normShort ? orgByTitleNorm.get(normShort) : undefined);

    if (existing) {
      indexOrg(existing, [localOrg.id, localOrg.slug, localOrg.name, localOrg.shortName]);
      counters.skipped += 1;
      continue;
    }

    try {
      const created = await callCkanWriteAction<CkanOrgRaw>(baseUrl, apiKey, "organization_create", {
        name: desiredSlug,
        title: localOrg.name,
        description: `${localOrg.category} di lingkungan Pemerintah Kabupaten Bulungan.`,
        extras: [
          { key: "email", value: localOrg.email || "" },
          { key: "phone", value: localOrg.phone || "" },
          { key: "category", value: localOrg.category || "" },
          { key: "local_org_id", value: localOrg.id },
        ],
      });
      indexOrg(created, [localOrg.id, localOrg.slug, localOrg.name, localOrg.shortName]);
      counters.created += 1;
    } catch (error) {
      counters.errors += 1;
      warnings.push(`Organisasi "${localOrg.name}" (${desiredSlug}): ${summarizeUpstreamError(error)}`);
    }
  }

  const fallbackOrgId =
    aliasToOrgId.get("dkip-kabupaten-bulungan") ??
    existingOrgs[0]?.id ??
    "";

  const resolveOwnerOrgId = (hints: Array<string | undefined>): string => {
    for (const hint of hints) {
      if (!hint) continue;
      const direct = aliasToOrgId.get(hint.toLowerCase().trim());
      if (direct) return direct;
      const norm = normalizeComparableTitle(hint);
      if (norm && aliasToOrgId.has(norm)) {
        return aliasToOrgId.get(norm)!;
      }
      const slugged = toCkanOrgSlug(hint);
      if (orgBySlug.has(slugged)) {
        return orgBySlug.get(slugged)!.id;
      }
    }
    return fallbackOrgId;
  };

  return { counters, resolveOwnerOrgId };
}

// ─── Full Idempotent Sync Runner ──────────────────────────────────────────────

async function executeFullLocalToCkanSync(): Promise<CkanLocalSyncReport> {
  const startedAtDate = new Date();
  const startedAt = startedAtDate.toISOString();
  const warnings: string[] = [];

  const [store, localNews, localInfografis, localBooks, connection] = await Promise.all([
    loadInternalPortalStore(),
    loadLocalNewsPublications(),
    loadLocalInfografisPublications(),
    loadLocalBookPublications(),
    checkCkanConnectionStatus(),
  ]);

  const realDatasets = store.datasets.filter((dataset) => !isAutomatedTestSlug(dataset.slug));
  const storeNews = (store.publications ?? []).filter(
    (pub) => pub.type === "news" && !isAutomatedTestSlug(pub.slug),
  );
  const storeInfografis = (store.publications ?? []).filter(
    (pub) => pub.type === "infographic" && !isAutomatedTestSlug(pub.slug),
  );
  const storeBooksAndDocs = (store.publications ?? []).filter(
    (pub) =>
      (pub.type === "digital_publication" || pub.type === "regulation" || pub.type === "technical_guide") &&
      !isAutomatedTestSlug(pub.slug),
  );

  const categories = {
    organizations: createEmptyCounters(store.organizations.length),
    datasets: createEmptyCounters(realDatasets.length),
    news: createEmptyCounters(localNews.length + storeNews.length),
    infografis: createEmptyCounters(localInfografis.length + storeInfografis.length),
    books: createEmptyCounters(localBooks.length + storeBooksAndDocs.length),
  };

  if (!connection.configured || !connection.reachable || !connection.apiKeyConfigured) {
    if (!connection.apiKeyConfigured) {
      warnings.push("CKAN_API_KEY belum tersedia di environment server.");
    }
    if (!connection.reachable) {
      warnings.push(
        `Server CKAN (${connection.baseUrl || "belum diatur"}) belum aktif (${connection.error ?? "offline"}). Sinkronisasi otomatis akan berjalan segera setelah CKAN ON.`,
      );
    }
    const finishedAt = new Date().toISOString();
    return {
      ok: false,
      connection,
      startedAt,
      finishedAt,
      durationMs: Date.now() - startedAtDate.getTime(),
      categories,
      warnings,
    };
  }

  const { baseUrl, apiKey } = getCkanEnv();

  // 1. Sync Organizations
  const { counters: orgCounters, resolveOwnerOrgId } = await syncOrganizationsToCkan(
    baseUrl,
    apiKey,
    store.organizations,
    warnings,
  );
  categories.organizations = orgCounters;

  // 2. Snapshot all existing CKAN packages once
  let existingPackages: CkanPackageRaw[] = [];
  try {
    existingPackages = await fetchAllCkanPackagesSnapshot(baseUrl, apiKey);
  } catch (error) {
    warnings.push(`Gagal mengambil snapshot package CKAN: ${summarizeUpstreamError(error)}`);
  }
  const pkgIndex = buildPackageIndex(existingPackages);

  // 3. Sync News (17 public/berita + store.publications news)
  const combinedNews: Array<{
    title: string;
    slug: string;
    description: string;
    content: string;
    status: ContentStatus;
    publishedAt: string;
    year: string;
    imageUrl: string;
    sourceUrl: string;
    ownerOrgId: string;
    localImageAbsolutePath?: string;
  }> = [];

  const seenNewsTitles = new Set<string>();
  for (const item of localNews) {
    const key = normalizeComparableTitle(item.title);
    if (!key || seenNewsTitles.has(key)) continue;
    seenNewsTitles.add(key);
    combinedNews.push({
      title: item.title,
      slug: item.slug,
      description: item.description,
      content: item.content || item.description,
      status: "Published",
      publishedAt: item.publishedAt ?? "2024-01-01T00:00:00.000Z",
      year: item.year ?? "2024",
      imageUrl: item.imageUrl ?? "",
      sourceUrl: item.sourceUrl,
      ownerOrgId: resolveOwnerOrgId([item.preferredCkanOrgSlug, item.organizationId, item.organizationName]),
      localImageAbsolutePath: item.localImageAbsolutePath,
    });
  }

  for (const pub of storeNews) {
    const key = normalizeComparableTitle(pub.title);
    if (!key || seenNewsTitles.has(key)) continue;
    seenNewsTitles.add(key);
    const status = normalizeDatasetStatus(pub.status);
    const publishedAt = pub.publishedAt || pub.createdAt || new Date().toISOString();
    combinedNews.push({
      title: pub.title,
      slug: toCkanSafeSlug("berita", pub.slug || pub.title, 92),
      description: pub.description || pub.title,
      content: pub.content || pub.description || pub.title,
      status,
      publishedAt,
      year: pub.year || publishedAt.slice(0, 4),
      imageUrl: pub.imageUrl || "",
      sourceUrl: pub.fileUrl || "",
      ownerOrgId: resolveOwnerOrgId([pub.organizationId, pub.organizationName]),
    });
  }
  categories.news.totalLocal = combinedNews.length;

  for (const item of combinedNews) {
    try {
      const existing =
        pkgIndex.bySlug.get(item.slug.toLowerCase()) ??
        (item.sourceUrl ? pkgIndex.byTypeAndUrl.get(`news::${normalizeComparableUrl(item.sourceUrl)}`) : undefined) ??
        pkgIndex.byTypeAndTitle.get(`news::${normalizeComparableTitle(item.title)}`);

      const nowIso = new Date().toISOString();
      const desiredExtras: Record<string, string> = {
        content_type: "news",
        status: item.status,
        description: item.description,
        published_at: item.publishedAt,
        image_url: item.imageUrl,
        file_url: item.sourceUrl,
        source_url: item.sourceUrl,
        tahun_data: item.year,
      };
      const isPrivate = item.status !== "Published";

      let syncedPkg: CkanPackageRaw;
      if (existing) {
        const currentExtras = toExtrasMap(existing.extras);
        const needsUpdate =
          currentExtras.content_type !== "news" ||
          (currentExtras.published_at || "").slice(0, 10) !== item.publishedAt.slice(0, 10) ||
          (item.imageUrl && !currentExtras.image_url) ||
          (item.sourceUrl && !currentExtras.source_url) ||
          !currentExtras.description ||
          Boolean(existing.private) !== isPrivate ||
          (item.ownerOrgId && existing.owner_org && existing.owner_org !== item.ownerOrgId);

        if (needsUpdate) {
          const mergedExtras = {
            ...currentExtras,
            ...desiredExtras,
            created_at: currentExtras.created_at || nowIso,
            updated_at: nowIso,
          };
          syncedPkg = await callCkanWriteAction<CkanPackageRaw>(baseUrl, apiKey, "package_update", {
            id: existing.id,
            name: existing.name,
            title: existing.title || item.title,
            notes: existing.notes || item.content,
            owner_org: item.ownerOrgId || existing.owner_org,
            private: isPrivate,
            resources: existing.resources ?? [],
            tags: existing.tags?.length
              ? existing.tags
              : buildSanitizedTags(["berita", "satu-data", "bulungan"]),
            extras: Object.entries(mergedExtras).map(([key, value]) => ({ key, value })),
          });
          registerInPackageIndex(pkgIndex, syncedPkg);
          categories.news.updated += 1;
        } else {
          syncedPkg = existing;
          categories.news.skipped += 1;
        }
      } else {
        const slug = findUniqueAvailableSlug(item.slug, pkgIndex);
        syncedPkg = await callCkanWriteAction<CkanPackageRaw>(baseUrl, apiKey, "package_create", {
          name: slug,
          title: item.title,
          notes: item.content,
          owner_org: item.ownerOrgId,
          private: isPrivate,
          tags: buildSanitizedTags(["berita", "satu-data", "bulungan"]),
          extras: Object.entries({
            ...desiredExtras,
            created_at: nowIso,
            updated_at: nowIso,
          }).map(([key, value]) => ({ key, value })),
        });
        registerInPackageIndex(pkgIndex, syncedPkg);
        categories.news.created += 1;
      }

      if ((syncedPkg.resources ?? []).length === 0 && item.localImageAbsolutePath) {
        try {
          const imgBuf = await readFile(item.localImageAbsolutePath);
          const { mimeType, format } = getImageMimeAndFormat(item.localImageAbsolutePath);
          await uploadLocalFileResourceToCkan({
            baseUrl,
            apiKey,
            packageId: syncedPkg.id,
            name: path.basename(item.localImageAbsolutePath),
            format,
            description: `Gambar berita: ${item.title}`,
            fileBuffer: imgBuf,
            fileName: path.basename(item.localImageAbsolutePath),
            mimeType,
          });
        } catch {
          // Image URL in public/berita still works even if binary attachment is skipped
        }
      }
    } catch (error) {
      categories.news.errors += 1;
      warnings.push(`Berita "${item.title}": ${summarizeUpstreamError(error)}`);
    }
  }

  // 4. Sync Infografis (64 infografis.json + store.publications infographic)
  const combinedInfografis: Array<{
    title: string;
    slug: string;
    description: string;
    status: ContentStatus;
    imageUrl: string;
    postUrl: string;
    publishedAt: string;
    publishedDateText: string;
    year: string;
    ownerOrgId: string;
  }> = [];

  const seenInfoKeys = new Set<string>();
  for (const item of localInfografis) {
    const key = normalizeComparableUrl(item.postUrl) || normalizeComparableTitle(item.title);
    if (!key || seenInfoKeys.has(key)) continue;
    seenInfoKeys.add(key);
    combinedInfografis.push({
      title: item.title,
      slug: item.slug,
      description: item.description,
      status: "Published",
      imageUrl: item.imageUrl ?? "",
      postUrl: item.postUrl,
      publishedAt: item.publishedAt ?? "2025-01-01T00:00:00.000Z",
      publishedDateText: item.publishedDateText,
      year: item.year ?? "2025",
      ownerOrgId: resolveOwnerOrgId([item.preferredCkanOrgSlug, item.organizationId, item.organizationName]),
    });
  }

  for (const pub of storeInfografis) {
    const key = normalizeComparableUrl(pub.fileUrl || pub.imageUrl) || normalizeComparableTitle(pub.title);
    if (!key || seenInfoKeys.has(key)) continue;
    seenInfoKeys.add(key);
    const status = normalizeDatasetStatus(pub.status);
    const publishedAt = pub.publishedAt || pub.createdAt || new Date().toISOString();
    const link = pub.fileUrl || pub.imageUrl || "";
    combinedInfografis.push({
      title: pub.title,
      slug: toCkanSafeSlug("infografis", pub.slug || pub.title, 92),
      description: pub.description || `Infografis Satu Data Bulungan: ${pub.title}`,
      status,
      imageUrl: pub.imageUrl || link,
      postUrl: link,
      publishedAt,
      publishedDateText: publishedAt.slice(0, 10),
      year: pub.year || publishedAt.slice(0, 4),
      ownerOrgId: resolveOwnerOrgId([pub.organizationId, pub.organizationName]),
    });
  }
  categories.infografis.totalLocal = combinedInfografis.length;

  for (const item of combinedInfografis) {
    try {
      const existing =
        pkgIndex.bySlug.get(item.slug.toLowerCase()) ??
        (item.postUrl
          ? pkgIndex.byTypeAndUrl.get(`infografis::${normalizeComparableUrl(item.postUrl)}`)
          : undefined) ??
        pkgIndex.byTypeAndTitle.get(`infografis::${normalizeComparableTitle(item.title)}`);

      const nowIso = new Date().toISOString();
      const desiredExtras: Record<string, string> = {
        content_type: "infografis",
        status: item.status,
        description: item.description,
        image_url: item.imageUrl,
        thumbnail_url: item.imageUrl,
        file_url: item.postUrl,
        post_url: item.postUrl,
        source_url: item.postUrl,
        published_at: item.publishedAt,
        published_date: item.publishedAt,
        published_date_text: item.publishedDateText,
        tahun_data: item.year,
        topik: "Infografis",
      };
      const isPrivate = item.status !== "Published";

      if (existing) {
        const currentExtras = toExtrasMap(existing.extras);
        const needsUpdate =
          currentExtras.content_type !== "infografis" ||
          !currentExtras.image_url ||
          !currentExtras.thumbnail_url ||
          !currentExtras.file_url ||
          !currentExtras.post_url ||
          !currentExtras.published_at ||
          !currentExtras.published_date ||
          Boolean(existing.private) !== isPrivate;

        if (needsUpdate) {
          const mergedExtras = {
            ...currentExtras,
            ...desiredExtras,
            image_url: currentExtras.image_url || item.imageUrl,
            thumbnail_url: currentExtras.thumbnail_url || item.imageUrl,
            file_url: currentExtras.file_url || item.postUrl,
            post_url: currentExtras.post_url || item.postUrl,
            source_url: currentExtras.source_url || item.postUrl,
            published_at: currentExtras.published_at || item.publishedAt,
            published_date: currentExtras.published_date || item.publishedAt,
            created_at: currentExtras.created_at || nowIso,
            updated_at: nowIso,
          };

          const updated = await callCkanWriteAction<CkanPackageRaw>(baseUrl, apiKey, "package_update", {
            id: existing.id,
            name: existing.name,
            title: existing.title || item.title,
            notes: existing.notes || item.description,
            owner_org: existing.owner_org || item.ownerOrgId,
            private: isPrivate,
            resources: existing.resources ?? [],
            tags: existing.tags?.length
              ? existing.tags
              : buildSanitizedTags(["infografis", "diskominfo", "bulungan"]),
            extras: Object.entries(mergedExtras).map(([key, value]) => ({ key, value })),
          });
          registerInPackageIndex(pkgIndex, updated);
          categories.infografis.updated += 1;
        } else {
          categories.infografis.skipped += 1;
        }
      } else {
        const slug = findUniqueAvailableSlug(item.slug, pkgIndex);
        const created = await callCkanWriteAction<CkanPackageRaw>(baseUrl, apiKey, "package_create", {
          name: slug,
          title: item.title,
          notes: item.description,
          owner_org: item.ownerOrgId,
          private: isPrivate,
          tags: buildSanitizedTags(["infografis", "diskominfo", "bulungan"]),
          extras: Object.entries({
            ...desiredExtras,
            created_at: nowIso,
            updated_at: nowIso,
          }).map(([key, value]) => ({ key, value })),
        });
        registerInPackageIndex(pkgIndex, created);
        categories.infografis.created += 1;
      }
    } catch (error) {
      categories.infografis.errors += 1;
      warnings.push(`Infografis "${item.title}": ${summarizeUpstreamError(error)}`);
    }
  }

  // 5. Sync Buku Digital & Dokumen Publikasi (23 Bappeda books + store.publications)
  const combinedBooks: Array<{
    title: string;
    slug: string;
    subtype: string;
    description: string;
    status: ContentStatus;
    fileUrl: string;
    sourceUrl: string;
    imageUrl: string;
    publishedAt: string;
    year: string;
    downloadCount: number;
    regulationNumber?: string;
    ownerOrgId: string;
  }> = [];

  const seenBookTitles = new Set<string>();
  for (const item of localBooks) {
    const key = normalizeComparableTitle(item.title);
    if (!key || seenBookTitles.has(key)) continue;
    seenBookTitles.add(key);
    combinedBooks.push({
      title: item.title,
      slug: item.slug,
      subtype: "digital_publication",
      description: item.description,
      status: "Published",
      fileUrl: item.fileUrl ?? "",
      sourceUrl: item.sourceUrl,
      imageUrl: item.imageUrl ?? "",
      publishedAt: item.publishedAt ?? "2025-01-01T00:00:00.000Z",
      year: item.year ?? "2025",
      downloadCount: item.downloadCount,
      ownerOrgId: resolveOwnerOrgId([item.preferredCkanOrgSlug, item.organizationId, item.organizationName]),
    });
  }

  for (const pub of storeBooksAndDocs) {
    const key = normalizeComparableTitle(pub.title);
    if (!key || seenBookTitles.has(key)) continue;
    seenBookTitles.add(key);
    const status = normalizeDatasetStatus(pub.status);
    const publishedAt = pub.publishedAt || pub.createdAt || new Date().toISOString();
    combinedBooks.push({
      title: pub.title,
      slug: toCkanSafeSlug("buku", pub.slug || pub.title, 92),
      subtype: pub.type,
      description: pub.description || pub.title,
      status,
      fileUrl: pub.fileUrl ?? "",
      sourceUrl: pub.fileUrl ?? "",
      imageUrl: pub.imageUrl ?? "",
      publishedAt,
      year: pub.year || publishedAt.slice(0, 4),
      downloadCount: 0,
      regulationNumber: pub.regulationNumber,
      ownerOrgId: resolveOwnerOrgId([pub.organizationId, pub.organizationName]),
    });
  }
  categories.books.totalLocal = combinedBooks.length;

  for (const item of combinedBooks) {
    try {
      const existing =
        pkgIndex.bySlug.get(item.slug.toLowerCase()) ??
        (item.fileUrl
          ? pkgIndex.byTypeAndUrl.get(`publikasi::${normalizeComparableUrl(item.fileUrl)}`)
          : undefined) ??
        pkgIndex.byTypeAndTitle.get(`publikasi::${normalizeComparableTitle(item.title)}`);

      const nowIso = new Date().toISOString();
      const desiredExtras: Record<string, string> = {
        content_type: "publikasi",
        publication_subtype: item.subtype,
        status: item.status,
        description: item.description,
        file_url: item.fileUrl,
        source_url: item.sourceUrl,
        image_url: item.imageUrl,
        published_at: item.publishedAt,
        tahun_data: item.year,
        download_count: String(item.downloadCount),
        ...(item.regulationNumber ? { regulation_number: item.regulationNumber } : {}),
      };
      const isPrivate = item.status !== "Published";

      let syncedPkg: CkanPackageRaw;
      if (existing) {
        const currentExtras = toExtrasMap(existing.extras);
        const needsUpdate =
          currentExtras.content_type !== "publikasi" ||
          !currentExtras.file_url ||
          !currentExtras.published_at ||
          Boolean(existing.private) !== isPrivate;

        if (needsUpdate) {
          const mergedExtras = {
            ...currentExtras,
            ...desiredExtras,
            created_at: currentExtras.created_at || nowIso,
            updated_at: nowIso,
          };
          syncedPkg = await callCkanWriteAction<CkanPackageRaw>(baseUrl, apiKey, "package_update", {
            id: existing.id,
            name: existing.name,
            title: existing.title || item.title,
            notes: existing.notes || item.description,
            owner_org: existing.owner_org || item.ownerOrgId,
            private: isPrivate,
            resources: existing.resources ?? [],
            tags: existing.tags?.length
              ? existing.tags
              : buildSanitizedTags(["publikasi", "buku-digital", "bappeda", "bulungan"]),
            extras: Object.entries(mergedExtras).map(([key, value]) => ({ key, value })),
          });
          registerInPackageIndex(pkgIndex, syncedPkg);
          categories.books.updated += 1;
        } else {
          syncedPkg = existing;
          categories.books.skipped += 1;
        }
      } else {
        const slug = findUniqueAvailableSlug(item.slug, pkgIndex);
        syncedPkg = await callCkanWriteAction<CkanPackageRaw>(baseUrl, apiKey, "package_create", {
          name: slug,
          title: item.title,
          notes: item.description,
          owner_org: item.ownerOrgId,
          private: isPrivate,
          tags: buildSanitizedTags(["publikasi", "buku-digital", "bappeda", "bulungan"]),
          extras: Object.entries({
            ...desiredExtras,
            created_at: nowIso,
            updated_at: nowIso,
          }).map(([key, value]) => ({ key, value })),
        });
        registerInPackageIndex(pkgIndex, syncedPkg);
        categories.books.created += 1;
      }

      if ((syncedPkg.resources ?? []).length === 0 && item.fileUrl) {
        const localUpload = await readLocalUploadIfPresent(item.fileUrl);
        if (localUpload) {
          await uploadLocalFileResourceToCkan({
            baseUrl,
            apiKey,
            packageId: syncedPkg.id,
            name: item.title,
            format: localUpload.format,
            description: item.description,
            fileBuffer: localUpload.buffer,
            fileName: localUpload.fileName,
            mimeType: localUpload.mimeType,
          }).catch(() => {});
        } else if (/^https?:\/\//i.test(item.fileUrl)) {
          await callCkanWriteAction(baseUrl, apiKey, "resource_create", {
            package_id: syncedPkg.id,
            name: `${item.title} (Dokumen)`,
            url: item.fileUrl,
            format: "PDF",
            description: item.description,
          }).catch(() => {});
        }
      }
    } catch (error) {
      categories.books.errors += 1;
      warnings.push(`Buku Digital "${item.title}": ${summarizeUpstreamError(error)}`);
    }
  }

  // 6. Sync Real Local Datasets (with .xlsx / .csv binary uploads)
  for (const dataset of realDatasets) {
    try {
      const existedBefore = pkgIndex.bySlug.has(dataset.slug.toLowerCase());
      const resolvedOwnerOrgId = resolveOwnerOrgId([dataset.organizationId, dataset.organization]);
      const result = await syncInternalDatasetToCkan(dataset, { resolvedOwnerOrgId });
      if (result.synced) {
        if (existedBefore) {
          categories.datasets.updated += 1;
        } else {
          categories.datasets.created += 1;
        }
      } else {
        categories.datasets.errors += 1;
        warnings.push(`Dataset "${dataset.slug}" tidak berhasil disinkronkan ke CKAN.`);
      }
    } catch (error) {
      categories.datasets.errors += 1;
      warnings.push(`Dataset "${dataset.slug}": ${summarizeUpstreamError(error)}`);
    }
  }

  const totalErrors =
    categories.organizations.errors +
    categories.datasets.errors +
    categories.news.errors +
    categories.infografis.errors +
    categories.books.errors;

  const finishedAt = new Date().toISOString();
  return {
    ok: totalErrors === 0,
    connection,
    startedAt,
    finishedAt,
    durationMs: Date.now() - startedAtDate.getTime(),
    categories,
    warnings,
  };
}

// ─── Public Orchestration API ─────────────────────────────────────────────────

export async function syncAllLocalDataToCkan(options?: {
  force?: boolean;
}): Promise<CkanLocalSyncReport> {
  const state = getRuntimeSyncState();

  if (state.inFlightPromise) {
    return state.inFlightPromise;
  }

  if (!options?.force && state.completed && state.lastReport) {
    return state.lastReport;
  }

  state.lastAttemptAt = Date.now();
  state.inFlightPromise = executeFullLocalToCkanSync()
    .then((report) => {
      state.lastReport = report;
      if (report.connection.reachable && report.connection.apiKeyConfigured && report.ok) {
        state.completed = true;
        state.completedAt = report.finishedAt;
      } else {
        state.completed = false;
      }
      return report;
    })
    .finally(() => {
      state.inFlightPromise = null;
    });

  return state.inFlightPromise;
}

export function ensureLocalDataSyncedToCkan(): void {
  if (process.env.CKAN_DISABLE_AUTO_SYNC === "true") {
    return;
  }

  const { baseUrl, apiKey, dataSourceMode } = getCkanEnv();
  if (dataSourceMode !== "ckan" || !baseUrl || !apiKey) {
    return;
  }

  const state = getRuntimeSyncState();
  if (state.completed || state.inFlightPromise) {
    return;
  }

  if (Date.now() - state.lastAttemptAt < AUTO_SYNC_RETRY_COOLDOWN_MS) {
    return;
  }

  void syncAllLocalDataToCkan().catch((error) => {
    console.warn("[ckan-local-sync] Sinkronisasi latar belakang tertunda:", summarizeUpstreamError(error));
  });
}

export async function getCkanLocalSyncDashboardSummary(): Promise<{
  connection: CkanConnectionStatus;
  inProgress: boolean;
  completed: boolean;
  completedAt: string | null;
  lastReport: CkanLocalSyncReport | null;
  localInventory: {
    organizations: number;
    datasets: number;
    news: number;
    infografis: number;
    books: number;
  };
}> {
  const state = getRuntimeSyncState();
  const [connection, store, localNews, localInfografis, localBooks] = await Promise.all([
    checkCkanConnectionStatus(),
    loadInternalPortalStore(),
    loadLocalNewsPublications(),
    loadLocalInfografisPublications(),
    loadLocalBookPublications(),
  ]);

  const realDatasets = store.datasets.filter((d) => !isAutomatedTestSlug(d.slug));
  const extraNews = (store.publications ?? []).filter(
    (p) => p.type === "news" && !isAutomatedTestSlug(p.slug),
  ).length;
  const extraInfo = (store.publications ?? []).filter(
    (p) => p.type === "infographic" && !isAutomatedTestSlug(p.slug),
  ).length;
  const extraBooks = (store.publications ?? []).filter(
    (p) =>
      (p.type === "digital_publication" || p.type === "regulation" || p.type === "technical_guide") &&
      !isAutomatedTestSlug(p.slug),
  ).length;

  return {
    connection,
    inProgress: Boolean(state.inFlightPromise),
    completed: state.completed,
    completedAt: state.completedAt,
    lastReport: state.lastReport,
    localInventory: {
      organizations: store.organizations.length,
      datasets: realDatasets.length,
      news: localNews.length + extraNews,
      infografis: localInfografis.length + extraInfo,
      books: localBooks.length + extraBooks,
    },
  };
}
