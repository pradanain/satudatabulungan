import { NextResponse } from "next/server";
import { updateInternalPassword } from "@/lib/services/internal-store";
import {
  applyInternalSessionCookie,
  getInternalSessionFromCookieHeader,
} from "@/lib/utils/internal-auth-server";

type PasswordPayload = {
  currentPassword?: string;
  nextPassword?: string;
  confirmPassword?: string;
};

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const session = await getInternalSessionFromCookieHeader(request.headers.get("cookie"));
    if (!session) {
      return NextResponse.json(
        {
          success: false,
          error: "Sesi internal tidak ditemukan.",
        },
        { status: 401 },
      );
    }

    const isForcedChange = Boolean(session.mustChangePassword);
    const payload = (await request.json()) as PasswordPayload;
    const currentPassword = payload.currentPassword?.trim() ?? "";
    const nextPassword = payload.nextPassword?.trim() ?? "";
    const confirmPassword = payload.confirmPassword?.trim() ?? "";

    if ((!isForcedChange && !currentPassword) || !nextPassword || !confirmPassword) {
      return NextResponse.json(
        {
          success: false,
          error: "Semua field kata sandi wajib diisi.",
        },
        { status: 400 },
      );
    }

    if (nextPassword.length < 8) {
      return NextResponse.json(
        {
          success: false,
          error: "Kata sandi baru minimal 8 karakter.",
        },
        { status: 400 },
      );
    }

    const hasUpper = /[A-Z]/.test(nextPassword);
    const hasLower = /[a-z]/.test(nextPassword);
    const hasNumberOrSymbol = /[0-9]/.test(nextPassword) || /[^A-Za-z0-9]/.test(nextPassword);
    if (!hasUpper || !hasLower || !hasNumberOrSymbol) {
      return NextResponse.json(
        {
          success: false,
          error: "Kata sandi baru harus memuat kombinasi huruf besar, huruf kecil, dan angka atau simbol.",
        },
        { status: 400 },
      );
    }

    if (nextPassword !== confirmPassword) {
      return NextResponse.json(
        {
          success: false,
          error: "Konfirmasi kata sandi baru tidak cocok.",
        },
        { status: 400 },
      );
    }

    const { sessionVersion } = await updateInternalPassword(session, currentPassword, nextPassword, {
      skipCurrentPasswordCheck: isForcedChange,
    });

    const updatedSession = {
      ...session,
      mustChangePassword: false,
      sessionVersion,
    };

    const response = NextResponse.json({
      success: true,
      mustChangePassword: false,
    });

    return await applyInternalSessionCookie(response, updatedSession, request);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Gagal memperbarui password.";
    const status = message.includes("sesuai") || message.includes("sama") ? 400 : 500;
    return NextResponse.json(
      {
        success: false,
        error: message,
      },
      { status },
    );
  }
}
