// ============================================================
// MODULE: main/pill-geometry
// Purpose: Pure `{ centerX, bottomY }` anchor geometry and display workArea clamping
// for every Pill visual mode (`UI-DESIGN.md` §4 exact bounds).
// ============================================================

import type { PillVisualMode } from '../shared/ipc-channels.js';
import type { PillAnchor } from '../shared/voice-types.js';

export interface WorkAreaRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PillBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const PILL_WINDOW_SIZES: Record<PillVisualMode, { width: number; height: number }> = {
  hairline: { width: 108, height: 32 },
  micro: { width: 132, height: 38 },
  hover: { width: 164, height: 60 },
  expanded: { width: 164, height: 60 },
  recording: { width: 212, height: 48 },
  transcribing: { width: 180, height: 46 },
  held: { width: 284, height: 136 },
  error: { width: 284, height: 136 },
  hidden: { width: 96, height: 28 },
};

export function defaultPillAnchor(workArea: WorkAreaRect, displayId?: number): PillAnchor {
  const anchor: PillAnchor = {
    centerX: workArea.x + Math.round(workArea.width / 2),
    bottomY: workArea.y + workArea.height - 56,
  };
  if (displayId !== undefined) anchor.displayId = displayId;
  return anchor;
}

export function computePillBounds(
  anchor: PillAnchor,
  visualMode: PillVisualMode,
  workArea: WorkAreaRect,
): PillBounds {
  const size = PILL_WINDOW_SIZES[visualMode] ?? PILL_WINDOW_SIZES.hairline;
  const rawX = Math.round(anchor.centerX - size.width / 2);
  const rawY = Math.round(anchor.bottomY - size.height);

  const minX = workArea.x;
  const maxX = Math.max(workArea.x, workArea.x + workArea.width - size.width);
  const minY = workArea.y;
  const maxY = Math.max(workArea.y, workArea.y + workArea.height - size.height);

  return {
    x: Math.min(Math.max(rawX, minX), maxX),
    y: Math.min(Math.max(rawY, minY), maxY),
    width: size.width,
    height: size.height,
  };
}

export function clampAnchorToWorkArea(
  anchor: PillAnchor,
  visualMode: PillVisualMode,
  workArea: WorkAreaRect,
): PillAnchor {
  const bounds = computePillBounds(anchor, visualMode, workArea);
  const clamped: PillAnchor = {
    centerX: bounds.x + Math.round(bounds.width / 2),
    bottomY: bounds.y + bounds.height,
  };
  if (anchor.displayId !== undefined) clamped.displayId = anchor.displayId;
  return clamped;
}
