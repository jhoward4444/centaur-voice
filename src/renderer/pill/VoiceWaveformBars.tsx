import React, { useEffect, useMemo, useRef } from 'react';

const BAR_COUNT = 12;
const MIN_LEVEL = 0.12;
const MIN_BAR_HEIGHT_PX = 3;
const MAX_BAR_HEIGHT_PX = 18;

export interface VoiceWaveformBarsProps {
  levels: readonly number[];
  staticMode?: boolean;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return MIN_LEVEL;
  return Math.max(MIN_LEVEL, Math.min(1, value));
}

export function resampleLevelsTo12(levels: readonly number[]): number[] {
  if (levels.length === 0) {
    return Array.from({ length: BAR_COUNT }, () => MIN_LEVEL);
  }
  if (levels.length === 1) {
    const v = clamp01(levels[0]!);
    return Array.from({ length: BAR_COUNT }, () => v);
  }

  const out: number[] = [];
  const maxSrcIdx = levels.length - 1;
  for (let i = 0; i < BAR_COUNT; i += 1) {
    const pos = (i / (BAR_COUNT - 1)) * maxSrcIdx;
    const lo = Math.floor(pos);
    const hi = Math.min(maxSrcIdx, lo + 1);
    const frac = pos - lo;
    const interpolated = (levels[lo] ?? MIN_LEVEL) * (1 - frac) + (levels[hi] ?? MIN_LEVEL) * frac;
    out.push(clamp01(interpolated));
  }
  return out;
}

function levelToHeightPx(level: number): number {
  const normalized = (clamp01(level) - MIN_LEVEL) / (1 - MIN_LEVEL);
  return Math.round(MIN_BAR_HEIGHT_PX + normalized * (MAX_BAR_HEIGHT_PX - MIN_BAR_HEIGHT_PX));
}

export const VoiceWaveformBars: React.FC<VoiceWaveformBarsProps> = ({ levels, staticMode = false }) => {
  const targetLevels = useMemo(() => resampleLevelsTo12(levels), [levels]);
  const targetRef = useRef<number[]>(targetLevels);
  const currentRef = useRef<number[]>(targetLevels.slice());
  const barRefs = useRef<Array<HTMLSpanElement | null>>([]);

  targetRef.current = targetLevels;

  useEffect(() => {
    if (staticMode) {
      currentRef.current = targetLevels.slice();
      for (let i = 0; i < BAR_COUNT; i += 1) {
        const el = barRefs.current[i];
        if (el) {
          el.style.height = `${levelToHeightPx(targetLevels[i]!)}px`;
        }
      }
      return;
    }

    let rafId = 0;
    let active = true;

    const tick = () => {
      if (!active) return;
      const targets = targetRef.current;
      const current = currentRef.current;

      for (let i = 0; i < BAR_COUNT; i += 1) {
        const target = targets[i] ?? MIN_LEVEL;
        const prev = current[i] ?? MIN_LEVEL;
        const next = Math.abs(target - prev) < 0.004 ? target : prev + (target - prev) * 0.3;
        current[i] = next;

        const el = barRefs.current[i];
        if (el) {
          el.style.height = `${levelToHeightPx(next)}px`;
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      active = false;
      cancelAnimationFrame(rafId);
    };
  }, [staticMode, targetLevels]);

  return (
    <div className="flex h-[18px] items-center gap-[2px]" aria-hidden="true">
      {targetLevels.map((lvl, idx) => (
        <span
          key={idx}
          ref={(el) => {
            barRefs.current[idx] = el;
          }}
          className="w-[2px] shrink-0 rounded-full bg-[#f4f4f5]/90"
          style={{ height: `${levelToHeightPx(lvl)}px` }}
        />
      ))}
    </div>
  );
};
