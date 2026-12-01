import { createClient } from "../../../utils/supabase/server";
import { SUPABASE_JWKS } from "../../../utils/supabase/jwks";

const MISUSHI_MCP_URL = "https://misushi-world.vercel.app/api/mcp";
const LOCAL = "MISUSHI_MVD";

type McpToolResult = {
  isError?: boolean;
  structuredContent?: unknown;
  content?: Array<{ type?: string; text?: string }>;
};

type SearchResult = {
  sesion_id: string;
  busqueda_id: string;
  sugerencias: Array<{ placeId: string; label: string; detail: string }>;
};

type QuoteResult = {
  direccion: {
    label: string;
    latitude: number;
    longitude: number;
    approximate: boolean;
    quoteable: boolean;
    zone: { id: string; name: string; fee: number } | null;
  };
};

async function callMisushiTool<T>(name: string, args: Record<string, string>) {
  const token = process.env.MISUSHI_DATA_TOKEN;
  if (!token) throw new Error("Misushi no está configurado en el servidor.");

  const response = await fetch(MISUSHI_MCP_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      "MCP-Protocol-Version": "2025-03-26",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: crypto.randomUUID(),
      method: "tools/call",
      params: { name, arguments: args },
    }),
    signal: AbortSignal.timeout(25000),
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(`Misushi respondió con el código ${response.status}.`);
  }

  const contentType = response.headers.get("content-type") ?? "";
  const responseText = await response.text();
  const candidates = contentType.includes("text/event-stream")
    ? responseText
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
        .reverse()
    : [responseText];
  let payload: {
    error?: { message?: string };
    result?: McpToolResult;
  } | null = null;
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as {
        error?: { message?: string };
        result?: McpToolResult;
      };
      if (parsed?.error || parsed?.result) {
        payload = parsed;
        break;
      }
    } catch {
      // Ignore non-JSON event data and try the previous MCP event.
    }
  }
  if (!payload) {
    throw new Error(`Misushi respondió en un formato inesperado (${contentType || "sin tipo de contenido"}).`);
  }
  if (payload.error) {
    throw new Error(payload.error.message || "Misushi rechazó la consulta.");
  }
  if (!payload.result || payload.result.isError) {
    const toolMessage = payload.result?.content?.find((item) => item.type === "text")?.text;
    throw new Error(toolMessage || "Misushi no pudo completar la consulta.");
  }

  let result = payload.result.structuredContent;
  if (!result) {
    const text = payload.result.content?.find((item) => item.type === "text")?.text;
    if (text) {
      try {
        result = JSON.parse(text) as unknown;
      } catch {
        throw new Error("Misushi devolvió una respuesta no válida.");
      }
    }
  }
  if (!result) throw new Error("Misushi devolvió una respuesta vacía.");
  return result as T;
}

function textoValido(value: unknown, maxLength: number) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= maxLength;
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const authorization = request.headers.get("authorization");
  const accessToken = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  const { data: auth, error: authError } = await supabase.auth.getClaims(accessToken, {
    jwks: SUPABASE_JWKS,
  });
  const userId = auth?.claims?.sub;
  if (typeof userId !== "string") {
    const error = process.env.NODE_ENV === "development"
      ? accessToken
        ? `Supabase no aceptó el token de sesión enviado por el navegador: ${authError?.message ?? "sin detalle"}`
        : "El navegador no envió un token de sesión al servidor."
      : "Iniciá sesión para buscar direcciones.";
    return Response.json({ error }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "La solicitud no es válida." }, { status: 400 });
  }

  try {
    if (body.action === "search") {
      const query = typeof body.query === "string" ? body.query.trim() : "";
      if (query.length < 3 || query.length > 180) {
        return Response.json({ error: "Escribí al menos 3 caracteres." }, { status: 400 });
      }
      const result = await callMisushiTool<SearchResult>("buscar_direccion_envios", {
        local: LOCAL,
        direccion: query,
      });
      return Response.json(
        {
          sessionId: result.sesion_id,
          searchId: result.busqueda_id,
          suggestions: result.sugerencias ?? [],
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    if (body.action === "quote") {
      if (
        !textoValido(body.sessionId, 100) ||
        !textoValido(body.searchId, 100) ||
        !textoValido(body.placeId, 300)
      ) {
        return Response.json({ error: "Elegí una dirección de la lista." }, { status: 400 });
      }
      const result = await callMisushiTool<QuoteResult>("cotizar_direccion_envios", {
        local: LOCAL,
        sesion_id: body.sessionId as string,
        busqueda_id: body.searchId as string,
        lugar_id: body.placeId as string,
      });
      const address = result.direccion;
      if (!address || address.approximate) {
        return Response.json(
          { error: "La ubicación es aproximada. Elegí una dirección más precisa." },
          { status: 422 },
        );
      }
      return Response.json(
        {
          address: address.label,
          latitude: address.latitude,
          longitude: address.longitude,
          quoteable: address.quoteable,
          zone: address.zone,
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    return Response.json({ error: "La operación solicitada no es válida." }, { status: 400 });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Error desconocido.";
    console.error("[misushi-address] Falló la consulta MCP:", detail);
    return Response.json(
      {
        error: process.env.NODE_ENV === "development"
          ? `No se pudo consultar Misushi: ${detail}`
          : "No se pudo consultar el servicio de direcciones de Misushi. Intentá de nuevo.",
      },
      { status: 502 },
    );
  }
}
