/** Development-only transport. Every data write stays local; authentication stays unchanged. */
export function localSandboxFetch(upstream: typeof fetch, origin: string): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const project = process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (!project || url.origin !== new URL(project).origin || !url.pathname.startsWith("/rest/v1/")) return upstream(input, init);
    const headers = new Headers(input instanceof Request ? input.headers : undefined);
    new Headers(init?.headers).forEach((value, key) => headers.set(key, value));
    const body = init?.body ?? (input instanceof Request && input.method !== "GET" ? await input.clone().text() : undefined);
    return upstream(`${origin}/api/local-sandbox`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: headers.get("authorization") ?? "" },
      body: JSON.stringify({ path: url.pathname.slice("/rest/v1/".length), query: url.search, method: init?.method ?? (input instanceof Request ? input.method : "GET"),
        body: typeof body === "string" && body ? JSON.parse(body) : null, accept: headers.get("accept"), prefer: headers.get("prefer") }),
      signal: init?.signal,
    });
  };
}
