import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { applyMotionTokens } from "./motion.ts";
import "./styles.css";

const container = document.getElementById("root");
if (!container) throw new Error("Dyntick's root container could not be found.");

applyMotionTokens(document.documentElement.style);
createRoot(container).render(<StrictMode><App /></StrictMode>);
