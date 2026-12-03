import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import "./terminal.css";
import "./nav-rail.css";
import { registerServiceWorker } from "./lib/pwa";

createRoot(document.getElementById("root")!).render(<App />);
registerServiceWorker();
