---
name: "Inkpair Studio"
description: "Sunlit parchment design system for Inkpair, an open-source, voice-driven collaborative whiteboard and deep learning studio."
---

## Overview

Inkpair Studio is built around calm, tactile drafting clarity. The interface treats the whiteboard as sunlit architectural vellum (`#FBF9F5`) where ink, diagrams, and live voice collaboration take center stage. Toolbars float lightly as crisp drafting instruments with 1px hairline borders and flat tonal elevation, keeping every whiteboard and voice control one click away without visual noise.

## Colors

- **Primary (Deep Terracotta):** `#6E2517` / `#8C3B2B` — human primary actions, active tool selection, and checkpoints.
- **Secondary (Deep Teal):** `#00696D` — Inkpair AI teammate cursor, active Voice Orb, and ghost proposals.
- **Red-Pen / Error:** `#BA1A1A` — pedagogical hints and error ink.
- **Success:** `#1F6E43` — live sync and connected providers.
- **Background / Surface:** `#FBF9F5` (vellum), `#F5F3EF` (low), `#EFEEEA` (container), `#FFFFFF` (bright).
- **Hairline Border:** `#DCD8D2`.
- **On-Surface Ink:** `#1B1C1A` (primary), `#55423F` (muted).

## Typography

- **UI Headers / Modes:** `DM Sans`
- **Body / Rolling Captions:** `Commissioner`
- **Technical / Shortcuts / Zoom / MCP:** `DM Mono`

## Layout & Elevation

- Full-bleed `100vw x 100vh` canvas, floating docks at `16px` inset, `8px` grid.
- Flat tonal elevation with `1px solid #DCD8D2` and ambient shadow `0 2px 8px rgba(27,28,26,0.06)`.
- Radii: `6px` buttons/pills, `8px` docks/bars, `12px` modals, `9999px` Voice Orb & avatars.
- Motion: `100ms ease-out` state changes, `180ms cubic-bezier(0.2, 0, 0, 1)` enter, `120ms` exit.

## Human-Like Drawing & Progressive Disclosure

- **Zero Spawning, Zero Snaps:** Every AI-created shape traces its perimeter, sweeps its cursor across text lines while writing, glides smoothly via `MoveAnimation` when repositioned, and sketches SVG illustrations polyline-by-polyline in causal story order.
- **Workspace Lenses & Progressive Disclosure:** The top bar surfaces **Study / Design / All** lenses so students and engineering teams get tailored quick actions immediately, while MCP server setup and scoped agent token minting stay tucked behind **Developer & MCP Mode** in Settings.
