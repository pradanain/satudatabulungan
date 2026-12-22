import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { NextResponse } from "next/server";
import { getDatasetById } from "@/lib/services/ckan-portal-api";
import { getPublicDatasetBySlug } from "@/lib/services/dataset-service";
import { incrementDatasetMetric, loadInternalPortalStore } from "@/lib/services/internal-store";
import { getInternalSessionFromCookieHeader } from "@/lib/utils/internal-auth-server";
import { getCandidateLocalUploadsDirs } from "@/lib/utils/local-store-path";
import { fetchWithTimeout } from "@/lib/utils/upstream-error";

export const dynamic = "force-dynamic";

function getCkanBaseCandidates(): URL[] {
  const rawCandidates = [
    process.env.CKAN_BASE_URL?.trim(),
    process.env.NEXT_PUBLIC_CKAN_BASE_URL?.trim(),
  ].filter(Boolean) as string[];

  const parsed: URL[] = [];
  for (const raw of rawCandidates) {
    try {
      parsed.push(new URL(raw));
    } catch {
      // Ignore malformed env values and continue with other candidates.
    }
  }

  return parsed;
}

function getAllowedUploadHosts(
  requestUrl: URL,
  hostHeader: string | null,
  forwardedHostHeader?: string | null,
): Set<string> {
  const hosts = new Set<string>([requestUrl.host.toLowerCase()]);
  for (const rawHost of [hostHeader, forwardedHostHeader]) {
    if (rawHost?.trim()) {
      hosts.add(rawHost.split(",")[0].trim().toLowerCase());
    }
  }

  for (const candidate of [
    process.env.NEXT_PUBLIC_SITE_URL?.trim(),
    process.env.CKAN_BASE_URL?.trim(),
    process.env.NEXT_PUBLIC_CKAN_BASE_URL?.trim(),
  ]) {
    if (!candidate) continue;
    try {
      hosts.add(new URL(candidate).host.toLowerCase());
    } catch {
      // ignore invalid URL
    }
  }

  return hosts;
}

function decodeOnceStrict(value: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return null;
  }

  if (decoded.includes("%") || decoded.includes("..") || decoded.includes("\\") || decoded.includes("\0")) {
    return null;
  }

  return decoded;
}

function extractSafeUploadFileName(
  rawUrl: string,
  requestUrl: URL,
  hostHeader: string | null,
  forwardedHostHeader?: string | null,
): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }

  let pathname: string;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const allowedHosts = getAllowedUploadHosts(requestUrl, hostHeader, forwardedHostHeader);
      const isLocalLoopback =
        parsed.hostname.toLowerCase() === "localhost" || parsed.hostname === "127.0.0.1";
      if (!allowedHosts.has(parsed.host.toLowerCase()) && !isLocalLoopback) {
        return null;
      }
      pathname = parsed.pathname;
    } catch {
      return null;
    }
  } else {
    const cleanRelative = trimmed.split("?")[0]?.split("#")[0] ?? "";
    pathname = cleanRelative.startsWith("/")
      ? cleanRelative
      : `/${cleanRelative.replace(/^\.?\/+/, "")}`;
  }

  const decoded = decodeOnceStrict(pathname);
  if (!decoded || !/^\/uploads\/[a-zA-Z0-9._-]+$/.test(decoded)) {
    return null;
  }

  return decoded.slice("/uploads/".length);
}

function isAllowedResourcePathname(pathname: string): boolean {
  const decoded = decodeOnceStrict(pathname);
  if (!decoded) {
    return false;
  }

  // Hanya izinkan path unduhan resource CKAN atau penyimpanan berkas yang sah
  return (
    /^\/dataset\/[^/]+\/resource\/[^/]+\/download\/.+/.test(decoded) ||
    decoded.startsWith("/storage/") ||
    decoded.startsWith("/uploads/")
  );
}

function resolveTargetUrls(
  rawUrl: string,
  requestUrl: URL,
  hostHeader: string | null,
  forwardedHostHeader?: string | null,
): { primary: URL; fallback?: URL } | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }

  const bases = getCkanBaseCandidates();
  if (!bases.length) {
    return null;
  }

  const internalBase = bases[0]; // Selalu gunakan URL internal (CKAN_BASE_URL) untuk fetch

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const absolute = new URL(trimmed);
      const allowedHosts = new Set([
        ...bases.map((base) => base.host.toLowerCase()),
        ...getAllowedUploadHosts(requestUrl, hostHeader, forwardedHostHeader),
      ]);
      const host = absolute.host.toLowerCase();
      const hostname = absolute.hostname.toLowerCase();

      // Jika host adalah CKAN (publik/internal), host situs, atau localhost/127.0.0.1
      if (allowedHosts.has(host) || hostname === "localhost" || hostname === "127.0.0.1") {
        if (!isAllowedResourcePathname(absolute.pathname)) {
          return null;
        }

        // Tulis ulang (rewrite) agar fetch ke internalBase untuk menghindari masalah NAT/DNS
        const primary = new URL(absolute.pathname + absolute.search, internalBase);
        return {
          primary,
          fallback: primary.toString() !== absolute.toString() ? absolute : undefined,
        };
      }

      // Tolak URL eksternal selain CKAN/situs
      return null;
    } catch {
      return null;
    }
  }

  const relativePath = trimmed.startsWith("/") ? trimmed : `/${trimmed.replace(/^\.?\/+/, "")}`;
  const resolved = new URL(relativePath, internalBase);
  if (!isAllowedResourcePathname(resolved.pathname)) {
    return null;
  }

  return { primary: resolved };
}

function sanitizeFilename(name: string | null, sourcePath?: string): string {
  const fallback = "dataset-resource";
  const normalized = (name ?? "").trim();
  let safeBase = normalized.replace(/[^a-zA-Z0-9._-]/g, "_") || fallback;

  if (sourcePath) {
    const sourceExt = extname(sourcePath).toLowerCase();
    if (/^\.[a-z0-9]{1,8}$/.test(sourceExt) && !safeBase.toLowerCase().endsWith(sourceExt)) {
      safeBase = `${safeBase}${sourceExt}`;
    }
  }

  return safeBase;
}

function inferMimeType(fileName: string): string {
  const ext = extname(fileName).toLowerCase();
  if (ext === ".csv") return "text/csv; charset=utf-8";
  if (ext === ".xlsx") return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  if (ext === ".pdf") return "application/pdf";
  if (ext === ".json") return "application/json; charset=utf-8";
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  return "application/octet-stream";
}

async function readLocalUploadFile(fileName: string): Promise<Buffer | null> {
  for (const candidateDir of getCandidateLocalUploadsDirs()) {
    const rootDir = resolve(candidateDir);
    const resolvedFile = resolve(rootDir, fileName);
    if (!resolvedFile.startsWith(`${rootDir}${sep}`)) {
      continue;
    }

    try {
      return await readFile(resolvedFile);
    } catch {
      // Try next directory candidate
    }
  }

  return null;
}

async function canPublicDownloadUploadFile(fileName: string): Promise<boolean> {
  const store = await loadInternalPortalStore();
  const suffix = `/uploads/${fileName}`;

  const linkedDatasets = store.datasets.filter((dataset) =>
    dataset.resources.some((resource) => resource.url.trim().endsWith(suffix)),
  );
  if (linkedDatasets.length > 0) {
    return linkedDatasets.some((dataset) => dataset.status === "Published");
  }

  const linkedPublications = (store.publications ?? []).filter(
    (pub) => pub.fileUrl?.trim().endsWith(suffix) || pub.imageUrl?.trim().endsWith(suffix),
  );
  if (linkedPublications.length > 0) {
    return linkedPublications.some((pub) => pub.status === "Published");
  }

  return true;
}

async function canPublicDownloadCkanPathname(pathname: string): Promise<boolean> {
  const match = pathname.match(/^\/dataset\/([^/]+)\/resource\//);
  if (!match?.[1]) {
    return true;
  }

  const pkgIdentifier = match[1];
  const dataset = await getPublicDatasetBySlug(pkgIdentifier, { includePreview: false }).catch(() => null);
  if (dataset) {
    return true;
  }

  const ckanPkg = await getDatasetById(pkgIdentifier).catch(() => null);
  if (!ckanPkg) {
    return true;
  }

  return ckanPkg.status.trim().toLowerCase() === "published";
}

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const rawUrl = requestUrl.searchParams.get("url");
  const rawName = requestUrl.searchParams.get("name");

  if (!rawUrl) {
    return NextResponse.json(
      { success: false, error: "Parameter 'url' wajib diisi." },
      { status: 400 },
    );
  }

  const session = await getInternalSessionFromCookieHeader(request.headers.get("cookie"));
  const hostHeader = request.headers.get("host");
  const forwardedHostHeader = request.headers.get("x-forwarded-host");
  const localUploadFileName = extractSafeUploadFileName(
    rawUrl,
    requestUrl,
    hostHeader,
    forwardedHostHeader,
  );

  if (localUploadFileName) {
    if (!session) {
      const allowed = await canPublicDownloadUploadFile(localUploadFileName);
      if (!allowed) {
        return NextResponse.json(
          { success: false, error: "File tidak tersedia atau belum dipublikasikan." },
          { status: 404 },
        );
      }
    }

    const fileBuffer = await readLocalUploadFile(localUploadFileName);
    if (fileBuffer) {
      const fileName = sanitizeFilename(rawName, localUploadFileName);
      void incrementDatasetMetric({ resourceUrl: `/uploads/${localUploadFileName}` }, "download").catch(() => {});

      return new Response(new Uint8Array(fileBuffer), {
        status: 200,
        headers: {
          "Content-Type": inferMimeType(localUploadFileName),
          "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
          "Content-Length": String(fileBuffer.length),
          "Cache-Control": "no-store",
        },
      });
    }
  }

  const resolvedTargets = resolveTargetUrls(rawUrl, requestUrl, hostHeader, forwardedHostHeader);
  if (!resolvedTargets) {
    return NextResponse.json(
      { success: false, error: "URL resource tidak valid atau tidak diizinkan." },
      { status: 400 },
    );
  }

  const targetUrl = resolvedTargets.primary;

  if (!session) {
    const allowedCkan = await canPublicDownloadCkanPathname(targetUrl.pathname);
    if (!allowedCkan) {
      return NextResponse.json(
        { success: false, error: "File tidak tersedia atau belum dipublikasikan." },
        { status: 404 },
      );
    }
  }

  const fileName = sanitizeFilename(rawName, targetUrl.pathname);
  const fetchHeaders: Record<string, string> = { Accept: "*/*" };
  const ckanApiKey = process.env.CKAN_API_KEY?.trim();
  if (ckanApiKey) {
    fetchHeaders.Authorization = ckanApiKey;
  }

  try {
    const candidates = resolvedTargets.fallback
      ? [resolvedTargets.primary, resolvedTargets.fallback]
      : [resolvedTargets.primary];

    let upstream: Response | null = null;
    for (const candidate of candidates) {
      try {
        const res = await fetchWithTimeout(candidate.toString(), {
          method: "GET",
          headers: fetchHeaders,
          cache: "no-store",
        });
        if (res.ok && res.body) {
          upstream = res;
          break;
        }
        upstream = res;
      } catch {
        // Try next candidate URL
      }
    }

    if (!upstream || !upstream.ok || !upstream.body) {
      return NextResponse.json(
        { success: false, error: "File tidak tersedia di sumber resource." },
        { status: upstream?.status || 404 },
      );
    }

    const slugMatch = targetUrl.pathname.match(/^\/dataset\/([^/]+)\/resource\//);
    if (slugMatch?.[1]) {
      void incrementDatasetMetric({ slug: slugMatch[1] }, "download").catch(() => {});
    }

    const headers = new Headers();
    headers.set("Content-Type", upstream.headers.get("content-type") || "application/octet-stream");
    headers.set("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`);
    const contentLength = upstream.headers.get("content-length");
    if (contentLength) {
      headers.set("Content-Length", contentLength);
    }

    return new Response(upstream.body, {
      status: 200,
      headers,
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Gagal mengunduh file dari sumber.",
      },
      { status: 502 },
    );
  }
}
