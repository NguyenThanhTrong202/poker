import { useEffect, useMemo, useRef, useState } from 'react';
import {
  type CardId,
  type ChatMessage,
  type PublicPlayerView,
  type RoomStatePayload,
  type SpecialEventBanner,
  COMBO_LABELS,
  INSTANT_WIN_LABELS,
  MIN_PLAYERS,
  canBeat,
  canChopOutOfRound,
  classifyCombo,
  formatCard,
  sortCards,
  sortCardsByGroups,
} from '@tienlen/shared';
import { sfx } from '../audio/sfx';
import { type VoiceChatController } from '../voice/useVoiceChat';
import { ChatBox } from './ChatBox';
import { PlayingCard } from './PlayingCard';
import { SeatBadge } from './SeatBadge';

interface GameTableProps {
  state: RoomStatePayload;
  connected: boolean;
  actionError: string | null;
  chatMessages: ChatMessage[];
  chatOpen: boolean;
  unreadChatCount: number;
  chatError: string | null;
  chatBubbles: Record<string, { id: string; text: string }>;
  voice: VoiceChatController;
  onToggleReady: () => void;
  onStartGame: () => void;
  onNewGame: () => void;
  onPlayCards: (cards: CardId[]) => void;
  onPass: () => void;
  onLeaveRoom: () => void;
  onToggleChatOpen: () => void;
  onSendChat: (text: string) => void;
}

type SortMode = 'value' | 'combo';

export function GameTable({
  state,
  connected,
  actionError,
  chatMessages,
  chatOpen,
  unreadChatCount,
  chatError,
  chatBubbles,
  voice,
  onToggleReady,
  onStartGame,
  onNewGame,
  onPlayCards,
  onPass,
  onLeaveRoom,
  onToggleChatOpen,
  onSendChat,
}: GameTableProps) {
  const [selected, setSelected] = useState<CardId[]>([]);
  const [sortMode, setSortMode] = useState<SortMode>('value');
  const [copied, setCopied] = useState(false);
  const [remainingMs, setRemainingMs] = useState<number>(0);
  const [sfxEnabled, setSfxEnabled] = useState<boolean>(() => sfx.isEnabled());
  const [activeBanner, setActiveBanner] = useState<SpecialEventBanner | null>(null);

  // Refs to detect live transitions for Web Audio SFX & special banners without replaying on reconnect
  const prevRoundRef = useRef<number>(state.roundNumber);
  const prevPhaseRef = useRef(state.phase);
  const prevComboSigRef = useRef<string>(
    state.lastCombo ? `${state.lastPlayedBy}:${state.lastCombo.cards.join(',')}` : '',
  );
  const prevPassedCountRef = useRef<number>(
    state.players.filter((p) => p.passed).length,
  );
  const lastSpecialEventIdRef = useRef<string | null>(state.specialEvent?.id ?? null);
  const lastTickSecondRef = useRef<string>('');
  const bannerTimerRef = useRef<number | null>(null);

  // Unlock SFX AudioContext on first user interaction
  useEffect(() => {
    const unlock = () => sfx.unlock();
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      if (bannerTimerRef.current) {
        window.clearTimeout(bannerTimerRef.current);
      }
    };
  }, []);

  // Trigger procedural Web Audio SFX & floating banners on gameplay state transitions
  useEffect(() => {
    const prevRound = prevRoundRef.current;
    const prevPhase = prevPhaseRef.current;
    const prevComboSig = prevComboSigRef.current;
    const prevPassedCount = prevPassedCountRef.current;

    const comboSig = state.lastCombo
      ? `${state.lastPlayedBy}:${state.lastCombo.cards.join(',')}`
      : '';
    const passedCount = state.players.filter((p) => p.passed).length;

    let playedSpecialAudio = false;

    // 1. Special event banner: "CHẶT HEO!", "TỚI TRẮNG!", "CƯỚP VÒNG!"
    if (state.specialEvent && state.specialEvent.id !== lastSpecialEventIdRef.current) {
      lastSpecialEventIdRef.current = state.specialEvent.id;
      setActiveBanner(state.specialEvent);

      if (bannerTimerRef.current) {
        window.clearTimeout(bannerTimerRef.current);
      }
      bannerTimerRef.current = window.setTimeout(() => {
        setActiveBanner(null);
      }, 2650);

      if (state.specialEvent.type === 'INSTANT_WIN') {
        sfx.playVictory();
      } else if (state.specialEvent.type === 'STEAL_ROUND') {
        sfx.playStealRound();
      } else {
        sfx.playChop();
      }
      playedSpecialAudio = true;
    }

    // 2. New round dealt -> card dealing swish
    if (state.roundNumber > prevRound && !playedSpecialAudio) {
      sfx.playDeal();
    } else if (state.phase === 'FINISHED' && prevPhase === 'PLAYING' && !playedSpecialAudio) {
      // 3. Round victory fanfare
      sfx.playVictory();
    } else if (comboSig && comboSig !== prevComboSig && !playedSpecialAudio) {
      // 4. Normal card play snap
      sfx.playCardPlay();
    } else if (state.phase === 'PLAYING' && passedCount > prevPassedCount && !playedSpecialAudio) {
      // 5. Pass turn soft tone
      sfx.playPass();
    }

    prevRoundRef.current = state.roundNumber;
    prevPhaseRef.current = state.phase;
    prevComboSigRef.current = comboSig;
    prevPassedCountRef.current = passedCount;
  }, [
    state.roundNumber,
    state.phase,
    state.lastCombo,
    state.lastPlayedBy,
    state.players,
    state.specialEvent,
  ]);

  // Compute server-client clock offset for accurate countdown bar
  const clockOffset = useMemo(() => state.serverNow - Date.now(), [state.serverNow]);

  // Keep selected cards strictly synced with cards actually still in hand
  useEffect(() => {
    const handSet = new Set(state.myHand);
    setSelected((prev) => {
      const next = prev.filter((id) => handSet.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [state.myHand]);

  // Smooth countdown timer tick
  useEffect(() => {
    if (state.phase !== 'PLAYING' || !state.turnDeadline) {
      setRemainingMs(0);
      return;
    }

    const update = () => {
      const estimatedServerNow = Date.now() + clockOffset;
      setRemainingMs(Math.max(0, state.turnDeadline! - estimatedServerNow));
    };

    update();
    const timer = window.setInterval(update, 100);
    return () => window.clearInterval(timer);
  }, [state.phase, state.turnDeadline, clockOffset]);

  const myPlayer = state.players.find((p) => p.id === state.myPlayerId) ?? null;
  const isHost = myPlayer?.isHost ?? false;
  const isMyTurn =
    state.phase === 'PLAYING' && state.currentTurnPlayerId === state.myPlayerId;
  const currentTurnPlayer =
    state.players.find((p) => p.id === state.currentTurnPlayerId) ?? null;
  const amISpeaking = voice.speakingIds.has(state.myPlayerId);
  const myChatBubble = chatBubbles[state.myPlayerId]?.text ?? null;

  // Arrange opponents around table with current player always anchored at the bottom
  const seats = useMemo(() => {
    const myIndex = state.players.findIndex((p) => p.id === state.myPlayerId);
    if (myIndex === -1) {
      return { top: null, left: null, right: null } as Record<
        'top' | 'left' | 'right',
        PublicPlayerView | null
      >;
    }

    const rotated: PublicPlayerView[] = [];
    for (let i = 1; i < state.players.length; i++) {
      rotated.push(state.players[(myIndex + i) % state.players.length]!);
    }

    if (rotated.length === 1) {
      return { top: rotated[0]!, left: null, right: null };
    }
    if (rotated.length === 2) {
      return { right: rotated[0]!, top: null, left: rotated[1]! };
    }
    return {
      right: rotated[0] ?? null,
      top: rotated[1] ?? null,
      left: rotated[2] ?? null,
    };
  }, [state.players, state.myPlayerId]);

  // Displayed hand sorted by value or grouped by combos
  const displayedHand = useMemo(
    () => (sortMode === 'value' ? sortCards(state.myHand) : sortCardsByGroups(state.myHand)),
    [state.myHand, sortMode],
  );

  // Live combo & move legality evaluation
  const selectedCombo = useMemo(() => classifyCombo(selected), [selected]);

  const moveValidation = useMemo(() => {
    if (state.phase !== 'PLAYING' || !myPlayer || myPlayer.finishedRank !== null) {
      return { canPlay: false, isOutOfRoundChop: false, hint: null as string | null };
    }
    if (selected.length === 0) {
      return { canPlay: false, isOutOfRoundChop: false, hint: null as string | null };
    }
    if (!selectedCombo) {
      return { canPlay: false, isOutOfRoundChop: false, hint: 'Bộ bài chưa hợp lệ' };
    }

    const comboText = `${COMBO_LABELS[selectedCombo.type]}${
      selectedCombo.type === 'STRAIGHT' ? ` (${selectedCombo.length} lá)` : ''
    }`;

    if (isMyTurn) {
      if (
        state.lastCombo === null &&
        state.mustIncludeCard !== null &&
        !selected.includes(state.mustIncludeCard)
      ) {
        return {
          canPlay: false,
          isOutOfRoundChop: false,
          hint: `${comboText} — lượt đầu phải kèm ${formatCard(state.mustIncludeCard)}`,
        };
      }

      if (canBeat(state.lastCombo, selected)) {
        return {
          canPlay: true,
          isOutOfRoundChop: false,
          hint: `Hợp lệ: ${comboText}`,
        };
      }

      return {
        canPlay: false,
        isOutOfRoundChop: false,
        hint: `${comboText} không chặt được bài trên bàn`,
      };
    }

    // Not my turn -> check if 4 đôi thông can chop out of round!
    if (
      state.lastCombo !== null &&
      state.lastPlayedBy !== state.myPlayerId &&
      canChopOutOfRound(state.lastCombo, selected)
    ) {
      return {
        canPlay: true,
        isOutOfRoundChop: true,
        hint: '🔥 Chặt không cần vòng bằng 4 đôi thông!',
      };
    }

    return {
      canPlay: false,
      isOutOfRoundChop: false,
      hint: `${comboText} (chưa tới lượt bạn)`,
    };
  }, [
    state.phase,
    state.lastCombo,
    state.mustIncludeCard,
    state.lastPlayedBy,
    state.myPlayerId,
    myPlayer,
    selected,
    selectedCombo,
    isMyTurn,
  ]);

  const canPass = isMyTurn && state.lastCombo !== null;

  // Waiting room start eligibility
  const unreadyGuests = state.players.filter((p) => !p.isHost && !p.ready);
  const canStartGame =
    state.phase === 'WAITING' &&
    isHost &&
    state.players.length >= MIN_PLAYERS &&
    unreadyGuests.length === 0;

  const toggleCard = (card: CardId) => {
    if (state.phase !== 'PLAYING') return;
    setSelected((prev) =>
      prev.includes(card) ? prev.filter((id) => id !== card) : [...prev, card],
    );
  };

  const handlePlay = () => {
    if (!moveValidation.canPlay) return;
    onPlayCards(selected);
    setSelected([]);
  };

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(state.roomCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API may be unavailable on non-HTTPS origins
    }
  };

  const remainingSeconds = Math.ceil(remainingMs / 1000);

  // 6. Countdown warning tick during the last 5 seconds of a turn
  useEffect(() => {
    if (
      state.phase !== 'PLAYING' ||
      !state.turnDeadline ||
      remainingSeconds < 1 ||
      remainingSeconds > 5
    ) {
      return;
    }
    const tickKey = `${state.turnDeadline}:${remainingSeconds}`;
    if (lastTickSecondRef.current === tickKey) return;
    lastTickSecondRef.current = tickKey;
    sfx.playTick(remainingSeconds);
  }, [state.phase, state.turnDeadline, remainingSeconds]);

  const handleToggleSfx = () => {
    const next = !sfxEnabled;
    sfx.setEnabled(next);
    setSfxEnabled(next);
    if (next) {
      sfx.unlock();
      sfx.playCardPlay();
    }
  };
  const timerPercent =
    state.turnDurationMs > 0
      ? Math.min(100, Math.max(0, (remainingMs / state.turnDurationMs) * 100))
      : 0;
  const timerBarColor =
    remainingSeconds <= 5
      ? 'bg-rose-500'
      : remainingSeconds <= 10
        ? 'bg-amber-400'
        : 'bg-emerald-400';

  // Responsive card overlap so 13 cards always fit comfortably on both PC and mobile
  const handOverlapClass =
    displayedHand.length >= 11
      ? '-ml-7 sm:-ml-7 md:-ml-6'
      : displayedHand.length >= 8
        ? '-ml-6 sm:-ml-5'
        : '-ml-3 sm:-ml-2';

  const myInitial = myPlayer?.name.trim().charAt(0).toUpperCase() || '?';

  return (
    <div className="h-dvh w-full casino-felt flex flex-col overflow-hidden select-none">
      {/* Top Header Bar */}
      <header className="shrink-0 px-3 sm:px-5 py-2 flex items-center justify-between gap-2 bg-black/30 border-b border-emerald-500/20">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <div className="inline-flex items-center gap-2 px-2.5 sm:px-3 py-1 rounded-lg bg-emerald-950/90 border border-amber-300/35">
            <span className="text-[11px] text-emerald-200/70 hidden sm:inline">Phòng</span>
            <span className="font-mono font-extrabold text-sm sm:text-base tracking-widest text-amber-300">
              {state.roomCode}
            </span>
            <button
              type="button"
              onClick={handleCopyCode}
              className="text-[11px] px-2 py-0.5 rounded bg-amber-400/20 hover:bg-amber-400/30 text-amber-200 transition cursor-pointer"
            >
              {copied ? 'Đã chép' : 'Chép'}
            </button>
          </div>

          {state.roundNumber > 0 && (
            <span className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-black/35 text-emerald-200 border border-emerald-700/50 hidden sm:inline-flex">
              Ván {state.roundNumber}
            </span>
          )}

          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              connected ? 'bg-emerald-400' : 'bg-rose-400 animate-pulse'
            }`}
            title={connected ? 'Đã kết nối' : 'Đang kết nối lại...'}
          />
        </div>

        {/* SFX Toggle + Voice Controls (Toggle Mic + Push-to-Talk Space hint) + Leave */}
        <div className="flex items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={handleToggleSfx}
            title={sfxEnabled ? 'Tắt âm thanh hiệu ứng (SFX)' : 'Bật âm thanh hiệu ứng (SFX)'}
            aria-label={sfxEnabled ? 'Tắt SFX' : 'Bật SFX'}
            className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs sm:text-sm font-semibold border transition cursor-pointer ${
              sfxEnabled
                ? 'bg-emerald-900/80 hover:bg-emerald-800 text-amber-200 border-amber-300/35'
                : 'bg-black/45 hover:bg-black/65 text-slate-400 border-slate-600/50'
            }`}
          >
            {sfxEnabled ? (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="w-4 h-4 shrink-0" aria-hidden="true">
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="w-4 h-4 shrink-0 text-slate-400" aria-hidden="true">
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                <line x1="23" y1="9" x2="17" y2="15" />
                <line x1="17" y1="9" x2="23" y2="15" />
              </svg>
            )}
            <span className="hidden sm:inline">{sfxEnabled ? 'SFX' : 'SFX tắt'}</span>
          </button>
          <button
            type="button"
            disabled={voice.requestingMic}
            onClick={() => void voice.toggleMic()}
            title="Bấm bật/tắt mic hoặc giữ phím Space để nói (Push-to-Talk)"
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs sm:text-sm font-semibold border transition cursor-pointer ${
              voice.isMicLive
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-300 shadow-[0_0_14px_rgba(52,211,153,0.45)]'
                : 'bg-black/45 hover:bg-black/65 text-emerald-100 border-emerald-600/50'
            }`}
          >
            {voice.isMicLive ? (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="w-4 h-4 shrink-0" aria-hidden="true">
                <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
                <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                <line x1="12" y1="19" x2="12" y2="23" />
                <line x1="8" y1="23" x2="16" y2="23" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="w-4 h-4 shrink-0 text-rose-300" aria-hidden="true">
                <line x1="1" y1="1" x2="23" y2="23" />
                <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6" />
                <path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23" />
                <line x1="12" y1="19" x2="12" y2="23" />
                <line x1="8" y1="23" x2="16" y2="23" />
              </svg>
            )}
            <span>
              {voice.requestingMic
                ? 'Đang mở mic...'
                : voice.pttActive && !voice.micToggleOn
                  ? 'Đang nói (Space)'
                  : voice.micToggleOn
                    ? 'Mic: Bật'
                    : 'Mic: Tắt'}
            </span>
          </button>

          <span className="hidden lg:inline-flex items-center text-[11px] text-emerald-200/70 bg-black/25 px-2.5 py-1 rounded-lg border border-emerald-700/40">
            Giữ <kbd className="mx-1 px-1.5 py-0.5 rounded bg-emerald-900 text-amber-200 font-mono text-[10px]">Space</kbd> để nói
          </span>

          <button
            type="button"
            onClick={onLeaveRoom}
            className="text-xs sm:text-sm font-medium px-3 py-1.5 rounded-lg bg-rose-950/70 hover:bg-rose-900/90 text-rose-200 border border-rose-500/35 transition cursor-pointer"
          >
            Rời phòng
          </button>
        </div>
      </header>

      {/* Friendly Microphone Permission Error Banner */}
      {voice.micError && (
        <div
          role="alert"
          className="shrink-0 mx-3 sm:mx-auto sm:max-w-xl mt-2 px-3.5 py-2 rounded-xl bg-rose-950/95 border border-rose-400/60 text-xs sm:text-sm text-rose-100 flex items-center justify-between gap-3 shadow-lg z-30"
        >
          <span>🎙 {voice.micError}</span>
          <button
            type="button"
            onClick={voice.dismissMicError}
            className="px-2 py-0.5 rounded bg-rose-800/80 hover:bg-rose-700 text-xs font-semibold shrink-0 cursor-pointer"
          >
            Đóng
          </button>
        </div>
      )}

      {/* Main Casino Table Area */}
      <main className="flex-1 min-h-0 relative flex flex-col justify-between p-2 sm:p-4">
        {/* Oval Table Felt Surface */}
        <div className="relative flex-1 min-h-0 max-w-5xl w-full mx-auto rounded-[2.5rem] sm:rounded-[4rem] casino-table-oval flex flex-col justify-between p-3 sm:p-5">
          {/* Top Seat */}
          <div className="flex justify-center min-h-[54px] sm:min-h-[60px] items-start z-10">
            {seats.top ? (
              <SeatBadge
                player={seats.top}
                phase={state.phase}
                isCurrentTurn={
                  state.phase === 'PLAYING' && state.currentTurnPlayerId === seats.top.id
                }
                isSpeaking={voice.speakingIds.has(seats.top.id)}
                isLocallyMuted={voice.mutedPeerIds.has(seats.top.id)}
                chatBubbleText={chatBubbles[seats.top.id]?.text ?? null}
                onToggleMute={() => voice.toggleMutePeer(seats.top!.id)}
                position="top"
              />
            ) : (
              <div className="text-xs text-emerald-200/35 pt-2">
                {state.phase === 'WAITING' ? 'Ghế trống' : ''}
              </div>
            )}
          </div>

          {/* Middle Row: Left Seat | Center Play Area | Right Seat */}
          <div className="flex-1 min-h-0 flex items-center justify-between gap-2 sm:gap-4 my-1">
            {/* Left Seat */}
            <div className="w-24 sm:w-36 flex justify-start shrink-0 z-10">
              {seats.left && (
                <SeatBadge
                  player={seats.left}
                  phase={state.phase}
                  isCurrentTurn={
                    state.phase === 'PLAYING' && state.currentTurnPlayerId === seats.left.id
                  }
                  isSpeaking={voice.speakingIds.has(seats.left.id)}
                  isLocallyMuted={voice.mutedPeerIds.has(seats.left.id)}
                  chatBubbleText={chatBubbles[seats.left.id]?.text ?? null}
                  onToggleMute={() => voice.toggleMutePeer(seats.left!.id)}
                  position="left"
                />
              )}
            </div>

            {/* Center Felt Content */}
            <div className="flex-1 min-w-0 flex flex-col items-center justify-center text-center gap-3 z-10">
              {/* WAITING PHASE */}
              {state.phase === 'WAITING' && (
                <div className="w-full max-w-sm rounded-2xl bg-black/40 border border-amber-300/25 p-4 sm:p-5 space-y-4 backdrop-blur-sm">
                  <div className="space-y-1">
                    <p className="text-xs uppercase tracking-widest text-emerald-200/70">
                      Phòng chờ ({state.players.length}/4 người)
                    </p>
                    <p className="font-mono text-3xl font-black tracking-[0.28em] text-amber-300">
                      {state.roomCode}
                    </p>
                    <p className="text-xs text-emerald-100/70">
                      Gửi mã này để bạn bè vào bàn
                    </p>
                  </div>

                  {isHost ? (
                    <div className="space-y-2">
                      <button
                        type="button"
                        disabled={!canStartGame}
                        onClick={onStartGame}
                        className="w-full py-3 rounded-xl bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 disabled:opacity-45 disabled:cursor-not-allowed text-emerald-950 font-bold text-base shadow-lg transition cursor-pointer"
                      >
                        Bắt đầu
                      </button>
                      {!canStartGame && (
                        <p className="text-xs text-amber-200/80">
                          {state.players.length < MIN_PLAYERS
                            ? 'Cần tối thiểu 2 người chơi để bắt đầu.'
                            : `Đang chờ sẵn sàng: ${unreadyGuests.map((p) => p.name).join(', ')}`}
                        </p>
                      )}
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={onToggleReady}
                      className={`w-full py-3 rounded-xl font-bold text-base shadow-lg transition cursor-pointer ${
                        myPlayer?.ready
                          ? 'bg-emerald-700 hover:bg-emerald-600 text-white border border-emerald-400/50'
                          : 'bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-emerald-950'
                      }`}
                    >
                      {myPlayer?.ready ? '✓ Đã sẵn sàng (bấm để hủy)' : 'Sẵn sàng'}
                    </button>
                  )}
                </div>
              )}

              {/* PLAYING PHASE */}
              {state.phase === 'PLAYING' && (
                <div className="w-full max-w-md flex flex-col items-center gap-2.5 sm:gap-3">
                  {/* Turn indicator & 25s countdown bar */}
                  <div className="w-full max-w-xs space-y-1.5">
                    <div className="flex items-center justify-between text-xs sm:text-sm font-semibold px-1">
                      <span className={isMyTurn ? 'text-amber-300' : 'text-emerald-100'}>
                        {isMyTurn
                          ? '★ Lượt của bạn'
                          : currentTurnPlayer
                            ? `Lượt của ${currentTurnPlayer.name}`
                            : ''}
                      </span>
                      <span
                        className={`font-mono font-bold ${
                          remainingSeconds <= 5 ? 'text-rose-300' : 'text-amber-200'
                        }`}
                      >
                        {remainingSeconds}s
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-black/45 overflow-hidden border border-white/10">
                      <div
                        className={`h-full transition-[width] duration-100 ease-linear ${timerBarColor}`}
                        style={{ width: `${timerPercent}%` }}
                      />
                    </div>
                  </div>

                  {/* Chop callout banner */}
                  {state.chopNotice && (
                    <div className="px-3 py-1 rounded-full bg-amber-500/25 border border-amber-400/70 text-amber-200 text-xs sm:text-sm font-bold animate-bounce">
                      {state.chopNotice}
                    </div>
                  )}

                  {/* Played cards in center */}
                  <div className="min-h-[92px] sm:min-h-[112px] flex flex-col items-center justify-center">
                    {state.lastCombo ? (
                      <div className="flex flex-col items-center gap-1.5">
                        <div className="flex items-center justify-center">
                          {state.lastCombo.cards.map((card, idx) => (
                            <PlayingCard
                              key={card}
                              card={card}
                              size="sm"
                              className={idx === 0 ? '' : '-ml-4 sm:-ml-3'}
                            />
                          ))}
                        </div>
                        <span className="text-[11px] sm:text-xs text-emerald-100/85 bg-black/35 px-2.5 py-0.5 rounded-full border border-white/10">
                          {state.lastPlayedByName} • {COMBO_LABELS[state.lastCombo.type]}
                        </span>
                      </div>
                    ) : (
                      <div className="px-4 py-3 rounded-xl bg-black/25 border border-dashed border-emerald-400/30 text-xs sm:text-sm text-emerald-100/80">
                        {state.mustIncludeCard !== null
                          ? `Lượt đầu ván 1 — bắt buộc kèm ${formatCard(state.mustIncludeCard)}`
                          : 'Vòng mới — tự do ra bộ bài hợp lệ'}
                      </div>
                    )}
                  </div>

                  {/* Subtle last action ticker */}
                  {state.lastAction && (
                    <p className="text-[11px] sm:text-xs text-emerald-200/75 line-clamp-2 max-w-sm">
                      {state.lastAction}
                    </p>
                  )}
                </div>
              )}

              {/* FINISHED PHASE (Round Summary & Penalties) */}
              {state.phase === 'FINISHED' && state.roundResults && (
                <div className="w-full max-w-lg rounded-2xl bg-emerald-950/95 border border-amber-300/45 shadow-2xl p-4 sm:p-5 space-y-3.5 text-left max-h-[58dvh] overflow-y-auto">
                  <div className="text-center space-y-1">
                    <h2 className="text-lg sm:text-xl font-extrabold text-amber-300">
                      Kết quả Ván {state.roundNumber}
                    </h2>
                    {state.instantWin && (
                      <p className="text-xs sm:text-sm font-bold text-emerald-200 bg-amber-500/20 border border-amber-400/50 rounded-lg px-3 py-1.5 inline-block">
                        🎉 {state.instantWin.playerName} Tới trắng:{' '}
                        {INSTANT_WIN_LABELS[state.instantWin.type]}
                      </p>
                    )}
                  </div>

                  <div className="space-y-2">
                    {state.roundResults.map((entry) => (
                      <div
                        key={entry.playerId}
                        className={`rounded-xl p-2.5 sm:p-3 border ${
                          entry.rank === 1
                            ? 'bg-amber-400/15 border-amber-400/50'
                            : 'bg-black/35 border-emerald-700/50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-2">
                            <span
                              className={`text-xs font-extrabold px-2 py-0.5 rounded-md ${
                                entry.rank === 1
                                  ? 'bg-amber-400 text-emerald-950'
                                  : entry.rank === state.roundResults!.length
                                    ? 'bg-rose-600 text-white'
                                    : 'bg-emerald-700 text-emerald-100'
                              }`}
                            >
                              {entry.rankLabel}
                            </span>
                            <span className="font-semibold text-sm text-white">
                              {entry.playerName}
                              {entry.playerId === state.myPlayerId ? ' (Bạn)' : ''}
                            </span>
                          </div>

                          <span className="text-xs text-emerald-200/75">
                            {entry.remainingCards.length === 0
                              ? 'Hết bài'
                              : `Còn ${entry.remainingCards.length} lá`}
                          </span>
                        </div>

                        {/* Penalty badges (Thối 2 / Thối hàng / Cóng) */}
                        {entry.penalties.labels.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {entry.penalties.labels.map((label) => (
                              <span
                                key={label}
                                className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-rose-950 text-rose-200 border border-rose-500/60"
                              >
                                ⚠ {label}
                              </span>
                            ))}
                          </div>
                        )}

                        {/* Remaining cards preview */}
                        {entry.remainingCards.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1">
                            {entry.remainingCards.map((card) => (
                              <PlayingCard key={card} card={card} size="xs" />
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="pt-1 text-center">
                    {isHost ? (
                      <button
                        type="button"
                        onClick={onNewGame}
                        className="w-full py-2.5 rounded-xl bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-emerald-950 font-bold text-base shadow-lg transition cursor-pointer"
                      >
                        Ván mới
                      </button>
                    ) : (
                      <p className="text-xs text-emerald-200/75">
                        Đang chờ chủ phòng bấm &ldquo;Ván mới&rdquo;...
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Right Seat */}
            <div className="w-24 sm:w-36 flex justify-end shrink-0 z-10">
              {seats.right && (
                <SeatBadge
                  player={seats.right}
                  phase={state.phase}
                  isCurrentTurn={
                    state.phase === 'PLAYING' && state.currentTurnPlayerId === seats.right.id
                  }
                  isSpeaking={voice.speakingIds.has(seats.right.id)}
                  isLocallyMuted={voice.mutedPeerIds.has(seats.right.id)}
                  chatBubbleText={chatBubbles[seats.right.id]?.text ?? null}
                  onToggleMute={() => voice.toggleMutePeer(seats.right!.id)}
                  position="right"
                />
              )}
            </div>
          </div>

          {/* Bottom Self Seat Badge (with green speaking ring & 3s chat bubble) */}
          <div className="flex items-center justify-center gap-2 flex-wrap min-h-[34px] z-10">
            {myPlayer && (
              <div className="relative flex items-center gap-2">
                {myChatBubble && (
                  <div className="absolute bottom-full left-0 mb-2 z-30 max-w-[220px] px-3 py-1.5 rounded-2xl bg-white text-slate-900 text-xs font-semibold shadow-xl border border-amber-300/80 break-words pointer-events-none">
                    {myChatBubble}
                  </div>
                )}

                {/* Self Avatar with speaking green ring */}
                <div className="relative shrink-0">
                  {amISpeaking && (
                    <span
                      aria-hidden="true"
                      className="absolute -inset-1 rounded-full bg-emerald-400/40 animate-ping pointer-events-none"
                    />
                  )}
                  <div
                    className={`relative w-7 h-7 rounded-full flex items-center justify-center font-bold text-xs transition-all duration-150 ${
                      amISpeaking
                        ? 'ring-[3px] ring-emerald-400 shadow-[0_0_16px_rgba(52,211,153,0.95)] bg-emerald-600 text-white'
                        : 'bg-emerald-800 text-amber-200 border border-emerald-400/50'
                    }`}
                  >
                    {myInitial}
                  </div>
                </div>

                <div
                  className={`inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold border ${
                    isMyTurn
                      ? 'bg-amber-400 text-emerald-950 border-amber-300 shadow-[0_0_16px_rgba(251,191,36,0.5)]'
                      : 'bg-black/45 text-emerald-100 border-emerald-500/35'
                  }`}
                >
                  <span>{myPlayer.name} (Bạn)</span>
                  {myPlayer.isHost && <span className="opacity-80">• Chủ phòng</span>}
                  {state.phase === 'PLAYING' && myPlayer.passed && myPlayer.finishedRank === null && (
                    <span className="text-rose-300">• Đã bỏ lượt</span>
                  )}
                  {myPlayer.finishedRank !== null && (
                    <span className="font-extrabold">• {myPlayer.rankLabel}</span>
                  )}
                </div>
              </div>
            )}

            {actionError && (
              <span className="text-xs font-semibold px-3 py-1 rounded-full bg-rose-950/90 text-rose-200 border border-rose-500/50">
                {actionError}
              </span>
            )}

            {!actionError && moveValidation.hint && (
              <span
                className={`text-xs font-semibold px-3 py-1 rounded-full border ${
                  moveValidation.canPlay
                    ? 'bg-emerald-950/90 text-emerald-300 border-emerald-400/60'
                    : 'bg-black/60 text-amber-200/90 border-amber-400/35'
                }`}
              >
                {moveValidation.hint}
              </span>
            )}
          </div>
        </div>

        {/* Bottom Player Hand & Controls */}
        <section className="shrink-0 w-full max-w-4xl mx-auto pt-2 sm:pt-3 pb-1 flex flex-col items-center gap-2.5 sm:gap-3">
          {/* Hand of cards */}
          {displayedHand.length > 0 && (
            <div className="w-full overflow-x-auto pt-6 pb-1 px-2 flex justify-center">
              <div className="inline-flex items-end">
                {displayedHand.map((card, idx) => (
                  <PlayingCard
                    key={card}
                    card={card}
                    size="lg"
                    interactive={state.phase === 'PLAYING'}
                    selected={selected.includes(card)}
                    highlighted={
                      state.phase === 'PLAYING' &&
                      isMyTurn &&
                      state.mustIncludeCard === card
                    }
                    onClick={() => toggleCard(card)}
                    className={idx === 0 ? '' : handOverlapClass}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Action Controls */}
          {state.phase === 'PLAYING' && (
            <div className="flex items-center justify-center gap-2 sm:gap-3 flex-wrap pr-20 sm:pr-0">
              <button
                type="button"
                onClick={() => setSortMode((m) => (m === 'value' ? 'combo' : 'value'))}
                className="px-3.5 sm:px-4 py-2.5 rounded-xl bg-emerald-900/90 hover:bg-emerald-800 text-emerald-100 border border-emerald-500/40 text-xs sm:text-sm font-semibold transition cursor-pointer"
              >
                Xếp bài: {sortMode === 'value' ? 'Giá trị' : 'Theo bộ'}
              </button>

              {selected.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelected([])}
                  className="px-3 sm:px-3.5 py-2.5 rounded-xl bg-black/40 hover:bg-black/60 text-emerald-200 border border-emerald-700/60 text-xs sm:text-sm font-semibold transition cursor-pointer"
                >
                  Bỏ chọn ({selected.length})
                </button>
              )}

              <button
                type="button"
                disabled={!canPass}
                onClick={() => {
                  setSelected([]);
                  onPass();
                }}
                className="px-4 sm:px-5 py-2.5 rounded-xl bg-slate-800/90 hover:bg-slate-700 disabled:opacity-35 disabled:cursor-not-allowed text-white border border-slate-500/40 text-xs sm:text-sm font-bold transition cursor-pointer"
              >
                Bỏ lượt
              </button>

              <button
                type="button"
                disabled={!moveValidation.canPlay}
                onClick={handlePlay}
                className={`px-6 sm:px-8 py-2.5 rounded-xl font-extrabold text-sm sm:text-base shadow-lg transition ${
                  moveValidation.canPlay
                    ? moveValidation.isOutOfRoundChop
                      ? 'bg-gradient-to-r from-orange-400 to-rose-500 hover:from-orange-300 hover:to-rose-400 text-white shadow-rose-900/50 cursor-pointer'
                      : 'bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-emerald-950 shadow-amber-900/40 cursor-pointer'
                    : 'bg-emerald-950/60 text-emerald-500/60 border border-emerald-800/60 cursor-not-allowed'
                }`}
              >
                {moveValidation.isOutOfRoundChop ? 'Chặt!' : 'Đánh'}
              </button>
            </div>
          )}
        </section>
      </main>

      {/* Floating Dramatic Center Toast/Banner: CHẶT HEO! / TỚI TRẮNG! / CƯỚP VÒNG! */}
      {activeBanner && (
        <div
          key={activeBanner.id}
          role="status"
          aria-live="polite"
          className="fixed left-1/2 top-[42%] z-50 pointer-events-none animate-special-banner w-[calc(100vw-2rem)] max-w-md"
        >
          <div
            className={`rounded-2xl px-6 py-4 text-center border-2 shadow-[0_20px_50px_rgba(0,0,0,0.65)] backdrop-blur-md ${
              activeBanner.type === 'INSTANT_WIN'
                ? 'bg-gradient-to-r from-amber-300 via-yellow-400 to-amber-500 text-emerald-950 border-white/80'
                : activeBanner.type === 'STEAL_ROUND'
                  ? 'bg-gradient-to-r from-fuchsia-600 via-violet-600 to-indigo-700 text-white border-amber-300'
                  : 'bg-gradient-to-r from-orange-500 via-rose-600 to-red-700 text-white border-amber-300'
            }`}
          >
            <div className="text-2xl sm:text-3xl font-black tracking-wider drop-shadow">
              {activeBanner.type === 'INSTANT_WIN'
                ? `👑 ${activeBanner.title}`
                : activeBanner.type === 'STEAL_ROUND'
                  ? `⚡ ${activeBanner.title}`
                  : `🔥 ${activeBanner.title}`}
            </div>
            <p
              className={`mt-1 text-xs sm:text-sm font-bold ${
                activeBanner.type === 'INSTANT_WIN' ? 'text-emerald-950/90' : 'text-amber-100'
              }`}
            >
              {activeBanner.subtitle}
            </p>
          </div>
        </div>
      )}

      {/* Bottom-Right Realtime Chat Widget */}
      <ChatBox
        messages={chatMessages}
        myPlayerId={state.myPlayerId}
        isOpen={chatOpen}
        unreadCount={unreadChatCount}
        chatError={chatError}
        onToggleOpen={onToggleChatOpen}
        onSendMessage={onSendChat}
      />
    </div>
  );
}
