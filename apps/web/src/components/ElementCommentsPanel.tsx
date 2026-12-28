import { useState } from "react";
import { CheckCircle2, MessageSquare, Send, X } from "lucide-react";
import type { BoardElement, ElementComment } from "@inkpair/schema";

interface ElementCommentsPanelProps {
  element: BoardElement;
  onAddComment: (text: string) => void;
  onToggleResolve: (commentId: string) => void;
  onClose: () => void;
}

export function ElementCommentsPanel({
  element,
  onAddComment,
  onToggleResolve,
  onClose
}: ElementCommentsPanelProps) {
  const [draft, setDraft] = useState("");
  const comments = Array.isArray(element.meta?.comments)
    ? (element.meta!.comments as ElementComment[])
    : [];

  const submit = () => {
    const clean = draft.trim();
    if (!clean) return;
    onAddComment(clean);
    setDraft("");
  };

  return (
    <div className="comments-popover floating-surface" role="dialog" aria-label="Pinned comments">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <strong style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5 }}>
          <MessageSquare size={14} color="var(--primary)" aria-hidden="true" />
          Comments ({comments.filter((c) => !c.resolved).length})
        </strong>
        <button type="button" className="tool-btn" style={{ minInlineSize: 24, minBlockSize: 24 }} aria-label="Close comments" onClick={onClose}>
          <X size={14} aria-hidden="true" />
        </button>
      </div>
      <div style={{ fontSize: 11, color: "var(--ink-muted)", fontFamily: "var(--font-mono)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        On: {(element.text || element.type).split("\n")[0]}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 190, overflowY: "auto" }}>
        {comments.length === 0 ? (
          <div style={{ fontSize: 12, color: "var(--ink-muted)", padding: "8px 0" }}>
            No comments yet. Leave a note for teammates or review later!
          </div>
        ) : (
          comments.map((c) => (
            <div
              key={c.id}
              style={{
                background: "var(--surface-low)",
                border: "1px solid var(--border)",
                borderRadius: 6,
                padding: "6px 8px",
                opacity: c.resolved ? 0.6 : 1
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11, color: "var(--ink-muted)" }}>
                <strong>{c.authorName}</strong>
                <button
                  type="button"
                  className="tool-btn"
                  style={{ minInlineSize: 20, minBlockSize: 20, color: c.resolved ? "var(--success)" : "var(--ink-muted)" }}
                  title={c.resolved ? "Reopen comment" : "Mark resolved"}
                  onClick={() => onToggleResolve(c.id)}
                >
                  <CheckCircle2 size={13} aria-hidden="true" />
                </button>
              </div>
              <div style={{ fontSize: 12.5, marginTop: 2, textDecoration: c.resolved ? "line-through" : "none" }}>
                {c.text}
              </div>
            </div>
          ))
        )}
      </div>

      <div style={{ display: "flex", gap: 6 }}>
        <input
          className="field-input"
          style={{ fontSize: 12.5, padding: "5px 8px" }}
          placeholder="Add a comment…"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <button type="button" className="pill-btn accept" onClick={submit} aria-label="Post comment">
          <Send size={13} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
