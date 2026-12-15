import { Check, Copy, Search, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { SettingsSnapshot } from '../../../shared/ipc-channels';
import type { VoiceHistoryEntry } from '../../../shared/voice-types';

export interface HistoryTabProps {
  snapshot: SettingsSnapshot;
  entries: VoiceHistoryEntry[];
  onCopyText: (text: string) => Promise<void>;
  onDeleteItem: (id: string) => Promise<void>;
  onClearAll: () => Promise<void>;
}

function formatRelativeTime(createdAt: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - createdAt) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(createdAt).toLocaleDateString();
}

function formatDuration(durationMs: number): string {
  return `${(Math.max(0, durationMs) / 1000).toFixed(1)}s`;
}

export function HistoryTab({
  snapshot,
  entries,
  onCopyText,
  onDeleteItem,
  onClearAll,
}: HistoryTabProps) {
  const [query, setQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const modelLabels = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of snapshot.models.models) {
      map.set(m.id, m.shortLabel);
    }
    return map;
  }, [snapshot.models.models]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter(
      (entry) =>
        entry.text.toLowerCase().includes(q) ||
        entry.rawText.toLowerCase().includes(q) ||
        entry.mode.toLowerCase().includes(q) ||
        (modelLabels.get(entry.modelId) ?? entry.modelId).toLowerCase().includes(q),
    );
  }, [entries, modelLabels, query]);

  const handleCopy = async (entry: VoiceHistoryEntry) => {
    await onCopyText(entry.text);
    setCopiedId(entry.id);
    setTimeout(() => {
      setCopiedId((prev) => (prev === entry.id ? null : prev));
    }, 1200);
  };

  return (
    <div>
      <div
        className="flex items-center gap-2"
        style={{
          padding: '10px 0 12px 0',
          borderBottom: '1px solid var(--cv-border-subtle)',
        }}
      >
        <div className="relative flex-1">
          <Search
            size={13}
            strokeWidth={1.75}
            className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2"
            style={{ color: 'var(--cv-text-muted)' }}
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter dictations…"
            className="h-[30px] w-full rounded-[6px] pr-2.5 pl-8 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
            style={{
              fontSize: '12px',
              backgroundColor: 'var(--cv-bg-elevated)',
              border: '1px solid var(--cv-border-default)',
              color: 'var(--cv-text-primary)',
            }}
          />
        </div>

        <button
          type="button"
          disabled={entries.length === 0}
          onClick={() => void onClearAll()}
          className="h-[30px] shrink-0 cursor-pointer rounded-[6px] px-2.5 transition-colors hover:bg-[#222226] disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
          style={{
            fontSize: '11.5px',
            fontWeight: 500,
            backgroundColor: 'var(--cv-bg-elevated)',
            border: '1px solid var(--cv-border-default)',
            color: 'var(--cv-text-secondary)',
          }}
        >
          Clear All
        </button>
      </div>

      {filtered.length === 0 ? (
        <div
          className="py-10 text-center"
          style={{ fontSize: '12px', color: 'var(--cv-text-muted)' }}
        >
          {entries.length === 0
            ? 'No local dictation history yet. Your last 100 transcripts appear here.'
            : 'No dictations match your filter.'}
        </div>
      ) : (
        <div>
          {filtered.map((entry) => {
            const modelLabel = modelLabels.get(entry.modelId) ?? entry.modelId;
            const isCopied = copiedId === entry.id;
            return (
              <div
                key={entry.id}
                style={{
                  padding: '11px 0',
                  borderBottom: '1px solid var(--cv-border-subtle)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span style={{ fontSize: '11px', color: 'var(--cv-text-muted)' }}>
                      {formatRelativeTime(entry.createdAt)}
                    </span>
                    <span
                      className="rounded-[4px] px-1.5 py-[1px] capitalize"
                      style={{
                        fontSize: '10px',
                        backgroundColor: 'var(--cv-bg-elevated)',
                        border: '1px solid var(--cv-border-subtle)',
                        color: 'var(--cv-text-secondary)',
                      }}
                    >
                      {entry.mode}
                    </span>
                    <span
                      className="truncate"
                      style={{ fontSize: '11px', color: 'var(--cv-text-secondary)' }}
                    >
                      {modelLabel}
                    </span>
                    <span
                      className="cv-mono shrink-0"
                      style={{ fontSize: '10.5px', color: 'var(--cv-text-muted)' }}
                    >
                      {formatDuration(entry.durationMs)} audio · {entry.inferenceMs}ms
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void handleCopy(entry)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-[5px] px-2 py-0.5 transition-colors hover:bg-[#222226] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
                      style={{
                        fontSize: '11px',
                        color: isCopied ? 'var(--cv-text-primary)' : 'var(--cv-text-secondary)',
                      }}
                    >
                      {isCopied ? (
                        <Check size={11} strokeWidth={2} />
                      ) : (
                        <Copy size={11} strokeWidth={1.75} />
                      )}
                      {isCopied ? 'Copied' : 'Copy'}
                    </button>

                    <button
                      type="button"
                      title="Delete entry"
                      aria-label="Delete entry"
                      onClick={() => void onDeleteItem(entry.id)}
                      className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px] transition-colors hover:bg-[#222226] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
                      style={{ color: 'var(--cv-text-muted)' }}
                    >
                      <Trash2 size={12} strokeWidth={1.75} />
                    </button>
                  </div>
                </div>

                <div
                  data-selectable="true"
                  className="mt-1.5 whitespace-pre-wrap break-words"
                  style={{
                    fontSize: '12.5px',
                    lineHeight: 1.45,
                    color: 'var(--cv-text-primary)',
                  }}
                >
                  {entry.text}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
