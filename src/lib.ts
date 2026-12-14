export const TZ = "America/Argentina/Buenos_Aires";

export async function api<T = any>(path: string, opts: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = opts;
  const res = await fetch(path, {
    credentials: "same-origin",
    ...rest,
    headers: { ...(json !== undefined ? { "content-type": "application/json" } : {}), ...(rest.headers || {}) },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    /* sin cuerpo */
  }
  if (!res.ok) {
    const err = new Error(data?.error || `Error ${res.status}`) as Error & { status: number };
    err.status = res.status;
    throw err;
  }
  return data as T;
}

export function categoryIcon(category: string) {
  const c = (category || "").toLowerCase();
  if (c.startsWith("tabla")) return "🟩";
  if (c.startsWith("regla")) return "📏";
  return "🛠️";
}

export const ticket = (id: number) => `#${String(id).padStart(4, "0")}`;

export function fmtTime(d: string | Date | null) {
  if (!d) return "—";
  return new Intl.DateTimeFormat("es-AR", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(d));
}

export function fmtDateTime(d: string | Date | null) {
  if (!d) return "—";
  return new Intl.DateTimeFormat("es-AR", {
    timeZone: TZ,
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(d));
}

export function fmtDuration(ms: number) {
  const mins = Math.max(0, Math.floor(ms / 60000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h ${m}m`;
  if (h) return `${h}h ${m}m`;
  return `${m} min`;
}

export function fmtAgo(ms: number) {
  if (ms < 60000) return "Recién";
  return `Hace ${fmtDuration(ms)}`;
}

export function normalize(s: string) {
  return (s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

/** Normaliza la URL del QR para que siempre apunte a /pedir. */
export function normalizeQrUrl(custom: string) {
  let u = (custom || "").trim();
  if (!u) return window.location.origin + "/pedir";
  if (!/^https?:\/\//i.test(u)) u = "https://" + u;
  try {
    const url = new URL(u);
    const p = url.pathname.replace(/\/+$/, "");
    url.pathname = p.endsWith("/pedir") ? p : p + "/pedir";
    url.hash = "";
    return url.toString();
  } catch {
    return window.location.origin + "/pedir";
  }
}

/** Carreras desplegables de FADI - UADE. */
export const CAREERS = [
  "Diseño Gráfico",
  "Diseño Multimedia",
  "Doble Titulación de Gráfico y Multimedia",
  "Diseño Industrial",
  "Diseño de Interiores",
];

export const OTHER_CAREER = "Otra";
 
 
