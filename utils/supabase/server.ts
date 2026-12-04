import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

export async function createClient(accessToken?: string) {
  const cookieStore = await cookies();
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabasePublishableKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!supabaseUrl || !supabasePublishableKey) {
    throw new Error("Faltan las variables de conexión de Supabase.");
  }

  return createServerClient(supabaseUrl, supabasePublishableKey, {
    ...(accessToken ? { global: { headers: { Authorization: `Bearer ${accessToken}` } } } : {}),
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
          });
        } catch {
          // Las cookies se actualizan en rutas y capas de servidor compatibles.
        }
      },
    },
  });
}
