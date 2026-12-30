// Update check and in-app installer against this fork's GitHub releases.
//
// The builds are unsigned, so the installer is delivered inside the app: the
// check compares the running version with the latest published release, reads
// the published SHA-256 checksums from the release notes, and hands the
// matching installer (dmg on macOS, exe on Windows) to the native updater.
// The native side downloads, verifies the checksum, installs and restarts.

import { isTauri, tauriInvoke } from '../ipc/endpoint';
import { openExternal } from './external';

export const UPDATES_REPO = 'GambleGuy/NetworkAudio';
export const LATEST_RELEASE_API = `https://api.github.com/repos/${UPDATES_REPO}/releases/latest`;
export const RELEASES_URL = `https://github.com/${UPDATES_REPO}/releases`;

export interface ReleaseAsset {
  name: string;
  url: string;
  sha256: string | null;
}

export interface LatestRelease {
  version: string;
  htmlUrl: string;
  assets: ReleaseAsset[];
  notes: string[];
}

export type UpdateResult =
  | { kind: 'upToDate'; version: string }
  | {
      kind: 'available';
      version: string;
      url: string;
      sha256: string | null;
      releaseUrl: string;
      notes: string[];
    };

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

/** Read the `| `file` | bytes | `sha256` |` table from the release notes. */
export function releaseChecksums(body: unknown): Map<string, string> {
  const checksums = new Map<string, string>();
  if (typeof body !== 'string') return checksums;
  for (const line of body.split(/\r?\n/)) {
    const match = /^\|\s*`([^`]+)`\s*\|\s*\d+\s*\|\s*`([0-9a-fA-F]{64})`\s*\|$/.exec(line.trim());
    if (!match) continue;
    checksums.set(match[1].toLowerCase(), match[2].toLowerCase());
  }
  return checksums;
}

/** Short changelog lines from the release body (GitHub's "What's Changed"). */
export function releaseNotes(body: unknown): string[] {
  if (typeof body !== 'string') return [];
  const lines = body.split(/\r?\n/);
  const start = lines.findIndex((line) => /^##\s+what'?s changed\s*$/i.test(line.trim()));
  if (start < 0) return [];
  const notes: string[] = [];
  for (const raw of lines.slice(start + 1)) {
    const line = raw.trim();
    if (!line) {
      if (notes.length) break;
      continue;
    }
    if (line.startsWith('#')) break;
    const item = /^[*-]\s+(.+)$/.exec(line);
    if (!item) continue;
    const text = item[1]
      .replace(/\s+by\s+@\S+\s+in\s+https?:\/\/\S+/i, '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .trim();
    if (!text) continue;
    notes.push(text.length > 200 ? `${text.slice(0, 197)}…` : text);
    if (notes.length >= 8) break;
  }
  return notes;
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
  const checksums = releaseChecksums(record.body);
  const assets: ReleaseAsset[] = [];
  if (Array.isArray(record.assets)) {
    for (const item of record.assets) {
      if (!item || typeof item !== 'object') continue;
      const asset = item as Record<string, unknown>;
      const name = typeof asset.name === 'string' ? asset.name : '';
      const url = typeof asset.browser_download_url === 'string' ? asset.browser_download_url : '';
      if (name && /^https:\/\//.test(url)) {
        assets.push({ name, url, sha256: checksums.get(name.toLowerCase()) ?? null });
      }
    }
  }
  return { version, htmlUrl, assets, notes: releaseNotes(record.body) };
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
    sha256: asset ? asset.sha256 : null,
    releaseUrl: release.htmlUrl,
    notes: release.notes,
  };
}

/**
 * Install an available update inside the app. In the native shell the Rust
 * updater downloads and verifies the asset, installs it and restarts the app.
 * Browser mode (and releases without a published checksum) opens the download.
 */
export async function installUpdate(
  result: Extract<UpdateResult, { kind: 'available' }>,
): Promise<'installing' | 'opened'> {
  if (!isTauri() || !result.sha256) {
    await openExternal(result.url);
    return 'opened';
  }
  await tauriInvoke('install_update', {
    url: result.url,
    version: result.version,
    sha256: result.sha256,
  });
  return 'installing';
}
