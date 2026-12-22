import { NextResponse } from "next/server";
import { createCkanPublication, getOrganizations, type PortalContentType } from "@/lib/services/ckan-portal-api";
import { createInternalPublication } from "@/lib/services/internal-store";
import { normalizeDatasetStatus } from "@/lib/types/workflow";
import { sanitizeRichContent, sanitizeStoredText } from "@/lib/utils/input-sanitizer";
import { getInternalSessionFromCookieHeader } from "@/lib/utils/internal-auth-server";
import { resolveCkanOwnerOrgId } from "@/lib/utils/resolve-ckan-owner-org";
import {
  canManageContentType,
  canWriteContentForOrganization,
  isInternalContentType,
} from "@/lib/utils/internal-content-permissions";
import { validateOptionalAssetUrl } from "@/lib/utils/resource-url";

export const dynamic = "force-dynamic";

const ALLOWED_PUBLICATION_STATUS_INPUTS = new Set([
  "draft",
  "submitted",
  "under review",
  "need revision",
  "approved",
  "published",
  "archived",
]);

function mapInternalTypeToCkan(type: string): PortalContentType {
  if (type === "news") return "news";
  if (type === "digital_publication" || type === "regulation" || type === "technical_guide") {
    return "publikasi";
  }
  if (type === "infographic") return "infografis";
  return "dataset";
}

export async function POST(request: Request) {
  try {
    const session = await getInternalSessionFromCookieHeader(request.headers.get("cookie"));
    if (!session) {
      return NextResponse.json({ success: false, error: "Sesi internal tidak ditemukan." }, { status: 401 });
    }

    const payload = await request.json();

    const title = sanitizeStoredText(typeof payload.title === "string" ? payload.title : "");
    const type = payload.type;
    const organizationId = typeof payload.organizationId === "string" ? payload.organizationId.trim() : "";
    const description = sanitizeStoredText(typeof payload.description === "string" ? payload.description : "");
    const content = sanitizeRichContent(typeof payload.content === "string" ? payload.content : "");

    const rawStatus = typeof payload.status === "string" && payload.status.trim()
      ? payload.status.trim()
      : "Draft";
    if (!ALLOWED_PUBLICATION_STATUS_INPUTS.has(rawStatus.toLowerCase())) {
      return NextResponse.json({ success: false, error: "Status konten tidak valid." }, { status: 400 });
    }
    const normalizedStatus = normalizeDatasetStatus(rawStatus);

    if (!title) return NextResponse.json({ success: false, error: "Judul wajib diisi." }, { status: 400 });
    if (!isInternalContentType(type)) return NextResponse.json({ success: false, error: "Jenis konten wajib dipilih." }, { status: 400 });
    if (!organizationId) return NextResponse.json({ success: false, error: "OPD/Sumber wajib dipilih." }, { status: 400 });

    const imageCheck = validateOptionalAssetUrl(payload.imageUrl, "imageUrl");
    if (!imageCheck.valid) {
      return NextResponse.json({ success: false, error: imageCheck.error }, { status: 400 });
    }
    const fileCheck = validateOptionalAssetUrl(payload.fileUrl, "fileUrl");
    if (!fileCheck.valid) {
      return NextResponse.json({ success: false, error: fileCheck.error }, { status: 400 });
    }

    const canDirectManage = canManageContentType(session, type);
    const isProdusen = session.role === "produsen";
    if (isProdusen) {
      if (organizationId !== session.organizationId) {
        return NextResponse.json({ success: false, error: "Anda tidak memiliki izin mengunggah untuk OPD lain." }, { status: 403 });
      }
      if (!["news", "digital_publication", "infographic"].includes(type)) {
        return NextResponse.json({ success: false, error: "Produsen hanya diizinkan mengunggah Berita, Publikasi Digital, atau Infografis." }, { status: 403 });
      }
    }

    if (!canWriteContentForOrganization(session, type, organizationId)) {
      return NextResponse.json({ success: false, error: "Anda tidak memiliki izin mengelola konten ini." }, { status: 403 });
    }

    if (!canDirectManage && normalizedStatus !== "Draft" && normalizedStatus !== "Submitted") {
      return NextResponse.json(
        { success: false, error: "Produsen hanya dapat menyimpan konten sebagai Draft atau Submitted." },
        { status: 403 },
      );
    }

    const yearValue = typeof payload.year === "string" ? sanitizeStoredText(payload.year) : "";
    const publishedAtValue =
      typeof payload.publishedAt === "string" && payload.publishedAt.trim()
        ? sanitizeStoredText(payload.publishedAt.trim())
        : undefined;
    const regulationNumberValue =
      typeof payload.regulationNumber === "string" && payload.regulationNumber.trim()
        ? sanitizeStoredText(payload.regulationNumber.trim())
        : undefined;

    let fallbackOrgCandidate = organizationId;
    try {
      const resolvedOwnerOrgId = await resolveCkanOwnerOrgId(organizationId);
      fallbackOrgCandidate = resolvedOwnerOrgId;
      const ckanType = mapInternalTypeToCkan(type);

      const newPub = await createCkanPublication(
        {
          title,
          description,
          content,
          ownerOrgId: resolvedOwnerOrgId,
          status: normalizedStatus,
          publishedAt: publishedAtValue,
          imageUrl: imageCheck.value,
          fileUrl: fileCheck.value,
          year: yearValue,
        },
        ckanType,
      );

      return NextResponse.json({
        success: true,
        persistedTo: "ckan",
        result: newPub,
      });
    } catch (ckanError) {
      const msg = ckanError instanceof Error ? ckanError.message : "";
      const lowerMsg = msg.toLowerCase();
      console.warn("[PUB_PROCESS: CKAN_ERROR]", ckanError);

      const isCkanOfflineOrMissingOrg =
        lowerMsg.includes("tidak tersedia") ||
        lowerMsg.includes("timeout") ||
        lowerMsg.includes("abort") ||
        lowerMsg.includes("fetch") ||
        lowerMsg.includes("econnrefused") ||
        lowerMsg.includes("enotfound") ||
        lowerMsg.includes("(502)") ||
        lowerMsg.includes("(503)") ||
        lowerMsg.includes("(504)") ||
        msg.includes("tidak terdaftar di CKAN");

      if (!isCkanOfflineOrMissingOrg) {
        throw ckanError;
      }

      // If organizationId is a CKAN UUID, translate it to a slug/name so local-store can match it.
      let localOrgId = organizationId;
      try {
        const ckanOrgs = await getOrganizations();
        const matchedCkanOrg = ckanOrgs.find(
          (org) =>
            org.id === fallbackOrgCandidate ||
            org.id === organizationId ||
            org.slug === organizationId ||
            org.name === organizationId,
        );
        if (matchedCkanOrg) {
          localOrgId = matchedCkanOrg.slug || matchedCkanOrg.name;
        }
      } catch {
        // CKAN is unreachable; fall back to the session org for produsen or the raw ID.
        if (isProdusen && session.organizationId) {
          localOrgId = session.organizationId;
        }
      }

      const localPub = await createInternalPublication(
        {
          title,
          type,
          description,
          content,
          fileUrl: fileCheck.value,
          imageUrl: imageCheck.value,
          organizationId: localOrgId,
          status: normalizedStatus,
          visibility: "public",
          publishedAt: publishedAtValue,
          year: yearValue || undefined,
          regulationNumber: regulationNumberValue,
        },
        session,
      );

      return NextResponse.json({
        success: true,
        persistedTo: "local-store",
        message: "Tersimpan di penyimpanan lokal dan akan otomatis disinkronkan saat CKAN aktif.",
        result: {
          id: localPub.id,
          name: localPub.slug,
          slug: localPub.slug,
        },
      });
    }
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : "Gagal menyimpan konten ke CKAN.";
    console.error(`[PUB_PROCESS: CRITICAL ERROR] Gagal menyimpan konten ke CKAN:`, error);

    // Add more granular error message for timeout or specific CKAN failures
    let userMsg = "Gagal menyimpan konten ke CKAN. Silakan coba lagi.";
    if (errorMsg.toLowerCase().includes("timeout") || errorMsg.toLowerCase().includes("abort")) {
      userMsg = "Waktu koneksi ke server habis (timeout). Silakan periksa koneksi atau coba beberapa saat lagi.";
    } else if (errorMsg.toLowerCase().includes("unauthorized") || errorMsg.toLowerCase().includes("auth")) {
      userMsg = "Gagal autentikasi ke server CKAN. Pastikan API key dikonfigurasi dengan benar.";
    } else if (errorMsg.includes("CKAN")) {
      userMsg = errorMsg;
    } else if (
      errorMsg.includes("Organisasi tidak ditemukan") ||
      errorMsg.includes("Slug/Judul publikasi sudah digunakan")
    ) {
      userMsg = errorMsg;
    }

    return NextResponse.json(
      { success: false, error: userMsg },
      { status: 500 }
    );
  }
}
