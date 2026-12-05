import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";
import { blockAppContextMenu, isDesktopAppRelease } from "./lib/contextMenu";

// Release builds of the desktop app hide the WebView menu (Reload, Back,
// ...); dev builds, the browser and mobile keep it.
if (
  isDesktopAppRelease({
    production: import.meta.env.PROD,
    inTauri: "__TAURI_INTERNALS__" in window,
    userAgent: navigator.userAgent,
  })
) {
  blockAppContextMenu(document);
}

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
