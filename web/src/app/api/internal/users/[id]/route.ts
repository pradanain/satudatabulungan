import { NextResponse } from "next/server";
import {
  deleteInternalUser,
  updateInternalUser,
  type UpdateInternalUserInput,
} from "@/lib/services/internal-store";
import { hasPermission } from "@/lib/utils/internal-auth";
import { getInternalSessionFromCookieHeader } from "@/lib/utils/internal-auth-server";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const session = await getInternalSessionFromCookieHeader(request.headers.get("cookie"));
    if (!session) {
      return NextResponse.json(
        { success: false, error: "Sesi internal tidak ditemukan." },
        { status: 401 },
      );
    }

    if (!hasPermission(session, "portal.manage_users")) {
      return NextResponse.json(
        { success: false, error: "Anda tidak memiliki izin untuk mengubah akun." },
        { status: 403 },
      );
    }

    const { id } = await context.params;
    const payload = (await request.json()) as UpdateInternalUserInput;
    const updated = await updateInternalUser(session, id, payload);

    return NextResponse.json({ success: true, result: updated });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Gagal memperbarui akun.";
    const status = message.includes("tidak ditemukan")
      ? 404
      : message.includes("izin")
        ? 403
        : message.includes("wajib") ||
            message.includes("minimal") ||
            message.includes("sudah digunakan") ||
            message.includes("tidak dapat")
          ? 400
          : 500;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  try {
    const session = await getInternalSessionFromCookieHeader(request.headers.get("cookie"));
    if (!session) {
      return NextResponse.json(
        { success: false, error: "Sesi internal tidak ditemukan." },
        { status: 401 },
      );
    }

    if (!hasPermission(session, "portal.manage_users")) {
      return NextResponse.json(
        { success: false, error: "Anda tidak memiliki izin untuk menghapus akun." },
        { status: 403 },
      );
    }

    const { id } = await context.params;
    const deleted = await deleteInternalUser(session, id);

    return NextResponse.json({ success: true, result: deleted });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Gagal menghapus akun.";
    const status = message.includes("tidak ditemukan")
      ? 404
      : message.includes("izin")
        ? 403
        : message.includes("tidak dapat")
          ? 400
          : 500;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}
