// ============================================================
// MODULE: main/platform/win32-audio
// Purpose: Mutes the default Windows speakers through Core Audio COM calls via `koffi` (<1ms).
// ============================================================
// Why COM and not the mute media key: the key only toggles, so it would unmute someone already muted.

import { createRequire } from 'node:module';

const CLSCTX_ALL = 23;
const COINIT_APARTMENTTHREADED = 2;
const RENDER = 0;
const MULTIMEDIA = 1;

// Positions in each interface's method table, after the three IUnknown methods.
const RELEASE = 2;
const GET_DEFAULT_AUDIO_ENDPOINT = 4;
const ACTIVATE = 3;
const SET_MUTE = 14;
const GET_MUTE = 15;

/** A COM GUID stores its first three groups little-endian. */
function guid(text: string): Buffer {
  const bytes = Buffer.from(text.replace(/-/g, ''), 'hex');
  bytes.subarray(0, 4).reverse();
  bytes.subarray(4, 6).reverse();
  bytes.subarray(6, 8).reverse();
  return bytes;
}

const CLSID_DEVICE_ENUMERATOR = guid('BCDE0395-E52F-467C-8E3D-C4579291692E');
const IID_DEVICE_ENUMERATOR = guid('A95664D2-9614-4F35-A746-DE8DB63617E6');
const IID_ENDPOINT_VOLUME = guid('5CDF2C82-841E-4546-9722-0CF74078229A');

export interface SpeakerMute {
  isMuted(): boolean;
  setMuted(muted: boolean): void;
  release(): void;
}

type OpenSpeakers = () => SpeakerMute;
let cachedOpen: OpenSpeakers | null = null;

function loadBindings(): OpenSpeakers {
  const koffi = createRequire(import.meta.url)('koffi') as typeof import('koffi');
  const ole32 = koffi.load('ole32.dll');
  const coInitialize = ole32.func('int32 __stdcall CoInitializeEx(void *reserved, uint32 flags)');
  const coCreate = ole32.func(
    'int32 __stdcall CoCreateInstance(const uint8_t *clsid, void *outer, uint32 ctx, const uint8_t *iid, _Out_ void **out)',
  );
  const releaseProto = koffi.proto('uint32 __stdcall ComRelease(void *self)');
  const endpointProto = koffi.proto(
    'int32 __stdcall GetDefaultAudioEndpoint(void *self, int flow, int role, _Out_ void **out)',
  );
  const activateProto = koffi.proto(
    'int32 __stdcall DeviceActivate(void *self, const uint8_t *iid, uint32 ctx, void *params, _Out_ void **out)',
  );
  const setMuteProto = koffi.proto('int32 __stdcall VolumeSetMute(void *self, int muted, void *context)');
  const getMuteProto = koffi.proto('int32 __stdcall VolumeGetMute(void *self, _Out_ int *muted)');

  const call = (self: unknown, index: number, proto: typeof releaseProto, ...args: unknown[]): number => {
    const method = koffi.decode(koffi.decode(self, 'void *'), index * koffi.sizeof('void *'), 'void *');
    return Number(koffi.call(method, proto, self, ...args));
  };
  const check = (hr: number, step: string): void => {
    if (hr < 0) throw new Error(`${step} failed (0x${(hr >>> 0).toString(16)})`);
  };

  // Electron has usually done this already, so a "changed mode" result is fine.
  coInitialize(null, COINIT_APARTMENTTHREADED);

  return () => {
    const enumerator: unknown[] = [null];
    const device: unknown[] = [null];
    const volume: unknown[] = [null];
    try {
      check(coCreate(CLSID_DEVICE_ENUMERATOR, null, CLSCTX_ALL, IID_DEVICE_ENUMERATOR, enumerator), 'CoCreateInstance');
      check(
        call(enumerator[0], GET_DEFAULT_AUDIO_ENDPOINT, endpointProto, RENDER, MULTIMEDIA, device),
        'GetDefaultAudioEndpoint',
      );
      check(call(device[0], ACTIVATE, activateProto, IID_ENDPOINT_VOLUME, CLSCTX_ALL, null, volume), 'Activate');
    } finally {
      if (device[0]) call(device[0], RELEASE, releaseProto);
      if (enumerator[0]) call(enumerator[0], RELEASE, releaseProto);
    }
    const self = volume[0];
    return {
      isMuted() {
        const out = [0];
        check(call(self, GET_MUTE, getMuteProto, out), 'GetMute');
        return out[0] !== 0;
      },
      setMuted(muted) {
        check(call(self, SET_MUTE, setMuteProto, muted ? 1 : 0, null), 'SetMute');
      },
      release() {
        call(self, RELEASE, releaseProto);
      },
    };
  };
}

/** Opens the current default speakers. Throws when the computer has no output device. */
export function openDefaultSpeakers(): SpeakerMute {
  cachedOpen ??= loadBindings();
  return cachedOpen();
}
