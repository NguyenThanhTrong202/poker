import { useEffect, useMemo, useRef, useState } from 'react';
import {
  type ChatMessage,
  type PublicPlayerView,
  type RoomStatePayload,
  type SpecialEventBanner,
  type XiDachSeatView,
  MIN_PLAYERS,
  XIDACH_DEALER_MIN_CHECK,
  XIDACH_MAX_CARDS,
  XIDACH_PLAYER_MIN_STAND,
} from '@tienlen/shared';
import { haptics } from '../audio/haptics';
import { SFX_LEVEL_LABELS, type SfxVolumeLevel, sfx } from '../audio/sfx';
import { type VoiceChatController } from '../voice/useVoiceChat';
import { ChatBox } from './ChatBox';
import { CardBack, PlayingCard } from './PlayingCard';

interface XiDachTableProps {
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
  onDraw: () => void;
  onStand: () => void;
  onClaimNatural: () => void;
  onRevealPlayer: (targetPlayerId: string) => void;
  onRevealAll: () => void;
  onSetDealer: (targetPlayerId: string) => void;
  onLeaveRoom: () => void;
  onToggleChatOpen: () => void;
  onSendChat: (text: string) => void;
}

function useMediaMatch(query: string): boolean {
  const [matches, setMatches] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia(query).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia(query);
    const update = () => setMatches(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, [query]);

  return matches;
}

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function formatPoints(pts: number): string {
  if (pts > 0) return `+${pts}đ`;
  return `${pts}đ`;
}

function getOutcomeBadge(seat: XiDachSeatView | undefined): { text: string; cls: string } | null {
  if (!seat || seat.scoreDelta === null) return null;
  if (seat.isDealer) {
    if (seat.scoreDelta > 0) {
      return { text: `Cái +${seat.scoreDelta}`, cls: 'bg-emerald-500 text-emerald-950' };
    }
    if (seat.scoreDelta < 0) {
      return { text: `Cái ${seat.scoreDelta}`, cls: 'bg-rose-600 text-white' };
    }
    return { text: 'Hòa 0', cls: 'bg-slate-600 text-white' };
  }

  if (seat.outcome === 'PLAYER_WIN') {
    return { text: `Thắng +${seat.scoreDelta}`, cls: 'bg-emerald-400 text-emerald-950' };
  }
  if (seat.outcome === 'DEALER_WIN') {
    return { text: `Thua ${seat.scoreDelta}`, cls: 'bg-rose-600 text-white' };
  }
  return { text: 'Hòa 0', cls: 'bg-slate-600 text-white' };
}

interface XiDachOpponentSeatProps {
  player: PublicPlayerView;
  seat: XiDachSeatView | undefined;
  phase: RoomStatePayload['phase'];
  isCurrentTurn: boolean;
  isSpeaking: boolean;
  isLocallyMuted: boolean;
  chatBubbleText: string | null;
  canRevealThisPlayer: boolean;
  dealerCanCheck: boolean;
  canAssignDealer: boolean;
  compactLandscape: boolean;
  position: 'top' | 'left' | 'right';
  onToggleMute: () => void;
  onRevealPlayer: () => void;
  onSetDealer: () => void;
}

function XiDachOpponentSeat({
  player,
  seat,
  phase,
  isCurrentTurn,
  isSpeaking,
  isLocallyMuted,
  chatBubbleText,
  canRevealThisPlayer,
  dealerCanCheck,
  canAssignDealer,
  compactLandscape,
  position,
  onToggleMute,
  onRevealPlayer,
  onSetDealer,
}: XiDachOpponentSeatProps) {
  const initial = player.name.trim().charAt(0).toUpperCase() || '?';
  const isDealer = seat?.isDealer ?? false;
  const outcomeBadge = getOutcomeBadge(seat);

  const bubblePos =
    position === 'top'
      ? 'top-full left-1/2 -translate-x-1/2 mt-1.5'
      : position === 'left'
        ? 'left-full top-1/2 -translate-y-1/2 ml-1.5'
        : 'right-full top-1/2 -translate-y-1/2 mr-1.5';

  return (
    <div
      className={`relative rounded-xl sm:rounded-2xl backdrop-blur-md transition-all duration-200 flex flex-col items-center gap-1 ${
        compactLandscape ? 'px-2 py-1' : 'px-2 py-1.5 sm:px-3.5 sm:py-2.5'
      } ${
        isCurrentTurn
          ? 'bg-emerald-900/95 border-2 border-amber-400 shadow-[0_0_20px_rgba(251,191,36,0.45)]'
          : player.isSpectating
            ? 'bg-black/45 border border-sky-400/45'
            : isDealer
              ? 'bg-black/55 border border-amber-400/55'
              : 'bg-black/45 border border-emerald-500/35'
      }`}
    >
      {/* 3s chat bubble */}
      {chatBubbleText && (
        <div
          className={`absolute ${bubblePos} z-30 max-w-[150px] sm:max-w-[200px] px-2.5 py-1 rounded-2xl bg-white text-slate-900 text-[11px] sm:text-xs font-semibold shadow-xl border border-amber-300/80 break-words pointer-events-none`}
        >
          {chatBubbleText}
        </div>
      )}

      {/* Header row: Avatar + Name + Points */}
      <div className="flex items-center gap-1.5 sm:gap-2">
        <div className="relative shrink-0">
          {isSpeaking && (
            <span
              aria-hidden="true"
              className="absolute -inset-1 rounded-full bg-emerald-400/35 animate-ping pointer-events-none"
            />
          )}
          <div
            className={`relative rounded-full flex items-center justify-center font-bold transition-all duration-150 ${
              compactLandscape ? 'w-6 h-6 text-[11px]' : 'w-7 h-7 sm:w-9 sm:h-9 text-xs sm:text-sm'
            } ${
              isSpeaking
                ? 'ring-[3px] ring-emerald-400 shadow-[0_0_16px_rgba(52,211,153,0.95)]'
                : ''
            } ${
              isDealer
                ? 'bg-amber-400 text-emerald-950'
                : 'bg-emerald-800 text-amber-200 border border-emerald-500/50'
            }`}
          >
            {initial}
          </div>

          <span
            className={`absolute -bottom-0.5 -left-0.5 w-2.5 h-2.5 rounded-full border-2 border-emerald-950 ${
              player.connected ? 'bg-emerald-400' : 'bg-rose-500'
            }`}
          />

          <button
            type="button"
            onClick={onToggleMute}
            title={isLocallyMuted ? `Bật tiếng ${player.name}` : `Tắt tiếng riêng ${player.name}`}
            aria-label={isLocallyMuted ? `Bật tiếng ${player.name}` : `Tắt tiếng ${player.name}`}
            className={`absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full flex items-center justify-center border shadow transition cursor-pointer ${
              isLocallyMuted
                ? 'bg-rose-600 text-white border-rose-300'
                : player.micOn
                  ? 'bg-emerald-600 text-white border-emerald-300'
                  : 'bg-slate-900/90 text-emerald-200 border-emerald-500/40'
            }`}
          >
            {isLocallyMuted ? (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" className="w-3 h-3" aria-hidden="true">
                <path d="M11 5L6 9H2v6h4l5 4V5z" />
                <line x1="23" y1="9" x2="17" y2="15" />
                <line x1="17" y1="9" x2="23" y2="15" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" className="w-3 h-3" aria-hidden="true">
                <path d="M11 5L6 9H2v6h4l5 4V5z" />
                <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
              </svg>
            )}
          </button>
        </div>

        <div className="min-w-0 text-left">
          <div className="flex items-center gap-1">
            <span className="font-semibold text-[11px] sm:text-xs text-white truncate max-w-[66px] sm:max-w-[100px]">
              {player.name}
            </span>
            {isDealer && (
              <span className="text-[9px] sm:text-[10px] px-1 py-0.5 rounded bg-amber-400 text-emerald-950 font-black shrink-0">
                👑 Cái
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 mt-0.5">
            <span
              className={`text-[10px] font-mono font-bold px-1.5 py-0.2 rounded ${
                player.points > 0
                  ? 'bg-emerald-500/25 text-emerald-300'
                  : player.points < 0
                    ? 'bg-rose-500/25 text-rose-300'
                    : 'bg-white/10 text-emerald-100/80'
              }`}
            >
              {formatPoints(player.points)}
            </span>

            {player.isSpectating && (
              <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded-full bg-sky-500/20 text-sky-200 border border-sky-400/45">
                Đang xem
              </span>
            )}

            {phase === 'WAITING' && !player.isSpectating && (
              <span
                className={`text-[9px] font-semibold px-1.5 py-0.5 rounded-full ${
                  player.ready
                    ? 'bg-emerald-500/25 text-emerald-300'
                    : 'bg-slate-700/60 text-slate-300'
                }`}
              >
                {player.isHost ? 'Chủ' : player.ready ? 'SS' : 'Chờ'}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Opponent cards (face-down CardBacks until revealed, then crisp PlayingCards) */}
      {phase !== 'WAITING' && !player.isSpectating && player.cardCount > 0 && (
        <div className="flex flex-col items-center gap-1">
          {seat?.revealedCards ? (
            <div className="flex items-center justify-center">
              {seat.revealedCards.map((card, idx) => (
                <PlayingCard
                  key={card}
                  card={card}
                  size="xs"
                  className={idx === 0 ? '' : '-ml-3 sm:-ml-2'}
                />
              ))}
            </div>
          ) : (
            <div className="flex items-center justify-center">
              {Array.from({ length: player.cardCount }, (_, idx) => (
                <CardBack
                  key={idx}
                  className={`w-6 h-9 sm:w-8 sm:h-11 ${idx === 0 ? '' : '-ml-2.5 sm:-ml-3'}`}
                />
              ))}
            </div>
          )}

          {/* Status / Revealed Score / Outcome pill */}
          <div className="flex items-center justify-center gap-1 flex-wrap">
            {seat?.revealedEval ? (
              <span
                className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                  seat.revealedEval.isBust
                    ? 'bg-rose-950 text-rose-200 border border-rose-500/60'
                    : seat.revealedEval.isNatural || seat.revealedEval.isNguLinh
                      ? 'bg-amber-400 text-emerald-950'
                      : 'bg-black/50 text-amber-200 border border-amber-400/35'
                }`}
              >
                {seat.revealedEval.label}
              </span>
            ) : (
              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-black/40 text-emerald-200/85">
                {seat?.status === 'PLAYING'
                  ? 'Đang rút...'
                  : seat?.status === 'DONE'
                    ? `Đã xong (${player.cardCount} lá)`
                    : `${player.cardCount} lá`}
              </span>
            )}

            {outcomeBadge && (
              <span className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded-full ${outcomeBadge.cls}`}>
                {outcomeBadge.text}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Dealer's individual "Xét riêng" button right on this opponent's seat */}
      {canRevealThisPlayer && (
        <button
          type="button"
          disabled={!dealerCanCheck}
          onClick={onRevealPlayer}
          title={
            dealerCanCheck
              ? `Xét riêng bài của ${player.name}`
              : `Cần đạt tối thiểu ${XIDACH_DEALER_MIN_CHECK} điểm để xét`
          }
          className="card-touch-safe mt-0.5 px-2.5 py-1 rounded-lg bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 disabled:opacity-40 disabled:cursor-not-allowed text-emerald-950 font-extrabold text-[11px] shadow transition cursor-pointer"
        >
          Xét riêng
        </button>
      )}

      {/* Host quick button to pass Nhà Cái between rounds */}
      {canAssignDealer && !isDealer && (
        <button
          type="button"
          onClick={onSetDealer}
          className="mt-0.5 px-2 py-0.5 rounded-md bg-amber-400/20 hover:bg-amber-400/35 text-amber-200 border border-amber-400/40 text-[10px] font-semibold transition cursor-pointer"
        >
          Chọn làm Cái
        </button>
      )}
    </div>
  );
}

export function XiDachTable({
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
  onDraw,
  onStand,
  onClaimNatural,
  onRevealPlayer,
  onRevealAll,
  onSetDealer,
  onLeaveRoom,
  onToggleChatOpen,
  onSendChat,
}: XiDachTableProps) {
  const [inviteCopied, setInviteCopied] = useState(false);
  const [remainingMs, setRemainingMs] = useState<number>(0);
  const [sfxLevel, setSfxLevel] = useState<SfxVolumeLevel>(() => sfx.getVolumeLevel());
  const [hapticsEnabled, setHapticsEnabled] = useState<boolean>(() => haptics.isEnabled());
  const [activeBanner, setActiveBanner] = useState<SpecialEventBanner | null>(null);
  const [turnFlashId, setTurnFlashId] = useState<number>(0);

  const isPhoneLandscape = useMediaMatch('(orientation: landscape) and (max-height: 540px)');

  const xiDach = state.xiDach;
  const myPlayer = state.players.find((p) => p.id === state.myPlayerId) ?? null;
  const isHost = myPlayer?.isHost ?? false;
  const isSpectating = myPlayer?.isSpectating ?? false;
  const isDealer = xiDach?.dealerId === state.myPlayerId;
  const mySeat = xiDach?.seats[state.myPlayerId];
  const myEval = xiDach?.myEval ?? null;
  const isMyTurn =
    state.phase === 'PLAYING' &&
    !isSpectating &&
    state.currentTurnPlayerId === state.myPlayerId;
  const currentTurnPlayer =
    state.players.find((p) => p.id === state.currentTurnPlayerId) ?? null;
  const dealerPlayer =
    state.players.find((p) => p.id === xiDach?.dealerId) ?? null;

  const amISpeaking = voice.speakingIds.has(state.myPlayerId);
  const myChatBubble = chatBubbles[state.myPlayerId]?.text ?? null;

  // Refs for sound & haptics transitions
  const prevRoundRef = useRef<number>(state.roundNumber);
  const prevPhaseRef = useRef(state.phase);
  const prevIsMyTurnRef = useRef<boolean>(isMyTurn);
  const prevTotalCardsRef = useRef<number>(
    state.players.reduce((sum, p) => sum + p.cardCount, 0),
  );
  const prevDoneCountRef = useRef<number>(
    xiDach
      ? Object.values(xiDach.seats).filter((s) => s.status === 'DONE').length
      : 0,
  );
  const lastSpecialEventIdRef = useRef<string | null>(state.specialEvent?.id ?? null);
  const lastTickSecondRef = useRef<string>('');
  const bannerTimerRef = useRef<number | null>(null);
  const turnFlashTimerRef = useRef<number | null>(null);
  const inviteTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const unlock = () => sfx.unlock();
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      if (bannerTimerRef.current) window.clearTimeout(bannerTimerRef.current);
      if (turnFlashTimerRef.current) window.clearTimeout(turnFlashTimerRef.current);
      if (inviteTimerRef.current) window.clearTimeout(inviteTimerRef.current);
    };
  }, []);

  // Turn arrival chime + haptic + 0.8s glow
  useEffect(() => {
    const wasMyTurn = prevIsMyTurnRef.current;
    prevIsMyTurnRef.current = isMyTurn;

    if (!wasMyTurn && isMyTurn && state.phase === 'PLAYING') {
      sfx.playYourTurn();
      haptics.vibrateYourTurn();
      setTurnFlashId((id) => id + 1);
      if (turnFlashTimerRef.current) window.clearTimeout(turnFlashTimerRef.current);
      turnFlashTimerRef.current = window.setTimeout(() => setTurnFlashId(0), 850);
    }
  }, [isMyTurn, state.phase]);

  // SFX & Banners on round/draw/stand/special events
  useEffect(() => {
    const prevRound = prevRoundRef.current;
    const prevPhase = prevPhaseRef.current;
    const prevTotalCards = prevTotalCardsRef.current;
    const prevDoneCount = prevDoneCountRef.current;

    const totalCards = state.players.reduce((sum, p) => sum + p.cardCount, 0);
    const doneCount = xiDach
      ? Object.values(xiDach.seats).filter((s) => s.status === 'DONE').length
      : 0;

    let playedSpecial = false;
    if (state.specialEvent && state.specialEvent.id !== lastSpecialEventIdRef.current) {
      lastSpecialEventIdRef.current = state.specialEvent.id;
      setActiveBanner(state.specialEvent);
      haptics.vibrateSpecialEvent();
      sfx.playVictory();
      playedSpecial = true;

      if (bannerTimerRef.current) window.clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = window.setTimeout(() => setActiveBanner(null), 2650);
    }

    if (state.roundNumber > prevRound && !playedSpecial) {
      sfx.playDeal();
    } else if (state.phase === 'FINISHED' && prevPhase === 'PLAYING' && !playedSpecial) {
      sfx.playVictory();
    } else if (state.phase === 'PLAYING' && totalCards > prevTotalCards && !playedSpecial) {
      sfx.playCardPlay();
    } else if (state.phase === 'PLAYING' && doneCount > prevDoneCount && !playedSpecial) {
      sfx.playPass();
    }

    prevRoundRef.current = state.roundNumber;
    prevPhaseRef.current = state.phase;
    prevTotalCardsRef.current = totalCards;
    prevDoneCountRef.current = doneCount;
  }, [state.roundNumber, state.phase, state.players, state.specialEvent, xiDach]);

  // Countdown timer synced to server clock
  const clockOffset = useMemo(() => state.serverNow - Date.now(), [state.serverNow]);
  useEffect(() => {
    if (state.phase !== 'PLAYING' || !state.turnDeadline) {
      setRemainingMs(0);
      return;
    }
    const update = () => {
      setRemainingMs(Math.max(0, state.turnDeadline! - (Date.now() + clockOffset)));
    };
    update();
    const timer = window.setInterval(update, 100);
    return () => window.clearInterval(timer);
  }, [state.phase, state.turnDeadline, clockOffset]);

  const remainingSeconds = Math.ceil(remainingMs / 1000);
  useEffect(() => {
    if (
      state.phase !== 'PLAYING' ||
      !state.turnDeadline ||
      remainingSeconds < 1 ||
      remainingSeconds > 5
    ) {
      return;
    }
    const key = `${state.turnDeadline}:${remainingSeconds}`;
    if (lastTickSecondRef.current === key) return;
    lastTickSecondRef.current = key;
    sfx.playTick(remainingSeconds);
  }, [state.phase, state.turnDeadline, remainingSeconds]);

  // Seat layout with self always at the bottom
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
    if (rotated.length === 1) return { top: rotated[0]!, left: null, right: null };
    if (rotated.length === 2) return { right: rotated[0]!, top: null, left: rotated[1]! };
    return {
      right: rotated[0] ?? null,
      top: rotated[1] ?? null,
      left: rotated[2] ?? null,
    };
  }, [state.players, state.myPlayerId]);

  const unreadyGuests = state.players.filter((p) => !p.isHost && !p.ready);
  const canStartGame =
    state.phase === 'WAITING' &&
    isHost &&
    state.players.length >= MIN_PLAYERS &&
    unreadyGuests.length === 0;

  const canClaimNatural =
    state.phase === 'PLAYING' &&
    !isSpectating &&
    !isDealer &&
    xiDach?.stage === 'PLAYERS_TURN' &&
    mySeat?.status !== 'REVEALED' &&
    Boolean(myEval?.isNatural);

  const canDraw =
    isMyTurn &&
    state.myHand.length < XIDACH_MAX_CARDS &&
    !(myEval?.isBust ?? false) &&
    !(myEval?.isNatural ?? false);

  const canStand =
    isMyTurn &&
    !isDealer &&
    xiDach?.stage === 'PLAYERS_TURN' &&
    Boolean(myEval?.canPlayerStand);

  const dealerCanCheck =
    isMyTurn &&
    isDealer &&
    xiDach?.stage === 'DEALER_TURN' &&
    Boolean(myEval?.canDealerCheck);

  const handleCopyInviteLink = async () => {
    const inviteUrl = `${window.location.origin}/?room=${state.roomCode}`;
    const ok = await copyTextSafe(inviteUrl);
    if (ok) {
      setInviteCopied(true);
      if (inviteTimerRef.current) window.clearTimeout(inviteTimerRef.current);
      inviteTimerRef.current = window.setTimeout(() => setInviteCopied(false), 2000);
    }
  };

  const handleCycleSfx = () => {
    const next = sfx.cycleVolumeLevel();
    setSfxLevel(next);
    if (next !== 'off') {
      sfx.unlock();
      sfx.playCardPlay();
    }
  };

  const handleToggleHaptics = () => {
    const next = !hapticsEnabled;
    haptics.setEnabled(next);
    setHapticsEnabled(next);
    if (next) haptics.vibrateCardTap();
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

  const myInitial = myPlayer?.name.trim().charAt(0).toUpperCase() || '?';
  const myOutcomeBadge = getOutcomeBadge(mySeat);

  const renderOpponent = (
    player: PublicPlayerView | null,
    position: 'top' | 'left' | 'right',
  ) => {
    if (!player) return null;
    const seat = xiDach?.seats[player.id];
    const canRevealThisPlayer =
      state.phase === 'PLAYING' &&
      isDealer &&
      xiDach?.stage === 'DEALER_TURN' &&
      !player.isSpectating &&
      seat?.status !== 'REVEALED';

    return (
      <XiDachOpponentSeat
        player={player}
        seat={seat}
        phase={state.phase}
        isCurrentTurn={state.phase === 'PLAYING' && state.currentTurnPlayerId === player.id}
        isSpeaking={voice.speakingIds.has(player.id)}
        isLocallyMuted={voice.mutedPeerIds.has(player.id)}
        chatBubbleText={chatBubbles[player.id]?.text ?? null}
        canRevealThisPlayer={canRevealThisPlayer}
        dealerCanCheck={dealerCanCheck}
        canAssignDealer={isHost && state.phase !== 'PLAYING'}
        compactLandscape={isPhoneLandscape}
        position={position}
        onToggleMute={() => voice.toggleMutePeer(player.id)}
        onRevealPlayer={() => {
          haptics.vibrateCardTap();
          onRevealPlayer(player.id);
        }}
        onSetDealer={() => onSetDealer(player.id)}
      />
    );
  };

  const renderMyScorePill = () => {
    if (!myEval) return null;
    let colorClass = 'bg-emerald-950/90 text-emerald-200 border-emerald-400/50';
    let extra = '';

    if (myEval.isBust) {
      colorClass = 'bg-rose-950 text-rose-200 border-rose-400/70';
    } else if (myEval.isNatural || myEval.isNguLinh) {
      colorClass = 'bg-gradient-to-r from-amber-300 to-amber-500 text-emerald-950 border-white/70';
    } else if (isDealer && myEval.score < XIDACH_DEALER_MIN_CHECK) {
      colorClass = 'bg-amber-950/90 text-amber-200 border-amber-400/50';
      extra = ` • Cần ≥ ${XIDACH_DEALER_MIN_CHECK}`;
    } else if (!isDealer && myEval.score < XIDACH_PLAYER_MIN_STAND) {
      colorClass = 'bg-amber-950/90 text-amber-200 border-amber-400/50';
      extra = ` • Cần ≥ ${XIDACH_PLAYER_MIN_STAND}`;
    }

    return (
      <span
        className={`inline-flex items-center px-3 py-1 rounded-full text-xs sm:text-sm font-extrabold border shadow ${colorClass}`}
      >
        {myEval.label}
        {extra}
      </span>
    );
  };

  return (
    <div className="h-[100dvh] w-full casino-felt flex flex-col overflow-hidden pb-[env(safe-area-inset-bottom)] select-none">
      {/* 0.8s Turn Glow Overlay */}
      {turnFlashId > 0 && (
        <div
          key={turnFlashId}
          aria-hidden="true"
          className="fixed inset-0 z-40 pointer-events-none animate-turn-edge-flash"
        />
      )}

      {/* Top Header Bar */}
      <header
        className={`shrink-0 flex items-center justify-between gap-1.5 bg-black/35 border-b border-emerald-500/20 ${
          isPhoneLandscape ? 'px-2 py-1' : 'px-2 sm:px-5 py-1.5 sm:py-2'
        }`}
      >
        <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 sm:py-1 rounded-lg bg-amber-400/20 border border-amber-300/45 text-[11px] sm:text-xs font-extrabold text-amber-200 shrink-0">
            🃏 Xì Dách
          </span>

          <div className="inline-flex items-center gap-1.5 px-2 sm:px-3 py-0.5 sm:py-1 rounded-lg bg-emerald-950/90 border border-amber-300/35">
            <span className="font-mono font-extrabold text-xs sm:text-base tracking-widest text-amber-300">
              {state.roomCode}
            </span>
            <button
              type="button"
              onClick={() => void handleCopyInviteLink()}
              className="text-[10px] sm:text-[11px] font-semibold px-1.5 sm:px-2 py-0.5 rounded bg-amber-400/25 hover:bg-amber-400/35 text-amber-200 transition cursor-pointer shrink-0"
            >
              {inviteCopied ? '✓ Đã chép' : 'Mời bạn'}
            </button>
          </div>

          {state.roundNumber > 0 && !isPhoneLandscape && (
            <span className="text-xs font-semibold px-2 py-1 rounded-lg bg-black/35 text-emerald-200 border border-emerald-700/50 hidden md:inline-flex">
              Ván {state.roundNumber}
            </span>
          )}

          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              connected ? 'bg-emerald-400' : 'bg-rose-400 animate-pulse'
            }`}
          />
        </div>

        {/* Audio, Haptics, Mic, Leave */}
        <div className="flex items-center gap-1 sm:gap-2">
          <button
            type="button"
            onClick={handleCycleSfx}
            aria-label={`Âm lượng SFX: ${SFX_LEVEL_LABELS[sfxLevel]}`}
            className={`inline-flex items-center gap-1 px-2 py-1 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold border transition cursor-pointer ${
              sfxLevel === 'off'
                ? 'bg-black/45 text-slate-400 border-slate-600/50'
                : 'bg-emerald-900/85 text-amber-200 border-amber-300/45'
            }`}
          >
            <span>🔊 {SFX_LEVEL_LABELS[sfxLevel]}</span>
          </button>

          <button
            type="button"
            onClick={handleToggleHaptics}
            aria-label={hapticsEnabled ? 'Tắt rung' : 'Bật rung'}
            className={`inline-flex items-center gap-1 px-2 py-1 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold border transition cursor-pointer ${
              hapticsEnabled
                ? 'bg-emerald-900/80 text-emerald-100 border-emerald-400/45'
                : 'bg-black/45 text-slate-400 border-slate-600/50'
            }`}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="w-3.5 h-3.5" aria-hidden="true">
              <rect x="7" y="4" width="10" height="16" rx="2" />
              <path d="M3 8v8" />
              <path d="M21 8v8" />
              {!hapticsEnabled && <line x1="2" y1="2" x2="22" y2="22" />}
            </svg>
            <span className="hidden md:inline">{hapticsEnabled ? 'Rung' : 'Tắt'}</span>
          </button>

          <button
            type="button"
            disabled={voice.requestingMic}
            onClick={() => void voice.toggleMic()}
            className={`inline-flex items-center gap-1 px-2 sm:px-3 py-1 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold border transition cursor-pointer ${
              voice.isMicLive
                ? 'bg-emerald-600 text-white border-emerald-300 shadow-[0_0_12px_rgba(52,211,153,0.45)]'
                : 'bg-black/45 text-emerald-100 border-emerald-600/50'
            }`}
          >
            <span>{voice.isMicLive ? '🎙 Bật' : '🎙 Tắt'}</span>
          </button>

          <button
            type="button"
            onClick={onLeaveRoom}
            className="text-[11px] sm:text-xs font-medium px-2 sm:px-3 py-1 sm:py-1.5 rounded-lg bg-rose-950/70 hover:bg-rose-900/90 text-rose-200 border border-rose-500/35 transition cursor-pointer"
          >
            <span className="hidden sm:inline">Rời phòng</span>
            <span className="sm:hidden">Rời</span>
          </button>
        </div>
      </header>

      {!connected && (
        <div
          role="status"
          className="shrink-0 bg-amber-500/20 border-b border-amber-400/40 px-3 py-0.5 text-center text-[11px] font-semibold text-amber-200"
        >
          Mạng không ổn định — đang tự động kết nối lại vào bàn...
        </div>
      )}

      {voice.micError && (
        <div
          role="alert"
          className="shrink-0 mx-3 sm:mx-auto sm:max-w-xl mt-1.5 px-3 py-1.5 rounded-xl bg-rose-950/95 border border-rose-400/60 text-xs text-rose-100 flex items-center justify-between gap-2 z-30"
        >
          <span>🎙 {voice.micError}</span>
          <button
            type="button"
            onClick={voice.dismissMicError}
            className="px-2 py-0.5 rounded bg-rose-800 text-xs font-semibold cursor-pointer"
          >
            Đóng
          </button>
        </div>
      )}

      {/* Main Casino Felt Table */}
      <main
        className={`flex-1 min-h-0 relative flex flex-col justify-between ${
          isPhoneLandscape ? 'px-2 py-1 gap-1' : 'p-1.5 sm:p-4'
        }`}
      >
        <div
          className={`relative flex-1 min-h-0 max-w-5xl w-full mx-auto casino-table-oval flex flex-col justify-between ${
            isPhoneLandscape
              ? 'rounded-2xl px-2.5 py-1.5'
              : 'rounded-[1.75rem] sm:rounded-[4rem] p-2 sm:p-5'
          }`}
        >
          {/* Top Opponent */}
          <div className="flex justify-center items-start min-h-[40px] z-10">
            {renderOpponent(seats.top, 'top') ?? (
              <div className="text-xs text-emerald-200/35 pt-1">
                {state.phase === 'WAITING' ? 'Ghế trống' : ''}
              </div>
            )}
          </div>

          {/* Middle Row: Left Seat | Center Area | Right Seat */}
          <div className="flex-1 min-h-0 flex items-center justify-between gap-1.5 sm:gap-4 my-1">
            <div className="w-[100px] sm:w-44 flex justify-start shrink-0 z-10">
              {renderOpponent(seats.left, 'left')}
            </div>

            {/* Center Info / Waiting / Round Summary */}
            <div className="flex-1 min-w-0 flex flex-col items-center justify-center text-center gap-2 z-10">
              {/* WAITING */}
              {state.phase === 'WAITING' && (
                <div
                  className={`w-full max-w-sm rounded-2xl bg-black/40 border border-amber-300/25 backdrop-blur-sm ${
                    isPhoneLandscape ? 'p-2.5 space-y-2' : 'p-4 sm:p-5 space-y-3.5'
                  }`}
                >
                  <div className="space-y-1">
                    <p className="text-[11px] uppercase tracking-widest text-emerald-200/75">
                      Xì Dách • Phòng chờ ({state.players.length}/4)
                    </p>
                    <p className="font-mono text-2xl sm:text-3xl font-black tracking-[0.28em] text-amber-300">
                      {state.roomCode}
                    </p>
                    <p className="text-xs text-amber-200/90">
                      👑 Nhà Cái hiện tại:{' '}
                      <span className="font-bold text-amber-300">
                        {dealerPlayer?.name ?? 'Chủ phòng'}
                      </span>
                    </p>
                  </div>

                  {/* Host can pick Dealer directly in Waiting Room */}
                  {isHost && state.players.length >= 2 && (
                    <div className="flex items-center justify-center gap-1.5 flex-wrap">
                      <span className="text-[11px] text-emerald-200/75">Đổi Cái:</span>
                      {state.players.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => onSetDealer(p.id)}
                          className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border transition cursor-pointer ${
                            p.id === xiDach?.dealerId
                              ? 'bg-amber-400 text-emerald-950 border-amber-300'
                              : 'bg-black/40 text-emerald-100 border-emerald-600/50 hover:border-amber-300/60'
                          }`}
                        >
                          {p.name}
                        </button>
                      ))}
                    </div>
                  )}

                  {isHost ? (
                    <div className="space-y-1.5">
                      <button
                        type="button"
                        disabled={!canStartGame}
                        onClick={onStartGame}
                        className="w-full py-2.5 sm:py-3 rounded-xl bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 disabled:opacity-45 disabled:cursor-not-allowed text-emerald-950 font-bold text-sm sm:text-base shadow-lg transition cursor-pointer"
                      >
                        Bắt đầu ván Xì Dách
                      </button>
                      {!canStartGame && (
                        <p className="text-[11px] text-amber-200/80">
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
                      className={`w-full py-2.5 sm:py-3 rounded-xl font-bold text-sm sm:text-base shadow-lg transition cursor-pointer ${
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

              {/* PLAYING */}
              {state.phase === 'PLAYING' && xiDach && (
                <div className="w-full max-w-xs flex flex-col items-center gap-2">
                  {/* Turn & 25s Countdown */}
                  <div className="w-full space-y-1">
                    <div className="flex items-center justify-between text-xs sm:text-sm font-semibold px-1 gap-1">
                      <span className={`truncate ${isMyTurn ? 'text-amber-300' : 'text-emerald-100'}`}>
                        {isMyTurn
                          ? isDealer
                            ? '★ Lượt Nhà Cái (Bạn)'
                            : '★ Lượt của bạn'
                          : currentTurnPlayer
                            ? `Lượt của ${currentTurnPlayer.name}`
                            : ''}
                      </span>
                      <span
                        className={`font-mono font-bold shrink-0 ${
                          remainingSeconds <= 5 ? 'text-rose-300' : 'text-amber-200'
                        }`}
                      >
                        {remainingSeconds}s
                      </span>
                    </div>
                    <div className="w-full h-1.5 sm:h-2 rounded-full bg-black/45 overflow-hidden border border-white/10">
                      <div
                        className={`h-full transition-[width] duration-100 ease-linear ${timerBarColor}`}
                        style={{ width: `${timerPercent}%` }}
                      />
                    </div>
                  </div>

                  {/* Deck Pile & Stage Pill */}
                  <div className="inline-flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-black/35 border border-emerald-400/30">
                    <CardBack className="w-6 h-8 rounded-[4px]" />
                    <div className="text-left">
                      <p className="text-[11px] font-bold text-amber-200">
                        Nọc bài: {xiDach.deckRemaining} lá
                      </p>
                      <p className="text-[10px] text-emerald-200/80">
                        {xiDach.stage === 'PLAYERS_TURN'
                          ? 'Nhà Con rút bài (≥ 16 để Dằn)'
                          : 'Nhà Cái rút / Xét riêng / Xét tất cả'}
                      </p>
                    </div>
                  </div>

                  {state.lastAction && !isPhoneLandscape && (
                    <p className="text-[11px] sm:text-xs text-emerald-100/80 line-clamp-2">
                      {state.lastAction}
                    </p>
                  )}
                </div>
              )}

              {/* FINISHED — Xì Dách Round Summary */}
              {state.phase === 'FINISHED' && xiDach && (
                <div
                  className={`w-full max-w-md rounded-2xl bg-emerald-950/95 border border-amber-300/45 shadow-2xl text-left overflow-y-auto ${
                    isPhoneLandscape
                      ? 'p-2.5 space-y-2 max-h-[60dvh]'
                      : 'p-3.5 sm:p-4 space-y-2.5 max-h-[54dvh]'
                  }`}
                >
                  <div className="text-center">
                    <h2 className="text-base sm:text-lg font-extrabold text-amber-300">
                      Kết quả Xì Dách • Ván {state.roundNumber}
                    </h2>
                    {state.lastAction && (
                      <p className="text-[11px] text-emerald-200/80 mt-0.5">
                        {state.lastAction}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    {state.players
                      .filter((p) => !p.isSpectating)
                      .map((p) => {
                        const seat = xiDach.seats[p.id];
                        const badge = getOutcomeBadge(seat);
                        return (
                          <div
                            key={p.id}
                            className={`rounded-xl p-2 border flex items-center justify-between gap-2 ${
                              seat?.isDealer
                                ? 'bg-amber-400/15 border-amber-400/50'
                                : 'bg-black/35 border-emerald-700/50'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-bold text-xs sm:text-sm text-white">
                                  {p.name}
                                  {p.id === state.myPlayerId ? ' (Bạn)' : ''}
                                </span>
                                {seat?.isDealer && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-400 text-emerald-950 font-black">
                                    👑 Nhà Cái
                                  </span>
                                )}
                                {seat?.revealedEval && (
                                  <span className="text-[11px] font-bold text-amber-200">
                                    {seat.revealedEval.label}
                                  </span>
                                )}
                              </div>
                              {seat?.outcomeReason && (
                                <p className="text-[10px] text-emerald-200/75 mt-0.5">
                                  {seat.outcomeReason}
                                </p>
                              )}
                            </div>

                            <div className="flex flex-col items-end gap-0.5 shrink-0">
                              {badge && (
                                <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full ${badge.cls}`}>
                                  {badge.text}
                                </span>
                              )}
                              <span className="text-[10px] font-mono text-emerald-200/80">
                                Tổng: {formatPoints(p.points)}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                  </div>

                  {/* Host: switch dealer or start new round */}
                  {isHost ? (
                    <div className="space-y-2 pt-1">
                      <div className="flex items-center justify-center gap-1.5 flex-wrap">
                        <span className="text-[11px] text-emerald-200/75">Đổi Nhà Cái:</span>
                        {state.players.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => onSetDealer(p.id)}
                            className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border transition cursor-pointer ${
                              p.id === xiDach.dealerId
                                ? 'bg-amber-400 text-emerald-950 border-amber-300'
                                : 'bg-black/40 text-emerald-100 border-emerald-600/50 hover:border-amber-300/60'
                            }`}
                          >
                            {p.name}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={onNewGame}
                        className="w-full py-2.5 rounded-xl bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-emerald-950 font-bold text-sm sm:text-base shadow-lg transition cursor-pointer"
                      >
                        Ván mới
                      </button>
                    </div>
                  ) : (
                    <p className="text-center text-xs text-emerald-200/75 pt-1">
                      Đang chờ chủ phòng bấm &ldquo;Ván mới&rdquo;...
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="w-[100px] sm:w-44 flex justify-end shrink-0 z-10">
              {renderOpponent(seats.right, 'right')}
            </div>
          </div>

          {/* Bottom Self Info Strip inside oval */}
          <div className="flex items-center justify-center gap-2 flex-wrap min-h-[28px] z-10">
            {myPlayer && (
              <div className="relative flex items-center gap-1.5">
                {myChatBubble && (
                  <div className="absolute bottom-full left-0 mb-2 z-30 max-w-[200px] px-2.5 py-1 rounded-2xl bg-white text-slate-900 text-xs font-semibold shadow-xl border border-amber-300/80 break-words pointer-events-none">
                    {myChatBubble}
                  </div>
                )}

                <div className="relative shrink-0">
                  {amISpeaking && (
                    <span
                      aria-hidden="true"
                      className="absolute -inset-1 rounded-full bg-emerald-400/40 animate-ping pointer-events-none"
                    />
                  )}
                  <div
                    className={`relative w-6 h-6 sm:w-7 sm:h-7 rounded-full flex items-center justify-center font-bold text-xs ${
                      amISpeaking
                        ? 'ring-[3px] ring-emerald-400 bg-emerald-600 text-white'
                        : isDealer
                          ? 'bg-amber-400 text-emerald-950'
                          : 'bg-emerald-800 text-amber-200 border border-emerald-400/50'
                    }`}
                  >
                    {myInitial}
                  </div>
                </div>

                <div
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 sm:py-1 rounded-full text-[11px] sm:text-xs font-semibold border transition-all duration-200 ${
                    isMyTurn
                      ? `bg-amber-400 text-emerald-950 border-amber-300 ${
                          turnFlashId > 0 ? 'ring-4 ring-amber-200 scale-105' : ''
                        }`
                      : 'bg-black/45 text-emerald-100 border-emerald-500/35'
                  }`}
                >
                  <span>{myPlayer.name} (Bạn)</span>
                  {isDealer && <span className="font-black">👑 Nhà Cái</span>}
                  {isSpectating && <span className="text-sky-300 font-bold">• Đang xem</span>}
                  <span className="font-mono opacity-90">• {formatPoints(myPlayer.points)}</span>
                </div>
              </div>
            )}

            {myOutcomeBadge && (
              <span className={`text-xs font-extrabold px-2.5 py-0.5 rounded-full ${myOutcomeBadge.cls}`}>
                {myOutcomeBadge.text}
              </span>
            )}

            {actionError && (
              <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-rose-950/90 text-rose-200 border border-rose-500/50">
                {actionError}
              </span>
            )}
          </div>
        </div>

        {/* Bottom Self Hand (2-5 big sharp cards), Live Score Pill & Actions */}
        <section
          className={`shrink-0 w-full max-w-4xl mx-auto flex flex-col items-center ${
            isPhoneLandscape ? 'gap-1 pt-0.5' : 'gap-2 pt-2 pb-1'
          }`}
        >
          {isSpectating && (
            <div className="w-full max-w-lg px-3 py-2 rounded-xl bg-sky-950/80 border border-sky-400/45 text-center text-xs sm:text-sm font-medium text-sky-100 shadow-lg pr-12 sm:pr-3">
              👀{' '}
              {state.phase === 'PLAYING'
                ? 'Ván Xì Dách đang diễn ra — Bạn đang xem và sẽ tự vào chơi ở ván sau'
                : 'Đang chờ chủ phòng bấm Ván mới để bạn vào chơi cùng'}
            </div>
          )}

          {!isSpectating && state.myHand.length > 0 && (
            <div
              className={`w-full flex items-center justify-center gap-3 sm:gap-5 flex-wrap ${
                isPhoneLandscape ? 'flex-row' : 'flex-col sm:flex-row'
              }`}
            >
              {/* Player's 2..5 Big Sharp Cards + Score Badge */}
              <div className="flex items-center gap-3">
                <div className="inline-flex items-end">
                  {state.myHand.map((card, idx) => (
                    <PlayingCard
                      key={card}
                      card={card}
                      size={isPhoneLandscape ? 'sm' : 'lg'}
                      className={`animate-card-draw ${idx === 0 ? '' : '-ml-3 sm:-ml-4'}`}
                    />
                  ))}
                </div>
                {renderMyScorePill()}
              </div>

              {/* Action Buttons (Rút bài / Dằn / Khui ngay / Xét tất cả) */}
              {state.phase === 'PLAYING' && (
                <div className="flex items-center justify-center gap-2 sm:gap-3 flex-wrap pr-12 sm:pr-0">
                  {canClaimNatural && (
                    <button
                      type="button"
                      onClick={() => {
                        haptics.vibrateSpecialEvent();
                        onClaimNatural();
                      }}
                      className="card-touch-safe px-5 py-2.5 sm:py-3 rounded-xl bg-gradient-to-r from-amber-300 via-yellow-400 to-amber-500 hover:from-amber-200 hover:to-amber-400 text-emerald-950 font-black text-sm sm:text-base shadow-xl shadow-amber-900/40 animate-pulse cursor-pointer"
                    >
                      ✨ Khui ngay ({myEval?.label})
                    </button>
                  )}

                  {isMyTurn && (
                    <>
                      <button
                        type="button"
                        disabled={!canDraw}
                        onClick={() => {
                          haptics.vibrateCardTap();
                          onDraw();
                        }}
                        className="card-touch-safe px-5 sm:px-7 py-2.5 sm:py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-35 disabled:cursor-not-allowed text-white font-extrabold text-sm sm:text-base shadow-lg border border-emerald-300/60 transition cursor-pointer"
                      >
                        Rút bài ({state.myHand.length}/{XIDACH_MAX_CARDS})
                      </button>

                      {!isDealer ? (
                        <button
                          type="button"
                          disabled={!canStand}
                          onClick={() => {
                            haptics.vibrateCardTap();
                            onStand();
                          }}
                          title={
                            canStand
                              ? 'Dừng rút bài (Dằn)'
                              : `Cần đạt ít nhất ${XIDACH_PLAYER_MIN_STAND} điểm mới được Dằn`
                          }
                          className={`card-touch-safe px-6 sm:px-8 py-2.5 sm:py-3 rounded-xl font-extrabold text-sm sm:text-base shadow-lg transition ${
                            canStand
                              ? 'bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-emerald-950 cursor-pointer'
                              : 'bg-emerald-950/60 text-emerald-500/60 border border-emerald-800/60 cursor-not-allowed'
                          }`}
                        >
                          Dằn
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={!dealerCanCheck}
                          onClick={() => {
                            haptics.vibrateCardTap();
                            onRevealAll();
                          }}
                          title={
                            dealerCanCheck
                              ? 'Mở bài toàn bộ Nhà Con còn lại'
                              : `Nhà Cái cần ít nhất ${XIDACH_DEALER_MIN_CHECK} điểm mới được xét`
                          }
                          className={`card-touch-safe px-5 sm:px-7 py-2.5 sm:py-3 rounded-xl font-extrabold text-sm sm:text-base shadow-lg transition ${
                            dealerCanCheck
                              ? 'bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-emerald-950 cursor-pointer'
                              : 'bg-emerald-950/60 text-emerald-500/60 border border-emerald-800/60 cursor-not-allowed'
                          }`}
                        >
                          Xét tất cả
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      </main>

      {/* Special Event Floating Banner: XÌ BÀNG! / XÌ DÁCH! / NGŨ LINH! */}
      {activeBanner && (
        <div
          key={activeBanner.id}
          role="status"
          aria-live="polite"
          className="fixed left-1/2 top-[42%] z-50 pointer-events-none animate-special-banner w-[calc(100vw-2rem)] max-w-md"
        >
          <div className="rounded-2xl px-6 py-4 text-center border-2 border-white/80 bg-gradient-to-r from-amber-300 via-yellow-400 to-amber-500 text-emerald-950 shadow-[0_20px_50px_rgba(0,0,0,0.65)]">
            <div className="text-2xl sm:text-3xl font-black tracking-wider drop-shadow">
              {activeBanner.type === 'NGU_LINH' ? `🔥 ${activeBanner.title}` : `👑 ${activeBanner.title}`}
            </div>
            <p className="mt-1 text-xs sm:text-sm font-bold text-emerald-950/90">
              {activeBanner.subtitle}
            </p>
          </div>
        </div>
      )}

      {/* Realtime Chat Widget */}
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
