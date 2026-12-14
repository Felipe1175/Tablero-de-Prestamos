import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, CAREERS, categoryIcon, fmtAgo, fmtDateTime, fmtDuration, fmtTime, normalize, OTHER_CAREER, ticket } from "../lib";

type LoanUnit = { id: number; loan_id: number; unit_id: number | null; item_id: number; item_name: string; unit_number: string; returned_at: string | null; category: string | null };
type Loan = { id: number; student_name: string; student_id: string; student_career: string; notes: string; borrowed_at: string; items_summary: string; units: LoanUnit[] };
type Unit = { id: number; item_id: number; unit_number: string; status: "AVAILABLE" | "LOANED" | "MAINTENANCE"; notes: string; loan_id: number | null; student_name: string | null };
type Item = { id: number; code: string; name: string; category: string; units: Unit[]; available: number; loaned: number; maintenance: number; total: number };
type Settings = { warning_hours: number; danger_hours: number; custom_qr_url: string; admin_pin: string };
type Dashboard = {
  server_time: string;
  settings: Settings;
  metrics: { active: number; overdue: number; attention: number; today_borrowed: number; today_returned: number };
  active_loans: Loan[];
  items: Item[];
};
type HistoryLoan = { id: number; student_name: string; student_id: string; student_career: string; notes: string; items_summary: string; borrowed_at: string; returned_at: string };

type Level = "ok" | "warn" | "danger";
const HOUR = 3600000;

/* ---------------- Gate con PIN ---------------- */

export default function Admin() {
  const [state, setState] = useState<"loading" | "locked" | "open">("loading");
  const [pinEnabled, setPinEnabled] = useState(false);

  const check = useCallback(async () => {
    try {
      const s = await api<{ pin_enabled: boolean; authorized: boolean }>("/api/admin/session");
      setPinEnabled(s.pin_enabled);
      setState(s.authorized ? "open" : "locked");
    } catch {
      setState("locked");
    }
  }, []);
  useEffect(() => {
    check();
  }, [check]);

  if (state === "loading") return <div className="center-screen"><div className="spinner" /></div>;
  if (state === "locked") return <PinScreen onOk={check} />;
  return <Panel pinEnabled={pinEnabled} onLocked={() => setState("locked")} onPinChange={setPinEnabled} />;
}

function PinScreen({ onOk }: { onOk: () => void }) {
  const [pin, setPin] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await api("/api/admin/login", { method: "POST", json: { pin } });
      onOk();
    } catch (e: any) {
      setErr(e.message);
      setPin("");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="center-screen pin-bg">
      <form className="card pin-card" onSubmit={submit}>
        <span className="logo-mark lg">F</span>
        <h1>Tablero de Préstamos</h1>
        <p className="muted">Ingresá el PIN del mostrador para continuar.</p>
        <input
          className="pin-input"
          type="password"
          inputMode="numeric"
          autoFocus
          value={pin}
          onChange={(e) => setPin(e.target.value)}
          placeholder="••••"
          aria-label="PIN"
        />
        {err && <div className="alert error">{err}</div>}
        <button className="btn primary xl" disabled={busy || !pin}>
          {busy ? "Verificando…" : "🔓 Entrar"}
        </button>
        <a className="link" href="/pedir">
          Ir a la vista del alumno
        </a>
      </form>
    </div>
  );
}

/* ---------------- Sonido ---------------- */

let audioCtx: AudioContext | null = null;
function chime() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || (window as any).webkitAudioContext)();
    const now = audioCtx.currentTime;
    [660, 880].forEach((f, i) => {
      const o = audioCtx!.createOscillator();
      const g = audioCtx!.createGain();
      o.type = "sine";
      o.frequency.value = f;
      g.gain.setValueAtTime(0, now + i * 0.16);
      g.gain.linearRampToValueAtTime(0.12, now + i * 0.16 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.16 + 0.45);
      o.connect(g).connect(audioCtx!.destination);
      o.start(now + i * 0.16);
      o.stop(now + i * 0.16 + 0.5);
    });
  } catch {
    /* sin audio */
  }
}

/* ---------------- Panel ---------------- */

function Panel({ pinEnabled, onLocked, onPinChange }: { pinEnabled: boolean; onLocked: () => void; onPinChange: (v: boolean) => void }) {
  const [data, setData] = useState<Dashboard | null>(null);
  const [offset, setOffset] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [tab, setTab] = useState<"active" | "stock" | "history">("active");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | Level>("all");
  const [sort, setSort] = useState<"old" | "new" | "name">("old");
  const [sound, setSound] = useState(() => localStorage.getItem("fadi_sound") === "1");
  const [modal, setModal] = useState<null | "manual" | "item" | "config">(null);
  const [toast, setToast] = useState<{ text: string; type: "ok" | "error" } | null>(null);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [loadErr, setLoadErr] = useState("");
  const maxIdRef = useRef<number | null>(null);
  const soundRef = useRef(sound);
  soundRef.current = sound;

  const notify = useCallback((text: string, type: "ok" | "error" = "ok") => {
    setToast({ text, type });
    window.setTimeout(() => setToast((t) => (t?.text === text ? null : t)), 3500);
  }, []);

  const load = useCallback(async () => {
    try {
      const d = await api<Dashboard>("/api/admin/dashboard");
      setOffset(new Date(d.server_time).getTime() - Date.now());
      setNow(Date.now());
      const maxId = d.active_loans.reduce((m, l) => Math.max(m, l.id), 0);
      if (maxIdRef.current !== null && maxId > maxIdRef.current) {
        if (soundRef.current) chime();
        const newest = d.active_loans.find((l) => l.id === maxId);
        if (newest) notify(`🆕 Nuevo pedido ${ticket(newest.id)} · ${newest.student_name}`);
      }
      maxIdRef.current = Math.max(maxIdRef.current ?? 0, maxId);
      setData(d);
      setLoadErr("");
    } catch (e: any) {
      if (e.status === 401) return onLocked();
      setLoadErr("Sin conexión con el servidor. Reintentando…");
    }
  }, [notify, onLocked]);

  useEffect(() => {
    load();
    const poll = window.setInterval(load, 10000);
    const tick = window.setInterval(() => setNow(Date.now()), 15000);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(tick);
    };
  }, [load]);

  const serverNow = now + offset;
  const settings = data?.settings;

  const level = useCallback(
    (l: Loan): Level => {
      if (!settings) return "ok";
      const h = (serverNow - new Date(l.borrowed_at).getTime()) / HOUR;
      if (h > settings.danger_hours) return "danger";
      if (h > settings.warning_hours) return "warn";
      return "ok";
    },
    [settings, serverNow],
  );

  const loans = useMemo(() => {
    if (!data) return [];
    const q = normalize(search.trim());
    const numMatch = q.match(/^(?:n\s*[ºo°.]?\s*)?(\d+)$/);
    let list = data.active_loans.filter((l) => {
      if (filter !== "all" && level(l) !== filter) return false;
      if (!q) return true;
      const pending = l.units.filter((u) => !u.returned_at);
      if (numMatch) {
        if (pending.some((u) => u.unit_number === String(parseInt(numMatch[1], 10)) || u.unit_number === numMatch[1])) return true;
        if (normalize(l.student_id).includes(q)) return true;
        return String(l.id) === String(parseInt(numMatch[1], 10));
      }
      const hay = normalize([l.student_name, l.student_id, l.student_career, l.notes, ...pending.map((u) => `${u.item_name} nº ${u.unit_number}`)].join(" | "));
      return hay.includes(q);
    });
    list = [...list].sort((a, b) => {
      if (sort === "name") return a.student_name.localeCompare(b.student_name, "es");
      const d = new Date(a.borrowed_at).getTime() - new Date(b.borrowed_at).getTime();
      return sort === "old" ? d : -d;
    });
    return list;
  }, [data, search, filter, sort, level]);

  const counts = useMemo(() => {
    const c = { all: 0, ok: 0, warn: 0, danger: 0 };
    for (const l of data?.active_loans || []) {
      c.all++;
      c[level(l)]++;
    }
    return c;
  }, [data, level]);

  const run = async (key: string, fn: () => Promise<any>, okMsg?: string) => {
    setBusy((b) => ({ ...b, [key]: true }));
    try {
      await fn();
      if (okMsg) notify(okMsg);
      await load();
    } catch (e: any) {
      if (e.status === 401) return onLocked();
      notify(e.message || "Algo salió mal.", "error");
      await load();
    } finally {
      setBusy((b) => ({ ...b, [key]: false }));
    }
  };

  const toggleSound = () => {
    const v = !sound;
    setSound(v);
    localStorage.setItem("fadi_sound", v ? "1" : "0");
    if (v) chime();
  };

  const logout = async () => {
    await api("/api/admin/logout", { method: "POST" }).catch(() => {});
    onLocked();
  };

  const m = data?.metrics;

  return (
    <div className="admin">
      <header className="topbar">
        <div className="brand">
          <span className="logo-mark">F</span>
          <span>
            <b>FADI</b> <span className="sep">|</span> Tablero de Préstamos
          </span>
        </div>
        <nav className="top-actions">
          <a className="btn top" href="/pedir" target="_blank" rel="noreferrer">📱 Vista Alumno</a>
          <button className="btn top" onClick={() => setModal("manual")}>➕ Carga Manual</button>
          <a className="btn top" href="/imprimir-qr" target="_blank" rel="noreferrer">🖨️ Cartel QR</a>
          <a className="btn top" href="/api/admin/export" download>📊 Excel</a>
          <button className="btn top" onClick={() => setModal("config")}>⚙️ Config</button>
          <button className={`btn top icon ${sound ? "on" : ""}`} onClick={toggleSound} title={sound ? "Sonido activado" : "Activar sonido de nuevos pedidos"}>
            {sound ? "🔔" : "🔕"}
          </button>
          {pinEnabled && (
            <button className="btn top icon" onClick={logout} title="Cerrar sesión">🔒</button>
          )}
        </nav>
      </header>

      <main className="admin-main">
        {loadErr && <div className="alert warn">{loadErr}</div>}

        <section className="metrics">
          <div className="metric blue">
            <span className="m-label">En Préstamo Ahora</span>
            <span className="m-value">{m?.active ?? "–"}</span>
            <span className="m-sub">préstamos activos</span>
          </div>
          <div className={`metric red ${m && m.overdue > 0 ? "alerting" : ""}`}>
            <span className="m-label">Demorados</span>
            <span className="m-value">{m?.overdue ?? "–"}</span>
            <span className="m-sub">
              {m && m.overdue > 0 ? <span className="blink-tag">¡Atención requerida!</span> : `más de ${settings?.danger_hours ?? 4} h`}
            </span>
          </div>
          <div className="metric amber">
            <span className="m-label">En Atención</span>
            <span className="m-value">{m?.attention ?? "–"}</span>
            <span className="m-sub">más de {settings?.warning_hours ?? 2} h</span>
          </div>
          <div className="metric green">
            <span className="m-label">Movimientos Hoy</span>
            <span className="m-value">
              {m ? m.today_borrowed : "–"}
              <small> / {m ? m.today_returned : "–"}</small>
            </span>
            <span className="m-sub">pedidos / devueltos</span>
          </div>
        </section>

        <div className="tabs" role="tablist">
          <button role="tab" className={tab === "active" ? "active" : ""} onClick={() => setTab("active")}>
            Préstamos Activos <span className="pill">{counts.all}</span>
          </button>
          <button role="tab" className={tab === "stock" ? "active" : ""} onClick={() => setTab("stock")}>
            Stock y Unidades Numeradas
          </button>
          <button role="tab" className={tab === "history" ? "active" : ""} onClick={() => setTab("history")}>
            Historial de Devoluciones
          </button>
        </div>

        {!data ? (
          <div className="center-pad"><div className="spinner" /></div>
        ) : tab === "active" ? (
          <section>
            <div className="toolbar">
              <input
                className="search"
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="🔎 Buscar alumno, legajo/DNI, material o número (ej: 3 o Nº 3)"
              />
              <div className="filters">
                {([
                  ["all", "Todos"],
                  ["danger", "🔴 Demorados"],
                  ["warn", "🟡 En Atención"],
                  ["ok", "🟢 En Término"],
                ] as const).map(([k, label]) => (
                  <button key={k} className={`chip-filter ${filter === k ? "active" : ""}`} onClick={() => setFilter(k)}>
                    {label} <span>{counts[k]}</span>
                  </button>
                ))}
              </div>
              <select value={sort} onChange={(e) => setSort(e.target.value as any)} aria-label="Orden">
                <option value="old">Más antiguos primero</option>
                <option value="new">Más recientes</option>
                <option value="name">Nombre A-Z</option>
              </select>
            </div>

            {loans.length === 0 ? (
              <div className="empty">
                {data.active_loans.length === 0 ? (
                  <>
                    <div className="empty-icon">✨</div>
                    <p>No hay préstamos activos. ¡Todo devuelto!</p>
                  </>
                ) : (
                  <p>No hay préstamos que coincidan con la búsqueda o el filtro.</p>
                )}
              </div>
            ) : (
              <div className="loan-grid">
                {loans.map((l) => {
                  const lv = level(l);
                  const pending = l.units.filter((u) => !u.returned_at);
                  const returned = l.units.filter((u) => u.returned_at);
                  const elapsed = serverNow - new Date(l.borrowed_at).getTime();
                  return (
                    <article key={l.id} className={`loan-card lv-${lv}`}>
                      <div className="loan-head">
                        <div>
                          <div className="loan-name">{l.student_name}</div>
                          <div className="loan-meta">
                            {ticket(l.id)} · Legajo/DNI {l.student_id}
                            {l.student_career && <> · 🎓 {l.student_career}</>} · retiró {fmtTime(l.borrowed_at)} hs
                          </div>
                        </div>
                        <span className={`time-badge lv-${lv}`}>{fmtAgo(elapsed)}</span>
                      </div>
                      {l.notes && <div className="loan-notes">📝 {l.notes}</div>}
                      <div className="unit-chips">
                        {pending.map((u) => (
                          <span key={u.id} className="loan-chip">
                            <span>{categoryIcon(u.category || "")} {u.item_name}</span>
                            <b className="nbadge">Nº {u.unit_number}</b>
                            {pending.length > 1 && (
                              <button
                                className="mini-ok"
                                title={`Devolver solo ${u.item_name} Nº ${u.unit_number}`}
                                disabled={busy[`lu${u.id}`]}
                                onClick={() => run(`lu${u.id}`, () => api(`/api/admin/loan-units/${u.id}/return`, { method: "POST" }), `Recibido ${u.item_name} Nº ${u.unit_number}`)}
                              >
                                ✓
                              </button>
                            )}
                          </span>
                        ))}
                        {returned.map((u) => (
                          <span key={u.id} className="loan-chip done" title={`Devuelto ${fmtTime(u.returned_at)} hs`}>
                            <s>{u.item_name} Nº {u.unit_number}</s> ✓
                          </span>
                        ))}
                      </div>
                      <button
                        className="btn success block"
                        disabled={busy[`l${l.id}`]}
                        onClick={() => run(`l${l.id}`, () => api(`/api/admin/loans/${l.id}/return`, { method: "POST" }), `${ticket(l.id)} devuelto por ${l.student_name}`)}
                      >
                        {busy[`l${l.id}`] ? "Registrando…" : pending.length > 1 ? "✓ Recibir Todo" : "✓ Recibir Devolución"}
                      </button>
                    </article>
                  );
                })}
              </div>
            )}
            <p className="fine center">Se actualiza solo cada 10 segundos.</p>
          </section>
        ) : tab === "stock" ? (
          <StockTab items={data.items} run={run} busy={busy} onNew={() => setModal("item")} />
        ) : (
          <HistoryTab onLocked={onLocked} />
        )}
      </main>

      {modal === "manual" && data && (
        <ManualModal items={data.items} onClose={() => setModal(null)} onDone={(msg) => { setModal(null); notify(msg); load(); }} />
      )}
      {modal === "item" && (
        <NewItemModal onClose={() => setModal(null)} onDone={(msg) => { setModal(null); notify(msg); load(); }} />
      )}
      {modal === "config" && data && (
        <ConfigModal
          settings={data.settings}
          onClose={() => setModal(null)}
          onDone={(pinOn) => {
            setModal(null);
            onPinChange(pinOn);
            notify("Configuración guardada");
            load();
          }}
        />
      )}
      {toast && <div className={`toast ${toast.type}`}>{toast.text}</div>}
    </div>
  );
}

/* ---------------- Stock ---------------- */

function StockTab({ items, run, busy, onNew }: { items: Item[]; run: (k: string, fn: () => Promise<any>, ok?: string) => Promise<void>; busy: Record<string, boolean>; onNew: () => void }) {
  const [adding, setAdding] = useState<Record<number, string>>({});

  const add = (it: Item) => {
    const v = (adding[it.id] || "").trim();
    if (!v) return;
    run(`add${it.id}`, async () => {
      const r = await api<{ added: number; skipped: number }>(`/api/admin/items/${it.id}/units`, { method: "POST", json: { units: v } });
      setAdding((a) => ({ ...a, [it.id]: "" }));
      return r;
    }, `Unidades agregadas a ${it.name}`);
  };

  return (
    <section>
      <div className="toolbar between">
        <div className="legend">
          <span><i className="dot green" /> Disponible (clic = mantenimiento)</span>
          <span><i className="dot blue" /> Prestada</span>
          <span><i className="dot slate" /> Mantenimiento (clic = reactivar)</span>
        </div>
        <button className="btn primary" onClick={onNew}>➕ Nuevo Tipo de Material</button>
      </div>
      <div className="stock-grid">
        {items.map((it) => (
          <article key={it.id} className="card stock-card">
            <div className="stock-head">
              <div className="item-icon sm">{categoryIcon(it.category)}</div>
              <div className="grow">
                <strong>{it.name}</strong>
                <small className="muted">{it.category}</small>
              </div>
              <button
                className="icon-btn"
                title="Quitar este material del catálogo"
                onClick={() => {
                  if (confirm(`¿Quitar "${it.name}" del catálogo? El historial se conserva.`)) run(`arch${it.id}`, () => api(`/api/admin/items/${it.id}`, { method: "DELETE" }), "Material quitado");
                }}
              >
                🗑️
              </button>
            </div>
            <div className="stock-stats">
              <div><b className="t-green">{it.available}</b><span>Disponibles</span></div>
              <div><b className="t-blue">{it.loaned}</b><span>En uso</span></div>
              <div><b>{it.total}</b><span>Total</span></div>
            </div>
            <div className="units">
              {it.units.length === 0 && <span className="muted">Sin unidades. Agregá números abajo.</span>}
              {it.units.map((u) => {
                if (u.status === "LOANED") {
                  const first = (u.student_name || "").split(" ")[0];
                  return (
                    <span key={u.id} className="ucell loaned" title={`${u.student_name || "—"}${u.loan_id ? ` · Ticket ${ticket(u.loan_id)}` : ""}`}>
                      Nº {u.unit_number}
                      {first && <small>{first}</small>}
                    </span>
                  );
                }
                const avail = u.status === "AVAILABLE";
                return (
                  <span key={u.id} className={`ucell ${avail ? "available" : "maint"}`}>
                    <button
                      className="ucell-main"
                      disabled={busy[`u${u.id}`]}
                      title={avail ? "Pasar a mantenimiento" : "Reactivar como disponible"}
                      onClick={() =>
                        run(`u${u.id}`, () => api(`/api/admin/units/${u.id}`, { method: "PATCH", json: { status: avail ? "MAINTENANCE" : "AVAILABLE" } }))
                      }
                    >
                      Nº {u.unit_number}
                      {!avail && <small>🔧</small>}
                    </button>
                    <button
                      className="ucell-x"
                      title="Eliminar unidad"
                      onClick={() => {
                        if (confirm(`¿Eliminar ${it.name} Nº ${u.unit_number}?`)) run(`u${u.id}`, () => api(`/api/admin/units/${u.id}`, { method: "DELETE" }), `Nº ${u.unit_number} eliminada`);
                      }}
                    >
                      ×
                    </button>
                  </span>
                );
              })}
            </div>
            <form
              className="add-inline"
              onSubmit={(e) => {
                e.preventDefault();
                add(it);
              }}
            >
              <input
                value={adding[it.id] || ""}
                onChange={(e) => setAdding((a) => ({ ...a, [it.id]: e.target.value }))}
                placeholder="+ Agregar Nº (6 · 3, 4, 5 · 6-10)"
              />
              <button className="btn sm primary" disabled={busy[`add${it.id}`] || !(adding[it.id] || "").trim()}>Agregar</button>
            </form>
          </article>
        ))}
      </div>
    </section>
  );
}

/* ---------------- Historial ---------------- */

function HistoryTab({ onLocked }: { onLocked: () => void }) {
  const [rows, setRows] = useState<HistoryLoan[] | null>(null);
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    try {
      const d = await api<{ loans: HistoryLoan[] }>("/api/admin/history");
      setRows(d.loans);
      setErr("");
    } catch (e: any) {
      if (e.status === 401) return onLocked();
      setErr(e.message);
    }
  }, [onLocked]);
  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const n = normalize(q.trim());
    if (!rows || !n) return rows || [];
    return rows.filter((r) => normalize([r.id, r.student_name, r.student_id, r.student_career, r.items_summary, r.notes].join(" ")).includes(n));
  }, [rows, q]);

  return (
    <section>
      <div className="toolbar between">
        <input className="search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔎 Filtrar por alumno, legajo, material o número" />
        <div className="row">
          <button className="btn ghost" onClick={load}>🔄 Actualizar</button>
          <a className="btn primary" href="/api/admin/export?scope=returned" download>📊 Descargar Excel</a>
        </div>
      </div>
      {err && <div className="alert error">{err}</div>}
      {!rows ? (
        <div className="center-pad"><div className="spinner" /></div>
      ) : filtered.length === 0 ? (
        <div className="empty"><p>Todavía no hay devoluciones registradas.</p></div>
      ) : (
        <div className="table-wrap card">
          <table className="history">
            <thead>
              <tr>
                <th>ID</th>
                <th>Alumno</th>
                <th>Legajo/DNI</th>
                <th>Carrera</th>
                <th>Materiales y Números</th>
                <th>Retiró</th>
                <th>Devolvió</th>
                <th>Duración</th>
                <th>Notas</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => (
                <tr key={r.id}>
                  <td className="mono">{ticket(r.id)}</td>
                  <td><b>{r.student_name}</b></td>
                  <td>{r.student_id}</td>
                  <td>{r.student_career || "—"}</td>
                  <td>{r.items_summary}</td>
                  <td className="nowrap">{fmtDateTime(r.borrowed_at)}</td>
                  <td className="nowrap">{fmtDateTime(r.returned_at)}</td>
                  <td className="nowrap">{fmtDuration(new Date(r.returned_at).getTime() - new Date(r.borrowed_at).getTime())}</td>
                  <td className="muted">{r.notes || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="fine center">Mostrando las últimas 150 devoluciones.</p>
    </section>
  );
}

/* ---------------- Modales ---------------- */

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Cerrar">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

function ManualModal({ items, onClose, onDone }: { items: Item[]; onClose: () => void; onDone: (msg: string) => void }) {
  const [form, setForm] = useState({ student_name: "", student_id: "", career_choice: "", career_other: "", notes: "" });
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const effectiveCareer = form.career_choice === OTHER_CAREER ? form.career_other.trim() : form.career_choice.trim();

  const toggle = (id: number) =>
    setSel((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      const r = await api<{ loan_id: number; items_summary: string }>("/api/admin/loans", {
        method: "POST",
        json: {
          student_name: form.student_name,
          student_id: form.student_id,
          student_career: effectiveCareer,
          notes: form.notes,
          unit_ids: [...sel],
        },
      });
      onDone(`${ticket(r.loan_id)} registrado: ${r.items_summary}`);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="➕ Carga Manual (mostrador)" onClose={onClose}>
      <form onSubmit={submit} className="modal-body">
        <div className="grid2">
          <label className="field"><span>Nombre y Apellido *</span><input autoFocus value={form.student_name} onChange={(e) => setForm({ ...form, student_name: e.target.value })} /></label>
          <label className="field"><span>Legajo o DNI *</span><input value={form.student_id} onChange={(e) => setForm({ ...form, student_id: e.target.value })} /></label>
          <label className="field">
            <span>Carrera *</span>
            <select
              required
              value={form.career_choice}
              onChange={(e) => setForm({ ...form, career_choice: e.target.value, career_other: e.target.value === OTHER_CAREER ? form.career_other : "" })}
            >
              <option value="" disabled>Seleccioná la carrera…</option>
              {CAREERS.map((c) => <option key={c} value={c}>{c}</option>)}
              <option value={OTHER_CAREER}>Otra</option>
            </select>
          </label>
          {form.career_choice === OTHER_CAREER ? (
            <label className="field">
              <span>Especificá la carrera *</span>
              <input type="text" required placeholder="Escribí la carrera…" autoComplete="off" value={form.career_other} onChange={(e) => setForm({ ...form, career_other: e.target.value })} />
            </label>
          ) : (
            <label className="field"><span>Notas <em>(opcional)</em></span><input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
          )}
        </div>
        {form.career_choice === OTHER_CAREER && (
          <label className="field"><span>Notas <em>(opcional)</em></span><input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
        )}
        <h3 className="sub">Elegí las unidades a entregar</h3>
        <div className="manual-items">
          {items.map((it) => {
            const avail = it.units.filter((u) => u.status === "AVAILABLE");
            return (
              <div key={it.id} className="manual-item">
                <div className="mi-name">{categoryIcon(it.category)} {it.name}</div>
                <div className="units">
                  {avail.length === 0 ? (
                    <span className="muted sm">Sin unidades disponibles</span>
                  ) : (
                    avail.map((u) => (
                      <button type="button" key={u.id} className={`pick ${sel.has(u.id) ? "on" : ""}`} onClick={() => toggle(u.id)}>
                        Nº {u.unit_number}
                      </button>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
        {err && <div className="alert error">{err}</div>}
        <div className="modal-foot">
          <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
          <button className="btn primary" disabled={busy || !sel.size || !form.student_name.trim() || !form.student_id.trim() || !effectiveCareer}>
            {busy ? "Registrando…" : `Registrar préstamo (${sel.size})`}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function NewItemModal({ onClose, onDone }: { onClose: () => void; onDone: (msg: string) => void }) {
  const [form, setForm] = useState({ name: "", category: "Tablas", units: "" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      const r = await api<{ added: number }>("/api/admin/items", { method: "POST", json: form });
      onDone(`"${form.name}" creado con ${r.added} unidad${r.added === 1 ? "" : "es"}`);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="➕ Nuevo Tipo de Material" onClose={onClose}>
      <form onSubmit={submit} className="modal-body">
        <label className="field"><span>Nombre *</span><input autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Ej: Escuadra 45° (30 cm)" /></label>
        <label className="field">
          <span>Categoría *</span>
          <input list="cats" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} />
          <datalist id="cats"><option value="Tablas" /><option value="Reglas" /><option value="Escuadras" /><option value="Herramientas" /><option value="Otros" /></datalist>
        </label>
        <label className="field">
          <span>Números iniciales</span>
          <input value={form.units} onChange={(e) => setForm({ ...form, units: e.target.value })} placeholder="Ej: 1-5  ·  1, 2, 7" />
          <small className="muted">Aceptamos rangos (1-5), listas (1, 2) o combinaciones (1-3, 8).</small>
        </label>
        {err && <div className="alert error">{err}</div>}
        <div className="modal-foot">
          <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
          <button className="btn primary" disabled={busy || !form.name.trim()}>{busy ? "Creando…" : "Crear material"}</button>
        </div>
      </form>
    </Modal>
  );
}

function ConfigModal({ settings, onClose, onDone }: { settings: Settings; onClose: () => void; onDone: (pinOn: boolean) => void }) {
  const [form, setForm] = useState({
    warning_hours: String(settings.warning_hours),
    danger_hours: String(settings.danger_hours),
    custom_qr_url: settings.custom_qr_url,
    admin_pin: settings.admin_pin,
  });
  const [showPin, setShowPin] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      const r = await api<{ pin_enabled: boolean }>("/api/admin/settings", { method: "PUT", json: form });
      onDone(r.pin_enabled);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="⚙️ Configuración" onClose={onClose}>
      <form onSubmit={submit} className="modal-body">
        <div className="grid2">
          <label className="field">
            <span>🟡 En atención después de (horas)</span>
            <input type="number" min="0.25" step="0.25" value={form.warning_hours} onChange={(e) => setForm({ ...form, warning_hours: e.target.value })} />
          </label>
          <label className="field">
            <span>🔴 Demorado después de (horas)</span>
            <input type="number" min="0.25" step="0.25" value={form.danger_hours} onChange={(e) => setForm({ ...form, danger_hours: e.target.value })} />
          </label>
        </div>
        <label className="field">
          <span>URL personalizada del QR <em>(opcional)</em></span>
          <input value={form.custom_qr_url} onChange={(e) => setForm({ ...form, custom_qr_url: e.target.value })} placeholder={`${window.location.origin}/pedir`} />
          <small className="muted">Si lo dejás vacío, el QR apunta automáticamente a este sitio + /pedir.</small>
        </label>
        <label className="field">
          <span>PIN del mostrador <em>(opcional)</em></span>
          <div className="row">
            <input className="grow" type={showPin ? "text" : "password"} value={form.admin_pin} onChange={(e) => setForm({ ...form, admin_pin: e.target.value })} placeholder="Vacío = sin PIN" autoComplete="new-password" />
            <button type="button" className="btn ghost sm" onClick={() => setShowPin((s) => !s)}>{showPin ? "Ocultar" : "Ver"}</button>
          </div>
          <small className="muted">Con PIN, /admin lo pide una vez y recuerda este dispositivo por 30 días. Mínimo 4 caracteres.</small>
        </label>
        {err && <div className="alert error">{err}</div>}
        <div className="modal-foot">
          <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
          <button className="btn primary" disabled={busy}>{busy ? "Guardando…" : "Guardar"}</button>
        </div>
      </form>
    </Modal>
  );
}
