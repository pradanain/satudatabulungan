import "server-only";

import { readFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import type { InternalDataset } from "@/lib/types/internal";
import { getCandidateLocalUploadsDirs } from "@/lib/utils/local-store-path";
import { resolveCkanOwnerOrgId } from "@/lib/utils/resolve-ckan-owner-org";
import { fetchWithTimeout } from "@/lib/utils/upstream-error";

type CkanPackageResource = {
  id?: string;
  name?: string;
  url?: string;
};

type CkanPackageShowResult = {
  id: string;
  name: string;
  resources?: CkanPackageResource[];
};

type CkanActionJson<T> = {
  success?: boolean;
  result?: T;
};

function getCkanConfig(): { baseUrl: string; apiKey: string } | null {
  const baseUrl = (
    process.env.CKAN_BASE_URL?.trim() ||
    process.env.NEXT_PUBLIC_CKAN_BASE_URL?.trim() ||
    ""
  ).replace(/\/+$/, "");
  const apiKey = process.env.CKAN_API_KEY?.trim() || "";

  if (!baseUrl || !apiKey) {
    return null;
  }

  return { baseUrl, apiKey };
}

function getMimeTypeForFormat(format: string): string {
  const normalized = format.trim().toUpperCase();
  if (normalized === "JSON") return "application/json";
  if (normalized === "PDF") return "application/pdf";
  if (normalized === "XLSX") return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  return "text/csv";
}

function extractLocalUploadFilename(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }

  let pathname = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      pathname = new URL(trimmed).pathname;
    } catch {
      return null;
    }
  }

  if (!pathname.startsWith("/uploads/")) {
    return null;
  }

  const fileName = pathname.slice("/uploads/".length);
  if (!/^[a-zA-Z0-9._-]+$/.test(fileName)) {
    return null;
  }

  return fileName;
}

async function readLocalUploadBuffer(fileName: string): Promise<Buffer | null> {
  const safeName = basename(fileName);
  for (const dir of getCandidateLocalUploadsDirs()) {
    const targetPath = resolve(dir, safeName);
    if (!targetPath.startsWith(resolve(dir))) {
      continue;
    }

    try {
      return await readFile(targetPath);
    } catch {
      // Try next candidate directory
    }
  }

  return null;
}

export async function syncInternalDatasetToCkan(
  dataset: InternalDataset,
  options?: { resolvedOwnerOrgId?: string },
): Promise<{ synced: boolean; ckanPackageId?: string }> {
  const ckan = getCkanConfig();
  if (!ckan) {
    return { synced: false };
  }

  try {
    const ownerOrgId =
      options?.resolvedOwnerOrgId?.trim() ||
      (await resolveCkanOwnerOrgId(dataset.organizationId).catch(() => ""));
    if (!ownerOrgId) {
      return { synced: false };
    }

    const periodYearMatch = dataset.metadata.period.match(/\d{4}/);
    const tahunData = periodYearMatch?.[0] ?? dataset.lastUpdated.slice(0, 4);
    const tags = dataset.metadata.tags
      .map((tag) => ({
        name: tag
          .toLowerCase()
          .replace(/[^a-z0-9\- ]/g, "")
          .trim()
          .slice(0, 100),
      }))
      .filter((tag) => tag.name.length >= 2);

    const extras = [
      { key: "content_type", value: "dataset" },
      { key: "status", value: dataset.status },
      { key: "topik", value: dataset.topic },
      { key: "periode", value: dataset.metadata.period },
      { key: "tahun_data", value: tahunData },
      { key: "frekuensi_pembaruan", value: dataset.frequency },
      { key: "cakupan_wilayah", value: dataset.metadata.coverage || "Kabupaten Bulungan" },
      { key: "walidata", value: dataset.metadata.walidata || "DKIP Kabupaten Bulungan" },
      { key: "satuan", value: dataset.metadata.unit ?? "" },
      { key: "view_count", value: String(dataset.viewCount ?? 0) },
      { key: "download_count", value: String(dataset.downloadCount ?? 0) },
      { key: "popularity_score", value: String(dataset.popularityScore ?? 0) },
    ];

    const headers: Record<string, string> = {
      Accept: "application/json",
      "Content-Type": "application/json",
      Authorization: ckan.apiKey,
    };

    let existingPkg: CkanPackageShowResult | null = null;
    try {
      const showRes = await fetchWithTimeout(`${ckan.baseUrl}/api/3/action/package_show`, {
        method: "POST",
        headers,
        body: JSON.stringify({ id: dataset.slug }),
        cache: "no-store",
      });
      if (showRes.ok) {
        const showJson = (await showRes.json()) as CkanActionJson<CkanPackageShowResult>;
        if (showJson.success && showJson.result?.id) {
          existingPkg = showJson.result;
        }
      }
    } catch {
      // Proceed to create if lookup fails due to 404
    }

    const packagePayload: Record<string, unknown> = {
      name: dataset.slug,
      title: dataset.title,
      notes: dataset.description || dataset.summary,
      owner_org: ownerOrgId,
      private: dataset.status !== "Published",
      tags,
      extras,
    };

    let syncedPackage: CkanPackageShowResult | null = null;
    if (existingPkg) {
      packagePayload.id = existingPkg.id;
      if (Array.isArray(existingPkg.resources)) {
        packagePayload.resources = existingPkg.resources;
      }

      const updateRes = await fetchWithTimeout(`${ckan.baseUrl}/api/3/action/package_update`, {
        method: "POST",
        headers,
        body: JSON.stringify(packagePayload),
        cache: "no-store",
      });
      if (updateRes.ok) {
        const updateJson = (await updateRes.json()) as CkanActionJson<CkanPackageShowResult>;
        if (updateJson.success && updateJson.result?.id) {
          syncedPackage = updateJson.result;
        }
      }
    } else {
      const createRes = await fetchWithTimeout(`${ckan.baseUrl}/api/3/action/package_create`, {
        method: "POST",
        headers,
        body: JSON.stringify(packagePayload),
        cache: "no-store",
      });
      if (createRes.ok) {
        const createJson = (await createRes.json()) as CkanActionJson<CkanPackageShowResult>;
        if (createJson.success && createJson.result?.id) {
          syncedPackage = createJson.result;
        }
      }
    }

    if (!syncedPackage?.id) {
      return { synced: false };
    }

    if (dataset.status === "Published") {
      const existingResourceNames = new Set(
        (syncedPackage.resources ?? []).map((item) => (item.name ?? "").trim().toLowerCase()),
      );

      for (const resource of dataset.resources) {
        if (resource.format === "API") {
          continue;
        }

        const resourceName = resource.name.trim();
        if (!resourceName || existingResourceNames.has(resourceName.toLowerCase())) {
          continue;
        }

        const localFileName = extractLocalUploadFilename(resource.url);
        if (!localFileName) {
          continue;
        }

        const fileBuffer = await readLocalUploadBuffer(localFileName);
        if (!fileBuffer) {
          continue;
        }

        const ckanForm = new FormData();
        ckanForm.set("package_id", syncedPackage.id);
        ckanForm.set("name", resourceName);
        ckanForm.set("format", resource.format);
        ckanForm.set("description", resource.description || "Resource dataset");
        ckanForm.set(
          "upload",
          new Blob([new Uint8Array(fileBuffer)], { type: getMimeTypeForFormat(resource.format) }),
          localFileName,
        );

        await fetchWithTimeout(`${ckan.baseUrl}/api/3/action/resource_create`, {
          method: "POST",
          headers: {
            Accept: "application/json",
            Authorization: ckan.apiKey,
          },
          body: ckanForm,
          cache: "no-store",
        }).catch(() => {});
      }
    }

    return {
      synced: true,
      ckanPackageId: syncedPackage.id,
    };
  } catch (error) {
    console.warn(`[ckan-dataset-sync] Gagal sinkronisasi dataset "${dataset.slug}" ke CKAN:`, error);
    return { synced: false };
  }
}
