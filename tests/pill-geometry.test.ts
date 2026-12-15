import { describe, expect, it } from 'vitest';
import type { PillVisualMode } from '../src/shared/ipc-channels.js';
import {
  clampAnchorToWorkArea,
  computePillBounds,
  defaultPillAnchor,
  PILL_WINDOW_SIZES,
  type WorkAreaRect,
} from '../src/main/pill-geometry.js';

describe('pill-geometry', () => {
  const primaryWorkArea: WorkAreaRect = { x: 0, y: 0, width: 1920, height: 1032 };
  const secondaryNegativeWorkArea: WorkAreaRect = { x: -1920, y: 120, width: 1920, height: 1040 };

  it('defines exact window dimensions for all PillVisualMode states', () => {
    const expected: Record<PillVisualMode, { width: number; height: number }> = {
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

    expect(PILL_WINDOW_SIZES).toEqual(expected);
  });

  it('computes defaultPillAnchor 56px above workArea bottom centered horizontally', () => {
    expect(defaultPillAnchor(primaryWorkArea, 101)).toEqual({
      centerX: 960,
      bottomY: 976,
      displayId: 101,
    });

    expect(defaultPillAnchor(secondaryNegativeWorkArea)).toEqual({
      centerX: -960,
      bottomY: 1104,
    });
  });

  it('expands symmetrically from { centerX, bottomY } across all visual modes', () => {
    const anchor = defaultPillAnchor(primaryWorkArea);
    const modes: PillVisualMode[] = ['hairline', 'micro', 'hover', 'expanded', 'recording', 'transcribing', 'held', 'error'];

    for (const mode of modes) {
      const bounds = computePillBounds(anchor, mode, primaryWorkArea);
      const expectedSize = PILL_WINDOW_SIZES[mode];
      expect(bounds.width).toBe(expectedSize.width);
      expect(bounds.height).toBe(expectedSize.height);
      // Bottom edge stays locked to anchor.bottomY
      expect(bounds.y + bounds.height).toBe(anchor.bottomY);
      // Center stays locked to anchor.centerX
      expect(bounds.x + bounds.width / 2).toBe(anchor.centerX);
    }
  });

  it('clamps bounds strictly inside workArea edges including negative multi-monitor coordinates', () => {
    // Top-left overflow on secondary negative monitor
    const topLeftBounds = computePillBounds(
      { centerX: -1910, bottomY: 130 },
      'held',
      secondaryNegativeWorkArea,
    );
    expect(topLeftBounds).toEqual({
      x: -1920,
      y: 120,
      width: 284,
      height: 136,
    });

    // Bottom-right overflow on secondary negative monitor
    const bottomRightBounds = computePillBounds(
      { centerX: 50, bottomY: 1300 },
      'recording',
      secondaryNegativeWorkArea,
    );
    expect(bottomRightBounds).toEqual({
      x: -212,
      y: 1112,
      width: 212,
      height: 48,
    });

    // clampAnchorToWorkArea pulls off-screen anchor back inside bounds
    const clampedAnchor = clampAnchorToWorkArea(
      { centerX: 9999, bottomY: 9999, displayId: 42 },
      'held',
      primaryWorkArea,
    );
    expect(clampedAnchor).toEqual({
      centerX: 1920 - 284 + 142,
      bottomY: 1032,
      displayId: 42,
    });
  });
});
