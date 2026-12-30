import { describe, expect, it } from 'vitest';
import { activeStreamRefs, decodeLastStreams } from './lastStreams';

describe('activeStreamRefs', () => {
  it('keeps only our own speaker/send and mic/recv streams, once each', () => {
    expect(activeStreamRefs([
      { peer_fingerprint: 'aa', kind: 'spk', dir: 'send' },
      { peer_fingerprint: 'aa', kind: 'spk', dir: 'send' },
      { peer_fingerprint: 'aa', kind: 'mic', dir: 'recv' },
      { peer_fingerprint: 'aa', kind: 'mic', dir: 'send' },
      { peer_fingerprint: 'bb', kind: 'spk', dir: 'recv' },
      { peer_fingerprint: '', kind: 'spk', dir: 'send' },
    ])).toEqual([
      { peer: 'aa', kind: 'spk' },
      { peer: 'aa', kind: 'mic' },
    ]);
    expect(activeStreamRefs(null)).toEqual([]);
  });
});

describe('decodeLastStreams', () => {
  it('drops malformed and unknown entries', () => {
    expect(decodeLastStreams(JSON.stringify([
      { peer: 'aa', kind: 'spk' },
      { peer: 'aa', kind: 'spk' },
      { peer: 'bb', kind: 'other' },
      { peer: '', kind: 'mic' },
      null,
    ]))).toEqual([{ peer: 'aa', kind: 'spk' }]);
    expect(decodeLastStreams('{not json')).toEqual([]);
    expect(decodeLastStreams(null)).toEqual([]);
  });
});
