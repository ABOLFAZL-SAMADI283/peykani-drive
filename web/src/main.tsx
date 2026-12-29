import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";

// No StrictMode: the WebGL engine must be created exactly once.
createRoot(document.getElementById("root")!).render(<App />);

if (import.meta.env.PROD && !("Capacitor" in window) && "serviceWorker" in navigator && location.protocol === "https:") {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
}
