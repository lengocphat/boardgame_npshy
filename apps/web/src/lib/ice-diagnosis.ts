export type PeerState = 'connecting' | 'connected' | 'failed';

export interface PeerInfo {
  state: PeerState;
  /** ICE candidate types this device gathered: host, srflx, relay. */
  localTypes: string[];
  /** Candidate types received from the other player. */
  remoteTypes: string[];
  /** The pair actually in use once connected, e.g. "srflx → srflx". */
  selected?: string;
}

/** `candidate:... typ srflx ...` — the one field worth reading from the SDP. */
export function candidateType(candidate: string | undefined): string | undefined {
  return candidate?.match(/ typ (\w+)/)?.[1];
}

export type Verdict = 'connected' | 'signalling' | 'stun-blocked' | 'needs-turn' | 'pending';

/** Which relay the server handed out, from GET /api/ice. */
export type TurnProvider = 'cloudflare' | 'self-hosted' | 'none';

/**
 * Turns what a peer connection gathered into a cause, instead of guessing.
 *
 * The distinction that matters is between a network problem and a bug in this
 * app: if no candidate ever arrived from the other side, signalling failed and
 * a TURN server would change nothing. Only once both sides have exchanged
 * candidates, and this device has a public (`srflx`) address it still cannot
 * use, is a relay actually the answer.
 */
export function verdictFor(info: PeerInfo): Verdict {
  if (info.state === 'connected') return 'connected';
  if (info.state === 'connecting') return 'pending';
  if (info.remoteTypes.length === 0) return 'signalling';
  if (!info.localTypes.includes('srflx') && !info.localTypes.includes('relay')) {
    return 'stun-blocked';
  }
  return 'needs-turn';
}

export const VERDICT_TEXT: Record<Verdict, string> = {
  connected: 'đã kết nối',
  pending: 'đang kết nối…',
  signalling: 'không nhận được tín hiệu từ máy kia — lỗi ứng dụng, không phải mạng',
  'stun-blocked': 'không lấy được địa chỉ công khai — STUN bị chặn',
  'needs-turn': 'có địa chỉ công khai nhưng không bắt tay được — cần TURN',
};

/**
 * The one line to act on.
 *
 * Whether a relay was even configured changes the advice completely: without
 * one the host has something to switch on, with one the relay itself is
 * failing and the server log is the next place to look. "Cần TURN" alone left
 * both cases looking identical.
 */
export function summarise(infos: PeerInfo[], provider: TurnProvider = 'none'): string | null {
  const verdicts = infos.map(verdictFor);
  if (verdicts.length === 0 || verdicts.every((v) => v === 'connected' || v === 'pending')) {
    return null;
  }
  if (verdicts.some((v) => v === 'signalling')) {
    return 'Tín hiệu không tới được máy kia. Đây là lỗi ứng dụng — TURN sẽ không giúp gì.';
  }

  const cause = verdicts.some((v) => v === 'stun-blocked')
    ? 'Mạng chặn STUN nên không lấy được địa chỉ công khai.'
    : 'Hai máy có địa chỉ công khai nhưng không nối thẳng được (NAT đối xứng).';

  return provider === 'none'
    ? `${cause} Cần TURN — chủ phòng chưa bật, xem docs/DEPLOYMENT.md.`
    : `${cause} TURN đã bật (${provider}) nhưng không dùng được — xem log server.`;
}
