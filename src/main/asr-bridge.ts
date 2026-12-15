// ============================================================
// MODULE: main/asr-bridge
// Purpose: Manages the Electron `utilityProcess` ASR Worker lifecycle,
// request-response RPC correlation, and download progress event forwarding.
// ============================================================

import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { utilityProcess, type UtilityProcess } from 'electron';
import type {
  AddCustomModelInput,
  AsrWorkerEvent,
  AsrWorkerInitPayload,
  AsrWorkerRequest,
  AsrWorkerRequestType,
  AsrWorkerResponse,
  AsrWorkerSmokeCheckResult,
} from '../shared/ipc-channels.js';
import type {
  VoiceComputeDevice,
  VoiceModelDownloadProgress,
  VoiceModelId,
  VoiceModelsSnapshot,
  VoiceTranscribeParams,
  VoiceTranscribeResult,
} from '../shared/voice-types.js';

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout> | null;
}

export class AsrBridge {
  private child: UtilityProcess | null = null;
  private pending = new Map<string, PendingRequest>();
  private progressListeners = new Set<(progress: VoiceModelDownloadProgress) => void>();
  private initPayload: AsrWorkerInitPayload = {};
  private disposed = false;

  private getWorkerPath(): string {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    return path.resolve(dir, '../worker/asr-worker.mjs');
  }

  private ensureProcess(): UtilityProcess {
    if (this.child) return this.child;
    if (this.disposed) {
      throw new Error('ASR worker bridge has been disposed');
    }

    const workerPath = this.getWorkerPath();
    const child = utilityProcess.fork(workerPath, [], {
      serviceName: 'centaur-voice-asr',
    });

    child.on('message', (raw: unknown) => {
      if (!raw || typeof raw !== 'object') return;
      if ('id' in raw && typeof (raw as AsrWorkerResponse).id === 'string') {
        const res = raw as AsrWorkerResponse;
        const entry = this.pending.get(res.id);
        if (!entry) return;
        this.pending.delete(res.id);
        if (entry.timer) clearTimeout(entry.timer);
        if (res.ok) {
          entry.resolve(res.data);
        } else {
          entry.reject(new Error(res.error || 'ASR worker error'));
        }
        return;
      }

      if ('type' in raw && (raw as AsrWorkerEvent).type === 'download-progress') {
        const ev = raw as AsrWorkerEvent;
        for (const cb of this.progressListeners) {
          try {
            cb(ev.payload);
          } catch {
            // Ignore listener errors
          }
        }
      }
    });

    child.on('exit', (code) => {
      if (this.child === child) {
        this.child = null;
      }
      const err = new Error(`ASR worker exited unexpectedly (code ${code})`);
      for (const [id, entry] of this.pending.entries()) {
        if (entry.timer) clearTimeout(entry.timer);
        entry.reject(err);
        this.pending.delete(id);
      }
    });

    this.child = child;
    return child;
  }

  private request<T>(type: AsrWorkerRequestType, payload?: unknown, timeoutMs = 120_000): Promise<T> {
    const child = this.ensureProcess();
    const id = crypto.randomUUID();
    const msg: AsrWorkerRequest = { id, type, payload };

    return new Promise<T>((resolve, reject) => {
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              this.pending.delete(id);
              reject(new Error(`ASR worker request "${type}" timed out after ${timeoutMs}ms`));
            }, timeoutMs)
          : null;

      this.pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
        timer,
      });

      child.postMessage(msg);
    });
  }

  onDownloadProgress(cb: (progress: VoiceModelDownloadProgress) => void): () => void {
    this.progressListeners.add(cb);
    return () => {
      this.progressListeners.delete(cb);
    };
  }

  async init(payload: AsrWorkerInitPayload = {}): Promise<VoiceModelsSnapshot> {
    this.initPayload = { ...payload };
    return this.request<VoiceModelsSnapshot>('init', this.initPayload, 30_000);
  }

  async getModelsSnapshot(activeModelId?: VoiceModelId): Promise<VoiceModelsSnapshot> {
    return this.request<VoiceModelsSnapshot>('get-models-snapshot', { activeModelId }, 15_000);
  }

  async transcribe(params: VoiceTranscribeParams): Promise<VoiceTranscribeResult> {
    return this.request<VoiceTranscribeResult>('transcribe', params, 180_000);
  }

  async warmupModel(modelId: VoiceModelId, computeDevice?: VoiceComputeDevice): Promise<VoiceModelsSnapshot> {
    return this.request<VoiceModelsSnapshot>('warmup-model', { modelId, computeDevice }, 120_000);
  }

  async setComputeDevice(
    computeDevice: VoiceComputeDevice,
    activeModelId?: VoiceModelId,
  ): Promise<VoiceModelsSnapshot> {
    return this.request<VoiceModelsSnapshot>('set-compute-device', { computeDevice, activeModelId }, 120_000);
  }

  async downloadModel(modelId: VoiceModelId): Promise<VoiceModelsSnapshot> {
    // Downloads of large models (820 MB) can take several minutes; disable RPC timeout.
    return this.request<VoiceModelsSnapshot>('download-model', { modelId }, 0);
  }

  async cancelDownload(modelId: VoiceModelId): Promise<void> {
    await this.request<{ cancelled: boolean }>('cancel-download', { modelId }, 10_000);
  }

  async deleteModel(modelId: VoiceModelId): Promise<VoiceModelsSnapshot> {
    return this.request<VoiceModelsSnapshot>('delete-model', { modelId }, 30_000);
  }

  async addCustomModel(input: AddCustomModelInput): Promise<VoiceModelsSnapshot> {
    return this.request<VoiceModelsSnapshot>('add-custom-model', input, 15_000);
  }

  async smokeCheck(): Promise<AsrWorkerSmokeCheckResult> {
    return this.request<AsrWorkerSmokeCheckResult>('smoke-check', undefined, 30_000);
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    const child = this.child;
    if (!child) return;
    try {
      await Promise.race([
        this.request('dispose', undefined, 1500),
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ]);
    } catch {
      // Ignore dispose errors on shutdown
    }
    try {
      child.kill();
    } catch {
      // Ignore kill errors
    }
    this.child = null;
  }
}
