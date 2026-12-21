import { describe, expect, it } from 'vitest';
import {
  checkForUpdate, isNewerVersion, LATEST_RELEASE_API, parseRelease, parseVersion, platformAsset,
} from './updates';

const release = {
  tag_name: 'v1.0.4',
  html_url: 'https://github.com/GambleGuy/NetworkAudio/releases/tag/v1.0.4',
  assets: [
    { name: 'NetworkAudio-1.0.4.dmg', browser_download_url: 'https://example.test/NetworkAudio-1.0.4.dmg' },
    { name: 'NetworkAudio_1.0.4_x64-setup.exe', browser_download_url: 'https://example.test/NetworkAudio_1.0.4_x64-setup.exe' },
  ],
};

function fakeFetch(body: unknown, status = 200): typeof fetch {
  return (async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  })) as unknown as typeof fetch;
}

describe('version comparison', () => {
  it('parses tags with or without v and suffix', () => {
    expect(parseVersion('v1.0.3')).toEqual([1, 0, 3]);
    expect(parseVersion('1.2')).toEqual([1, 2, 0]);
    expect(parseVersion('nope')).toBeNull();
  });

  it('detects only strictly newer versions', () => {
    expect(isNewerVersion('1.0.4', '1.0.3')).toBe(true);
    expect(isNewerVersion('v1.1.0', '1.0.9')).toBe(true);
    expect(isNewerVersion('1.0.3', '1.0.3')).toBe(false);
    expect(isNewerVersion('1.0.2', '1.0.3')).toBe(false);
    expect(isNewerVersion('bad', '1.0.3')).toBe(false);
  });
});

describe('release payload', () => {
  it('reads tag, page and assets', () => {
    const parsed = parseRelease(release);
    expect(parsed?.version).toBe('1.0.4');
    expect(parsed?.assets).toHaveLength(2);
  });

  it('rejects a payload without a usable tag', () => {
    expect(parseRelease({})).toBeNull();
    expect(parseRelease({ tag_name: 'nightly' })).toBeNull();
  });

  it('picks the installer for the platform', () => {
    const parsed = parseRelease(release)!;
    expect(platformAsset(parsed.assets, true)?.name).toBe('NetworkAudio-1.0.4.dmg');
    expect(platformAsset(parsed.assets, false)?.name).toBe('NetworkAudio_1.0.4_x64-setup.exe');
    expect(platformAsset([], true)).toBeNull();
  });
});

describe('checkForUpdate', () => {
  it('reports an available update with the platform asset', async () => {
    const result = await checkForUpdate('1.0.3', { fetchImpl: fakeFetch(release), mac: true });
    expect(result).toEqual({
      kind: 'available',
      version: '1.0.4',
      url: 'https://example.test/NetworkAudio-1.0.4.dmg',
      releaseUrl: release.html_url,
    });
    expect(LATEST_RELEASE_API).toContain('GambleGuy/NetworkAudio');
  });

  it('falls back to the release page when there is no matching asset', async () => {
    const result = await checkForUpdate('1.0.3', {
      fetchImpl: fakeFetch({ ...release, assets: [] }),
      mac: true,
    });
    expect(result).toMatchObject({ kind: 'available', url: release.html_url });
  });

  it('reports up to date for the same or an older release', async () => {
    const result = await checkForUpdate('1.0.4', { fetchImpl: fakeFetch(release), mac: true });
    expect(result).toEqual({ kind: 'upToDate', version: '1.0.4' });
  });

  it('fails on HTTP errors, unknown current versions and bad payloads', async () => {
    await expect(checkForUpdate(null, { fetchImpl: fakeFetch(release) })).rejects.toThrow();
    await expect(checkForUpdate('1.0.3', { fetchImpl: fakeFetch({}, 500) })).rejects.toThrow();
    await expect(checkForUpdate('1.0.3', { fetchImpl: fakeFetch({}, 200) })).rejects.toThrow();
  });
});
