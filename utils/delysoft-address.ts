type Call = (name: string, args: Record<string, unknown>) => Promise<unknown>;
type Quote = { direccion?: { label?: string; latitude?: number; longitude?: number; approximate?: boolean; quoteable?: boolean; zone?: { id: string; name: string; fee: number } | null } };
const PREFIXES = new Set(["calle", "c", "avenida", "av", "avda", "avd", "ave", "blv", "blvd", "bulevar", "boulevard", "bv", "bvar", "bvr", "blvr",
  "doctor", "doctora", "dr", "dra", "general", "gral", "coronel", "cnel", "camino", "cno", "pasaje", "pje", "rambla", "rbla",
  "monseñor", "monsenor", "mons", "profesor", "prof", "mariscal", "mcal", "plaza", "pl", "pza", "agrimensor", "agrim", "agr", "ingeniero", "ing", "arquitecto", "arq", "presidente", "pte", "pdte", "pres", "capitan", "cap", "teniente", "tte", "brigadier", "brig"]);
// Whole-street aliases from the Misushi guide and verified provider matches. Never replace name substrings.
const STREET_ALIASES: Record<string, string> = {
  "pedro berro": "Pedro F. Berro",
  // Explicit equivalence checked against the precise Misushi result; do not skip arbitrary middle names.
  "francisco vidal": "Francisco A. Vidal",
  "calle francisco vidal": "Francisco A. Vidal",
  "montecaseros": "Monte Caseros",
  "calle montecaseros": "Monte Caseros",
  "carlos maria maggiolo": "Ingeniero Carlos Ma. Maggiolo",
  "ing carlos maria maggiolo": "Ingeniero Carlos Ma. Maggiolo",
  "ingeniero carlos maria maggiolo": "Ingeniero Carlos Ma. Maggiolo",
  "carlos maggiolo": "Ingeniero Carlos Ma. Maggiolo",
  "ing carlos maggiolo": "Ingeniero Carlos Ma. Maggiolo",
  "ingeniero carlos maggiolo": "Ingeniero Carlos Ma. Maggiolo",
  "21 de septiembre": "21 de Setiembre", "21 septiembre": "21 de Setiembre",
  "21 de setiembre": "21 de Setiembre", "21 setiembre": "21 de Setiembre",
  "rambla ghandi": "Rambla Gandhi", "rbla ghandi": "Rambla Gandhi",
  "rambla mahatma ghandi": "Rambla Gandhi", "rbla mahatma ghandi": "Rambla Gandhi",
  "rambla mahatma gandhi": "Rambla Gandhi", "rbla mahatma gandhi": "Rambla Gandhi",
  "18": "Avenida 18 de Julio", "18 julio": "Avenida 18 de Julio", "18 de julio": "Avenida 18 de Julio",
  "8": "Avenida 8 de Octubre", "8 octubre": "Avenida 8 de Octubre", "8 de octubre": "Avenida 8 de Octubre",
  "la herrera": "Avenida Luis Alberto de Herrera", "l a herrera": "Avenida Luis Alberto de Herrera",
  "l a de herrera": "Avenida Luis Alberto de Herrera", "luis alberto herrera": "Avenida Luis Alberto de Herrera",
  "luis alberto de herrera": "Avenida Luis Alberto de Herrera",
  "propios": "Bulevar José Batlle y Ordóñez", "batlle ordonez": "Bulevar José Batlle y Ordóñez",
  "batlle y ordonez": "Bulevar José Batlle y Ordóñez",
  "bvar artigas": "Bulevar General Artigas", "bulevar artigas": "Bulevar General Artigas",
  "av italia": "Avenida Italia", "av rivera": "Avenida General Fructuoso Rivera",
  "av brasil": "Avenida Brasil", "av millan": "Avenida Millán", "av agraciada": "Avenida Agraciada",
  "francisco ros": "Agrimensor Francisco Ros",
  "francisco ross": "Agrimensor Francisco Ros",
  "agrim francisco ros": "Agrimensor Francisco Ros",
  "agrim francisco ross": "Agrimensor Francisco Ros",
  "agrimensor francisco ross": "Agrimensor Francisco Ros",
  "av garzon": "Avenida Eugenio Garzón", "echeverrianza": "Echevarriarza",
};
function aliasStreet(value: string) {
  const key = value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
  return STREET_ALIASES[key] ?? value;
}
function street(value: string) {
  const tokens = aliasStreet(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/);
  // Optional street prefixes differ between tickets and Google's official labels.
  // Strip prefixes only at the start; never remove parts of a person's name.
  while (tokens.length && PREFIXES.has(tokens[0])) tokens.shift();
  const abbreviations: Record<string, string> = { fco: "francisco", frco: "francisco", rep: "republica", repca: "republica" };
  const normalized = tokens.map((token) => abbreviations[token] ?? token).join(" ");
  // Verified ticket shorthand for the same Montevideo street, not a general surname/fuzzy match.
  return normalized === "pouey" ? "enrique pouey" : normalized;
}
/** Remove only a recognized provider decoration, never a second possible street or door. */
export function cleanProviderAddressLabel(value: string) {
  const chunks=value.split(',').map(chunk=>chunk.trim());
  const prefix=chunks[0]??'';
  const decorated=/^(?:[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,3}|(?:Edificio|Hotel|Torre) [\p{L} .'-]+)$/iu.test(prefix);
  const namedPlace=!/\d|\/|\b(?:esq(?:uina)?|entre)\b/i.test(prefix)&&/[\p{L}]/u.test(prefix)&&chunks.length>=3&&/^[\p{L} .'-]+(?:\d+[\p{L} .'-]+)* \d{1,5}(?: bis)?$/iu.test(chunks[1]??'');
  if((!decorated&&!namedPlace)||chunks.length<2)return value;
  if(chunks.slice(2).some(chunk=>! /^(?:\d{5}\s+)?Montevideo$|^Departamento de Montevideo$|^Montevideo Department$|^Uruguay$|^Municipio\s+(?:CH|[A-G])$/i.test(chunk)))return value;
  return chunks.slice(1).join(', ');
}
export function delysoftAddressParts(value: string, permitirNumeroSobrante = true) {
  if(!permitirNumeroSobrante)value=cleanProviderAddressLabel(value);
  const cleaned = value.replace(/^\s*\[entrega\]\s*/i, "").replace(/\s+/g, " ").trim();
  if (/\bs\s*\/\s*n\b|\bsin\s+(?:n[uú]mero|puerta|numeraci[oó]n)\b/i.test(cleaned)) return null;
  for (const match of cleaned.matchAll(/\d{1,5}(?!\d)/g)) {
    const index = match.index!;
    if (index && /\d/.test(cleaned[index - 1])) continue;
    const originalStreet = cleaned.slice(0, index).replace(/(?:^|\s)(?:n(?:ro|[uú]m(?:ero)?)?\.?|n[º°])\s*$/i, "").trim();
    if (originalStreet.includes("/") || /(?:^|\s)(?:apartamentos?|apartment|apart|departamento|depto|dpto|dto|unidad|unit|aptos?|apt|ap|piso)\.?\s*[:#º°-]?\s*[a-z]?$/i.test(originalStreet)) return null;
    if(!permitirNumeroSobrante && originalStreet.endsWith(",") && /^\d{5}\s+Montevideo\b/i.test(cleaned.slice(index)))return null;
    const normalizedStreet = street(originalStreet);
    // Numeric street names such as 18 de Julio and Calle 12 remain street names.
    if (!normalizedStreet) continue;
    if (Number(match[0]) === 0) return null;
    let tail = cleaned.slice(index + match[0].length);
    const bis = tail.match(/^\s*[-(]?\s*bis\.?\s*\)?(?=\s|\/|,|;|·|$|(?:apto|apt)\.?\d)/i);
    if (bis) tail = tail.slice(bis[0].length);
    // A bare extra number in a ticket never replaces the first door.
    // Provider labels must contain an unambiguous door of their own.
    const extraNumber = permitirNumeroSobrante && !bis && tail.match(/^(?:\s+|\s*[,;·]\s*)\d{1,5}(?=$|[\s/,;·])(?!\s*Montevideo\b)/i);
    if (extraNumber) tail = tail.slice(extraNumber[0].length);
    const remainder = tail.replace(/^[\s,;·.-]+/, "");
    const apartment = /^(?:\/|#\s*\S|\(?\s*(?:apartamentos?|apartment|apart|departamento|depto|dpto|dto|unidad|unit|aptos?|apt|ap|piso|local|interior|torre|bloque|block)\.?(?=$|\s|[:#º°-]|\d|[a-z](?:\d|$)))/i.test(remainder);
    const instructions = /^(?:entre|esq(?:uina)?\.?|casi|piso|torre|bloque|block|casa|fondo|frente|port[oó]n|Municipio|Montevideo|Uruguay|Departamento)\b/i.test(remainder);
    const postalCity = /^\d{5}\s+Montevideo\b/i.test(remainder);
    const locality = /^[,;·]/.test(tail.trimStart()) && !/\d/.test(remainder);
    // Never reinterpret a second unexplained door number as the real door.
    if (remainder && !apartment && !instructions && !postalCity && !locality) return null;
    const number = `${Number(match[0])}${bis ? " bis" : ""}`;
    return { street: normalizedStreet, number, query: `${aliasStreet(originalStreet)} ${number}, Montevideo` };
  }
  return null;
}

/** One bounded typing error in a long word; numbers can never be corrected this way. */
function oneEditApart(a: string, b: string) {
  if (/\d/.test(a + b) || Math.abs(a.length - b.length) > 1) return false;
  if (Math.min(a.length, b.length) < 5) {
    if (Math.min(a.length, b.length) < 3 || a.length === b.length) return false;
    const [shorter, longer] = a.length < b.length ? [a, b] : [b, a];
    // Accept a repeated letter in a short word only with another exact street token.
    return [...longer].some((letter, index) => letter === longer[index + 1]
      && longer.slice(0, index) + longer.slice(index + 1) === shorter);
  }
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1)
    || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}
function sameStreet(a: string, b: string) {
  if (a === b) return true;
  const left = a.split(" ").filter((token) => !["de", "del"].includes(token));
  const right = b.split(" ").filter((token) => !["de", "del"].includes(token));
  if (left.length !== right.length) {
    // Shortened names may omit leading given names, not change numeric street names.
    // The caller still requires one unique precise place with the SAME door.
    if (left.filter((word) => /\d/.test(word)).join(" ") !== right.filter((word) => /\d/.test(word)).join(" ")) return false;
    const shorter = left.length < right.length ? left : right;
    const longer = left.length < right.length ? right : left;
    return shorter.some((word) => /^[a-z]{6,}$/.test(word))
      && shorter.every((word, index) => word === longer[longer.length - shorter.length + index]);
  }
  let anchors = 0, edits = 0;
  for (let i = 0; i < left.length; i++) {
    if (left[i] === right[i]) { if (left[i].length >= 4 && !/\d/.test(left[i])) anchors++; continue; }
    if ((/^[a-z]$/.test(left[i]) && right[i].startsWith(left[i])) || (/^[a-z]$/.test(right[i]) && left[i].startsWith(right[i]))) continue;
    if (!oneEditApart(left[i], right[i]) || ++edits > 1) return false;
  }
  return anchors > 0;
}

export function sameDelysoftDoor(query: string, label: string) {
  const expected = delysoftAddressParts(query);
  const actual = delysoftAddressParts(label, false);
  return Boolean(expected && actual && expected.number === actual.number && sameStreet(expected.street, actual.street));
}

/** Prefer the closest street match, then provider order, requiring exact door and valid coverage. */
export async function locateDelysoftAddress(address: string, call: Call) {
  const expected = delysoftAddressParts(address);
  if (!expected) return null;
  const point = await locateDelysoftQuery(expected, expected.query, call);
  if (point) return point;

  // The corner can help autocomplete find the door. Apartment numbers and
  // delivery instructions remain on the ticket and never become search numbers.
  const corner = address.match(/(?:^|[,;]|\s)esq(?:uina)?\.?\s+([^,;\r\n]{2,100})(?=[,;\r\n]|$)/i)?.[1]?.trim();
  if (!corner || !/^[\p{L}\d .'-]+$/u.test(corner) || !/\p{L}/u.test(corner)) return null;
  return locateDelysoftQuery(expected, expected.query.replace(/, Montevideo$/, `, esquina ${corner}, Montevideo`), call);
}

async function locateDelysoftQuery(expected: NonNullable<ReturnType<typeof delysoftAddressParts>>, query: string, call: Call) {
  const search = await call("buscar_direccion_envios", { local: "MISUSHI_MVD", direccion: query }) as {
    sesion_id?: string; busqueda_id?: string; sugerencias?: { placeId: string; label: string }[];
  };
  if (!search.sesion_id || !search.busqueda_id || !Array.isArray(search.sugerencias)) return null;
  const candidates = [...new Map(search.sugerencias.map((item) => [item.placeId, item])).values()].filter((item) => {
    if (typeof item.label !== "string" || typeof item.placeId !== "string") return false;
    const candidate = delysoftAddressParts(item.label, false);
    return candidate?.number === expected.number;
  });
  let matching = candidates.filter((item) => sameStreet(expected.street, delysoftAddressParts(item.label, false)!.street))
    .sort((a, b) => Number(delysoftAddressParts(b.label, false)?.street === expected.street) - Number(delysoftAddressParts(a.label, false)?.street === expected.street));
  if (!matching.length && /^[a-z]+$/.test(expected.street)) {
    const near = candidates.filter((item) => {
      const name = delysoftAddressParts(item.label, false)!.street;
      return name.length >= 5 && expected.street.length >= 5 && /^[a-z]+$/.test(name) && oneEditApart(expected.street, name);
    });
    if (near.length === 1) matching = near;
  }
  // Bounded work: autocomplete rank breaks ties, but coverage is checked before selecting.
  for (const candidate of matching.slice(0, 5)) {
    const selected = delysoftAddressParts(candidate.label, false)!;
    const result = await call("cotizar_direccion_envios", { local: "MISUSHI_MVD", sesion_id: search.sesion_id, busqueda_id: search.busqueda_id, lugar_id: candidate.placeId }) as Quote;
    const point = result?.direccion;
    // Details must not silently turn a BIS door into its neighbouring ordinary door.
    if (point?.label) {
      const confirmed = delysoftAddressParts(point.label, false);
      if (!confirmed || confirmed.number !== expected.number || !sameStreet(confirmed.street, selected.street)) continue;
    }
    if (!point || point.approximate !== false || point.quoteable !== true || !point.zone
      || typeof point.latitude !== "number" || !(point.latitude >= -35.1 && point.latitude <= -34.5)
      || typeof point.longitude !== "number" || !(point.longitude >= -56.6 && point.longitude <= -55.7)
      || typeof point.zone.id !== "string" || typeof point.zone.name !== "string"
      || !Number.isFinite(point.zone.fee) || point.zone.fee < 0 || point.zone.fee > 10000) continue;
    return { latitude: point.latitude, longitude: point.longitude, zone: point.zone };
  }
  return null;
}

/** Context guides searches; apartments never become doors or cross streets. */
export function delysoftAddressContext(address:string){
 const municipality=address.match(/\bmunicipio\s*[:.-]?\s*(CH|[A-G])\b/i)?.[1]?.toUpperCase()??null;
 const match=address.match(/(?:^|[,;]|\s)(entre|esq(?:uina)?\.?|casi)\s+([^,;\r\n]{2,120})/i);
 let crossing=match?.[2]?.replace(/\s+municipio\b.*$/i,'').trim()??null;
 if(crossing&&(!/^[\p{L}\d .'-]+$/u.test(crossing)||!/[\p{L}]/u.test(crossing)||/\b(?:apto?|apartamento|piso)\b/i.test(crossing)))crossing=null;
 return {municipality,crossing:crossing?(match![1].toLowerCase().startsWith('entre')?'entre ':'esquina ')+crossing:null};
}
export function withDelysoftAddressContext(query:string,address:string,includeCrossing=true){
 const context=delysoftAddressContext(address);
 const suffix=[includeCrossing?context.crossing:null,context.municipality?'Municipio '+context.municipality:null].filter(Boolean).join(', ');
 return suffix&&!query.toLowerCase().includes(suffix.toLowerCase())?query.replace(/, Montevideo$/,', '+suffix+', Montevideo'):query;
}
