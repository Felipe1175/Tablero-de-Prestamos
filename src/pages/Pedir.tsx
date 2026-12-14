import { useCallback, useEffect, useMemo, useState } from "react";
import { api, CAREERS, categoryIcon, fmtTime, OTHER_CAREER, ticket } from "../lib";

type Item = { id: number; code: string; name: string; category: string; available_stock: number; total_stock: number };
type Assigned = { unit_id: number; item_id: number; item_name: string; category: string; unit_number: string };
type LoanResult = { loan_id: number; student_name: string; borrowed_at: string; items_summary: string; assigned_units: Assigned[] };

function stockLabel(n: number) {
  if (n > 1) return { text: `● ${n} disponibles`, cls: "ok" };
  if (n === 1) return { text: "● Última disponible (1)", cls: "ok" };
  return { text: "● Sin stock por ahora", cls: "none" };
}

export default function Pedir() {
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [qty, setQty] = useState<Record<number, number>>({});
  const [form, setForm] = useState({ student_name: "", student_id: "", career_choice: "", career_other: "" });
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState<{ type: "error" | "warn"; text: string } | null>(null);
  const [result, setResult] = useState<LoanResult | null>(null);

  const load = useCallback(async (manual = false) => {
    if (manual) setRefreshing(true);
    try {
      const data = await api<{ items: Item[] }>("/api/public/items");
      setItems(data.items);
      setLoadError("");
      // recorta cantidades elegidas al stock real
      setQty((q) => {
        const next: Record<number, number> = {};
        for (const it of data.items) {
          const v = Math.min(q[it.id] || 0, it.available_stock);
          if (v > 0) next[it.id] = v;
        }
        return next;
      });
    } catch (e: any) {
      setLoadError("No pudimos cargar la disponibilidad. Revisá tu conexión y tocá Actualizar.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const selected = useMemo(() => items.filter((i) => (qty[i.id] || 0) > 0), [items, qty]);
  const totalSelected = selected.reduce((a, i) => a + qty[i.id], 0);
  const effectiveCareer = form.career_choice === OTHER_CAREER ? form.career_other.trim() : form.career_choice.trim();
  const canSubmit =
    !!form.student_name.trim() && !!form.student_id.trim() && !!effectiveCareer && totalSelected > 0;

  const step = (item: Item, delta: number) => {
    setQty((q) => {
      const v = Math.max(0, Math.min(item.available_stock, (q[item.id] || 0) + delta));
      return { ...q, [item.id]: v };
    });
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    if (!form.student_name.trim()) return setMsg({ type: "error", text: "Completá tu nombre y apellido." });
    if (!form.student_id.trim()) return setMsg({ type: "error", text: "Completá tu legajo o DNI." });
    if (!effectiveCareer) {
      return setMsg({
        type: "error",
        text: form.career_choice === OTHER_CAREER ? "Escribí cuál es tu carrera." : "Seleccioná tu carrera.",
      });
    }
    if (!totalSelected) return setMsg({ type: "error", text: "Elegí al menos un material con el botón +." });
    setSubmitting(true);
    try {
      const data = await api<LoanResult>("/api/loans", {
        method: "POST",
        json: {
          student_name: form.student_name,
          student_id: form.student_id,
          student_career: effectiveCareer,
          items: selected.map((i) => ({ item_id: i.id, quantity: qty[i.id] })),
        },
      });
      setResult(data);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err: any) {
      if (err.status === 409) {
        setMsg({ type: "warn", text: err.message });
        await load();
      } else {
        setMsg({ type: "error", text: err.message || "No pudimos enviar tu pedido. Probá de nuevo." });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const reset = () => {
    setResult(null);
    setQty({});
    setForm({ student_name: "", student_id: "", career_choice: "", career_other: "" });
    setMsg(null);
    load();
  };

  if (result) return <Ticket result={result} onNew={reset} />;

  return (
    <div className="student">
      <header className="s-hero">
        <div className="s-brand">
          <span className="logo-mark">F</span>
          <div>
            <strong>FADI · UADE</strong>
            <small>Facultad de Diseño</small>
          </div>
        </div>
        <h1>Tablero de Préstamos</h1>
        <p>Elegí lo que necesitás, te asignamos los números y retirás en el mostrador.</p>
      </header>

      <form className="s-main" onSubmit={submit} noValidate>
        <section className="card">
          <div className="step-title">
            <span className="step-num">1</span>
            <h2>Tus datos</h2>
          </div>
          <label className="field">
            <span>Nombre y Apellido *</span>
            <input
              value={form.student_name}
              onChange={(e) => setForm({ ...form, student_name: e.target.value })}
              placeholder="Ej: Martina González"
              autoComplete="name"
              required
            />
          </label>
          <label className="field">
            <span>Legajo o DNI *</span>
            <input
              value={form.student_id}
              onChange={(e) => setForm({ ...form, student_id: e.target.value })}
              placeholder="Ej: 1123456"
              inputMode="numeric"
              required
            />
          </label>
          <label className="field">
            <span>Carrera *</span>
            <select
              value={form.career_choice}
              onChange={(e) => setForm({ ...form, career_choice: e.target.value, career_other: e.target.value === OTHER_CAREER ? form.career_other : "" })}
              required
            >
              <option value="" disabled>Seleccioná tu carrera…</option>
              {CAREERS.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
              <option value={OTHER_CAREER}>Otra</option>
            </select>
          </label>
          {form.career_choice === OTHER_CAREER && (
            <label className="field">
              <span>Especificá tu carrera *</span>
              <input
                type="text"
                value={form.career_other}
                onChange={(e) => setForm({ ...form, career_other: e.target.value })}
                placeholder="Escribí tu carrera…"
                autoComplete="off"
                autoFocus
                required
              />
            </label>
          )}
        </section>

        <section className="card">
          <div className="step-title between">
            <div className="row">
              <span className="step-num">2</span>
              <h2>Materiales disponibles</h2>
            </div>
            <button type="button" className="btn ghost sm" onClick={() => load(true)} disabled={refreshing}>
              {refreshing ? "Actualizando…" : "🔄 Actualizar"}
            </button>
          </div>

          {loading && <div className="skeleton-list">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton" />)}</div>}
          {loadError && <div className="alert error">{loadError}</div>}
          {!loading && !loadError && items.length === 0 && <p className="muted">No hay materiales cargados por ahora.</p>}

          <div className="item-list">
            {items.map((it) => {
              const st = stockLabel(it.available_stock);
              const q = qty[it.id] || 0;
              const out = it.available_stock === 0;
              return (
                <div key={it.id} className={`item-card ${out ? "out" : ""} ${q ? "picked" : ""}`}>
                  <div className="item-icon">{categoryIcon(it.category)}</div>
                  <div className="item-info">
                    <strong>{it.name}</strong>
                    <span className={`stock ${st.cls}`}>{st.text}</span>
                  </div>
                  <div className="stepper">
                    <button type="button" aria-label={`Quitar ${it.name}`} onClick={() => step(it, -1)} disabled={q === 0}>
                      −
                    </button>
                    <output>{q}</output>
                    <button
                      type="button"
                      aria-label={`Agregar ${it.name}`}
                      onClick={() => step(it, 1)}
                      disabled={out || q >= it.available_stock}
                    >
                      +
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="card">
          <div className="step-title">
            <span className="step-num">3</span>
            <h2>Confirmá tu pedido</h2>
          </div>
          {selected.length === 0 ? (
            <p className="muted">Todavía no elegiste materiales. Sumalos con el botón +.</p>
          ) : (
            <div className="summary">
              <h3>Resumen</h3>
              <ul>
                {selected.map((i) => (
                  <li key={i.id}>
                    <span>
                      {categoryIcon(i.category)} {i.name}
                    </span>
                    <b>× {qty[i.id]}</b>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {msg && <div className={`alert ${msg.type}`}>{msg.text}</div>}

          <button type="submit" className="btn primary xl" disabled={submitting || !canSubmit}>
            {submitting ? "Asignando números…" : `Pedir ${totalSelected ? `(${totalSelected})` : ""}`}
          </button>
          {!canSubmit && !submitting && (
            <p className="fine">Completá nombre, legajo/DNI, carrera y elegí al menos un material para confirmar.</p>
          )}
          <p className="fine">Te asignamos automáticamente los números disponibles más bajos.</p>
        </section>
      </form>
      <footer className="s-foot">FADI - UADE · Tablero de Préstamos</footer>
    </div>
  );
}

function Ticket({ result, onNew }: { result: LoanResult; onNew: () => void }) {
  return (
    <div className="student">
      <header className="s-hero compact">
        <div className="s-brand">
          <span className="logo-mark">F</span>
          <div>
            <strong>FADI · UADE</strong>
            <small>Préstamo confirmado</small>
          </div>
        </div>
      </header>
      <main className="s-main">
        <section className="card ticket">
          <div className="ticket-top">
            <span className="check">✓</span>
            <div>
              <small>Ticket</small>
              <div className="ticket-num">{ticket(result.loan_id)}</div>
            </div>
            <div className="ticket-time">{fmtTime(result.borrowed_at)} hs</div>
          </div>
          <p className="ticket-name">
            ¡Listo, <strong>{result.student_name}</strong>!
          </p>

          <div className="assigned">
            <h2>🎯 Materiales asignados a tu nombre</h2>
            <ul>
              {result.assigned_units.map((u) => (
                <li key={u.unit_id}>
                  <span className="a-name">
                    {categoryIcon(u.category)} {u.item_name}
                  </span>
                  <span className="num-badge">Nº {u.unit_number}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="next-steps">
            <p>
              👉 <strong>Acercate al mostrador</strong> y retirá exactamente esos números.
            </p>
            <p>
              ↩️ Para devolver, <strong>no hace falta escanear ningún QR ni llenar formularios</strong>: entregalos en el mostrador y listo.
            </p>
          </div>
          <p className="fine">Podés sacarle una captura a esta pantalla.</p>
        </section>
        <button className="btn ghost xl" onClick={onNew}>
          Hacer otro pedido
        </button>
      </main>
    </div>
  );
}
