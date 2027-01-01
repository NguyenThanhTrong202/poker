import { useCallback, useEffect, useRef, useState } from 'react';
import { type Socket } from 'socket.io-client';
import {
  type ClientToServerEvents,
  type RtcIceCandidatePayload,
  type RtcSessionDescriptionPayload,
  type ServerToClientEvents,
} from '@tienlen/shared';
import { getIceServersFromEnv } from './iceConfig';

const SPEAKING_RMS_THRESHOLD = 0.022;
const SPEAKING_HOLD_MS = 260;
const VAD_POLL_INTERVAL_MS = 80;

interface PeerEntry {
  peerId: string;
  pc: RTCPeerConnection;
  audioEl: HTMLAudioElement;
  remoteStream: MediaStream | null;
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  pendingCandidates: RTCIceCandidateInit[];
}

interface AnalyserEntry {
  source: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  data: Uint8Array<ArrayBuffer>;
  lastSpokeAt: number;
}

export interface UseVoiceChatParams {
  socket: Socket<ServerToClientEvents, ClientToServerEvents> | null;
  roomCode: string | null;
  myPlayerId: string | null;
  connectedPeerIds: string[];
}

export interface VoiceChatController {
  /** True when mic is permanently toggled ON via button */
  micToggleOn: boolean;
  /** True when Push-to-Talk (Space) is actively held */
  pttActive: boolean;
  /** True when local audio is currently live (toggle ON or PTT held) */
  isMicLive: boolean;
  /** True while requesting browser microphone permission */
  requestingMic: boolean;
  /** Friendly Vietnamese error when mic permission denied or device unavailable */
  micError: string | null;
  /** Set of playerIds currently speaking (detected via Web Audio AnalyserNode) */
  speakingIds: ReadonlySet<string>;
  /** Set of opponent playerIds locally muted by this user */
  mutedPeerIds: ReadonlySet<string>;
  toggleMic: () => Promise<void>;
  toggleMutePeer: (peerId: string) => void;
  dismissMicError: () => void;
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return target.closest('[contenteditable="true"]') !== null;
}

function formatMicError(err: unknown): string {
  const name = err instanceof DOMException || err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return 'Bạn đã từ chối quyền sử dụng micro. Hãy cấp quyền micro trên thanh địa chỉ trình duyệt rồi thử lại.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'Không tìm thấy thiết bị micro trên máy của bạn.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Micro đang bận hoặc được ứng dụng khác sử dụng.';
  }
  return 'Không thể bật micro. Vui lòng kiểm tra quyền và thiết bị âm thanh.';
}

export function useVoiceChat({
  socket,
  roomCode,
  myPlayerId,
  connectedPeerIds,
}: UseVoiceChatParams): VoiceChatController {
  const [micToggleOn, setMicToggleOn] = useState(false);
  const [pttActive, setPttActive] = useState(false);
  const [requestingMic, setRequestingMic] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [speakingIds, setSpeakingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [mutedPeerIds, setMutedPeerIds] = useState<ReadonlySet<string>>(() => new Set());

  const socketRef = useRef(socket);
  socketRef.current = socket;

  const myPlayerIdRef = useRef(myPlayerId);
  myPlayerIdRef.current = myPlayerId;

  const iceServersRef = useRef<RTCIceServer[]>(getIceServersFromEnv());
  const peersRef = useRef<Map<string, PeerEntry>>(new Map());
  const localStreamRef = useRef<MediaStream | null>(null);
  const localTrackRef = useRef<MediaStreamTrack | null>(null);
  const localStreamPromiseRef = useRef<Promise<MediaStream | null> | null>(null);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const analysersRef = useRef<Map<string, AnalyserEntry>>(new Map());
  const speakingSetRef = useRef<Set<string>>(new Set());

  const mutedPeersRef = useRef<Set<string>>(new Set());
  const micToggleOnRef = useRef(false);
  const pttActiveRef = useRef(false);
  const pttKeyHeldRef = useRef(false);

  // --- Web Audio API AnalyserNode helpers ---

  const ensureAudioContext = useCallback((): AudioContext | null => {
    if (typeof window === 'undefined') return null;
    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtxCtor) return null;

    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      audioCtxRef.current = new AudioCtxCtor();
    }
    if (audioCtxRef.current.state === 'suspended') {
      audioCtxRef.current.resume().catch(() => {});
    }
    return audioCtxRef.current;
  }, []);

  const detachAnalyser = useCallback((playerId: string) => {
    const existing = analysersRef.current.get(playerId);
    if (!existing) return;
    try {
      existing.source.disconnect();
      existing.analyser.disconnect();
    } catch {
      // Ignore already-disconnected nodes
    }
    analysersRef.current.delete(playerId);
    if (speakingSetRef.current.delete(playerId)) {
      setSpeakingIds(new Set(speakingSetRef.current));
    }
  }, []);

  const attachAnalyser = useCallback(
    (playerId: string, stream: MediaStream) => {
      if (stream.getAudioTracks().length === 0) return;
      const ctx = ensureAudioContext();
      if (!ctx) return;

      detachAnalyser(playerId);
      try {
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.6;
        source.connect(analyser);
        // Never connect to ctx.destination to avoid echo / double playback
        const data = new Uint8Array(new ArrayBuffer(analyser.fftSize));
        analysersRef.current.set(playerId, {
          source,
          analyser,
          data,
          lastSpokeAt: 0,
        });
      } catch (err) {
        console.warn('[voice] failed to attach AnalyserNode:', err);
      }
    },
    [detachAnalyser, ensureAudioContext],
  );

  // Resume suspended AudioContext & any autoplay-blocked remote <audio> elements on user gesture
  useEffect(() => {
    const unlockAudio = () => {
      if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
        audioCtxRef.current.resume().catch(() => {});
      }
      for (const peer of peersRef.current.values()) {
        if (peer.audioEl.srcObject && peer.audioEl.paused) {
          peer.audioEl.play().catch(() => {});
        }
      }
    };

    window.addEventListener('pointerdown', unlockAudio, { passive: true });
    window.addEventListener('keydown', unlockAudio, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
    };
  }, []);

  // Poll all active AnalyserNodes to detect who is currently speaking
  useEffect(() => {
    if (!roomCode) return;

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      if (analysersRef.current.size === 0) return;
      const now = Date.now();
      const nextSpeaking = new Set<string>();
      const myId = myPlayerIdRef.current;
      const localLive = micToggleOnRef.current || pttActiveRef.current;

      for (const [playerId, entry] of analysersRef.current.entries()) {
        if (playerId === myId && !localLive) {
          continue;
        }
        entry.analyser.getByteTimeDomainData(entry.data);
        let sumSquares = 0;
        for (let i = 0; i < entry.data.length; i++) {
          const normalized = (entry.data[i]! - 128) / 128;
          sumSquares += normalized * normalized;
        }
        const rms = Math.sqrt(sumSquares / entry.data.length);
        if (rms >= SPEAKING_RMS_THRESHOLD) {
          entry.lastSpokeAt = now;
        }
        if (now - entry.lastSpokeAt <= SPEAKING_HOLD_MS) {
          nextSpeaking.add(playerId);
        }
      }

      const prev = speakingSetRef.current;
      let changed = nextSpeaking.size !== prev.size;
      if (!changed) {
        for (const id of nextSpeaking) {
          if (!prev.has(id)) {
            changed = true;
            break;
          }
        }
      }
      if (changed) {
        speakingSetRef.current = nextSpeaking;
        setSpeakingIds(new Set(nextSpeaking));
      }
    }, VAD_POLL_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [roomCode]);

  // --- PeerConnection lifecycle & Perfect Negotiation ---

  const closePeer = useCallback(
    (peerId: string) => {
      const entry = peersRef.current.get(peerId);
      if (!entry) return;

      detachAnalyser(peerId);

      entry.pc.onicecandidate = null;
      entry.pc.ontrack = null;
      entry.pc.onnegotiationneeded = null;
      entry.pc.onconnectionstatechange = null;
      try {
        entry.pc.close();
      } catch {
        // Ignore close errors
      }

      try {
        entry.audioEl.pause();
        entry.audioEl.removeAttribute('src');
        entry.audioEl.srcObject = null;
        entry.audioEl.load();
      } catch {
        // Ignore media element errors
      }

      entry.remoteStream = null;
      peersRef.current.delete(peerId);
    },
    [detachAnalyser],
  );

  const closeAllPeers = useCallback(() => {
    for (const peerId of Array.from(peersRef.current.keys())) {
      closePeer(peerId);
    }
  }, [closePeer]);

  const cleanupAll = useCallback(() => {
    closeAllPeers();

    if (myPlayerIdRef.current) {
      detachAnalyser(myPlayerIdRef.current);
    }
    for (const id of Array.from(analysersRef.current.keys())) {
      detachAnalyser(id);
    }

    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getTracks()) {
        track.stop();
      }
      localStreamRef.current = null;
      localTrackRef.current = null;
    }
    localStreamPromiseRef.current = null;

    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }

    micToggleOnRef.current = false;
    pttActiveRef.current = false;
    pttKeyHeldRef.current = false;
    speakingSetRef.current = new Set();
    mutedPeersRef.current = new Set();

    setMicToggleOn(false);
    setPttActive(false);
    setMicError(null);
    setSpeakingIds(new Set());
    setMutedPeerIds(new Set());
  }, [closePeer, detachAnalyser]);

  const sendOfferForPeer = useCallback(async (entry: PeerEntry) => {
    const activeSocket = socketRef.current;
    if (!activeSocket || entry.makingOffer || entry.pc.signalingState !== 'stable') return;
    try {
      entry.makingOffer = true;
      await entry.pc.setLocalDescription();
      if (entry.pc.localDescription) {
        activeSocket.emit('rtc:offer', {
          targetPlayerId: entry.peerId,
          sdp: {
            type: entry.pc.localDescription.type,
            sdp: entry.pc.localDescription.sdp,
          },
        });
      }
    } catch (err) {
      console.warn('[voice] failed to create/send offer:', err);
    } finally {
      entry.makingOffer = false;
    }
  }, []);

  const attachRemoteStreamToEntry = useCallback(
    (entry: PeerEntry, stream: MediaStream) => {
      if (entry.remoteStream === stream && entry.audioEl.srcObject === stream) {
        return;
      }
      entry.remoteStream = stream;
      entry.audioEl.srcObject = stream;
      entry.audioEl.muted = mutedPeersRef.current.has(entry.peerId);
      entry.audioEl.play().catch(() => {});
      attachAnalyser(entry.peerId, stream);
    },
    [attachAnalyser],
  );

  const getOrCreatePeer = useCallback(
    (peerId: string, initiateIfNew: boolean): PeerEntry => {
      const existing = peersRef.current.get(peerId);
      if (existing) return existing;

      const pc = new RTCPeerConnection({ iceServers: iceServersRef.current });
      const audioEl = document.createElement('audio');
      audioEl.autoplay = true;
      (audioEl as HTMLAudioElement & { playsInline?: boolean }).playsInline = true;
      audioEl.muted = mutedPeersRef.current.has(peerId);

      const myId = myPlayerIdRef.current ?? '';
      const polite = myId < peerId;

      const entry: PeerEntry = {
        peerId,
        pc,
        audioEl,
        remoteStream: null,
        polite,
        makingOffer: false,
        ignoreOffer: false,
        pendingCandidates: [],
      };

      peersRef.current.set(peerId, entry);

      pc.onicecandidate = (ev) => {
        if (ev.candidate && socketRef.current) {
          socketRef.current.emit('rtc:ice-candidate', {
            targetPlayerId: peerId,
            candidate: ev.candidate.toJSON(),
          });
        }
      };

      pc.ontrack = (ev) => {
        const stream = ev.streams[0] ?? new MediaStream([ev.track]);
        attachRemoteStreamToEntry(entry, stream);
      };

      pc.onnegotiationneeded = () => {
        void sendOfferForPeer(entry);
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed') {
          pc.restartIce?.();
        } else if (pc.connectionState === 'closed') {
          closePeer(peerId);
        }
      };

      if (initiateIfNew) {
        if (localTrackRef.current && localStreamRef.current) {
          pc.addTrack(localTrackRef.current, localStreamRef.current);
        } else {
          // Establish recvonly audio channel so we can hear peers even before enabling our own mic
          pc.addTransceiver('audio', { direction: 'recvonly' });
        }
      }

      return entry;
    },
    [attachRemoteStreamToEntry, sendOfferForPeer],
  );

  const attachLocalTrackToPeer = useCallback(
    async (entry: PeerEntry, track: MediaStreamTrack, stream: MediaStream) => {
      const transceivers = entry.pc.getTransceivers();
      const audioTransceiver = transceivers.find(
        (t) =>
          t.sender.track?.kind === 'audio' ||
          t.receiver.track?.kind === 'audio',
      );

      if (audioTransceiver) {
        await audioTransceiver.sender.replaceTrack(track);
        if (audioTransceiver.direction !== 'sendrecv') {
          audioTransceiver.direction = 'sendrecv';
          if (entry.pc.signalingState === 'stable' && !entry.makingOffer) {
            await sendOfferForPeer(entry);
          }
        }
      } else {
        entry.pc.addTrack(track, stream);
      }
    },
    [sendOfferForPeer],
  );

  // Lazy getUserMedia ONLY on first mic activation
  const ensureLocalStream = useCallback(async (): Promise<MediaStream | null> => {
    if (localStreamRef.current && localTrackRef.current?.readyState === 'live') {
      return localStreamRef.current;
    }
    if (localStreamPromiseRef.current) {
      return localStreamPromiseRef.current;
    }

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setMicError(
        'Trình duyệt không hỗ trợ micro hoặc trang cần mở qua localhost / HTTPS.',
      );
      return null;
    }

    setRequestingMic(true);
    setMicError(null);

    const promise = navigator.mediaDevices
      .getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
        },
      })
      .then(async (stream) => {
        const audioTrack = stream.getAudioTracks()[0] ?? null;
        if (!audioTrack) {
          stream.getTracks().forEach((t) => t.stop());
          setMicError('Không tìm thấy luồng âm thanh từ micro.');
          return null;
        }

        localStreamRef.current = stream;
        localTrackRef.current = audioTrack;

        // Monitor local speaking level via Web Audio AnalyserNode
        if (myPlayerIdRef.current) {
          attachAnalyser(myPlayerIdRef.current, stream);
        }

        // Attach local track to all existing peer connections & renegotiate
        const tasks: Promise<void>[] = [];
        for (const entry of peersRef.current.values()) {
          tasks.push(
            attachLocalTrackToPeer(entry, audioTrack, stream).catch((err) => {
              console.warn('[voice] failed attaching local track to peer:', err);
            }),
          );
        }
        await Promise.all(tasks);
        return stream;
      })
      .catch((err) => {
        setMicError(formatMicError(err));
        return null;
      })
      .finally(() => {
        setRequestingMic(false);
        localStreamPromiseRef.current = null;
      });

    localStreamPromiseRef.current = promise;
    return promise;
  }, [attachAnalyser, attachLocalTrackToPeer]);

  const syncLocalMicLiveState = useCallback(() => {
    const isLive = micToggleOnRef.current || pttActiveRef.current;
    if (localTrackRef.current) {
      localTrackRef.current.enabled = isLive;
    }
    socketRef.current?.emit('rtc:mic-state', { micOn: isLive });
  }, []);

  // --- Signaling listeners (rtc:offer, rtc:answer, rtc:ice-candidate, rtc:peer-left) ---

  useEffect(() => {
    if (!socket || !roomCode || !myPlayerId) return;

    const handleOffer = async ({
      fromPlayerId,
      sdp,
    }: {
      fromPlayerId: string;
      sdp: RtcSessionDescriptionPayload;
    }) => {
      if (fromPlayerId === myPlayerIdRef.current) return;
      const entry = getOrCreatePeer(fromPlayerId, false);
      const { pc } = entry;

      const offerCollision =
        entry.makingOffer || pc.signalingState !== 'stable';
      entry.ignoreOffer = !entry.polite && offerCollision;
      if (entry.ignoreOffer) {
        return;
      }

      try {
        await pc.setRemoteDescription(sdp);

        // If we already acquired local mic track, attach it before answering
        if (localTrackRef.current && localStreamRef.current) {
          const audioTransceiver = pc
            .getTransceivers()
            .find(
              (t) =>
                t.receiver.track?.kind === 'audio' ||
                t.sender.track?.kind === 'audio',
            );
          if (audioTransceiver) {
            await audioTransceiver.sender.replaceTrack(localTrackRef.current);
            audioTransceiver.direction = 'sendrecv';
          } else {
            pc.addTrack(localTrackRef.current, localStreamRef.current);
          }
        }

        await pc.setLocalDescription();
        if (pc.localDescription) {
          socket.emit('rtc:answer', {
            targetPlayerId: fromPlayerId,
            sdp: {
              type: pc.localDescription.type,
              sdp: pc.localDescription.sdp,
            },
          });
        }

        // Flush queued ICE candidates
        while (entry.pendingCandidates.length > 0) {
          const candidate = entry.pendingCandidates.shift()!;
          await pc.addIceCandidate(candidate).catch(() => {});
        }

        // Ensure remote receiver audio track is attached even if ontrack already fired earlier
        if (!entry.remoteStream) {
          const audioReceiver = pc
            .getReceivers()
            .find((r) => r.track?.kind === 'audio');
          if (audioReceiver?.track) {
            attachRemoteStreamToEntry(entry, new MediaStream([audioReceiver.track]));
          }
        }
      } catch (err) {
        console.warn('[voice] failed handling rtc:offer:', err);
      }
    };

    const handleAnswer = async ({
      fromPlayerId,
      sdp,
    }: {
      fromPlayerId: string;
      sdp: RtcSessionDescriptionPayload;
    }) => {
      const entry = peersRef.current.get(fromPlayerId);
      if (!entry) return;
      try {
        if (entry.pc.signalingState === 'have-local-offer') {
          await entry.pc.setRemoteDescription(sdp);
          while (entry.pendingCandidates.length > 0) {
            const candidate = entry.pendingCandidates.shift()!;
            await entry.pc.addIceCandidate(candidate).catch(() => {});
          }
        }
      } catch (err) {
        console.warn('[voice] failed handling rtc:answer:', err);
      }
    };

    const handleIceCandidate = async ({
      fromPlayerId,
      candidate,
    }: {
      fromPlayerId: string;
      candidate: RtcIceCandidatePayload;
    }) => {
      const entry = peersRef.current.get(fromPlayerId);
      if (!entry || entry.ignoreOffer) return;
      try {
        if (entry.pc.remoteDescription) {
          await entry.pc.addIceCandidate(candidate);
        } else {
          entry.pendingCandidates.push(candidate);
        }
      } catch (err) {
        if (!entry.ignoreOffer) {
          console.warn('[voice] failed adding ICE candidate:', err);
        }
      }
    };

    const handlePeerLeft = ({ playerId }: { playerId: string }) => {
      closePeer(playerId);
    };

    // Dispose stale RTCPeerConnections on socket drop so reconnect never leaks old peer objects
    const handleSocketDisconnect = () => {
      closeAllPeers();
      micToggleOnRef.current = false;
      pttActiveRef.current = false;
      pttKeyHeldRef.current = false;
      if (localTrackRef.current) {
        localTrackRef.current.enabled = false;
      }
      setMicToggleOn(false);
      setPttActive(false);
    };

    socket.on('rtc:offer', handleOffer);
    socket.on('rtc:answer', handleAnswer);
    socket.on('rtc:ice-candidate', handleIceCandidate);
    socket.on('rtc:peer-left', handlePeerLeft);
    socket.on('disconnect', handleSocketDisconnect);

    return () => {
      socket.off('rtc:offer', handleOffer);
      socket.off('rtc:answer', handleAnswer);
      socket.off('rtc:ice-candidate', handleIceCandidate);
      socket.off('rtc:peer-left', handlePeerLeft);
      socket.off('disconnect', handleSocketDisconnect);
    };
  }, [
    attachRemoteStreamToEntry,
    closeAllPeers,
    closePeer,
    getOrCreatePeer,
    myPlayerId,
    roomCode,
    socket,
  ]);

  // --- Sync active mesh peers with connected players in the room ---

  const connectedPeersKey = connectedPeerIds.join(',');

  useEffect(() => {
    if (!roomCode || !myPlayerId) {
      cleanupAll();
      return;
    }

    const activeSet = new Set(connectedPeerIds);

    // Close connections for peers who left or disconnected
    for (const existingPeerId of Array.from(peersRef.current.keys())) {
      if (!activeSet.has(existingPeerId)) {
        closePeer(existingPeerId);
      }
    }

    // Impolite side (lexicographically larger ID) initiates initial mesh connection
    for (const peerId of connectedPeerIds) {
      if (peerId === myPlayerId) continue;
      if (!peersRef.current.has(peerId) && myPlayerId > peerId) {
        getOrCreatePeer(peerId, true);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomCode, myPlayerId, connectedPeersKey, closePeer, cleanupAll, getOrCreatePeer]);

  // Full cleanup when leaving room or unmounting
  useEffect(() => {
    return () => {
      cleanupAll();
    };
  }, [roomCode, cleanupAll]);

  // --- Mode 1: Normal Mic Toggle ---

  const toggleMic = useCallback(async () => {
    if (!roomCode) return;
    ensureAudioContext();

    if (micToggleOnRef.current) {
      micToggleOnRef.current = false;
      setMicToggleOn(false);
      syncLocalMicLiveState();
      return;
    }

    const stream = await ensureLocalStream();
    if (!stream) return;

    micToggleOnRef.current = true;
    setMicToggleOn(true);
    syncLocalMicLiveState();
  }, [ensureAudioContext, ensureLocalStream, roomCode, syncLocalMicLiveState]);

  // --- Mode 2: Push-to-Talk (hold Space, auto-disabled when typing in inputs/chat) ---

  useEffect(() => {
    if (!roomCode) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      if (isTypingTarget(e.target) || isTypingTarget(document.activeElement)) {
        return;
      }

      // Prevent Space from clicking focused cards/buttons or scrolling the page
      e.preventDefault();
      if (e.repeat || pttKeyHeldRef.current) return;

      pttKeyHeldRef.current = true;
      ensureAudioContext();

      if (micToggleOnRef.current) {
        pttActiveRef.current = true;
        setPttActive(true);
        return;
      }

      void ensureLocalStream().then((stream) => {
        if (!stream) {
          pttKeyHeldRef.current = false;
          return;
        }
        // Only go live if Space is still held after permission prompt resolves
        if (!pttKeyHeldRef.current) {
          syncLocalMicLiveState();
          return;
        }
        pttActiveRef.current = true;
        setPttActive(true);
        syncLocalMicLiveState();
      });
    };

    const releasePtt = () => {
      if (!pttKeyHeldRef.current && !pttActiveRef.current) return;
      pttKeyHeldRef.current = false;
      if (pttActiveRef.current) {
        pttActiveRef.current = false;
        setPttActive(false);
        syncLocalMicLiveState();
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      releasePtt();
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', releasePtt);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', releasePtt);
    };
  }, [ensureAudioContext, ensureLocalStream, roomCode, syncLocalMicLiveState]);

  // --- Per-peer local mute (speaker icon on each opponent's avatar) ---

  const toggleMutePeer = useCallback((peerId: string) => {
    const next = new Set(mutedPeersRef.current);
    const shouldMute = !next.has(peerId);
    if (shouldMute) {
      next.add(peerId);
    } else {
      next.delete(peerId);
    }
    mutedPeersRef.current = next;
    setMutedPeerIds(new Set(next));

    const entry = peersRef.current.get(peerId);
    if (entry) {
      entry.audioEl.muted = shouldMute;
    }
  }, []);

  const dismissMicError = useCallback(() => setMicError(null), []);

  return {
    micToggleOn,
    pttActive,
    isMicLive: micToggleOn || pttActive,
    requestingMic,
    micError,
    speakingIds,
    mutedPeerIds,
    toggleMic,
    toggleMutePeer,
    dismissMicError,
  };
}
