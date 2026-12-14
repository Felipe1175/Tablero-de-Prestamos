import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { api, normalizeQrUrl } from "../lib";

export default function ImprimirQR() {
  const [url, setUrl] = useState("");
  const [svg, setSvg] = useState("");

  useEffect(() => {
    let alive = true;
    (async () => {
      let custom = "";
      try {
        custom = (await api<{ custom_qr_url: string }>("/api/public/config")).custom_qr_url;
      } catch {
        /* usa el origen actual */
      }
      const target = normalizeQrUrl(custom);
      const code = await QRCode.toString(target, {
        type: "svg",
        errorCorrectionLevel: "M",
        margin: 2,
        color: { dark: "#000000", light: "#FFFFFF" },
      });
      if (alive) {
        setUrl(target);
        setSvg(code);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const display = url.replace(/^https?:\/\//, "");

  return (
    <div className="qr-page">
      <div className="qr-bar no-print">
        <a className="btn top" href="/admin">← Volver al Panel</a>
        <div className="row">
          <a className="btn top" href="/pedir" target="_blank" rel="noreferrer">👁️ Probar enlace del QR</a>
          <button className="btn top solid" onClick={() => window.print()}>🖨️ Imprimir Cartel A4</button>
        </div>
      </div>

      <div className="poster">
        <div className="poster-head">
          <span className="logo-mark lg light">F</span>
          <div>
            <strong>FADI · UADE</strong>
            <span>Facultad de Diseño</span>
          </div>
        </div>
        <h1>¿Necesitás una tabla de corte o una regla?</h1>
        <p className="poster-lead">Pedila desde tu celu en 30 segundos.</p>

        <div className="poster-qr">
          {svg ? <div className="qr-svg" dangerouslySetInnerHTML={{ __html: svg }} /> : <div className="qr-placeholder">Generando QR…</div>}
          <div className="qr-url">{display}</div>
        </div>

        <ol className="poster-steps">
          <li><span>1</span><div><b>Escaneá</b> el código QR con la cámara.</div></li>
          <li><span>2</span><div><b>Elegí</b> lo que esté disponible y completá tus datos.</div></li>
          <li><span>3</span><div><b>Mirá tu número asignado</b> (ej: Tabla Nº 3) y acercate al mostrador a retirarlo.</div></li>
          <li><span>4</span><div><b>Devolvé</b> en el mostrador: sin QR ni formularios.</div></li>
        </ol>
        <div className="poster-foot">Tablero de Préstamos · Tablas y reglas numeradas</div>
      </div>
    </div>
  );
}
