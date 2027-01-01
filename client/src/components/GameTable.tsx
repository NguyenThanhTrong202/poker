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
  suggestSelection,
} from '@tienlen/shared';
import { haptics } from '../audio/haptics';
import { SFX_LEVEL_LABELS, type SfxVolumeLevel, sfx } from '../audio/sfx';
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
  const [inviteCopied, setInviteCopied] = useState(false);
  const [remainingMs, setRemainingMs] = useState<number>(0);
  const [sfxLevel, setSfxLevel] = useState<SfxVolumeLevel>(() => sfx.getVolumeLevel());
  const [hapticsEnabled, setHapticsEnabled] = useState<boolean>(() => haptics.isEnabled());
  const [activeBanner, setActiveBanner] = useState<SpecialEventBanner | null>(null);
  const [turnFlashId, setTurnFlashId] = useState<number>(0);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [dismissedRotateHint, setDismissedRotateHint] = useState<boolean>(false);

  // Specialized viewport detection:
  // - Phone Landscape: @media (orientation: landscape) and (max-height: 540px)
  // - Phone Portrait:  @media (orientation: portrait) and (max-width: 639px)
  const isPhoneLandscape = useMediaMatch('(orientation: landscape) and (max-height: 540px)');
  const isPhonePortrait = useMediaMatch('(orientation: portrait) and (max-width: 639px)');

  const myPlayer = state.players.find((p) => p.id === state.myPlayerId) ?? null;
  const isHost = myPlayer?.isHost ?? false;
  const isSpectating = myPlayer?.isSpectating ?? false;
  const isMyTurn =
    state.phase === 'PLAYING' &&
    !isSpectating &&
    state.currentTurnPlayerId === state.myPlayerId;
  const currentTurnPlayer =
    state.players.find((p) => p.id === state.currentTurnPlayerId) ?? null;
  const amISpeaking = voice.speakingIds.has(state.myPlayerId);
  const myChatBubble = chatBubbles[state.myPlayerId]?.text ?? null;

  // Refs to detect live transitions for Web Audio SFX, Haptics & banners without firing on reconnect
  const prevRoundRef = useRef<number>(state.roundNumber);
  const prevPhaseRef = useRef(state.phase);
  const prevIsMyTurnRef = useRef<boolean>(isMyTurn);
  const prevComboSigRef = useRef<string>(
    state.lastCombo ? `${state.lastPlayedBy}:${state.lastCombo.cards.join(',')}` : '',
  );
  const prevPassedCountRef = useRef<number>(
    state.players.filter((p) => p.passed).length,
  );
  const lastSpecialEventIdRef = useRef<string | null>(state.specialEvent?.id ?? null);
  const lastTickSecondRef = useRef<string>('');
  const bannerTimerRef = useRef<number | null>(null);
  const turnFlashTimerRef = useRef<number | null>(null);
  const inviteTimerRef = useRef<number | null>(null);

  // Unlock SFX AudioContext & track fullscreen state
  useEffect(() => {
    const unlock = () => sfx.unlock();
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };

    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
    document.addEventListener('fullscreenchange', onFullscreenChange);

    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      if (bannerTimerRef.current) window.clearTimeout(bannerTimerRef.current);
      if (turnFlashTimerRef.current) window.clearTimeout(turnFlashTimerRef.current);
      if (inviteTimerRef.current) window.clearTimeout(inviteTimerRef.current);
    };
  }, []);

  // Trigger turn bell + haptic [120, 60, 120] + 0.8s visual glow when turn arrives
  useEffect(() => {
    const wasMyTurn = prevIsMyTurnRef.current;
    prevIsMyTurnRef.current = isMyTurn;

    if (!wasMyTurn && isMyTurn && state.phase === 'PLAYING') {
      sfx.playYourTurn();
      haptics.vibrateYourTurn();
      setTurnFlashId((id) => id + 1);
      if (turnFlashTimerRef.current) {
        window.clearTimeout(turnFlashTimerRef.current);
      }
      turnFlashTimerRef.current = window.setTimeout(() => {
        setTurnFlashId(0);
      }, 850);
    }
  }, [isMyTurn, state.phase]);

  // Trigger procedural Web Audio SFX, special haptics & floating banners on gameplay transitions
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
      haptics.vibrateSpecialEvent();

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
    if (
      state.phase !== 'PLAYING' ||
      !myPlayer ||
      myPlayer.isSpectating ||
      myPlayer.finishedRank !== null
    ) {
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
    if (state.phase !== 'PLAYING' || isSpectating) return;
    haptics.vibrateCardTap();

    setSelected((prev) => {
      // Manual fine-tuning when cards are already selected, or when opening a new round
      if (prev.length > 0 || state.lastCombo === null) {
        return prev.includes(card)
          ? prev.filter((id) => id !== card)
          : [...prev, card];
      }

      // Smart Auto-Select on first tap against opponent's lastCombo
      const outOfRound = !isMyTurn;
      if (outOfRound && state.lastPlayedBy === state.myPlayerId) {
        return [card];
      }
      return suggestSelection(state.myHand, card, state.lastCombo, { outOfRound });
    });
  };

  const handlePlay = () => {
    if (!moveValidation.canPlay) return;
    onPlayCards(selected);
    setSelected([]);
  };

  const handleCopyInviteLink = async () => {
    const inviteUrl = `${window.location.origin}/?room=${state.roomCode}`;
    const ok = await copyTextSafe(inviteUrl);
    if (ok) {
      setInviteCopied(true);
      if (inviteTimerRef.current) window.clearTimeout(inviteTimerRef.current);
      inviteTimerRef.current = window.setTimeout(() => setInviteCopied(false), 2000);
    }
  };

  const handleToggleFullscreenLandscape = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        try {
          screen.orientation?.unlock?.();
        } catch {
          // Ignore unsupported orientation unlock
        }
        return;
      }
      await document.documentElement.requestFullscreen?.();
      try {
        const orientation = screen.orientation as ScreenOrientation & {
          lock?: (mode: string) => Promise<void>;
        };
        await orientation?.lock?.('landscape');
      } catch {
        // Safely ignore on iOS Safari / desktop browsers
      }
    } catch {
      // Safely ignore when fullscreen API is unavailable
    }
  };

  const remainingSeconds = Math.ceil(remainingMs / 1000);

  // Countdown warning tick during the last 5 seconds of a turn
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
    if (next) {
      haptics.vibrateCardTap();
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

  // PC single-row overlap (adjusted for enlarged 82-88px cards so all 13 fit spaciously)
  const desktopHandOverlapClass =
    displayedHand.length >= 11
      ? '-ml-7 md:-ml-6'
      : displayedHand.length >= 8
        ? '-ml-5 md:-ml-4'
        : '-ml-2';

  // Phone Landscape dynamic 1-row overlap (64px cards: 13 cards -> 64 + 12*44 = 592px, never overflows)
  const landscapeHandOverlapClass =
    displayedHand.length >= 13
      ? '-ml-[20px]'
      : displayedHand.length >= 11
        ? '-ml-[15px]'
        : displayedHand.length >= 9
          ? '-ml-[10px]'
          : '-ml-1';

  // Phone Portrait (<640px) stacked 2-row hand when > 7 cards; 1 centered row when <= 7 cards
  const mobilePortraitRows = useMemo(() => {
    if (displayedHand.length <= 7) {
      return [displayedHand];
    }
    const topCount = Math.ceil(displayedHand.length / 2);
    return [displayedHand.slice(0, topCount), displayedHand.slice(topCount)];
  }, [displayedHand]);

  const getPortraitRowOverlap = (count: number): string => {
    if (count >= 7) return '-ml-2.5';
    if (count === 6) return '-ml-1.5';
    return '-ml-0.5';
  };

  const myInitial = myPlayer?.name.trim().charAt(0).toUpperCase() || '?';

  const renderActionButtons = (compact = false) => (
    <div
      className={`flex items-center justify-center flex-wrap ${
        compact ? 'gap-1.5' : 'w-full gap-1.5 sm:gap-3 pl-1 pr-12 sm:px-0'
      }`}
    >
      <button
        type="button"
        onClick={() => setSortMode((m) => (m === 'value' ? 'combo' : 'value'))}
        className={`card-touch-safe rounded-xl bg-emerald-900/90 hover:bg-emerald-800 text-emerald-100 border border-emerald-500/40 font-semibold transition cursor-pointer ${
          compact ? 'px-2.5 py-1.5 text-[11px]' : 'px-2.5 sm:px-4 py-2 sm:py-2.5 text-xs sm:text-sm'
        }`}
      >
        {compact ? (
          <span>Xếp: {sortMode === 'value' ? 'Giá trị' : 'Bộ'}</span>
        ) : (
          <>
            <span className="hidden sm:inline">
              Xếp bài: {sortMode === 'value' ? 'Giá trị' : 'Theo bộ'}
            </span>
            <span className="sm:hidden">Xếp: {sortMode === 'value' ? 'Giá trị' : 'Bộ'}</span>
          </>
        )}
      </button>

      {selected.length > 0 && (
        <button
          type="button"
          onClick={() => setSelected([])}
          className={`card-touch-safe rounded-xl bg-black/45 hover:bg-black/65 text-emerald-200 border border-emerald-700/60 font-semibold transition cursor-pointer ${
            compact ? 'px-2 py-1.5 text-[11px]' : 'px-2.5 sm:px-3.5 py-2 sm:py-2.5 text-xs sm:text-sm'
          }`}
        >
          {compact ? (
            <span>Hủy ({selected.length})</span>
          ) : (
            <>
              <span className="hidden sm:inline">Bỏ chọn ({selected.length})</span>
              <span className="sm:hidden">Hủy ({selected.length})</span>
            </>
          )}
        </button>
      )}

      <button
        type="button"
        disabled={!canPass}
        onClick={() => {
          setSelected([]);
          onPass();
        }}
        className={`card-touch-safe rounded-xl bg-slate-800/90 hover:bg-slate-700 disabled:opacity-35 disabled:cursor-not-allowed text-white border border-slate-500/40 font-bold transition cursor-pointer ${
          compact ? 'px-3 py-1.5 text-[11px]' : 'px-3 sm:px-5 py-2 sm:py-2.5 text-xs sm:text-sm'
        }`}
      >
        Bỏ lượt
      </button>

      <button
        type="button"
        disabled={!moveValidation.canPlay}
        onClick={handlePlay}
        className={`card-touch-safe rounded-xl font-extrabold shadow-lg transition ${
          compact ? 'px-4 py-1.5 text-xs' : 'px-4 sm:px-8 py-2 sm:py-2.5 text-xs sm:text-base'
        } ${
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
  );

  return (
    <div className="h-[100dvh] w-full casino-felt flex flex-col overflow-hidden pb-[env(safe-area-inset-bottom)] phone-landscape-pad-safe select-none">
      {/* 0.8s Turn Edge Glow Overlay (especially helpful on iOS where vibration isn't supported) */}
      {turnFlashId > 0 && (
        <div
          key={turnFlashId}
          aria-hidden="true"
          className="fixed inset-0 z-40 pointer-events-none animate-turn-edge-flash"
        />
      )}

      {/* Top Header Bar — ultra-slim single row in phone landscape */}
      <header
        className={`shrink-0 flex items-center justify-between gap-1.5 bg-black/35 border-b border-emerald-500/20 ${
          isPhoneLandscape ? 'px-2 py-1' : 'px-2 sm:px-5 py-1.5 sm:py-2'
        }`}
      >
        <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
          {/* Room Code + Invite Link Copy */}
          <div
            className={`inline-flex items-center gap-1 sm:gap-2 rounded-lg bg-emerald-950/90 border border-amber-300/35 ${
              isPhoneLandscape ? 'px-2 py-0.5' : 'px-2 sm:px-3 py-1'
            }`}
          >
            <span className="text-[11px] text-emerald-200/70 hidden md:inline">Phòng</span>
            <span
              className={`font-mono font-extrabold tracking-widest text-amber-300 ${
                isPhoneLandscape ? 'text-xs' : 'text-xs sm:text-base'
              }`}
            >
              {state.roomCode}
            </span>
            <button
              type="button"
              onClick={() => void handleCopyInviteLink()}
              title="Sao chép link mời bạn vào thẳng phòng này"
              className="inline-flex items-center gap-1 text-[10px] sm:text-[11px] font-semibold px-1.5 sm:px-2 py-0.5 rounded bg-amber-400/25 hover:bg-amber-400/35 text-amber-200 transition cursor-pointer shrink-0"
            >
              <span>{inviteCopied ? '✓ Đã chép' : 'Mời bạn'}</span>
            </button>
          </div>

          {state.roundNumber > 0 && !isPhoneLandscape && (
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

        {/* Right Toolbar Controls: Fullscreen/Rotate, SFX Volume, Haptics, Mic, Chat (landscape), Leave */}
        <div className="flex items-center gap-1 sm:gap-1.5">
          {/* Fullscreen & Landscape Lock Button */}
          <button
            type="button"
            onClick={() => void handleToggleFullscreenLandscape()}
            title={isFullscreen ? 'Thoát toàn màn hình' : 'Toàn màn hình & Xoay ngang'}
            aria-label={isFullscreen ? 'Thoát toàn màn hình' : 'Toàn màn hình và xoay ngang'}
            className={`inline-flex items-center gap-1 rounded-lg font-semibold border transition cursor-pointer ${
              isPhoneLandscape ? 'px-1.5 py-1 text-[10px]' : 'px-2 py-1.5 text-xs'
            } ${
              isFullscreen
                ? 'bg-amber-400/25 text-amber-200 border-amber-300/50'
                : 'bg-black/45 hover:bg-black/65 text-emerald-100 border-emerald-600/50'
            }`}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="w-3.5 h-3.5 shrink-0" aria-hidden="true">
              {isFullscreen ? (
                <>
                  <path d="M8 3v3a2 2 0 0 1-2 2H3" />
                  <path d="M21 8h-3a2 2 0 0 1-2-2V3" />
                  <path d="M3 16h3a2 2 0 0 1 2 2v3" />
                  <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
                </>
              ) : (
                <>
                  <path d="M8 3H5a2 2 0 0 0-2 2v3" />
                  <path d="M21 8V5a2 2 0 0 0-2-2h-3" />
                  <path d="M3 16v3a2 2 0 0 0 2 2h3" />
                  <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
                </>
              )}
            </svg>
            <span className="hidden xl:inline">{isFullscreen ? 'Thu nhỏ' : 'Toàn MH'}</span>
          </button>

          {/* 3-level SFX Volume Toggle (To / Vừa / Tắt) */}
          <button
            type="button"
            onClick={handleCycleSfx}
            title={`Âm thanh hiệu ứng: ${SFX_LEVEL_LABELS[sfxLevel]} (bấm để đổi To / Vừa / Tắt)`}
            aria-label={`Âm lượng SFX: ${SFX_LEVEL_LABELS[sfxLevel]}`}
            className={`inline-flex items-center gap-1 rounded-lg font-semibold border transition cursor-pointer ${
              isPhoneLandscape ? 'px-1.5 py-1 text-[10px]' : 'px-2 sm:px-2.5 py-1.5 text-[11px] sm:text-xs'
            } ${
              sfxLevel === 'off'
                ? 'bg-black/45 hover:bg-black/65 text-slate-400 border-slate-600/50'
                : sfxLevel === 'high'
                  ? 'bg-emerald-900/85 hover:bg-emerald-800 text-amber-200 border-amber-300/45'
                  : 'bg-emerald-950/85 hover:bg-emerald-900 text-emerald-200 border-emerald-500/45'
            }`}
          >
            {sfxLevel === 'off' ? (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="w-3.5 h-3.5 shrink-0 text-slate-400" aria-hidden="true">
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                <line x1="23" y1="9" x2="17" y2="15" />
                <line x1="17" y1="9" x2="23" y2="15" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="w-3.5 h-3.5 shrink-0" aria-hidden="true">
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                {sfxLevel === 'high' && <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />}
              </svg>
            )}
            <span>{SFX_LEVEL_LABELS[sfxLevel]}</span>
          </button>

          {/* Haptics Vibration Toggle */}
          <button
            type="button"
            onClick={handleToggleHaptics}
            title={hapticsEnabled ? 'Đang bật rung phản hồi (bấm để tắt)' : 'Đang tắt rung (bấm để bật)'}
            aria-label={hapticsEnabled ? 'Tắt rung' : 'Bật rung'}
            className={`inline-flex items-center gap-1 rounded-lg font-semibold border transition cursor-pointer ${
              isPhoneLandscape ? 'px-1.5 py-1 text-[10px]' : 'px-2 py-1.5 text-[11px] sm:text-xs'
            } ${
              hapticsEnabled
                ? 'bg-emerald-900/80 hover:bg-emerald-800 text-emerald-100 border-emerald-400/45'
                : 'bg-black/45 hover:bg-black/65 text-slate-400 border-slate-600/50'
            }`}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="w-3.5 h-3.5 shrink-0" aria-hidden="true">
              <rect x="7" y="4" width="10" height="16" rx="2" />
              <path d="M3 8v8" />
              <path d="M21 8v8" />
              {!hapticsEnabled && <line x1="2" y1="2" x2="22" y2="22" />}
            </svg>
            <span className="hidden md:inline">{hapticsEnabled ? 'Rung' : 'Tắt rung'}</span>
          </button>

          {/* Mic Toggle */}
          <button
            type="button"
            disabled={voice.requestingMic}
            onClick={() => void voice.toggleMic()}
            title="Bấm bật/tắt mic hoặc giữ phím Space để nói (Push-to-Talk)"
            className={`inline-flex items-center gap-1 rounded-lg font-semibold border transition cursor-pointer ${
              isPhoneLandscape ? 'px-2 py-1 text-[10px]' : 'px-2 sm:px-3 py-1.5 text-[11px] sm:text-xs'
            } ${
              voice.isMicLive
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-300 shadow-[0_0_14px_rgba(52,211,153,0.45)]'
                : 'bg-black/45 hover:bg-black/65 text-emerald-100 border-emerald-600/50'
            }`}
          >
            {voice.isMicLive ? (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="w-3.5 h-3.5 shrink-0" aria-hidden="true">
                <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
                <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                <line x1="12" y1="19" x2="12" y2="23" />
                <line x1="8" y1="23" x2="16" y2="23" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="w-3.5 h-3.5 shrink-0 text-rose-300" aria-hidden="true">
                <line x1="1" y1="1" x2="23" y2="23" />
                <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6" />
                <path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23" />
                <line x1="12" y1="19" x2="12" y2="23" />
                <line x1="8" y1="23" x2="16" y2="23" />
              </svg>
            )}
            <span className="hidden md:inline">
              {voice.requestingMic
                ? 'Đang mở...'
                : voice.pttActive && !voice.micToggleOn
                  ? 'Đang nói'
                  : voice.micToggleOn
                    ? 'Mic: Bật'
                    : 'Mic: Tắt'}
            </span>
          </button>

          {/* Landscape-only compact Chat button on top bar so bottom stays 100% open for cards */}
          {isPhoneLandscape && (
            <button
              type="button"
              onClick={onToggleChatOpen}
              aria-label="Mở khung chat"
              className="relative inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-950/90 hover:bg-emerald-900 text-amber-200 border border-amber-300/40 text-[10px] font-bold transition cursor-pointer"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="w-3.5 h-3.5" aria-hidden="true">
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
              </svg>
              <span>Chat</span>
              {unreadChatCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-4 h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-extrabold flex items-center justify-center">
                  {unreadChatCount > 99 ? '99+' : unreadChatCount}
                </span>
              )}
            </button>
          )}

          <span className="hidden xl:inline-flex items-center text-[11px] text-emerald-200/70 bg-black/25 px-2 py-1 rounded-lg border border-emerald-700/40">
            Giữ <kbd className="mx-1 px-1.5 py-0.5 rounded bg-emerald-900 text-amber-200 font-mono text-[10px]">Space</kbd>
          </span>

          <button
            type="button"
            onClick={onLeaveRoom}
            className={`font-medium rounded-lg bg-rose-950/70 hover:bg-rose-900/90 text-rose-200 border border-rose-500/35 transition cursor-pointer ${
              isPhoneLandscape ? 'px-2 py-1 text-[10px]' : 'px-2 sm:px-3 py-1.5 text-[11px] sm:text-xs'
            }`}
          >
            <span className="hidden sm:inline">{isPhoneLandscape ? 'Rời' : 'Rời phòng'}</span>
            <span className="sm:hidden">Rời</span>
          </button>
        </div>
      </header>

      {/* Non-blocking Reconnecting Pill when mobile network drops momentarily */}
      {!connected && (
        <div
          role="status"
          className="shrink-0 bg-amber-500/20 border-b border-amber-400/40 px-3 py-0.5 text-center text-[11px] font-semibold text-amber-200"
        >
          Mạng không ổn định — đang tự động kết nối lại vào bàn...
        </div>
      )}

      {/* Gentle Portrait Rotate Suggestion Banner on mobile vertical screens */}
      {isPhonePortrait && !dismissedRotateHint && (
        <div className="shrink-0 mx-2 mt-1.5 px-3 py-2 rounded-xl bg-emerald-950/90 border border-amber-300/45 shadow-lg flex items-center justify-between gap-2 z-30">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-base shrink-0" aria-hidden="true">📱</span>
            <p className="text-[11px] text-amber-100 leading-snug">
              Xoay ngang điện thoại để bài to và dễ đánh hơn
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleToggleFullscreenLandscape()}
              className="px-2 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-emerald-950 font-bold text-[11px] cursor-pointer"
            >
              Xoay ngang
            </button>
            <button
              type="button"
              onClick={() => setDismissedRotateHint(true)}
              className="px-2 py-1 rounded-lg bg-black/40 hover:bg-black/60 text-emerald-200 border border-emerald-600/50 text-[11px] font-medium cursor-pointer"
            >
              Tiếp tục chơi dọc
            </button>
          </div>
        </div>
      )}

      {/* Friendly Microphone Permission Error Banner */}
      {voice.micError && (
        <div
          role="alert"
          className="shrink-0 mx-3 sm:mx-auto sm:max-w-xl mt-1.5 px-3.5 py-1.5 rounded-xl bg-rose-950/95 border border-rose-400/60 text-xs text-rose-100 flex items-center justify-between gap-3 shadow-lg z-30"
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
      <main
        className={`flex-1 min-h-0 relative flex flex-col justify-between ${
          isPhoneLandscape ? 'px-2 pt-1 pb-0.5 gap-1' : 'p-1.5 sm:p-4'
        }`}
      >
        {/* Oval Table Felt Surface */}
        <div
          className={`relative flex-1 min-h-0 max-w-5xl w-full mx-auto casino-table-oval flex flex-col justify-between phone-landscape-table ${
            isPhoneLandscape
              ? 'rounded-2xl px-2.5 py-1.5'
              : 'rounded-[1.75rem] sm:rounded-[4rem] p-2 sm:p-5'
          }`}
        >
          {/* Top Seat */}
          <div
            className={`flex justify-center items-start z-10 ${
              isPhoneLandscape ? 'min-h-[28px]' : 'min-h-[40px] sm:min-h-[60px]'
            }`}
          >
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
                compactLandscape={isPhoneLandscape}
                onToggleMute={() => voice.toggleMutePeer(seats.top!.id)}
                position="top"
              />
            ) : (
              <div className="text-[11px] text-emerald-200/35 pt-0.5">
                {state.phase === 'WAITING' ? 'Ghế trống' : ''}
              </div>
            )}
          </div>

          {/* Middle Row: Left Seat | Center Play Area | Right Seat */}
          <div
            className={`flex-1 min-h-0 flex items-center justify-between ${
              isPhoneLandscape ? 'gap-2 my-0.5' : 'gap-1 sm:gap-4 my-0.5 sm:my-1'
            }`}
          >
            {/* Left Seat */}
            <div
              className={`flex justify-start shrink-0 z-10 ${
                isPhoneLandscape ? 'w-[116px]' : 'w-[74px] sm:w-36'
              }`}
            >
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
                  compactLandscape={isPhoneLandscape}
                  onToggleMute={() => voice.toggleMutePeer(seats.left!.id)}
                  position="left"
                />
              )}
            </div>

            {/* Center Felt Content */}
            <div className="flex-1 min-w-0 flex flex-col items-center justify-center text-center gap-1.5 sm:gap-3 z-10">
              {/* WAITING PHASE */}
              {state.phase === 'WAITING' && (
                <div
                  className={`w-full rounded-2xl bg-black/40 border border-amber-300/25 backdrop-blur-sm ${
                    isPhoneLandscape ? 'max-w-xs p-2.5 space-y-2' : 'max-w-sm p-4 sm:p-5 space-y-4'
                  }`}
                >
                  <div className="space-y-0.5">
                    <p className="text-[11px] uppercase tracking-widest text-emerald-200/70">
                      Phòng chờ ({state.players.length}/4 người)
                    </p>
                    <p
                      className={`font-mono font-black tracking-[0.28em] text-amber-300 ${
                        isPhoneLandscape ? 'text-xl' : 'text-3xl'
                      }`}
                    >
                      {state.roomCode}
                    </p>
                    <button
                      type="button"
                      onClick={() => void handleCopyInviteLink()}
                      className="mt-1 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-400/20 hover:bg-amber-400/30 border border-amber-300/40 text-xs font-semibold text-amber-200 cursor-pointer transition"
                    >
                      {inviteCopied ? '✓ Đã sao chép link mời!' : '🔗 Sao chép link mời bạn'}
                    </button>
                  </div>

                  {isHost ? (
                    <div className="space-y-1.5">
                      <button
                        type="button"
                        disabled={!canStartGame}
                        onClick={onStartGame}
                        className={`w-full rounded-xl bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 disabled:opacity-45 disabled:cursor-not-allowed text-emerald-950 font-bold shadow-lg transition cursor-pointer ${
                          isPhoneLandscape ? 'py-2 text-sm' : 'py-3 text-base'
                        }`}
                      >
                        Bắt đầu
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
                      className={`w-full rounded-xl font-bold shadow-lg transition cursor-pointer ${
                        isPhoneLandscape ? 'py-2 text-sm' : 'py-3 text-base'
                      } ${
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
                <div
                  className={`w-full max-w-md flex flex-col items-center min-w-0 ${
                    isPhoneLandscape ? 'gap-1' : 'gap-1.5 sm:gap-3'
                  }`}
                >
                  {/* Turn indicator & 25s countdown bar */}
                  <div
                    className={`w-full space-y-0.5 sm:space-y-1.5 ${
                      isPhoneLandscape ? 'max-w-[200px]' : 'max-w-[190px] sm:max-w-xs'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px] sm:text-sm font-semibold px-1 gap-1">
                      <span className={`truncate ${isMyTurn ? 'text-amber-300' : 'text-emerald-100'}`}>
                        {isMyTurn
                          ? '★ Lượt của bạn'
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

                  {/* Chop callout banner */}
                  {state.chopNotice && !isPhoneLandscape && (
                    <div className="px-2.5 sm:px-3 py-0.5 sm:py-1 rounded-full bg-amber-500/25 border border-amber-400/70 text-amber-200 text-[11px] sm:text-sm font-bold animate-bounce max-w-full truncate">
                      {state.chopNotice}
                    </div>
                  )}

                  {/* Played cards in center */}
                  <div
                    className={`flex flex-col items-center justify-center max-w-full ${
                      isPhoneLandscape ? 'min-h-[68px]' : 'min-h-[76px] sm:min-h-[116px]'
                    }`}
                  >
                    {state.lastCombo ? (
                      <div className="flex flex-col items-center gap-1 max-w-full">
                        {isPhoneLandscape ? (
                          <div className="flex items-center justify-center max-w-full">
                            {state.lastCombo.cards.map((card, idx) => (
                              <PlayingCard
                                key={card}
                                card={card}
                                size="sm-landscape"
                                className={
                                  idx === 0
                                    ? ''
                                    : state.lastCombo!.cards.length >= 6
                                      ? '-ml-4'
                                      : '-ml-2.5'
                                }
                              />
                            ))}
                          </div>
                        ) : (
                          <>
                            <div className="flex sm:hidden items-center justify-center max-w-full">
                              {state.lastCombo.cards.map((card, idx) => (
                                <PlayingCard
                                  key={card}
                                  card={card}
                                  size={state.lastCombo!.cards.length >= 5 ? 'xs' : 'sm'}
                                  className={
                                    idx === 0
                                      ? ''
                                      : state.lastCombo!.cards.length >= 5
                                        ? '-ml-3'
                                        : '-ml-4'
                                  }
                                />
                              ))}
                            </div>
                            <div className="hidden sm:flex items-center justify-center">
                              {state.lastCombo.cards.map((card, idx) => (
                                <PlayingCard
                                  key={card}
                                  card={card}
                                  size="sm"
                                  className={idx === 0 ? '' : '-ml-3'}
                                />
                              ))}
                            </div>
                          </>
                        )}
                        <span className="text-[10px] sm:text-xs text-emerald-100/85 bg-black/35 px-2 sm:px-2.5 py-0.5 rounded-full border border-white/10 truncate max-w-full">
                          {state.lastPlayedByName} • {COMBO_LABELS[state.lastCombo.type]}
                        </span>
                      </div>
                    ) : (
                      <div
                        className={`rounded-xl bg-black/25 border border-dashed border-emerald-400/30 text-emerald-100/80 ${
                          isPhoneLandscape ? 'px-3 py-1.5 text-[11px]' : 'px-3 sm:px-4 py-2 sm:py-3 text-[11px] sm:text-sm'
                        }`}
                      >
                        {state.mustIncludeCard !== null
                          ? `Ván 1 — bắt buộc kèm ${formatCard(state.mustIncludeCard)}`
                          : 'Vòng mới — tự do ra bài'}
                      </div>
                    )}
                  </div>

                  {/* Subtle last action ticker (hidden in cramped landscape to give cards max height) */}
                  {state.lastAction && !isPhoneLandscape && (
                    <p className="text-[10px] sm:text-xs text-emerald-200/75 line-clamp-1 sm:line-clamp-2 max-w-xs sm:max-w-sm">
                      {state.lastAction}
                    </p>
                  )}
                </div>
              )}

              {/* FINISHED PHASE (Round Summary & Penalties) */}
              {state.phase === 'FINISHED' && state.roundResults && (
                <div
                  className={`w-full max-w-lg rounded-2xl bg-emerald-950/95 border border-amber-300/45 shadow-2xl text-left overflow-y-auto ${
                    isPhoneLandscape
                      ? 'p-2.5 space-y-2 max-h-[65dvh]'
                      : 'p-4 sm:p-5 space-y-3.5 max-h-[58dvh]'
                  }`}
                >
                  <div className="text-center space-y-1">
                    <h2
                      className={`font-extrabold text-amber-300 ${
                        isPhoneLandscape ? 'text-base' : 'text-lg sm:text-xl'
                      }`}
                    >
                      Kết quả Ván {state.roundNumber}
                    </h2>
                    {state.instantWin && (
                      <p className="text-xs sm:text-sm font-bold text-emerald-200 bg-amber-500/20 border border-amber-400/50 rounded-lg px-3 py-1 inline-block">
                        🎉 {state.instantWin.playerName} Tới trắng:{' '}
                        {INSTANT_WIN_LABELS[state.instantWin.type]}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5 sm:space-y-2">
                    {state.roundResults.map((entry) => (
                      <div
                        key={entry.playerId}
                        className={`rounded-xl p-2 sm:p-3 border ${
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
                            <span className="font-semibold text-xs sm:text-sm text-white">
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

                        {entry.penalties.labels.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1">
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

                        {entry.remainingCards.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1">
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
                        className="w-full py-2 sm:py-2.5 rounded-xl bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-emerald-950 font-bold text-sm sm:text-base shadow-lg transition cursor-pointer"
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
            <div
              className={`flex justify-end shrink-0 z-10 ${
                isPhoneLandscape ? 'w-[116px]' : 'w-[74px] sm:w-36'
              }`}
            >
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
                  compactLandscape={isPhoneLandscape}
                  onToggleMute={() => voice.toggleMutePeer(seats.right!.id)}
                  position="right"
                />
              )}
            </div>
          </div>

          {/* Bottom Self Seat Badge inside oval (shown in Portrait & PC; Landscape uses the action dock below) */}
          {!isPhoneLandscape && (
            <div className="flex items-center justify-center gap-1.5 sm:gap-2 flex-wrap min-h-[26px] sm:min-h-[34px] z-10">
              {myPlayer && (
                <div className="relative flex items-center gap-1.5 sm:gap-2">
                  {myChatBubble && (
                    <div className="absolute bottom-full left-0 mb-2 z-30 max-w-[180px] sm:max-w-[220px] px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-2xl bg-white text-slate-900 text-[11px] sm:text-xs font-semibold shadow-xl border border-amber-300/80 break-words pointer-events-none">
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
                      className={`relative w-6 h-6 sm:w-7 sm:h-7 rounded-full flex items-center justify-center font-bold text-[11px] sm:text-xs transition-all duration-150 ${
                        amISpeaking
                          ? 'ring-[3px] ring-emerald-400 shadow-[0_0_16px_rgba(52,211,153,0.95)] bg-emerald-600 text-white'
                          : 'bg-emerald-800 text-amber-200 border border-emerald-400/50'
                      }`}
                    >
                      {myInitial}
                    </div>
                  </div>

                  <div
                    className={`inline-flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-0.5 sm:py-1 rounded-full text-[11px] sm:text-xs font-semibold border transition-all duration-200 ${
                      isMyTurn
                        ? `bg-amber-400 text-emerald-950 border-amber-300 ${
                            turnFlashId > 0
                              ? 'ring-4 ring-amber-200/90 scale-105 shadow-[0_0_26px_rgba(251,191,36,0.9)]'
                              : 'shadow-[0_0_16px_rgba(251,191,36,0.5)]'
                          }`
                        : isSpectating
                          ? 'bg-sky-950/80 text-sky-100 border-sky-400/50'
                          : 'bg-black/45 text-emerald-100 border-emerald-500/35'
                    }`}
                  >
                    <span>{myPlayer.name} (Bạn)</span>
                    {myPlayer.isHost && <span className="opacity-80 hidden sm:inline">• Chủ phòng</span>}
                    {isSpectating && <span className="text-sky-300 font-bold">• Đang xem</span>}
                    {!isSpectating &&
                      state.phase === 'PLAYING' &&
                      myPlayer.passed &&
                      myPlayer.finishedRank === null && (
                        <span className="text-rose-300">• Đã bỏ lượt</span>
                      )}
                    {!isSpectating && myPlayer.finishedRank !== null && (
                      <span className="font-extrabold">• {myPlayer.rankLabel}</span>
                    )}
                  </div>
                </div>
              )}

              {actionError && (
                <span className="text-[11px] sm:text-xs font-semibold px-2.5 sm:px-3 py-0.5 sm:py-1 rounded-full bg-rose-950/90 text-rose-200 border border-rose-500/50">
                  {actionError}
                </span>
              )}

              {!actionError && moveValidation.hint && (
                <span
                  className={`text-[11px] sm:text-xs font-semibold px-2.5 sm:px-3 py-0.5 sm:py-1 rounded-full border ${
                    moveValidation.canPlay
                      ? 'bg-emerald-950/90 text-emerald-300 border-emerald-400/60'
                      : 'bg-black/60 text-amber-200/90 border-amber-400/35'
                  }`}
                >
                  {moveValidation.hint}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Bottom Player Hand & Controls (Specialized Landscape vs Portrait/PC) */}
        <section
          className={`shrink-0 w-full mx-auto flex flex-col items-center ${
            isPhoneLandscape
              ? 'max-w-full gap-1 pt-0.5 pb-0.5'
              : 'max-w-5xl pt-1 sm:pt-3 pb-1 gap-1.5 sm:gap-3'
          }`}
        >
          {/* Spectator banner */}
          {isSpectating && (
            <div className="w-full max-w-lg px-3 py-1.5 sm:py-2.5 rounded-xl bg-sky-950/80 border border-sky-400/45 text-center text-xs sm:text-sm font-medium text-sky-100 shadow-lg pr-12 sm:pr-3">
              👀{' '}
              {state.phase === 'PLAYING'
                ? 'Ván đang diễn ra — Bạn đang xem và sẽ tự vào chơi ở ván sau'
                : 'Ván đã kết thúc — Bạn sẽ tự vào chơi khi chủ phòng bấm Ván mới'}
            </div>
          )}

          {/* PHONE LANDSCAPE MODE: Floating self status + thumb action dock right above the single-row 13-card hand */}
          {isPhoneLandscape && !isSpectating && state.phase === 'PLAYING' && (
            <div className="w-full flex items-center justify-between gap-2 px-1">
              {/* Compact self badge & hint on left */}
              <div className="relative flex items-center gap-1.5 min-w-0">
                {myChatBubble && (
                  <div className="absolute bottom-full left-0 mb-1.5 z-30 max-w-[200px] px-2.5 py-1 rounded-2xl bg-white text-slate-900 text-[11px] font-semibold shadow-xl border border-amber-300/80 break-words pointer-events-none">
                    {myChatBubble}
                  </div>
                )}
                <div className="relative shrink-0">
                  {amISpeaking && (
                    <span
                      aria-hidden="true"
                      className="absolute -inset-0.5 rounded-full bg-emerald-400/40 animate-ping pointer-events-none"
                    />
                  )}
                  <div
                    className={`relative w-6 h-6 rounded-full flex items-center justify-center font-bold text-[11px] ${
                      amISpeaking
                        ? 'ring-2 ring-emerald-400 bg-emerald-600 text-white'
                        : 'bg-emerald-800 text-amber-200 border border-emerald-400/50'
                    }`}
                  >
                    {myInitial}
                  </div>
                </div>
                {myPlayer && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border truncate max-w-[120px] ${
                      isMyTurn
                        ? `bg-amber-400 text-emerald-950 border-amber-300 ${
                            turnFlashId > 0 ? 'ring-2 ring-amber-200 scale-105' : ''
                          }`
                        : 'bg-black/45 text-emerald-100 border-emerald-500/35'
                    }`}
                  >
                    {myPlayer.name}
                  </span>
                )}
                {(actionError || moveValidation.hint) && (
                  <span
                    className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border truncate max-w-[190px] ${
                      actionError
                        ? 'bg-rose-950/90 text-rose-200 border-rose-500/50'
                        : moveValidation.canPlay
                          ? 'bg-emerald-950/90 text-emerald-300 border-emerald-400/60'
                          : 'bg-black/60 text-amber-200/90 border-amber-400/35'
                    }`}
                  >
                    {actionError ?? moveValidation.hint}
                  </span>
                )}
              </div>

              {/* Right-thumb action controls dock */}
              {renderActionButtons(true)}
            </div>
          )}

          {/* Hand of cards */}
          {!isSpectating && displayedHand.length > 0 && (
            <>
              {isPhoneLandscape ? (
                /* PHONE LANDSCAPE: Full-width single horizontal row with BIG 64x90px cards */
                <div className="w-full max-w-full flex items-end justify-center pt-4 pb-0.5 px-1 min-w-0">
                  <div className="inline-flex items-end justify-center max-w-full min-w-0">
                    {displayedHand.map((card, idx) => (
                      <PlayingCard
                        key={card}
                        card={card}
                        size="landscape"
                        interactive={state.phase === 'PLAYING'}
                        selected={selected.includes(card)}
                        highlighted={
                          state.phase === 'PLAYING' &&
                          isMyTurn &&
                          state.mustIncludeCard === card
                        }
                        onClick={() => toggleCard(card)}
                        className={idx === 0 ? '' : landscapeHandOverlapClass}
                      />
                    ))}
                  </div>
                </div>
              ) : (
                <>
                  {/* PHONE PORTRAIT (<640px): stacked 2-row fan when >7 cards, 1-row when <=7 cards */}
                  <div className="flex sm:hidden w-full max-w-full flex-col items-center justify-end pt-4 pb-0.5 px-1 min-w-0">
                    {mobilePortraitRows.map((row, rowIdx) => {
                      const rowOverlap = getPortraitRowOverlap(row.length);
                      const isSecondRow = rowIdx > 0;
                      return (
                        <div
                          key={rowIdx}
                          className={`relative flex items-end justify-center max-w-full min-w-0 ${
                            isSecondRow ? 'z-20 -mt-5' : 'z-10'
                          }`}
                        >
                          {row.map((card, cardIdx) => (
                            <PlayingCard
                              key={card}
                              card={card}
                              size="mobile"
                              interactive={state.phase === 'PLAYING'}
                              selected={selected.includes(card)}
                              highlighted={
                                state.phase === 'PLAYING' &&
                                isMyTurn &&
                                state.mustIncludeCard === card
                              }
                              onClick={() => toggleCard(card)}
                              className={cardIdx === 0 ? '' : rowOverlap}
                            />
                          ))}
                        </div>
                      );
                    })}
                  </div>

                  {/* PC / TABLET (sm: / md:+): spacious enlarged single-row layout */}
                  <div className="hidden sm:flex w-full overflow-x-auto pt-6 pb-1 px-2 justify-center">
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
                          className={idx === 0 ? '' : desktopHandOverlapClass}
                        />
                      ))}
                    </div>
                  </div>
                </>
              )}
            </>
          )}

          {/* Action Controls for Portrait & PC (Landscape renders them right above cards) */}
          {!isPhoneLandscape && state.phase === 'PLAYING' && !isSpectating && renderActionButtons(false)}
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

      {/* Realtime Chat Widget (toolbar button triggers it in landscape; floating pill in portrait/PC) */}
      <ChatBox
        messages={chatMessages}
        myPlayerId={state.myPlayerId}
        isOpen={chatOpen}
        unreadCount={unreadChatCount}
        chatError={chatError}
        hideFloatingTrigger={isPhoneLandscape}
        compactLandscape={isPhoneLandscape}
        onToggleOpen={onToggleChatOpen}
        onSendMessage={onSendChat}
      />
    </div>
  );
}
