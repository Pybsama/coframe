import { useEffect, useState } from "react";
import { Check, CheckCircle2, Eye, EyeOff, Loader2, Trash2, AlertCircle } from "lucide-react";
import type { PlatformBridge } from "@inkpair/platform";

interface ApiKeyRowProps {
  secretKey: string;
  label: string;
  placeholder: string;
  platform: PlatformBridge;
  onVerify?: (key: string) => Promise<{ ok: boolean; message: string }>;
  onChange?: (hasKey: boolean) => void;
}

function maskKey(value: string): string {
  if (value.length <= 10) return "•".repeat(value.length);
  return `${value.slice(0, 6)}••••••${value.slice(-4)}`;
}

/**
 * Rock-solid API key manager:
 * - Clearly displays masked saved value (`AIzaSy••••••x92f`) so keys NEVER feel like they vanished.
 * - Persists directly via PlatformBridge.secrets (localStorage on Web, OS Keychain on Desktop).
 * - Supports Enter-to-save, Show/Hide reveal, Remove, and live Test Key verification.
 */
export function ApiKeyRow({ secretKey, label, placeholder, platform, onVerify, onChange }: ApiKeyRowProps) {
  const [savedValue, setSavedValue] = useState<string>("");
  const [draft, setDraft] = useState<string>("");
  const [revealed, setRevealed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    void platform.secrets.get(secretKey).then((val) => {
      if (!active) return;
      const existing = val ?? "";
      setSavedValue(existing);
      setEditing(!existing);
      onChange?.(Boolean(existing));
    });
    return () => {
      active = false;
    };
  }, [platform, secretKey, onChange]);

  const handleSave = async () => {
    const trimmed = draft.trim();
    if (!trimmed) {
      setFeedback({ kind: "err", text: "Paste a key first before clicking Save." });
      return;
    }
    setBusy(true);
    try {
      await platform.secrets.set(secretKey, trimmed);
      // Read back immediately to guarantee persistence actually succeeded
      const verified = await platform.secrets.get(secretKey);
      if (verified !== trimmed) {
        setFeedback({ kind: "err", text: "Browser blocked saving to local storage. Check site storage settings." });
        return;
      }
      setSavedValue(verified);
      setDraft("");
      setEditing(false);
      setRevealed(false);
      setFeedback({ kind: "ok", text: `Saved in ${platform.secrets.storageLabel.toLowerCase()} (${maskKey(verified)})` });
      onChange?.(true);
    } catch (err) {
      setFeedback({ kind: "err", text: err instanceof Error ? err.message : "Failed to save key." });
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    await platform.secrets.delete(secretKey);
    setSavedValue("");
    setDraft("");
    setEditing(true);
    setRevealed(false);
    setFeedback({ kind: "ok", text: "Key removed." });
    onChange?.(false);
  };

  const handleTest = async () => {
    if (!onVerify || !savedValue) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await onVerify(savedValue);
      setFeedback({ kind: res.ok ? "ok" : "err", text: res.message });
    } catch (err) {
      setFeedback({ kind: "err", text: err instanceof Error ? err.message : "Verification failed." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {savedValue && !editing ? (
        <div className="saved-key-bar">
          <span className="status-pill sync" style={{ flexShrink: 0 }}>
            <Check size={12} aria-hidden="true" />
            Saved
          </span>
          <code className="saved-key-value">{revealed ? savedValue : maskKey(savedValue)}</code>
          <div style={{ display: "inline-flex", gap: 4, flexShrink: 0 }}>
            <button
              type="button"
              className="tool-btn"
              style={{ minInlineSize: 28, minBlockSize: 28 }}
              aria-label={revealed ? `Hide ${label}` : `Reveal ${label}`}
              title={revealed ? "Hide key" : "Show key"}
              onClick={() => setRevealed((r) => !r)}
            >
              {revealed ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
            </button>
            {onVerify && (
              <button type="button" className="pill-btn" disabled={busy} onClick={() => void handleTest()}>
                {busy ? <Loader2 size={12} className="spin" aria-hidden="true" /> : "Test Key"}
              </button>
            )}
            <button type="button" className="pill-btn" onClick={() => { setEditing(true); setFeedback(null); }}>
              Replace
            </button>
            <button
              type="button"
              className="tool-btn"
              style={{ minInlineSize: 28, minBlockSize: 28, color: "var(--danger)" }}
              aria-label={`Remove ${label}`}
              title="Remove key"
              onClick={() => void handleDelete()}
            >
              <Trash2 size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : (
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <input
            type={revealed ? "text" : "password"}
            className="field-input field-mono"
            placeholder={placeholder}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              if (feedback) setFeedback(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                void handleSave();
              }
            }}
            aria-label={label}
            autoComplete="off"
          />
          <button
            type="button"
            className="tool-btn"
            style={{ minInlineSize: 32, minBlockSize: 32, border: "1px solid var(--border)" }}
            aria-label={revealed ? "Hide typed key" : "Show typed key"}
            title={revealed ? "Hide" : "Show"}
            onClick={() => setRevealed((r) => !r)}
          >
            {revealed ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
          </button>
          <button type="button" className="pill-btn accept" disabled={busy} onClick={() => void handleSave()}>
            Save
          </button>
          {savedValue && (
            <button type="button" className="pill-btn" onClick={() => { setEditing(false); setDraft(""); }}>
              Cancel
            </button>
          )}
        </div>
      )}

      {feedback && (
        <div
          role="status"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
            fontSize: 12,
            color: feedback.kind === "ok" ? "var(--success)" : "var(--danger)"
          }}
        >
          {feedback.kind === "ok" ? (
            <CheckCircle2 size={13} aria-hidden="true" />
          ) : (
            <AlertCircle size={13} aria-hidden="true" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}
    </div>
  );
}
