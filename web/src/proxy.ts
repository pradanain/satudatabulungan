import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  canAccessNav,
  decodeInternalSession,
  resolveInternalNavKey,
  INTERNAL_SESSION_COOKIE,
} from "@/lib/utils/internal-auth";

const publicInternalPaths = new Set([
  "/internal",
  "/api/internal/auth/login",
  "/api/internal/auth/logout",
]);

function redirectToLogin(request: NextRequest) {
  const url = request.nextUrl.clone();
  url.pathname = "/internal";
  url.search = "";
  return NextResponse.redirect(url);
}

function isInternalApiPath(pathname: string): boolean {
  return pathname === "/api/internal" || pathname.startsWith("/api/internal/");
}

function withSecurityHeaders(response: NextResponse): NextResponse {
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "SAMEORIGIN");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  return response;
}

function isAllowedCsrfOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) {
    return true;
  }

  const rawHost =
    request.headers.get("x-forwarded-host") ??
    request.headers.get("host") ??
    request.nextUrl.host;
  const expectedHost = rawHost.split(",")[0]?.trim().toLowerCase();
  if (!expectedHost) {
    return false;
  }

  try {
    return new URL(origin).host.toLowerCase() === expectedHost;
  } catch {
    return false;
  }
}

function buildApiAuthError(status: 401 | 403): NextResponse {
  return withSecurityHeaders(
    NextResponse.json(
      {
        success: false,
        error: status === 401 ? "Sesi internal tidak ditemukan." : "Anda tidak memiliki akses ke endpoint ini.",
      },
      { status },
    ),
  );
}

export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const isInternalApi = isInternalApiPath(pathname);

  if (
    isInternalApi &&
    !["GET", "HEAD", "OPTIONS"].includes(request.method.toUpperCase()) &&
    !isAllowedCsrfOrigin(request)
  ) {
    return withSecurityHeaders(
      NextResponse.json(
        {
          success: false,
          error: "Origin permintaan tidak diizinkan.",
        },
        { status: 403 },
      ),
    );
  }

  if (publicInternalPaths.has(pathname)) {
    return withSecurityHeaders(NextResponse.next());
  }

  const session = await decodeInternalSession(request.cookies.get(INTERNAL_SESSION_COOKIE)?.value);
  const navKey = resolveInternalNavKey(pathname);

  if (!session) {
    if (isInternalApi) {
      return buildApiAuthError(401);
    }

    return withSecurityHeaders(redirectToLogin(request));
  }

  if (session.mustChangePassword) {
    const allowedWhileForceChange =
      pathname === "/internal/profile" ||
      pathname === "/api/internal/profile/password" ||
      pathname === "/api/internal/auth/logout";

    if (!allowedWhileForceChange) {
      if (isInternalApi) {
        return withSecurityHeaders(
          NextResponse.json(
            {
              success: false,
              error: "Anda wajib mengganti password default terlebih dahulu.",
              errorCode: "PASSWORD_CHANGE_REQUIRED",
            },
            { status: 403 },
          ),
        );
      }

      const url = request.nextUrl.clone();
      url.pathname = "/internal/profile";
      url.search = "?forcePasswordChange=1";
      return withSecurityHeaders(NextResponse.redirect(url));
    }
  }

  if (navKey && !canAccessNav(session.role, navKey)) {
    if (isInternalApi) {
      return buildApiAuthError(403);
    }

    const url = request.nextUrl.clone();
    url.pathname = "/internal/dashboard";
    url.search = "";
    return withSecurityHeaders(NextResponse.redirect(url));
  }

  return withSecurityHeaders(NextResponse.next());
}

export const config = {
  matcher: ["/internal/:path*", "/api/internal/:path*"],
};
