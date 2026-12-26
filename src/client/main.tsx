import "./styles.css";
import { render } from "preact";
import { App } from "./app";
import { registerServiceWorker } from "./lib/pwa";
import { initAppearance, safeStorage } from "./lib/appearance";

// Pasang mode dan palet sebelum render agar tidak berkedip.
initAppearance(safeStorage());

render(<App />, document.getElementById("app")!);

// PWA: daftarkan service worker setelah halaman selesai dimuat.
registerServiceWorker();
