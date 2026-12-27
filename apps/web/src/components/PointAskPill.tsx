import React, { useState } from "react";
import { Sparkles, AlertTriangle, HelpCircle, Send } from "lucide-react";

interface PointAskPillProps {
  /** Screen coordinates right above the selected element(s) */
  x: number;
  y: number;
  label: string;
  count: number;
  workspaceLens: "study" | "design" | "all";
  onAsk: (prompt: string) => void;
}

/**
 * Floating Point & Ask Deixis Pill that hovers cleanly above selected board element(s)
 * so students and teams can point and ask/explain/critique in one click without leaving the canvas.
 */
export const PointAskPill: React.FC<PointAskPillProps> = ({
  x,
  y,
  label,
  count,
  workspaceLens,
  onAsk
}) => {
  const [asking, setAsking] = useState(false);
  const [draft, setDraft] = useState("");
  const targetRef = count > 1 ? `these ${count} selected items ("${label}" etc.)` : `"${label}"`;

  const submitCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const q = draft.trim();
    if (!q) return;
    onAsk(`Looking at ${targetRef} on the board: ${q}`);
    setDraft("");
    setAsking(false);
  };

  return (
    <div
      className="point-ask-pill"
      style={{
        position: "fixed",
        left: `${Math.max(16, Math.min(window.innerWidth - 360, x))}px`,
        top: `${Math.max(64, Math.min(window.innerHeight - 96, y))}px`,
        transform: "translate(-50%, -100%)",
        zIndex: 42,
        display: "flex",
        alignItems: "center",
        gap: "4px",
        padding: "4px 6px",
        borderRadius: "999px",
        background: "var(--surface)",
        border: "1px solid var(--border-strong)",
        boxShadow: "0 10px 28px rgba(27,28,26,0.14)",
        backdropFilter: "blur(10px)"
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {!asking ? (
        <>
          <button
            className="btn btn-sm"
            style={{ borderRadius: "999px", padding: "4px 9px", fontSize: "12px", display: "flex", alignItems: "center", gap: "4px" }}
            onClick={() =>
              onAsk(
                `Explain ${targetRef} on the board simply with a quick visual example or annotation right next to it.`
              )
            }
            title="Explain this simply"
          >
            <Sparkles size={12} /> Explain
          </button>

          {workspaceLens === "study" ? (
            <button
              className="btn btn-sm"
              style={{ borderRadius: "999px", padding: "4px 9px", fontSize: "12px", display: "flex", alignItems: "center", gap: "4px" }}
              onClick={() =>
                onAsk(
                  `Quiz me on ${targetRef} on the board — drop an interactive quiz_blank box beside it so I can fill in my answer!`
                )
              }
              title="Quiz me on this"
            >
              <HelpCircle size={12} /> Quiz me
            </button>
          ) : (
            <button
              className="btn btn-sm"
              style={{ borderRadius: "999px", padding: "4px 9px", fontSize: "12px", display: "flex", alignItems: "center", gap: "4px" }}
              onClick={() =>
                onAsk(
                  `Critique ${targetRef} on the board: circle any bottleneck, edge case, or single point of failure in red, and propose a cleaner fix on the draft layer.`
                )
              }
              title="Critique & find bottlenecks"
            >
              <AlertTriangle size={12} /> Critique
            </button>
          )}

          <button
            className="btn btn-sm btn-primary"
            style={{ borderRadius: "999px", padding: "4px 10px", fontSize: "12px" }}
            onClick={() => setAsking(true)}
          >
            Ask…
          </button>
        </>
      ) : (
        <form onSubmit={submitCustom} style={{ display: "flex", alignItems: "center", gap: "4px" }}>
          <input
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setAsking(false);
            }}
            placeholder={`Ask about ${count > 1 ? `${count} items` : label.slice(0, 18)}…`}
            style={{
              width: "210px",
              border: "none",
              outline: "none",
              background: "transparent",
              color: "var(--ink)",
              fontSize: "12.5px",
              padding: "3px 6px"
            }}
          />
          <button type="submit" className="btn btn-sm btn-primary" style={{ borderRadius: "999px", padding: "4px 8px" }}>
            <Send size={12} />
          </button>
        </form>
      )}
    </div>
  );
};
