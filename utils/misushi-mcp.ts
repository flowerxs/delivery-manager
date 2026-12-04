import "server-only";

const MISUSHI_MCP_URL = "https://misushi-world.vercel.app/api/mcp";

type McpToolResult = {
  isError?: boolean;
  structuredContent?: unknown;
  content?: Array<{ type?: string; text?: string }>;
};

export async function callMisushiTool<T>(name: string, args: Record<string, unknown>, signal?: AbortSignal) {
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
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(25000)]) : AbortSignal.timeout(25000),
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

