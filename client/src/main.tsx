import { Scale } from "lucide-react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

function App() {
  return (
    <main className="min-h-screen bg-slate-50 px-6 py-20 text-midnight-navy">
      <div className="mx-auto max-w-3xl">
        <Scale aria-hidden="true" className="mb-4 size-10 text-intelligence-blue" />
        <h1 className="text-4xl font-bold">JusticeOS</h1>
        <p className="mt-3 text-lg text-slate-600">From rejection to resolution</p>
      </div>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
