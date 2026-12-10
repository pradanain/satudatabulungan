import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, join, parse } from "node:path";
import { getDatasetById } from "@/lib/services/ckan-portal-api";
import { isSameOrgId } from "@/lib/services/internal-store";
import type { ContentType, InternalSession } from "@/lib/types/internal";
import { hasPermission } from "@/lib/utils/internal-auth";
import { getInternalSessionFromCookieHeader } from "@/lib/utils/internal-auth-server";
import {
  canManageContentType,
  canUploadContentFile,
  canUploadDatasetFile,
  isInternalContentType,
} from "@/lib/utils/internal-content-permissions";
import { resolveLocalUploadsDir } from "@/lib/utils/local-store-path";
import { resolveCkanOwnerOrgId } from "@/lib/utils/resolve-ckan-owner-org";

export const dynamic = "force-dynamic";

// Max body size for multipart form upload (Next.js App Router)
export const maxDuration = 60; // seconds

function getCkanBaseUrl(): string {
  return (
    process.env.CKAN_BASE_URL?.trim() ||
    process.env.NEXT_PUBLIC_CKAN_BASE_URL?.trim() ||
    "http://localhost:5000"
  ).replace(/\/+$/, "");
}

function getCkanApiKey(): string {
  return process.env.CKAN_API_KEY?.trim() || "";
}

type UploadCategory = "dataset" | ContentType;

const uploadRules: Record<UploadCategory, { extensions: string[]; maxSize: number; maxSizeLabel: string }> = {
  dataset: {
    extensions: ["csv", "xlsx", "json", "pdf"],
    maxSize: 50 * 1024 * 1024,
    maxSizeLabel: "50 MB",
  },
  news: {
    extensions: ["jpg", "jpeg", "png", "webp", "gif"],
    maxSize: 10 * 1024 * 1024,
    maxSizeLabel: "10 MB",
  },
  infographic: {
    extensions: ["jpg", "jpeg", "png", "webp", "gif"],
    maxSize: 15 * 1024 * 1024,
    maxSizeLabel: "15 MB",
  },
  digital_publication: {
    extensions: ["pdf"],
    maxSize: 50 * 1024 * 1024,
    maxSizeLabel: "50 MB",
  },
  regulation: {
    extensions: ["pdf"],
    maxSize: 25 * 1024 * 1024,
    maxSizeLabel: "25 MB",
  },
  technical_guide: {
    extensions: ["pdf"],
    maxSize: 25 * 1024 * 1024,
    maxSizeLabel: "25 MB",
  },
};

function normalizeUploadCategory(value: string | undefined): UploadCategory | null {
  if (!value) {
    return "dataset";
  }

  const normalized = value.trim().toLowerCase();
  if (normalized === "dataset") {
    return "dataset";
  }

  return isInternalContentType(normalized) ? normalized : null;
}

function canUploadFile(session: InternalSession, category: UploadCategory): boolean {
  if (category === "dataset") {
    return canUploadDatasetFile(session);
  }

  return canUploadContentFile(session, category);
}

function sanitizeUploadFileName(fileName: string, ext: string): string {
  const parsed = parse(basename(fileName));
  const base =
    parsed.name
      .normalize("NFKD")
      .replace(/[^\w.-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 80) || "upload";

  return `${base}-${randomUUID().slice(0, 8)}.${ext}`;
}

function isLikelyAllowedFile(buffer: Buffer, ext: string): boolean {
  if (ext === "pdf") {
    return buffer.subarray(0, 5).toString("utf8") === "%PDF-";
  }

  if (ext === "png") {
    return (
      buffer.length >= 8 &&
      buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    );
  }

  if (ext === "jpg" || ext === "jpeg") {
    return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }

  if (ext === "gif") {
    const signature = buffer.subarray(0, 6).toString("ascii");
    return signature === "GIF87a" || signature === "GIF89a";
  }

  if (ext === "webp") {
    return (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
      buffer.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }

  if (ext === "xlsx") {
    return buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
  }

  if (ext === "json") {
    try {
      JSON.parse(buffer.toString("utf8"));
      return true;
    } catch {
      return false;
    }
  }

  return ext === "csv";
}

export async function POST(request: Request) {
  try {
    const session = await getInternalSessionFromCookieHeader(request.headers.get("cookie"));
    if (!session) {
      return NextResponse.json(
        { success: false, error: "Sesi internal tidak ditemukan." },
        { status: 401 }
      );
    }

    const contentTypeHeader = request.headers.get("content-type") || "";

    let fileName: string;
    let fileBuffer: Buffer;
    let contentType: string | undefined;
    let packageId: string | undefined;

    if (contentTypeHeader.includes("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("file") as File | null;
      contentType = (form.get("contentType") as string | null) ?? undefined;
      packageId = (form.get("packageId") as string | null)?.trim() || undefined;

      if (!file || typeof file === "string") {
        return NextResponse.json(
          { success: false, error: "File wajib disertakan dalam form-data." },
          { status: 400 }
        );
      }

      fileName = file.name;
      const arrayBuffer = await file.arrayBuffer();
      fileBuffer = Buffer.from(arrayBuffer);
    } else {
      const body = await request.json();
      fileName = body.fileName;
      contentType = body.contentType;
      packageId = typeof body.packageId === "string" ? body.packageId.trim() || undefined : undefined;

      if (!fileName || !body.fileContent) {
        return NextResponse.json(
          { success: false, error: "fileName dan fileContent wajib diisi." },
          { status: 400 }
        );
      }

      const cleanBase64 = body.fileContent.includes(",")
        ? body.fileContent.split(",")[1]
        : body.fileContent;
      fileBuffer = Buffer.from(cleanBase64, "base64");
    }

    // ── Validate file type and size ────────────────────────────────────────
    const ext = fileName.split(".").pop()?.toLowerCase();
    const sizeInBytes = fileBuffer.length;

    const uploadCategory = normalizeUploadCategory(contentType);
    if (!uploadCategory) {
      return NextResponse.json(
        { success: false, error: "Kategori unggahan tidak valid." },
        { status: 400 },
      );
    }

    if (!canUploadFile(session, uploadCategory)) {
      return NextResponse.json(
        { success: false, error: "Anda tidak memiliki izin mengunggah berkas untuk konten ini." },
        { status: 403 },
      );
    }

    const rules = uploadRules[uploadCategory];

    if (!ext || !rules.extensions.includes(ext)) {
      return NextResponse.json(
        {
          success: false,
          error: `Format file tidak didukung. Gunakan ${rules.extensions
            .map((item) => item.toUpperCase())
            .join(", ")}.`,
        },
        { status: 400 },
      );
    }

    if (sizeInBytes > rules.maxSize) {
      return NextResponse.json(
        { success: false, error: `Ukuran file terlalu besar. Maksimum ${rules.maxSizeLabel}.` },
        { status: 400 },
      );
    }

    if (!isLikelyAllowedFile(fileBuffer, ext)) {
      return NextResponse.json(
        { success: false, error: "Isi file tidak sesuai dengan format yang diunggah." },
        { status: 400 },
      );
    }

    const safeFileName = sanitizeUploadFileName(fileName, ext);

    // ── Strategy 1: Upload to CKAN resource store when packageId is provided ──
    const apiKey = getCkanApiKey();
    const ckanUrl = getCkanBaseUrl();

    if (packageId) {
      if (!/^[a-zA-Z0-9_-]{2,120}$/.test(packageId)) {
        return NextResponse.json(
          { success: false, error: "Format packageId tidak valid." },
          { status: 400 },
        );
      }

      const canManageTargetCategory =
        uploadCategory === "dataset"
          ? hasPermission(session, "dataset.view_all")
          : canManageContentType(session, uploadCategory);

      if (!canManageTargetCategory) {
        const targetPackage = await getDatasetById(packageId);
        if (!targetPackage) {
          return NextResponse.json(
            { success: false, error: "Paket tujuan tidak ditemukan." },
            { status: 404 },
          );
        }

        const sessionCkanOrgId = await resolveCkanOwnerOrgId(session.organizationId).catch(() => "");
        const isOwnedBySessionOrg =
          targetPackage.organizationId === session.organizationId ||
          (Boolean(sessionCkanOrgId) && targetPackage.organizationId === sessionCkanOrgId) ||
          isSameOrgId(targetPackage.organizationName, session.organizationName);

        if (!isOwnedBySessionOrg) {
          return NextResponse.json(
            { success: false, error: "Anda tidak memiliki izin mengunggah berkas ke paket milik OPD lain." },
            { status: 403 },
          );
        }
      }
    }

    if (apiKey && packageId) {
      try {
        const mimeType = ext === "pdf" ? "application/pdf"
          : ext === "csv" ? "text/csv"
          : ext === "xlsx" ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          : ext === "json" ? "application/json"
          : ext === "png" ? "image/png"
          : ext === "webp" ? "image/webp"
          : ext === "gif" ? "image/gif"
          : "image/jpeg";

        const ckanForm = new FormData();
        ckanForm.set("package_id", packageId);
        ckanForm.set("name", safeFileName);
        ckanForm.set("format", ext.toUpperCase());
        ckanForm.set("upload", new Blob([new Uint8Array(fileBuffer)], { type: mimeType }), safeFileName);

        const controller = new AbortController();
        const timeout = setTimeout(() => {
          controller.abort();
        }, 30_000);

        try {
          const ckanRes = await fetch(
            `${ckanUrl}/api/3/action/resource_create`,
            {
              method: "POST",
              headers: { Authorization: apiKey, Accept: "application/json" },
              body: ckanForm,
              signal: controller.signal,
            }
          );

          if (ckanRes.ok) {
            const ckanData = await ckanRes.json() as { success: boolean; result?: { url?: string } };
            if (ckanData.success && ckanData.result?.url) {
              return NextResponse.json({
                success: true,
                url: ckanData.result.url,
                storage: "ckan",
              });
            }
          } else {
            console.warn(`[upload] CKAN resource_create failed with HTTP ${ckanRes.status}, falling back to local storage.`);
          }
        } finally {
          clearTimeout(timeout);
        }
      } catch (ckanErr) {
        const errStr = ckanErr instanceof Error ? ckanErr.message : String(ckanErr);
        console.warn(`[upload] CKAN resource_create exception (${errStr}), falling back to local storage.`);
      }
    }

    // ── Strategy 2: Fallback — save to local uploads directory ───────────────
    const uploadsDir = resolveLocalUploadsDir();
    await mkdir(uploadsDir, { recursive: true });
    await writeFile(join(uploadsDir, safeFileName), fileBuffer);

    return NextResponse.json({
      success: true,
      url: `/uploads/${safeFileName}`,
      storage: "local",
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Gagal menyimpan berkas.";
    console.error("[upload] Critical upload error:", error);
    return NextResponse.json(
      { success: false, error: msg },
      { status: 500 }
    );
  }
}
