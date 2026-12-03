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
import { resolveCkanOwnerOrgId } from "@/lib/utils/resolve-ckan-owner-org";
import { loadInternalPortalStore } from "@/lib/services/internal-store";
import {
  canManageContentType,
  canWriteContentForOrganization,
  isInternalContentType,
} from "@/lib/utils/internal-content-permissions";

export const dynamic = "force-dynamic";

function normalizeText(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

async function isPublicationOwnedBySessionOrg(
  publicationOrgId: string,
  publicationOrgName: string,
  sessionOrgId: string,
): Promise<boolean> {
  if (publicationOrgId === sessionOrgId) {
    return true;
  }

  const store = await loadInternalPortalStore().catch(() => null);
  if (!store) {
    return false;
  }

  const localOrg = store.organizations.find((org) => org.id === sessionOrgId);
  if (!localOrg) {
    return false;
  }

  const publicationName = normalizeText(publicationOrgName);
  if (!publicationName) {
    return false;
  }

  const localTokens = [
    normalizeText(localOrg.name),
    normalizeText(localOrg.shortName),
    normalizeText(localOrg.slug),
  ].filter(Boolean);

  return localTokens.some((token) => publicationName.includes(token) || token.includes(publicationName));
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

    const title = payload.title?.trim();
    const description = payload.description?.trim();
    const status = payload.status;
    const type = payload.type;
    const organizationId = payload.organizationId;
    const effectiveType = isInternalContentType(type)
      ? type
      : mapCkanTypeToInternal(existing.contentType);
    let effectiveOrganizationId = typeof organizationId === "string" && organizationId
      ? organizationId
      : existing.organizationId;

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
      if (status === "Published") {
        return NextResponse.json({ success: false, error: "Produsen tidak memiliki izin untuk menerbitkan langsung." }, { status: 403 });
      }
    }

    if (!canWriteContentForOrganization(session, effectiveType, effectiveOrganizationId)) {
      return NextResponse.json({ success: false, error: "Anda tidak memiliki izin mengelola konten ini." }, { status: 403 });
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
        content: payload.content,
        fileUrl: payload.fileUrl,
        imageUrl: payload.imageUrl,
        status,
        year: payload.year,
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
