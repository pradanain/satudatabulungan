import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import {
  updateCkanPublication,
  getCkanPublicationBySlug,
  type PortalContentType,
} from "@/lib/services/ckan-portal-api";
import { getInternalSessionFromCookieHeader } from "@/lib/utils/internal-auth-server";
import { hasPermission } from "@/lib/utils/internal-auth";
import type { DatasetStatus } from "@/lib/types/dataset";
import type { ContentType } from "@/lib/types/internal";
import { normalizeDatasetStatus } from "@/lib/types/workflow";
import { resolveCkanOwnerOrgId } from "@/lib/utils/resolve-ckan-owner-org";
import { isSameOrgId, loadInternalPortalStore } from "@/lib/services/internal-store";
import {
  canManageContentType,
  canWriteContentForOrganization,
  isInternalContentType,
} from "@/lib/utils/internal-content-permissions";
import { sanitizeRichContent, sanitizeStoredText } from "@/lib/utils/input-sanitizer";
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

async function isPublicationOwnedBySessionOrg(
  publicationOrgId: string,
  publicationOrgName: string,
  sessionOrgId: string,
): Promise<boolean> {
  if (publicationOrgId === sessionOrgId || isSameOrgId(publicationOrgId, sessionOrgId)) {
    return true;
  }

  const resolvedSessionCkanOrgId = await resolveCkanOwnerOrgId(sessionOrgId).catch(() => "");
  if (resolvedSessionCkanOrgId && publicationOrgId === resolvedSessionCkanOrgId) {
    return true;
  }

  const store = await loadInternalPortalStore().catch(() => null);
  const localOrg = store?.organizations.find((org) => org.id === sessionOrgId);
  if (localOrg) {
    return (
      isSameOrgId(publicationOrgName, localOrg.shortName) ||
      isSameOrgId(publicationOrgName, localOrg.name)
    );
  }

  return false;
}

function mapInternalTypeToCkan(type: string): PortalContentType {
  if (type === "news") return "news";
  if (type === "digital_publication" || type === "regulation" || type === "technical_guide") {
    return "publikasi";
  }
  if (type === "infographic") return "infografis";
  return "dataset";
}

function mapCkanTypeToInternal(type: PortalContentType): ContentType {
  if (type === "news") return "news";
  if (type === "infografis") return "infographic";
  return "digital_publication";
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const session = await getInternalSessionFromCookieHeader(request.headers.get("cookie"));
    if (!session) {
      return NextResponse.json({ success: false, error: "Sesi internal tidak ditemukan." }, { status: 401 });
    }

    const { slug } = await context.params;
    const payload = await request.json();
    const existing = await getCkanPublicationBySlug(slug, { fresh: true });
    if (!existing) {
      return NextResponse.json({ success: false, error: "Konten tidak ditemukan." }, { status: 404 });
    }

    const title = typeof payload.title === "string" ? sanitizeStoredText(payload.title) : undefined;
    const description = typeof payload.description === "string" ? sanitizeStoredText(payload.description) : undefined;
    const content = typeof payload.content === "string" ? sanitizeRichContent(payload.content) : undefined;
    const type = payload.type;
    const organizationId = typeof payload.organizationId === "string" ? payload.organizationId.trim() : "";
    const effectiveType = isInternalContentType(type)
      ? type
      : mapCkanTypeToInternal(existing.contentType);
    let effectiveOrganizationId = organizationId || existing.organizationId;

    const imageCheck = validateOptionalAssetUrl(payload.imageUrl, "imageUrl");
    if (!imageCheck.valid) {
      return NextResponse.json({ success: false, error: imageCheck.error }, { status: 400 });
    }
    const fileCheck = validateOptionalAssetUrl(payload.fileUrl, "fileUrl");
    if (!fileCheck.valid) {
      return NextResponse.json({ success: false, error: fileCheck.error }, { status: 400 });
    }

    let nextStatus: DatasetStatus | undefined;
    if (payload.status !== undefined) {
      const rawStatus = typeof payload.status === "string" ? payload.status.trim() : "";
      if (!rawStatus || !ALLOWED_PUBLICATION_STATUS_INPUTS.has(rawStatus.toLowerCase())) {
        return NextResponse.json({ success: false, error: "Status konten tidak valid." }, { status: 400 });
      }
      nextStatus = normalizeDatasetStatus(rawStatus);
    }

    const canDirectManage = canManageContentType(session, effectiveType);
    const existingStatus = normalizeDatasetStatus(existing.status);
    const isProdusen = session.role === "produsen";

    if (isProdusen) {
      const isOwnedBySessionOrg = await isPublicationOwnedBySessionOrg(
        existing.organizationId,
        existing.organizationName,
        session.organizationId,
      );
      if (!isOwnedBySessionOrg || (organizationId && organizationId !== session.organizationId)) {
        return NextResponse.json({ success: false, error: "Anda tidak memiliki izin mengunggah untuk OPD lain." }, { status: 403 });
      }
      effectiveOrganizationId = session.organizationId;
      if (!["news", "digital_publication", "infographic"].includes(effectiveType)) {
        return NextResponse.json({ success: false, error: "Produsen hanya diizinkan mengunggah Berita, Publikasi Digital, atau Infografis." }, { status: 403 });
      }
    }

    if (!canWriteContentForOrganization(session, effectiveType, effectiveOrganizationId)) {
      return NextResponse.json({ success: false, error: "Anda tidak memiliki izin mengelola konten ini." }, { status: 403 });
    }

    if (!canDirectManage) {
      if (existingStatus !== "Draft" && existingStatus !== "Need Revision") {
        return NextResponse.json(
          { success: false, error: "Konten yang sedang direview atau sudah diterbitkan tidak dapat diubah langsung oleh Produsen." },
          { status: 403 },
        );
      }

      if (nextStatus !== undefined && nextStatus !== "Draft" && nextStatus !== "Submitted") {
        return NextResponse.json(
          { success: false, error: "Produsen hanya dapat menyimpan konten sebagai Draft atau Submitted." },
          { status: 403 },
        );
      }
    }

    const resolvedOwnerOrgId = organizationId
      ? await resolveCkanOwnerOrgId(organizationId)
      : undefined;
    const ckanType = isInternalContentType(type) ? mapInternalTypeToCkan(type) : undefined;
    const result = await updateCkanPublication(
      slug,
      {
        title,
        description,
        content,
        fileUrl: payload.fileUrl !== undefined ? fileCheck.value : undefined,
        imageUrl: payload.imageUrl !== undefined ? imageCheck.value : undefined,
        status: nextStatus,
        year: typeof payload.year === "string" ? sanitizeStoredText(payload.year) : undefined,
        publishedAt: payload.publishedAt || undefined,
        ownerOrgId: resolvedOwnerOrgId,
      },
      ckanType
    );

    return NextResponse.json({
      success: true,
      result,
    });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : "Gagal memperbarui konten." },
      { status: 500 }
    );
  }
}

/**
 * PATCH — Status transition for publications
 * Body: { action: "submit" | "approve" | "revise" | "publish" | "unpublish" }
 */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const session = await getInternalSessionFromCookieHeader(request.headers.get("cookie"));
    if (!session) {
      return NextResponse.json({ success: false, error: "Sesi internal tidak ditemukan." }, { status: 401 });
    }

    const { slug } = await context.params;
    const { action } = await request.json();

    const pub = await getCkanPublicationBySlug(slug, { fresh: true });
    if (!pub) {
      return NextResponse.json({ success: false, error: "Konten tidak ditemukan." }, { status: 404 });
    }

    const isProdusen = session.role === "produsen";
    const canManageAll = hasPermission(session, "content.manage_all");

    // DatasetStatus values: Draft, Submitted, Under Review, Need Revision, Approved, Published, Archived
    let newStatus: DatasetStatus;
    switch (action) {
      case "submit":
        if (!canManageAll && !hasPermission(session, "content.submit")) {
          return NextResponse.json({ success: false, error: "Anda tidak memiliki izin untuk mengajukan konten." }, { status: 403 });
        }
        if (pub.status !== "Draft" && pub.status !== "Need Revision") {
          return NextResponse.json({ success: false, error: `Tidak bisa mengajukan konten dengan status "${pub.status}".` }, { status: 400 });
        }
        if (isProdusen) {
          const isOwnedBySessionOrg = await isPublicationOwnedBySessionOrg(
            pub.organizationId,
            pub.organizationName,
            session.organizationId,
          );
          if (!isOwnedBySessionOrg) {
            return NextResponse.json({ success: false, error: "Anda hanya bisa mengajukan konten milik OPD Anda." }, { status: 403 });
          }
        }
        newStatus = "Submitted";
        break;

      case "approve":
        if (!canManageAll && !canManageContentType(session, mapCkanTypeToInternal(pub.contentType))) {
          return NextResponse.json({ success: false, error: "Anda tidak memiliki izin untuk menyetujui konten." }, { status: 403 });
        }
        if (pub.status !== "Submitted") {
          return NextResponse.json({ success: false, error: `Tidak bisa menyetujui konten dengan status "${pub.status}".` }, { status: 400 });
        }
        newStatus = "Approved";
        break;

      case "revise":
        if (!canManageAll && !canManageContentType(session, mapCkanTypeToInternal(pub.contentType))) {
          return NextResponse.json({ success: false, error: "Anda tidak memiliki izin untuk meminta revisi." }, { status: 403 });
        }
        if (pub.status !== "Submitted") {
          return NextResponse.json({ success: false, error: `Tidak bisa meminta revisi konten dengan status "${pub.status}".` }, { status: 400 });
        }
        newStatus = "Need Revision";
        break;

      case "publish":
        if (!canManageAll && !canManageContentType(session, mapCkanTypeToInternal(pub.contentType))) {
          return NextResponse.json({ success: false, error: "Anda tidak memiliki izin untuk menerbitkan konten." }, { status: 403 });
        }
        if (!["Submitted", "Approved"].includes(pub.status)) {
          return NextResponse.json({ success: false, error: `Tidak bisa menerbitkan konten dengan status "${pub.status}".` }, { status: 400 });
        }
        newStatus = "Published";
        break;

      case "unpublish":
        if (!canManageAll && !canManageContentType(session, mapCkanTypeToInternal(pub.contentType))) {
          return NextResponse.json({ success: false, error: "Anda tidak memiliki izin untuk membatalkan penerbitan." }, { status: 403 });
        }
        newStatus = "Draft";
        break;

      default:
        return NextResponse.json({ success: false, error: `Aksi "${action}" tidak dikenal.` }, { status: 400 });
    }

    const result = await updateCkanPublication(slug, { status: newStatus });

    revalidatePath("/publikasi");
    revalidatePath("/publikasi-buku-digital");
    revalidatePath("/publikasi-berita");
    revalidatePath("/publikasi/infografis");
    revalidatePath("/internal/workflow");
    revalidatePath("/internal/buku-digital");
    revalidatePath("/internal/berita");
    revalidatePath("/internal/infografis");

    return NextResponse.json({
      success: true,
      result,
      message: `Status konten berhasil diubah menjadi "${newStatus}".`,
    });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : "Gagal mengubah status konten." },
      { status: 500 }
    );
  }
}
