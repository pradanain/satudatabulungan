import { NextResponse } from "next/server";
import {
  getCkanLocalSyncDashboardSummary,
  syncAllLocalDataToCkan,
} from "@/lib/services/ckan-local-sync-service";
import { hasPermission } from "@/lib/utils/internal-auth";
import { getInternalSessionFromCookieHeader } from "@/lib/utils/internal-auth-server";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await getInternalSessionFromCookieHeader(request.headers.get("cookie"));
  if (!session) {
    return NextResponse.json(
      { success: false, error: "Sesi internal tidak ditemukan." },
      { status: 401 },
    );
  }

  if (!hasPermission(session, "portal.manage_integrations")) {
    return NextResponse.json(
      { success: false, error: "Anda tidak memiliki izin melihat status integrasi CKAN." },
      { status: 403 },
    );
  }

  const summary = await getCkanLocalSyncDashboardSummary();
  return NextResponse.json({
    success: true,
    result: summary,
  });
}

export async function POST(request: Request) {
  const session = await getInternalSessionFromCookieHeader(request.headers.get("cookie"));
  if (!session) {
    return NextResponse.json(
      { success: false, error: "Sesi internal tidak ditemukan." },
      { status: 401 },
    );
  }

  if (!hasPermission(session, "portal.manage_integrations")) {
    return NextResponse.json(
      { success: false, error: "Hanya Admin atau Walidata yang dapat menjalankan sinkronisasi CKAN." },
      { status: 403 },
    );
  }

  const report = await syncAllLocalDataToCkan({ force: true });
  return NextResponse.json(
    {
      success: report.ok,
      result: report,
      error: report.ok
        ? undefined
        : report.warnings[0] || "Sinkronisasi belum sepenuhnya berhasil.",
    },
    { status: report.connection.reachable ? 200 : 503 },
  );
}
