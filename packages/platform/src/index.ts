export type PlatformKind = "web" | "desktop";

export interface SecretVault {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  readonly storageLabel: string;
}

export interface FileBridge {
  openBundle(): Promise<{ name: string; bytes: Uint8Array } | null>;
  saveBundle(name: string, bytes: Uint8Array): Promise<void>;
}

export interface LocalRuntimeInfo {
  id: string;
  label: string;
  endpoint: string;
  reachable: boolean;
}

export interface PlatformBridge {
  readonly kind: PlatformKind;
  readonly secrets: SecretVault;
  readonly files: FileBridge;
  detectLocalRuntimes(): Promise<LocalRuntimeInfo[]>;
  getMcpInstallSnippet(client: "claude_code" | "codex" | "cursor" | "claude_web" | "gemini_web" | "chatgpt_web", serverUrl: string, token?: string): string;
  supportsGlobalHotkey(): boolean;
  openExternalUrl(url: string): void;
}

const STORAGE_PREFIX = "inkpair.secret.";

/**
 * Web default SecretVault.
 * NOTE: Stores BYOK keys locally in browser storage (or session-only fallback).
 * Desktop (Tauri v2) replaces this with OS Keychain via PlatformBridge.
 */
export function createWebSecretVault(mode: "local" | "session" = "session"): SecretVault {
  const memory = new Map<string, string>();
  const getStorage = (): Storage | null => {
    if (typeof window === "undefined") return null;
    try {
      return mode === "local" ? window.localStorage : window.sessionStorage;
    } catch {
      return null;
    }
  };

  return {
    storageLabel: mode === "local" ? "Browser local storage" : "Session memory only",
    async get(key) {
      const s = getStorage();
      if (!s) return memory.get(key) ?? null;
      return s.getItem(STORAGE_PREFIX + key);
    },
    async set(key, value) {
      const s = getStorage();
      if (!s) {
        memory.set(key, value);
        return;
      }
      s.setItem(STORAGE_PREFIX + key, value);
    },
    async delete(key) {
      const s = getStorage();
      if (!s) {
        memory.delete(key);
        return;
      }
      s.removeItem(STORAGE_PREFIX + key);
    }
  };
}

export function createWebPlatformBridge(secretMode: "local" | "session" = "local"): PlatformBridge {
  return {
    kind: "web",
    secrets: createWebSecretVault(secretMode),
    files: {
      async openBundle() {
        if (typeof document === "undefined") return null;
        return new Promise((resolve) => {
          const input = document.createElement("input");
          input.type = "file";
          input.accept = ".wb,.json,.excalidraw";
          input.onchange = async () => {
            const file = input.files?.[0];
            if (!file) return resolve(null);
            const buf = new Uint8Array(await file.arrayBuffer());
            resolve({ name: file.name, bytes: buf });
          };
          input.oncancel = () => resolve(null);
          input.click();
        });
      },
      async saveBundle(name, bytes) {
        if (typeof document === "undefined") return;
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        const blob = new Blob([copy], { type: "application/octet-stream" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    },
    async detectLocalRuntimes() {
      // Web browsers probe only explicitly configured endpoints (mixed-content safe).
      return [];
    },
    getMcpInstallSnippet(client, serverUrl, token) {
      const mcpUrl = `${serverUrl.replace(/\/$/, "")}/mcp`;
      const authHeader = token ? ` --header "Authorization: Bearer ${token}"` : "";
      switch (client) {
        case "claude_code":
          return `claude mcp add --transport http inkpair ${mcpUrl}${authHeader}`;
        case "codex":
          return `codex mcp add inkpair --url ${mcpUrl}`;
        case "cursor":
          return JSON.stringify(
            {
              mcpServers: {
                inkpair: {
                  url: mcpUrl,
                  ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {})
                }
              }
            },
            null,
            2
          );
        case "claude_web":
        case "gemini_web":
        case "chatgpt_web":
          return mcpUrl;
      }
    },
    supportsGlobalHotkey() {
      return false;
    },
    openExternalUrl(url) {
      if (typeof window !== "undefined") {
        window.open(url, "_blank", "noopener,noreferrer");
      }
    }
  };
}
