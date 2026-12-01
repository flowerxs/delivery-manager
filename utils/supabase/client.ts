import { createBrowserClient } from "@supabase/ssr";

const fetchWithTimeout: typeof fetch = (input, init) => {
  if (init?.signal || typeof AbortSignal.timeout !== "function") {
    return fetch(input, init);
  }

  return fetch(input, {
    ...init,
    signal: AbortSignal.timeout(30000),
  });
};

export function createClient() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabasePublishableKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!supabaseUrl || !supabasePublishableKey) {
    throw new Error("Faltan las variables de conexión de Supabase.");
  }

  return createBrowserClient(supabaseUrl, supabasePublishableKey, {
    global: { fetch: fetchWithTimeout },
  });
}
