import { describe, expect, it } from 'vitest';
import { candidateType, summarise, verdictFor, type PeerInfo } from './ice-diagnosis';

function peer(over: Partial<PeerInfo> = {}): PeerInfo {
  return { state: 'failed', localTypes: [], remoteTypes: [], ...over };
}

describe('candidateType', () => {
  it('reads the type out of a candidate line', () => {
    expect(candidateType('candidate:1 1 udp 2113937151 192.168.1.6 54321 typ host')).toBe('host');
    expect(candidateType('candidate:2 1 udp 1677729535 1.2.3.4 54321 typ srflx raddr 0.0.0.0')).toBe(
      'srflx',
    );
    expect(candidateType('candidate:3 1 udp 41885439 5.6.7.8 60000 typ relay raddr 1.2.3.4')).toBe(
      'relay',
    );
  });

  it('returns nothing for an empty or malformed line', () => {
    expect(candidateType(undefined)).toBeUndefined();
    expect(candidateType('')).toBeUndefined();
    expect(candidateType('garbage')).toBeUndefined();
  });
});

describe('verdictFor', () => {
  it('reports a live connection', () => {
    expect(verdictFor(peer({ state: 'connected' }))).toBe('connected');
  });

  it('does not judge a connection still in progress', () => {
    expect(verdictFor(peer({ state: 'connecting' }))).toBe('pending');
  });

  it('blames the app when no candidate ever arrived from the other side', () => {
    // The distinction that matters: a relay cannot fix broken signalling.
    expect(verdictFor(peer({ localTypes: ['host', 'srflx'], remoteTypes: [] }))).toBe('signalling');
  });

  it('blames STUN when no public address was gathered', () => {
    expect(verdictFor(peer({ localTypes: ['host'], remoteTypes: ['host'] }))).toBe('stun-blocked');
  });

  it('calls for TURN only when both sides exchanged candidates and still failed', () => {
    expect(verdictFor(peer({ localTypes: ['host', 'srflx'], remoteTypes: ['srflx'] }))).toBe(
      'needs-turn',
    );
  });
});

describe('summarise', () => {
  it('says nothing when everyone is connected or still trying', () => {
    expect(summarise([peer({ state: 'connected' }), peer({ state: 'connecting' })])).toBeNull();
    expect(summarise([])).toBeNull();
  });

  it('reports an app bug ahead of any network cause', () => {
    // If even one peer never exchanged candidates, buying TURN is premature.
    const text = summarise([
      peer({ localTypes: ['srflx'], remoteTypes: [] }),
      peer({ localTypes: ['srflx'], remoteTypes: ['srflx'] }),
    ]);
    expect(text).toMatch(/lỗi ứng dụng/i);
    expect(text).toMatch(/TURN sẽ không giúp/i);
  });

  it('reports blocked STUN when that is the worst cause', () => {
    expect(summarise([peer({ localTypes: ['host'], remoteTypes: ['host'] })])).toMatch(/STUN/);
  });

  it('asks for TURN when candidates were exchanged but nothing connected', () => {
    expect(summarise([peer({ localTypes: ['srflx'], remoteTypes: ['srflx'] })])).toMatch(
      /NAT đối xứng/,
    );
  });

  it('tells the host to switch TURN on when none is configured', () => {
    const text = summarise([peer({ localTypes: ['srflx'], remoteTypes: ['srflx'] })], 'none');
    expect(text).toMatch(/chủ phòng chưa bật/i);
  });

  it('points at the server log when a relay is configured but still failing', () => {
    // A different problem with a different fix, which "Cần TURN" alone hid.
    const text = summarise([peer({ localTypes: ['srflx'], remoteTypes: ['srflx'] })], 'cloudflare');
    expect(text).toMatch(/TURN đã bật \(cloudflare\)/i);
    expect(text).toMatch(/log server/i);
    expect(text).not.toMatch(/chưa bật/i);
  });
});
