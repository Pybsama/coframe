import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

/**
 * Top-level error boundary so unexpected rendering issues never leave a blank white screen.
 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || "Unexpected application error." };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("[Inkpair ErrorBoundary]", error, info.componentStack);
  }

  override render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <main
        style={{
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          padding: 24,
          background: "var(--bg)",
          color: "var(--ink)"
        }}
      >
        <section
          className="floating-surface"
          style={{ maxWidth: 460, width: "100%", padding: 24, display: "flex", flexDirection: "column", gap: 12 }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span className="brand-mark" aria-hidden="true">C</span>
            <h1 style={{ margin: 0, fontSize: 18, fontFamily: "var(--font-ui)" }}>Something went wrong</h1>
          </div>
          <p style={{ margin: 0, fontSize: 13.5, color: "var(--ink-muted)", lineHeight: 1.5 }}>
            Your boards are saved locally in IndexedDB and were not lost. Reload to recover cleanly.
          </p>
          <code
            style={{
              fontSize: 12,
              fontFamily: "var(--font-mono)",
              padding: "8px 10px",
              borderRadius: 6,
              background: "var(--surface-low)",
              border: "1px solid var(--border)",
              wordBreak: "break-word"
            }}
          >
            {this.state.message}
          </code>
          <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
            <button type="button" className="drawer-cta" style={{ width: "auto" }} onClick={() => window.location.reload()}>
              Reload Inkpair
            </button>
            <button
              type="button"
              className="drawer-cta secondary"
              style={{ width: "auto" }}
              onClick={() => {
                window.location.href = window.location.origin;
              }}
            >
              Back to Dashboard
            </button>
          </div>
        </section>
      </main>
    );
  }
}
