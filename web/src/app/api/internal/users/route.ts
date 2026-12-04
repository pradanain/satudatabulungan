import { NextResponse } from "next/server";
import {
  createInternalUser,
  listInternalUsers,
  type CreateInternalUserInput,
} from "@/lib/services/internal-store";
import { hasPermission } from "@/lib/utils/internal-auth";
import { getInternalSessionFromCookieHeader } from "@/lib/utils/internal-auth-server";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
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
        { success: false, error: "Anda tidak memiliki izin untuk melihat daftar pengguna." },
        { status: 403 },
      );
    }

    const data = await listInternalUsers();
    return NextResponse.json({ success: true, result: data });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Gagal memuat daftar pengguna.";
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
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
        { success: false, error: "Anda tidak memiliki izin untuk menambah akun." },
        { status: 403 },
      );
    }

    const payload = (await request.json()) as Partial<CreateInternalUserInput>;
    const created = await createInternalUser(session, {
      username: payload.username ?? "",
      password: payload.password ?? "",
      name: payload.name ?? "",
      email: payload.email,
      phone: payload.phone,
      role: payload.role ?? "produsen",
      title: payload.title,
      organizationId: payload.organizationId,
      status: payload.status,
      mustChangePassword: payload.mustChangePassword,
    });

    return NextResponse.json({ success: true, result: created }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Gagal menambahkan akun.";
    const status =
      message.includes("wajib") ||
      message.includes("minimal") ||
      message.includes("sudah digunakan")
        ? 400
        : message.includes("izin")
          ? 403
          : 500;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}
