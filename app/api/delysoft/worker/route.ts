import { createHash, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { POST as sync } from "../sync/route";

export const maxDuration = 60;
const headers = { "Cache-Control": "no-store" };

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`))) {
    return Response.json({ error: "No autorizado." }, { status: 401, headers });
  }

  const { DELYSOFT_WORKER_ENABLED, DELYSOFT_WORKER_EMAIL, DELYSOFT_WORKER_PASSWORD,
    NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY } = process.env;
  if (DELYSOFT_WORKER_ENABLED !== "1" || !DELYSOFT_WORKER_EMAIL || !DELYSOFT_WORKER_PASSWORD
    || !NEXT_PUBLIC_SUPABASE_URL || !NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) {
    return Response.json({ error: "Recepción programada sin configurar." }, { status: 503, headers });
  }

  try {
    const client = createClient(NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(5000) }) },
    });
    const { data, error } = await client.auth.signInWithPassword({
      email: DELYSOFT_WORKER_EMAIL, password: DELYSOFT_WORKER_PASSWORD,
    });
    if (error || !data.session) throw new Error("worker_auth");

    const response = await sync(new Request(request.url, {
      method: "POST", headers: { Authorization: `Bearer ${data.session.access_token}` },
    }));
    // The scheduler needs outcomes without order details.
    const result = await response.json();
    return Response.json({
      enabled: result.enabled, code: result.code, capturedAt: result.capturedAt,
      imported: result.imported, located: result.located, error: result.error,
    }, { status: response.status, headers });
  } catch {
    console.error("[delysoft-worker] scheduled receiver failed");
    return Response.json({ error: "No se pudo ejecutar la recepción programada." }, { status: 502, headers });
  }
}
