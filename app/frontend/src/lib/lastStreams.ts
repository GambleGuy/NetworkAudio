// Snapshot of the Mode A streams that were active at the last quit, used by the
// opt-in "restore streams on launch" setting. localStorage is hand-editable,
// so only known kinds and non-empty peer fingerprints are accepted.

export const LAST_STREAMS_KEY = 'audiohub.ui.lastStreams';

export type StreamKind = 'spk' | 'mic';

export interface StreamRef {
  peer: string;
  kind: StreamKind;
}

function dedupe(refs: StreamRef[]): StreamRef[] {
  const seen = new Set<string>();
  return refs.filter((ref) => {
    const key = `${ref.peer}:${ref.kind}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Our own streams only: spk/send (to peer speakers) and mic/recv (from peer mic). */
export function activeStreamRefs(sessions: unknown): StreamRef[] {
  if (!Array.isArray(sessions)) return [];
  const refs: StreamRef[] = [];
  for (const item of sessions as { peer_fingerprint?: unknown; kind?: unknown; dir?: unknown }[]) {
    if (!item || typeof item.peer_fingerprint !== 'string' || !item.peer_fingerprint) continue;
    if (item.kind === 'spk' && item.dir === 'send') refs.push({ peer: item.peer_fingerprint, kind: 'spk' });
    if (item.kind === 'mic' && item.dir === 'recv') refs.push({ peer: item.peer_fingerprint, kind: 'mic' });
  }
  return dedupe(refs);
}

export function decodeLastStreams(raw: string | null): StreamRef[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const refs: StreamRef[] = [];
    for (const item of parsed) {
      const rec = item as { peer?: unknown; kind?: unknown } | null;
      if (rec && typeof rec.peer === 'string' && rec.peer && (rec.kind === 'spk' || rec.kind === 'mic')) {
        refs.push({ peer: rec.peer, kind: rec.kind });
      }
    }
    return dedupe(refs);
  } catch {
    return [];
  }
}

export function loadLastStreams(): StreamRef[] {
  try {
    return decodeLastStreams(localStorage.getItem(LAST_STREAMS_KEY));
  } catch {
    return [];
  }
}

export function saveLastStreams(refs: StreamRef[]): void {
  try {
    localStorage.setItem(LAST_STREAMS_KEY, JSON.stringify(refs));
  } catch { /* ignore */ }
}
