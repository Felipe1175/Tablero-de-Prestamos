import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import Pedir from "./pages/Pedir";
import Admin from "./pages/Admin";
import ImprimirQR from "./pages/ImprimirQR";

function App() {
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  if (path === "/admin") return <Admin />;
  if (path === "/imprimir-qr") return <ImprimirQR />;
  if (path !== "/pedir") window.history.replaceState(null, "", "/pedir");
  return <Pedir />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
