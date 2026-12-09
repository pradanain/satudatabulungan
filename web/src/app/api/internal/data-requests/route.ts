import { NextResponse } from "next/server";
import {
  listPublicDataRequests,
  updatePublicDataRequestStatus,
  type PublicDataRequestStatus,
} from "@/lib/services/data-request-service";
import { sanitizeStoredText } from "@/lib/utils/input-sanitizer";
import { getInternalSessionFromCookieHeader } from "@/lib/utils/internal-auth-server";

export const dynamic = "force-dynamic";

const ALLOWED_ROLES = new Set(["admin", "walidata", "sekretariat"]);
const ALLOWED_STATUSES: PublicDataRequestStatus[] = ["Baru", "Diproses", "Selesai", "Ditolak"];

export async function GET(request: Request) {
  try {
    const session = await getInternalSessionFromCookieHeader(request.headers.get("cookie"));
    if (!session) {
      return NextResponse.json(
        { success: false, error: "Sesi internal tidak ditemukan." },
        { status: 401 },
      );
    }

    if (!ALLOWED_ROLES.has(session.role)) {
      return NextResponse.json(
        { success: false, error: "Anda tidak memiliki izin melihat daftar permintaan data." },
        { status: 403 },
      );
    }

    const result = await listPublicDataRequests();
    return NextResponse.json({ success: true, result });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Gagal memuat permintaan data.",
      },
      { status: 500 },
    );
  }
}

export async function PATCH(request: Request) {
  try {
    const session = await getInternalSessionFromCookieHeader(request.headers.get("cookie"));
    if (!session) {
      return NextResponse.json(
        { success: false, error: "Sesi internal tidak ditemukan." },
        { status: 401 },
      );
    }

    if (!ALLOWED_ROLES.has(session.role)) {
      return NextResponse.json(
        { success: false, error: "Anda tidak memiliki izin memperbarui status permintaan data." },
        { status: 403 },
      );
    }

    const payload = (await request.json()) as {
      ticketId?: string;
      status?: string;
      adminNote?: string;
    };

    const ticketId = typeof payload.ticketId === "string" ? payload.ticketId.trim() : "";
    const status = typeof payload.status === "string" ? payload.status.trim() : "";
    if (!ticketId) {
      return NextResponse.json(
        { success: false, error: "ticketId wajib diisi." },
        { status: 400 },
      );
    }

    if (!ALLOWED_STATUSES.includes(status as PublicDataRequestStatus)) {
      return NextResponse.json(
        { success: false, error: "Status permintaan data tidak valid." },
        { status: 400 },
      );
    }

    const adminNote =
      typeof payload.adminNote === "string"
        ? sanitizeStoredText(payload.adminNote)
        : undefined;

    const updated = await updatePublicDataRequestStatus(
      ticketId,
      { status: status as PublicDataRequestStatus, adminNote },
      session.name,
    );

    if (!updated) {
      return NextResponse.json(
        { success: false, error: "Tiket permintaan data tidak ditemukan." },
        { status: 404 },
      );
    }

    return NextResponse.json({ success: true, result: updated });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Gagal memperbarui permintaan data.",
      },
      { status: 500 },
    );
  }
}
