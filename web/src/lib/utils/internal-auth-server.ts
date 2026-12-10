import "server-only";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { NextResponse } from "next/server";
import { verifyActiveInternalSession } from "@/lib/services/internal-store";
import type { InternalNavKey, InternalSession } from "@/lib/types/internal";
import {
  INTERNAL_SESSION_COOKIE,
  INTERNAL_SESSION_TTL_SECONDS,
  canAccessNav,
  decodeInternalSession,
  encodeInternalSession,
} from "@/lib/utils/internal-auth";

export async function getOptionalInternalSession(): Promise<InternalSession | null> {
  const cookieStore = await cookies();
  const decoded = await decodeInternalSession(cookieStore.get(INTERNAL_SESSION_COOKIE)?.value);
  if (!decoded) {
    return null;
  }

  return verifyActiveInternalSession(decoded);
}

export async function requireInternalSession(navKey?: InternalNavKey): Promise<InternalSession> {
  const session = await getOptionalInternalSession();

  if (!session) {
    redirect("/internal");
  }

  if (navKey && !canAccessNav(session.role, navKey)) {
    redirect("/internal/dashboard");
  }

  return session;
}

export async function getInternalSessionFromCookieHeader(cookieHeader: string | null): Promise<InternalSession | null> {
  if (!cookieHeader) {
    return null;
  }

  const entry = cookieHeader
    .split(";")
    .map((item) => item.trim())
    .find((item) => item.startsWith(`${INTERNAL_SESSION_COOKIE}=`));

  if (!entry) {
    return null;
  }

  const decoded = await decodeInternalSession(entry.slice(INTERNAL_SESSION_COOKIE.length + 1));
  if (!decoded) {
    return null;
  }

  return verifyActiveInternalSession(decoded);
}

function shouldUseSecureInternalCookie(requestOrUrl?: Request | string | URL): boolean {
  if (requestOrUrl instanceof Request) {
    const forwardedProto = requestOrUrl.headers
      .get("x-forwarded-proto")
      ?.split(",")[0]
      ?.trim()
      .toLowerCase();
    if (forwardedProto) {
      return forwardedProto === "https";
    }

    return new URL(requestOrUrl.url).protocol === "https:";
  }

  if (requestOrUrl instanceof URL) {
    return requestOrUrl.protocol === "https:";
  }

  if (typeof requestOrUrl === "string" && requestOrUrl) {
    return new URL(requestOrUrl).protocol === "https:";
  }

  return process.env.NODE_ENV === "production";
}

export async function applyInternalSessionCookie(
  response: NextResponse,
  session: InternalSession,
  requestOrUrl?: Request | string | URL,
): Promise<NextResponse> {
  const encodedSession = await encodeInternalSession(session);

  response.cookies.set(INTERNAL_SESSION_COOKIE, encodedSession, {
    httpOnly: true,
    sameSite: "lax",
    secure: shouldUseSecureInternalCookie(requestOrUrl),
    path: "/",
    maxAge: INTERNAL_SESSION_TTL_SECONDS,
  });

  return response;
}

export function clearInternalSessionCookie(response: NextResponse, requestOrUrl?: Request | string | URL): NextResponse {
  response.cookies.set(INTERNAL_SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: shouldUseSecureInternalCookie(requestOrUrl),
    path: "/",
    expires: new Date(0),
  });

  return response;
}
