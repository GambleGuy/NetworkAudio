// Update check against this fork's GitHub releases.
//
// The builds are unsigned, so there is no silent in-place update: the check
// compares the running version with the latest published release and offers
// the matching installer (dmg on macOS, exe on Windows) for download.

export const UPDATES_REPO = 'GambleGuy/NetworkAudio';
export const LATEST_RELEASE_API = `https://api.github.com/repos/${UPDATES_REPO}/releases/latest`;
export const RELEASES_URL = `https://github.com/${UPDATES_REPO}/releases`;

export interface ReleaseAsset {
  name: string;
  url: string;
}

export interface LatestRelease {
  version: string;
  htmlUrl: string;
  assets: ReleaseAsset[];
}

export type UpdateResult =
  | { kind: 'upToDate'; version: string }
  | { kind: 'available'; version: string; url: string; releaseUrl: string };

/** Numeric major.minor.patch, ignoring a leading `v` and any suffix. */
export function parseVersion(raw: string): [number, number, number] | null {
  const match = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/i.exec(raw.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2] ?? 0), Number(match[3] ?? 0)];
}

export function isNewerVersion(latest: string, current: string): boolean {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

export function parseRelease(payload: unknown): LatestRelease | null {
  if (!payload || typeof payload !== 'object') return null;
  const record = payload as Record<string, unknown>;
  const tag = typeof record.tag_name === 'string' ? record.tag_name.trim() : '';
  const version = tag.replace(/^v/i, '');
  if (!version || !parseVersion(version)) return null;
  const htmlUrl =
    typeof record.html_url === 'string' && /^https:\/\//.test(record.html_url)
      ? record.html_url
      : RELEASES_URL;
  const assets: ReleaseAsset[] = [];
  if (Array.isArray(record.assets)) {
    for (const item of record.assets) {
      if (!item || typeof item !== 'object') continue;
      const asset = item as Record<string, unknown>;
      const name = typeof asset.name === 'string' ? asset.name : '';
      const url = typeof asset.browser_download_url === 'string' ? asset.browser_download_url : '';
      if (name && /^https:\/\//.test(url)) assets.push({ name, url });
    }
  }
  return { version, htmlUrl, assets };
}

export function platformAsset(assets: ReleaseAsset[], mac: boolean): ReleaseAsset | null {
  const suffix = mac ? '.dmg' : '.exe';
  return assets.find((asset) => asset.name.toLowerCase().endsWith(suffix)) ?? null;
}

function detectMac(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /mac/i.test(navigator.platform || '') || /Macintosh/i.test(navigator.userAgent || '');
}

export async function checkForUpdate(
  current: string | null,
  opts: { fetchImpl?: typeof fetch; mac?: boolean } = {},
): Promise<UpdateResult> {
  if (!current) throw new Error('current version is unknown');
  const fetchImpl = opts.fetchImpl ?? fetch;
  const res = await fetchImpl(LATEST_RELEASE_API, {
    headers: { accept: 'application/vnd.github+json' },
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`release check failed with HTTP ${res.status}`);
  const release = parseRelease(await res.json());
  if (!release) throw new Error('unexpected release payload');
  if (!isNewerVersion(release.version, current)) {
    return { kind: 'upToDate', version: release.version };
  }
  const asset = platformAsset(release.assets, opts.mac ?? detectMac());
  return {
    kind: 'available',
    version: release.version,
    url: asset ? asset.url : release.htmlUrl,
    releaseUrl: release.htmlUrl,
  };
}
