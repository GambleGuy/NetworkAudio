import { describe, expect, it } from 'vitest';
import { autoStartEnabled, autoStartTargets } from './autoStreamStart';
import type { AppState } from '../state/store';
import type { PeerState } from '../ipc/types';

function peer(fp: string, over: Partial<PeerState> = {}): PeerState {
  return { fingerprint: fp, name: fp, online: true, ...over } as PeerState;
}

function state(over: Partial<AppState> = {}): AppState {
  return {
    settings: { removeVirtual: false, mode: 'a' },
    daemonSettings: { mode: 'a', effective_mode: 'a' },
    peers: [peer('aa')],
    sessions: [],
    ...over,
  } as AppState;
}

describe('autoStartTargets', () => {
  it('stays off unless the daemon setting is on', () => {
    const s = state();
    expect(autoStartEnabled(s, 'spk')).toBe(false);
    expect(autoStartTargets(s, 'spk')).toEqual([]);
    expect(autoStartTargets(s, 'mic')).toEqual([]);
  });

  it('selects only the enabled stream and only online peers with that direction', () => {
    const s = state({
      daemonSettings: {
        mode: 'a', effective_mode: 'a',
        auto_start_speaker_stream: true, auto_start_microphone_stream: false,
      },
      peers: [
        peer('aa'),
        peer('bb', { online: false }),
        peer('cc', { peer_default_output: false }),
      ],
    });
    expect(autoStartTargets(s, 'spk').map((p) => p.fingerprint)).toEqual(['aa']);
    expect(autoStartTargets(s, 'mic')).toEqual([]);
  });

  it('does not reopen a stream that is already active', () => {
    const s = state({
      daemonSettings: {
        mode: 'a', effective_mode: 'a',
        auto_start_speaker_stream: true, auto_start_microphone_stream: true,
      },
      sessions: [
        { id: 1, peer_fingerprint: 'aa', kind: 'spk', dir: 'send' },
        { id: 2, peer_fingerprint: 'aa', kind: 'mic', dir: 'send' },
      ] as AppState['sessions'],
    });
    expect(autoStartTargets(s, 'spk')).toEqual([]);
    // mic/send is the peer using this machine's mic, not our mic stream.
    expect(autoStartTargets(s, 'mic').map((p) => p.fingerprint)).toEqual(['aa']);
  });

  it('does nothing outside Mode A', () => {
    const s = state({
      daemonSettings: {
        mode: 'share', effective_mode: 'share',
        auto_start_speaker_stream: true, auto_start_microphone_stream: true,
      },
    });
    expect(autoStartTargets(s, 'spk')).toEqual([]);
    expect(autoStartTargets(s, 'mic')).toEqual([]);
  });
});
