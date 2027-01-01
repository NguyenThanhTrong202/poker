import {
  type CardId,
  type Suit,
  RANK_2,
  RANK_LABELS,
  SUIT_CLUBS,
  SUIT_DIAMONDS,
  SUIT_HEARTS,
  SUIT_SPADES,
  getRank,
  getSuit,
} from '@tienlen/shared';

interface SuitSvgProps {
  suit: Suit;
  className?: string;
}

function SuitSvg({ suit, className = 'w-4 h-4' }: SuitSvgProps) {
  switch (suit) {
    case SUIT_SPADES:
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
          <path d="M12 2C9 6.5 4 10.2 4 14.3c0 2.5 1.9 4.2 4.2 4.2 1.5 0 2.7-.7 3.3-1.8-.2 1.8-.9 3.4-2.2 4.3h5.4c-1.3-.9-2-2.5-2.2-4.3.6 1.1 1.8 1.8 3.3 1.8 2.3 0 4.2-1.7 4.2-4.2C20 10.2 15 6.5 12 2z" />
        </svg>
      );
    case SUIT_CLUBS:
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
          <path d="M12 3a3.6 3.6 0 0 0-3.6 3.6c0 1.2.6 2.2 1.5 2.9a3.7 3.7 0 0 0-5.9 3 3.7 3.7 0 0 0 3.7 3.7c1.4 0 2.6-.7 3.2-1.8-.2 2-.9 3.6-2.1 4.6h6.4c-1.2-1-1.9-2.6-2.1-4.6.6 1.1 1.8 1.8 3.2 1.8a3.7 3.7 0 0 0 3.7-3.7 3.7 3.7 0 0 0-5.9-3c.9-.7 1.5-1.7 1.5-2.9A3.6 3.6 0 0 0 12 3z" />
        </svg>
      );
    case SUIT_DIAMONDS:
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
          <path d="M12 2L4.2 12 12 22l7.8-10L12 2z" />
        </svg>
      );
    case SUIT_HEARTS:
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
          <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.9 0 3.63.98 4.5 2.48C12.87 3.98 14.6 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
        </svg>
      );
  }
}

export type CardSize = 'xs' | 'mobile' | 'landscape' | 'sm-landscape' | 'sm' | 'md' | 'lg';

interface PlayingCardProps {
  card: CardId;
  size?: CardSize;
  selected?: boolean;
  highlighted?: boolean;
  interactive?: boolean;
  className?: string;
  onClick?: () => void;
}

const SIZE_STYLES: Record<
  CardSize,
  {
    box: string;
    rank: string;
    cornerSuit: string;
    centerSuit: string;
    pad: string;
    selectedLift: string;
    hideBottomCorner?: boolean;
  }
> = {
  xs: {
    box: 'w-10 h-14 rounded-md',
    rank: 'text-[11px] leading-none',
    cornerSuit: 'w-3 h-3',
    centerSuit: 'w-4 h-4 translate-y-1',
    pad: 'p-1',
    selectedLift: '-translate-y-2.5',
    hideBottomCorner: true,
  },
  mobile: {
    box: 'w-[52px] h-[76px] min-w-0 rounded-lg',
    rank: 'text-[15px] leading-none',
    cornerSuit: 'w-3.5 h-3.5',
    centerSuit: 'w-6 h-6 translate-y-2',
    pad: 'p-1',
    selectedLift: '-translate-y-4',
    hideBottomCorner: true,
  },
  landscape: {
    box: 'w-[64px] h-[90px] min-w-0 rounded-xl',
    rank: 'text-[18px] leading-none',
    cornerSuit: 'w-4 h-4',
    centerSuit: 'w-7 h-7 translate-y-2',
    pad: 'p-1.5',
    selectedLift: '-translate-y-4',
    hideBottomCorner: true,
  },
  'sm-landscape': {
    box: 'w-11 h-16 rounded-lg',
    rank: 'text-[13px] leading-none',
    cornerSuit: 'w-3 h-3',
    centerSuit: 'w-5 h-5 translate-y-1',
    pad: 'p-1',
    selectedLift: '-translate-y-3',
    hideBottomCorner: true,
  },
  sm: {
    box: 'w-13 h-[76px] sm:w-16 sm:h-[94px] rounded-xl',
    rank: 'text-[15px] sm:text-lg leading-none',
    cornerSuit: 'w-3.5 h-3.5 sm:w-4 sm:h-4',
    centerSuit: 'w-6 h-6 sm:w-8 sm:h-8',
    pad: 'p-1 sm:p-1.5',
    selectedLift: '-translate-y-3 sm:-translate-y-4',
  },
  md: {
    box: 'w-15 h-22 sm:w-18 sm:h-26 rounded-xl',
    rank: 'text-base sm:text-lg leading-none',
    cornerSuit: 'w-4 h-4',
    centerSuit: 'w-7 h-7 sm:w-9 sm:h-9',
    pad: 'p-1.5 sm:p-2',
    selectedLift: '-translate-y-4 sm:-translate-y-5',
  },
  lg: {
    box: 'w-[70px] h-[102px] sm:w-[82px] sm:h-[120px] md:w-[88px] md:h-[128px] rounded-xl',
    rank: 'text-lg sm:text-xl md:text-[22px] leading-none',
    cornerSuit: 'w-4 h-4 sm:w-[18px] sm:h-[18px]',
    centerSuit: 'w-8 h-8 sm:w-10 sm:h-10',
    pad: 'p-1.5 sm:p-2',
    selectedLift: '-translate-y-5 sm:-translate-y-6',
  },
};

export function PlayingCard({
  card,
  size = 'md',
  selected = false,
  highlighted = false,
  interactive = false,
  className = '',
  onClick,
}: PlayingCardProps) {
  const rank = getRank(card);
  const suit = getSuit(card);
  const rankLabel = RANK_LABELS[rank];
  const isRed = suit === SUIT_DIAMONDS || suit === SUIT_HEARTS;
  const isHeo = rank === RANK_2;
  const s = SIZE_STYLES[size];

  // Vivid high-contrast crimson red vs ink black
  const colorClass = isRed ? 'text-red-600' : 'text-slate-950';

  const interactiveClass = interactive
    ? 'cursor-pointer card-touch-safe transition-transform duration-150 ease-out sm:hover:-translate-y-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300'
    : 'card-touch-safe';

  const stateClass = selected
    ? `${s.selectedLift} border-amber-400 ring-2 ring-amber-300 shadow-[0_0_16px_rgba(251,191,36,0.55),0_12px_22px_rgba(0,0,0,0.65)] z-20`
    : highlighted
      ? 'border-amber-400 ring-2 ring-amber-300/70 shadow-[0_6px_14px_rgba(0,0,0,0.45)]'
      : 'border-stone-300 shadow-[0_6px_14px_rgba(0,0,0,0.42)]';

  const Tag = interactive ? 'button' : 'div';

  return (
    <Tag
      type={interactive ? 'button' : undefined}
      onClick={onClick}
      onContextMenu={interactive ? (e) => e.preventDefault() : undefined}
      aria-pressed={interactive ? selected : undefined}
      className={`relative shrink-0 bg-gradient-to-b from-white via-[#fffdf7] to-[#f3efe4] border-2 flex flex-col justify-between ${s.box} ${s.pad} ${colorClass} ${interactiveClass} ${stateClass} ${className}`}
    >
      {/* Top-left corner index — big, bold, high-contrast */}
      <div className="flex flex-col items-center self-start font-black tracking-tighter">
        <span className={s.rank}>{rankLabel}</span>
        <SuitSvg suit={suit} className={`${s.cornerSuit} mt-0.5`} />
      </div>

      {/* Center crisp SVG suit pip */}
      <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
        <SuitSvg
          suit={suit}
          className={`${s.centerSuit} ${isHeo ? 'drop-shadow-[0_1px_1px_rgba(0,0,0,0.22)]' : 'opacity-92'}`}
        />
      </div>

      {/* Bottom-right inverted corner index (hidden on compact mobile & landscape rows) */}
      {!s.hideBottomCorner && (
        <div className="flex flex-col items-center self-end rotate-180 font-black tracking-tighter opacity-90">
          <span className={s.rank}>{rankLabel}</span>
          <SuitSvg suit={suit} className={`${s.cornerSuit} mt-0.5`} />
        </div>
      )}

      {/* Subtle gold dot marker for required opening card */}
      {highlighted && (
        <span className="absolute -top-1.5 -right-1.5 w-3 h-3 sm:w-3.5 sm:h-3.5 rounded-full bg-amber-400 border border-emerald-950 shadow" />
      )}
    </Tag>
  );
}

export function CardBack({ className = 'w-8 h-11' }: { className?: string }) {
  return (
    <div
      className={`rounded-md bg-gradient-to-br from-emerald-700 via-emerald-800 to-emerald-950 border border-amber-300/70 shadow-md flex items-center justify-center p-0.5 ${className}`}
      aria-hidden="true"
    >
      <div className="w-full h-full rounded-[4px] border border-amber-300/35 bg-[radial-gradient(circle_at_center,rgba(251,191,36,0.25)_1px,transparent_1px)] bg-[length:6px_6px]" />
    </div>
  );
}
