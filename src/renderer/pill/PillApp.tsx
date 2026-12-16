import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Mic, Settings, X } from 'lucide-react';
import { VoiceAudioRecorder, formatMicError } from '../../audio/audio-recorder.js';
import { LiveDictationQueue } from '../../audio/live-dictation-queue.js';
import { splitPcm16Base64AtPauses } from '../../audio/voice-chunk-split.js';
import type { PillInitPayload, PillVisualMode } from '../../shared/ipc-channels.js';
import type {
  VoiceDictationMode,
  VoicePillSurface,
  VoicePillUiState,
  VoicePreferences,
  VoiceTranscribeResult,
} from '../../shared/voice-types.js';
import { CentaurHornIcon } from './CentaurHornIcon.js';
import { VoiceWaveformBars } from './VoiceWaveformBars.js';

function getPillSurfaceStyle(surface: VoicePillSurface | undefined, strongBorder = false): React.CSSProperties {
  if (surface === 'graphite') {
    return {
      backgroundColor: 'rgba(36, 36, 44, 0.96)',
      border: `1px solid ${strongBorder ? 'rgba(255, 255, 255, 0.24)' : 'rgba(255, 255, 255, 0.18)'}`,
      boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.08)',
    };
  }
  if (surface === 'glass') {
    return {
      backgroundColor: 'rgba(22, 22, 28, 0.72)',
      backdropFilter: 'blur(14px)',
      WebkitBackdropFilter: 'blur(14px)',
      border: `1px solid ${strongBorder ? 'rgba(255, 255, 255, 0.28)' : 'rgba(255, 255, 255, 0.22)'}`,
      boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.10)',
    };
  }
  return {
    backgroundColor: 'var(--pill-bg)',
    border: `1px solid ${strongBorder ? 'rgba(255, 255, 255, 0.22)' : 'rgba(255, 255, 255, 0.16)'}`,
  };
}

interface BufferedAudio {
  audioPcm16Base64: string;
  sampleRate: number;
}

interface ScreenshotOverrideState {
  visualMode: PillVisualMode;
  uiState: Partial<VoicePillUiState>;
}

const MODE_META: Record<VoiceDictationMode, { label: string; dotColor: string }> = {
  clean: { label: 'Clean', dotColor: '#10b981' },
  prompt: { label: 'Prompt', dotColor: '#38bdf8' },
  raw: { label: 'Raw', dotColor: '#a1a1aa' },
};

function formatElapsed(startedAtMs: number | null, nowMs: number): string {
  if (!startedAtMs) return '0:00';
  const sec = Math.max(0, Math.floor((nowMs - startedAtMs) / 1000));
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

export const PillApp: React.FC = () => {
  const [initData, setInitData] = useState<PillInitPayload | null>(null);
  const [isHovered, setIsHovered] = useState(false);
  const [liveLevels, setLiveLevels] = useState<number[]>([]);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [screenshotOverride, setScreenshotOverride] = useState<ScreenshotOverrideState | null>(null);
  const [modeTooltipVisible, setModeTooltipVisible] = useState(false);
  const [copiedFeedback, setCopiedFeedback] = useState(false);

  const recorderRef = useRef<VoiceAudioRecorder>(new VoiceAudioRecorder());
  const queueRef = useRef<LiveDictationQueue | null>(null);
  const lastAudioRef = useRef<BufferedAudio | null>(null);
  const sessionTokenRef = useRef(0);
  const recordingActiveRef = useRef(false);
  const prefsRef = useRef<VoicePreferences | null>(null);

  const hoveredRef = useRef(false);
  const leaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const modeTooltipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isDraggingRef = useRef(false);
  const suppressClickUntilRef = useRef(0);
  const dragStateRef = useRef({
    active: false,
    pointerId: -1,
    startScreenX: 0,
    startScreenY: 0,
    moved: false,
  });

  prefsRef.current = initData?.prefs ?? null;

  const shouldSuppressClick = useCallback((): boolean => {
    return Date.now() < suppressClickUntilRef.current;
  }, []);

  const transcribeBufferedAudio = useCallback(
    async (audio: BufferedAudio, token: number, statusPrefix: string): Promise<VoiceTranscribeResult | null> => {
      const approxDurationMs = Math.round(((audio.audioPcm16Base64.length * 3) / 8 / audio.sampleRate) * 1000);
      const MAX_PCM_BASE64_BYTES = 26 * 1024 * 1024;
      const chunks =
        audio.audioPcm16Base64.length > MAX_PCM_BASE64_BYTES || approxDurationMs > 20_000
          ? splitPcm16Base64AtPauses(audio.audioPcm16Base64, audio.sampleRate, {
              minChunkSec: 12,
              maxChunkSec: 25,
            })
          : [{ audioPcm16Base64: audio.audioPcm16Base64, durationMs: approxDurationMs }];

      if (chunks.length <= 1) {
        const res = await window.centaurPill.transcribeSegment(audio.audioPcm16Base64, audio.sampleRate);
        if (sessionTokenRef.current !== token) return null;
        return res;
      }

      const texts: string[] = [];
      const rawTexts: string[] = [];
      let totalDurationMs = 0;
      let totalInferenceMs = 0;
      let lastRes: VoiceTranscribeResult | null = null;

      for (let i = 0; i < chunks.length; i += 1) {
        if (sessionTokenRef.current !== token) return null;
        void window.centaurPill.reportState({
          recordingState: 'transcribing',
          statusMessage: `${statusPrefix} ${i + 1}/${chunks.length}…`,
          errorMessage: null,
          hasRetryableAudio: true,
        });
        const chunk = chunks[i]!;
        const res = await window.centaurPill.transcribeSegment(chunk.audioPcm16Base64, audio.sampleRate);
        if (sessionTokenRef.current !== token) return null;
        if (res.text?.trim()) texts.push(res.text.trim());
        if (res.rawText?.trim()) rawTexts.push(res.rawText.trim());
        totalDurationMs += res.durationMs || chunk.durationMs;
        totalInferenceMs += res.inferenceMs || 1;
        lastRes = res;
      }

      if (!lastRes) return null;
      return {
        text: texts.join(' ').trim(),
        rawText: rawTexts.join(' ').trim(),
        durationMs: totalDurationMs,
        inferenceMs: Math.max(1, totalInferenceMs),
        modelId: lastRes.modelId,
        mode: lastRes.mode,
        activeBackend: lastRes.activeBackend,
      };
    },
    [],
  );

  const startRecordingSession = useCallback(async (reportStartToMain: boolean) => {
    if (recordingActiveRef.current) return;

    const myToken = ++sessionTokenRef.current;
    lastAudioRef.current = null;
    recordingActiveRef.current = true;
    setLiveLevels([]);
    setModeTooltipVisible(false);

    const startedAt = Date.now();
    setNowMs(startedAt);

    if (reportStartToMain) {
      void window.centaurPill.reportState({
        recordingState: 'recording',
        startedAtMs: startedAt,
        statusMessage: null,
        errorMessage: null,
        hasRetryableAudio: false,
        heldText: null,
      });
    }

    const prefs = prefsRef.current;
    const modelId = prefs?.selectedModelId ?? 'parakeet-tdt-0.6b-int8';
    const queue = new LiveDictationQueue(modelId, async (audioPcm16Base64, sampleRate) => {
      if (sessionTokenRef.current !== myToken) {
        throw new Error('voice-dictation-cancelled');
      }
      return window.centaurPill.transcribeSegment(audioPcm16Base64, sampleRate);
    });
    queueRef.current = queue;

    try {
      await recorderRef.current.start(
        prefs?.selectedMicDeviceId ?? 'default',
        (levels) => {
          if (sessionTokenRef.current !== myToken || !recordingActiveRef.current) return;
          setLiveLevels(levels);
        },
        {
          avoidBluetoothMic: prefs?.avoidBluetoothMic !== false,
          workletUrl: './voice-capture-worklet.js',
          onFloat16kFrame: (frame) => {
            if (sessionTokenRef.current !== myToken || !recordingActiveRef.current) return;
            queue.pushFrame(frame);
          },
        },
      );

      if (sessionTokenRef.current !== myToken || !recordingActiveRef.current) {
        queue.cancel();
        if (queueRef.current === queue) queueRef.current = null;
        recorderRef.current.cancel();
      }
    } catch (err) {
      if (sessionTokenRef.current !== myToken) return;
      recordingActiveRef.current = false;
      queue.cancel();
      if (queueRef.current === queue) queueRef.current = null;
      recorderRef.current.cancel();
      setLiveLevels([]);
      void window.centaurPill.reportState({
        recordingState: 'error',
        startedAtMs: null,
        statusMessage: null,
        errorMessage: formatMicError(err),
        hasRetryableAudio: false,
        heldText: null,
      });
    }
  }, []);

  const stopAndTranscribe = useCallback(async () => {
    if (!recordingActiveRef.current) return;

    const myToken = sessionTokenRef.current;
    recordingActiveRef.current = false;
    const queue = queueRef.current;
    queueRef.current = null;
    setLiveLevels([]);

    void window.centaurPill.reportState({
      recordingState: 'transcribing',
      startedAtMs: null,
      statusMessage: 'Transcribing…',
      errorMessage: null,
      hasRetryableAudio: false,
    });

    let stopError: unknown = null;
    const recorded = await recorderRef.current.stop().catch((err) => {
      stopError = err;
      return null;
    });

    if (sessionTokenRef.current !== myToken) return;

    lastAudioRef.current = recorded
      ? { audioPcm16Base64: recorded.audioPcm16Base64, sampleRate: recorded.sampleRate }
      : null;

    try {
      let result: VoiceTranscribeResult | null = null;

      if (queue && queue.dispatchedCount > 0) {
        result = await queue.finalize((remaining, total) => {
          if (sessionTokenRef.current !== myToken) return;
          const step = Math.max(1, total - remaining + 1);
          void window.centaurPill.reportState({
            recordingState: 'transcribing',
            statusMessage: `Finishing ${step}/${total}…`,
            errorMessage: null,
            hasRetryableAudio: Boolean(lastAudioRef.current),
          });
        });

        if (sessionTokenRef.current !== myToken) return;

        if (!result && recorded) {
          result = await transcribeBufferedAudio(
            { audioPcm16Base64: recorded.audioPcm16Base64, sampleRate: recorded.sampleRate },
            myToken,
            'Transcribing',
          );
        }
      } else if (recorded) {
        result = await transcribeBufferedAudio(
          { audioPcm16Base64: recorded.audioPcm16Base64, sampleRate: recorded.sampleRate },
          myToken,
          'Transcribing',
        );
      } else {
        const message =
          stopError instanceof Error
            ? stopError.message
            : 'Recording too short — hold slightly longer and speak clearly.';
        void window.centaurPill.reportState({
          recordingState: 'error',
          startedAtMs: null,
          statusMessage: null,
          errorMessage: message,
          hasRetryableAudio: false,
          heldText: null,
        });
        return;
      }

      if (sessionTokenRef.current !== myToken) return;

      if (!result) {
        void window.centaurPill.reportState({
          recordingState: 'error',
          startedAtMs: null,
          statusMessage: null,
          errorMessage: 'No speech audio captured.',
          hasRetryableAudio: Boolean(lastAudioRef.current),
          heldText: null,
        });
        return;
      }

      await window.centaurPill.completeDictation(result);
    } catch (err) {
      if (sessionTokenRef.current !== myToken) return;
      const message = err instanceof Error ? err.message : String(err);
      void window.centaurPill.reportState({
        recordingState: 'error',
        startedAtMs: null,
        statusMessage: null,
        errorMessage: message || 'Transcription failed.',
        hasRetryableAudio: Boolean(lastAudioRef.current),
        heldText: null,
      });
    }
  }, [transcribeBufferedAudio]);

  const cancelRecordingSession = useCallback((notifyMain: boolean) => {
    sessionTokenRef.current += 1;
    recordingActiveRef.current = false;
    lastAudioRef.current = null;
    queueRef.current?.cancel();
    queueRef.current = null;
    recorderRef.current.cancel();
    setLiveLevels([]);
    if (notifyMain) {
      void window.centaurPill.dismissHeld();
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    void window.centaurPill.getInit().then((payload) => {
      if (mounted) {
        setInitData(payload);
      }
    });

    const unsubState = window.centaurPill.onStateUpdate((payload) => {
      if (!mounted) return;
      setInitData(payload);
    });

    const unsubCmd = window.centaurPill.onCommand((cmd) => {
      if (!mounted) return;
      if (cmd.type === 'screenshot-override') {
        setNowMs(Date.now());
        setScreenshotOverride({
          visualMode: cmd.visualMode,
          uiState: cmd.uiState,
        });
        return;
      }
      setScreenshotOverride(null);
      if (cmd.type === 'start-recording') {
        void startRecordingSession(false);
      } else if (cmd.type === 'stop-recording') {
        void stopAndTranscribe();
      } else if (cmd.type === 'cancel-recording') {
        cancelRecordingSession(false);
      }
    });

    return () => {
      mounted = false;
      sessionTokenRef.current += 1;
      recordingActiveRef.current = false;
      queueRef.current?.cancel();
      recorderRef.current.cancel();
      if (leaveTimerRef.current) clearTimeout(leaveTimerRef.current);
      if (modeTooltipTimerRef.current) clearTimeout(modeTooltipTimerRef.current);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      unsubState();
      unsubCmd();
    };
  }, [cancelRecordingSession, startRecordingSession, stopAndTranscribe]);

  const effectiveUiState: VoicePillUiState | null = useMemo(() => {
    if (!initData) return null;
    if (!screenshotOverride) return initData.uiState;
    return {
      ...initData.uiState,
      ...screenshotOverride.uiState,
    };
  }, [initData, screenshotOverride]);

  const visualMode: PillVisualMode = useMemo(() => {
    if (screenshotOverride) return screenshotOverride.visualMode;
    if (!effectiveUiState) return 'hairline';
    const { recordingState, heldText, pillIdleStyle } = effectiveUiState;
    if (recordingState === 'recording') return 'recording';
    if (recordingState === 'transcribing') return 'transcribing';
    if (heldText) return 'held';
    if (recordingState === 'error') return 'error';
    if (isHovered) return 'hover';
    if (pillIdleStyle === 'micro') return 'micro';
    if (pillIdleStyle === 'expanded') return 'expanded';
    if (pillIdleStyle === 'hidden') return 'hidden';
    return 'hairline';
  }, [effectiveUiState, isHovered, screenshotOverride]);

  const clearHoverState = useCallback(() => {
    if (leaveTimerRef.current) {
      clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
    hoveredRef.current = false;
    setIsHovered(false);
    setModeTooltipVisible(false);
  }, []);

  useEffect(() => {
    const state = effectiveUiState?.recordingState;
    if (state === 'recording' || state === 'transcribing') {
      clearHoverState();
    }
  }, [clearHoverState, effectiveUiState?.recordingState]);

  useEffect(() => {
    if (visualMode !== 'recording' || screenshotOverride) return;
    setNowMs(Date.now());
    const id = setInterval(() => {
      setNowMs(Date.now());
    }, 250);
    return () => clearInterval(id);
  }, [screenshotOverride, visualMode]);

  const handlePointerEnter = useCallback(() => {
    if (leaveTimerRef.current) {
      clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
    if (!hoveredRef.current) {
      hoveredRef.current = true;
      void window.centaurPill.setHovered(true).then(() => {
        if (hoveredRef.current) {
          setIsHovered(true);
        }
      });
    }
  }, []);

  const handlePointerLeave = useCallback(() => {
    if (leaveTimerRef.current) {
      clearTimeout(leaveTimerRef.current);
    }
    if (isDraggingRef.current) return;
    leaveTimerRef.current = setTimeout(() => {
      if (isDraggingRef.current) return;
      hoveredRef.current = false;
      setIsHovered(false);
      setModeTooltipVisible(false);
      // Give the smaller capsule a paint before shrinking the native window.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (!hoveredRef.current && !isDraggingRef.current) {
            void window.centaurPill.setHovered(false);
          }
        });
      });
    }, 220);
  }, []);

  const handlePointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('.pill-selectable')) return;

    dragStateRef.current = {
      active: true,
      pointerId: e.pointerId,
      startScreenX: e.screenX,
      startScreenY: e.screenY,
      moved: false,
    };
  }, []);

  const handlePointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current;
    if (!st.active || st.pointerId !== e.pointerId) return;

    const dx = e.screenX - st.startScreenX;
    const dy = e.screenY - st.startScreenY;

    if (!st.moved && Math.hypot(dx, dy) > 4) {
      st.moved = true;
      isDraggingRef.current = true;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore unsupported capture environments
      }
      void window.centaurPill.dragStart();
    }

    if (st.moved) {
      void window.centaurPill.dragMove(dx, dy);
    }
  }, []);

  const finishPointerDrag = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current;
    if (!st.active || st.pointerId !== e.pointerId) return;

    const wasMoved = st.moved;
    dragStateRef.current = {
      active: false,
      pointerId: -1,
      startScreenX: 0,
      startScreenY: 0,
      moved: false,
    };

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }

    if (wasMoved) {
      suppressClickUntilRef.current = Date.now() + 250;
      isDraggingRef.current = false;
      void window.centaurPill.dragEnd();
    }
  }, []);

  const handleContextMenu = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    void window.centaurPill.openContextMenu();
  }, []);

  const handleCycleMode = useCallback(() => {
    if (shouldSuppressClick()) return;
    if (modeTooltipTimerRef.current) clearTimeout(modeTooltipTimerRef.current);
    setModeTooltipVisible(true);
    modeTooltipTimerRef.current = setTimeout(() => {
      setModeTooltipVisible(false);
    }, 1200);
    void window.centaurPill.cycleMode();
  }, [shouldSuppressClick]);

  const handleStartFromPill = useCallback(() => {
    if (shouldSuppressClick()) return;
    if (!initData?.hasAnyInstalledModel) {
      void window.centaurPill.openSettings('models');
      return;
    }
    void startRecordingSession(true);
  }, [initData?.hasAnyInstalledModel, shouldSuppressClick, startRecordingSession]);

  const handleOpenSettings = useCallback(() => {
    if (shouldSuppressClick()) return;
    void window.centaurPill.openSettings('general');
  }, [shouldSuppressClick]);

  const handleStopFromPill = useCallback(() => {
    if (shouldSuppressClick()) return;
    void stopAndTranscribe();
  }, [shouldSuppressClick, stopAndTranscribe]);

  const handleCancelFromPill = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (shouldSuppressClick()) return;
      cancelRecordingSession(true);
    },
    [cancelRecordingSession, shouldSuppressClick],
  );

  const handlePasteHeld = useCallback(async () => {
    if (shouldSuppressClick()) return;
    const text = effectiveUiState?.heldText;
    if (!text) return;
    await window.centaurPill.pasteText(text);
  }, [effectiveUiState?.heldText, shouldSuppressClick]);

  const handleCopyHeld = useCallback(async () => {
    if (shouldSuppressClick()) return;
    const text = effectiveUiState?.heldText;
    if (!text) return;
    await window.centaurPill.copyText(text);
    setCopiedFeedback(true);
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(() => setCopiedFeedback(false), 1200);
  }, [effectiveUiState?.heldText, shouldSuppressClick]);

  const handleDismiss = useCallback(() => {
    if (shouldSuppressClick()) return;
    lastAudioRef.current = null;
    void window.centaurPill.dismissHeld();
  }, [shouldSuppressClick]);

  const handleRetryError = useCallback(async () => {
    if (shouldSuppressClick()) return;
    const audio = lastAudioRef.current;
    if (!audio) return;

    const myToken = ++sessionTokenRef.current;
    void window.centaurPill.reportState({
      recordingState: 'transcribing',
      startedAtMs: null,
      statusMessage: 'Retrying…',
      errorMessage: null,
      hasRetryableAudio: true,
    });

    try {
      const result = await transcribeBufferedAudio(audio, myToken, 'Retrying');
      if (sessionTokenRef.current !== myToken) return;
      if (!result) {
        void window.centaurPill.reportState({
          recordingState: 'error',
          startedAtMs: null,
          statusMessage: null,
          errorMessage: 'No speech detected in buffered audio.',
          hasRetryableAudio: true,
          heldText: null,
        });
        return;
      }
      await window.centaurPill.completeDictation(result);
    } catch (err) {
      if (sessionTokenRef.current !== myToken) return;
      const message = err instanceof Error ? err.message : String(err);
      void window.centaurPill.reportState({
        recordingState: 'error',
        startedAtMs: null,
        statusMessage: null,
        errorMessage: message || 'Retry failed.',
        hasRetryableAudio: true,
        heldText: null,
      });
    }
  }, [shouldSuppressClick, transcribeBufferedAudio]);

  const handleResetMic = useCallback(async () => {
    if (shouldSuppressClick()) return;
    sessionTokenRef.current += 1;
    recordingActiveRef.current = false;
    lastAudioRef.current = null;
    queueRef.current?.cancel();
    queueRef.current = null;
    setLiveLevels([]);
    await recorderRef.current.reset().catch(() => {});
    await window.centaurPill.dismissHeld();
  }, [shouldSuppressClick]);

  if (!effectiveUiState || visualMode === 'hidden') {
    return <div className="h-full w-full" />;
  }

  const modeInfo = MODE_META[effectiveUiState.mode] ?? MODE_META.clean;
  const surface = effectiveUiState.pillSurface ?? 'obsidian';
  const capsuleStyle = getPillSurfaceStyle(surface, false);
  const activeCapsuleStyle = getPillSurfaceStyle(surface, true);
  const hasAnyModel = initData?.hasAnyInstalledModel ?? true;
  const isStaticScreenshot = Boolean(screenshotOverride);
  const waveformLevels =
    isStaticScreenshot && effectiveUiState.levels.length > 0 ? effectiveUiState.levels : liveLevels;
  const canRetry = Boolean(effectiveUiState.hasRetryableAudio && lastAudioRef.current);

  return (
    <div
      className="flex h-full w-full items-end justify-center pb-[4px]"
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
    >
      <div
        className="relative flex items-end justify-center"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishPointerDrag}
        onPointerCancel={finishPointerDrag}
        onContextMenu={handleContextMenu}
      >
        {visualMode === 'hairline' && (
          <div
            className="pill-capsule-transition h-[20px] w-[84px] cursor-grab rounded-full active:cursor-grabbing"
            style={capsuleStyle}
          />
        )}

        {visualMode === 'micro' && (
          <div
            className="pill-capsule-transition h-[26px] w-[112px] cursor-grab rounded-full active:cursor-grabbing"
            style={capsuleStyle}
          />
        )}

        {(visualMode === 'hover' || visualMode === 'expanded') && (
          <div className="relative flex flex-col items-center">
            {modeTooltipVisible && (
              <div
                className="pointer-events-none absolute bottom-[37px] left-[8px] z-10 whitespace-nowrap rounded-md px-[7px] py-[3px] text-[11px] font-medium leading-none text-[#f4f4f5]"
                style={{
                  backgroundColor: 'var(--pill-popover-bg)',
                  border: '1px solid var(--pill-border-default)',
                }}
              >
                {modeInfo.label}
              </div>
            )}
            <div
              className="pill-capsule-transition flex h-[32px] w-[136px] cursor-grab items-center justify-between rounded-full px-[10px] active:cursor-grabbing"
              style={capsuleStyle}
            >
              <button
                type="button"
                aria-label={`Mode: ${modeInfo.label}`}
                onClick={handleCycleMode}
                onMouseEnter={() => {
                  if (modeTooltipTimerRef.current) clearTimeout(modeTooltipTimerRef.current);
                  setModeTooltipVisible(true);
                }}
                onMouseLeave={() => {
                  setModeTooltipVisible(false);
                }}
                className="flex h-[24px] w-[24px] cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
              >
                <span
                  className="h-[7px] w-[7px] rounded-full"
                  style={{ backgroundColor: modeInfo.dotColor }}
                />
              </button>

              <button
                type="button"
                aria-label={hasAnyModel ? 'Start dictation' : 'Download model to start dictation'}
                onClick={handleStartFromPill}
                className="flex h-[24px] w-[24px] cursor-pointer items-center justify-center rounded-full text-[#f4f4f5] transition-colors hover:bg-white/[0.1] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
              >
                <Mic size={14} strokeWidth={1.75} />
              </button>

              <button
                type="button"
                aria-label="Open Settings"
                onClick={handleOpenSettings}
                className="flex h-[24px] w-[24px] cursor-pointer items-center justify-center rounded-full text-[#a1a1aa] transition-colors hover:bg-white/[0.08] hover:text-[#f4f4f5] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
              >
                <Settings size={14} strokeWidth={1.75} />
              </button>
            </div>
          </div>
        )}

        {visualMode === 'recording' && (
          <div
            className="pill-capsule-transition flex h-[36px] w-[172px] cursor-grab items-center gap-[4px] rounded-full pl-[11px] pr-[6px] active:cursor-grabbing"
            style={activeCapsuleStyle}
          >
            <span className="cv-rec-dot h-[5px] w-[5px] shrink-0 rounded-full bg-[#ef4444]" />

            <button
              type="button"
              aria-label="Stop and transcribe"
              onClick={handleStopFromPill}
              className="flex h-[28px] flex-1 cursor-pointer items-center justify-start gap-[6px] rounded-full px-[4px] transition-colors hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
            >
              <CentaurHornIcon size={18} showWaves={false} className="text-[#f4f4f5]" />
              <VoiceWaveformBars levels={waveformLevels} staticMode={isStaticScreenshot} />
              <span className="pill-mono w-[32px] shrink-0 text-left text-[11px] font-medium tabular-nums text-[#e4e4e7]">
                {formatElapsed(effectiveUiState.startedAtMs, nowMs)}
              </span>
            </button>

            <button
              type="button"
              aria-label="Cancel recording"
              onClick={handleCancelFromPill}
              className="flex h-[24px] w-[24px] shrink-0 cursor-pointer items-center justify-center rounded-full text-[#a1a1aa] transition-colors hover:bg-white/[0.08] hover:text-[#f4f4f5] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
            >
              <X size={14} strokeWidth={1.75} />
            </button>
          </div>
        )}

        {visualMode === 'transcribing' && (
          <div
            className="pill-capsule-transition flex h-[34px] w-[164px] cursor-grab items-center justify-center gap-[8px] rounded-full px-[12px] active:cursor-grabbing"
            style={capsuleStyle}
          >
            <span className="cv-spinner shrink-0" aria-hidden="true" />
            <span className="truncate text-[11.5px] font-medium text-[#e4e4e7]">
              {effectiveUiState.statusMessage || 'Transcribing…'}
            </span>
          </div>
        )}

        {(visualMode === 'held' || visualMode === 'error') && (
          <div
            className="flex h-[124px] w-[268px] flex-col rounded-xl px-[12px] py-[10px]"
            style={{
              backgroundColor: 'var(--pill-popover-bg)',
              border: '1px solid var(--pill-border-default)',
            }}
          >
            <div className="cv-pill-scroll min-h-0 flex-1 overflow-y-auto pr-[2px]">
              {visualMode === 'held' ? (
                <p className="pill-selectable m-0 break-words text-[12px] leading-[1.45] text-[#f4f4f5]">
                  {effectiveUiState.heldText}
                </p>
              ) : (
                <div className="flex items-start gap-[7px]">
                  <span className="mt-[5px] h-[6px] w-[6px] shrink-0 rounded-full bg-[#ef4444]" />
                  <p className="pill-selectable m-0 break-words text-[11.5px] leading-[1.45] text-[#e4e4e7]">
                    {effectiveUiState.errorMessage || 'Dictation error — try again or reset microphone.'}
                  </p>
                </div>
              )}
            </div>

            <div
              className="mt-[8px] flex shrink-0 items-center gap-[6px] pt-[8px]"
              style={{ borderTop: '1px solid var(--pill-border-subtle)' }}
            >
              {visualMode === 'held' ? (
                <>
                  <button
                    type="button"
                    onClick={() => void handlePasteHeld()}
                    className="h-[24px] cursor-pointer rounded-md bg-[#f4f4f5] px-[10px] text-[11px] font-medium text-[#09090b] transition-colors hover:bg-[#e4e4e7] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
                  >
                    Paste
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyHeld()}
                    className="h-[24px] cursor-pointer rounded-md bg-[#18181b] px-[10px] text-[11px] font-medium text-[#f4f4f5] transition-colors hover:bg-[#222226] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
                    style={{ border: '1px solid rgba(255, 255, 255, 0.1)' }}
                  >
                    {copiedFeedback ? 'Copied' : 'Copy'}
                  </button>
                  <button
                    type="button"
                    onClick={handleDismiss}
                    className="ml-auto h-[24px] cursor-pointer rounded-md px-[8px] text-[11px] font-medium text-[#a1a1aa] transition-colors hover:bg-white/[0.06] hover:text-[#f4f4f5] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
                  >
                    Dismiss
                  </button>
                </>
              ) : (
                <>
                  {canRetry && (
                    <button
                      type="button"
                      onClick={() => void handleRetryError()}
                      className="h-[24px] cursor-pointer rounded-md bg-[#f4f4f5] px-[10px] text-[11px] font-medium text-[#09090b] transition-colors hover:bg-[#e4e4e7] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
                    >
                      Retry
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleResetMic()}
                    className="h-[24px] cursor-pointer rounded-md bg-[#18181b] px-[10px] text-[11px] font-medium text-[#f4f4f5] transition-colors hover:bg-[#222226] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
                    style={{ border: '1px solid rgba(255, 255, 255, 0.1)' }}
                  >
                    Reset Mic
                  </button>
                  <button
                    type="button"
                    onClick={handleDismiss}
                    className="ml-auto h-[24px] cursor-pointer rounded-md px-[8px] text-[11px] font-medium text-[#a1a1aa] transition-colors hover:bg-white/[0.06] hover:text-[#f4f4f5] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
                  >
                    Dismiss
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
