import { ArrowRight, Plus, Sparkles, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { SettingsSnapshot } from '../../../shared/ipc-channels';
import type { VoicePreferences } from '../../../shared/voice-types';

export interface VocabularyTabProps {
  snapshot: SettingsSnapshot;
  onUpdatePrefs: (patch: Partial<VoicePreferences>) => Promise<void>;
}

const STARTER_TECH_TERMS = [
  'Centaur',
  'TypeScript',
  'Parakeet',
  'SuperWhisper',
  'Electron',
  'ONNX',
  'centar -> Centaur',
];

function parseVocabularyRule(rule: string): { from: string | null; to: string } {
  const arrow = rule.indexOf('->');
  if (arrow > 0) {
    const from = rule.slice(0, arrow).trim();
    const to = rule.slice(arrow + 2).trim();
    if (from && to) return { from, to };
  }
  return { from: null, to: rule.trim() };
}

export function VocabularyTab({ snapshot, onUpdatePrefs }: VocabularyTabProps) {
  const [spokenInput, setSpokenInput] = useState('');
  const [outputInput, setOutputInput] = useState('');

  const rules = snapshot.prefs.customVocabulary;

  const handleAddRule = async (e: FormEvent) => {
    e.preventDefault();
    const to = outputInput.trim();
    const from = spokenInput.trim();
    if (!to) return;

    const entry = from ? `${from} -> ${to}` : to;
    if (!rules.includes(entry)) {
      await onUpdatePrefs({ customVocabulary: [entry, ...rules] });
    }
    setSpokenInput('');
    setOutputInput('');
  };

  const handleLoadStarter = async () => {
    const existing = new Set(rules);
    const merged = [...rules];
    for (const term of STARTER_TECH_TERMS) {
      if (!existing.has(term)) {
        merged.push(term);
        existing.add(term);
      }
    }
    await onUpdatePrefs({ customVocabulary: merged });
  };

  const handleDeleteRule = async (ruleToDelete: string) => {
    await onUpdatePrefs({
      customVocabulary: rules.filter((r) => r !== ruleToDelete),
    });
  };

  return (
    <div>
      <form
        onSubmit={(e) => void handleAddRule(e)}
        style={{
          padding: '10px 0 12px 0',
          borderBottom: '1px solid var(--cv-border-subtle)',
        }}
      >
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <label
              className="mb-1 block"
              style={{ fontSize: '11px', color: 'var(--cv-text-secondary)' }}
            >
              Spoken / Misheard (optional)
            </label>
            <input
              type="text"
              value={spokenInput}
              onChange={(e) => setSpokenInput(e.target.value)}
              placeholder="centar"
              className="h-[30px] w-full rounded-[6px] px-2.5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
              style={{
                fontSize: '12px',
                backgroundColor: 'var(--cv-bg-elevated)',
                border: '1px solid var(--cv-border-default)',
                color: 'var(--cv-text-primary)',
              }}
            />
          </div>

          <div
            className="flex h-[30px] shrink-0 items-center"
            style={{ color: 'var(--cv-text-muted)' }}
          >
            <ArrowRight size={13} strokeWidth={1.75} />
          </div>

          <div className="min-w-0 flex-1">
            <label
              className="mb-1 block"
              style={{ fontSize: '11px', color: 'var(--cv-text-secondary)' }}
            >
              Output / Exact Term
            </label>
            <input
              type="text"
              value={outputInput}
              onChange={(e) => setOutputInput(e.target.value)}
              placeholder="Centaur"
              className="h-[30px] w-full rounded-[6px] px-2.5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
              style={{
                fontSize: '12px',
                backgroundColor: 'var(--cv-bg-elevated)',
                border: '1px solid var(--cv-border-default)',
                color: 'var(--cv-text-primary)',
              }}
            />
          </div>

          <button
            type="submit"
            disabled={!outputInput.trim()}
            className="inline-flex h-[30px] shrink-0 cursor-pointer items-center gap-1 rounded-[6px] px-3 font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
            style={{
              fontSize: '12px',
              backgroundColor: 'var(--cv-cta-bg)',
              color: 'var(--cv-cta-fg)',
            }}
          >
            <Plus size={13} strokeWidth={2} />
            Add
          </button>
        </div>
        <div
          className="mt-1.5"
          style={{ fontSize: '11px', color: 'var(--cv-text-muted)' }}
        >
          Leave &ldquo;Spoken&rdquo; blank to fix capitals and slightly misheard versions (Superbase to Supabase).
        </div>
      </form>

      <div
        className="flex items-center justify-between"
        style={{
          padding: '10px 0 6px 0',
          borderBottom: '1px solid var(--cv-border-subtle)',
        }}
      >
        <span
          style={{
            fontSize: '11px',
            fontWeight: 500,
            letterSpacing: '0.06em',
            color: 'var(--cv-text-muted)',
          }}
        >
          ACTIVE RULES ({rules.length})
        </span>
        <button
          type="button"
          onClick={() => void handleLoadStarter()}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-[5px] px-2 py-1 transition-colors hover:bg-[#222226] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
          style={{
            fontSize: '11.5px',
            fontWeight: 500,
            backgroundColor: 'var(--cv-bg-elevated)',
            border: '1px solid var(--cv-border-default)',
            color: 'var(--cv-text-secondary)',
          }}
        >
          <Sparkles size={12} strokeWidth={1.75} />
          Load Starter Tech Terms
        </button>
      </div>

      {rules.length === 0 ? (
        <div
          className="py-8 text-center"
          style={{ fontSize: '12px', color: 'var(--cv-text-muted)' }}
        >
          No custom vocabulary rules yet. Add a correction or load starter tech terms above.
        </div>
      ) : (
        <div>
          {rules.map((rule) => {
            const parsed = parseVocabularyRule(rule);
            return (
              <div
                key={rule}
                className="flex items-center justify-between gap-3"
                style={{
                  padding: '9px 0',
                  borderBottom: '1px solid var(--cv-border-subtle)',
                }}
              >
                <div className="flex min-w-0 items-center gap-2">
                  {parsed.from ? (
                    <>
                      <span
                        className="cv-mono truncate rounded-[4px] px-1.5 py-0.5"
                        style={{
                          fontSize: '11.5px',
                          backgroundColor: 'var(--cv-bg-elevated)',
                          border: '1px solid var(--cv-border-subtle)',
                          color: 'var(--cv-text-secondary)',
                        }}
                      >
                        {parsed.from}
                      </span>
                      <ArrowRight
                        size={12}
                        strokeWidth={1.75}
                        style={{ color: 'var(--cv-text-muted)', flexShrink: 0 }}
                      />
                      <span
                        className="truncate font-medium"
                        style={{ fontSize: '12.5px', color: 'var(--cv-text-primary)' }}
                      >
                        {parsed.to}
                      </span>
                    </>
                  ) : (
                    <>
                      <span
                        className="truncate font-medium"
                        style={{ fontSize: '12.5px', color: 'var(--cv-text-primary)' }}
                      >
                        {parsed.to}
                      </span>
                      <span
                        className="rounded-[4px] px-1.5 py-[1px]"
                        style={{
                          fontSize: '10px',
                          backgroundColor: 'var(--cv-bg-elevated)',
                          border: '1px solid var(--cv-border-subtle)',
                          color: 'var(--cv-text-muted)',
                        }}
                      >
                        Term
                      </span>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  title={`Remove ${rule}`}
                  aria-label={`Remove ${rule}`}
                  onClick={() => void handleDeleteRule(rule)}
                  className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[5px] transition-colors hover:bg-[#222226] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
                  style={{ color: 'var(--cv-text-muted)' }}
                >
                  <X size={13} strokeWidth={1.75} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
