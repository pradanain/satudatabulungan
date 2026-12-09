#!/usr/bin/env node
/**
 * Sinkronisasi penuh & idempoten seluruh data lokal portal Satu Data Bulungan ke CKAN:
 *   1. Organisasi / OPD (81+ OPD dari internal-store / opd-directory.json)
 *   2. Berita (17 berita dari web/public/berita + store.publications)
 *   3. Infografis (64 infografis dari web/infografis.json + store.publications)
 *   4. Buku Digital & Dokumen Publikasi (23 buku dari web/src/data/bappeda-publikasi.json + store.publications)
 *   5. Dataset Sektoral Lokal (beserta unggahan file .xlsx / .csv dari web/public/uploads)
 *
 * Cara menjalankan:
 *   npm run sync:ckan
 *   node scripts/sync-local-to-ckan.mjs --dry-run
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const WEB_DIR = path.resolve(REPO_ROOT, "web");
const DRY_RUN = process.argv.includes("--dry-run");

const TEST_SLUG_PATTERN =
  /^(e2e-dataset-|e2e-buku-digital-|buku-e2e-|xss-|public-filter-|transition-|local-dl-|csv-formula-|smoke-workflow-api-|idor-|pw-test-)/i;

const MONTH_MAP = {
  januari: "01", january: "01", jan: "01",
  februari: "02", february: "02", feb: "02",
  maret: "03", march: "03", mar: "03",
  april: "04", apr: "04",
  mei: "05", may: "05",
  juni: "06", june: "06", jun: "06",
  juli: "07", july: "07", jul: "07",
  agustus: "08", august: "08", aug: "08", agu: "08",
  september: "09", sep: "09", sept: "09",
  oktober: "10", october: "10", oct: "10", okt: "10",
  november: "11", nov: "11",
  desember: "12", december: "12", dec: "12", des: "12",
};

function loadDotEnvIfNeeded(filePath) {
  if (!fs.existsSync(filePath)) return;
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let val = line.slice(eqIndex + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadDotEnvIfNeeded(path.resolve(WEB_DIR, ".env.local"));
loadDotEnvIfNeeded(path.resolve(WEB_DIR, ".env"));
loadDotEnvIfNeeded(path.resolve(REPO_ROOT, ".env"));

const CKAN_BASE_URL = (
  process.env.CKAN_BASE_URL ||
  process.env.NEXT_PUBLIC_CKAN_BASE_URL ||
  "http://localhost:5000"
).replace(/\/+$/, "");
const CKAN_API_KEY = (process.env.CKAN_API_KEY || "").trim();

function normalizeText(text = "") {
  return String(text)
    .replaceAll("\u00e2\u0080\u0093", "-")
    .replaceAll("\u00e2\u0080\u009c", '"')
    .replaceAll("\u00e2\u0080\u009d", '"')
    .replaceAll("\u00e2\u0080\u0099", "'")
    .replaceAll("\u00c2", "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeComparableTitle(value = "") {
  return normalizeText(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function normalizeUrl(value = "") {
  return String(value).trim().toLowerCase().replace(/\/+$/, "");
}

function toCkanSafeSlug(prefix, rawText, maxLen = 92) {
  const p = prefix.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  const b = normalizeText(rawText).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const combined = p ? `${p}-${b || "item"}` : b || "item";
  const sliced = combined.slice(0, maxLen).replace(/-+$/g, "");
  return sliced.length >= 2 ? sliced : `${sliced}-blg`;
}

function toCkanOrgSlug(rawSlug = "") {
  const s = String(rawSlug)
    .toLowerCase()
    .trim()
    .replace(/^opd-/, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 95)
    .replace(/-+$/g, "");
  return s.length >= 2 ? s : `opd-${s || "bulungan"}`;
}

function parseFlexibleDate(raw = "") {
  const s = String(raw || "").trim();
  if (!s) return null;
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const url = s.match(/\/(\d{4})\/(\d{2})\/(\d{2})\//);
  if (url) return `${url[1]}-${url[2]}-${url[3]}`;
  const txt = s.match(/\b(\d{1,2})\s+([a-zA-Z]+)\s+(\d{4})\b/);
  if (txt) {
    const month = MONTH_MAP[txt[2].toLowerCase()];
    if (month) return `${txt[3]}-${month}-${txt[1].padStart(2, "0")}`;
  }
  return null;
}

function loadLocalInventory() {
  const storePath = path.resolve(
    process.env.LOCAL_STORE_DIR || path.resolve(REPO_ROOT, ".local"),
    "internal-portal-store.json",
  );
  const store = fs.existsSync(storePath)
    ? JSON.parse(fs.readFileSync(storePath, "utf8"))
    : { organizations: [], datasets: [], publications: [] };

  let organizations = Array.isArray(store.organizations) ? store.organizations : [];
  if (organizations.length === 0) {
    const opdDirPath = path.resolve(WEB_DIR, "src", "lib", "data", "opd-directory.json");
    if (fs.existsSync(opdDirPath)) {
      const opdEntries = JSON.parse(fs.readFileSync(opdDirPath, "utf8"));
      organizations = opdEntries.map((o) => ({
        id: `opd-${o.slug}`,
        slug: o.slug,
        name: o.name,
        shortName: o.name,
        category: "Perangkat Daerah",
        email: o.email || "",
        phone: o.phone || "",
      }));
    }
  }

  // Berita
  const beritaDir = path.resolve(WEB_DIR, "public", "berita");
  const news = [];
  if (fs.existsSync(beritaDir)) {
    const files = fs.readdirSync(beritaDir);
    for (const file of files.filter((f) => f.endsWith(".txt"))) {
      const base = file.replace(/\.txt$/i, "");
      const raw = fs.readFileSync(path.join(beritaDir, file), "utf8");
      const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (lines.length < 2 || !lines[0].startsWith("http")) continue;
      const sourceUrl = lines[0];
      const title = normalizeText(lines[1]);
      const content = lines.slice(2).map(normalizeText).join("\n\n");
      const plain = lines.slice(2).map(normalizeText).join(" ");
      const description = plain.length > 200 ? `${plain.slice(0, 197).trimEnd()}...` : plain || title;
      const ymd = parseFlexibleDate(sourceUrl) || parseFlexibleDate(raw) || "2024-01-01";
      const img = [".jpg", ".jpeg", ".png", ".webp"]
        .map((ext) => `${base}${ext}`)
        .find((cand) => files.some((f) => f.toLowerCase() === cand.toLowerCase()));
      const preferredOrg = sourceUrl.toLowerCase().includes("bps.go.id")
        ? "bps-kabupaten-bulungan"
        : "dkip-kabupaten-bulungan";
      news.push({
        title,
        slug: toCkanSafeSlug("berita", title),
        description,
        content,
        sourceUrl,
        imageUrl: img ? `/berita/${img}` : "",
        imageAbsPath: img ? path.join(beritaDir, img) : null,
        publishedAt: `${ymd}T00:00:00.000Z`,
        year: ymd.slice(0, 4),
        preferredOrg,
      });
    }
  }

  // Infografis
  const infografisPath = path.resolve(WEB_DIR, "infografis.json");
  const infografis = [];
  if (fs.existsSync(infografisPath)) {
    const entries = JSON.parse(fs.readFileSync(infografisPath, "utf8").replace(/^\uFEFF/, ""));
    const seen = new Set();
    for (const entry of entries) {
      const title = normalizeText(entry.title);
      const key = normalizeUrl(entry.postUrl) || normalizeComparableTitle(title);
      if (!title || !entry.postUrl || !entry.imageUrl || seen.has(key)) continue;
      seen.add(key);
      const ymd = parseFlexibleDate(entry.date) || parseFlexibleDate(entry.imageUrl) || "2025-01-01";
      infografis.push({
        title,
        slug: toCkanSafeSlug("infografis", title),
        description: `Infografis resmi Satu Data Kabupaten Bulungan: ${title}.`,
        postUrl: entry.postUrl.trim(),
        imageUrl: entry.imageUrl.trim(),
        publishedDateText: (entry.date || ymd).trim(),
        publishedAt: `${ymd}T00:00:00.000Z`,
        year: ymd.slice(0, 4),
        preferredOrg: "dkip-kabupaten-bulungan",
      });
    }
  }

  // Buku Digital Bappeda
  const bappedaPath = path.resolve(WEB_DIR, "src", "data", "bappeda-publikasi.json");
  const books = [];
  if (fs.existsSync(bappedaPath)) {
    const entries = JSON.parse(fs.readFileSync(bappedaPath, "utf8"));
    for (const entry of entries) {
      const title = normalizeText(entry.title);
      const ymd = parseFlexibleDate(entry.publishedDate) || "2025-01-01";
      const dl = entry.downloadCount ?? 0;
      books.push({
        title,
        slug: toCkanSafeSlug("buku", title || entry.id),
        description:
          dl > 0
            ? `Dokumen publikasi resmi Bappeda dan Litbang Kabupaten Bulungan (${dl}x diunduh).`
            : "Dokumen publikasi resmi Bappeda dan Litbang Kabupaten Bulungan.",
        fileUrl: entry.viewUrl || entry.downloadUrl,
        sourceUrl: entry.sourcePageUrl || entry.viewUrl,
        downloadCount: dl,
        publishedAt: `${ymd}T00:00:00.000Z`,
        year: ymd.slice(0, 4),
        preferredOrg: "bappeda-litbang-kabupaten-bulungan",
      });
    }
  }

  const datasets = (store.datasets || []).filter((d) => !TEST_SLUG_PATTERN.test(d.slug || ""));

  return { organizations, datasets, news, infografis, books };
}

async function ckanCall(action, payload = {}, method = "POST") {
  const url =
    method === "GET"
      ? `${CKAN_BASE_URL}/api/3/action/${action}`
      : `${CKAN_BASE_URL}/api/3/action/${action}`;
  const res = await fetch(url, {
    method,
    headers: {
      Accept: "application/json",
      ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
      ...(CKAN_API_KEY ? { Authorization: CKAN_API_KEY } : {}),
    },
    body: method === "POST" ? JSON.stringify(payload) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.success) {
    throw new Error(`CKAN ${action} gagal (HTTP ${res.status}): ${JSON.stringify(json?.error || {})}`);
  }
  return json.result;
}

async function uploadBinaryResource(packageId, name, format, description, absPath) {
  const buffer = fs.readFileSync(absPath);
  const ext = path.extname(absPath).toLowerCase();
  const mime =
    ext === ".xlsx"
      ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      : ext === ".pdf"
        ? "application/pdf"
        : ext === ".png"
          ? "image/png"
          : ext === ".webp"
            ? "image/webp"
            : ext === ".jpg" || ext === ".jpeg"
              ? "image/jpeg"
              : "text/csv";
  const form = new FormData();
  form.set("package_id", packageId);
  form.set("name", name);
  form.set("format", format);
  form.set("description", description);
  form.set("upload", new Blob([new Uint8Array(buffer)], { type: mime }), path.basename(absPath));

  const res = await fetch(`${CKAN_BASE_URL}/api/3/action/resource_create`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      Authorization: CKAN_API_KEY,
    },
    body: form,
    signal: AbortSignal.timeout(25_000),
  });
  if (!res.ok) {
    throw new Error(`resource_create gagal (HTTP ${res.status})`);
  }
}

async function main() {
  const inv = loadLocalInventory();
  console.log("=== Inventaris Data Lokal Satu Data Bulungan ===");
  console.log(`Target CKAN        : ${CKAN_BASE_URL}`);
  console.log(`API Key Terpasang  : ${CKAN_API_KEY ? "Ya" : "Tidak"}`);
  console.log(`Organisasi / OPD   : ${inv.organizations.length}`);
  console.log(`Dataset Sektoral   : ${inv.datasets.length}`);
  console.log(`Berita             : ${inv.news.length}`);
  console.log(`Infografis         : ${inv.infografis.length}`);
  console.log(`Buku Digital       : ${inv.books.length}`);

  if (DRY_RUN) {
    console.log("\nMode --dry-run selesai. Tidak ada perubahan dikirim ke CKAN.");
    return;
  }

  if (!CKAN_API_KEY) {
    console.error("\n[ERROR] CKAN_API_KEY belum diatur di web/.env atau environment.");
    process.exitCode = 1;
    return;
  }

  let status;
  try {
    status = await ckanCall("status_show", {}, "GET");
  } catch (err) {
    console.error(
      `\n[OFFLINE] Server CKAN di ${CKAN_BASE_URL} belum menyala (${err.message}).\n` +
        `Begitu CKAN ON, jalankan kembali "npm run sync:ckan" atau buka portal (auto-sync aktif otomatis).`,
    );
    process.exitCode = 1;
    return;
  }

  console.log(`\nTerhubung ke CKAN v${status?.ckan_version || "?"} (${status?.site_title || "CKAN"}). Memulai sinkronisasi...`);

  // 1. Orgs
  const existingOrgs = await ckanCall("organization_list", { all_fields: true, limit: 500 });
  const orgMap = new Map();
  for (const o of existingOrgs) {
    orgMap.set(o.name.toLowerCase(), o.id);
    orgMap.set(normalizeComparableTitle(o.title || o.name), o.id);
  }

  const coreOrgs = [
    { slug: "dkip-kabupaten-bulungan", title: "Dinas Komunikasi, Informatika dan Persandian Kabupaten Bulungan" },
    { slug: "bappeda-litbang-kabupaten-bulungan", title: "Badan Perencanaan Pembangunan Daerah dan Penelitian Pengembangan Kabupaten Bulungan" },
    { slug: "bps-kabupaten-bulungan", title: "Badan Pusat Statistik Kabupaten Bulungan" },
    { slug: "pemerintah-kabupaten-bulungan", title: "Pemerintah Kabupaten Bulungan" },
  ];

  let orgCreated = 0;
  for (const core of coreOrgs) {
    if (!orgMap.has(core.slug)) {
      const created = await ckanCall("organization_create", { name: core.slug, title: core.title });
      orgMap.set(core.slug, created.id);
      orgMap.set(normalizeComparableTitle(core.title), created.id);
      orgCreated++;
    }
  }

  for (const org of inv.organizations) {
    const slug = toCkanOrgSlug(org.slug || org.id);
    const titleKey = normalizeComparableTitle(org.name);
    if (orgMap.has(slug) || orgMap.has(titleKey)) {
      const id = orgMap.get(slug) || orgMap.get(titleKey);
      orgMap.set(org.id.toLowerCase(), id);
      continue;
    }
    try {
      const created = await ckanCall("organization_create", {
        name: slug,
        title: org.name,
        description: `${org.category || "Perangkat Daerah"} Kabupaten Bulungan`,
      });
      orgMap.set(slug, created.id);
      orgMap.set(titleKey, created.id);
      orgMap.set(org.id.toLowerCase(), created.id);
      orgCreated++;
    } catch {
      // Skip duplicate title/slug conflict
    }
  }
  console.log(`- Organisasi: +${orgCreated} dibuat (${existingOrgs.length + orgCreated} aktif di CKAN)`);

  const resolveOrg = (...hints) => {
    for (const h of hints) {
      if (!h) continue;
      const lower = String(h).toLowerCase();
      if (orgMap.has(lower)) return orgMap.get(lower);
      const slug = toCkanOrgSlug(lower);
      if (orgMap.has(slug)) return orgMap.get(slug);
      const norm = normalizeComparableTitle(lower);
      if (orgMap.has(norm)) return orgMap.get(norm);
    }
    return orgMap.get("dkip-kabupaten-bulungan");
  };

  // Snapshot packages
  const allPkgs = [];
  let start = 0;
  while (start < 5000) {
    const page = await ckanCall("package_search", { q: "*:*", rows: 500, start, include_private: true });
    allPkgs.push(...(page.results || []));
    if (!page.results?.length || allPkgs.length >= (page.count || 0)) break;
    start += page.results.length;
  }

  const bySlug = new Map();
  const byTypeTitle = new Map();
  const byTypeUrl = new Map();
  const indexPkg = (pkg) => {
    bySlug.set(pkg.name.toLowerCase(), pkg);
    const ex = Object.fromEntries((pkg.extras || []).map((e) => [e.key, e.value]));
    const ct = (ex.content_type || "dataset").toLowerCase();
    byTypeTitle.set(`${ct}::${normalizeComparableTitle(pkg.title || pkg.name)}`, pkg);
    for (const u of [ex.post_url, ex.source_url, ex.file_url]) {
      if (u) byTypeUrl.set(`${ct}::${normalizeUrl(u)}`, pkg);
    }
  };
  allPkgs.forEach(indexPkg);

  // 2. Berita
  let newsCreated = 0, newsUpdated = 0;
  for (const item of inv.news) {
    const existing =
      bySlug.get(item.slug) ||
      byTypeUrl.get(`news::${normalizeUrl(item.sourceUrl)}`) ||
      byTypeTitle.get(`news::${normalizeComparableTitle(item.title)}`);
    const ownerOrg = resolveOrg(item.preferredOrg);
    const extrasObj = {
      content_type: "news",
      status: "Published",
      description: item.description,
      published_at: item.publishedAt,
      image_url: item.imageUrl,
      file_url: item.sourceUrl,
      source_url: item.sourceUrl,
      tahun_data: item.year,
    };
    let pkg = existing;
    if (existing) {
      const cur = Object.fromEntries((existing.extras || []).map((e) => [e.key, e.value]));
      if ((cur.published_at || "").slice(0, 10) !== item.publishedAt.slice(0, 10) || !cur.image_url || existing.owner_org !== ownerOrg) {
        pkg = await ckanCall("package_update", {
          id: existing.id,
          name: existing.name,
          title: existing.title || item.title,
          notes: existing.notes || item.content,
          owner_org: ownerOrg,
          private: false,
          resources: existing.resources || [],
          extras: Object.entries({ ...cur, ...extrasObj }).map(([key, value]) => ({ key, value })),
        });
        indexPkg(pkg);
        newsUpdated++;
      }
    } else {
      pkg = await ckanCall("package_create", {
        name: item.slug,
        title: item.title,
        notes: item.content,
        owner_org: ownerOrg,
        private: false,
        tags: [{ name: "berita" }, { name: "satu-data" }, { name: "bulungan" }],
        extras: Object.entries(extrasObj).map(([key, value]) => ({ key, value })),
      });
      indexPkg(pkg);
      newsCreated++;
    }
    if ((pkg.resources || []).length === 0 && item.imageAbsPath && fs.existsSync(item.imageAbsPath)) {
      await uploadBinaryResource(pkg.id, path.basename(item.imageAbsPath), "JPG", item.title, item.imageAbsPath).catch(() => {});
    }
  }
  console.log(`- Berita: +${newsCreated} baru, ${newsUpdated} diperbarui`);

  // 3. Infografis
  let infoCreated = 0, infoUpdated = 0;
  for (const item of inv.infografis) {
    const existing =
      bySlug.get(item.slug) ||
      byTypeUrl.get(`infografis::${normalizeUrl(item.postUrl)}`) ||
      byTypeTitle.get(`infografis::${normalizeComparableTitle(item.title)}`);
    const ownerOrg = resolveOrg(item.preferredOrg);
    const extrasObj = {
      content_type: "infografis",
      status: "Published",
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
    if (existing) {
      const cur = Object.fromEntries((existing.extras || []).map((e) => [e.key, e.value]));
      if (!cur.image_url || !cur.file_url || !cur.published_at) {
        const pkg = await ckanCall("package_update", {
          id: existing.id,
          name: existing.name,
          title: existing.title || item.title,
          notes: existing.notes || item.description,
          owner_org: existing.owner_org || ownerOrg,
          private: false,
          resources: existing.resources || [],
          extras: Object.entries({ ...cur, ...extrasObj }).map(([key, value]) => ({ key, value })),
        });
        indexPkg(pkg);
        infoUpdated++;
      }
    } else {
      const pkg = await ckanCall("package_create", {
        name: item.slug,
        title: item.title,
        notes: item.description,
        owner_org: ownerOrg,
        private: false,
        tags: [{ name: "infografis" }, { name: "diskominfo" }, { name: "bulungan" }],
        extras: Object.entries(extrasObj).map(([key, value]) => ({ key, value })),
      });
      indexPkg(pkg);
      infoCreated++;
    }
  }
  console.log(`- Infografis: +${infoCreated} baru, ${infoUpdated} diperbarui`);

  // 4. Buku Digital
  let bookCreated = 0, bookUpdated = 0;
  for (const item of inv.books) {
    const existing =
      bySlug.get(item.slug) ||
      byTypeUrl.get(`publikasi::${normalizeUrl(item.fileUrl)}`) ||
      byTypeTitle.get(`publikasi::${normalizeComparableTitle(item.title)}`);
    const ownerOrg = resolveOrg(item.preferredOrg);
    const extrasObj = {
      content_type: "publikasi",
      publication_subtype: "digital_publication",
      status: "Published",
      description: item.description,
      file_url: item.fileUrl,
      source_url: item.sourceUrl,
      published_at: item.publishedAt,
      tahun_data: item.year,
      download_count: String(item.downloadCount),
    };
    let pkg = existing;
    if (existing) {
      const cur = Object.fromEntries((existing.extras || []).map((e) => [e.key, e.value]));
      if (!cur.file_url || !cur.published_at) {
        pkg = await ckanCall("package_update", {
          id: existing.id,
          name: existing.name,
          title: existing.title || item.title,
          notes: existing.notes || item.description,
          owner_org: existing.owner_org || ownerOrg,
          private: false,
          resources: existing.resources || [],
          extras: Object.entries({ ...cur, ...extrasObj }).map(([key, value]) => ({ key, value })),
        });
        indexPkg(pkg);
        bookUpdated++;
      }
    } else {
      pkg = await ckanCall("package_create", {
        name: item.slug,
        title: item.title,
        notes: item.description,
        owner_org: ownerOrg,
        private: false,
        tags: [{ name: "publikasi" }, { name: "buku-digital" }, { name: "bappeda" }, { name: "bulungan" }],
        extras: Object.entries(extrasObj).map(([key, value]) => ({ key, value })),
      });
      indexPkg(pkg);
      bookCreated++;
    }
    if ((pkg.resources || []).length === 0 && item.fileUrl) {
      await ckanCall("resource_create", {
        package_id: pkg.id,
        name: `${item.title} (PDF)`,
        url: item.fileUrl,
        format: "PDF",
        description: item.description,
      }).catch(() => {});
    }
  }
  console.log(`- Buku Digital: +${bookCreated} baru, ${bookUpdated} diperbarui`);

  // 5. Dataset Sektoral
  let dsCreated = 0, dsUpdated = 0;
  for (const ds of inv.datasets) {
    const existing = bySlug.get(String(ds.slug).toLowerCase());
    const ownerOrg = resolveOrg(ds.organizationId, ds.organization);
    const yearMatch = String(ds.metadata?.period || "").match(/\d{4}/);
    const extras = [
      { key: "content_type", value: "dataset" },
      { key: "status", value: ds.status },
      { key: "topik", value: ds.topic },
      { key: "periode", value: ds.metadata?.period || "2025" },
      { key: "tahun_data", value: yearMatch?.[0] || String(ds.lastUpdated || "2025").slice(0, 4) },
      { key: "frekuensi_pembaruan", value: ds.frequency || "Tahunan" },
      { key: "cakupan_wilayah", value: ds.metadata?.coverage || "Kabupaten Bulungan" },
      { key: "walidata", value: ds.metadata?.walidata || "DKIP Kabupaten Bulungan" },
      { key: "satuan", value: ds.metadata?.unit || "" },
    ];
    let pkg;
    if (existing) {
      pkg = await ckanCall("package_update", {
        id: existing.id,
        name: existing.name,
        title: ds.title,
        notes: ds.description || ds.summary,
        owner_org: ownerOrg,
        private: ds.status !== "Published",
        resources: existing.resources || [],
        extras,
      });
      dsUpdated++;
    } else {
      pkg = await ckanCall("package_create", {
        name: ds.slug,
        title: ds.title,
        notes: ds.description || ds.summary,
        owner_org: ownerOrg,
        private: ds.status !== "Published",
        extras,
      });
      dsCreated++;
    }
    const existingResNames = new Set((pkg.resources || []).map((r) => String(r.name || "").toLowerCase()));
    for (const res of ds.resources || []) {
      if (!res.url?.startsWith("/uploads/") || existingResNames.has(String(res.name || "").toLowerCase())) continue;
      const fileName = res.url.slice("/uploads/".length);
      const absPath = path.resolve(WEB_DIR, "public", "uploads", fileName);
      if (fs.existsSync(absPath)) {
        await uploadBinaryResource(pkg.id, res.name, res.format || "XLSX", res.description || ds.title, absPath);
      }
    }
  }
  console.log(`- Dataset Sektoral: +${dsCreated} baru, ${dsUpdated} diperbarui`);
  console.log("\nSinkronisasi seluruh data lokal ke CKAN selesai dengan sukses.");
}

main().catch((err) => {
  console.error("[FATAL]", err);
  process.exitCode = 1;
});
