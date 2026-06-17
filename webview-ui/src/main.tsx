import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { bindExtensionInbound } from "./bridge/vscodeApi";
import "./index.css";

// Start listening for workspace context from the VS Code host (no-op in browser).
bindExtensionInbound();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);