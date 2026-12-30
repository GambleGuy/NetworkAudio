// Per-peer Mode A choices (capture source, audio-bridge target, capture
// backend) persisted in localStorage. Before this they lived only in the
// running store and were gone after every app restart, so the bridge and
// source had to be selected again after each launch.
//
// Decoding is deliberately defensive: localStorage is hand-editable and may
// hold a value written by an older build. Anything that is not a plain
// string-to-string map is dropped instead of being trusted.

export interface ModeAPrefs {
  monitorPref: Record<string, boolean>;
  bridgePref: Record<string, string>;
  spkSourcePref: Record<string, string>;
  spkBackendPref: Record<string, string>;
}

export const MODE_A_PREFS_KEY = 'audiohub.ui.modeAPrefs';

function stringMap(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (key && typeof entry === 'string') out[key] = entry;
  }
  return out;
}

function boolMap(value: unknown): Record<string, boolean> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<string, boolean> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (key && typeof entry === 'boolean') out[key] = entry;
  }
  return out;
}

export function emptyModeAPrefs(): ModeAPrefs {
  return { monitorPref: {}, bridgePref: {}, spkSourcePref: {}, spkBackendPref: {} };
}

export function decodeModeAPrefs(raw: string | null): ModeAPrefs {
  if (!raw) return emptyModeAPrefs();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return emptyModeAPrefs();
    }
    const record = parsed as Record<string, unknown>;
    return {
      monitorPref: boolMap(record.monitorPref),
      bridgePref: stringMap(record.bridgePref),
      spkSourcePref: stringMap(record.spkSourcePref),
      spkBackendPref: stringMap(record.spkBackendPref),
    };
  } catch {
    return emptyModeAPrefs();
  }
}

export function encodeModeAPrefs(prefs: ModeAPrefs): string {
  return JSON.stringify({
    monitorPref: prefs.monitorPref,
    bridgePref: prefs.bridgePref,
    spkSourcePref: prefs.spkSourcePref,
    spkBackendPref: prefs.spkBackendPref,
  });
}
