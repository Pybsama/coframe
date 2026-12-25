import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Circle,
  Diamond,
  Eraser,
  Eye,
  EyeOff,
  FolderKanban,
  FolderPlus,
  Frame,
  Hand,
  Highlighter,
  History,
  Keyboard,
  Mic,
  Moon,
  MousePointer2,
  Network,
  PanelRight,
  Pause,
  PenLine,
  Play,
  Redo2,
  Settings,
  Sparkles,
  Square,
  StickyNote,
  Sun,
  Type,
  Undo2,
  Users,
  Volume2,
  VolumeX,
  Wand2
} from "lucide-react";
import {
  ActionQueue,
  PcmPlaybackQueue,
  buildCoframeSystemContext,
  computeRmsLevel,
  float32ToPcm16kBase64,
  mapToolCallToAction,
  type LiveBoardSession
} from "@coframe/ai-core";
import {
  BoardRegistry,
  BoardStore,
  CanvasEngine,
  HUMAN_ORIGIN,
  ReplayRecorder,
  exportBoardPngBytes,
  exportElementsAsSvg,
  exportPortableBundle,
  exportToMarkdown,
  formatDurationMs,
  importPortableBundle,
  type BoardListEntry,
  type ToolId
} from "@coframe/canvas-engine";
import { HocuspocusProvider } from "@hocuspocus/provider";
import { BUILTIN_MODE_PACKS, seedBoardTemplate } from "@coframe/mode-packs";
import { createWebPlatformBridge } from "@coframe/platform";
import {
  GeminiLiveSession,
  ModularPipelineSession,
  OpenAIRealtimeSession,
  type ModularPipelineConfig
} from "@coframe/providers";
import type {
  BoardAction,
  BoardElement,
  BoardTheme,
  CaptionEntry,
  GridStyle,
  MemoryEntry,
  ModeId,
  ProposalGroupSummary,
  ProviderId,
  RenderStyle
} from "@coframe/schema";
import { BoardsModal } from "./components/BoardsModal";
import { ConnectModal } from "./components/ConnectModal";
import { ContextMenu } from "./components/ContextMenu";
import { Dashboard } from "./components/Dashboard";
import type { LiveVoicePrefs } from "./components/ProviderSettingsView";
import { SelectionToolbar } from "./components/SelectionToolbar";
import { SettingsModal, type AiEtiquette } from "./components/SettingsModal";
import { ShortcutsModal } from "./components/ShortcutsModal";
import { TeammateDrawer, type AiTraceItem } from "./components/TeammateDrawer";

const DEFAULT_MODULAR_CFG: ModularPipelineConfig = {
  llmBaseUrl: "http://localhost:11434/v1",
  llmModel: "llama3.2",
  sttProvider: "browser",
  ttsProvider: "browser"
};

function hasRoomParam(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).has("room");
}

function getInitialBoardId(): string {
  if (typeof window === "undefined") return "main";
  const param = new URLSearchParams(window.location.search).get("room");
  return param ? param.replace(/[^a-zA-Z0-9_-]/g, "") : "main";
}

const PREFS_KEY = "coframe.prefs.v1";
interface GlobalPrefs {
  theme: BoardTheme;
  gridStyle: GridStyle;
  defaultStyle: RenderStyle;
  etiquette: AiEtiquette;
  providerId: ProviderId;
  voiceReplyEnabled: boolean;
  geminiVoice: string;
  openaiVoice: string;
  thinkingLevel: "minimal" | "low" | "medium" | "high";
}

function loadPrefs(): Partial<GlobalPrefs> {
  if (typeof localStorage === "undefined") return {};
  try {
    return JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") as Partial<GlobalPrefs>;
  } catch {
    return {};
  }
}

function savePrefs(patch: Partial<GlobalPrefs>): void {
  if (typeof localStorage === "undefined") return;
  try {
    const next = { ...loadPrefs(), ...patch };
    localStorage.setItem(PREFS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

export function App() {
  const mountRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const audioElRef = useRef<HTMLAudioElement>(null);
  const engineRef = useRef<CanvasEngine | null>(null);
  const storeRef = useRef<BoardStore | null>(null);
  const recorderRef = useRef<ReplayRecorder | null>(null);
  const queueRef = useRef<ActionQueue | null>(null);
  const liveSessionRef = useRef<LiveBoardSession | null>(null);
  const liveModalityRef = useRef<"audio" | "text" | null>(null);
  const liveProviderRef = useRef<ProviderId | null>(null);
  const liveHasMicRef = useRef(false);
  const handledCallIdsRef = useRef(new Set<string>());
  const captionsScrollRef = useRef<HTMLDivElement>(null);
  const playbackRef = useRef<PcmPlaybackQueue | null>(null);
  const voiceReplyEnabledRef = useRef<boolean>(true);
  const micCtxRef = useRef<AudioContext | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micRafRef = useRef<number | null>(null);
  const etiquetteRef = useRef<AiEtiquette>("hands_free");
  const pttHeldRef = useRef(false);
  const visionEnabledRef = useRef(false);
  const replayPlayRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const platform = useMemo(() => createWebPlatformBridge("local"), []);
  const registry = useMemo(() => new BoardRegistry(), []);

  const initialPrefs = useMemo(() => loadPrefs(), []);
  const [view, setView] = useState<"dashboard" | "board">(() => (hasRoomParam() ? "board" : "dashboard"));
  const [activeBoardId, setActiveBoardId] = useState<string>(() => getInitialBoardId());
  const [boards, setBoards] = useState<BoardListEntry[]>(() => registry.list());
  const [title, setTitle] = useState("Untitled Board");
  const [theme, setTheme] = useState<BoardTheme>(initialPrefs.theme ?? "vellum");
  const [gridStyle, setGridStyle] = useState<GridStyle>(initialPrefs.gridStyle ?? "grid");
  const [defaultStyle, setDefaultStyle] = useState<RenderStyle>(initialPrefs.defaultStyle ?? "sketchy");
  const [modeId, setModeId] = useState<ModeId>("co-thinker");
  const [etiquette, setEtiquette] = useState<AiEtiquette>(initialPrefs.etiquette ?? "hands_free");
  const [tool, setTool] = useState<ToolId>("select");
  const [zoom, setZoom] = useState(1);
  const [, setCameraTick] = useState(0);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [storeRev, setStoreRev] = useState(0);
  const [proposals, setProposals] = useState<ProposalGroupSummary[]>([]);
  const [memory, setMemory] = useState<MemoryEntry[]>([]);
  const [captions, setCaptions] = useState<CaptionEntry[]>([]);
  const [captionsExpanded, setCaptionsExpanded] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [boardsOpen, setBoardsOpen] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [replayOpen, setReplayOpen] = useState(false);
  const [replayMs, setReplayMs] = useState(0);
  const [replayDurationMs, setReplayDurationMs] = useState(1000);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [liveActive, setLiveActive] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [voiceReplyEnabled, setVoiceReplyEnabled] = useState<boolean>(initialPrefs.voiceReplyEnabled ?? true);
  const [micLevel, setMicLevel] = useState(0);
  const [visionEnabled, setVisionEnabled] = useState(false);
  const [providerId, setProviderId] = useState<ProviderId>(initialPrefs.providerId ?? "gemini-live-1");
  const [voicePrefs, setVoicePrefs] = useState<LiveVoicePrefs>({
    geminiVoice: initialPrefs.geminiVoice ?? "Fola",
    openaiVoice: initialPrefs.openaiVoice ?? "marin",
    thinkingLevel: initialPrefs.thinkingLevel ?? "low"
  });
  const [modularCfg, setModularCfg] = useState<ModularPipelineConfig>(DEFAULT_MODULAR_CFG);
  const [waitingPrompt, setWaitingPrompt] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiStateLabel, setAiStateLabel] = useState("");
  const [lastAiError, setLastAiError] = useState<string | null>(null);
  const [trace, setTrace] = useState<AiTraceItem[]>([]);
  const [statusMsg, setStatusMsg] = useState("");
  const [sseConnected, setSseConnected] = useState(false);
  const [collabConnected, setCollabConnected] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{ hitId: string | null; screenX: number; screenY: number } | null>(null);
  const [editing, setEditing] = useState<{
    id: string;
    value: string;
    x: number;
    y: number;
    w: number;
    h: number;
  } | null>(null);

  const pushCaption = useCallback(
    (transcriptId: string, source: "user" | "model" | "external_agent", text: string, isFinal: boolean) => {
      if (!text.trim()) return;
      setCaptions((prev) => {
        const idx = prev.findIndex((c) => c.transcriptId === transcriptId);
        if (idx >= 0) {
          const copy = [...prev];
          const existing = copy[idx]!;
          // Guard against a short trailing fragment ever shrinking an already accumulated caption
          const mergedText =
            existing.text && text.length < existing.text.length && !existing.text.includes(text)
              ? `${existing.text} ${text}`.trim()
              : existing.text && existing.text.startsWith(text)
                ? existing.text
                : text;
          copy[idx] = { transcriptId, source, text: mergedText, isFinal, updatedAt: Date.now() };
          return copy;
        }
        return [...prev.slice(-199), { transcriptId, source, text, isFinal, updatedAt: Date.now() }];
      });
    },
    []
  );

  const syncFromStore = useCallback(
    (store: BoardStore) => {
      const meta = store.getMeta();
      setTitle(meta.title);
      setTheme(meta.theme);
      setGridStyle(meta.gridStyle);
      setDefaultStyle(meta.defaultStyle);
      setModeId(meta.modeId);
      setCanUndo(store.canUndo());
      setCanRedo(store.canRedo());
      setProposals(store.getProposalGroups());
      setMemory(store.getMemory());
      if (recorderRef.current) {
        setReplayDurationMs(recorderRef.current.getDurationMs());
      }
      setStoreRev((n) => n + 1);
    },
    []
  );

  const switchBoard = useCallback((id: string) => {
    setActiveBoardId(id);
    setView("board");
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("room", id);
      window.history.replaceState({}, "", url.toString());
    }
    setSelectedIds([]);
    setReplayOpen(false);
    setReplayPlaying(false);
    setTrace([]);
    setCaptions([]);
    setLastAiError(null);
    setAiStateLabel("");
    handledCallIdsRef.current.clear();
    void liveSessionRef.current?.disconnect("complete");
    liveSessionRef.current = null;
    liveModalityRef.current = null;
    liveProviderRef.current = null;
    liveHasMicRef.current = false;
    setLiveActive(false);
  }, []);

  const goHomeDashboard = useCallback(() => {
    setView("dashboard");
    setBoards(registry.list());
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.delete("room");
      window.history.replaceState({}, "", url.toString());
    }
  }, [registry]);

  // Mount CanvasEngine + BoardStore + ReplayRecorder + ActionQueue + optional Hocuspocus live sync
  useEffect(() => {
    if (view !== "board") return;
    registry.ensure({
      id: activeBoardId,
      title: "Untitled Board",
      modeId: "co-thinker",
      updatedAt: Date.now(),
      template: "blank"
    });
    setBoards(registry.list());

    const store = new BoardStore(activeBoardId);
    const recorder = new ReplayRecorder(store);
    storeRef.current = store;
    recorderRef.current = recorder;
    let mounted = true;
    let collabProvider: HocuspocusProvider | null = null;

    const engine = new CanvasEngine(store, {
      onZoomChange: (z) => setZoom(z),
      onCameraChange: () => setCameraTick((n) => n + 1),
      onToolChange: (t) => setTool(t),
      onSelectionChange: (ids) => setSelectedIds(ids),
      onContextMenu: (p) => setCtxMenu({ hitId: p.hitId, screenX: p.screenX, screenY: p.screenY }),
      onDoubleClickPortal: (targetBoardId) => switchBoard(targetBoardId),
      onCreatePortalBoard: (portalTitle) => {
        const created = registry.create({
          title: portalTitle,
          modeId,
          template: "blank",
          parentBoardId: activeBoardId
        });
        setBoards(registry.list());
        return created.id;
      },
      onRequestTextEdit: (id, rect) => {
        const el = store.getElement(id);
        if (!el) return;
        setEditing({
          id,
          value: el.text ?? "",
          x: rect.x,
          y: rect.y,
          w: Math.max(160, rect.w),
          h: Math.max(56, rect.h)
        });
      },
      onPenInterrupt: () => {
        if (queueRef.current && queueRef.current.getPendingCount() > 0) {
          queueRef.current.interrupt();
          recorder.recordMarker("user_interrupt", "Pen interrupt");
          setStatusMsg("Paused AI drawing so you can sketch");
        }
      },
      onLaserCircle: (ids) => {
        if (ids.length > 0) {
          setStatusMsg(`Highlighted ${ids.length} element(s) for AI context`);
          if (liveSessionRef.current) {
            liveSessionRef.current.sendContextEvent({
              kind: "deictic",
              context: engine.getDeicticContext()
            });
          }
        }
      },
      onViewportSettle: () => {
        if (liveSessionRef.current && visionEnabledRef.current) {
          const snap = engine.captureSnapshot(48 * 1024);
          if (snap) {
            liveSessionRef.current.sendVisionFrame(snap.base64, {
              worldBounds: snap.worldBounds,
              reason: "pan_settle"
            });
          }
        }
      }
    });

    const queue = new ActionQueue(engine, {
      onCaption: (text, source) => pushCaption(`cap_${Date.now()}`, source, text, true),
      onWaitingForUser: (prompt) => {
        setWaitingPrompt(prompt);
        setDrawerOpen(true);
        recorder.recordMarker("checkpoint", prompt);
      },
      onCheckpoint: (t) => {
        recorder.recordMarker("checkpoint", t);
        setStatusMsg(`Checkpoint saved: ${t}`);
      },
      onActionExecuted: (entry) => {
        setTrace((prev) => [
          ...prev.slice(-24),
          { id: `tr_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`, label: entry.label, elementId: entry.elementId, timestamp: Date.now() }
        ]);
      }
    });

    engineRef.current = engine;
    queueRef.current = queue;

    const unsub = store.subscribe(() => syncFromStore(store));
    if (mountRef.current) engine.mount(mountRef.current);

    void store.whenSynced().then(() => {
      if (!mounted) return;
      const meta = registry.get(activeBoardId);
      if (store.getElements().length === 0) {
        if (meta?.template && meta.template !== "blank") {
          seedBoardTemplate(store, meta.template);
          recorder.resetBaseline();
        } else {
          const prefs = loadPrefs();
          store.updateMeta({
            theme: prefs.theme ?? theme,
            gridStyle: prefs.gridStyle ?? gridStyle,
            defaultStyle: prefs.defaultStyle ?? defaultStyle
          });
        }
      }
      syncFromStore(store);
      setReplayDurationMs(recorder.getDurationMs());
      setReplayMs(recorder.getDurationMs());
      engine.fitElements(undefined, 90);

      // Connect real Hocuspocus Yjs multiplayer sync (silently falls back to offline local-first if server WS isn't running)
      if (typeof window !== "undefined") {
        const wsProto = window.location.protocol === "https:" ? "wss" : "ws";
        const wsUrl = `${wsProto}://${window.location.hostname}:8788`;
        collabProvider = new HocuspocusProvider({
          url: wsUrl,
          name: activeBoardId,
          document: store.doc,
          onConnect: () => setCollabConnected(true),
          onDisconnect: () => setCollabConnected(false)
        });
      }
    });

    return () => {
      mounted = false;
      unsub();
      collabProvider?.destroy();
      setCollabConnected(false);
      recorder.destroy();
      engine.unmount();
      void playbackRef.current?.close();
      playbackRef.current = null;
      void liveSessionRef.current?.disconnect("complete");
      liveSessionRef.current = null;
      liveModalityRef.current = null;
      liveProviderRef.current = null;
      setLiveActive(false);
      store.destroy();
    };
  }, [view, activeBoardId, pushCaption, registry, switchBoard, syncFromStore]);

  // Live SSE listener so external MCP agents (Claude Code, Claude Web, Gemini Web, ChatGPT Web, Agent SDK)
  // animate directly onto the canvas in real time!
  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const es = new EventSource(`/api/rooms/${encodeURIComponent(activeBoardId)}/events`);
    es.addEventListener("connected", () => setSseConnected(true));
    es.addEventListener("action", (msg) => {
      try {
        const ev = JSON.parse((msg as MessageEvent).data) as {
          actorName: string;
          actorPeerId: string;
          action: BoardAction;
        };
        queueRef.current?.enqueue(ev.action, {
          actorPeerId: ev.actorPeerId,
          actorName: ev.actorName,
          actorKind: "external_agent",
          skipIfExists: true
        });
        setStatusMsg(`${ev.actorName} updated board (${ev.action.type})`);
      } catch {
        // ignore malformed event
      }
    });
    es.onerror = () => setSseConnected(false);
    return () => {
      es.close();
      setSseConnected(false);
    };
  }, [activeBoardId]);

  useEffect(() => {
    visionEnabledRef.current = visionEnabled;
  }, [visionEnabled]);

  useEffect(() => {
    voiceReplyEnabledRef.current = voiceReplyEnabled;
    if (!voiceReplyEnabled) playbackRef.current?.flush();
  }, [voiceReplyEnabled]);

  // Auto-scroll bottom captions card ONLY when user is near the bottom (never fights manual scroll!)
  useEffect(() => {
    const el = captionsScrollRef.current;
    if (!el) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 90) {
      el.scrollTop = el.scrollHeight;
    }
  }, [captions, replayOpen, drawerOpen, captionsExpanded]);

  useEffect(() => {
    etiquetteRef.current = etiquette;
    if (liveSessionRef.current) {
      liveSessionRef.current.setMicMuted(etiquette === "ptt" && !pttHeldRef.current);
    }
  }, [etiquette]);

  // Global keyboard shortcuts: `?` opens Shortcuts modal; hold Space for Push-to-Talk when live!
  useEffect(() => {
    if (view !== "board") return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || (e.target as HTMLElement | null)?.isContentEditable) return;
      if (e.key === "?") {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
      }
      if (e.code === "Space" && etiquetteRef.current === "ptt" && liveSessionRef.current && !pttHeldRef.current) {
        pttHeldRef.current = true;
        liveSessionRef.current.setMicMuted(false);
        setStatusMsg("Push-to-Talk active — listening");
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space" && etiquetteRef.current === "ptt" && pttHeldRef.current) {
        pttHeldRef.current = false;
        liveSessionRef.current?.setMicMuted(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [view]);

  // Persist global prefs & apply root theme attribute
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    savePrefs({
      theme,
      gridStyle,
      defaultStyle,
      etiquette,
      providerId,
      voiceReplyEnabled,
      geminiVoice: voicePrefs.geminiVoice,
      openaiVoice: voicePrefs.openaiVoice,
      thinkingLevel: voicePrefs.thinkingLevel
    });
    engineRef.current?.forceRedraw();
  }, [theme, gridStyle, defaultStyle, etiquette, providerId, voiceReplyEnabled, voicePrefs]);

  // Load saved modular pipeline config
  useEffect(() => {
    void (async () => {
      const saved = await platform.secrets.get("modular_cfg");
      if (saved) {
        try {
          setModularCfg(JSON.parse(saved) as ModularPipelineConfig);
        } catch {
          // ignore
        }
      }
    })();
  }, [platform]);

  // Roving tabindex fallback ONLY when native focusgroup is unsupported
  useEffect(() => {
    const bar = toolbarRef.current;
    if (!bar || "focusGroup" in HTMLElement.prototype) return;
    const items = Array.from(bar.querySelectorAll<HTMLButtonElement>("button"));
    items.forEach((b, i) => {
      b.tabIndex = i === 0 ? 0 : -1;
    });
    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as HTMLButtonElement;
      if (items.includes(target)) {
        items.forEach((b) => {
          b.tabIndex = b === target ? 0 : -1;
        });
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const idx = items.indexOf(document.activeElement as HTMLButtonElement);
      if (idx < 0) return;
      const rtl = getComputedStyle(bar).direction === "rtl";
      const step =
        e.key === "ArrowRight" ? (rtl ? -1 : 1) : e.key === "ArrowLeft" ? (rtl ? 1 : -1) : 0;
      if (step !== 0) {
        e.preventDefault();
        items[(idx + step + items.length) % items.length]?.focus();
      }
    };
    bar.addEventListener("focusin", onFocusIn);
    bar.addEventListener("keydown", onKeyDown);
    return () => {
      bar.removeEventListener("focusin", onFocusIn);
      bar.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  // Replay playback timer
  useEffect(() => {
    if (!replayPlaying) {
      if (replayPlayRef.current) clearInterval(replayPlayRef.current);
      return;
    }
    replayPlayRef.current = setInterval(() => {
      setReplayMs((prev) => {
        const next = prev + 250;
        if (next >= replayDurationMs) {
          setReplayPlaying(false);
          return replayDurationMs;
        }
        return next;
      });
    }, 200);
    return () => {
      if (replayPlayRef.current) clearInterval(replayPlayRef.current);
    };
  }, [replayPlaying, replayDurationMs]);

  const stopMicStreaming = useCallback(async () => {
    if (micRafRef.current !== null) {
      cancelAnimationFrame(micRafRef.current);
      micRafRef.current = null;
    }
    setMicLevel(0);
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;
    await micCtxRef.current?.close();
    micCtxRef.current = null;
  }, []);

  const startMicPcmStreaming = useCallback(async (session: LiveBoardSession) => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
      micStreamRef.current = stream;
      const ctx = new AudioContext();
      micCtxRef.current = ctx;
      const src = ctx.createMediaStreamSource(stream);
      // Zero-gain node keeps ScriptProcessor ticking with ZERO speaker echo/feedback!
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;
      let lastMeterUpdate = 0;
      proc.onaudioprocess = (ev) => {
        const data = ev.inputBuffer.getChannelData(0);
        const now = performance.now();
        if (now - lastMeterUpdate > 70) {
          lastMeterUpdate = now;
          setMicLevel(etiquetteRef.current === "ptt" && !pttHeldRef.current ? 0 : computeRmsLevel(data));
        }
        if (etiquetteRef.current === "ptt" && !pttHeldRef.current) return;
        session.sendAudioChunk(float32ToPcm16kBase64(data, ctx.sampleRate));
      };
      src.connect(proc);
      proc.connect(silentGain);
      silentGain.connect(ctx.destination);
    } catch {
      setStatusMsg("Microphone permission unavailable — you can still type messages in the Teammate drawer");
    }
  }, []);

  const buildSelfAwarePrompt = useCallback(
    (voiceActive: boolean) => {
      const store = storeRef.current;
      const engine = engineRef.current;
      const sg = store?.toSceneGraph();
      const mem = store?.getMemory() ?? [];
      const deictic = engine?.getDeicticContext();
      const sceneSummary = sg
        ? sg.nodes.length === 0
          ? "Canvas is currently empty (blank board)."
          : [
              `Nodes (${sg.nodes.length}):`,
              ...sg.nodes.slice(0, 40).map((n) => `  - id="${n.id}" type=${n.type} layer=${n.layer} locked=${n.locked} text="${(n.text ?? "").replace(/\n/g, " / ")}"`),
              sg.edges.length > 0
                ? `Edges (${sg.edges.length}): ` + sg.edges.slice(0, 30).map((e) => `${e.fromId}->${e.toId}${e.label ? `(${e.label})` : ""}`).join(", ")
                : ""
            ]
              .filter(Boolean)
              .join("\n")
        : undefined;
      const memorySummary =
        mem.length > 0 ? mem.map((m) => `- [${m.kind}] ${m.text}`).join("\n") : undefined;
      const deicticSummary = deictic
        ? `selected=${JSON.stringify(deictic.selectedIds)} hover=${deictic.pointerHoverId ?? "none"} circled=${JSON.stringify(deictic.laserCircledIds)}`
        : undefined;

      return buildCoframeSystemContext(BUILTIN_MODE_PACKS[modeId].systemPrompt, {
        platform: platform.kind,
        roomId: activeBoardId,
        boardTitle: title,
        modeId,
        providerId,
        voiceActive,
        visionEnabled,
        fullDuplex: providerId === "gemini-live-duplex-1",
        sceneSummary,
        memorySummary,
        deicticSummary
      });
    },
    [activeBoardId, modeId, platform.kind, providerId, title, visionEnabled]
  );

  const ensurePlaybackQueue = useCallback(() => {
    if (!playbackRef.current) {
      playbackRef.current = new PcmPlaybackQueue((state, err) => {
        setAudioBlocked(state === "suspended");
        if (err) {
          setStatusMsg(`Audio playback issue: ${err}`);
        }
      });
    }
    return playbackRef.current;
  }, []);

  // Unlock WebAudio on the user's very first pointer/key gesture so browser autoplay never silences AI voice
  useEffect(() => {
    const unlockOnce = () => {
      ensurePlaybackQueue().unlock();
    };
    window.addEventListener("pointerdown", unlockOnce, { passive: true, once: true });
    window.addEventListener("keydown", unlockOnce, { passive: true, once: true });
    return () => {
      window.removeEventListener("pointerdown", unlockOnce);
      window.removeEventListener("keydown", unlockOnce);
    };
  }, [ensurePlaybackQueue]);

  const attachSessionListeners = useCallback(
    (session: LiveBoardSession, requireMic: boolean) => {
      const playback = ensurePlaybackQueue();
      session.on((ev) => {
        if (ev.type === "connected") {
          setLiveActive(requireMic);
          setLastAiError(null);
          setAiStateLabel(
            requireMic
              ? session.capabilities.fullDuplex
                ? `${providerId} · Full-Duplex`
                : `${providerId} · Listening`
              : voiceReplyEnabledRef.current
                ? `${providerId} · Text + Voice Ready`
                : `${providerId} · Live Text Ready`
          );
          setStatusMsg(`Connected to ${providerId}`);
        } else if (ev.type === "audio_chunk") {
          // Speak aloud on BOTH voice calls AND typed turns whenever voice replies are enabled!
          if (voiceReplyEnabledRef.current || requireMic) {
            playback.enqueuePcm24k(ev.pcm24kBase64);
            setAiStateLabel("Live · Speaking…");
          }
        } else if (ev.type === "status") {
          if (ev.status === "idle") {
            setAiBusy(false);
            setAiStateLabel(requireMic ? "Live · Listening" : `${providerId} · Ready`);
          } else if (ev.status === "in_progress") {
            setAiBusy(true);
            setAiStateLabel(requireMic ? "Live · Thinking & Drawing…" : "Streaming & Drawing…");
          }
        } else if (ev.type === "interrupted") {
          if (session.capabilities.interruptFlushMode === "hard_flush") {
            playbackRef.current?.flush();
            queueRef.current?.interrupt();
          }
          setAiBusy(false);
          setAiStateLabel("Interrupted · Ready");
        } else if (ev.type === "transcript") {
          pushCaption(ev.entry.transcriptId, ev.entry.source, ev.entry.text, ev.entry.isFinal);
        } else if (ev.type === "function_call") {
          // Deduplicate repeated call IDs so live retries never draw duplicate boxes
          if (ev.callId && handledCallIdsRef.current.has(ev.callId)) return;
          if (ev.callId) handledCallIdsRef.current.add(ev.callId);

          if (ev.name === "__raw_action__") {
            queueRef.current?.enqueue(ev.args as unknown as BoardAction);
          } else if (ev.name === "board_get_scene") {
            void session.sendToolResult(ev.callId, ev.name, engineRef.current?.store.toSceneGraph());
          } else {
            const action = mapToolCallToAction(ev.name, ev.args);
            if (action && queueRef.current) {
              void queueRef.current.enqueueAndAwait(action).then((res) => {
                void session.sendToolResult(ev.callId, ev.name, res);
              });
            } else {
              void session.sendToolResult(ev.callId, ev.name, { ok: false, error: "Unknown tool" }, true);
            }
          }
        } else if (ev.type === "error") {
          setLastAiError(ev.message);
          setAiBusy(false);
          setAiStateLabel("Error");
          setStatusMsg(`Live error: ${ev.message}`);
        } else if (ev.type === "closed") {
          void stopMicStreaming();
          if (liveSessionRef.current === session) {
            liveSessionRef.current = null;
            liveModalityRef.current = null;
            liveProviderRef.current = null;
            liveHasMicRef.current = false;
          }
          setLiveActive(false);
          setAiBusy(false);
          setAiStateLabel("");
        }
      });
    },
    [ensurePlaybackQueue, providerId, pushCaption, stopMicStreaming]
  );

  /**
   * Opens or reuses a persistent streaming live session for BOTH voice calls AND typed turns.
   * When typing with voiceReplyEnabled=true, requests `outputModality: "audio"` + `requireMic: false`
   * so you get BOTH full text AND real voice output without any unwanted mic prompt!
   */
  const ensureLiveSession = useCallback(
    async (modality: "audio" | "text", requireMic = false): Promise<LiveBoardSession | null> => {
      const targetProvider: ProviderId =
        !requireMic && providerId === "gemini-live-duplex-1" ? "gemini-live-1" : providerId;

      if (
        liveSessionRef.current?.isConnected() &&
        liveProviderRef.current === targetProvider &&
        (!requireMic || liveHasMicRef.current) &&
        (liveModalityRef.current === modality || liveModalityRef.current === "audio")
      ) {
        return liveSessionRef.current;
      }

      // Close stale or lower-capability session cleanly
      if (liveSessionRef.current) {
        await stopMicStreaming();
        await liveSessionRef.current.disconnect("complete");
        liveSessionRef.current = null;
        liveModalityRef.current = null;
        liveProviderRef.current = null;
        liveHasMicRef.current = false;
      }

      const systemInstruction = buildSelfAwarePrompt(modality === "audio");

      if (targetProvider === "modular-pipeline") {
        const session = new ModularPipelineSession(modularCfg);
        attachSessionListeners(session, requireMic);
        await session.connect({ modeId, systemInstruction, outputModality: modality, requireMic });
        liveSessionRef.current = session;
        liveModalityRef.current = modality;
        liveProviderRef.current = targetProvider;
        liveHasMicRef.current = requireMic;
        return session;
      }

      const needsOpenai =
        targetProvider === "openai-realtime-2.1" || targetProvider === "openai-realtime-2.1-mini";
      const geminiKey = await platform.secrets.get("gemini_api_key");
      const openaiKey = await platform.secrets.get("openai_api_key");

      // Prefer server-brokered ephemeral WebRTC / WS token first (handles both server keys AND AQ.Ab8... BYOK keys cleanly!)
      if (needsOpenai) {
        let ephemeralToken: string | undefined;
        try {
          const headers: Record<string, string> = { "Content-Type": "application/json" };
          if (openaiKey) headers["X-Coframe-Provider-Key"] = openaiKey;
          const res = await fetch("/api/live/openai/session", {
            method: "POST",
            headers,
            body: JSON.stringify({
              model: targetProvider === "openai-realtime-2.1-mini" ? "gpt-realtime-2.1-mini" : "gpt-realtime-2.1",
              voice: voicePrefs.openaiVoice,
              modeId,
              systemInstruction
            })
          });
          if (res.ok) {
            const data = (await res.json()) as { ephemeralToken: string };
            ephemeralToken = data.ephemeralToken;
          }
        } catch {
          // fall back to direct key below
        }
        if (!ephemeralToken && !openaiKey) {
          setLastAiError("Add an OpenAI API key in AI & Keys (or configure server OPENAI_API_KEY).");
          setConnectOpen(true);
          return null;
        }
        const session = new OpenAIRealtimeSession(
          targetProvider === "openai-realtime-2.1-mini" ? "gpt-realtime-2.1-mini" : "gpt-realtime-2.1"
        );
        attachSessionListeners(session, requireMic);
        await session.connect({
          modeId,
          systemInstruction,
          voice: voicePrefs.openaiVoice,
          outputModality: modality,
          requireMic,
          ephemeralToken,
          apiKey: openaiKey ?? undefined,
          audioElement: audioElRef.current ?? undefined
        });
        liveSessionRef.current = session;
        liveModalityRef.current = modality;
        liveProviderRef.current = targetProvider;
        liveHasMicRef.current = requireMic;
        return session;
      }

      // Gemini Live (`gemini-live-1` or `gemini-live-duplex-1`)
      const geminiModel =
        targetProvider === "gemini-live-duplex-1" ? "gemini-live-duplex-1" : "gemini-live-1";
      const thinkingLevel =
        geminiModel === "gemini-live-duplex-1" && voicePrefs.thinkingLevel === "minimal"
          ? "medium"
          : voicePrefs.thinkingLevel;

      let brokerResult: { interactionId: string; authToken: string } | null = null;
      let brokerErr: string | null = null;
      try {
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (geminiKey) headers["X-Coframe-Provider-Key"] = geminiKey;
        const res = await fetch("/api/live/gemini/session", {
          method: "POST",
          headers,
          body: JSON.stringify({
            model: geminiModel,
            modeId,
            voice: voicePrefs.geminiVoice,
            language: "en-US",
            thinkingLevel,
            systemInstruction,
            outputModality: modality
          })
        });
        if (res.ok) {
          brokerResult = (await res.json()) as { interactionId: string; authToken: string };
        } else if (res.status !== 400) {
          const errJson = (await res.json().catch(() => null)) as { error?: string } | null;
          brokerErr = errJson?.error ?? `HTTP ${res.status}`;
        }
      } catch {
        // Server not reachable — fall through to direct WS
      }

      if (!brokerResult && !geminiKey) {
        setLastAiError("Add a Gemini API key in AI & Keys (or configure server GEMINI_API_KEY / use Local Ollama).");
        setConnectOpen(true);
        return null;
      }

      const session = new GeminiLiveSession(geminiModel);
      attachSessionListeners(session, requireMic);

      if (brokerResult) {
        await session.connect({
          modeId,
          systemInstruction,
          voice: voicePrefs.geminiVoice,
          language: "en-US",
          thinkingLevel,
          outputModality: modality,
          requireMic,
          interactionId: brokerResult.interactionId,
          ephemeralToken: brokerResult.authToken,
          audioElement: audioElRef.current ?? undefined,
          enableVision: visionEnabled
        });
      } else {
        try {
          await session.connect({
            modeId,
            systemInstruction,
            voice: voicePrefs.geminiVoice,
            language: "en-US",
            thinkingLevel,
            outputModality: modality,
            requireMic,
            apiKey: geminiKey!,
            audioElement: audioElRef.current ?? undefined,
            enableVision: visionEnabled
          });
        } catch (directErr) {
          const detail = directErr instanceof Error ? directErr.message : "Connection failed";
          throw new Error(brokerErr ? `${detail} (Live broker: ${brokerErr})` : detail);
        }
        if (requireMic) {
          void startMicPcmStreaming(session);
        }
      }

      liveSessionRef.current = session;
      liveModalityRef.current = modality;
      liveProviderRef.current = targetProvider;
      liveHasMicRef.current = requireMic;
      return session;
    },
    [attachSessionListeners, buildSelfAwarePrompt, modeId, modularCfg, platform, providerId, startMicPcmStreaming, stopMicStreaming, visionEnabled, voicePrefs]
  );

  const toggleLiveVoice = useCallback(async () => {
    ensurePlaybackQueue().unlock();
    if (liveActive) {
      queueRef.current?.interrupt();
      await stopMicStreaming();
      await liveSessionRef.current?.disconnect("complete");
      liveSessionRef.current = null;
      liveModalityRef.current = null;
      liveProviderRef.current = null;
      liveHasMicRef.current = false;
      setLiveActive(false);
      setStatusMsg("Voice session ended");
      return;
    }

    setLastAiError(null);
    setDrawerOpen(true);
    setAiStateLabel(`Connecting to ${providerId}…`);
    try {
      const session = await ensureLiveSession("audio", true);
      if (session) {
        if (etiquetteRef.current === "ptt") {
          session.setMicMuted(true);
          setStatusMsg("Connected (Push-to-Talk — hold Space to speak)");
        } else {
          setStatusMsg(`Live with ${providerId}`);
        }
      } else {
        setAiStateLabel("");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to connect live voice session";
      setLastAiError(msg);
      setAiStateLabel("Error");
      setStatusMsg(msg);
    }
  }, [ensureLiveSession, ensurePlaybackQueue, liveActive, providerId, stopMicStreaming]);

  const sendAiMessage = useCallback(
    async (text: string) => {
      // Unlock WebAudio synchronously inside the user's Enter/Send gesture so AI voice plays reliably!
      ensurePlaybackQueue().unlock();
      setLastAiError(null);
      setDrawerOpen(true);
      pushCaption(`u_${Date.now()}`, "user", text, true);

      try {
        setAiBusy(true);
        const alreadyLive = liveSessionRef.current?.isConnected();
        const desiredModality: "audio" | "text" =
          voiceReplyEnabledRef.current || (alreadyLive && liveHasMicRef.current) ? "audio" : "text";
        if (!alreadyLive) {
          setAiStateLabel(`Connecting live to ${providerId === "gemini-live-duplex-1" ? "gemini-live-1" : providerId}…`);
        }
        const session = await ensureLiveSession(desiredModality, Boolean(alreadyLive && liveHasMicRef.current));
        if (!session) {
          setAiBusy(false);
          setAiStateLabel("");
          return;
        }
        const engine = engineRef.current;
        if (engine) {
          session.sendContextEvent({ kind: "deictic", context: engine.getDeicticContext() });
        }
        await session.sendTextTurn(text, "immediate");
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Live AI request failed";
        setLastAiError(msg);
        setAiBusy(false);
        setAiStateLabel("Error");
      }
    },
    [ensureLiveSession, ensurePlaybackQueue, providerId, pushCaption]
  );

  const toggleVision = useCallback(() => {
    setVisionEnabled((prev) => {
      const next = !prev;
      liveSessionRef.current?.setVisionEnabled(next);
      setStatusMsg(next ? "Vision snapshots enabled (<= 48 KiB)" : "Vision off — video tracks stopped");
      return next;
    });
  }, []);

  const handleScrubReplay = (ms: number) => {
    setReplayMs(ms);
    const rec = recorderRef.current;
    const store = storeRef.current;
    if (!rec || !store) return;
    const reconstructed = rec.reconstructDocAt(ms);
    const snapMap = reconstructed.getMap<BoardElement>("elements");
    store.doc.transact(() => {
      const currentIds: string[] = [];
      store.elementsMap.forEach((_, k) => currentIds.push(k));
      for (const id of currentIds) {
        if (!snapMap.has(id)) store.elementsMap.delete(id);
      }
      snapMap.forEach((el, k) => store.elementsMap.set(k, el));
    }, "replay:restore");
    reconstructed.destroy();
  };

  const handleForkReplay = () => {
    const rec = recorderRef.current;
    if (!rec) return;
    const forkEntry = registry.create({
      title: `${title} (Fork)`,
      modeId,
      template: "blank",
      parentBoardId: activeBoardId
    });
    const bytes = rec.forkSnapshotAt(replayMs, forkEntry.id, forkEntry.title);
    const forkStore = new BoardStore(forkEntry.id, true, bytes);
    setTimeout(() => forkStore.destroy(), 300);
    setBoards(registry.list());
    switchBoard(forkEntry.id);
    setStatusMsg(`Forked new board at ${formatDurationMs(replayMs)}`);
  };

  const commitInlineEdit = () => {
    if (!editing || !engineRef.current) return;
    engineRef.current.store.updateElement(editing.id, { text: editing.value });
    setEditing(null);
  };

  const handleCopyBoardPack = async () => {
    const sg = engineRef.current?.store.toSceneGraph();
    if (!sg) return;
    const md = exportToMarkdown(engineRef.current!.store);
    const text = `Coframe Board Pack (${sg.title})\nReply with JSON array of Coframe BoardAction items or Mermaid flowchart:\n\n${md}\n\n${JSON.stringify(sg, null, 2)}`;
    await navigator.clipboard.writeText(text);
  };

  const handleExportSvg = () => {
    const els = engineRef.current?.store.getElements() ?? [];
    const svg = exportElementsAsSvg(els);
    void platform.files.saveBundle(`${title.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "coframe"}.svg`, new TextEncoder().encode(svg));
    setStatusMsg("Exported SVG");
  };

  const handleExportPng = async () => {
    if (!storeRef.current) return;
    const bytes = await exportBoardPngBytes(storeRef.current, 2);
    void platform.files.saveBundle(`${title.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "coframe"}.png`, bytes);
    setStatusMsg("Exported 2× PNG");
  };

  const handleExportMarkdown = () => {
    if (!storeRef.current) return;
    const md = exportToMarkdown(storeRef.current);
    void platform.files.saveBundle(`${title.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "coframe"}.md`, new TextEncoder().encode(md));
    setStatusMsg("Exported Markdown / ADR + Mermaid");
  };

  const handleExportBundle = () => {
    if (!storeRef.current) return;
    const bundle = exportPortableBundle(storeRef.current, recorderRef.current?.exportTimeline());
    void platform.files.saveBundle(
      `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "coframe"}.wb`,
      new TextEncoder().encode(JSON.stringify(bundle, null, 2))
    );
    setStatusMsg("Exported portable .wb bundle");
  };

  const handleImportBundle = async () => {
    const file = await platform.files.openBundle();
    if (!file) return;
    try {
      const text = new TextDecoder().decode(file.bytes);
      if (view === "dashboard" || !storeRef.current) {
        const entry = registry.create({ title: file.name.replace(/\.(wb|json)$/i, "") || "Imported Board", modeId: "co-thinker", template: "blank" });
        const tempStore = new BoardStore(entry.id, true);
        const { importedElements } = importPortableBundle(tempStore, text);
        registry.update(entry.id, { title: tempStore.getMeta().title, modeId: tempStore.getMeta().modeId });
        setTimeout(() => tempStore.destroy(), 400);
        setBoards(registry.list());
        switchBoard(entry.id);
        setStatusMsg(`Imported ${importedElements} element(s) from ${file.name}`);
        return;
      }
      const { importedElements, replay } = importPortableBundle(storeRef.current, text);
      if (replay && recorderRef.current) recorderRef.current.loadTimeline(replay);
      engineRef.current?.fitElements(undefined, 90);
      setStatusMsg(`Imported ${importedElements} element(s) from ${file.name}`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Failed to import .wb bundle");
    }
  };

  const handleClearBoard = () => {
    if (!storeRef.current) return;
    seedBoardTemplate(storeRef.current, "blank");
    storeRef.current.updateMeta({ title: "Untitled Board" });
    registry.update(activeBoardId, { title: "Untitled Board" });
    recorderRef.current?.resetBaseline();
    setCaptions([]);
    setWaitingPrompt(null);
    engineRef.current?.animator.removeCursor("coframe-ai");
    engineRef.current?.fitElements(undefined, 90);
    setSettingsOpen(false);
    setStatusMsg("Board cleared");
  };

  const selectedElements = useMemo(
    () =>
      selectedIds
        .map((id) => storeRef.current?.getElement(id))
        .filter((e): e is BoardElement => Boolean(e)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedIds, storeRev]
  );

  const breadcrumbs = registry.getBreadcrumbs(activeBoardId);

  const toolButtons: Array<{ id: ToolId; label: string; icon: React.ReactNode }> = [
    { id: "select", label: "Select (V)", icon: <MousePointer2 size={16} aria-hidden="true" /> },
    { id: "hand", label: "Pan (H)", icon: <Hand size={16} aria-hidden="true" /> },
    { id: "pen", label: "Pen (P)", icon: <PenLine size={16} aria-hidden="true" /> },
    { id: "highlighter", label: "Highlighter (M)", icon: <Highlighter size={16} aria-hidden="true" /> },
    { id: "laser", label: "Laser pointer (L)", icon: <Sparkles size={16} aria-hidden="true" /> },
    { id: "rect", label: "Rectangle (R)", icon: <Square size={16} aria-hidden="true" /> },
    { id: "ellipse", label: "Ellipse (O)", icon: <Circle size={16} aria-hidden="true" /> },
    { id: "diamond", label: "Diamond (D)", icon: <Diamond size={16} aria-hidden="true" /> },
    { id: "sticky", label: "Sticky note (S)", icon: <StickyNote size={16} aria-hidden="true" /> },
    { id: "arrow", label: "Arrow (A)", icon: <ArrowUpRight size={16} aria-hidden="true" /> },
    { id: "text", label: "Text (T)", icon: <Type size={16} aria-hidden="true" /> },
    { id: "frame", label: "Frame (F)", icon: <Frame size={16} aria-hidden="true" /> },
    { id: "subboard_portal", label: "Sub-Board Portal", icon: <FolderPlus size={16} aria-hidden="true" /> },
    { id: "eraser", label: "Eraser (E)", icon: <Eraser size={16} aria-hidden="true" /> }
  ];

  if (view === "dashboard") {
    return (
      <>
        <p role="status" className="sr-only">
          {statusMsg}
        </p>
        <Dashboard
          boards={boards}
          activeBoardId={activeBoardId}
          platform={platform}
          activeProvider={providerId}
          voicePrefs={voicePrefs}
          onVoicePrefsChange={setVoicePrefs}
          modularConfig={modularCfg}
          theme={theme}
          gridStyle={gridStyle}
          defaultStyle={defaultStyle}
          etiquette={etiquette}
          collabConnected={collabConnected}
          sseConnected={sseConnected}
          onOpenBoard={switchBoard}
          onCreateBoard={(t, m, tpl) => {
            const created = registry.create({ title: t, modeId: m, template: tpl });
            setBoards(registry.list());
            switchBoard(created.id);
          }}
          onRenameBoard={(id, nextTitle) => {
            registry.update(id, { title: nextTitle });
            setBoards(registry.list());
            setStatusMsg(`Renamed board to "${nextTitle}"`);
          }}
          onDuplicateBoard={(id) => {
            const orig = registry.get(id);
            if (!orig) return;
            const srcStore = new BoardStore(id, true);
            void srcStore.whenSynced().then(() => {
              const created = registry.create({ title: `${orig.title} (Copy)`, modeId: orig.modeId, template: "blank" });
              const copyStore = new BoardStore(created.id, true, srcStore.exportSnapshot());
              copyStore.updateMeta({ id: created.id, title: created.title });
              setTimeout(() => {
                copyStore.destroy();
                srcStore.destroy();
              }, 300);
              setBoards(registry.list());
              setStatusMsg(`Duplicated "${orig.title}"`);
            });
          }}
          onExportBoard={(id) => {
            const srcStore = new BoardStore(id, true);
            void srcStore.whenSynced().then(() => {
              const meta = srcStore.getMeta();
              const bundle = exportPortableBundle(srcStore);
              void platform.files.saveBundle(
                `${meta.title.toLowerCase().replace(/[^a-z0-9]+/g, "-") || id}.wb`,
                new TextEncoder().encode(JSON.stringify(bundle, null, 2))
              );
              setTimeout(() => srcStore.destroy(), 200);
              setStatusMsg(`Exported "${meta.title}"`);
            });
          }}
          onDeleteBoard={(id) => {
            registry.remove(id);
            setBoards(registry.list());
          }}
          onImportBundle={() => void handleImportBundle()}
          onSelectProvider={(id) => {
            setProviderId(id);
            setStatusMsg(`Default provider set to ${id}`);
          }}
          onModularConfigChange={(cfg) => {
            setModularCfg(cfg);
            void platform.secrets.set("modular_cfg", JSON.stringify(cfg));
          }}
          onThemeChange={setTheme}
          onGridChange={setGridStyle}
          onDefaultStyleChange={setDefaultStyle}
          onEtiquetteChange={setEtiquette}
          onStatus={setStatusMsg}
        />
      </>
    );
  }

  return (
    <div className={`studio-root${drawerOpen ? " drawer-open" : ""}`}>
      <div ref={mountRef} className="canvas-mount" aria-label="Coframe infinite whiteboard canvas" />
      <audio ref={audioElRef} autoPlay hidden />

      {/* Subtle zero-clutter empty board whisper (disappears automatically on first element!) */}
      {(storeRef.current?.getElements().length ?? 0) === 0 && (
        <div className="empty-whisper" aria-live="polite">
          <p className="empty-whisper-title">Blank canvas, ready when you are</p>
          <p className="empty-whisper-sub">Sketch with any tool below, or speak live to think and draw together.</p>
          <div className="empty-whisper-actions">
            <button type="button" className="voice-orb" onClick={() => void toggleLiveVoice()}>
              <Mic size={14} aria-hidden="true" /> Start Voice
            </button>
            <button type="button" className="pill-btn" onClick={() => setDrawerOpen(true)}>
              Open Teammate
            </button>
          </div>
        </div>
      )}

      <p role="status" className="sr-only">
        {statusMsg}
      </p>

      {/* Top minimal floating bar */}
      <header className="top-bar">
        <div className="top-cluster floating-surface">
          <button
            type="button"
            className="tool-btn"
            style={{ padding: 0, minInlineSize: 28, minBlockSize: 28 }}
            aria-label="Back to Main Dashboard"
            title="Back to Main Dashboard"
            onClick={goHomeDashboard}
          >
            <span className="brand-mark" aria-hidden="true">C</span>
          </button>
          <input
            className="board-title-input"
            value={title}
            aria-label="Board title"
            onChange={(e) => {
              setTitle(e.target.value);
              engineRef.current?.store.updateMeta({ title: e.target.value });
              registry.update(activeBoardId, { title: e.target.value });
            }}
          />
          <span className="status-pill sync">
            <span className="status-dot" aria-hidden="true" />
            {collabConnected ? "Live Sync" : sseConnected ? "Agent Ready" : "Local"}
          </span>
          <span className="status-pill byok hide-wide">
            {providerId === "modular-pipeline" ? "Local / Modular" : "Direct BYOK"}
          </span>
        </div>

        <nav className="mode-group floating-surface" aria-label="AI teammate mode">
          {(["tutor", "architect", "facilitator", "co-thinker"] as const).map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={modeId === id}
              className="mode-btn"
              onClick={() => {
                setModeId(id);
                engineRef.current?.store.updateMeta({ modeId: id });
                registry.update(activeBoardId, { modeId: id });
              }}
            >
              {BUILTIN_MODE_PACKS[id].name}
            </button>
          ))}
        </nav>

        <div className="top-cluster floating-surface">
          <button
            type="button"
            className="top-btn"
            title="Boards & Templates"
            onClick={() => {
              setBoards(registry.list());
              setBoardsOpen(true);
            }}
          >
            <FolderKanban size={15} aria-hidden="true" />
            Boards
          </button>
          <button
            type="button"
            className="top-btn"
            onClick={() => {
              const url = new URL(window.location.href);
              url.searchParams.set("room", activeBoardId);
              void navigator.clipboard?.writeText(url.toString());
              setStatusMsg("Copied room share link");
            }}
          >
            <Users size={15} aria-hidden="true" />
            Share
          </button>
          <button
            type="button"
            className="top-btn"
            aria-pressed={replayOpen}
            onClick={() => {
              setReplayOpen((v) => !v);
              if (recorderRef.current) setReplayDurationMs(recorderRef.current.getDurationMs());
            }}
          >
            <History size={15} aria-hidden="true" />
            Replay
          </button>
          <button type="button" className="top-btn connect-accent" onClick={() => setConnectOpen(true)}>
            <Network size={15} aria-hidden="true" />
            Connect Apps
          </button>
          <button
            type="button"
            className="top-btn"
            aria-pressed={drawerOpen}
            onClick={() => setDrawerOpen((v) => !v)}
          >
            <PanelRight size={15} aria-hidden="true" />
            Teammate
          </button>
          <button
            type="button"
            className="tool-btn"
            aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            title={theme === "dark" ? "Light mode" : "Dark mode"}
            onClick={() => {
              const next: BoardTheme = theme === "dark" ? "vellum" : "dark";
              setTheme(next);
              engineRef.current?.store.updateMeta({ theme: next });
            }}
          >
            {theme === "dark" ? <Sun size={15} aria-hidden="true" /> : <Moon size={15} aria-hidden="true" />}
          </button>
          <button
            type="button"
            className="tool-btn"
            aria-label="Keyboard shortcuts"
            title="Keyboard shortcuts (?)"
            onClick={() => setShortcutsOpen(true)}
          >
            <Keyboard size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="tool-btn"
            aria-label="Settings"
            title="Settings & Export"
            onClick={() => setSettingsOpen(true)}
          >
            <Settings size={16} aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Nested Sub-Board Breadcrumbs */}
      {breadcrumbs.length > 1 && (
        <nav className="breadcrumb-bar floating-surface" aria-label="Board hierarchy">
          {breadcrumbs.map((b, i) => (
            <span key={b.id} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              {i > 0 && <ChevronRight size={13} color="var(--ink-muted)" aria-hidden="true" />}
              <button
                type="button"
                className={`crumb-btn ${i === breadcrumbs.length - 1 ? "current" : ""}`}
                onClick={() => switchBoard(b.id)}
              >
                {b.title}
              </button>
            </span>
          ))}
        </nav>
      )}

      {/* Selection Contextual Style Toolbar */}
      <SelectionToolbar
        selected={selectedElements}
        onPatch={(patch) => engineRef.current?.updateSelectedElements(patch)}
        onDuplicate={() => engineRef.current?.duplicateSelected()}
        onDelete={() => engineRef.current?.deleteSelected()}
        onBringForward={() => engineRef.current?.bringSelectedForward()}
        onSendBackward={() => engineRef.current?.sendSelectedBackward()}
        onAskAi={() => {
          setDrawerOpen(true);
          void sendAiMessage("Explain or improve the elements I just selected on the board.");
        }}
      />

      {/* Floating Ghost Draft Proposal Pills (positioned cleanly BELOW box so text stays 100% readable) */}
      {proposals.map((group) => {
        const engine = engineRef.current;
        if (!engine) return null;
        const p = engine.worldToScreen(group.bbox[0], group.bbox[3] + 10);
        return (
          <div
            key={group.groupId}
            className="proposal-pills"
            style={{ left: Math.max(16, Math.min(window.innerWidth - 260, p.x)), top: Math.max(72, Math.min(window.innerHeight - 130, p.y)) }}
            role="group"
            aria-label={`Proposal: ${group.summary}`}
          >
            <button
              type="button"
              className="pill-btn accept"
              onClick={() => {
                engine.store.commitProposalGroup(group.groupId);
                setStatusMsg("Accepted AI proposal");
              }}
            >
              Accept
            </button>
            <button
              type="button"
              className="pill-btn"
              onClick={() => {
                setDrawerOpen(true);
                setStatusMsg("Type or speak how you'd like to tweak this proposal");
              }}
            >
              Tweak
            </button>
            <button
              type="button"
              className="pill-btn"
              onClick={() => {
                engine.store.discardProposalGroup(group.groupId);
                setStatusMsg("Dismissed AI proposal");
              }}
            >
              Dismiss
            </button>
          </div>
        );
      })}

      {/* Inline Double-Click Text Editor */}
      {editing && (
        <textarea
          className="inline-editor"
          autoFocus
          value={editing.value}
          style={{ left: editing.x, top: editing.y, width: editing.w, height: editing.h }}
          onChange={(e) => setEditing({ ...editing, value: e.target.value })}
          onBlur={commitInlineEdit}
          onKeyDown={(e) => {
            if (e.key === "Escape") setEditing(null);
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") commitInlineEdit();
          }}
        />
      )}

      {/* Real Interactive Vector Replay Scrubber & Fork (cleanly hides bottom captions strip while open) */}
      <div className="bottom-region">
        {replayOpen && (
          <div className="replay-bar floating-surface" style={{ position: "static", transform: "none" }} aria-label="Session replay timeline">
            <button
              type="button"
              className="tool-btn"
              style={{ minInlineSize: 28, minBlockSize: 28 }}
              aria-label={replayPlaying ? "Pause replay" : "Play replay"}
              onClick={() => {
                if (replayMs >= replayDurationMs) setReplayMs(0);
                setReplayPlaying((p) => !p);
              }}
            >
              {replayPlaying ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
            </button>
            <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, whiteSpace: "nowrap" }}>
              {formatDurationMs(replayMs)} / {formatDurationMs(replayDurationMs)}
            </span>
            <input
              type="range"
              min={0}
              max={replayDurationMs}
              step={100}
              value={Math.min(replayMs, replayDurationMs)}
              aria-label="Replay timeline position"
              style={{ flex: 1, accentColor: "var(--secondary)" }}
              onChange={(e) => {
                setReplayPlaying(false);
                handleScrubReplay(Number(e.target.value));
              }}
            />
            <button type="button" className="pill-btn accept" onClick={handleForkReplay}>
              Fork here
            </button>
          </div>
        )}

        {!replayOpen && !drawerOpen && captionsExpanded && captions.length > 0 && (
          <section className="captions-card floating-surface" aria-label="Scrollable live captions">
            <div className="captions-head">
              <span>Live Captions · {liveActive ? "Voice Live" : voiceReplyEnabled ? "Text + Voice" : "Text Only"} ({captions.length})</span>
              <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                {audioBlocked && voiceReplyEnabled && (
                  <button
                    type="button"
                    className="pill-btn accept"
                    style={{ padding: "2px 8px", fontSize: 11 }}
                    onClick={() => {
                      ensurePlaybackQueue().unlock();
                      setAudioBlocked(false);
                    }}
                  >
                    Enable Audio
                  </button>
                )}
                <button
                  type="button"
                  className="tool-btn"
                  style={{ minBlockSize: 22, minInlineSize: 22, padding: 2 }}
                  aria-label="Collapse captions"
                  onClick={() => setCaptionsExpanded(false)}
                >
                  <ChevronDown size={14} aria-hidden="true" />
                </button>
              </div>
            </div>
            <div ref={captionsScrollRef} className="captions-scroll">
              {captions.map((c) => (
                <div key={c.transcriptId} className="caption-row">
                  <span className={`caption-source ${c.source}`}>
                    {c.source === "user" ? "You" : "Coframe AI"}
                  </span>
                  <span className="caption-text">{c.text}</span>
                </div>
              ))}
            </div>
          </section>
        )}

        <div
          ref={toolbarRef}
          role="toolbar"
          {...({ focusgroup: "toolbar wrap" } as Record<string, string>)}
          aria-label="Whiteboard and voice controls"
          className="dock floating-surface"
        >
          <div className="tool-group" role="group" aria-label="Drawing tools">
            {toolButtons.map((tb) => (
              <button
                key={tb.id}
                type="button"
                className="tool-btn"
                aria-pressed={tool === tb.id}
                aria-label={tb.label}
                title={tb.label}
                onClick={() => engineRef.current?.setTool(tb.id)}
              >
                {tb.icon}
              </button>
            ))}
          </div>

          <span role="separator" aria-orientation="vertical" className="toolbar-sep" />

          <div className="tool-group" role="group" aria-label="History and view">
            <button
              type="button"
              className="tool-btn"
              aria-label="Undo"
              title="Undo (Ctrl+Z)"
              aria-disabled={!canUndo}
              onClick={() => canUndo && engineRef.current?.store.undo()}
            >
              <Undo2 size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="tool-btn"
              aria-label="Redo"
              title="Redo (Ctrl+Shift+Z)"
              aria-disabled={!canRedo}
              onClick={() => canRedo && engineRef.current?.store.redo()}
            >
              <Redo2 size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="tool-btn mono"
              aria-label="Reset zoom to fit board"
              title="Fit board"
              onClick={() => engineRef.current?.fitElements(undefined, 90)}
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              className="tool-btn"
              aria-pressed={defaultStyle === "sketchy"}
              title="Toggle Sketchy / Crisp style"
              onClick={() => {
                const next: RenderStyle = defaultStyle === "sketchy" ? "crisp" : "sketchy";
                setDefaultStyle(next);
                engineRef.current?.store.updateMeta({ defaultStyle: next });
              }}
            >
              <Wand2 size={14} aria-hidden="true" />
              <span className="hide-narrow">{defaultStyle === "sketchy" ? "Sketchy" : "Crisp"}</span>
            </button>
          </div>

          <span role="separator" aria-orientation="vertical" className="toolbar-sep" />

          <div className="tool-group" role="group" aria-label="Live voice">
            {!drawerOpen && !captionsExpanded && captions.length > 0 && (
              <button
                type="button"
                className="tool-btn"
                aria-label="Expand captions"
                title="Expand captions"
                onClick={() => setCaptionsExpanded(true)}
              >
                <ChevronUp size={15} aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              className="tool-btn"
              aria-pressed={voiceReplyEnabled}
              aria-label={voiceReplyEnabled ? "Mute AI voice replies" : "Enable AI voice replies"}
              title={voiceReplyEnabled ? "AI voice replies On (text + voice)" : "AI voice replies Muted (text only)"}
              onClick={() => {
                ensurePlaybackQueue().unlock();
                setVoiceReplyEnabled((v) => !v);
              }}
            >
              {voiceReplyEnabled ? <Volume2 size={14} aria-hidden="true" /> : <VolumeX size={14} aria-hidden="true" />}
            </button>
            <button
              type="button"
              className="tool-btn"
              aria-pressed={visionEnabled}
              title="Toggle vision snapshots (off by default)"
              onClick={toggleVision}
            >
              {visionEnabled ? <Eye size={14} aria-hidden="true" /> : <EyeOff size={14} aria-hidden="true" />}
              <span className="hide-narrow">{visionEnabled ? "Vision On" : "Vision Off"}</span>
            </button>
            <button
              type="button"
              className={`voice-orb ${liveActive ? "live" : ""}`}
              onClick={() => void toggleLiveVoice()}
            >
              <Mic size={15} aria-hidden="true" />
              {liveActive ? (
                <>
                  <span className="mic-eq" aria-hidden="true">
                    <span style={{ transform: `scaleY(${0.28 + micLevel * 0.72})` }} />
                    <span style={{ transform: `scaleY(${0.35 + micLevel * 0.65})` }} />
                    <span style={{ transform: `scaleY(${0.22 + micLevel * 0.78})` }} />
                  </span>
                  {etiquette === "ptt" ? "PTT" : "Live · Stop"}
                </>
              ) : (
                "Live"
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Collapsible Teammate Drawer */}
      <TeammateDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        liveActive={liveActive}
        voiceReplyEnabled={voiceReplyEnabled}
        micLevel={micLevel}
        pttActive={etiquette === "ptt"}
        aiBusy={aiBusy}
        aiStateLabel={aiStateLabel}
        visionEnabled={visionEnabled}
        modeId={modeId}
        providerId={providerId}
        captions={captions}
        trace={trace}
        memory={memory}
        waitingPrompt={waitingPrompt}
        lastError={lastAiError}
        onToggleLive={() => void toggleLiveVoice()}
        onToggleVoiceReply={() => {
          ensurePlaybackQueue().unlock();
          setVoiceReplyEnabled((v) => !v);
        }}
        onToggleVision={toggleVision}
        onInterrupt={() => {
          playbackRef.current?.flush();
          queueRef.current?.interrupt();
          setAiBusy(false);
          setAiStateLabel("Interrupted");
        }}
        onFocusElement={(id) => {
          engineRef.current?.selectIds([id]);
          engineRef.current?.fitElements([id], 180, true);
        }}
        onModeChange={(m) => {
          setModeId(m);
          engineRef.current?.store.updateMeta({ modeId: m });
          registry.update(activeBoardId, { modeId: m });
        }}
        onSendMessage={(txt) => void sendAiMessage(txt)}
        onTriggerCheckpoint={() => {
          setWaitingPrompt("Sketch your answer directly on the board, then click Done.");
          engineRef.current?.setTool("pen");
          recorderRef.current?.recordMarker("checkpoint", "User draw checkpoint");
          setStatusMsg("Socratic checkpoint active — pen selected");
        }}
        onSubmitCheckpoint={() => {
          const prompt = waitingPrompt;
          setWaitingPrompt(null);
          void sendAiMessage(`I finished sketching my answer for: "${prompt}". Please check my drawing and give concise feedback.`);
        }}
        onAddMemory={(kind, text) => {
          engineRef.current?.store.addMemory(
            {
              id: `mem_${Date.now()}`,
              kind,
              text,
              relatedElementIds: selectedIds,
              author: { kind: "human", peerId: "local-user", displayName: "You" },
              createdAt: Date.now()
            },
            HUMAN_ORIGIN
          );
        }}
        onDeleteMemory={(id) => engineRef.current?.store.removeMemory(id)}
      />

      {/* Right-click context menu */}
      <ContextMenu
        menu={ctxMenu}
        onClose={() => setCtxMenu(null)}
        onAskAi={() => {
          setDrawerOpen(true);
          void sendAiMessage("Look at the element I right-clicked and explain or suggest improvements.");
        }}
        onDuplicate={() => engineRef.current?.duplicateSelected()}
        onDelete={() => engineRef.current?.deleteSelected()}
        onToggleLock={() => {
          const el = selectedElements[0];
          if (el) engineRef.current?.updateSelectedElements({ locked: !el.locked });
        }}
        onBringForward={() => engineRef.current?.bringSelectedForward()}
        onSendBackward={() => engineRef.current?.sendSelectedBackward()}
        onFitBoard={() => engineRef.current?.fitElements(undefined, 90)}
        onCreateSubBoard={() => {
          const created = registry.create({ title: "Sub-Board", modeId, template: "blank", parentBoardId: activeBoardId });
          setBoards(registry.list());
          engineRef.current?.setTool("subboard_portal");
          switchBoard(created.id);
        }}
      />

      {/* Modals */}
      <BoardsModal
        open={boardsOpen}
        onClose={() => setBoardsOpen(false)}
        boards={boards}
        activeBoardId={activeBoardId}
        onSelectBoard={switchBoard}
        onCreateBoard={(t, m, tpl) => {
          const created = registry.create({ title: t, modeId: m, template: tpl });
          setBoards(registry.list());
          switchBoard(created.id);
        }}
        onDeleteBoard={(id) => {
          registry.remove(id);
          const nextList = registry.list();
          setBoards(nextList);
          if (id === activeBoardId && nextList[0]) switchBoard(nextList[0].id);
        }}
        onImportBundle={() => void handleImportBundle()}
      />

      <ConnectModal
        open={connectOpen}
        onClose={() => setConnectOpen(false)}
        platform={platform}
        roomId={activeBoardId}
        activeProvider={providerId}
        voicePrefs={voicePrefs}
        onVoicePrefsChange={setVoicePrefs}
        onSelectProvider={(id) => {
          setProviderId(id);
          setStatusMsg(`Switched provider to ${id}`);
        }}
        modularConfig={modularCfg}
        onModularConfigChange={(cfg) => {
          setModularCfg(cfg);
          void platform.secrets.set("modular_cfg", JSON.stringify(cfg));
        }}
        onCopyBoardPack={handleCopyBoardPack}
        onApplyActions={(actions) => {
          for (const a of actions) queueRef.current?.enqueue(a);
        }}
        onStatus={setStatusMsg}
      />

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        theme={theme}
        gridStyle={gridStyle}
        defaultStyle={defaultStyle}
        etiquette={etiquette}
        onThemeChange={(t) => {
          setTheme(t);
          engineRef.current?.store.updateMeta({ theme: t });
        }}
        onGridChange={(g) => {
          setGridStyle(g);
          engineRef.current?.store.updateMeta({ gridStyle: g });
        }}
        onDefaultStyleChange={(s) => {
          setDefaultStyle(s);
          engineRef.current?.store.updateMeta({ defaultStyle: s });
        }}
        onEtiquetteChange={setEtiquette}
        onExportPng={() => void handleExportPng()}
        onExportSvg={handleExportSvg}
        onExportMarkdown={handleExportMarkdown}
        onExportBundle={handleExportBundle}
        onImportBundle={() => void handleImportBundle()}
        onClearBoard={handleClearBoard}
      />

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  );
}
