import { FolderOpen, Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { AddCustomModelInput, SettingsSnapshot } from '../../../shared/ipc-channels';
import type {
  VoiceModelDownloadProgress,
  VoiceModelId,
  VoicePreferences,
} from '../../../shared/voice-types';
import { CustomSelect, type CustomSelectOption } from '../../components/CustomSelect';
import { SegmentedControl } from '../../components/SegmentedControl';
import { SettingRow } from '../../components/SettingRow';

export interface ModelsTabProps {
  snapshot: SettingsSnapshot;
  downloads: Record<string, VoiceModelDownloadProgress>;
  downloadErrors: Record<string, string>;
  onUpdatePrefs: (patch: Partial<VoicePreferences>) => Promise<void>;
  onDownloadModel: (modelId: VoiceModelId) => Promise<void>;
  onCancelDownload: (modelId: VoiceModelId) => Promise<void>;
  onDeleteModel: (modelId: VoiceModelId) => Promise<void>;
  onAddCustomModel: (input: AddCustomModelInput) => Promise<void>;
  onOpenModelsDir: () => Promise<void>;
}

const RUNTIME_OPTIONS: readonly CustomSelectOption<'onnx' | 'transformers'>[] = [
  { value: 'onnx', label: 'ONNX (Parakeet)' },
  { value: 'transformers', label: 'Transformers.js' },
];

function RatingDots({ label, rating }: { label: string; rating: number }) {
  return (
    <span className="inline-flex items-center gap-1" style={{ fontSize: '10.5px', color: 'var(--cv-text-muted)' }}>
      <span>{label}</span>
      <span className="inline-flex items-center gap-[2px]">
        {[1, 2, 3, 4, 5].map((idx) => (
          <span
            key={idx}
            className="inline-block h-[4px] w-[4px] rounded-full"
            style={{
              backgroundColor: idx <= rating ? 'var(--cv-text-secondary)' : 'rgba(255, 255, 255, 0.12)',
            }}
          />
        ))}
      </span>
    </span>
  );
}

function formatMb(bytes: number): string {
  return `${Math.max(0, Math.round(bytes / (1024 * 1024)))}`;
}

export function ModelsTab({
  snapshot,
  downloads,
  downloadErrors,
  onUpdatePrefs,
  onDownloadModel,
  onCancelDownload,
  onDeleteModel,
  onAddCustomModel,
  onOpenModelsDir,
}: ModelsTabProps) {
  const { prefs, models } = snapshot;
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [hfRepo, setHfRepo] = useState('');
  const [label, setLabel] = useState('');
  const [runtime, setRuntime] = useState<'onnx' | 'transformers'>('transformers');
  const [approxMb, setApproxMb] = useState('250');
  const [languages, setLanguages] = useState('English');
  const [customError, setCustomError] = useState<string | null>(null);
  const [addingCustom, setAddingCustom] = useState(false);

  const installedModels = models.models.filter((m) => m.installed);
  const activeSelectOptions: CustomSelectOption[] =
    installedModels.length > 0
      ? installedModels.map((m) => ({
          value: m.id,
          label: `${m.shortLabel} — ${m.approxMb} MB`,
        }))
      : [{ value: '', label: 'Download a model below', disabled: true }];

  const selectedModelValue = installedModels.some((m) => m.id === prefs.selectedModelId)
    ? prefs.selectedModelId
    : installedModels[0]?.id ?? '';

  const handleCustomSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setCustomError(null);
    const trimmedRepo = hfRepo.trim();
    const trimmedLabel = label.trim();
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(trimmedRepo)) {
      setCustomError('Use HuggingFace format: owner/model-repo');
      return;
    }
    if (!trimmedLabel) {
      setCustomError('Enter a display label for this model.');
      return;
    }
    setAddingCustom(true);
    try {
      await onAddCustomModel({
        hfRepo: trimmedRepo,
        label: trimmedLabel,
        runtime,
        approxMb: Math.max(10, Number.parseInt(approxMb, 10) || 250),
        languages: languages.trim() || 'English',
      });
      setHfRepo('');
      setLabel('');
      setApproxMb('250');
      setLanguages('English');
      setCustomOpen(false);
    } catch (err) {
      setCustomError(err instanceof Error ? err.message : 'Could not add custom model.');
    } finally {
      setAddingCustom(false);
    }
  };

  return (
    <div>
      <SettingRow
        label="Active Model"
        description="Used for all dictations. Switches instantaneously."
      >
        <CustomSelect
          value={selectedModelValue}
          options={activeSelectOptions}
          disabled={installedModels.length === 0}
          placeholder="Download a model below"
          minWidth={220}
          ariaLabel="Active Model"
          onChange={(modelId) => {
            if (modelId) void onUpdatePrefs({ selectedModelId: modelId });
          }}
        />
      </SettingRow>

      <SettingRow
        label="Hardware Acceleration"
        description={
          models.gpuAvailable
            ? 'Select execution backend for local inference.'
            : 'No compatible CUDA, DirectML, or CoreML GPU runtime detected — running on multi-threaded CPU.'
        }
      >
        <SegmentedControl
          value={!models.gpuAvailable && prefs.computeDevice === 'gpu' ? 'auto' : prefs.computeDevice}
          options={[
            {
              value: 'auto',
              label: 'Auto',
              title: 'Uses GPU acceleration when available and falls back automatically to multi-threaded CPU.',
            },
            {
              value: 'gpu',
              label: 'GPU',
              disabled: !models.gpuAvailable,
              title: models.gpuAvailable
                ? 'Prefer local GPU acceleration (CUDA / DirectML / CoreML).'
                : 'GPU acceleration is unavailable: no compatible CUDA, DirectML, or CoreML GPU runtime was detected on this machine.',
            },
            {
              value: 'cpu',
              label: 'CPU',
              title: 'Always run local speech inference on multi-threaded CPU.',
            },
          ]}
          ariaLabel="Hardware Acceleration"
          onChange={(computeDevice) => void onUpdatePrefs({ computeDevice })}
        />
        <span
          title="Active local inference runtime currently in use"
          className="cv-mono shrink-0 rounded-[5px] px-2 py-1 text-center whitespace-nowrap"
          style={{
            minWidth: '116px',
            fontSize: '10.5px',
            backgroundColor: 'var(--cv-bg-elevated)',
            border: '1px solid var(--cv-border-default)',
            color: 'var(--cv-text-secondary)',
          }}
        >
          {models.activeBackend}
        </span>
      </SettingRow>

      <div
        style={{
          padding: '12px 0 4px 0',
          fontSize: '11px',
          fontWeight: 500,
          letterSpacing: '0.06em',
          color: 'var(--cv-text-muted)',
        }}
      >
        AVAILABLE MODELS
      </div>

      <div>
        {models.models.map((model) => {
          const progress = downloads[model.id];
          const errMsg = downloadErrors[model.id];
          const isActive = model.installed && prefs.selectedModelId === model.id;
          const isConfirmingDelete = confirmDeleteId === model.id;
          const isRecommended = model.id === 'parakeet-tdt-0.6b-int8';
          const primaryDownload = isRecommended && !model.installed;

          return (
            <div
              key={model.id}
              style={{
                padding: '10px 0',
                borderBottom: '1px solid var(--cv-border-subtle)',
              }}
            >
              {/* Line 1: Model title + Recommended badge (left), Size MB (right) */}
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span
                    className="truncate"
                    style={{
                      fontSize: '12.5px',
                      fontWeight: 500,
                      color: 'var(--cv-text-primary)',
                    }}
                  >
                    {model.label}
                  </span>
                  {isRecommended ? (
                    <span
                      className="shrink-0 rounded-[4px] px-1.5 py-[1px]"
                      style={{
                        fontSize: '10px',
                        fontWeight: 500,
                        backgroundColor: 'rgba(16, 185, 129, 0.12)',
                        border: '1px solid rgba(16, 185, 129, 0.25)',
                        color: '#34d399',
                      }}
                    >
                      Recommended
                    </span>
                  ) : null}
                </div>

                <span
                  className="cv-mono shrink-0 text-right"
                  style={{ fontSize: '11px', color: 'var(--cv-text-muted)' }}
                >
                  {model.approxMb} MB
                </span>
              </div>

              {/* Line 2: Compact metadata line (languages, quantization, speed/accuracy dots) */}
              <div className="mt-1 flex items-center gap-2 whitespace-nowrap">
                <span
                  className="rounded-[4px] px-1.5 py-[1px]"
                  style={{
                    fontSize: '10px',
                    lineHeight: 1.3,
                    backgroundColor: 'var(--cv-bg-elevated)',
                    border: '1px solid var(--cv-border-subtle)',
                    color: 'var(--cv-text-secondary)',
                  }}
                >
                  {model.languages}
                </span>
                {model.quantization ? (
                  <span
                    className="cv-mono rounded-[4px] px-1.5 py-[1px]"
                    style={{
                      fontSize: '10px',
                      lineHeight: 1.3,
                      backgroundColor: 'var(--cv-bg-elevated)',
                      border: '1px solid var(--cv-border-subtle)',
                      color: 'var(--cv-text-muted)',
                    }}
                  >
                    {model.quantization.toUpperCase()}
                  </span>
                ) : null}
                <span style={{ fontSize: '10px', color: 'var(--cv-border-strong)' }}>·</span>
                <RatingDots label="Spd" rating={model.speedRating} />
                <RatingDots label="Acc" rating={model.accuracyRating} />
              </div>

              {/* Line 3: Description / progress bar (left) + action buttons (right) */}
              <div className="mt-1.5 flex items-center justify-between gap-3">
                {progress ? (
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <div
                      className="h-[4px] flex-1 overflow-hidden rounded-full"
                      style={{ backgroundColor: '#27272a' }}
                    >
                      <div
                        className="h-full rounded-full transition-[width] duration-150"
                        style={{
                          width: `${Math.max(2, progress.percent)}%`,
                          backgroundColor: '#f4f4f5',
                        }}
                      />
                    </div>
                    <span
                      className="cv-mono shrink-0"
                      style={{ fontSize: '11px', color: 'var(--cv-text-secondary)' }}
                    >
                      {progress.percent}% · {formatMb(progress.loadedBytes)} /{' '}
                      {progress.totalBytes > 0 ? formatMb(progress.totalBytes) : model.approxMb} MB
                    </span>
                  </div>
                ) : (
                  <div className="min-w-0 flex-1">
                    <div
                      style={{
                        fontSize: '11.5px',
                        lineHeight: 1.4,
                        color: 'var(--cv-text-secondary)',
                      }}
                    >
                      {model.description}
                    </div>
                    {errMsg ? (
                      <div
                        className="mt-0.5"
                        style={{ fontSize: '11px', color: 'var(--cv-status-warning)' }}
                      >
                        {errMsg}
                      </div>
                    ) : null}
                  </div>
                )}

                <div className="flex shrink-0 items-center gap-1.5">
                  {progress ? (
                    <button
                      type="button"
                      onClick={() => void onCancelDownload(model.id)}
                      className="cursor-pointer rounded-[5px] px-2.5 py-1 transition-colors hover:bg-[#222226] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
                      style={{
                        fontSize: '11.5px',
                        fontWeight: 500,
                        backgroundColor: 'var(--cv-bg-elevated)',
                        border: '1px solid var(--cv-border-default)',
                        color: 'var(--cv-text-secondary)',
                      }}
                    >
                      Cancel
                    </button>
                  ) : model.installed ? (
                    <>
                      {isActive ? (
                        <span
                          className="inline-flex items-center gap-1.5 rounded-[5px] px-2 py-1"
                          style={{
                            fontSize: '11px',
                            fontWeight: 500,
                            backgroundColor: 'rgba(16, 185, 129, 0.1)',
                            border: '1px solid rgba(16, 185, 129, 0.22)',
                            color: '#34d399',
                          }}
                        >
                          <span
                            className="inline-block h-1.5 w-1.5 rounded-full"
                            style={{ backgroundColor: 'var(--cv-status-ready)' }}
                          />
                          Active
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void onUpdatePrefs({ selectedModelId: model.id })}
                          className="cursor-pointer rounded-[5px] px-2.5 py-1 transition-colors hover:bg-[#222226] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
                          style={{
                            fontSize: '11.5px',
                            fontWeight: 500,
                            backgroundColor: 'var(--cv-bg-elevated)',
                            border: '1px solid var(--cv-border-default)',
                            color: 'var(--cv-text-primary)',
                          }}
                        >
                          Use
                        </button>
                      )}

                      {isConfirmingDelete ? (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteId(null);
                              void onDeleteModel(model.id);
                            }}
                            className="cursor-pointer rounded-[5px] px-2 py-1 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
                            style={{
                              fontSize: '11px',
                              fontWeight: 500,
                              backgroundColor: 'rgba(239, 68, 68, 0.16)',
                              border: '1px solid rgba(239, 68, 68, 0.35)',
                              color: '#fca5a5',
                            }}
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="cursor-pointer rounded-[5px] px-2 py-1 transition-colors hover:bg-[#222226] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
                            style={{
                              fontSize: '11px',
                              color: 'var(--cv-text-secondary)',
                              border: '1px solid var(--cv-border-subtle)',
                            }}
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(model.id)}
                          className="cursor-pointer rounded-[5px] px-2 py-1 transition-colors hover:bg-[#222226] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
                          style={{
                            fontSize: '11.5px',
                            color: 'var(--cv-text-muted)',
                          }}
                        >
                          Remove
                        </button>
                      )}
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void onDownloadModel(model.id)}
                      className="cursor-pointer rounded-[5px] px-2.5 py-1 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
                      style={
                        primaryDownload
                          ? {
                              fontSize: '11.5px',
                              fontWeight: 500,
                              backgroundColor: 'var(--cv-cta-bg)',
                              color: 'var(--cv-cta-fg)',
                            }
                          : {
                              fontSize: '11.5px',
                              fontWeight: 500,
                              backgroundColor: 'var(--cv-bg-elevated)',
                              border: '1px solid var(--cv-border-default)',
                              color: 'var(--cv-text-primary)',
                            }
                      }
                    >
                      Download
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Footer row */}
      <div
        className="flex items-center justify-between gap-3"
        style={{ padding: '12px 0' }}
      >
        <div
          className="min-w-0 flex-1 truncate"
          title={models.modelsDir}
          style={{ fontSize: '11px', color: 'var(--cv-text-muted)' }}
        >
          Models folder: <span className="cv-mono">{models.modelsDir || 'Default app cache'}</span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => void onOpenModelsDir()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-[6px] px-2.5 py-1 transition-colors hover:bg-[#222226] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
            style={{
              fontSize: '11.5px',
              fontWeight: 500,
              backgroundColor: 'var(--cv-bg-elevated)',
              border: '1px solid var(--cv-border-default)',
              color: 'var(--cv-text-secondary)',
            }}
          >
            <FolderOpen size={12} strokeWidth={1.75} />
            Open Folder
          </button>

          <button
            type="button"
            onClick={() => {
              setCustomError(null);
              setCustomOpen((prev) => !prev);
            }}
            className="inline-flex cursor-pointer items-center gap-1 rounded-[6px] px-2.5 py-1 transition-colors hover:bg-[#222226] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
            style={{
              fontSize: '11.5px',
              fontWeight: 500,
              backgroundColor: customOpen ? 'var(--cv-bg-control-hover)' : 'var(--cv-bg-elevated)',
              border: '1px solid var(--cv-border-default)',
              color: 'var(--cv-text-primary)',
            }}
          >
            <Plus size={12} strokeWidth={1.75} />
            Add Custom Model
          </button>
        </div>
      </div>

      {customOpen ? (
        <form
          onSubmit={(e) => void handleCustomSubmit(e)}
          className="space-y-2.5 pt-2.5"
          style={{ borderTop: '1px solid var(--cv-border-subtle)' }}
        >
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label
                className="mb-1 block"
                style={{ fontSize: '11px', color: 'var(--cv-text-secondary)' }}
              >
                HuggingFace Repo
              </label>
              <input
                type="text"
                value={hfRepo}
                onChange={(e) => setHfRepo(e.target.value)}
                placeholder="onnx-community/whisper-medium.en"
                className="cv-mono w-full rounded-[6px] px-2.5 py-1.5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
                style={{
                  fontSize: '11.5px',
                  backgroundColor: 'var(--cv-bg-elevated)',
                  border: '1px solid var(--cv-border-default)',
                  color: 'var(--cv-text-primary)',
                }}
              />
            </div>

            <div>
              <label
                className="mb-1 block"
                style={{ fontSize: '11px', color: 'var(--cv-text-secondary)' }}
              >
                Display Label
              </label>
              <input
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Whisper Medium (English)"
                className="w-full rounded-[6px] px-2.5 py-1.5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
                style={{
                  fontSize: '11.5px',
                  backgroundColor: 'var(--cv-bg-elevated)',
                  border: '1px solid var(--cv-border-default)',
                  color: 'var(--cv-text-primary)',
                }}
              />
            </div>
          </div>

          <div className="flex items-end gap-2">
            <div>
              <label
                className="mb-1 block"
                style={{ fontSize: '11px', color: 'var(--cv-text-secondary)' }}
              >
                Runtime
              </label>
              <CustomSelect
                value={runtime}
                options={RUNTIME_OPTIONS}
                minWidth={155}
                ariaLabel="Custom Model Runtime"
                onChange={setRuntime}
              />
            </div>

            <div className="w-24">
              <label
                className="mb-1 block"
                style={{ fontSize: '11px', color: 'var(--cv-text-secondary)' }}
              >
                Size (MB)
              </label>
              <input
                type="number"
                min={10}
                value={approxMb}
                onChange={(e) => setApproxMb(e.target.value)}
                className="cv-mono h-[30px] w-full rounded-[6px] px-2.5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
                style={{
                  fontSize: '11.5px',
                  backgroundColor: 'var(--cv-bg-elevated)',
                  border: '1px solid var(--cv-border-default)',
                  color: 'var(--cv-text-primary)',
                }}
              />
            </div>

            <div className="flex-1">
              <label
                className="mb-1 block"
                style={{ fontSize: '11px', color: 'var(--cv-text-secondary)' }}
              >
                Languages
              </label>
              <input
                type="text"
                value={languages}
                onChange={(e) => setLanguages(e.target.value)}
                placeholder="English"
                className="h-[30px] w-full rounded-[6px] px-2.5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
                style={{
                  fontSize: '11.5px',
                  backgroundColor: 'var(--cv-bg-elevated)',
                  border: '1px solid var(--cv-border-default)',
                  color: 'var(--cv-text-primary)',
                }}
              />
            </div>

            <button
              type="submit"
              disabled={addingCustom}
              className="h-[30px] cursor-pointer rounded-[6px] px-3 font-medium transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
              style={{
                fontSize: '12px',
                backgroundColor: 'var(--cv-cta-bg)',
                color: 'var(--cv-cta-fg)',
              }}
            >
              {addingCustom ? 'Adding…' : 'Add'}
            </button>
          </div>

          {customError ? (
            <div style={{ fontSize: '11px', color: 'var(--cv-status-warning)' }}>{customError}</div>
          ) : null}
        </form>
      ) : null}
    </div>
  );
}
