import type { Config, Context } from "@netlify/functions";
import ExcelJS from "exceljs";
import { NATURAL_ORDER, TZ, error, fmtAR, fmtDuration, getSettings, isAuthorized, query, ticket } from "../lib/shared.mts";

export default async (req: Request, _context: Context) => {
  try {
    const settings = await getSettings();
    if (!(await isAuthorized(req, settings))) return error("Ingresá el PIN del mostrador.", 401);

    const scope = new URL(req.url).searchParams.get("scope") === "returned" ? "returned" : "all";
    const loans = await query(
      `SELECT id, student_name, student_id, student_career, notes, status, borrowed_at, returned_at, items_summary, now() AS now
         FROM loans ${scope === "returned" ? "WHERE status = 'RETURNED'" : ""}
        ORDER BY borrowed_at DESC`,
    );
    const units = await query(
      `SELECT loan_id, item_name_snapshot, unit_number_snapshot, returned_at FROM loan_units
        ORDER BY loan_id, item_name_snapshot, ${NATURAL_ORDER("unit_number_snapshot")}`,
    );
    const byLoan = new Map<number, any[]>();
    for (const u of units) {
      if (!byLoan.has(u.loan_id)) byLoan.set(u.loan_id, []);
      byLoan.get(u.loan_id)!.push(u);
    }

    const wb = new ExcelJS.Workbook();
    wb.creator = "FADI - UADE · Tablero de Préstamos";
    wb.title = "Tablero de Préstamos · FADI - UADE";
    wb.created = new Date();
    const ws = wb.addWorksheet(scope === "returned" ? "Devoluciones" : "Préstamos", { views: [{ state: "frozen", ySplit: 1 }] });
    ws.columns = [
      { header: "Ticket", key: "ticket", width: 10 },
      { header: "Estado", key: "status", width: 12 },
      { header: "Alumno", key: "name", width: 28 },
      { header: "Legajo / DNI", key: "sid", width: 16 },
      { header: "Carrera", key: "career", width: 28 },
      { header: "Materiales y números", key: "summary", width: 60 },
      { header: "Números asignados", key: "numbers", width: 22 },
      { header: "Pendientes", key: "pending", width: 28 },
      { header: "Retiró (hora AR)", key: "borrowed", width: 19 },
      { header: "Devolvió (hora AR)", key: "returned", width: 19 },
      { header: "Duración", key: "duration", width: 14 },
      { header: "Notas", key: "notes", width: 30 },
    ];
    for (const l of loans) {
      const us = byLoan.get(l.id) || [];
      const end = l.returned_at ? new Date(l.returned_at) : new Date(l.now);
      ws.addRow({
        ticket: ticket(l.id),
        status: l.status === "ACTIVE" ? "En préstamo" : "Devuelto",
        name: l.student_name,
        sid: l.student_id,
        career: l.student_career,
        summary: l.items_summary,
        numbers: us.map((u) => `Nº ${u.unit_number_snapshot}`).join(", "),
        pending: us.filter((u) => !u.returned_at).map((u) => `${u.item_name_snapshot} Nº ${u.unit_number_snapshot}`).join(", "),
        borrowed: fmtAR(l.borrowed_at),
        returned: fmtAR(l.returned_at),
        duration: fmtDuration(end.getTime() - new Date(l.borrowed_at).getTime()) + (l.returned_at ? "" : " (en curso)"),
        notes: l.notes,
      });
    }
    const header = ws.getRow(1);
    header.font = { bold: true, color: { argb: "FFFFFFFF" } };
    header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEA580C" } };
    header.alignment = { vertical: "middle" };
    header.height = 22;
    ws.autoFilter = { from: "A1", to: "L1" };
    ws.getColumn("summary").alignment = { wrapText: true, vertical: "top" };

    const buffer = await wb.xlsx.writeBuffer();
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
    const filename = `${scope === "returned" ? "devoluciones" : "prestamos"}-fadi-${day}.xlsx`;
    return new Response(buffer as ArrayBuffer, {
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": `attachment; filename="${filename}"`,
        "cache-control": "no-store",
      },
    });
  } catch (e) {
    console.error("export failed", e);
    return error("No pudimos generar el Excel.", 500);
  }
};

export const config: Config = { path: "/api/admin/export" };
