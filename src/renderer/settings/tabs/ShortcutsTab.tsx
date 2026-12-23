import type { SettingsSnapshot } from '../../../shared/ipc-channels';
import type { VoicePreferences } from '../../../shared/voice-types';
import { KeycapRecorder } from '../../components/KeycapRecorder';
import { SettingRow } from '../../components/SettingRow';

export interface ShortcutsTabProps {
  snapshot: SettingsSnapshot;
  onUpdatePrefs: (patch: Partial<VoicePreferences>) => Promise<void>;
  onCaptureActiveChange: (active: boolean) => void;
}

const TOGGLE_PRESETS = ['Alt+Space', 'Ctrl+Shift+D', 'Alt+Z'] as const;
const CANCEL_PRESETS = ['Escape', 'Ctrl+Alt+X', 'Ctrl+Shift+Backspace'] as const;
const PTT_PRESETS = ['Ctrl+Shift+Space', 'Alt+X', 'Ctrl+Alt+Space'] as const;

export function ShortcutsTab({
  snapshot,
  onUpdatePrefs,
  onCaptureActiveChange,
}: ShortcutsTabProps) {
  const { prefs, shortcutStatus, platform } = snapshot;

  const renderStatusLine = (shortcut: string, registered: boolean, error?: string, readyText = 'Registered globally') => {
    if (!shortcut) {
      return (
        <div className="flex items-center gap-1.5" style={{ fontSize: '11px', color: 'var(--cv-text-muted)' }}>
          <span className="inline-block h-1.5 w-1.5 rounded-full bg-zinc-600" />
          <span>Shortcut disabled</span>
        </div>
      );
    }
    if (error || !registered) {
      return (
        <div className="flex items-center gap-1.5" style={{ fontSize: '11px', color: 'var(--cv-status-warning)' }}>
          <span
            className="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
            style={{ backgroundColor: 'var(--cv-status-warning)' }}
          />
          <span>{error || `Could not register "${shortcut}".`}</span>
        </div>
      );
    }
    return (
      <div className="flex items-center gap-1.5" style={{ fontSize: '11px', color: 'var(--cv-text-secondary)' }}>
        <span
          className="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: 'var(--cv-status-ready)' }}
        />
        <span>{readyText}</span>
      </div>
    );
  };

  return (
    <div>
      <SettingRow
        label="Toggle Dictation"
        description="Press once to start recording, press again to transcribe and paste."
        align="start"
        below={renderStatusLine(
          prefs.toggleShortcut,
          shortcutStatus.toggleRegistered,
          shortcutStatus.toggleError,
        )}
      >
        <KeycapRecorder
          value={prefs.toggleShortcut}
          presets={TOGGLE_PRESETS}
          platform={platform}
          onCaptureActiveChange={onCaptureActiveChange}
          onChange={(toggleShortcut) => void onUpdatePrefs({ toggleShortcut })}
        />
      </SettingRow>

      <SettingRow
        label="Push-to-Talk (Hold)"
        description={
          platform === 'darwin'
            ? 'Tap once to start, tap again to finish on macOS.'
            : 'Hold while speaking and release to transcribe and paste immediately.'
        }
        align="start"
        below={renderStatusLine(
          prefs.pushToTalkShortcut,
          shortcutStatus.pttRegistered,
          shortcutStatus.pttError,
        )}
      >
        <KeycapRecorder
          value={prefs.pushToTalkShortcut}
          presets={PTT_PRESETS}
          platform={platform}
          onCaptureActiveChange={onCaptureActiveChange}
          onChange={(pushToTalkShortcut) => void onUpdatePrefs({ pushToTalkShortcut })}
        />
      </SettingRow>

      <SettingRow
        label="Cancel Recording"
        description="Discards the recording without transcribing. Avoid Escape if you hit it by accident."
        align="start"
        below={renderStatusLine(
          prefs.cancelShortcut,
          !shortcutStatus.cancelError,
          shortcutStatus.cancelError,
          'Active only while recording',
        )}
      >
        <KeycapRecorder
          value={prefs.cancelShortcut}
          presets={CANCEL_PRESETS}
          platform={platform}
          onCaptureActiveChange={onCaptureActiveChange}
          onChange={(cancelShortcut) => void onUpdatePrefs({ cancelShortcut })}
        />
      </SettingRow>

      <div
        className="pt-3"
        style={{ fontSize: '11.5px', lineHeight: 1.5, color: 'var(--cv-text-muted)' }}
      >
        Click a shortcut box and press any modifier chord (such as{' '}
        <span className="cv-mono" style={{ color: 'var(--cv-text-secondary)' }}>
          Alt+Space
        </span>{' '}
        or{' '}
        <span className="cv-mono" style={{ color: 'var(--cv-text-secondary)' }}>
          Ctrl+Shift+Space
        </span>
        ). To use plain Escape for Cancel, pick its preset.
      </div>
    </div>
  );
}
