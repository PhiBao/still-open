import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ConvexProvider, ConvexReactClient } from "convex/react";
import { App } from "./App";
import "./styles.css";

const convexUrl = import.meta.env.VITE_CONVEX_URL;
const client = convexUrl ? new ConvexReactClient(convexUrl) : null;

const root = document.getElementById("root");
if (!root) throw new Error("Application root is missing.");

createRoot(root).render(
  <StrictMode>
    {client ? (
      <ConvexProvider client={client}>
        <App />
      </ConvexProvider>
    ) : (
      <main className="sheet">
        <header className="masthead">
          <span className="brand">Still Open</span>
          <span className="edition">Configuration</span>
        </header>
        <h1>The roster connection is not configured.</h1>
        <p className="lede">This build needs VITE_CONVEX_URL before it can open a shared exercise.</p>
      </main>
    )}
  </StrictMode>,
);
