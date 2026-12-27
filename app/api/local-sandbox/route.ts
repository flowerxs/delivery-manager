import { createClient } from "@supabase/supabase-js";
import { SUPABASE_JWKS } from "../../../utils/supabase/jwks";
import { handleSandboxRequest, type SandboxRequest } from "../../../utils/local-sandbox-store";

export async function POST(request: Request) {
  const host = new URL(request.url).hostname;
  if (process.env.NODE_ENV !== "development" || process.env.NEXT_PUBLIC_LOCAL_SANDBOX !== "1" || !["localhost", "127.0.0.1", "[::1]"].includes(host)) return new Response(null, { status: 404 });
  const token = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return Response.json({ message: "Iniciá sesión con la cuenta del local." }, { status: 401 });
  // Raw SDK intentionally bypasses the local transport for read-only identity checks.
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${token}` } } });
  const { data: auth } = await db.auth.getClaims(token, { jwks: SUPABASE_JWKS });
  const id = auth?.claims?.sub;
  if (typeof id !== "string") return Response.json({ message: "Sesión no válida." }, { status: 401 });
  const { data: profile } = await db.from("profiles").select("role").eq("id", id).maybeSingle();
  if (!profile || !["admin", "operations"].includes(profile.role)) return Response.json({ message: "Solo el personal puede usar la prueba local." }, { status: 403 });
  try {
    const body = await request.json() as SandboxRequest;
    if (!body || typeof body.path !== "string" || typeof body.query !== "string" || !["GET", "POST", "PATCH", "DELETE", "HEAD"].includes(body.method)) return Response.json({ message: "Solicitud no válida." }, { status: 400 });
    const response = await handleSandboxRequest(body, id);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    return Response.json({ code: "LOCAL_TEST", message: error instanceof Error ? error.message : "No se pudo actualizar la prueba local." }, { status: 400 });
  }
}
