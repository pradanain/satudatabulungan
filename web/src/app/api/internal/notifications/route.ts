import { NextResponse } from "next/server";
import {
  getScopedNotifications,
  loadInternalPortalStore,
  markInternalNotificationsRead,
} from "@/lib/services/internal-store";
import { getInternalSessionFromCookieHeader } from "@/lib/utils/internal-auth-server";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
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

    const store = await loadInternalPortalStore();
    const notifications = getScopedNotifications(store, session);

    return NextResponse.json({
      success: true,
      notifications,
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Gagal mengambil notifikasi.",
      },
      { status: 500 },
    );
  }
}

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

    const body = await request.json();
    const { action, notificationId } = body;

    if (action === "markAllAsRead") {
      await markInternalNotificationsRead(session, { action: "markAllAsRead" });
      return NextResponse.json({ success: true });
    }

    if (action === "markAsRead") {
      if (!notificationId) {
        return NextResponse.json({ success: false, error: "ID notifikasi diperlukan." }, { status: 400 });
      }

      const result = await markInternalNotificationsRead(session, {
        action: "markAsRead",
        notificationId: String(notificationId),
      });
      if (!result.found) {
        return NextResponse.json({ success: false, error: "Notifikasi tidak ditemukan." }, { status: 404 });
      }

      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ success: false, error: "Aksi tidak dikenali." }, { status: 400 });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Gagal memperbarui notifikasi.",
      },
      { status: 500 },
    );
  }
}
