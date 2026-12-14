import type { Config, Context } from "@netlify/functions";
import {
  NATURAL_ORDER,
  TZ,
  buildSummary,
  clean,
  clearSessionCookie,
  createSessionCookie,
  db,
  error,
  getSettings,
  isAuthorized,
  json,
  parseUnitNumbers,
  query,
  readJson,
  safeEqual,
} from "../lib/shared.mts";

class HttpError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

const TODAY_START = `(date_trunc('day', now() AT TIME ZONE '${TZ}') AT TIME ZONE '${TZ}')`;

function hours(v: string, fallback: number) {
  const n = parseFloat(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

async function withTx<T>(fn: (c: any) => Promise<T>): Promise<T> {
  const client = await db().pool.connect();
  try {
    await client.query("BEGIN");
    const r = await fn(client);
    await client.query("COMMIT");
    return r;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/* ---------------- Dashboard ---------------- */

async function dashboard(settings: Record<string, string>) {
  const warning = hours(settings.warning_hours, 2);
  const danger = hours(settings.danger_hours, 4);

  const [metricsRows, loans, loanUnits, items, units] = await Promise.all([
    query(
      `SELECT
         (SELECT COUNT(*)::int FROM loans WHERE status = 'ACTIVE') AS active,
         (SELECT COUNT(*)::int FROM loans WHERE status = 'ACTIVE' AND now() - borrowed_at > $2::float * interval '1 hour') AS overdue,
         (SELECT COUNT(*)::int FROM loans WHERE status = 'ACTIVE'
             AND now() - borrowed_at > $1::float * interval '1 hour'
             AND now() - borrowed_at <= $2::float * interval '1 hour') AS attention,
         (SELECT COUNT(*)::int FROM loans WHERE borrowed_at >= ${TODAY_START}) AS today_borrowed,
         (SELECT COUNT(*)::int FROM loans WHERE status = 'RETURNED' AND returned_at >= ${TODAY_START}) AS today_returned,
         now() AS server_time`,
      [warning, danger],
    ),
    query(
      `SELECT id, student_name, student_id, student_career, notes, status, borrowed_at, items_summary
         FROM loans WHERE status = 'ACTIVE' ORDER BY borrowed_at ASC`,
    ),
    query(
      `SELECT lu.id, lu.loan_id, lu.unit_id, lu.item_id, lu.item_name_snapshot AS item_name,
              lu.unit_number_snapshot AS unit_number, lu.returned_at, i.category
         FROM loan_units lu
         JOIN loans l ON l.id = lu.loan_id AND l.status = 'ACTIVE'
         LEFT JOIN items i ON i.id = lu.item_id
        ORDER BY lu.item_name_snapshot, ${NATURAL_ORDER("lu.unit_number_snapshot")}`,
    ),
    query(`SELECT id, code, name, category FROM items WHERE is_active = true ORDER BY category, name`),
    query(
      `SELECT u.id, u.item_id, u.unit_number, u.status, u.notes,
              cur.loan_id, cur.student_name
         FROM item_units u
         LEFT JOIN LATERAL (
           SELECT l.id AS loan_id, l.student_name
             FROM loan_units lu JOIN loans l ON l.id = lu.loan_id
            WHERE lu.unit_id = u.id AND lu.returned_at IS NULL AND l.status = 'ACTIVE'
            ORDER BY l.borrowed_at DESC LIMIT 1
         ) cur ON true
        ORDER BY u.item_id, ${NATURAL_ORDER("u.unit_number")}`,
    ),
  ]);

  const unitsByLoan = new Map<number, any[]>();
  for (const lu of loanUnits) {
    if (!unitsByLoan.has(lu.loan_id)) unitsByLoan.set(lu.loan_id, []);
    unitsByLoan.get(lu.loan_id)!.push(lu);
  }
  const unitsByItem = new Map<number, any[]>();
  for (const u of units) {
    if (!unitsByItem.has(u.item_id)) unitsByItem.set(u.item_id, []);
    unitsByItem.get(u.item_id)!.push(u);
  }
  const m = metricsRows[0];

  return json({
    server_time: m.server_time,
    settings: {
      warning_hours: warning,
      danger_hours: danger,
      custom_qr_url: settings.custom_qr_url || "",
      admin_pin: settings.admin_pin || "",
    },
    metrics: {
      active: m.active,
      overdue: m.overdue,
      attention: m.attention,
      today_borrowed: m.today_borrowed,
      today_returned: m.today_returned,
    },
    active_loans: loans.map((l) => ({ ...l, units: unitsByLoan.get(l.id) || [] })),
    items: items.map((i) => {
      const us = unitsByItem.get(i.id) || [];
      return {
        ...i,
        units: us,
        available: us.filter((u) => u.status === "AVAILABLE").length,
        loaned: us.filter((u) => u.status === "LOANED").length,
        maintenance: us.filter((u) => u.status === "MAINTENANCE").length,
        total: us.length,
      };
    }),
  });
}

/* ---------------- Devoluciones ---------------- */

async function finalizeIfComplete(c: any, loanId: number) {
  const pending = await c.query("SELECT COUNT(*)::int AS n FROM loan_units WHERE loan_id = $1 AND returned_at IS NULL", [loanId]);
  if (pending.rows[0].n === 0) {
    await c.query("UPDATE loans SET status = 'RETURNED', returned_at = now() WHERE id = $1", [loanId]);
    return true;
  }
  return false;
}

async function returnLoan(loanId: number) {
  return withTx(async (c) => {
    const l = await c.query("SELECT id, status FROM loans WHERE id = $1 FOR UPDATE", [loanId]);
    if (!l.rows[0]) throw new HttpError("Préstamo no encontrado.", 404);
    if (l.rows[0].status === "RETURNED") throw new HttpError("Este préstamo ya fue devuelto.", 409);
    const lus = await c.query("SELECT id, unit_id FROM loan_units WHERE loan_id = $1 AND returned_at IS NULL FOR UPDATE", [loanId]);
    const unitIds = lus.rows.map((r: any) => r.unit_id).filter(Boolean);
    await c.query("UPDATE loan_units SET returned_at = now() WHERE loan_id = $1 AND returned_at IS NULL", [loanId]);
    if (unitIds.length) {
      await c.query("UPDATE item_units SET status = 'AVAILABLE' WHERE id = ANY($1::int[]) AND status = 'LOANED'", [unitIds]);
    }
    await finalizeIfComplete(c, loanId);
    return json({ ok: true, loan_id: loanId, released: unitIds.length, completed: true });
  });
}

async function returnLoanUnit(loanUnitId: number) {
  return withTx(async (c) => {
    const r = await c.query("SELECT id, loan_id, unit_id, returned_at FROM loan_units WHERE id = $1 FOR UPDATE", [loanUnitId]);
    const lu = r.rows[0];
    if (!lu) throw new HttpError("Unidad del préstamo no encontrada.", 404);
    await c.query("SELECT id FROM loans WHERE id = $1 FOR UPDATE", [lu.loan_id]);
    if (lu.returned_at) throw new HttpError("Esa unidad ya fue devuelta.", 409);
    await c.query("UPDATE loan_units SET returned_at = now() WHERE id = $1", [loanUnitId]);
    if (lu.unit_id) await c.query("UPDATE item_units SET status = 'AVAILABLE' WHERE id = $1 AND status = 'LOANED'", [lu.unit_id]);
    const completed = await finalizeIfComplete(c, lu.loan_id);
    return json({ ok: true, loan_id: lu.loan_id, completed });
  });
}

/* ---------------- Carga manual ---------------- */

async function manualLoan(req: Request) {
  const body = await readJson(req);
  const student_name = clean(body.student_name, 120);
  const student_id = clean(body.student_id, 40);
  const student_career = clean(body.student_career, 120);
  const notes = clean(body.notes, 500);
  const unitIds = [...new Set((Array.isArray(body.unit_ids) ? body.unit_ids : []).map((x: any) => parseInt(x, 10)).filter((x: number) => x > 0))];
  if (!student_name) throw new HttpError("Completá el nombre del alumno.");
  if (!student_id) throw new HttpError("Completá el legajo o DNI.");
  if (!student_career) throw new HttpError("Completá la carrera del alumno.");
  if (!unitIds.length) throw new HttpError("Elegí al menos una unidad.");

  return withTx(async (c) => {
    const r = await c.query(
      `SELECT u.id, u.unit_number, u.status, i.id AS item_id, i.name AS item_name, i.category
         FROM item_units u JOIN items i ON i.id = u.item_id
        WHERE u.id = ANY($1::int[])
        ORDER BY i.name, ${NATURAL_ORDER("u.unit_number")}
        FOR UPDATE OF u`,
      [unitIds],
    );
    if (r.rows.length !== unitIds.length) throw new HttpError("Alguna unidad elegida ya no existe.", 409);
    const busy = r.rows.filter((u: any) => u.status !== "AVAILABLE");
    if (busy.length) {
      throw new HttpError(`Ya no están disponibles: ${busy.map((u: any) => `${u.item_name} Nº ${u.unit_number}`).join(", ")}.`, 409);
    }
    await c.query("UPDATE item_units SET status = 'LOANED' WHERE id = ANY($1::int[])", [unitIds]);
    const items_summary = buildSummary(r.rows);
    const loan = (
      await c.query(
        `INSERT INTO loans (student_name, student_id, student_career, notes, items_summary)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [student_name, student_id, student_career, notes, items_summary],
      )
    ).rows[0];
    for (const u of r.rows) {
      await c.query(
        `INSERT INTO loan_units (loan_id, unit_id, item_id, item_name_snapshot, unit_number_snapshot) VALUES ($1, $2, $3, $4, $5)`,
        [loan.id, u.id, u.item_id, u.item_name, u.unit_number],
      );
    }
    return json({ loan_id: loan.id, items_summary, assigned_units: r.rows }, 201);
  });
}

/* ---------------- Stock ---------------- */

function slug(s: string) {
  return (
    s
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 40) || "material"
  );
}

async function insertUnits(c: any, itemId: number, numbers: string[]) {
  let added = 0;
  for (const n of numbers) {
    const r = await c.query("INSERT INTO item_units (item_id, unit_number) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id", [itemId, n]);
    added += r.rowCount || 0;
  }
  return added;
}

async function createItem(req: Request) {
  const body = await readJson(req);
  const name = clean(body.name, 120);
  const category = clean(body.category, 60) || "Otros";
  if (!name) throw new HttpError("Completá el nombre del material.");
  let numbers: string[];
  try {
    numbers = parseUnitNumbers(body.units);
  } catch (e: any) {
    throw new HttpError(e.message);
  }
  return withTx(async (c) => {
    const base = slug(name);
    let code = base;
    for (let i = 2; ; i++) {
      const ex = await c.query("SELECT 1 FROM items WHERE code = $1", [code]);
      if (!ex.rows.length) break;
      code = `${base}_${i}`;
    }
    const item = (await c.query("INSERT INTO items (code, name, category) VALUES ($1, $2, $3) RETURNING id", [code, name, category])).rows[0];
    const added = await insertUnits(c, item.id, numbers);
    return json({ ok: true, item_id: item.id, added }, 201);
  });
}

async function addUnits(req: Request, itemId: number) {
  const body = await readJson(req);
  let numbers: string[];
  try {
    numbers = parseUnitNumbers(body.units);
  } catch (e: any) {
    throw new HttpError(e.message);
  }
  if (!numbers.length) throw new HttpError("Escribí un número, una lista (3, 4, 5) o un rango (6-10).");
  return withTx(async (c) => {
    const it = await c.query("SELECT id FROM items WHERE id = $1", [itemId]);
    if (!it.rows.length) throw new HttpError("Material no encontrado.", 404);
    const added = await insertUnits(c, itemId, numbers);
    return json({ ok: true, added, skipped: numbers.length - added });
  });
}

async function updateUnit(req: Request, unitId: number) {
  const body = await readJson(req);
  const status = String(body.status || "");
  if (!["AVAILABLE", "MAINTENANCE"].includes(status)) throw new HttpError("Estado inválido.");
  return withTx(async (c) => {
    const u = (await c.query("SELECT id, status FROM item_units WHERE id = $1 FOR UPDATE", [unitId])).rows[0];
    if (!u) throw new HttpError("Unidad no encontrada.", 404);
    if (u.status === "LOANED") throw new HttpError("Esa unidad está prestada. Primero recibí la devolución.", 409);
    await c.query("UPDATE item_units SET status = $1 WHERE id = $2", [status, unitId]);
    return json({ ok: true });
  });
}

async function deleteUnit(unitId: number) {
  return withTx(async (c) => {
    const u = (await c.query("SELECT id, status FROM item_units WHERE id = $1 FOR UPDATE", [unitId])).rows[0];
    if (!u) throw new HttpError("Unidad no encontrada.", 404);
    if (u.status === "LOANED") throw new HttpError("No podés eliminar una unidad prestada.", 409);
    await c.query("DELETE FROM item_units WHERE id = $1", [unitId]);
    return json({ ok: true });
  });
}

async function archiveItem(itemId: number) {
  return withTx(async (c) => {
    const loaned = await c.query("SELECT COUNT(*)::int AS n FROM item_units WHERE item_id = $1 AND status = 'LOANED'", [itemId]);
    if (loaned.rows[0].n > 0) throw new HttpError("Este material tiene unidades prestadas. Recibí las devoluciones antes de quitarlo.", 409);
    await c.query("UPDATE items SET is_active = false WHERE id = $1", [itemId]);
    return json({ ok: true });
  });
}

/* ---------------- Historial ---------------- */

async function history() {
  const rows = await query(
    `SELECT id, student_name, student_id, student_career, notes, items_summary, borrowed_at, returned_at
       FROM loans WHERE status = 'RETURNED'
      ORDER BY returned_at DESC NULLS LAST, id DESC
      LIMIT 150`,
  );
  return json({ loans: rows });
}

/* ---------------- Configuración ---------------- */

async function saveSettings(req: Request, current: Record<string, string>) {
  const body = await readJson(req);
  const warning = parseFloat(body.warning_hours);
  const danger = parseFloat(body.danger_hours);
  if (!(warning > 0) || !(danger > 0)) throw new HttpError("Las horas tienen que ser números mayores a 0.");
  if (danger <= warning) throw new HttpError("Las horas de 'Demorado' tienen que ser mayores que las de 'En atención'.");
  const custom_qr_url = clean(body.custom_qr_url, 300);
  const admin_pin = clean(body.admin_pin, 32);
  if (admin_pin && admin_pin.length < 4) throw new HttpError("El PIN tiene que tener al menos 4 caracteres (o dejalo vacío para desactivarlo).");

  const values: [string, string][] = [
    ["warning_hours", String(warning)],
    ["danger_hours", String(danger)],
    ["custom_qr_url", custom_qr_url],
    ["admin_pin", admin_pin],
  ];
  for (const [k, v] of values) {
    await query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [k, v]);
  }
  const headers: Record<string, string> = {};
  if (admin_pin && admin_pin !== current.admin_pin) headers["set-cookie"] = await createSessionCookie(admin_pin);
  return json({ ok: true, pin_enabled: !!admin_pin }, 200, headers);
}

/* ---------------- Router ---------------- */

export default async (req: Request, _context: Context) => {
  const path = new URL(req.url).pathname.replace(/\/+$/, "").replace(/^\/api\/admin/, "");
  const method = req.method;

  try {
    const settings = await getSettings();
    const pinEnabled = !!settings.admin_pin;

    if (path === "/session" && method === "GET") {
      return json({ pin_enabled: pinEnabled, authorized: await isAuthorized(req, settings) });
    }
    if (path === "/login" && method === "POST") {
      if (!pinEnabled) return json({ ok: true });
      const { pin } = await readJson(req);
      if (!safeEqual(String(pin ?? "").trim(), settings.admin_pin)) return error("PIN incorrecto.", 401);
      return json({ ok: true }, 200, { "set-cookie": await createSessionCookie(settings.admin_pin) });
    }
    if (path === "/logout" && method === "POST") {
      return json({ ok: true }, 200, { "set-cookie": clearSessionCookie() });
    }

    if (!(await isAuthorized(req, settings))) return error("Ingresá el PIN del mostrador.", 401);

    let m: RegExpMatchArray | null;
    if (path === "/dashboard" && method === "GET") return await dashboard(settings);
    if (path === "/history" && method === "GET") return await history();
    if (path === "/settings" && method === "PUT") return await saveSettings(req, settings);
    if (path === "/loans" && method === "POST") return await manualLoan(req);
    if ((m = path.match(/^\/loans\/(\d+)\/return$/)) && method === "POST") return await returnLoan(+m[1]);
    if ((m = path.match(/^\/loan-units\/(\d+)\/return$/)) && method === "POST") return await returnLoanUnit(+m[1]);
    if (path === "/items" && method === "POST") return await createItem(req);
    if ((m = path.match(/^\/items\/(\d+)\/units$/)) && method === "POST") return await addUnits(req, +m[1]);
    if ((m = path.match(/^\/items\/(\d+)$/)) && method === "DELETE") return await archiveItem(+m[1]);
    if ((m = path.match(/^\/units\/(\d+)$/))) {
      if (method === "PATCH") return await updateUnit(req, +m[1]);
      if (method === "DELETE") return await deleteUnit(+m[1]);
    }
    return error("Ruta no encontrada.", 404);
  } catch (e) {
    if (e instanceof HttpError) return error(e.message, e.status);
    console.error("admin-api error", e);
    return error("Error del servidor. Probá de nuevo.", 500);
  }
};

export const config: Config = {
  path: ["/api/admin/*"],
  excludedPath: ["/api/admin/export"],
};
