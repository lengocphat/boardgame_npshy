'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { VoiceSignal } from '@party/shared';
import { apiGet, ask, getSocket } from '@/lib/socket';
import { candidateType, type PeerInfo, type PeerState, type TurnProvider } from '@/lib/ice-diagnosis';

/**
 * Peer-to-peer voice chat over a full mesh.
 *
 * Every player connects directly to every other, so audio never touches the
 * server — it only relays offers, answers and ICE candidates. A mesh costs each
 * player (n-1) upstreams, which is fine for the 3–8 people a party game seats
 * and would not be beyond that; an SFU would be the answer for bigger rooms.
 *
 * Requires a secure context: browsers refuse microphone access over plain HTTP,
 * except on localhost.
 */

/**
 * Fetched from the server, not compiled in: TURN credentials are short-lived
 * and must not sit in a public bundle. Falls back to public STUN so a failed
 * fetch degrades to "works on most networks" rather than no voice at all.
 */
const FALLBACK_ICE: RTCIceServer[] = [
  { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] },
];

async function fetchIceServers(): Promise<{ servers: RTCIceServer[]; provider: TurnProvider }> {
  try {
    const body = await apiGet<{ iceServers: RTCIceServer[]; provider?: TurnProvider }>('/api/ice');
    return {
      servers: body.iceServers.length > 0 ? body.iceServers : FALLBACK_ICE,
      provider: body.provider ?? 'none',
    };
  } catch {
    return { servers: FALLBACK_ICE, provider: 'none' };
  }
}

export type { PeerState, PeerInfo };

export interface VoiceConnection {
  active: boolean;
  muted: boolean;
  /**
   * Per-peer connection state plus the ICE evidence behind it, so a failure can
   * be attributed to the network or to this app rather than guessed at.
   */
  peers: Record<string, PeerInfo>;
  /** Which relay the server handed out, for the diagnostics banner. */
  provider: TurnProvider;
  error: string | null;
  start: () => Promise<void>;
  stop: () => void;
  toggleMute: () => void;
}

export function useVoice(youId: string | null): VoiceConnection {
  const [active, setActive] = useState(false);
  const [muted, setMuted] = useState(false);
  const [peers, setPeers] = useState<Record<string, PeerInfo>>({});
  const [provider, setProvider] = useState<TurnProvider>('none');
  const [error, setError] = useState<string | null>(null);

  const localStream = useRef<MediaStream | null>(null);
  const connections = useRef(new Map<string, RTCPeerConnection>());
  const audioElements = useRef(new Map<string, HTMLAudioElement>());
  /** ICE that arrived before the remote description was set. */
  const pendingIce = useRef(new Map<string, RTCIceCandidateInit[]>());
  /** Fetched once per voice session; peers are created synchronously from it. */
  const ice = useRef<RTCIceServer[]>(FALLBACK_ICE);

  const patchPeer = useCallback((peerId: string, patch: Partial<PeerInfo>) => {
    setPeers((current) => {
      const existing: PeerInfo = current[peerId] ?? {
        state: 'connecting',
        localTypes: [],
        remoteTypes: [],
      };
      return { ...current, [peerId]: { ...existing, ...patch } };
    });
  }, []);

  /** Records a candidate type once, keeping the list short and stable. */
  const noteCandidate = useCallback(
    (peerId: string, side: 'localTypes' | 'remoteTypes', type: string | undefined) => {
      if (!type) return;
      setPeers((current) => {
        const existing: PeerInfo = current[peerId] ?? {
          state: 'connecting',
          localTypes: [],
          remoteTypes: [],
        };
        if (existing[side].includes(type)) return current;
        return { ...current, [peerId]: { ...existing, [side]: [...existing[side], type] } };
      });
    },
    [],
  );

  /**
   * Tears down one peer. Called on peer-left, on failure, and on stop.
   */
  const dropPeer = useCallback((peerId: string) => {
    connections.current.get(peerId)?.close();
    connections.current.delete(peerId);
    pendingIce.current.delete(peerId);

    const audio = audioElements.current.get(peerId);
    if (audio) {
      audio.srcObject = null;
      audio.remove();
      audioElements.current.delete(peerId);
    }

    setPeers((current) => {
      const next = { ...current };
      delete next[peerId];
      return next;
    });
  }, []);

  /**
   * Releasing the microphone is not optional. A hot mic after someone leaves a
   * room is a privacy failure, not a resource leak.
   */
  const stop = useCallback(() => {
    for (const peerId of [...connections.current.keys()]) dropPeer(peerId);
    localStream.current?.getTracks().forEach((track) => track.stop());
    localStream.current = null;
    setActive(false);
    setMuted(false);
    setPeers({});
    void ask('voice:leave').catch(() => {});
  }, [dropPeer]);

  const createPeer = useCallback(
    (peerId: string): RTCPeerConnection => {
      const existing = connections.current.get(peerId);
      if (existing) return existing;

      const pc = new RTCPeerConnection({ iceServers: ice.current });
      connections.current.set(peerId, pc);
      patchPeer(peerId, { state: 'connecting' });

      localStream.current?.getTracks().forEach((track) => {
        pc.addTrack(track, localStream.current!);
      });

      pc.onicecandidate = (event) => {
        if (!event.candidate) return;
        noteCandidate(peerId, 'localTypes', event.candidate.type ?? undefined);
        void ask('voice:signal', {
          to: peerId,
          signal: { kind: 'ice', candidate: event.candidate.toJSON() },
        }).catch(() => {});
      };

      pc.ontrack = (event) => {
        let audio = audioElements.current.get(peerId);
        if (!audio) {
          audio = new Audio();
          audio.autoplay = true;
          audioElements.current.set(peerId, audio);
        }
        audio.srcObject = event.streams[0] ?? null;
        // Allowed without a gesture prompt because joining voice was one.
        void audio.play().catch(() => {});
      };

      pc.onconnectionstatechange = () => {
        const state = pc.connectionState;
        if (state === 'failed' || state === 'closed') {
          patchPeer(peerId, { state: 'failed' });
        } else if (state === 'connected') {
          patchPeer(peerId, { state: 'connected' });
          // Which pair actually carried the audio — the ground truth for
          // whether a relay was needed.
          void pc
            .getStats()
            .then((stats) => {
              let pair: RTCIceCandidatePairStats | undefined;
              stats.forEach((report) => {
                if (report.type === 'candidate-pair' && (report as RTCIceCandidatePairStats).nominated) {
                  pair = report as RTCIceCandidatePairStats;
                }
              });
              if (!pair) return;
              const local = stats.get(pair.localCandidateId ?? '') as { candidateType?: string } | undefined;
              const remote = stats.get(pair.remoteCandidateId ?? '') as { candidateType?: string } | undefined;
              patchPeer(peerId, {
                selected: `${local?.candidateType ?? '?'} → ${remote?.candidateType ?? '?'}`,
              });
            })
            .catch(() => {});
        }
      };

      return pc;
    },
    [patchPeer, noteCandidate],
  );

  /** Flushes candidates buffered while waiting for the remote description. */
  const flushIce = useCallback(async (peerId: string, pc: RTCPeerConnection) => {
    const queued = pendingIce.current.get(peerId);
    if (!queued) return;
    pendingIce.current.delete(peerId);
    for (const candidate of queued) {
      await pc.addIceCandidate(candidate).catch(() => {});
    }
  }, []);

  const offerTo = useCallback(
    async (peerId: string) => {
      const pc = createPeer(peerId);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await ask('voice:signal', { to: peerId, signal: { kind: 'offer', sdp: offer.sdp ?? '' } });
    },
    [createPeer],
  );

  const start = useCallback(async () => {
    setError(null);
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Trình duyệt chặn micro. Cần HTTPS (hoặc localhost).');
      }

      // Fetched alongside the permission prompt, which is the slow part.
      const [stream, servers] = await Promise.all([
        navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: false,
        }),
        fetchIceServers(),
      ]);
      localStream.current = stream;
      ice.current = servers.servers;
      setProvider(servers.provider);

      const { peers: existing } = await ask<{ peers: string[] }>('voice:join');
      setActive(true);

      // Deterministic initiator: the smaller player id dials. Both sides apply
      // the same rule, so exactly one offer is created per pair and the
      // connections do not collide ("glare").
      for (const peerId of existing) {
        if (youId && youId < peerId) await offerTo(peerId);
        else createPeer(peerId);
      }
    } catch (cause) {
      localStream.current?.getTracks().forEach((track) => track.stop());
      localStream.current = null;
      setActive(false);
      setError(
        cause instanceof DOMException
          ? 'Không truy cập được micro. Hãy cho phép quyền trong trình duyệt.'
          : cause instanceof Error
            ? cause.message
            : 'Không bật được voice.',
      );
    }
  }, [youId, offerTo, createPeer]);

  const toggleMute = useCallback(() => {
    setMuted((current) => {
      const next = !current;
      // Disabling the track stops transmission but keeps the connection up, so
      // unmuting is instant.
      localStream.current?.getAudioTracks().forEach((track) => {
        track.enabled = !next;
      });
      return next;
    });
  }, []);

  useEffect(() => {
    if (!active || !youId) return;
    const socket = getSocket();

    const onPeerJoined = ({ playerId }: { playerId: string }) => {
      if (playerId === youId) return;
      if (youId < playerId) void offerTo(playerId);
      else createPeer(playerId);
    };

    const onPeerLeft = ({ playerId }: { playerId: string }) => dropPeer(playerId);

    const onSignal = async ({ from, signal }: { from: string; signal: VoiceSignal }) => {
      const pc = createPeer(from);
      try {
        if (signal.kind === 'offer') {
          await pc.setRemoteDescription({ type: 'offer', sdp: signal.sdp });
          await flushIce(from, pc);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          await ask('voice:signal', {
            to: from,
            signal: { kind: 'answer', sdp: answer.sdp ?? '' },
          });
        } else if (signal.kind === 'answer') {
          await pc.setRemoteDescription({ type: 'answer', sdp: signal.sdp });
          await flushIce(from, pc);
        } else if (signal.kind === 'ice') {
          const candidate = signal.candidate as RTCIceCandidateInit;
          noteCandidate(from, 'remoteTypes', candidateType(candidate.candidate));
          if (pc.remoteDescription) await pc.addIceCandidate(candidate).catch(() => {});
          else pendingIce.current.set(from, [...(pendingIce.current.get(from) ?? []), candidate]);
        }
      } catch {
        patchPeer(from, { state: 'failed' });
      }
    };

    socket.on('voice:peer-joined', onPeerJoined);
    socket.on('voice:peer-left', onPeerLeft);
    socket.on('voice:signal', (payload) => void onSignal(payload));

    return () => {
      socket.off('voice:peer-joined', onPeerJoined);
      socket.off('voice:peer-left', onPeerLeft);
      socket.off('voice:signal');
    };
  }, [active, youId, offerTo, createPeer, dropPeer, flushIce, patchPeer, noteCandidate]);

  // Leaving the page must release the microphone, not just hide the UI.
  useEffect(() => {
    // Captured here rather than read in cleanup: these Maps are created once
    // and never reassigned, but capturing makes that explicit.
    const pcs = connections.current;
    const audios = audioElements.current;
    const stream = localStream;

    return () => {
      stream.current?.getTracks().forEach((track) => track.stop());
      for (const pc of pcs.values()) pc.close();
      for (const audio of audios.values()) audio.srcObject = null;
    };
  }, []);

  return { active, muted, peers, provider, error, start, stop, toggleMute };
}
