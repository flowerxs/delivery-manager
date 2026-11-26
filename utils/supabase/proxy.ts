import { NextResponse, type NextRequest } from "next/server";

export function updateSession(request: NextRequest) {
  const response = NextResponse.next({ request });
  const hasSupabaseSessionCookie = request.cookies.getAll().some(({ name, value }) =>
    name.startsWith("sb-") && name.includes("-auth-token") && Boolean(value),
  );

  const isLoginPage = request.nextUrl.pathname === "/login";
  const isAuthCallback = request.nextUrl.pathname.startsWith("/auth/");

  // This check only keeps the page flow responsive. Supabase RLS policies are
  // still responsible for authorizing every database read and write.
  if (!hasSupabaseSessionCookie && !isLoginPage && !isAuthCallback) {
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
