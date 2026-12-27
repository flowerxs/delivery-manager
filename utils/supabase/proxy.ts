import { NextResponse, type NextRequest } from "next/server";

export function updateSession(request: NextRequest) {
  const response = NextResponse.next({ request });
  const hasSupabaseSessionCookie = request.cookies.getAll().some(({ name, value }) =>
    name.startsWith("sb-") && name.includes("-auth-token") && Boolean(value),
  );
  const isLoginPage = request.nextUrl.pathname === "/login";
  const isAuthCallback = request.nextUrl.pathname.startsWith("/auth/");
  const isApiRoute = request.nextUrl.pathname.startsWith("/api/");
  const isManifest = request.nextUrl.pathname === "/manifest.webmanifest";

  // API handlers verify the signed-in user themselves and return JSON errors.
  if (!hasSupabaseSessionCookie && !isLoginPage && !isAuthCallback && !isApiRoute && !isManifest) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.search = request.nextUrl.pathname==="/supervision"?"?next=/supervision":"";
    return NextResponse.redirect(loginUrl);
  }

  // A cookie may be expired. Keep login accessible so the user can recover
  // their session without clearing browser data or losing an open form.

  return response;
}
