import { describe, expect, it } from 'vitest';
import {
  decodeModeAPrefs, emptyModeAPrefs, encodeModeAPrefs, MODE_A_PREFS_KEY,
} from './modeAPrefs';

describe('Mode A preference persistence', () => {
  it('uses a dedicated storage key', () => {
    expect(MODE_A_PREFS_KEY).toBe('audiohub.ui.modeAPrefs');
  });

  it('round-trips the per-peer maps, including the monitor preference', () => {
    const prefs = {
      monitorPref: { fp1: true, fp2: false },
      bridgePref: { fp1: 'CABLE Input', fp2: '' },
      spkSourcePref: { fp1: 'sysaudio', fp2: 'mic' },
      spkBackendPref: { fp1: 'process_loopback', fp2: '' },
    };
    expect(decodeModeAPrefs(encodeModeAPrefs(prefs))).toEqual(prefs);
  });

  it('is empty for absent or corrupt storage', () => {
    expect(decodeModeAPrefs(null)).toEqual(emptyModeAPrefs());
    expect(decodeModeAPrefs('not json')).toEqual(emptyModeAPrefs());
    expect(decodeModeAPrefs('[]')).toEqual(emptyModeAPrefs());
    expect(decodeModeAPrefs('"text"')).toEqual(emptyModeAPrefs());
  });

  it('drops wrong-typed values and empty fingerprint keys', () => {
    const raw = JSON.stringify({
      monitorPref: { fp: true, bad: 'true', '': true },
      bridgePref: { fp: 'CABLE Input', bad: 7, '': 'x' },
      spkSourcePref: { fp: null },
      spkBackendPref: { fp: 'process_loopback', extra: ['nope'] },
    });
    expect(decodeModeAPrefs(raw)).toEqual({
      monitorPref: { fp: true },
      bridgePref: { fp: 'CABLE Input' },
      spkSourcePref: {},
      spkBackendPref: { fp: 'process_loopback' },
    });
  });

  it('fills missing maps with empty objects', () => {
    expect(decodeModeAPrefs(JSON.stringify({ bridgePref: { fp: 'CABLE Input' } }))).toEqual({
      monitorPref: {},
      bridgePref: { fp: 'CABLE Input' },
      spkSourcePref: {},
      spkBackendPref: {},
    });
  });
});
