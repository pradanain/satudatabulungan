import { NextResponse } from "next/server";
import { login } from "@/lib/services/ckan-portal-api";
import { authenticateInternalUser } from "@/lib/services/internal-store";
import { applyInternalSessionCookie } from "@/lib/utils/internal-auth-server";
import { BoundedRateLimiter, extractClientIp } from "@/lib/utils/rate-limit";

type LoginPayload = {
  username?: string;
  password?: string;
};

const loginFailureLimiter = new BoundedRateLimiter({
  windowMs: 10 * 60 * 1000,
  maxRequests: 10,
  maxEntries: 2000,
});

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const payload = (await request.json()) as LoginPayload;
    const username = payload.username?.trim() ?? "";
    const password = payload.password?.trim() ?? "";

    if (!username || !password) {
      return NextResponse.json(
        {
          success: false,
          error: "Username dan password wajib diisi.",
        },
        { status: 400 },
      );
    }

    const rateLimitKey = `${extractClientIp(request)}:${username.toLowerCase()}`;
    const rateLimitState = loginFailureLimiter.peek(rateLimitKey);
    if (rateLimitState.limited) {
      return NextResponse.json(
        {
          success: false,
          error: "Terlalu banyak percobaan login gagal. Silakan coba lagi beberapa saat lagi.",
          errorCode: "RATE_LIMITED",
        },
        {
          status: 429,
          headers: {
            "Retry-After": String(rateLimitState.retryAfterSec ?? 60),
          },
        },
      );
    }

    const localSession = await authenticateInternalUser(username, password);
    let ckanSession = null;
    let ckanUnavailable = false;

    if (!localSession) {
      try {
        ckanSession = await login(username, password);
      } catch (error) {
        ckanUnavailable = true;
        const reason = error instanceof Error ? error.message : "Unknown CKAN auth error.";
        console.warn(`[auth] CKAN login unavailable. reason=${reason}`);
      }
    }

    const session = localSession ?? ckanSession;

    if (!session) {
      loginFailureLimiter.check(rateLimitKey);
      const errorCode = ckanUnavailable ? "AUTH_UPSTREAM_UNAVAILABLE" : "INVALID_CREDENTIALS";
      return NextResponse.json(
        {
          success: false,
          error: "Kredensial internal tidak valid.",
          errorCode,
        },
        { status: 401 },
      );
    }

    loginFailureLimiter.reset(rateLimitKey);

    const response = NextResponse.json({
      success: true,
      result: {
        role: session.role,
        name: session.name,
        mustChangePassword: Boolean(session.mustChangePassword),
      },
    });

    return await applyInternalSessionCookie(response, session, request);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Unknown internal login error.";
    console.error(`[auth] Internal login handler failed: ${reason}`);
    return NextResponse.json(
      {
        success: false,
        error: "Login internal gagal diproses.",
      },
      { status: 500 },
    );
  }
}

