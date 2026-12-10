import "server-only";

import { scryptSync, timingSafeEqual } from "node:crypto";
import type { DatasetStatus } from "@/lib/types/dataset";
import type { InternalPermission, InternalRole, InternalSession, InternalPublication, ContentType } from "@/lib/types/internal";
import { hasPermission, normalizeInternalRole, getRolePermissions } from "@/lib/utils/internal-auth";
import { normalizeDatasetStatus } from "@/lib/types/workflow";
import {
  fetchWithTimeout,
  isUpstreamNetworkError,
  summarizeUpstreamError,
} from "@/lib/utils/upstream-error";

export type PortalContentType = "dataset" | "infografis" | "publikasi" | "news" | "accounts";

export type PortalOrganization = {
  id: string;
  slug: string;
  name: string;
  description: string;
  packageCount: number;
  website: string;
  address: string;
  phone: string;
  email: string;
  whatsapp: string;
  facebook: string;
  instagram: string;
  youtube: string;
  tiktok: string;
  twitter: string;
  sourceUrl: string;
};

export type PortalResource = {
  id: string;
  name: string;
  format: string;
  description: string;
  url: string;
  lastModified?: string;
};

export type PortalDataset = {
  id: string;
  slug: string;
  title: string;
  description: string;
  summary: string;
  organizationId: string;
  organizationName: string;
  tags: string[];
  topics: string[];
  year: number;
  period: string;
  frequency: string;
  status: string;
  contentType: PortalContentType;
  metadataModified: string;
  resources: PortalResource[];
  extras: Record<string, string>;
};

export type PortalAccount = {
  id: string;
  username: string;
  name: string;
  email: string;
  phone: string;
  role: InternalRole;
  organizationId: string;
  organizationName: string;
  title: string;
  status: "Aktif" | "Nonaktif";
  permissions: string[];
};

type PortalAccountWithCredential = PortalAccount & {
  passwordHash: string;
};

export type PortalDashboard = {
  visibleDatasetCount: number;
  publishedCount: number;
  reviewQueueCount: number;
  organizationCount: number;
  contentCounts: {
    dataset: number;
    infografis: number;
    publikasi: number;
    news: number;
  };
};

type CkanActionResponse<T> = {
  success: boolean;
  result: T;
  error?: unknown;
};

type CkanExtra = {
  key: string;
  value: string;
};

type CkanOrganizationRaw = {
  id: string;
  name: string;
  title?: string;
  description?: string;
  package_count?: number;
  extras?: CkanExtra[];
};

type CkanTagRaw = {
  name?: string;
  display_name?: string;
};

type CkanGroupRaw = {
  name?: string;
  title?: string;
};

type CkanResourceRaw = {
  id?: string;
  name?: string;
  format?: string;
  description?: string;
  url?: string;
  last_modified?: string;
};

type CkanPackageRaw = {
  id: string;
  name: string;
  title?: string;
  notes?: string;
  metadata_modified?: string;
  private?: boolean;
  owner_org?: string;
  organization?: { id?: string; name?: string; title?: string };
  tags?: CkanTagRaw[];
  groups?: CkanGroupRaw[];
  extras?: CkanExtra[];
  resources?: CkanResourceRaw[];
};

type CkanPackageSearchResult = {
  count: number;
  results: CkanPackageRaw[];
};

const DEFAULT_BASE_URL = "http://localhost:5000";
const ACCOUNTS_PACKAGE_NAME = "portal-akun-role-kabupaten-bulungan";
const DEFAULT_CKAN_UNAVAILABLE_COOLDOWN_MS = 30_000;

function getCkanUnavailableState(): { until: number } {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const globalState = globalThis as any;
  if (!globalState.__ckanPortalApiUnavailableState) {
    globalState.__ckanPortalApiUnavailableState = { until: 0 };
  }
  return globalState.__ckanPortalApiUnavailableState;
}

function getBaseUrl(): string {
  return (
    process.env.CKAN_BASE_URL?.trim() ||
    process.env.NEXT_PUBLIC_CKAN_BASE_URL?.trim() ||
    DEFAULT_BASE_URL
  ).replace(/\/+$/, "");
}

function getServerApiKey(): string {
  return process.env.CKAN_API_KEY?.trim() || "";
}

function getActionEndpoint(action: string): string {
  return `${getBaseUrl()}/api/3/action/${action}`;
}

function getCkanUnavailableCooldownMs(): number {
  const parsed = Number(
    process.env.CKAN_UNAVAILABLE_COOLDOWN_MS ?? DEFAULT_CKAN_UNAVAILABLE_COOLDOWN_MS,
  );
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_CKAN_UNAVAILABLE_COOLDOWN_MS;
  }

  return Math.floor(parsed);
}

function isInUnavailableWindow(): boolean {
  return Date.now() < getCkanUnavailableState().until;
}

function markCkanUnavailable(): void {
  getCkanUnavailableState().until = Date.now() + getCkanUnavailableCooldownMs();
}

function clearCkanUnavailable(): void {
  getCkanUnavailableState().until = 0;
}

function toExtrasMap(extras?: CkanExtra[]): Record<string, string> {
  const pairs = (extras ?? []).map((item) => [item.key, item.value] as const);
  return Object.fromEntries(pairs);
}

function parseJson<T>(value: string | undefined, fallback: T): T {
  if (!value) {
    return fallback;
  }

  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

async function ckanAction<T>(
  action: string,
  payload: Record<string, unknown> | undefined,
  options?: {
    method?: "GET" | "POST";
    requireAuth?: boolean;
    nextRevalidateSeconds?: number;
    bypassUnavailableWindow?: boolean;
  },
): Promise<T> {
  if (isInUnavailableWindow() && !options?.bypassUnavailableWindow) {
    throw new Error("CKAN upstream sementara tidak tersedia.");
  }

  const method = options?.method ?? "POST";
  const endpoint = method === "GET" ? `${getActionEndpoint(action)}?${new URLSearchParams(payload as Record<string, string>).toString()}` : getActionEndpoint(action);
  const headers: Record<string, string> = {
    Accept: "application/json",
  };

  if (method === "POST") {
    headers["Content-Type"] = "application/json";
  }

  const apiKey = getServerApiKey();
  if (apiKey) {
    headers.Authorization = apiKey;
  }

  if (options?.requireAuth && !apiKey) {
    throw new Error("CKAN_API_KEY belum diisi.");
  }

  let response: Response;
  try {
    response = await fetchWithTimeout(endpoint, {
      method,
      headers,
      body: method === "POST" ? JSON.stringify(payload ?? {}) : undefined,
      next: { revalidate: options?.nextRevalidateSeconds ?? 120 },
    });
    clearCkanUnavailable();
  } catch (error) {
    if (isUpstreamNetworkError(error)) {
      markCkanUnavailable();
    }

    const reason = summarizeUpstreamError(error);
    throw new Error(`CKAN request gagal untuk action ${action} (${reason}).`);
  }

  if (!response.ok) {
    throw new Error(`CKAN request gagal (${response.status}) untuk action ${action}.`);
  }

  const data = (await response.json()) as CkanActionResponse<T>;
  if (!data.success) {
    throw new Error(`CKAN action ${action} mengembalikan success=false.`);
  }

  return data.result;
}

function mapOrganization(raw: CkanOrganizationRaw): PortalOrganization {
  const extras = toExtrasMap(raw.extras);
  return {
    id: raw.id,
    slug: raw.name,
    name: raw.title?.trim() || raw.name,
    description: raw.description?.trim() || "",
    packageCount: Number(raw.package_count ?? 0),
    website: extras.website ?? "",
    address: extras.address ?? "",
    phone: extras.phone ?? "",
    email: extras.email ?? "",
    whatsapp: extras.whatsapp ?? "",
    facebook: extras.facebook ?? "",
    instagram: extras.instagram ?? "",
    youtube: extras.youtube ?? "",
    tiktok: extras.tiktok ?? "",
    twitter: extras.twitter ?? "",
    sourceUrl: extras.source_url ?? "",
  };
}

function detectContentType(extras: Record<string, string>): PortalContentType {
  const raw = (extras.content_type || extras.tipe_konten || "dataset").toLowerCase();
  if (raw.includes("news") || raw.includes("berita")) return "news";
  if (raw.includes("infografis")) return "infografis";
  if (raw.includes("publikasi") || raw.includes("buku")) return "publikasi";
  if (raw.includes("account") || raw.includes("akun")) return "accounts";
  return "dataset";
}

function mapDataset(raw: CkanPackageRaw): PortalDataset {
  const extras = toExtrasMap(raw.extras);
  const metadataModified = raw.metadata_modified || new Date().toISOString();
  const contentType = detectContentType(extras);
  const tags = (raw.tags ?? [])
    .map((item) => item.display_name?.trim() || item.name?.trim() || "")
    .filter(Boolean);
  const topicsFromGroups = (raw.groups ?? [])
    .map((item) => item.title?.trim() || item.name?.trim() || "")
    .filter(Boolean);
  const topics = topicsFromGroups.length
    ? topicsFromGroups
    : [extras.topik || extras.topic || "Umum"];
  const year = Number(extras.tahun_data || extras.tahun_terbit || metadataModified.slice(0, 4));

  return {
    id: raw.id,
    slug: raw.name,
    title: raw.title?.trim() || raw.name,
    description: raw.notes?.trim() || "",
    summary: (extras.summary || raw.notes || "").slice(0, 180),
    organizationId: raw.organization?.id || raw.owner_org || "",
    organizationName: raw.organization?.title || raw.organization?.name || "Organisasi tidak diketahui",
    tags,
    topics,
    year: Number.isFinite(year) ? year : Number(metadataModified.slice(0, 4)),
    period: extras.periode || extras.period || `${metadataModified.slice(0, 4)}`,
    frequency: extras.frekuensi_pembaruan || extras.frequency || "Tahunan",
    status: (extras.status || (raw.private ? "Draft" : "Published")).trim(),
    contentType,
    metadataModified,
    resources: (raw.resources ?? []).map((resource, index) => ({
      id: resource.id || `${raw.id}-res-${index + 1}`,
      name: resource.name || `resource-${index + 1}`,
      format: resource.format || "DATA",
      description: resource.description || "",
      url: resource.url || "",
      lastModified: resource.last_modified,
    })),
    extras,
  };
}


const PASSWORD_HASH_PREFIX = "scrypt";

function verifyCkanAccountPassword(storedPassword: string, candidatePassword: string): boolean {
  if (!storedPassword || !candidatePassword) {
    return false;
  }

  if (storedPassword.startsWith(`${PASSWORD_HASH_PREFIX}$`)) {
    const [, salt, expectedHash] = storedPassword.split("$");
    if (!salt || !expectedHash) {
      return false;
    }

    try {
      const expected = Buffer.from(expectedHash, "hex");
      const actual = scryptSync(candidatePassword, salt, expected.length);
      return expected.length === actual.length && timingSafeEqual(expected, actual);
    } catch {
      return false;
    }
  }

  // Plaintext password di CKAN ditolak di production untuk mencegah kebocoran kredensial.
  if (process.env.NODE_ENV === "production") {
    console.error("[ckan-portal-api] Plaintext password di CKAN ditolak pada environment production.");
    return false;
  }

  const expectedBuf = Buffer.from(storedPassword, "utf8");
  const candidateBuf = Buffer.from(candidatePassword, "utf8");
  return expectedBuf.length === candidateBuf.length && timingSafeEqual(expectedBuf, candidateBuf);
}

function mapAccountRow(
  row: Record<string, unknown>,
  organizationsById: Map<string, PortalOrganization>,
): PortalAccountWithCredential {
  const roleRaw = `${row.role ?? "produsen"}`;
  const role: InternalRole = normalizeInternalRole(roleRaw);
  const orgId = `${row.organizationId ?? ""}`;
  const org = organizationsById.get(orgId);

  return {
    id: `${row.id ?? row.username ?? ""}`,
    username: `${row.username ?? ""}`,
    passwordHash: `${row.passwordHash ?? row.password ?? ""}`,
    name: `${row.name ?? ""}`,
    email: `${row.email ?? ""}`,
    phone: `${row.phone ?? ""}`,
    role,
    organizationId: orgId,
    organizationName: org?.name || `${row.organizationName ?? ""}`,
    title: `${row.title ?? ""}`,
    status: `${row.status ?? "Aktif"}` === "Nonaktif" ? "Nonaktif" : "Aktif",
    permissions: Array.isArray(row.permissions)
      ? row.permissions.map((item) => `${item}`)
      : getRolePermissions(role),
  };
}

async function getAccountsPackage(): Promise<CkanPackageRaw | null> {
  const search = await ckanAction<CkanPackageSearchResult>(
    "package_search",
    {
      q: `name:${ACCOUNTS_PACKAGE_NAME}`,
      rows: 1,
      start: 0,
      include_private: true,
    },
    { method: "POST", nextRevalidateSeconds: 30 },
  );

  const found = search.results.find((item) => item.name === ACCOUNTS_PACKAGE_NAME) ?? search.results[0];
  return found ?? null;
}

export async function getOrganizations(): Promise<PortalOrganization[]> {
  try {
    const names = await ckanAction<string[]>(
      "organization_list",
      { all_fields: false },
      { method: "POST", bypassUnavailableWindow: true },
    );

    if (!names || names.length === 0) {
      throw new Error("Daftar organisasi di CKAN kosong");
    }

    const organizations = await Promise.all(
      names.map((name) =>
        ckanAction<CkanOrganizationRaw>(
          "organization_show",
          {
            id: name,
            include_datasets: false,
            include_dataset_count: true,
            include_extras: true,
            include_users: false,
            include_groups: false,
          },
          { method: "POST", bypassUnavailableWindow: true },
        ),
      ),
    );

    return organizations.map(mapOrganization).sort((left, right) => left.name.localeCompare(right.name, "id-ID"));
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Unknown error";
    console.warn(`[ckan-portal-api] Gagal/kosong memuat organisasi dari CKAN, fallback ke internal-store: ${reason}`);
    
    const { loadInternalPortalStore } = await import("./internal-store");
    const store = await loadInternalPortalStore();
    return store.organizations.map((org) => ({
      id: org.id,
      slug: org.slug,
      name: org.name,
      description: "",
      packageCount: 0,
      website: "",
      address: "",
      phone: "",
      email: "",
      whatsapp: "",
      facebook: "",
      instagram: "",
      youtube: "",
      tiktok: "",
      twitter: "",
      sourceUrl: "",
    }));
  }
}

export async function getOrganizationById(id: string): Promise<PortalOrganization | null> {
  if (!id.trim()) {
    return null;
  }

  const raw = await ckanAction<CkanOrganizationRaw>(
    "organization_show",
    {
      id,
      include_datasets: false,
      include_dataset_count: true,
      include_extras: true,
      include_users: false,
      include_groups: false,
    },
    { method: "POST", bypassUnavailableWindow: true },
  ).catch(() => null);

  return raw ? mapOrganization(raw) : null;
}

export async function getDatasets(filters?: { organizationId?: string; topic?: string; contentType?: PortalContentType }): Promise<PortalDataset[]> {
  const search = await ckanAction<CkanPackageSearchResult>(
    "package_search",
    {
      q: "*:*",
      rows: 1000,
      start: 0,
      include_private: true,
    },
    { method: "POST" },
  );

  return search.results
    .map(mapDataset)
    .filter((item) => {
      if (item.contentType === "accounts") return false;
      if (filters?.organizationId && item.organizationId !== filters.organizationId) return false;
      if (filters?.topic && !item.topics.some((topic) => topic.toLowerCase() === filters.topic?.toLowerCase())) return false;
      if (filters?.contentType && item.contentType !== filters.contentType) return false;
      return true;
    })
    .sort((left, right) => right.metadataModified.localeCompare(left.metadataModified));
}

export async function getDatasetById(id: string): Promise<PortalDataset | null> {
  if (!id.trim()) {
    return null;
  }

  const raw = await ckanAction<CkanPackageRaw>("package_show", { id }, { method: "POST" }).catch(() => null);
  return raw ? mapDataset(raw) : null;
}

export async function getDatasetsByOrganization(organizationId: string): Promise<PortalDataset[]> {
  return getDatasets({ organizationId, contentType: "dataset" });
}

export async function getDatasetsByTopic(topic: string): Promise<PortalDataset[]> {
  return getDatasets({ topic, contentType: "dataset" });
}

export async function getInfographics(): Promise<PortalDataset[]> {
  return getDatasets({ contentType: "infografis" });
}

export async function getBooks(): Promise<PortalDataset[]> {
  return getDatasets({ contentType: "publikasi" });
}

async function getAccountsWithCredentials(): Promise<PortalAccountWithCredential[]> {
  const organizations = await getOrganizations();
  const organizationsById = new Map(organizations.map((item) => [item.id, item]));
  const accountsPackage = await getAccountsPackage();

  if (!accountsPackage) {
    return [];
  }

  const extras = toExtrasMap(accountsPackage.extras);
  const accountRows = parseJson<Array<Record<string, unknown>>>(extras.portal_accounts_json, []);

  return accountRows.map((row) => mapAccountRow(row, organizationsById));
}

export async function getAccounts(): Promise<PortalAccount[]> {
  const accounts = await getAccountsWithCredentials();
  return accounts.map(({ passwordHash: _passwordHash, ...publicAccount }) => {
    void _passwordHash;
    return publicAccount;
  });
}

export async function login(username: string, password: string): Promise<InternalSession | null> {
  const normalizedUsername = username.trim().toLowerCase();
  if (!normalizedUsername || !password.trim()) {
    return null;
  }

  const accounts = await getAccountsWithCredentials();
  const account = accounts.find(
    (item) =>
      item.username.toLowerCase() === normalizedUsername &&
      item.status === "Aktif" &&
      verifyCkanAccountPassword(item.passwordHash, password),
  );

  if (!account) {
    return null;
  }

  return {
    userId: account.id,
    username: account.username,
    name: account.name,
    email: account.email,
    title: account.title,
    role: account.role,
    organizationId: account.organizationId,
    organizationName: account.organizationName,
    authSource: "ckan",
  };
}

export async function getCurrentUser(session: InternalSession): Promise<PortalAccount | null> {
  const accounts = await getAccounts();
  return accounts.find((item) => item.id === session.userId) ?? null;
}

export function checkPermission(role: InternalRole, permission: InternalPermission): boolean {
  return hasPermission(role, permission);
}

export async function getDashboard(session: InternalSession): Promise<PortalDashboard> {
  const allPackages = await getDatasets();
  const datasetsOnly = allPackages.filter((item) => item.contentType === "dataset");
  const scoped =
    hasPermission(session, "dataset.view_all")
      ? datasetsOnly
      : datasetsOnly.filter((item) => item.organizationId === session.organizationId);

  const visibleDatasetCount = scoped.length;
  const publishedCount = scoped.filter((item) => item.status.toLowerCase() === "published").length;
  const reviewQueueCount = scoped.filter((item) => {
    const status = item.status.toLowerCase();
    return status === "submitted" || status.includes("revision");
  }).length;

  return {
    visibleDatasetCount,
    publishedCount,
    reviewQueueCount,
    organizationCount: new Set(allPackages.map((item) => item.organizationId)).size,
    contentCounts: {
      dataset: datasetsOnly.length,
      infografis: allPackages.filter((item) => item.contentType === "infografis").length,
      publikasi: allPackages.filter((item) => item.contentType === "publikasi").length,
      news: allPackages.filter((item) => item.contentType === "news").length,
    },
  };
}

type UploadPayload = {
  title: string;
  notes: string;
  ownerOrgId: string;
  tags: string[];
  groups?: string[];
  extras?: Record<string, string>;
  resourceName: string;
  resourceFormat: string;
  resourceDescription: string;
  resourceContent: string;
  resourceFileName: string;
};

async function upsertDataset(payload: UploadPayload, contentType: PortalContentType): Promise<{ id: string; name: string }> {
  const apiKey = getServerApiKey();
  if (!apiKey) {
    throw new Error("CKAN_API_KEY wajib diisi untuk proses upload.");
  }

  const slug = payload.title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 95);

  const extrasArray = Object.entries({
    ...(payload.extras ?? {}),
    content_type: contentType,
  }).map(([key, value]) => ({ key, value }));

  const form = new FormData();
  form.set("name", slug);
  form.set("title", payload.title);
  form.set("notes", payload.notes);
  const isPrivate = (payload.extras?.status ?? "Draft").trim().toLowerCase() !== "published";
  form.set("owner_org", payload.ownerOrgId);
  form.set("private", isPrivate ? "true" : "false");
  form.set("tags", JSON.stringify(payload.tags.map((tag) => ({ name: tag }))));
  form.set("extras", JSON.stringify(extrasArray));

  if (payload.groups?.length) {
    form.set("groups", JSON.stringify(payload.groups.map((name) => ({ name }))));
  }

  form.set("resources", "[]");
  form.set("resource_name", payload.resourceName);
  form.set("resource_format", payload.resourceFormat);
  form.set("resource_description", payload.resourceDescription);
  form.set(
    "upload",
    new Blob([payload.resourceContent], {
      type:
        payload.resourceFormat.toUpperCase() === "JSON"
          ? "application/json"
          : payload.resourceFormat.toUpperCase() === "PDF"
            ? "application/pdf"
            : "text/csv",
    }),
    payload.resourceFileName,
  );

  const createResponse = await fetchWithTimeout(getActionEndpoint("package_create"), {
    method: "POST",
    headers: {
      Authorization: apiKey,
      Accept: "application/json",
    },
    body: form,
  });

  const body = (await createResponse.json()) as CkanActionResponse<CkanPackageRaw>;
  if (!createResponse.ok || !body.success) {
    throw new Error("Gagal upload dataset ke CKAN.");
  }

  return {
    id: body.result.id,
    name: body.result.name,
  };
}

export async function uploadDataset(payload: UploadPayload): Promise<{ id: string; name: string }> {
  return upsertDataset(payload, "dataset");
}

export async function uploadInfographic(payload: UploadPayload): Promise<{ id: string; name: string }> {
  return upsertDataset(payload, "infografis");
}

export async function uploadBook(payload: UploadPayload): Promise<{ id: string; name: string }> {
  return upsertDataset(payload, "publikasi");
}

// ─── Publication CRUD (Berita, Buku Digital, Infografis) ─────────────────────

export type PublicationPayload = {
  title: string;
  description: string;
  content?: string;
  ownerOrgId: string;
  status?: string;
  publishedAt?: string;
  imageUrl?: string;
  fileUrl?: string;
  year?: string;
  sourceUrl?: string;
  tags?: string[];
};

function buildPublicationSlug(title: string, contentType: PortalContentType): string {
  const prefix = contentType === "news" ? "berita" : contentType === "publikasi" ? "buku" : "infografis";
  const base = title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 85);
  return `${prefix}-${base}`;
}

export async function createCkanPublication(
  payload: PublicationPayload,
  contentType: PortalContentType,
): Promise<{ id: string; name: string; slug: string }> {
  const apiKey = getServerApiKey();
  if (!apiKey) {
    throw new Error("CKAN_API_KEY wajib diisi untuk proses upload.");
  }

  const originalSlug = buildPublicationSlug(payload.title, contentType);
  let slug = originalSlug;
  let slugTaken = true;
  let attempts = 0;

  while (slugTaken && attempts < 10) {
    try {
      await ckanAction<CkanPackageRaw>(
        "package_show",
        { id: slug },
        { requireAuth: true, bypassUnavailableWindow: true }
      );
      // If package_show succeeds, the slug is already taken! Append a random suffix.
      attempts++;
      const randomSuffix = Math.random().toString(36).substring(2, 7);
      slug = `${originalSlug}-${randomSuffix}`;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (msg.includes("(404)")) {
        // Safe: 404 indicates slug is available
        slugTaken = false;
      } else {
        // Connection/other errors: throw immediately
        throw err;
      }
    }
  }

  const now = new Date().toISOString();

  const extrasArray = [
    { key: "content_type", value: contentType },
    { key: "status", value: payload.status || "Draft" },
    { key: "description", value: payload.description || "" },
    { key: "published_at", value: payload.publishedAt || now },
    { key: "image_url", value: payload.imageUrl || "" },
    { key: "file_url", value: payload.fileUrl || "" },
    { key: "source_url", value: payload.sourceUrl || "" },
    { key: "tahun_data", value: payload.year || new Date().getFullYear().toString() },
    { key: "created_at", value: now },
    { key: "updated_at", value: now },
  ];

  const tags = (payload.tags?.length ? payload.tags : [contentType, "bulungan"])
    .map((tag) => ({ name: tag.toLowerCase().replace(/[^a-z0-9\- ]/g, "").slice(0, 100) }));

  const isPrivate = (payload.status || "Draft") !== "Published";

  const packageData: Record<string, unknown> = {
    name: slug,
    title: payload.title,
    notes: payload.content || payload.description || "",
    owner_org: payload.ownerOrgId,
    private: isPrivate,
    tags,
    extras: extrasArray,
  };

  const result = await ckanAction<CkanPackageRaw>(
    "package_create",
    packageData,
    { requireAuth: true, bypassUnavailableWindow: true },
  );

  return {
    id: result.id,
    name: result.name,
    slug: result.name,
  };
}

export async function updateCkanPublication(
  slugOrId: string,
  payload: Partial<PublicationPayload> & { slug?: string },
  contentType?: PortalContentType,
): Promise<{ id: string; name: string; slug: string }> {
  const apiKey = getServerApiKey();
  if (!apiKey) {
    throw new Error("CKAN_API_KEY wajib diisi untuk proses update.");
  }

  // Fetch current package first
  const current = await ckanAction<CkanPackageRaw>(
    "package_show",
    { id: slugOrId },
    { requireAuth: true, nextRevalidateSeconds: 0, bypassUnavailableWindow: true },
  );

  const currentExtras = toExtrasMap(current.extras);
  const now = new Date().toISOString();

  // Merge extras — only update fields that are provided
  const mergedExtras: Record<string, string> = {
    ...currentExtras,
    updated_at: now,
  };

  if (contentType) mergedExtras.content_type = contentType;
  if (payload.status !== undefined) mergedExtras.status = payload.status;
  if (payload.description !== undefined) mergedExtras.description = payload.description;
  if (payload.publishedAt !== undefined) mergedExtras.published_at = payload.publishedAt;
  if (payload.imageUrl !== undefined) mergedExtras.image_url = payload.imageUrl;
  if (payload.fileUrl !== undefined) mergedExtras.file_url = payload.fileUrl;
  if (payload.sourceUrl !== undefined) mergedExtras.source_url = payload.sourceUrl;
  if (payload.year !== undefined) mergedExtras.tahun_data = payload.year;

  const extrasArray = Object.entries(mergedExtras).map(([key, value]) => ({ key, value }));
  const isPrivate = (mergedExtras.status || "Draft") !== "Published";

  const packageData: Record<string, unknown> = {
    id: current.id,
    name: current.name,
    title: payload.title ?? current.title,
    notes: payload.content ?? current.notes ?? "",
    owner_org: payload.ownerOrgId ?? current.owner_org,
    private: isPrivate,
    extras: extrasArray,
  };

  if (payload.tags?.length) {
    packageData.tags = payload.tags.map((tag) => ({
      name: tag.toLowerCase().replace(/[^a-z0-9\- ]/g, "").slice(0, 100),
    }));
  }

  const result = await ckanAction<CkanPackageRaw>(
    "package_update",
    packageData,
    { requireAuth: true, bypassUnavailableWindow: true },
  );

  return {
    id: result.id,
    name: result.name,
    slug: result.name,
  };
}

export async function getCkanPublicationBySlug(
  slug: string,
  options?: { fresh?: boolean },
): Promise<PortalDataset | null> {
  if (!slug.trim()) return null;
  try {
    const raw = await ckanAction<CkanPackageRaw>(
      "package_show",
      { id: slug },
      {
        method: "POST",
        nextRevalidateSeconds: options?.fresh ? 0 : 30,
        bypassUnavailableWindow: Boolean(options?.fresh),
      },
    );
    return mapDataset(raw);
  } catch {
    return null;
  }
}

export async function getCkanPublications(
  contentType: PortalContentType,
  filters?: { organizationId?: string; status?: string },
): Promise<PortalDataset[]> {
  const all = await getDatasets({ contentType });
  return all.filter((item) => {
    if (filters?.organizationId && item.organizationId !== filters.organizationId) return false;
    if (filters?.status && item.status.toLowerCase() !== filters.status.toLowerCase()) return false;
    return true;
  });
}

export async function getPublishedNews(): Promise<PortalDataset[]> {
  return getCkanPublications("news", { status: "Published" });
}

export async function getPublishedBooks(): Promise<PortalDataset[]> {
  return getCkanPublications("publikasi", { status: "Published" });
}

export async function getPublishedInfographics(): Promise<PortalDataset[]> {
  return getCkanPublications("infografis", { status: "Published" });
}

export async function uploadNews(payload: PublicationPayload): Promise<{ id: string; name: string; slug: string }> {
  return createCkanPublication(payload, "news");
}

export async function getNews(): Promise<PortalDataset[]> {
  return getDatasets({ contentType: "news" });
}

export function mapPortalDatasetToPublication(dataset: PortalDataset): InternalPublication {
  let type: ContentType = "news";
  if (dataset.contentType === "infografis") {
    type = "infographic";
  } else if (dataset.contentType === "publikasi") {
    const subtype = (dataset.extras.publication_subtype || "").trim();
    if (subtype === "regulation" || subtype === "technical_guide") {
      type = subtype;
    } else {
      type = "digital_publication";
    }
  }

  const publishedAt =
    dataset.extras.published_at ||
    dataset.extras.published_date ||
    dataset.metadataModified;

  return {
    id: dataset.id,
    title: dataset.title,
    slug: dataset.slug,
    type,
    description: dataset.extras.description || dataset.description || "",
    content: dataset.description,
    fileUrl:
      dataset.extras.file_url ||
      dataset.extras.post_url ||
      dataset.extras.source_url ||
      dataset.resources[0]?.url,
    imageUrl: dataset.extras.image_url || dataset.extras.thumbnail_url || dataset.extras.thumbnail,
    organizationId: dataset.organizationId,
    organizationName: dataset.organizationName,
    status: normalizeDatasetStatus(dataset.status) as DatasetStatus,
    visibility: "public",
    publishedAt,
    year: dataset.extras.tahun_data || String(dataset.year),
    regulationNumber: dataset.extras.regulation_number || undefined,
    createdByUserId: dataset.extras.uploaded_by || "system",
    updatedByUserId: dataset.extras.uploaded_by || "system",
    createdAt: dataset.extras.created_at || dataset.metadataModified,
    updatedAt: dataset.extras.updated_at || dataset.metadataModified,
  };
}
