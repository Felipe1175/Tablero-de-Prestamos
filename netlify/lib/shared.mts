import { getDatabase } from "@netlify/database";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const TZ = "America/Argentina/Buenos_Aires";

export function db() {
  return getDatabase();
}

export async function query<T = any>(text: string, params: unknown[] = []): Promise<T[]> {
  const res = await db().pool.query(text, params as any[]);
  return res.rows as T[];
}

/** Orden natural de unit_number: 1, 2, 3, ..., 10 (los no numéricos al final). */
export const NATURAL_ORDER = (col = "unit_number") =>
  `(CASE WHEN ${col} ~ '^[0-9]+$' THEN ${col}::numeric END) ASC NULLS LAST, ${col} ASC`;

export function json(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

export function error(message: string, status = 400) {
  return json({ error: message }, status);
}

export async function readJson(req: Request): Promise<any> {
  try {
    return await req.json();
  } catch {
    return {};
  }
}

export function clean(v: unknown, max = 200): string {
  return String(v ?? "").trim().slice(0, max);
}

export async function getSettings(): Promise<Record<string, string>> {
  const rows = await query<{ key: string; value: string }>("SELECT key, value FROM settings");
  const s: Record<string, string> = { warning_hours: "2", danger_hours: "4", custom_qr_url: "", admin_pin: "" };
  for (const r of rows) s[r.key] = r.value;
  return s;
}

/** Parsea "6", "3, 4, 5", "6-10" o combinaciones "1-3, 7". */
export function parseUnitNumbers(input: unknown): string[] {
  const out: string[] = [];
  for (const raw of String(input ?? "").split(/[,;\s]+/)) {
    const part = raw.trim().replace(/^n[ºo°]?\.?/i, "");
    if (!part) continue;
    const m = part.match(/^(\d+)-(\d+)$/);
    if (m) {
      let a = parseInt(m[1], 10);
      let b = parseInt(m[2], 10);
      if (a > b) [a, b] = [b, a];
      if (b - a > 200) throw new Error("El rango es demasiado grande (máximo 200 unidades).");
      for (let i = a; i <= b; i++) out.push(String(i));
    } else {
      if (part.length > 20) throw new Error(`Número inválido: ${part}`);
      out.push(/^\d+$/.test(part) ? String(parseInt(part, 10)) : part);
    }
  }
  return [...new Set(out)];
}

/* ---------------- Sesión de mostrador (cookie firmada) ---------------- */

const COOKIE = "fadi_admin";
const MAX_AGE = 60 * 60 * 24 * 30; // 30 días

async function getSessionSecret(): Promise<string> {
  const candidate = randomBytes(32).toString("hex");
  await query("INSERT INTO settings (key, value) VALUES ('session_secret', $1) ON CONFLICT DO NOTHING", [candidate]);
  const rows = await query<{ value: string }>("SELECT value FROM settings WHERE key = 'session_secret'");
  return rows[0]?.value || candidate;
}

function sign(secret: string, pin: string, exp: number) {
  return createHmac("sha256", secret).update(`${exp}.${pin}`).digest("hex");
}

export async function createSessionCookie(pin: string): Promise<string> {
  const secret = await getSessionSecret();
  const exp = Math.floor(Date.now() / 1000) + MAX_AGE;
  const value = `${exp}.${sign(secret, pin, exp)}`;
  return `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${MAX_AGE}`;
}

export function clearSessionCookie(): string {
  return `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

function readCookie(req: Request, name: string): string | null {
  const header = req.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return null;
}

/** true si no hay PIN configurado o si la cookie firmada es válida. */
export async function isAuthorized(req: Request, settings?: Record<string, string>): Promise<boolean> {
  const s = settings ?? (await getSettings());
  const pin = s.admin_pin || "";
  if (!pin) return true;
  const raw = readCookie(req, COOKIE);
  if (!raw) return false;
  const [expStr, sig] = raw.split(".");
  const exp = parseInt(expStr, 10);
  if (!exp || !sig || exp < Date.now() / 1000) return false;
  const secret = await getSessionSecret();
  const expected = Buffer.from(sign(secret, pin, exp), "hex");
  const given = Buffer.from(sig, "hex");
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export function safeEqual(a: string, b: string) {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/* ---------------- Formato en hora Argentina ---------------- */

export function fmtAR(d: Date | string | null): string {
  if (!d) return "";
  return new Intl.DateTimeFormat("es-AR", {
    timeZone: TZ,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(d));
}

export function fmtDuration(ms: number): string {
  const mins = Math.max(0, Math.floor(ms / 60000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h ${m}m`;
  return h ? `${h}h ${m}m` : `${m} min`;
}

export const ticket = (id: number) => `#${String(id).padStart(4, "0")}`;

export function buildSummary(units: { item_name: string; unit_number: string }[]) {
  return units.map((u) => `${u.item_name} Nº ${u.unit_number}`).join(", ");
}
