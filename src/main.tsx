import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

function App() {
  return (
    <main className="sheet">
      <header className="masthead">
        <span className="brand">Still Open</span>
        <span className="edition">Volunteer rota</span>
      </header>
      <h1>An answer belongs to the question it was given for.</h1>
      <p className="lede">
        Still Open is being built for volunteer organizers and the people who answer
        by typing. The interactive roster will appear here once its save and return
        path is connected.
      </p>
      <p className="notice" role="status">
        This page is a fresh build in progress. No roster can be saved yet.
      </p>
    </main>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Application root is missing.");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
