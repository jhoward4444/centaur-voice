// ============================================================
// MODULE: worker/asr-worker
// Purpose: Standalone ASR inference & model management worker (`utilityProcess`).
// Imports ZERO `'electron'` modules so Vitest can test `handleWorkerMessage`
// directly in Node via `setVoiceTestRunner`.
// ============================================================

import fs from 'node:fs';
import { register as registerModuleHook } from 'node:module';
import path from 'node:path';

// Intercept the unused 'sharp' image-processing dependency imported eagerly by
// @huggingface/transformers so Whisper & Moonshine run cleanly in packaged apps
// without shipping 20MB+ of per-arch native image binaries.
try {
  registerModuleHook(
    `data:text/javascript,${encodeURIComponent(
      `export async function resolve(specifier, context, nextResolve) {
        if (specifier === 'sharp') {
          return {
            shortCircuit: true,
            url: 'data:text/javascript,export default function sharp(){throw new Error("Image processing is unused in Centaur Voice");}',
          };
        }
        return nextResolve(specifier, context);
      }`,
    )}`,
  );
} catch {
  // Ignore if running in an environment where module hooks are unavailable.
}
import type {
  AddCustomModelInput,
  AsrWorkerEvent,
  AsrWorkerInitPayload,
  AsrWorkerRequest,
  AsrWorkerResponse,
  AsrWorkerSmokeCheckResult,
} from '../shared/ipc-channels.js';
import type {
  VoiceComputeDevice,
  VoiceModelDef,
  VoiceModelId,
  VoiceModelsSnapshot,
  VoiceTranscribeParams,
} from '../shared/voice-types.js';
import {
  disposeCachedVoiceModel,
  getVoiceComputeStatus,
  loadPipeline,
  restartVoiceEngine,
  setVoiceComputeDevice,
  transcribeVoiceAudio,
} from '../engine/voice-engine.js';
import {
  configureVoiceModelsPaths,
  deleteCachedVoiceModel,
  downloadVoiceModelWithProgress,
  findVoiceModelDir,
  getVoiceModelCatalog,
  listVoiceModelsStatus,
  voiceModelsRoot,
} from '../engine/voice-models.js';

interface ParentPortLike {
  on(event: 'message', listener: (ev: { data: unknown }) => void): void;
  postMessage(message: unknown): void;
}

const HF_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export interface ActiveDownloadEntry {
  controller: AbortController;
  promise: Promise<void>;
}

export interface WorkerRuntimeState {
  activeModelId: VoiceModelId;
  customCatalogPath: string | null;
  activeDownloads: Map<VoiceModelId, ActiveDownloadEntry>;
}

function createInitialState(): WorkerRuntimeState {
  return {
    activeModelId: 'parakeet-unified-en-0.6b',
    customCatalogPath: null,
    activeDownloads: new Map(),
  };
}

const defaultState = createInitialState();

async function buildModelsSnapshot(activeModelId: VoiceModelId): Promise<VoiceModelsSnapshot> {
  const models = listVoiceModelsStatus();
  const installedCount = models.filter((m) => m.installed).length;
  const compute = await getVoiceComputeStatus();
  return {
    models,
    modelsDir: voiceModelsRoot(),
    installedCount,
    hasAnyInstalledModel: installedCount > 0,
    activeModelId,
    computeDevice: compute.computeDevice,
    activeBackend: compute.activeBackend,
    gpuAvailable: compute.gpuAvailable,
  };
}

function deriveUniqueModelId(hfRepo: string, existingIds: Set<string>): string {
  const base = hfRepo
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const sanitized = !base || base === '.' || base === '..' ? 'custom-model' : base;
  if (!existingIds.has(sanitized)) return sanitized;
  let suffix = 2;
  while (existingIds.has(`${sanitized}-${suffix}`)) {
    suffix += 1;
  }
  return `${sanitized}-${suffix}`;
}

function addCustomModelEntry(input: AddCustomModelInput, state: WorkerRuntimeState): VoiceModelDef {
  const hfRepo = typeof input?.hfRepo === 'string' ? input.hfRepo.trim() : '';
  if (!HF_REPO_RE.test(hfRepo)) {
    throw new Error('Invalid HuggingFace repo ID. Expected format "owner/model-name".');
  }
  const [owner, repo] = hfRepo.split('/');
  if (!owner || !repo || owner === '.' || owner === '..' || repo === '.' || repo === '..') {
    throw new Error('Invalid HuggingFace repo ID segments.');
  }
  const label = typeof input?.label === 'string' ? input.label.trim() : '';
  if (!label) {
    throw new Error('Model label is required.');
  }
  const runtime = input.runtime === 'onnx' || input.runtime === 'transformers' ? input.runtime : null;
  if (!runtime) {
    throw new Error('Model runtime must be "onnx" or "transformers".');
  }

  const catalog = getVoiceModelCatalog();
  const existingIds = new Set(catalog.map((m) => String(m.id)));
  const id = deriveUniqueModelId(hfRepo, existingIds);
  if (id === '.' || id === '..' || id.includes('/') || id.includes('\\')) {
    throw new Error('Generated model ID is invalid.');
  }

  const shortLabel =
    typeof input.shortLabel === 'string' && input.shortLabel.trim()
      ? input.shortLabel.trim()
      : label.length > 24
        ? `${label.slice(0, 22).trim()}…`
        : label;

  const newDef: VoiceModelDef = {
    id,
    hfRepo,
    label,
    shortLabel,
    description:
      typeof input.description === 'string' && input.description.trim()
        ? input.description.trim()
        : `Custom ${runtime === 'onnx' ? 'ONNX' : 'Transformers.js'} model (${hfRepo}).`,
    approxMb:
      typeof input.approxMb === 'number' && Number.isFinite(input.approxMb) && input.approxMb > 0
        ? Math.round(input.approxMb)
        : 250,
    languages:
      typeof input.languages === 'string' && input.languages.trim() ? input.languages.trim() : 'Multilingual',
    speedRating: 3,
    accuracyRating: 3,
    quantization: 'int8',
    runtime,
  };

  const targetPath = state.customCatalogPath ?? path.join(voiceModelsRoot(), 'custom-models.json');
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });

  let existingCustom: VoiceModelDef[] = [];
  try {
    if (fs.existsSync(targetPath)) {
      const parsed = JSON.parse(fs.readFileSync(targetPath, 'utf8')) as unknown;
      if (Array.isArray(parsed)) {
        existingCustom = parsed.filter(
          (m): m is VoiceModelDef => Boolean(m && typeof m === 'object' && typeof (m as VoiceModelDef).id === 'string'),
        );
      }
    }
  } catch {
    existingCustom = [];
  }

  const updated = [...existingCustom.filter((m) => m.id !== newDef.id), newDef];
  const tmpPath = `${targetPath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(updated, null, 2), 'utf8');
  fs.renameSync(tmpPath, targetPath);

  return newDef;
}

export function createWorkerHandler(
  emitEvent?: (ev: AsrWorkerEvent) => void,
  state: WorkerRuntimeState = createInitialState(),
) {
  return async function handleMessage(req: AsrWorkerRequest): Promise<AsrWorkerResponse> {
    try {
      switch (req.type) {
        case 'init': {
          const payload = (req.payload ?? {}) as AsrWorkerInitPayload;
          if (payload.modelsDir || payload.customCatalogPath) {
            configureVoiceModelsPaths({
              modelsDir: payload.modelsDir,
              customCatalogPath: payload.customCatalogPath,
            });
          }
          if (payload.customCatalogPath) {
            state.customCatalogPath = payload.customCatalogPath;
          }
          if (payload.computeDevice) {
            setVoiceComputeDevice(payload.computeDevice);
          }
          if (payload.activeModelId) {
            state.activeModelId = payload.activeModelId;
          }
          const snapshot = await buildModelsSnapshot(state.activeModelId);
          return { id: req.id, ok: true, data: snapshot };
        }

        case 'get-models-snapshot': {
          const payload = (req.payload ?? {}) as { activeModelId?: VoiceModelId };
          if (payload.activeModelId) {
            state.activeModelId = payload.activeModelId;
          }
          const snapshot = await buildModelsSnapshot(state.activeModelId);
          return { id: req.id, ok: true, data: snapshot };
        }

        case 'transcribe': {
          const params = req.payload as VoiceTranscribeParams;
          if (!params || typeof params.audioPcm16Base64 !== 'string') {
            throw new Error('Invalid transcribe payload');
          }
          state.activeModelId = params.modelId;
          const result = await transcribeVoiceAudio(params);
          return { id: req.id, ok: true, data: result };
        }

        case 'warmup-model': {
          const payload = (req.payload ?? {}) as { modelId?: VoiceModelId; computeDevice?: VoiceComputeDevice };
          if (payload.modelId) {
            state.activeModelId = payload.modelId;
            if (findVoiceModelDir(payload.modelId)) {
              await loadPipeline(payload.modelId, payload.computeDevice);
            }
          }
          const snapshot = await buildModelsSnapshot(state.activeModelId);
          return { id: req.id, ok: true, data: snapshot };
        }

        case 'set-compute-device': {
          const payload = (req.payload ?? {}) as { computeDevice: VoiceComputeDevice; activeModelId?: VoiceModelId };
          if (payload.activeModelId) {
            state.activeModelId = payload.activeModelId;
          }
          await restartVoiceEngine(state.activeModelId, payload.computeDevice);
          const snapshot = await buildModelsSnapshot(state.activeModelId);
          return { id: req.id, ok: true, data: snapshot };
        }

        case 'download-model': {
          const payload = (req.payload ?? {}) as { modelId: VoiceModelId };
          const modelId = payload.modelId;
          if (!modelId) throw new Error('modelId is required');
          const existing = state.activeDownloads.get(modelId);
          if (existing) {
            if (existing.controller.signal.aborted) {
              await existing.promise.catch(() => {});
            } else {
              throw new Error(`Download already in progress for ${modelId}`);
            }
          }
          const controller = new AbortController();
          const promise = downloadVoiceModelWithProgress(
            modelId,
            (progress) => {
              emitEvent?.({ type: 'download-progress', payload: progress });
            },
            { signal: controller.signal },
          );
          state.activeDownloads.set(modelId, { controller, promise });
          try {
            await promise;
          } finally {
            if (state.activeDownloads.get(modelId)?.controller === controller) {
              state.activeDownloads.delete(modelId);
            }
          }
          const snapshot = await buildModelsSnapshot(state.activeModelId);
          return { id: req.id, ok: true, data: snapshot };
        }

        case 'cancel-download': {
          const payload = (req.payload ?? {}) as { modelId: VoiceModelId };
          const entry = state.activeDownloads.get(payload.modelId);
          if (entry) {
            entry.controller.abort();
          }
          return { id: req.id, ok: true, data: { cancelled: Boolean(entry) } };
        }

        case 'delete-model': {
          const payload = (req.payload ?? {}) as { modelId: VoiceModelId };
          if (!payload.modelId) throw new Error('modelId is required');
          await disposeCachedVoiceModel(payload.modelId);
          deleteCachedVoiceModel(payload.modelId);
          const snapshot = await buildModelsSnapshot(state.activeModelId);
          return { id: req.id, ok: true, data: snapshot };
        }

        case 'add-custom-model': {
          const input = req.payload as AddCustomModelInput;
          addCustomModelEntry(input, state);
          const snapshot = await buildModelsSnapshot(state.activeModelId);
          return { id: req.id, ok: true, data: snapshot };
        }

        case 'smoke-check': {
          const ort = (await import('onnxruntime-node')) as Record<string, unknown>;
          const transformers = (await import('@huggingface/transformers')) as Record<string, unknown>;
          const result: AsrWorkerSmokeCheckResult = {
            onnxruntime: Boolean(ort && (ort.InferenceSession || ort.default)),
            transformers: Boolean(transformers && (transformers.pipeline || transformers.env)),
          };
          if (!result.onnxruntime || !result.transformers) {
            throw new Error(`Native ASR modules failed smoke check: ${JSON.stringify(result)}`);
          }
          return { id: req.id, ok: true, data: result };
        }

        case 'dispose': {
          for (const entry of state.activeDownloads.values()) {
            entry.controller.abort();
          }
          state.activeDownloads.clear();
          await disposeCachedVoiceModel();
          return { id: req.id, ok: true, data: { disposed: true } };
        }

        default:
          return {
            id: req.id,
            ok: false,
            error: `Unknown ASR worker request type: ${String((req as { type?: unknown }).type)}`,
          };
      }
    } catch (err) {
      return {
        id: req.id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  };
}

export async function handleWorkerMessage(
  req: AsrWorkerRequest,
  emitEvent?: (ev: AsrWorkerEvent) => void,
): Promise<AsrWorkerResponse> {
  const handler = createWorkerHandler(emitEvent, defaultState);
  return handler(req);
}

const parentPort = (process as unknown as { parentPort?: ParentPortLike }).parentPort;
if (parentPort) {
  const emitEvent = (ev: AsrWorkerEvent) => {
    parentPort.postMessage(ev);
  };
  const handler = createWorkerHandler(emitEvent, defaultState);
  parentPort.on('message', (event) => {
    const req = event?.data as AsrWorkerRequest | undefined;
    if (!req || typeof req.id !== 'string' || typeof req.type !== 'string') return;
    void handler(req).then((res) => {
      parentPort.postMessage(res);
    });
  });
}
