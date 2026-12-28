import { useEffect, useRef, useState } from "react";
import { ClipboardCopy, Network, X } from "lucide-react";
import type { PlatformBridge } from "@inkpair/platform";
import { parseMermaidToActions } from "@inkpair/canvas-engine";
import type { ModularPipelineConfig } from "@inkpair/providers";
import type { BoardAction, ProviderId } from "@inkpair/schema";
import { BoardActionSchema } from "@inkpair/schema";
import { ProviderSettingsView, type LiveVoicePrefs } from "./ProviderSettingsView";

interface ConnectModalProps {
  open: boolean;
  onClose: () => void;
  platform: PlatformBridge;
  roomId: string;
  activeProvider: ProviderId;
  voicePrefs: LiveVoicePrefs;
  onVoicePrefsChange: (next: LiveVoicePrefs) => void;
  onSelectProvider: (id: ProviderId) => void;
  modularConfig: ModularPipelineConfig;
  onModularConfigChange: (cfg: ModularPipelineConfig) => void;
  onCopyBoardPack: () => Promise<void>;
  onApplyActions: (actions: BoardAction[]) => void;
  onStatus: (msg: string) => void;
}

type HubTab = "all" | "realtime" | "local" | "mcp" | "bridge";

export function ConnectModal({
  open,
  onClose,
  platform,
  roomId,
  activeProvider,
  voicePrefs,
  onVoicePrefsChange,
  onSelectProvider,
  modularConfig,
  onModularConfigChange,
  onCopyBoardPack,
  onApplyActions,
  onStatus
}: ConnectModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<HubTab>("all");
  const [patchText, setPatchText] = useState("");

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    else if (!open && dlg.open) dlg.close();
  }, [open]);

  const handleApplyPatch = () => {
    const trimmed = patchText.trim();
    if (!trimmed) return;
    if (/^(flowchart|graph)\s+(LR|TD|TB|RL|BT)/im.test(trimmed)) {
      const actions = parseMermaidToActions(trimmed);
      if (actions.length === 0) {
        onStatus("No Mermaid nodes or edges parsed");
        return;
      }
      onApplyActions(actions);
      setPatchText("");
      onClose();
      onStatus(`Imported ${actions.length - 1} Mermaid element(s) onto draft layer`);
      return;
    }
    try {
      const raw = JSON.parse(trimmed) as unknown;
      const list = Array.isArray(raw) ? raw : [raw];
      const valid: BoardAction[] = [];
      for (const item of list) {
        const res = BoardActionSchema.safeParse(item);
        if (res.success) valid.push(res.data);
      }
      if (valid.length === 0) {
        onStatus("No valid Inkpair actions found in JSON patch");
        return;
      }
      onApplyActions(valid);
      setPatchText("");
      onClose();
      onStatus(`Applied ${valid.length} AI action(s) to board`);
    } catch {
      onStatus("Paste valid JSON BoardAction[] or a Mermaid flowchart");
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="inkpair-dialog"
      {...({ closedby: "any" } as Record<string, string>)}
      aria-labelledby="connect-dialog-title"
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = "";
        onClose();
      }}
    >
      <div className="dialog-inner">
        <div className="dialog-head">
          <div>
            <h1 id="connect-dialog-title">
              <Network size={20} color="var(--secondary)" aria-hidden="true" />
              Connect AI &amp; Apps
            </h1>
            <p className="dialog-subtitle">
              Manage saved keys, local pipelines, MCP 2026-07-28 connectors, and JSON/Mermaid patches.
            </p>
          </div>
          <button type="button" className="tool-btn" aria-label="Close modal" onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="tab-row" role="tablist" aria-label="Connection categories">
          {(
            [
              ["all", "All Connections"],
              ["realtime", "Realtime Voice"],
              ["local", "Local / Open Source"],
              ["mcp", "MCP & Web Apps"],
              ["bridge", "Quick Bridge"]
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className="tab-btn"
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>

        {tab !== "bridge" && (
          <ProviderSettingsView
            section={tab}
            platform={platform}
            roomId={roomId}
            activeProvider={activeProvider}
            voicePrefs={voicePrefs}
            onVoicePrefsChange={onVoicePrefsChange}
            onSelectProvider={onSelectProvider}
            modularConfig={modularConfig}
            onModularConfigChange={onModularConfigChange}
            onStatus={onStatus}
          />
        )}

        {(tab === "all" || tab === "bridge") && (
          <section className="hub-card" aria-label="Quick Bridge">
            <div className="hub-card-head">
              <span>Quick Bridge (JSON or Mermaid)</span>
            </div>
            <p style={{ margin: 0, fontSize: 12.5, color: "var(--ink-muted)" }}>
              Works with any AI app — paste a Inkpair JSON action array or a Mermaid flowchart to preview on the Draft Layer.
            </p>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className="drawer-cta"
                style={{ width: "auto" }}
                onClick={async () => {
                  await onCopyBoardPack();
                  onStatus("Copied Board Pack (scene graph + prompt guide)");
                }}
              >
                <ClipboardCopy size={15} aria-hidden="true" />
                Copy Board Pack
              </button>
              <button type="button" className="drawer-cta secondary" style={{ width: "auto" }} onClick={handleApplyPatch}>
                Apply JSON Patch or Mermaid
              </button>
            </div>
            <textarea
              className="field-textarea field-mono"
              rows={3}
              placeholder={"flowchart LR\n  A[Client] --> B[API]\n  B --> C[Database]"}
              value={patchText}
              onChange={(e) => setPatchText(e.target.value)}
              aria-label="Paste JSON action patch or Mermaid flowchart"
            />
          </section>
        )}

        <div className="dialog-footer">
          <span>
            Direct BYOK keys stay in your browser (or OS keychain on Desktop). Hosted sessions use short-lived ephemeral
            tokens.
          </span>
          <span className="desktop-link">Desktop: apps/desktop (Tauri v2 · macOS · Windows · Linux)</span>
        </div>
      </div>
    </dialog>
  );
}
