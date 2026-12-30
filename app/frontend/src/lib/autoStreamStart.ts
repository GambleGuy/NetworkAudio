// Which streams should open automatically when the App starts.
//
// Both switches are Mode A options (the same streams as the peer-card toggles
// "Peer speakers" and "Peer mic"). A target is an online peer that supports the
// direction and does not already have that stream. Only an explicit switch on
// the daemon enables it; an older daemon without the fields reads as off.

import type { AppState } from '../state/store';
import type { PeerState } from '../ipc/types';
import { effectiveMode, peerAudioDirectionAvailable } from '../state/mode';

export type AutoStreamKind = 'mic' | 'spk';

export function autoStartEnabled(s: AppState, kind: AutoStreamKind): boolean {
  const ds = s?.daemonSettings;
  if (!ds) return false;
  return kind === 'spk' ? !!ds.auto_start_speaker_stream : !!ds.auto_start_microphone_stream;
}

function hasActiveSession(s: AppState, fp: string, kind: AutoStreamKind): boolean {
  const dir = kind === 'mic' ? 'recv' : 'send';
  return s.sessions.some((x) => x.peer_fingerprint === fp && x.kind === kind && x.dir === dir);
}

export function autoStartTargets(s: AppState, kind: AutoStreamKind): PeerState[] {
  // The connection layer can call this while the store is only partly seeded.
  if (!s || !s.settings || !s.daemonSettings) return [];
  if (effectiveMode(s) !== 'a' || !autoStartEnabled(s, kind)) return [];
  const dir = kind === 'spk' ? 'out' : 'in';
  return s.peers.filter((p) =>
    !!p && p.online
    && peerAudioDirectionAvailable(p, dir)
    && !hasActiveSession(s, p.fingerprint, kind));
}
