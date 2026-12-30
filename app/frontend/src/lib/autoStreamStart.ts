// Which streams should open automatically when the App starts, and how a
// failure is classified for retry and for the card's visible reason.
//
// Both switches are Mode A options (the same streams as the peer-card toggles
// "Peer speakers" and "Peer mic"). A target is an online peer that supports the
// direction and does not already have that stream. Only an explicit switch on
// the daemon enables it; an older daemon without the fields reads as off.

import type { AppState } from '../state/store';
import type { PeerState } from '../ipc/types';
import { effectiveMode, peerAudioDirectionAvailable } from '../state/mode';

export type AutoStreamKind = 'mic' | 'spk';

/** Short waits before each automatic retry, in order. Three retries total. */
export const AUTO_START_RETRY_DELAYS_MS = [3000, 6000, 12000];

export type AutoStartReason = 'permission' | 'peerOffline' | 'mode' | 'source' | 'unknown';

export interface AutoStartFailure {
  reason: AutoStartReason;
  retry: boolean;
}

export function autoStartEnabled(s: AppState, kind: AutoStreamKind): boolean {
  const ds = s?.daemonSettings;
  if (!ds) return false;
  return kind === 'spk' ? !!ds.auto_start_speaker_stream : !!ds.auto_start_microphone_stream;
}

export function hasActiveStream(s: AppState, fp: string, kind: AutoStreamKind): boolean {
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
    && !hasActiveStream(s, p.fingerprint, kind));
}

/**
 * Turn a session.open error message into a user-facing reason and a retry
 * decision. Permission and configuration problems will not fix themselves, so
 * they stop at once; an unreachable peer or an unknown transient error gets the
 * short retry ladder. The daemon's text is matched loosely on purpose: the raw
 * diagnostic stays out of the UI because it may be in another language.
 */
export function classifyAutoStartError(message: string): AutoStartFailure {
  const m = message || '';
  if (/permission|consent|denied|not authori[sz]ed|not granted|screen recording|system audio recording/i.test(m)) {
    return { reason: 'permission', retry: false };
  }
  if (/share mode|mode b|mode_b|plan §13|three modes|switch to mode|switch to share|not in force/i.test(m)) {
    return { reason: 'mode', retry: false };
  }
  if (/sysaudio|system audio|backend|bridge|no default output|no capturable display|capture|unknown source|source layout|not available|no implementation/i.test(m)) {
    return { reason: 'source', retry: false };
  }
  if (/not connected|no live connection|offline|timeout|timed out|closed|connection|refused the media attach|unreachable|dial|handshake|inbound-only/i.test(m)) {
    return { reason: 'peerOffline', retry: true };
  }
  return { reason: 'unknown', retry: true };
}
