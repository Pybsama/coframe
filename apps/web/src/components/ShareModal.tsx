import { useEffect, useRef, useState } from "react";
import { BookOpen, Check, ClipboardCopy, Eye, FileText, GitFork, KeyRound, Users, X } from "lucide-react";
import type { RoomRole } from "@coframe/schema";

export interface PeerPresenceInfo {
  peerId: string;
  name: string;
  color: string;
}

interface ShareModalProps {
  open: boolean;
  onClose: () => void;
  roomId: string;
  boardTitle: string;
  collabConnected: boolean;
  peers: PeerPresenceInfo[];
  localName: string;
  onLocalNameChange: (name: string) => void;
  onStatus: (msg: string) => void;
  devMode?: boolean;
  onExportAdr?: () => void;
  onExportStudySheet?: () => void;
}

export function ShareModal({
  open,
  onClose,
  roomId,
  boardTitle,
  collabConnected,
  peers,
  localName,
  onLocalNameChange,
  onStatus,
  devMode = false,
  onExportAdr,
  onExportStudySheet
}: ShareModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [agentRole, setAgentRole] = useState<RoomRole>("drafter");
  const [mintedToken, setMintedToken] = useState<string>("");
  const [showDevToken, setShowDevToken] = useState(false);

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    else if (!open && dlg.open) dlg.close();
  }, [open]);

  const buildLink = (mode?: "viewer" | "fork") => {
    const url = new URL(window.location.href);
    url.searchParams.set("room", roomId);
    url.searchParams.delete("role");
    url.searchParams.delete("fork");
    if (mode === "viewer") url.searchParams.set("role", "viewer");
    if (mode === "fork") {
      url.searchParams.set("role", "viewer");
      url.searchParams.set("fork", "1");
    }
    return url.toString();
  };

  const copy = async (key: string, value: string, msg: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      onStatus(msg);
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      onStatus("Clipboard access blocked");
    }
  };

  const mintAgentToken = async () => {
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/tokens`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: agentRole, label: `Invited ${agentRole}` })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rec = (await res.json()) as { token: string };
      setMintedToken(rec.token);
      onStatus(`Minted ${agentRole} token for "${boardTitle}"`);
    } catch {
      onStatus("Start Coframe server to mint scoped room tokens");
    }
  };

  return (
    <dialog
      ref={ref}
      className="coframe-dialog"
      style={{ width: "min(560px, calc(100vw - 32px))" }}
      {...({ closedby: "any" } as Record<string, string>)}
      aria-labelledby="share-dialog-title"
      onClose={() => {
        if (ref.current) ref.current.returnValue = "";
        onClose();
      }}
    >
      <div className="dialog-inner">
        <div className="dialog-head">
          <div>
            <h1 id="share-dialog-title">
              <Users size={19} color="var(--secondary)" aria-hidden="true" />
              Share &amp; Collaborate
            </h1>
            <p className="dialog-subtitle">
              Invite teammates into live multiplayer sync or issue a scoped token for AI agents.
            </p>
          </div>
          <button type="button" className="tool-btn" aria-label="Close share dialog" onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <label className="provider-row">
          <strong style={{ fontSize: 12.5 }}>Your display name (shown on live cursor)</strong>
          <input
            className="field-input"
            value={localName}
            maxLength={32}
            placeholder="You"
            onChange={(e) => onLocalNameChange(e.target.value)}
          />
        </label>

        <section className="provider-row" aria-label="Share links">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <div>
              <strong style={{ fontSize: 13 }}>Collaborator link</strong>
              <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>Anyone with this link can draw and talk together</div>
            </div>
            <button
              type="button"
              className="pill-btn accept"
              onClick={() => void copy("collab", buildLink(), "Copied collaborator room link")}
            >
              {copiedKey === "collab" ? <Check size={13} aria-hidden="true" /> : <ClipboardCopy size={13} aria-hidden="true" />}{" "}
              {copiedKey === "collab" ? "Copied" : "Copy Link"}
            </button>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, paddingTop: 6, borderTop: "1px solid var(--border)" }}>
            <div>
              <strong style={{ fontSize: 13, display: "inline-flex", alignItems: "center", gap: 5 }}>
                <Eye size={13} aria-hidden="true" /> View-only link
              </strong>
              <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>Read-only board link for sharing lectures or reviews</div>
            </div>
            <button
              type="button"
              className="pill-btn"
              onClick={() => void copy("viewer", buildLink("viewer"), "Copied view-only link")}
            >
              {copiedKey === "viewer" ? <Check size={13} aria-hidden="true" /> : <ClipboardCopy size={13} aria-hidden="true" />}{" "}
              {copiedKey === "viewer" ? "Copied" : "Copy"}
            </button>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, paddingTop: 6, borderTop: "1px solid var(--border)" }}>
            <div>
              <strong style={{ fontSize: 13, display: "inline-flex", alignItems: "center", gap: 5 }}>
                <GitFork size={13} aria-hidden="true" /> Forkable template link
              </strong>
              <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>Recipients can preview and clone this board into their own workspace</div>
            </div>
            <button
              type="button"
              className="pill-btn"
              onClick={() => void copy("fork", buildLink("fork"), "Copied forkable board link")}
            >
              {copiedKey === "fork" ? <Check size={13} aria-hidden="true" /> : <ClipboardCopy size={13} aria-hidden="true" />}{" "}
              {copiedKey === "fork" ? "Copied" : "Copy Fork"}
            </button>
          </div>
        </section>

        {(onExportStudySheet || onExportAdr) && (
          <section className="provider-row" aria-label="Handoff exports">
            <strong style={{ fontSize: 12.5 }}>Shareable Handoff Exports</strong>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {onExportStudySheet && (
                <button type="button" className="pill-btn" onClick={onExportStudySheet}>
                  <BookOpen size={13} aria-hidden="true" /> Export Study Sheet (.md)
                </button>
              )}
              {onExportAdr && (
                <button type="button" className="pill-btn" onClick={onExportAdr}>
                  <FileText size={13} aria-hidden="true" /> Export Architecture ADR (.md)
                </button>
              )}
            </div>
          </section>
        )}

        <section className="provider-row" aria-label="Active room peers">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <strong style={{ fontSize: 12.5 }}>People in this room ({peers.length + 1})</strong>
            <span className="status-pill sync">
              <span className="status-dot" aria-hidden="true" />
              {collabConnected ? "Live Sync" : "Local Only"}
            </span>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <span className="status-pill byok">{localName || "You"} (you)</span>
            {peers.map((p) => (
              <span key={p.peerId} className="status-pill" style={{ background: "var(--surface-container)", borderLeft: `3px solid ${p.color}` }}>
                {p.name}
              </span>
            ))}
          </div>
        </section>

        {devMode || showDevToken ? (
          <section className="provider-row" aria-label="Scoped agent access">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <strong style={{ fontSize: 12.5, display: "inline-flex", alignItems: "center", gap: 5 }}>
                <KeyRound size={13} aria-hidden="true" /> Scoped Agent / MCP Token
              </strong>
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <select
                  className="field-select"
                  style={{ width: "auto", padding: "4px 8px", fontSize: 12 }}
                  value={agentRole}
                  onChange={(e) => setAgentRole(e.target.value as RoomRole)}
                  aria-label="Agent token role"
                >
                  <option value="viewer">viewer</option>
                  <option value="commenter">commenter</option>
                  <option value="drafter">drafter (draft layer only)</option>
                  <option value="collaborator">collaborator</option>
                </select>
                <button type="button" className="pill-btn" onClick={() => void mintAgentToken()}>
                  Mint Token
                </button>
              </div>
            </div>
            {mintedToken && (
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <code className="saved-key-value" style={{ background: "var(--surface-low)", padding: "5px 8px", borderRadius: 6 }}>
                  {mintedToken}
                </code>
                <button type="button" className="pill-btn" onClick={() => void copy("token", mintedToken, "Copied scoped token")}>
                  {copiedKey === "token" ? "Copied" : "Copy"}
                </button>
              </div>
            )}
          </section>
        ) : (
          <button
            type="button"
            className="pill-btn"
            style={{ alignSelf: "flex-start", fontSize: 11.5 }}
            onClick={() => setShowDevToken(true)}
          >
            <KeyRound size={12} aria-hidden="true" /> Developer: Mint Scoped Agent / MCP Token
          </button>
        )}
      </div>
    </dialog>
  );
}
