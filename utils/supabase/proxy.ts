import { NextResponse, type NextRequest } from "next/server";

export function updateSession(request: NextRequest) {
  const response = NextResponse.next({ request });
  const hasSupabaseSessionCookie = request.cookies.getAll().some(({ name, value }) =>
    name.startsWith("sb-") && name.includes("-auth-token") && Boolean(value),
  );
  const isLoginPage = request.nextUrl.pathname === "/login";
  const isAuthCallback = request.nextUrl.pathname.startsWith("/auth/");
  const isApiRoute = request.nextUrl.pathname.startsWith("/api/");

  // API handlers verify the signed-in user themselves and return JSON errors.
  if (!hasSupabaseSessionCookie && !isLoginPage && !isAuthCallback && !isApiRoute) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.search = "";
    return NextResponse.redirect(loginUrl);
  }

  if (hasSupabaseSessionCookie && isLoginPage) {
    const homeUrl = request.nextUrl.clone();
    homeUrl.pathname = "/";
    homeUrl.search = "";
    return NextResponse.redirect(homeUrl);
  }

  return response;
}
