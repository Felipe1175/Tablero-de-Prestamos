import type { Config, Context } from "@netlify/functions";
import { NATURAL_ORDER, buildSummary, clean, db, error, getSettings, json, query, readJson } from "../lib/shared.mts";

class ConflictError extends Error {}

async function listItems() {
  const items = await query(
    `SELECT i.id, i.code, i.name, i.category,
            COUNT(u.id) FILTER (WHERE u.status = 'AVAILABLE')::int AS available_stock,
            COUNT(u.id) FILTER (WHERE u.status <> 'MAINTENANCE')::int AS total_stock
       FROM items i
       LEFT JOIN item_units u ON u.item_id = i.id
      WHERE i.is_active = true
      GROUP BY i.id
      ORDER BY i.category, i.name`,
  );
  return json({ items, updated_at: new Date().toISOString() });
}

async function createLoan(req: Request) {
  const body = await readJson(req);
  const student_name = clean(body.student_name, 120);
  const student_id = clean(body.student_id, 40);
  const student_career = clean(body.student_career, 120);

  if (!student_name) return error("Completá tu nombre y apellido.");
  if (!student_id) return error("Completá tu legajo o DNI.");
  if (!student_career) return error("Completá tu carrera.");

  const requested = new Map<number, number>();
  for (const it of Array.isArray(body.items) ? body.items : []) {
    const id = parseInt(it?.item_id, 10);
    const qty = parseInt(it?.quantity, 10);
    if (id > 0 && qty > 0) requested.set(id, (requested.get(id) || 0) + Math.min(qty, 20));
  }
  if (!requested.size) return error("Elegí al menos un material.");

  const client = await db().pool.connect();
  try {
    await client.query("BEGIN");
    const assigned: { unit_id: number; item_id: number; item_name: string; category: string; unit_number: string }[] = [];

    for (const [itemId, qty] of [...requested.entries()].sort((a, b) => a[0] - b[0])) {
      const itemRes = await client.query("SELECT id, name, category FROM items WHERE id = $1 AND is_active = true", [itemId]);
      const item = itemRes.rows[0];
      if (!item) throw new ConflictError("Uno de los materiales elegidos ya no está disponible.");

      const unitsRes = await client.query(
        `SELECT id, unit_number FROM item_units
          WHERE item_id = $1 AND status = 'AVAILABLE'
          ORDER BY ${NATURAL_ORDER()}
          FOR UPDATE`,
        [itemId],
      );
      const free = unitsRes.rows as { id: number; unit_number: string }[];
      if (free.length < qty) {
        throw new ConflictError(
          free.length === 0
            ? `¡Uy! Otro alumno se llevó la última unidad de "${item.name}". Actualizamos la disponibilidad para que elijas de nuevo.`
            : `Solo quedan ${free.length} de "${item.name}" (pediste ${qty}). Actualizamos la disponibilidad para que ajustes tu pedido.`,
        );
      }
      for (const u of free.slice(0, qty)) {
        assigned.push({ unit_id: u.id, item_id: item.id, item_name: item.name, category: item.category, unit_number: u.unit_number });
      }
    }

    await client.query("UPDATE item_units SET status = 'LOANED' WHERE id = ANY($1::int[])", [assigned.map((a) => a.unit_id)]);

    const items_summary = buildSummary(assigned);
    const loanRes = await client.query(
      `INSERT INTO loans (student_name, student_id, student_career, items_summary)
       VALUES ($1, $2, $3, $4) RETURNING id, borrowed_at`,
      [student_name, student_id, student_career, items_summary],
    );
    const loan = loanRes.rows[0];

    for (const a of assigned) {
      await client.query(
        `INSERT INTO loan_units (loan_id, unit_id, item_id, item_name_snapshot, unit_number_snapshot)
         VALUES ($1, $2, $3, $4, $5)`,
        [loan.id, a.unit_id, a.item_id, a.item_name, a.unit_number],
      );
    }
    await client.query("COMMIT");

    return json(
      {
        loan_id: loan.id,
        student_name,
        borrowed_at: loan.borrowed_at,
        items_summary,
        assigned_units: assigned,
      },
      201,
    );
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    if (e instanceof ConflictError) return error(e.message, 409);
    console.error("createLoan failed", e);
    return error("No pudimos registrar el pedido. Probá de nuevo en unos segundos.", 500);
  } finally {
    client.release();
  }
}

export default async (req: Request, _context: Context) => {
  const path = new URL(req.url).pathname.replace(/\/+$/, "");
  try {
    if (path === "/api/public/items" && req.method === "GET") return await listItems();
    if (path === "/api/public/config" && req.method === "GET") {
      const s = await getSettings();
      return json({ custom_qr_url: s.custom_qr_url || "" });
    }
    if (path === "/api/loans" && req.method === "POST") return await createLoan(req);
    return error("Ruta no encontrada.", 404);
  } catch (e) {
    console.error(e);
    return error("Error del servidor. Probá de nuevo.", 500);
  }
};

export const config: Config = {
  path: ["/api/public/items", "/api/public/config", "/api/loans"],
};
