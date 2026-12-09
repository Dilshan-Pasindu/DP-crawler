import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@/styles/globals.css";
import { App } from "@/app/App";
import { useUiStore } from "@/stores/ui-store";

// Apply persisted appearance from the bundled script, which is allowed by the API CSP.
const appearance = useUiStore.getState();
appearance.setTheme(appearance.theme);
appearance.setDensity(appearance.density);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
