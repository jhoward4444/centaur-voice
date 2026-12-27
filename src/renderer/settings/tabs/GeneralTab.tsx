import { RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  acquirePreferredMicStream,
  listAudioInputDevices,
  type AudioInputOption,
} from '../../../audio/audio-input-devices';
import type { SettingsSnapshot } from '../../../shared/ipc-channels';
import type {
  SettingsNavSection,
  VoiceDictationMode,
  VoicePillIdleStyle,
  VoicePillSurface,
  VoicePreferences,
} from '../../../shared/voice-types';
import { CustomSelect, type CustomSelectOption } from '../../components/CustomSelect';
import { SegmentedControl, type SegmentedOption } from '../../components/SegmentedControl';
import { SettingRow } from '../../components/SettingRow';
import { Switch } from '../../components/Switch';

export interface GeneralTabProps {
  snapshot: SettingsSnapshot;
  onUpdatePrefs: (patch: Partial<VoicePreferences>) => Promise<void>;
  onResetAnchor: () => Promise<void>;
  onNavigate: (section: SettingsNavSection) => void;
  onRequestAccessibility: () => Promise<void>;
}

const MODE_OPTIONS: readonly SegmentedOption<VoiceDictationMode>[] = [
  { value: 'clean', label: 'Clean' },
  { value: 'prompt', label: 'Prompt' },
  { value: 'raw', label: 'Raw' },
];

const MODE_DESCRIPTIONS: Record<VoiceDictationMode, string> = {
  clean: 'Removes filler words, applies punctuation, and capitalizes sentences.',
  prompt: 'Structures multi-sentence dictation into a concise lead line and bullet list.',
  raw: 'Your exact words, with custom vocabulary applied.',
};

const PILL_STYLE_OPTIONS: readonly CustomSelectOption<VoicePillIdleStyle>[] = [
  { value: 'hairline', label: 'Micro Pill' },
  { value: 'micro', label: 'Mini Pill' },
  { value: 'expanded', label: 'Full Pill (Always On)' },
  { value: 'hidden', label: 'Hidden Until Recording' },
];

const PILL_SURFACE_OPTIONS: readonly SegmentedOption<VoicePillSurface>[] = [
  { value: 'obsidian', label: 'Obsidian', title: 'Deep matte black finish' },
  { value: 'graphite', label: 'Graphite', title: 'Anodized dark charcoal finish' },
  { value: 'glass', label: 'Glass', title: 'Translucent frosted dark glass finish' },
];

export function GeneralTab({
  snapshot,
  onUpdatePrefs,
  onResetAnchor,
  onNavigate,
  onRequestAccessibility,
}: GeneralTabProps) {
  const { prefs, models, platform, accessibilityGranted, recordingState, appVersion, availableUpdate } = snapshot;

  const [micDevices, setMicDevices] = useState<AudioInputOption[]>([]);
  const [rescanning, setRescanning] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [micPreviewStatus, setMicPreviewStatus] = useState<'active' | 'paused' | 'idle'>('idle');
  const levelRafRef = useRef<number | null>(null);

  const scanMicrophones = useCallback(async () => {
    setRescanning(true);
    try {
      const list = await listAudioInputDevices();
      setMicDevices(list);
    } finally {
      setRescanning(false);
    }
  }, []);

  useEffect(() => {
    void scanMicrophones();
  }, [scanMicrophones]);

  // Live Mic Meter: active ONLY while GeneralTab is mounted AND recordingState !== 'recording'.
  useEffect(() => {
    if (recordingState === 'recording') {
      setMicLevel(0);
      setMicPreviewStatus('paused');
      return;
    }

    let cancelled = false;
    let stream: MediaStream | null = null;
    let audioCtx: AudioContext | null = null;
    let source: MediaStreamAudioSourceNode | null = null;

    const cleanup = () => {
      if (levelRafRef.current !== null) {
        cancelAnimationFrame(levelRafRef.current);
        levelRafRef.current = null;
      }
      try {
        source?.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      source = null;
      if (stream) {
        for (const track of stream.getTracks()) {
          try {
            track.stop();
          } catch {
            // Ignore track stop errors
          }
        }
        stream = null;
      }
      if (audioCtx) {
        void audioCtx.close().catch(() => {});
        audioCtx = null;
      }
    };

    const startMeter = async () => {
      try {
        if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
          setMicPreviewStatus('idle');
          return;
        }
        const acquired = await acquirePreferredMicStream(
          prefs.selectedMicDeviceId,
          prefs.avoidBluetoothMic,
        );
        if (cancelled) {
          for (const t of acquired.stream.getTracks()) {
            try {
              t.stop();
            } catch {
              // Ignore
            }
          }
          return;
        }
        stream = acquired.stream;
        const AudioContextCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioContextCtor) {
          cleanup();
          setMicPreviewStatus('idle');
          return;
        }

        audioCtx = new AudioContextCtor();
        if (audioCtx.state === 'suspended') {
          await audioCtx.resume().catch(() => {});
        }
        if (cancelled) {
          cleanup();
          return;
        }

        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.65;
        source = audioCtx.createMediaStreamSource(stream);
        source.connect(analyser);

        const buf = new Uint8Array(analyser.fftSize);
        setMicPreviewStatus('active');

        const tick = () => {
          if (cancelled) return;
          analyser.getByteTimeDomainData(buf);
          let sumSq = 0;
          for (let i = 0; i < buf.length; i += 1) {
            const centered = (buf[i]! - 128) / 128;
            sumSq += centered * centered;
          }
          const rms = Math.sqrt(sumSq / buf.length);
          const normalized = Math.min(1, Math.max(0, rms * 4.5));
          setMicLevel(normalized);
          levelRafRef.current = requestAnimationFrame(tick);
        };
        levelRafRef.current = requestAnimationFrame(tick);
      } catch {
        if (!cancelled) {
          cleanup();
          setMicLevel(0);
          setMicPreviewStatus('idle');
        }
      }
    };

    void startMeter();

    return () => {
      cancelled = true;
      cleanup();
    };
  }, [prefs.selectedMicDeviceId, prefs.avoidBluetoothMic, recordingState]);

  const installedModels = models.models.filter((m) => m.installed);
  const modelOptions: CustomSelectOption[] =
    installedModels.length > 0
      ? installedModels.map((m) => ({
          value: m.id,
          label: m.shortLabel,
          meta: `${m.approxMb} MB`,
        }))
      : [{ value: '', label: 'No model installed', disabled: true }];

  const selectedModelValue = installedModels.some((m) => m.id === prefs.selectedModelId)
    ? prefs.selectedModelId
    : installedModels[0]?.id ?? '';

  const micOptions: CustomSelectOption[] = [
    { value: 'default', label: 'System Default Microphone' },
    ...micDevices.map((d) => ({ value: d.deviceId, label: d.label })),
  ];
  if (
    prefs.selectedMicDeviceId &&
    prefs.selectedMicDeviceId !== 'default' &&
    !micOptions.some((o) => o.value === prefs.selectedMicDeviceId)
  ) {
    micOptions.push({
      value: prefs.selectedMicDeviceId,
      label: 'Previous Microphone (Disconnected)',
    });
  }

  return (
    <div>
      <SettingRow
        label="Active Model"
        description="Local speech recognition model used for all dictations."
        below={
          models.hasAnyInstalledModel ? (
            <div className="flex items-center gap-1.5" style={{ fontSize: '11px', color: 'var(--cv-text-secondary)' }}>
              <span
                className="inline-block h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: 'var(--cv-status-ready)' }}
              />
              <span>Ready · {models.activeBackend}</span>
            </div>
          ) : (
            <div className="flex items-center gap-1.5" style={{ fontSize: '11px', color: 'var(--cv-text-secondary)' }}>
              <span
                className="inline-block h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: 'var(--cv-status-warning)' }}
              />
              <span>No model installed —</span>
              <button
                type="button"
                onClick={() => onNavigate('models')}
                className="cursor-pointer font-medium transition-colors hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
                style={{ color: 'var(--cv-text-primary)', fontSize: '11px' }}
              >
                Download →
              </button>
            </div>
          )
        }
      >
        <CustomSelect
          value={selectedModelValue}
          options={modelOptions}
          disabled={installedModels.length === 0}
          placeholder="No model installed"
          ariaLabel="Active Model"
          onChange={(nextId) => {
            if (nextId) void onUpdatePrefs({ selectedModelId: nextId });
          }}
        />
      </SettingRow>

      <SettingRow
        label="Input Microphone"
        description="Hardware microphone used when recording dictation."
        below={
          <div className="flex items-center gap-2.5 pt-0.5">
            <div
              className="h-[4px] flex-1 overflow-hidden rounded-full"
              style={{ backgroundColor: 'var(--cv-bg-elevated)', border: '1px solid var(--cv-border-subtle)' }}
            >
              <div
                className="h-full rounded-full transition-[width] duration-75"
                style={{
                  width: `${Math.round(micLevel * 100)}%`,
                  backgroundColor: micLevel > 0.85 ? 'var(--cv-status-recording)' : 'var(--cv-text-primary)',
                }}
              />
            </div>
            <span
              className="shrink-0"
              style={{ fontSize: '10.5px', color: 'var(--cv-text-muted)' }}
            >
              {micPreviewStatus === 'paused'
                ? 'Paused during recording'
                : micPreviewStatus === 'active'
                  ? 'Live input'
                  : 'Input idle'}
            </span>
          </div>
        }
      >
        <CustomSelect
          value={prefs.selectedMicDeviceId}
          options={micOptions}
          ariaLabel="Input Microphone"
          onChange={(deviceId) => void onUpdatePrefs({ selectedMicDeviceId: deviceId })}
        />
        <button
          type="button"
          title="Rescan microphones"
          aria-label="Rescan microphones"
          onClick={() => void scanMicrophones()}
          className="flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[6px] transition-colors duration-100 hover:bg-[#222226] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
          style={{
            backgroundColor: 'var(--cv-bg-elevated)',
            border: '1px solid var(--cv-border-default)',
            color: 'var(--cv-text-secondary)',
          }}
        >
          <RefreshCw size={13} strokeWidth={1.75} className={rescanning ? 'animate-spin' : ''} />
        </button>
      </SettingRow>

      <SettingRow
        label="Avoid Bluetooth Earbud Mic"
        description="Prefer dedicated hardware mic over Bluetooth HFP to keep stereo playback crisp."
      >
        <Switch
          checked={prefs.avoidBluetoothMic}
          ariaLabel="Avoid Bluetooth Earbud Mic"
          onChange={(avoidBluetoothMic) => void onUpdatePrefs({ avoidBluetoothMic })}
        />
      </SettingRow>

      <SettingRow
        label="Mute Sound While Recording"
        description="Silences music, videos and calls on this computer until you stop."
      >
        <Switch
          checked={prefs.muteWhileRecording}
          ariaLabel="Mute Sound While Recording"
          onChange={(muteWhileRecording) => void onUpdatePrefs({ muteWhileRecording })}
        />
      </SettingRow>

      <SettingRow
        label="Dictation Mode"
        description={MODE_DESCRIPTIONS[prefs.mode]}
      >
        <SegmentedControl
          value={prefs.mode}
          options={MODE_OPTIONS}
          ariaLabel="Dictation Mode"
          onChange={(mode) => void onUpdatePrefs({ mode })}
        />
      </SettingRow>

      <SettingRow
        label="End with a Period"
        description="Adds a missing period or question mark. Skips short phrases and unfinished sentences."
      >
        <Switch
          checked={prefs.endWithPeriod}
          ariaLabel="End with a Period"
          onChange={(endWithPeriod) => void onUpdatePrefs({ endWithPeriod })}
        />
      </SettingRow>

      <SettingRow
        label="Auto-Paste into Active App"
        description="Automatically paste transcribed text into the focused application."
        below={
          platform === 'darwin' && !accessibilityGranted ? (
            <div
              className="flex items-center justify-between gap-3 rounded-[6px] px-2.5 py-1.5"
              style={{
                backgroundColor: 'var(--cv-bg-elevated)',
                border: '1px solid var(--cv-border-default)',
              }}
            >
              <div className="flex items-center gap-2" style={{ fontSize: '11px', color: 'var(--cv-text-secondary)' }}>
                <span
                  className="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: 'var(--cv-status-warning)' }}
                />
                <span>Accessibility permission is required to paste automatically on macOS.</span>
              </div>
              <button
                type="button"
                onClick={() => void onRequestAccessibility()}
                className="shrink-0 cursor-pointer rounded-[5px] px-2 py-1 font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
                style={{
                  fontSize: '11px',
                  backgroundColor: 'var(--cv-cta-bg)',
                  color: 'var(--cv-cta-fg)',
                }}
              >
                Grant Accessibility Permission
              </button>
            </div>
          ) : null
        }
      >
        <Switch
          checked={prefs.autoPaste}
          ariaLabel="Auto-Paste into Active App"
          onChange={(autoPaste) => void onUpdatePrefs({ autoPaste })}
        />
      </SettingRow>

      <SettingRow
        label="Press Enter After Pasting"
        description="Sends the message right away in chat apps."
      >
        <Switch
          checked={prefs.pressEnterAfterPaste}
          ariaLabel="Press Enter After Pasting"
          onChange={(pressEnterAfterPaste) => void onUpdatePrefs({ pressEnterAfterPaste })}
        />
      </SettingRow>

      <SettingRow
        label="Keep Copy on Clipboard"
        description="Leave the transcript on your clipboard. When off, what you had copied is put back."
      >
        <Switch
          checked={prefs.keepClipboardCopy}
          ariaLabel="Keep Copy on Clipboard"
          onChange={(keepClipboardCopy) => void onUpdatePrefs({ keepClipboardCopy })}
        />
      </SettingRow>

      <SettingRow
        label="Pill Resting Style"
        description="Visual footprint of the floating dictation pill while idle."
      >
        <CustomSelect
          value={prefs.pillIdleStyle}
          options={PILL_STYLE_OPTIONS}
          minWidth={172}
          ariaLabel="Pill Resting Style"
          onChange={(pillIdleStyle) => void onUpdatePrefs({ pillIdleStyle })}
        />
        <button
          type="button"
          onClick={() => void onResetAnchor()}
          className="cursor-pointer rounded-[6px] px-2.5 transition-colors duration-100 hover:bg-[#222226] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
          style={{
            height: '30px',
            fontSize: '11.5px',
            fontWeight: 500,
            backgroundColor: 'var(--cv-bg-elevated)',
            border: '1px solid var(--cv-border-default)',
            color: 'var(--cv-text-secondary)',
          }}
        >
          Reset Position
        </button>
      </SettingRow>

      <SettingRow
        label="Pill Theme"
        description="Surface finish for the floating dictation pill."
      >
        <SegmentedControl
          value={prefs.pillSurface}
          options={PILL_SURFACE_OPTIONS}
          ariaLabel="Pill Theme"
          onChange={(pillSurface) => void onUpdatePrefs({ pillSurface })}
        />
      </SettingRow>

      <SettingRow
        label="Launch at Startup"
        description="Start Centaur Voice silently in the system tray when signing in."
      >
        <Switch
          checked={prefs.launchAtLogin}
          ariaLabel="Launch at Startup"
          onChange={(launchAtLogin) => void onUpdatePrefs({ launchAtLogin })}
        />
      </SettingRow>

      <SettingRow
        label="Check for Updates"
        description={
          availableUpdate
            ? `Version ${availableUpdate} is available. You have ${appVersion}.`
            : `Asks GitHub once a day for a newer version. You have ${appVersion}.`
        }
        noBorder
      >
        {availableUpdate ? (
          <button
            type="button"
            onClick={() => void window.centaurSettings.openUpdatePage()}
            className="cursor-pointer rounded-[6px] px-2.5 transition-colors duration-100 hover:bg-[#222226] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
            style={{
              height: '30px',
              fontSize: '11.5px',
              fontWeight: 500,
              backgroundColor: 'var(--cv-bg-elevated)',
              border: '1px solid var(--cv-border-default)',
              color: 'var(--cv-text-primary)',
            }}
          >
            Download
          </button>
        ) : null}
        <Switch
          checked={prefs.checkForUpdates}
          ariaLabel="Check for Updates"
          onChange={(checkForUpdates) => void onUpdatePrefs({ checkForUpdates })}
        />
      </SettingRow>
    </div>
  );
}
