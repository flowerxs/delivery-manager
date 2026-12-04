import { createClient } from "../../../../utils/supabase/server";
import { SUPABASE_JWKS } from "../../../../utils/supabase/jwks";
import { callMisushiTool } from "../../../../utils/misushi-mcp";
import { mergeDelysoftOrders, parseDelysoftDemo, type DelysoftDemoPage } from "../../../../utils/delysoft-demo";

export async function POST(request: Request) {
  const db = await createClient();
  const token = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  const { data: auth } = await db.auth.getClaims(token, { jwks: SUPABASE_JWKS });
  const userId = auth?.claims?.sub;
  if (typeof userId !== "string") return Response.json({ error: "Iniciá sesión con la cuenta del local para probar Delysoft." }, { status: 401 });
  const { data: profile, error: profileError } = await db.from("profiles").select("role").eq("id", userId).maybeSingle();
  if (profileError) return Response.json({ error: "No se pudieron comprobar los permisos del local." }, { status: 503 });
  if (!["admin", "operations"].includes(profile?.role ?? "")) return Response.json({ error: "Esta prueba es solo para el personal del local." }, { status: 403 });
  let body: Record<string, unknown>;
  try {
    const value: unknown = await request.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    body = value as Record<string, unknown>;
  } catch { return Response.json({ error: "La solicitud no es válida." }, { status: 400 }); }
  if (body.version !== undefined && (typeof body.version !== "string" || !/^[a-f0-9]{64}$/.test(body.version))) {
    return Response.json({ error: "La versión de consulta no es válida." }, { status: 400 });
  }
  try {
    const pages: DelysoftDemoPage[] = [];
    const visited = new Set<string>();
    let cursor: string | null = null;
    do {
      const data = await callMisushiTool<unknown>("pedidos_delysoft_en_directo", {
        local: "MISUSHI_MVD", modo: "demo", pedido: 70, incluir_contacto: true, limite: 50,
        ...(body.version ? { desde_version: body.version } : {}), ...(cursor ? { cursor } : {}),
      });
      const page = parseDelysoftDemo(data);
      if (pages.length && (page.unchanged || page.version !== pages[0].version)) throw new Error("La demo cambió durante la consulta. Probá de nuevo.");
      pages.push(page);
      cursor = page.nextCursor;
      if (cursor) {
        if (visited.has(cursor) || pages.length >= 10) throw new Error("No se pudo completar la consulta de la demo.");
        visited.add(cursor);
      }
    } while (cursor);
    return Response.json({
      mode: "demo", local: "MISUSHI_MVD", version: pages[0].version, unchanged: pages[0].unchanged,
      capturedAt: pages[0].capturedAt, orders: mergeDelysoftOrders(pages),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "No se pudo consultar la demo de Delysoft. Intentá nuevamente." }, { status: 502 });
  }
}
