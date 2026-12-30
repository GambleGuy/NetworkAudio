import { describe, expect, it } from 'vitest';
import { classifyAutoStartError } from './autoStreamStart';

describe('classifyAutoStartError', () => {
  it('stops retrying when permission is missing', () => {
    expect(classifyAutoStartError('needs screen recording consent: denied')).toEqual({
      reason: 'permission', retry: false,
    });
  });

  it('does not retry an unavailable source or device', () => {
    expect(classifyAutoStartError("sysaudio backend 'mac-sck' is not available: unsupported OS"))
      .toMatchObject({ reason: 'source', retry: false });
    // A backend note that names missing consent is a permission problem.
    expect(classifyAutoStartError("sysaudio backend 'mac-catap' is not available: no consent"))
      .toMatchObject({ reason: 'permission', retry: false });
    expect(classifyAutoStartError('open bridge device \'X\': not found'))
      .toMatchObject({ reason: 'source', retry: false });
  });

  it('does not retry a wrong-mode refusal', () => {
    expect(classifyAutoStartError('share mode: this machine shares its own audio devices'))
      .toMatchObject({ reason: 'mode', retry: false });
  });

  it('retries when the peer is unreachable', () => {
    expect(classifyAutoStartError('no live connection to abcd')).toEqual({
      reason: 'peerOffline', retry: true,
    });
    expect(classifyAutoStartError('timed out waiting for first control frame'))
      .toMatchObject({ reason: 'peerOffline', retry: true });
  });

  it('retries when the reason is unknown', () => {
    expect(classifyAutoStartError('something unexpected')).toEqual({
      reason: 'unknown', retry: true,
    });
  });
});
