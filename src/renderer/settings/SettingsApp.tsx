import {
  BookOpen,
  Boxes,
  History,
  Keyboard,
  SlidersHorizontal,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import appIconUrl from '../../../assets/app-icon.png';
import type { AddCustomModelInput, SettingsSnapshot } from '../../shared/ipc-channels';
import type {
  SettingsNavSection,
  VoiceHistoryEntry,
  VoiceModelDownloadProgress,
  VoiceModelId,
  VoicePreferences,
} from '../../shared/voice-types';
import { GeneralTab } from './tabs/GeneralTab';
import { HistoryTab } from './tabs/HistoryTab';
import { ModelsTab } from './tabs/ModelsTab';
import { ShortcutsTab } from './tabs/ShortcutsTab';
import { VocabularyTab } from './tabs/VocabularyTab';

interface NavItem {
  id: SettingsNavSection;
  label: string;
  icon: LucideIcon;
}

const NAV_ITEMS: readonly NavItem[] = [
  { id: 'general', label: 'General', icon: SlidersHorizontal },
  { id: 'models', label: 'Models', icon: Boxes },
  { id: 'vocabulary', label: 'Vocabulary', icon: BookOpen },
  { id: 'shortcuts', label: 'Shortcuts', icon: Keyboard },
  { id: 'history', label: 'History', icon: History },
];

const SECTION_TITLES: Record<SettingsNavSection, string> = {
  general: 'General',
  models: 'Models',
  vocabulary: 'Vocabulary',
  shortcuts: 'Shortcuts',
  history: 'History',
};

function BrandWaveformMark() {
  return (
    <img
      src={appIconUrl}
      alt=""
      width={22}
      height={22}
      draggable={false}
      aria-hidden="true"
      className="h-[22px] w-[22px] shrink-0 object-contain select-none"
    />
  );
}

export function SettingsApp() {
  const [snapshot, setSnapshot] = useState<SettingsSnapshot | null>(null);
  const [activeSection, setActiveSection] = useState<SettingsNavSection>('general');
  const [historyEntries, setHistoryEntries] = useState<VoiceHistoryEntry[]>([]);
  const [downloads, setDownloads] = useState<Record<string, VoiceModelDownloadProgress>>({});
  const [downloadErrors, setDownloadErrors] = useState<Record<string, string>>({});
  const contentScrollRef = useRef<HTMLDivElement | null>(null);
  const tabScrollPositionsRef = useRef<Partial<Record<SettingsNavSection, number>>>({});

  useLayoutEffect(() => {
    const el = contentScrollRef.current;
    if (el) {
      el.scrollTop = tabScrollPositionsRef.current[activeSection] ?? 0;
    }
  }, [activeSection]);

  useEffect(() => {
    let mounted = true;

    void window.centaurSettings.getState().then((initial) => {
      if (!mounted) return;
      setSnapshot(initial);
      setActiveSection(initial.initialSection);
    });

    void window.centaurSettings.getHistory().then((entries) => {
      if (!mounted) return;
      setHistoryEntries(entries);
    });

    const unsubState = window.centaurSettings.onStateUpdate((next) => {
      if (!mounted) return;
      setSnapshot(next);
    });

    const unsubNav = window.centaurSettings.onNavigate((section) => {
      if (!mounted) return;
      setActiveSection(section);
    });

    const unsubProgress = window.centaurSettings.onDownloadProgress((progress) => {
      if (!mounted) return;
      setDownloads((prev) => ({ ...prev, [progress.modelId]: progress }));
    });

    const unsubHistory = window.centaurSettings.onHistoryUpdate((entries) => {
      if (!mounted) return;
      setHistoryEntries(entries);
    });

    return () => {
      mounted = false;
      unsubState();
      unsubNav();
      unsubProgress();
      unsubHistory();
    };
  }, []);

  const handleUpdatePrefs = useCallback(async (patch: Partial<VoicePreferences>) => {
    const next = await window.centaurSettings.updatePrefs(patch);
    setSnapshot(next);
  }, []);

  const handleResetAnchor = useCallback(async () => {
    const next = await window.centaurSettings.resetPillAnchor();
    setSnapshot(next);
  }, []);

  const handleRequestAccessibility = useCallback(async () => {
    await window.centaurSettings.requestAccessibility();
    const next = await window.centaurSettings.getState();
    setSnapshot(next);
  }, []);

  const handleDownloadModel = useCallback(
    async (modelId: VoiceModelId) => {
      const approxBytes =
        (snapshot?.models.models.find((m) => m.id === modelId)?.approxMb ?? 0) * 1024 * 1024;
      setDownloadErrors((prev) => {
        const copy = { ...prev };
        delete copy[modelId];
        return copy;
      });
      setDownloads((prev) => ({
        ...prev,
        [modelId]: {
          modelId,
          percent: 0,
          loadedBytes: 0,
          totalBytes: approxBytes,
        },
      }));

      const res = await window.centaurSettings.downloadModel(modelId);
      setDownloads((prev) => {
        const copy = { ...prev };
        delete copy[modelId];
        return copy;
      });
      if (!res.ok && res.error && !/cancel/i.test(res.error)) {
        setDownloadErrors((prev) => ({ ...prev, [modelId]: res.error! }));
      }
      const fresh = await window.centaurSettings.getState();
      setSnapshot(fresh);
    },
    [snapshot?.models.models],
  );

  const handleCancelDownload = useCallback(async (modelId: VoiceModelId) => {
    await window.centaurSettings.cancelDownload(modelId);
    setDownloads((prev) => {
      const copy = { ...prev };
      delete copy[modelId];
      return copy;
    });
  }, []);

  const handleDeleteModel = useCallback(async (modelId: VoiceModelId) => {
    const next = await window.centaurSettings.deleteModel(modelId);
    setSnapshot(next);
  }, []);

  const handleAddCustomModel = useCallback(async (input: AddCustomModelInput) => {
    const next = await window.centaurSettings.addCustomModel(input);
    setSnapshot(next);
  }, []);

  const handleOpenModelsDir = useCallback(async () => {
    await window.centaurSettings.openModelsDir();
  }, []);

  const handleCopyText = useCallback(async (text: string) => {
    await window.centaurSettings.copyText(text);
  }, []);

  const handleDeleteHistoryItem = useCallback(async (id: string) => {
    const next = await window.centaurSettings.deleteHistoryItem(id);
    setHistoryEntries(next);
  }, []);

  const handleClearHistory = useCallback(async () => {
    await window.centaurSettings.clearHistory();
    setHistoryEntries([]);
  }, []);

  const handleCaptureActiveChange = useCallback((active: boolean) => {
    void window.centaurSettings.setShortcutCaptureActive(active);
  }, []);

  const activeModelShortLabel = useMemo(() => {
    if (!snapshot) return '…';
    if (!snapshot.models.hasAnyInstalledModel) return 'No model installed';
    const found = snapshot.models.models.find((m) => m.id === snapshot.prefs.selectedModelId);
    return found?.shortLabel ?? String(snapshot.prefs.selectedModelId);
  }, [snapshot]);

  const footerStatus = useMemo(() => {
    if (!snapshot) {
      return { color: 'var(--cv-text-muted)', label: 'Loading…' };
    }
    const shortcutPart = snapshot.prefs.toggleShortcut
      ? ` · ${snapshot.prefs.toggleShortcut}`
      : '';
    if (snapshot.recordingState === 'recording') {
      return { color: 'var(--cv-status-recording)', label: `Recording${shortcutPart}` };
    }
    if (!snapshot.models.hasAnyInstalledModel) {
      return { color: 'var(--cv-status-warning)', label: `No model${shortcutPart}` };
    }
    return { color: 'var(--cv-status-ready)', label: `Ready${shortcutPart}` };
  }, [snapshot]);

  return (
    <div
      className="flex h-screen w-screen overflow-hidden"
      style={{ backgroundColor: 'var(--cv-bg-canvas)' }}
    >
      {/* Left Navigation Rail (188px) */}
      <aside
        className="flex h-full shrink-0 flex-col justify-between"
        style={{
          width: '188px',
          backgroundColor: 'var(--cv-bg-sidebar)',
          borderRight: '1px solid var(--cv-border-subtle)',
        }}
      >
        <div>
          {/* Drag header */}
          <div
            className="cv-drag-region flex items-center gap-2.5 px-3.5"
            style={{ height: '44px' }}
          >
            <BrandWaveformMark />
            <span
              className="truncate"
              style={{
                fontSize: '13px',
                fontWeight: 600,
                letterSpacing: '-0.01em',
                color: 'var(--cv-text-primary)',
              }}
            >
              Centaur Voice
            </span>
          </div>

          {/* 5 Nav Items */}
          <nav className="cv-no-drag mt-1 flex flex-col gap-0.5 px-2" aria-label="Settings Sections">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveSection(item.id)}
                  className="flex w-full cursor-pointer items-center gap-2.5 rounded-[6px] px-2.5 py-1.5 text-left transition-colors duration-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
                  style={{
                    fontSize: '12.5px',
                    fontWeight: 500,
                    backgroundColor: active ? 'var(--cv-bg-elevated)' : 'transparent',
                    color: active ? 'var(--cv-text-primary)' : 'var(--cv-text-secondary)',
                  }}
                >
                  <Icon
                    size={14}
                    strokeWidth={1.75}
                    style={{
                      color: active ? 'var(--cv-text-primary)' : 'var(--cv-text-muted)',
                      flexShrink: 0,
                    }}
                  />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Status Footer */}
        <div
          className="px-3.5 py-2.5"
          style={{ borderTop: '1px solid var(--cv-border-subtle)' }}
        >
          <div className="flex items-center gap-1.5">
            <span
              className="inline-block shrink-0 rounded-full"
              style={{
                width: '6px',
                height: '6px',
                backgroundColor: footerStatus.color,
              }}
            />
            <span
              className="truncate"
              style={{
                fontSize: '11px',
                fontWeight: 500,
                color: 'var(--cv-text-secondary)',
              }}
              title={footerStatus.label}
            >
              {footerStatus.label}
            </span>
          </div>
          <div
            className="mt-0.5 truncate pl-3"
            style={{ fontSize: '11px', color: 'var(--cv-text-muted)' }}
            title={activeModelShortLabel}
          >
            {activeModelShortLabel}
          </div>
        </div>
      </aside>

      {/* Main Content Pane (544px at 720x480) */}
      <main className="flex min-w-0 flex-1 flex-col" style={{ backgroundColor: 'var(--cv-bg-canvas)' }}>
        {/* Frameless 44px Drag Titlebar */}
        <header
          className="cv-drag-region flex shrink-0 items-center justify-between px-6"
          style={{
            height: '44px',
            borderBottom: '1px solid var(--cv-border-subtle)',
          }}
        >
          <h1
            className="m-0"
            style={{
              fontSize: '14px',
              fontWeight: 600,
              letterSpacing: '-0.01em',
              color: 'var(--cv-text-primary)',
            }}
          >
            {SECTION_TITLES[activeSection]}
          </h1>

          <button
            type="button"
            title="Close Settings"
            aria-label="Close Settings"
            onClick={() => void window.centaurSettings.close()}
            className="cv-no-drag -mr-1.5 flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px] transition-colors duration-100 hover:bg-[#18181b] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
            style={{ color: 'var(--cv-text-secondary)' }}
          >
            <X size={14} strokeWidth={1.75} />
          </button>
        </header>

        {/* Scrollable Content Pane (independent scroll position per tab) */}
        <div
          ref={contentScrollRef}
          onScroll={(e) => {
            tabScrollPositionsRef.current[activeSection] = e.currentTarget.scrollTop;
          }}
          className="flex-1 overflow-y-auto"
          style={{ padding: '4px 24px 20px 24px' }}
        >
          {!snapshot ? (
            <div
              className="py-8"
              style={{ fontSize: '12px', color: 'var(--cv-text-muted)' }}
            >
              Loading settings…
            </div>
          ) : activeSection === 'general' ? (
            <GeneralTab
              snapshot={snapshot}
              onUpdatePrefs={handleUpdatePrefs}
              onResetAnchor={handleResetAnchor}
              onNavigate={setActiveSection}
              onRequestAccessibility={handleRequestAccessibility}
            />
          ) : activeSection === 'models' ? (
            <ModelsTab
              snapshot={snapshot}
              downloads={downloads}
              downloadErrors={downloadErrors}
              onUpdatePrefs={handleUpdatePrefs}
              onDownloadModel={handleDownloadModel}
              onCancelDownload={handleCancelDownload}
              onDeleteModel={handleDeleteModel}
              onAddCustomModel={handleAddCustomModel}
              onOpenModelsDir={handleOpenModelsDir}
            />
          ) : activeSection === 'vocabulary' ? (
            <VocabularyTab
              snapshot={snapshot}
              onUpdatePrefs={handleUpdatePrefs}
            />
          ) : activeSection === 'shortcuts' ? (
            <ShortcutsTab
              snapshot={snapshot}
              onUpdatePrefs={handleUpdatePrefs}
              onCaptureActiveChange={handleCaptureActiveChange}
            />
          ) : (
            <HistoryTab
              snapshot={snapshot}
              entries={historyEntries}
              onCopyText={handleCopyText}
              onDeleteItem={handleDeleteHistoryItem}
              onClearAll={handleClearHistory}
            />
          )}
        </div>
      </main>
    </div>
  );
}
