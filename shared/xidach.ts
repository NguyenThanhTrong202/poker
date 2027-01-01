import {
  type CardId,
  type XiDachCompareResult,
  type XiDachEvaluation,
  type XiDachHandCategory,
  RANK_10,
  RANK_2,
  RANK_3,
  RANK_A,
  RANK_J,
  RANK_K,
  RANK_Q,
} from './types.js';
import { getRank, isValidCard } from './engine.js';

export const XIDACH_MAX_CARDS = 5;
export const XIDACH_PLAYER_MIN_STAND = 16;
export const XIDACH_DEALER_MIN_CHECK = 15;
export const XIDACH_TARGET = 21;

export const XIDACH_CATEGORY_LABELS: Record<XiDachHandCategory, string> = {
  XI_BANG: 'Xì Bàng',
  XI_DACH: 'Xì Dách',
  NGU_LINH: 'Ngũ Linh',
  NORMAL: 'Đủ tuổi',
  BUST: 'Quắc',
};

const CATEGORY_TIER: Record<XiDachHandCategory, number> = {
  BUST: 0,
  NORMAL: 1,
  NGU_LINH: 2,
  XI_DACH: 3,
  XI_BANG: 4,
};

const CATEGORY_MULTIPLIER: Record<XiDachHandCategory, number> = {
  BUST: 1,
  NORMAL: 1,
  NGU_LINH: 2,
  XI_DACH: 2,
  XI_BANG: 2,
};

/**
 * Returns the base point value of a non-Ace card in Vietnamese Xì Dách:
 * - 2..10 -> face value (2..10)
 * - J, Q, K -> 10
 * - A -> returns 0 here (handled via flexible Ace valuation)
 */
export function getXiDachNonAceValue(card: CardId): number {
  const rank = getRank(card);
  if (rank === RANK_A) return 0;
  if (rank === RANK_2) return 2;
  if (rank === RANK_J || rank === RANK_Q || rank === RANK_K) return 10;
  // RANK_3 (0) -> 3 ... RANK_10 (7) -> 10
  return rank - RANK_3 + 3;
}

export function isTenPointCard(card: CardId): boolean {
  const rank = getRank(card);
  return rank === RANK_10 || rank === RANK_J || rank === RANK_Q || rank === RANK_K;
}

function generateAceSums(aceCount: number, allowedValues: readonly number[]): number[] {
  let sums = [0];
  for (let i = 0; i < aceCount; i++) {
    const next = new Set<number>();
    for (const base of sums) {
      for (const val of allowedValues) {
        next.add(base + val);
      }
    }
    sums = Array.from(next);
  }
  return sums;
}

/**
 * Evaluates a Vietnamese Xì Dách hand (2 to 5 cards):
 * - 2 cards:
 *   * A + A -> Xì Bàng (strongest)
 *   * A + (10/J/Q/K) -> Xì Dách (2nd strongest)
 *   * Otherwise A counts as 10 or 11 (best <= 21)
 * - 3 cards: each A picks optimally from {1, 10, 11} for highest total <= 21 (or lowest bust).
 * - 4 cards: each A picks optimally from {1, 10, 11} (dropping to 1 whenever 10/11 busts).
 * - 5 cards: each A counts as 1 (maximizes chance of Ngũ Linh <= 21 and minimizes Ngũ Linh score).
 */
export function evaluateXiDachHand(cards: readonly CardId[]): XiDachEvaluation {
  const validCards = cards.filter(isValidCard);
  const count = validCards.length;

  let aceCount = 0;
  let nonAceSum = 0;

  for (const card of validCards) {
    if (getRank(card) === RANK_A) {
      aceCount += 1;
    } else {
      nonAceSum += getXiDachNonAceValue(card);
    }
  }

  // Natural 2-card hands: Xì Bàng & Xì Dách
  if (count === 2) {
    if (aceCount === 2) {
      return {
        score: 21,
        category: 'XI_BANG',
        label: 'Xì Bàng!',
        canPlayerStand: true,
        canDealerCheck: true,
        isNatural: true,
        isBust: false,
        isNguLinh: false,
      };
    }
    if (aceCount === 1 && validCards.some(isTenPointCard)) {
      return {
        score: 21,
        category: 'XI_DACH',
        label: 'Xì Dách!',
        canPlayerStand: true,
        canDealerCheck: true,
        isNatural: true,
        isBust: false,
        isNguLinh: false,
      };
    }
  }

  let score: number;
  if (aceCount === 0) {
    score = nonAceSum;
  } else if (count === 2) {
    // 2 cards with 1 Ace (and non-10 partner): A = 10 or 11
    const candidates = generateAceSums(aceCount, [10, 11]).map((s) => nonAceSum + s);
    const valid = candidates.filter((s) => s <= XIDACH_TARGET);
    score = valid.length > 0 ? Math.max(...valid) : Math.min(...candidates);
  } else if (count >= 5) {
    // 5 cards: A = 1 is strictly optimal for Ngũ Linh (easiest <= 21 and lowest tie-break score)
    score = nonAceSum + aceCount;
  } else {
    // 3 or 4 cards: A picks optimally from {1, 10, 11}
    const candidates = generateAceSums(aceCount, [1, 10, 11]).map((s) => nonAceSum + s);
    const valid = candidates.filter((s) => s <= XIDACH_TARGET);
    score = valid.length > 0 ? Math.max(...valid) : Math.min(...candidates);
  }

  const isBust = score > XIDACH_TARGET;
  const isNguLinh = !isBust && count === XIDACH_MAX_CARDS;

  let category: XiDachHandCategory;
  let label: string;
  if (isBust) {
    category = 'BUST';
    label = `Quắc (${score})`;
  } else if (isNguLinh) {
    category = 'NGU_LINH';
    label = `Ngũ Linh (${score})`;
  } else {
    category = 'NORMAL';
    label = `${score} điểm`;
  }

  return {
    score,
    category,
    label,
    canPlayerStand: !isBust && (isNguLinh || score >= XIDACH_PLAYER_MIN_STAND),
    canDealerCheck: isBust || isNguLinh || score >= XIDACH_DEALER_MIN_CHECK,
    isNatural: false,
    isBust,
    isNguLinh,
  };
}

/**
 * Compares a Player (Nhà Con) hand against the Dealer (Nhà Cái) hand under Vietnamese Xì Dách rules:
 * - Hierarchy: Xì Bàng > Xì Dách > Ngũ Linh > Normal (16–21) > Quắc (> 21).
 * - Both Quắc -> Draw (0 points).
 * - Both Ngũ Linh -> smaller total wins (+2 / -2); equal -> Draw (0).
 * - Win by Xì Bàng / Xì Dách / Ngũ Linh -> +2 / -2 points.
 * - Normal win -> +1 / -1 point.
 */
export function compareXiDachHands(
  playerCards: readonly CardId[],
  dealerCards: readonly CardId[],
): XiDachCompareResult {
  const player = evaluateXiDachHand(playerCards);
  const dealer = evaluateXiDachHand(dealerCards);

  if (player.category === 'BUST' && dealer.category === 'BUST') {
    return {
      outcome: 'DRAW',
      playerDelta: 0,
      reason: 'Cả hai cùng Quắc — Hòa',
    };
  }

  const playerTier = CATEGORY_TIER[player.category];
  const dealerTier = CATEGORY_TIER[dealer.category];

  if (playerTier > dealerTier) {
    const mult = CATEGORY_MULTIPLIER[player.category];
    return {
      outcome: 'PLAYER_WIN',
      playerDelta: mult,
      reason:
        mult > 1
          ? `Thắng ${XIDACH_CATEGORY_LABELS[player.category]} (+${mult})`
          : 'Thắng (+1)',
    };
  }

  if (dealerTier > playerTier) {
    const mult = CATEGORY_MULTIPLIER[dealer.category];
    return {
      outcome: 'DEALER_WIN',
      playerDelta: -mult,
      reason:
        mult > 1
          ? `Thua ${XIDACH_CATEGORY_LABELS[dealer.category]} (-${mult})`
          : 'Thua (-1)',
    };
  }

  // Equal category tier
  if (player.category === 'XI_BANG' || player.category === 'XI_DACH') {
    return {
      outcome: 'DRAW',
      playerDelta: 0,
      reason: `Cùng ${XIDACH_CATEGORY_LABELS[player.category]} — Hòa`,
    };
  }

  if (player.category === 'NGU_LINH') {
    // In Vietnamese Xì Dách, smaller Ngũ Linh score wins!
    if (player.score < dealer.score) {
      return {
        outcome: 'PLAYER_WIN',
        playerDelta: 2,
        reason: `Thắng Ngũ Linh nhỏ điểm hơn (${player.score} vs ${dealer.score}) (+2)`,
      };
    }
    if (dealer.score < player.score) {
      return {
        outcome: 'DEALER_WIN',
        playerDelta: -2,
        reason: `Thua Ngũ Linh (${player.score} vs ${dealer.score}) (-2)`,
      };
    }
    return {
      outcome: 'DRAW',
      playerDelta: 0,
      reason: `Cùng Ngũ Linh ${player.score} — Hòa`,
    };
  }

  // NORMAL vs NORMAL: higher score wins
  if (player.score > dealer.score) {
    return {
      outcome: 'PLAYER_WIN',
      playerDelta: 1,
      reason: `Thắng (${player.score} vs ${dealer.score}) (+1)`,
    };
  }
  if (dealer.score > player.score) {
    return {
      outcome: 'DEALER_WIN',
      playerDelta: -1,
      reason: `Thua (${player.score} vs ${dealer.score}) (-1)`,
    };
  }

  return {
    outcome: 'DRAW',
    playerDelta: 0,
    reason: `Bằng ${player.score} điểm — Hòa`,
  };
}
