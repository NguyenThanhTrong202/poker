import { type GamePhase, type PublicPlayerView } from '@tienlen/shared';
import { CardBack } from './PlayingCard';

interface SeatBadgeProps {
  player: PublicPlayerView;
  phase: GamePhase;
  isCurrentTurn: boolean;
  isSpeaking: boolean;
  isLocallyMuted: boolean;
  chatBubbleText: string | null;
  position: 'top' | 'left' | 'right';
  compactLandscape?: boolean;
  onToggleMute: () => void;
}

export function SeatBadge({
  player,
  phase,
  isCurrentTurn,
  isSpeaking,
  isLocallyMuted,
  chatBubbleText,
  position,
  compactLandscape = false,
  onToggleMute,
}: SeatBadgeProps) {
  const initial = player.name.trim().charAt(0).toUpperCase() || '?';
  const layoutClass = compactLandscape
    ? 'flex-row items-center gap-1.5 text-left'
    : position === 'top'
      ? 'flex-row items-center gap-2 sm:gap-3'
      : 'flex-col items-center gap-1 sm:gap-1.5 text-center';

  const bubblePositionClass =
    position === 'top'
      ? 'top-full left-1/2 -translate-x-1/2 mt-1.5 sm:mt-2'
      : position === 'left'
        ? 'left-full top-1/2 -translate-y-1/2 ml-1.5 sm:ml-2'
        : 'right-full top-1/2 -translate-y-1/2 mr-1.5 sm:mr-2';

  return (
    <div
      className={`relative backdrop-blur-md transition-all duration-200 flex ${layoutClass} ${
        compactLandscape
          ? 'rounded-xl px-2 py-1'
          : 'rounded-xl sm:rounded-2xl px-2 py-1 sm:px-3.5 sm:py-2.5'
      } ${
        isCurrentTurn
          ? 'bg-emerald-900/95 border-2 border-amber-400 shadow-[0_0_20px_rgba(251,191,36,0.45)]'
          : player.isSpectating
            ? 'bg-black/45 border border-sky-400/45'
            : player.passed
              ? 'bg-black/45 border border-emerald-800/60 opacity-65'
              : 'bg-black/45 border border-emerald-500/35'
      }`}
    >
      {/* 3-second floating chat bubble next to sender's avatar */}
      {chatBubbleText && (
        <div
          className={`absolute ${bubblePositionClass} z-30 max-w-[140px] sm:max-w-[210px] px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-2xl bg-white text-slate-900 text-[11px] sm:text-xs font-semibold shadow-xl border border-amber-300/80 break-words pointer-events-none`}
        >
          {chatBubbleText}
        </div>
      )}

      {/* Avatar with green speaking ring + per-peer local mute button */}
      <div className="relative shrink-0">
        {isSpeaking && (
          <span
            aria-hidden="true"
            className="absolute -inset-1 rounded-full bg-emerald-400/35 animate-ping pointer-events-none"
          />
        )}
        <div
          className={`relative rounded-full flex items-center justify-center font-bold transition-all duration-150 ${
            compactLandscape
              ? 'w-6 h-6 text-[11px]'
              : 'w-7 h-7 sm:w-10 sm:h-10 text-xs sm:text-base'
          } ${
            isSpeaking
              ? 'ring-[3px] ring-emerald-400 shadow-[0_0_16px_rgba(52,211,153,0.95)]'
              : ''
          } ${
            isCurrentTurn
              ? 'bg-amber-400 text-emerald-950'
              : 'bg-emerald-800 text-amber-200 border border-emerald-500/50'
          }`}
        >
          {initial}
        </div>

        {/* Connection status dot */}
        <span
          title={player.connected ? 'Đang kết nối' : 'Mất kết nối'}
          className={`absolute -bottom-0.5 -left-0.5 rounded-full border-2 border-emerald-950 ${
            compactLandscape ? 'w-2 h-2' : 'w-2.5 h-2.5 sm:w-3 sm:h-3'
          } ${player.connected ? 'bg-emerald-400' : 'bg-rose-500'}`}
        />

        {/* Local Mute Speaker Toggle Button */}
        <button
          type="button"
          onClick={onToggleMute}
          title={isLocallyMuted ? `Bật tiếng ${player.name}` : `Tắt tiếng riêng ${player.name}`}
          aria-label={isLocallyMuted ? `Bật tiếng ${player.name}` : `Tắt tiếng ${player.name}`}
          className={`absolute -top-1.5 -right-1.5 sm:-right-2 rounded-full flex items-center justify-center border shadow transition cursor-pointer ${
            compactLandscape ? 'w-4 h-4' : 'w-5 h-5 sm:w-6 sm:h-6'
          } ${
            isLocallyMuted
              ? 'bg-rose-600 hover:bg-rose-500 text-white border-rose-300'
              : player.micOn
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-300'
                : 'bg-slate-900/90 hover:bg-slate-800 text-emerald-200 border-emerald-500/40'
          }`}
        >
          {isLocallyMuted ? (
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              className={compactLandscape ? 'w-2.5 h-2.5' : 'w-3 h-3 sm:w-3.5 sm:h-3.5'}
              aria-hidden="true"
            >
              <path d="M11 5L6 9H2v6h4l5 4V5z" />
              <line x1="23" y1="9" x2="17" y2="15" />
              <line x1="17" y1="9" x2="23" y2="15" />
            </svg>
          ) : (
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              className={compactLandscape ? 'w-2.5 h-2.5' : 'w-3 h-3 sm:w-3.5 sm:h-3.5'}
              aria-hidden="true"
            >
              <path d="M11 5L6 9H2v6h4l5 4V5z" />
              <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
              <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
            </svg>
          )}
        </button>
      </div>

      {/* Name & Status */}
      <div className="min-w-0">
        <div
          className={`flex items-center gap-1 ${
            compactLandscape ? 'justify-start' : 'justify-center sm:gap-1.5'
          }`}
        >
          <span
            className={`font-semibold text-white truncate ${
              compactLandscape
                ? 'text-[11px] max-w-[66px]'
                : 'text-[11px] sm:text-sm max-w-[60px] sm:max-w-[120px]'
            }`}
          >
            {player.name}
          </span>
          {player.isHost && (
            <span className="text-[9px] sm:text-[10px] px-1 py-0.5 rounded bg-amber-400/20 text-amber-300 border border-amber-400/40 font-semibold shrink-0">
              Chủ
            </span>
          )}
        </div>

        <div
          className={`mt-0.5 flex items-center gap-1 flex-wrap ${
            compactLandscape ? 'justify-start' : 'justify-center sm:mt-1 sm:gap-1.5'
          }`}
        >
          {player.isSpectating ? (
            <span className="text-[9px] sm:text-[11px] font-semibold px-1.5 py-0.5 rounded-full bg-sky-500/20 text-sky-200 border border-sky-400/45">
              Đang xem
            </span>
          ) : (
            <>
              {phase === 'WAITING' && (
                <span
                  className={`text-[9px] sm:text-[11px] font-semibold px-1.5 py-0.5 rounded-full ${
                    player.ready
                      ? 'bg-emerald-500/25 text-emerald-300 border border-emerald-400/40'
                      : 'bg-slate-700/60 text-slate-300 border border-slate-500/40'
                  }`}
                >
                  {player.isHost ? 'Chủ' : player.ready ? 'SS' : 'Chờ'}
                </span>
              )}

              {phase !== 'WAITING' && player.finishedRank !== null && (
                <span className="text-[10px] sm:text-[11px] font-bold px-1.5 py-0.5 rounded-full bg-amber-400 text-emerald-950">
                  {player.rankLabel}
                </span>
              )}

              {phase === 'PLAYING' && player.finishedRank === null && (
                <div className="inline-flex items-center gap-1">
                  <CardBack
                    className={
                      compactLandscape
                        ? 'w-2.5 h-3.5 rounded-[2px]'
                        : 'w-3 h-4.5 sm:w-4 sm:h-6 rounded-[3px]'
                    }
                  />
                  <span
                    className={`font-bold text-amber-200 ${
                      compactLandscape ? 'text-[10px]' : 'text-[11px] sm:text-xs'
                    }`}
                  >
                    {player.cardCount} lá
                  </span>
                </div>
              )}

              {phase === 'PLAYING' && player.passed && player.finishedRank === null && (
                <span className="text-[9px] font-semibold px-1 py-0.5 rounded bg-rose-950/90 text-rose-200 border border-rose-500/40">
                  Bỏ
                </span>
              )}
            </>
          )}

          {!player.connected && (
            <span className="text-[9px] font-semibold px-1 py-0.5 rounded bg-rose-900/80 text-rose-200">
              Mất mạng
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
