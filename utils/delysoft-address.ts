type Call = (name: string, args: Record<string, unknown>) => Promise<unknown>;
type Quote = { direccion?: { latitude?: number; longitude?: number; approximate?: boolean; quoteable?: boolean; zone?: { id: string; name: string; fee: number } | null } };
function street(value: string) {
  const tokens = value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/);
  // Optional street prefixes differ between tickets and Google's official labels.
  // Strip prefixes only at the start; never remove parts of a person's name.
  const prefixes = new Set(["calle", "c", "avenida", "av", "bulevar", "boulevard", "bv", "bvar", "bvr",
    "doctor", "doctora", "dr", "dra", "general", "gral", "coronel", "cnel"]);
  while (tokens.length > 1 && prefixes.has(tokens[0])) tokens.shift();
  const normalized = tokens.map((token) => token === "fco" ? "francisco" : token).join(" ");
  // Verified ticket shorthand for the same Montevideo street, not a general surname/fuzzy match.
  return normalized === "pouey" ? "enrique pouey" : normalized;
}
function addressParts(value: string) {
  const cleaned = value.replace(/^\s*\[entrega\]\s*/i, "").trim();
  const match = cleaned.match(/^(.+?)\s+(\d{1,5})(?=\s*[/,·]|\s+(?:entre|apto\b|apartamento\b)|\s*$)/i);
  return match ? { street: street(match[1]), number: match[2], query: `${match[1]} ${match[2]}, Montevideo` } : null;
}

/** Only choose a single exact street + door match. Apartments/instructions stay on the saved order. */
export async function locateDelysoftAddress(address: string, call: Call) {
  const expected = addressParts(address);
  if (!expected) return null;
  const search = await call("buscar_direccion_envios", { local: "MISUSHI_MVD", direccion: expected.query }) as {
    sesion_id?: string; busqueda_id?: string; sugerencias?: { placeId: string; label: string }[];
  };
  if (!search.sesion_id || !search.busqueda_id || !Array.isArray(search.sugerencias)) return null;
  const exact = search.sugerencias.filter((item) => {
    if (typeof item.label !== "string" || typeof item.placeId !== "string") return false;
    const candidate = addressParts(item.label);
    return candidate?.street === expected.street && candidate?.number === expected.number;
  });
  if (exact.length !== 1) return null;
  const result = await call("cotizar_direccion_envios", { local: "MISUSHI_MVD", sesion_id: search.sesion_id, busqueda_id: search.busqueda_id, lugar_id: exact[0].placeId }) as Quote;
  const point = result?.direccion;
  if (!point || point.approximate !== false || point.quoteable !== true || !point.zone
    || typeof point.latitude !== "number" || !(point.latitude >= -35.1 && point.latitude <= -34.5)
    || typeof point.longitude !== "number" || !(point.longitude >= -56.6 && point.longitude <= -55.7)
    || typeof point.zone.id !== "string" || typeof point.zone.name !== "string"
    || !Number.isFinite(point.zone.fee) || point.zone.fee < 0 || point.zone.fee > 10000) return null;
  return { latitude: point.latitude, longitude: point.longitude, zone: point.zone };
}
