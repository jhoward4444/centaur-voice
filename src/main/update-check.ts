// ============================================================
// MODULE: main/update-check
// Purpose: Looks for a newer published release once a day. Never downloads or installs anything.
// ============================================================

const LATEST_RELEASE_API = 'https://api.github.com/repos/jhoward4444/centaur-voice/releases/latest';
/** Fixed here rather than taken from the response, so a reply can never choose what gets opened. */
export const RELEASES_PAGE = 'https://github.com/jhoward4444/centaur-voice/releases/latest';

const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 15_000;

function parseVersion(text: unknown): [number, number, number] | null {
  const match = typeof text === 'string' ? /^v?(\d+)\.(\d+)\.(\d+)$/.exec(text.trim()) : null;
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

/** The newer version as `1.2.3`, or null when `latest` is not newer or not a plain version. */
export function newerVersion(latest: unknown, current: string): string | null {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  if (!a || !b) return null;
  const difference = a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
  return difference > 0 ? a.join('.') : null;
}

type FetchLike = (url: string, init: RequestInit) => Promise<Pick<Response, 'ok' | 'json'>>;

export class UpdateChecker {
  private available: string | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly currentVersion: string,
    private readonly fetchFn: FetchLike,
    private readonly onChange: () => void,
  ) {}

  getAvailable(): string | null {
    return this.available;
  }

  setEnabled(enabled: boolean): void {
    if (enabled === (this.timer !== null)) return;
    if (enabled) {
      this.timer = setInterval(() => void this.check(), CHECK_EVERY_MS);
      void this.check();
      return;
    }
    clearInterval(this.timer!);
    this.timer = null;
    this.setAvailable(null);
  }

  /** Being offline is normal for this app, so failures are silent and the next check tries again. */
  async check(): Promise<void> {
    try {
      const res = await this.fetchFn(LATEST_RELEASE_API, {
        headers: { Accept: 'application/vnd.github+json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) return;
      const release = (await res.json()) as { tag_name?: unknown };
      if (this.timer) this.setAvailable(newerVersion(release.tag_name, this.currentVersion));
    } catch {
      // Offline or blocked.
    }
  }

  private setAvailable(version: string | null): void {
    if (version === this.available) return;
    this.available = version;
    this.onChange();
  }
}
