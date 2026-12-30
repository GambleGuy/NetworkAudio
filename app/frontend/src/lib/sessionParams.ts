// session.open params for the two Mode A streams. Shared by the peer-card
// toggles (views/Peers.tsx) and auto-start on launch (state/connection.ts) so
// both paths open the same stream with the same per-peer preferences.

import type { AppState } from '../state/store';
import { bridgeTargets } from './bridge';
import { backendParam, normalizeSource, SOURCE_SYSAUDIO } from './sysaudio';
import { toast } from '../components/Toasts';
import { t } from '../i18n';

// Local access to the peer microphone. `monitor` and `bridge` are two outputs
// of the same mic path; both read the saved preference.
export function micParams(s: AppState, fp: string): Record<string, unknown> {
  const p: Record<string, unknown> = { peer: fp, kind: 'mic', monitor: !!s.monitorPref[fp] };
  const b = s.bridgePref[fp];
  // Only attach bridge when the card is selected AND still writable. Empty or
  // missing devices are refused by the daemon, so they must not be sent.
  if (b) {
    if (bridgeTargets(s.daemon).some((c) => c.name === b)) p.bridge = b;
    else toast(t('peers.bridgeUnavailable', { name: b }), 'warn');
  }
  return p;
}

// Sending local audio to the peer speakers. Default source is system audio.
// Backend is only sent when one was chosen; absent means daemon "auto".
export function spkParams(s: AppState, fp: string): Record<string, unknown> {
  const source = normalizeSource(s.spkSourcePref[fp]);
  const p: Record<string, unknown> = { peer: fp, kind: 'spk', source, volume_sync: true };
  if (source === SOURCE_SYSAUDIO) {
    const b = backendParam(s.spkBackendPref[fp]);
    if (b) p.backend = b;
  }
  return p;
}
