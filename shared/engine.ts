import {
  type CanBeatOptions,
  type CardId,
  type Combo,
  type ComboType,
  type HandPenalties,
  type InstantWinType,
  type Rank,
  type Suit,
  DECK_SIZE,
  HAND_SIZE,
  MAX_PLAYERS,
  MIN_PLAYERS,
  RANK_2,
  RANK_3,
  RANK_A,
  RANK_LABELS,
  SUIT_CLUBS,
  SUIT_DIAMONDS,
  SUIT_HEARTS,
  SUIT_SPADES,
  SUIT_SYMBOLS,
} from './types.js';

// --- Card encoding helpers ---

export function isValidCard(id: number): id is CardId {
  return Number.isInteger(id) && id >= 0 && id < DECK_SIZE;
}

export function getRank(id: CardId): Rank {
  return Math.floor(id / 4) as Rank;
}

export function getSuit(id: CardId): Suit {
  return (id % 4) as Suit;
}

export function makeCard(rank: Rank, suit: Suit): CardId {
  return rank * 4 + suit;
}

export function isTwo(id: CardId): boolean {
  return getRank(id) === RANK_2;
}

export function formatCard(id: CardId): string {
  if (!isValidCard(id)) {
    throw new RangeError(`Invalid card id: ${id}`);
  }
  return `${RANK_LABELS[getRank(id)]}${SUIT_SYMBOLS[getSuit(id)]}`;
}

export function sortCards(cards: readonly CardId[]): CardId[] {
  return [...cards].sort((a, b) => a - b);
}

/**
 * Sorts a hand by grouping playable Tiến Lên combos together:
 * 4 đôi thông -> Tứ quý -> 3 đôi thông -> Sảnh (>= 3 lá, không có 2) -> Sám cô -> Đôi -> Rác.
 * Always returns an exact permutation of the input cards.
 */
export function sortCardsByGroups(cards: readonly CardId[]): CardId[] {
  const sorted = sortCards(cards);
  const buckets: CardId[][] = Array.from({ length: 13 }, () => []);
  for (const card of sorted) {
    if (isValidCard(card)) {
      buckets[getRank(card)]!.push(card);
    }
  }

  const grouped: CardId[] = [];

  // Helper to pull N cards from a rank bucket
  const take = (rank: number, count: number): CardId[] => {
    const bucket = buckets[rank]!;
    return bucket.splice(0, count);
  };

  // 1. Extract 4 đôi thông (4 consecutive pairs, ranks 0..11)
  for (let r = RANK_3; r <= RANK_A - 3; r++) {
    if (
      buckets[r]!.length >= 2 &&
      buckets[r + 1]!.length >= 2 &&
      buckets[r + 2]!.length >= 2 &&
      buckets[r + 3]!.length >= 2
    ) {
      grouped.push(
        ...take(r, 2),
        ...take(r + 1, 2),
        ...take(r + 2, 2),
        ...take(r + 3, 2),
      );
    }
  }

  // 2. Extract Tứ quý (4 of a kind)
  for (let r = RANK_3; r <= RANK_2; r++) {
    if (buckets[r]!.length === 4) {
      grouped.push(...take(r, 4));
    }
  }

  // 3. Extract 3 đôi thông (3 consecutive pairs, ranks 0..11)
  for (let r = RANK_3; r <= RANK_A - 2; r++) {
    if (
      buckets[r]!.length >= 2 &&
      buckets[r + 1]!.length >= 2 &&
      buckets[r + 2]!.length >= 2
    ) {
      grouped.push(...take(r, 2), ...take(r + 1, 2), ...take(r + 2, 2));
    }
  }

  // 4. Extract longest Straights (>= 3 consecutive ranks, excluding 2)
  let foundStraight = true;
  while (foundStraight) {
    foundStraight = false;
    let bestStart = -1;
    let bestLen = 0;
    let runStart = -1;
    let runLen = 0;

    for (let r = RANK_3; r <= RANK_A; r++) {
      if (buckets[r]!.length >= 1) {
        if (runLen === 0) runStart = r;
        runLen += 1;
        if (runLen > bestLen) {
          bestLen = runLen;
          bestStart = runStart;
        }
      } else {
        runLen = 0;
      }
    }

    if (bestLen >= 3 && bestStart >= 0) {
      foundStraight = true;
      for (let r = bestStart; r < bestStart + bestLen; r++) {
        grouped.push(...take(r, 1));
      }
    }
  }

  // 5. Extract Sám cô (3 of a kind)
  for (let r = RANK_3; r <= RANK_2; r++) {
    if (buckets[r]!.length === 3) {
      grouped.push(...take(r, 3));
    }
  }

  // 6. Extract Đôi (pairs)
  for (let r = RANK_3; r <= RANK_2; r++) {
    if (buckets[r]!.length === 2) {
      grouped.push(...take(r, 2));
    }
  }

  // 7. Remaining single cards (Rác), ascending
  for (let r = RANK_3; r <= RANK_2; r++) {
    if (buckets[r]!.length > 0) {
      grouped.push(...take(r, buckets[r]!.length));
    }
  }

  return grouped;
}

export function hasUniqueValidCards(cards: readonly CardId[]): boolean {
  const seen = new Set<number>();
  for (const card of cards) {
    if (!isValidCard(card) || seen.has(card)) {
      return false;
    }
    seen.add(card);
  }
  return true;
}

// --- Deck & dealing ---

export function createDeck(): CardId[] {
  return Array.from({ length: DECK_SIZE }, (_, i) => i);
}

/**
 * Fisher-Yates shuffle returning a new array without mutating the input.
 */
export function shuffleDeck(
  deck: readonly CardId[] = createDeck(),
  rng: () => number = Math.random,
): CardId[] {
  const copy = [...deck];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = tmp;
  }
  return copy;
}

/**
 * Shuffles a 52-card deck and deals 13 sorted cards per player (supports 2 to 4 players).
 */
export function dealCards(
  playerCount: number,
  rng: () => number = Math.random,
): CardId[][] {
  if (
    !Number.isInteger(playerCount) ||
    playerCount < MIN_PLAYERS ||
    playerCount > MAX_PLAYERS
  ) {
    throw new RangeError(
      `playerCount must be an integer between ${MIN_PLAYERS} and ${MAX_PLAYERS}, got ${playerCount}`,
    );
  }

  const shuffled = shuffleDeck(createDeck(), rng);
  const hands: CardId[][] = [];

  for (let p = 0; p < playerCount; p++) {
    const start = p * HAND_SIZE;
    hands.push(sortCards(shuffled.slice(start, start + HAND_SIZE)));
  }

  return hands;
}

// --- Combo classification ---

function buildCombo(type: ComboType, sortedCards: CardId[]): Combo {
  const highCard = sortedCards[sortedCards.length - 1]!;
  return {
    type,
    cards: sortedCards,
    length: sortedCards.length,
    highCard,
    highRank: getRank(highCard),
  };
}

function isConsecutivePairs(sortedRanks: readonly Rank[]): boolean {
  const len = sortedRanks.length;
  if (len % 2 !== 0 || len < 6) {
    return false;
  }
  // Consecutive pairs (đôi thông) cannot contain 2 (Heo)
  if (sortedRanks[len - 1]! >= RANK_2) {
    return false;
  }

  const pairCount = len / 2;
  for (let p = 0; p < pairCount; p++) {
    const first = sortedRanks[p * 2]!;
    const second = sortedRanks[p * 2 + 1]!;
    if (first !== second) {
      return false;
    }
    if (p > 0 && first !== sortedRanks[(p - 1) * 2]! + 1) {
      return false;
    }
  }
  return true;
}

function isStraight(sortedRanks: readonly Rank[]): boolean {
  const len = sortedRanks.length;
  if (len < 3) {
    return false;
  }
  // Straight (sảnh) cannot contain 2 (Heo)
  if (sortedRanks[len - 1]! >= RANK_2) {
    return false;
  }

  for (let i = 1; i < len; i++) {
    if (sortedRanks[i]! !== sortedRanks[i - 1]! + 1) {
      return false;
    }
  }
  return true;
}

/**
 * Classifies a set of cards into a valid Tiến Lên Miền Nam combo, or returns null if invalid.
 * Supported combos:
 * - SINGLE (Rác)
 * - PAIR (Đôi)
 * - TRIPLE (Sám cô)
 * - STRAIGHT (Sảnh >= 3 lá, không chứa 2)
 * - THREE_PAIRS (3 đôi thông, không chứa 2)
 * - FOUR_PAIRS (4 đôi thông, không chứa 2)
 * - FOUR_OF_A_KIND (Tứ quý)
 */
export function classifyCombo(cards: readonly CardId[]): Combo | null {
  const len = cards.length;
  if (len === 0 || len > 12 || !hasUniqueValidCards(cards)) {
    return null;
  }

  const sorted = sortCards(cards);
  const ranks = sorted.map(getRank);

  if (len === 1) {
    return buildCombo('SINGLE', sorted);
  }

  const firstRank = ranks[0]!;
  const allSameRank = ranks.every((r) => r === firstRank);

  if (allSameRank) {
    if (len === 2) return buildCombo('PAIR', sorted);
    if (len === 3) return buildCombo('TRIPLE', sorted);
    if (len === 4) return buildCombo('FOUR_OF_A_KIND', sorted);
    return null;
  }

  if (isStraight(ranks)) {
    return buildCombo('STRAIGHT', sorted);
  }

  if (len === 6 && isConsecutivePairs(ranks)) {
    return buildCombo('THREE_PAIRS', sorted);
  }

  if (len === 8 && isConsecutivePairs(ranks)) {
    return buildCombo('FOUR_PAIRS', sorted);
  }

  return null;
}

// --- Move validation & Southern chopping rules (Luật chặt Miền Nam) ---

function isSingleTwo(combo: Combo): boolean {
  return combo.type === 'SINGLE' && combo.highRank === RANK_2;
}

function isPairTwos(combo: Combo): boolean {
  return combo.type === 'PAIR' && combo.highRank === RANK_2;
}

/**
 * Checks whether `nextCards` can legally beat `prevCombo` under Tiến Lên Miền Nam rules:
 * - `prevCombo === null`: starting a new trick — any valid combo is allowed (requires being in-round).
 * - Same combo type: higher `highCard` wins (STRAIGHT also requires equal length).
 * - Southern chopping rules (Chặt):
 *   * `THREE_PAIRS` (3 đôi thông): chops 1 heo (`SINGLE` of rank 2).
 *   * `FOUR_OF_A_KIND` (Tứ quý): chops 1 heo, đôi heo (`PAIR` of rank 2), and any `THREE_PAIRS`.
 *   * `FOUR_PAIRS` (4 đôi thông): chops 1 heo, đôi heo, `THREE_PAIRS`, `FOUR_OF_A_KIND`, and smaller `FOUR_PAIRS`
 *     — and is allowed to chop even without a round (`options.outOfRound = true`).
 */
export function canBeat(
  prevCombo: Combo | null,
  nextCards: readonly CardId[],
  options: CanBeatOptions = {},
): boolean {
  const nextCombo = classifyCombo(nextCards);
  if (!nextCombo) {
    return false;
  }

  const outOfRound = options.outOfRound ?? false;

  if (prevCombo === null) {
    return !outOfRound;
  }

  const prevSingleTwo = isSingleTwo(prevCombo);
  const prevPairTwos = isPairTwos(prevCombo);

  // Chặt không cần vòng: ONLY 4 đôi thông is allowed when out of round
  if (outOfRound) {
    if (nextCombo.type !== 'FOUR_PAIRS') {
      return false;
    }
    if (prevCombo.type === 'FOUR_PAIRS') {
      return nextCombo.highCard > prevCombo.highCard;
    }
    return (
      prevSingleTwo ||
      prevPairTwos ||
      prevCombo.type === 'THREE_PAIRS' ||
      prevCombo.type === 'FOUR_OF_A_KIND'
    );
  }

  // Same combo type comparison
  if (nextCombo.type === prevCombo.type) {
    if (nextCombo.type === 'STRAIGHT') {
      return (
        nextCombo.length === prevCombo.length &&
        nextCombo.highCard > prevCombo.highCard
      );
    }
    return nextCombo.highCard > prevCombo.highCard;
  }

  // Cross-type Southern chopping rules (Luật chặt Miền Nam)
  if (nextCombo.type === 'THREE_PAIRS') {
    return prevSingleTwo;
  }

  if (nextCombo.type === 'FOUR_OF_A_KIND') {
    return prevSingleTwo || prevPairTwos || prevCombo.type === 'THREE_PAIRS';
  }

  if (nextCombo.type === 'FOUR_PAIRS') {
    return (
      prevSingleTwo ||
      prevPairTwos ||
      prevCombo.type === 'THREE_PAIRS' ||
      prevCombo.type === 'FOUR_OF_A_KIND'
    );
  }

  return false;
}

/**
 * Convenience helper checking if `nextCards` can legally chop `prevCombo` out-of-round
 * (chặt không cần vòng — only valid with 4 đôi thông).
 */
export function canChopOutOfRound(
  prevCombo: Combo | null,
  nextCards: readonly CardId[],
): boolean {
  return canBeat(prevCombo, nextCards, { outOfRound: true });
}

/**
 * Returns true if playing `nextCards` on `prevCombo` is a valid chopping move (chặt / chặt đè).
 */
export function isChopMove(
  prevCombo: Combo | null,
  nextCards: readonly CardId[],
  options: CanBeatOptions = {},
): boolean {
  if (!prevCombo || !canBeat(prevCombo, nextCards, options)) {
    return false;
  }
  const nextCombo = classifyCombo(nextCards);
  if (!nextCombo) {
    return false;
  }

  return (
    nextCombo.type === 'THREE_PAIRS' ||
    nextCombo.type === 'FOUR_OF_A_KIND' ||
    nextCombo.type === 'FOUR_PAIRS'
  );
}

// --- Instant win detection (Tới trắng) ---

/**
 * Checks a 13-card starting hand for Tiến Lên Miền Nam instant win (Tới trắng):
 * 1. `DRAGON_STRAIGHT`: Sảnh rồng 3 → A (contains all 12 ranks 3..A)
 * 2. `FOUR_TWOS`: Tứ quý 2 (contains all four 2s)
 * 3. `FIVE_CONSECUTIVE_PAIRS`: 5 đôi thông (5 consecutive ranks in 3..A, each with >= 2 cards; no 2s)
 * 4. `SIX_PAIRS`: 6 đôi (sum of floor(count[rank] / 2) >= 6 across all ranks)
 */
export function checkInstantWin(hand: readonly CardId[]): InstantWinType | null {
  if (hand.length !== HAND_SIZE || !hasUniqueValidCards(hand)) {
    return null;
  }

  const rankCounts = new Array<number>(13).fill(0);
  for (const card of hand) {
    rankCounts[getRank(card)]! += 1;
  }

  // 1. Sảnh rồng 3 → A (all 12 ranks 0..11 present at least once)
  let hasDragonStraight = true;
  for (let r = RANK_3; r <= RANK_A; r++) {
    if (rankCounts[r]! < 1) {
      hasDragonStraight = false;
      break;
    }
  }
  if (hasDragonStraight) {
    return 'DRAGON_STRAIGHT';
  }

  // 2. Tứ quý 2
  if (rankCounts[RANK_2] === 4) {
    return 'FOUR_TWOS';
  }

  // 3. 5 đôi thông (5 consecutive ranks in 3..A, excluding 2)
  let consecutivePairRun = 0;
  for (let r = RANK_3; r <= RANK_A; r++) {
    if (rankCounts[r]! >= 2) {
      consecutivePairRun += 1;
      if (consecutivePairRun >= 5) {
        return 'FIVE_CONSECUTIVE_PAIRS';
      }
    } else {
      consecutivePairRun = 0;
    }
  }

  // 4. 6 đôi (including triples as 1 pair and four-of-a-kinds as 2 pairs)
  let pairCount = 0;
  for (let r = RANK_3; r <= RANK_2; r++) {
    pairCount += Math.floor(rankCounts[r]! / 2);
  }
  if (pairCount >= 6) {
    return 'SIX_PAIRS';
  }

  return null;
}

// --- End-of-round penalties (Thối 2, Thối hàng, Cóng) ---

export function getRankLabel(rank: number, totalPlayers: number): string {
  if (rank === 1) return 'Nhất';
  if (rank === totalPlayers) return 'Bét';
  if (rank === 2) return 'Nhì';
  if (rank === 3) return 'Ba';
  return `Hạng ${rank}`;
}

/**
 * Evaluates leftover cards at round end for Tiến Lên Miền Nam penalties:
 * - Cóng (cháy bài): never played a single card (all 13 cards remain), excluded on instant-win deals.
 * - Thối 2 (heo đen / heo đỏ).
 * - Thối hàng: Tứ quý, 4 đôi thông, 3 đôi thông (extracted greedily without double counting).
 */
export function evaluateHandPenalties(
  remainingHand: readonly CardId[],
  cardsPlayedCount: number,
  options: { isInstantWinRound?: boolean } = {},
): HandPenalties {
  const sorted = sortCards(remainingHand);
  const cong =
    !options.isInstantWinRound &&
    cardsPlayedCount === 0 &&
    sorted.length === HAND_SIZE;

  const buckets: CardId[][] = Array.from({ length: 13 }, () => []);
  for (const card of sorted) {
    if (isValidCard(card)) {
      buckets[getRank(card)]!.push(card);
    }
  }

  const fourOfAKinds: CardId[][] = [];
  const fourPairs: CardId[][] = [];
  const threePairs: CardId[][] = [];
  const blackTwos: CardId[] = [];
  const redTwos: CardId[] = [];

  // 1. Extract Tứ quý (ranks 0..11; 2s are counted separately as heo unless quad 2)
  for (let r = RANK_3; r <= RANK_A; r++) {
    if (buckets[r]!.length === 4) {
      fourOfAKinds.push(buckets[r]!.splice(0, 4));
    }
  }

  // 2. Extract 4 đôi thông (ranks 0..11)
  for (let r = RANK_3; r <= RANK_A - 3; r++) {
    if (
      buckets[r]!.length >= 2 &&
      buckets[r + 1]!.length >= 2 &&
      buckets[r + 2]!.length >= 2 &&
      buckets[r + 3]!.length >= 2
    ) {
      fourPairs.push([
        ...buckets[r]!.splice(0, 2),
        ...buckets[r + 1]!.splice(0, 2),
        ...buckets[r + 2]!.splice(0, 2),
        ...buckets[r + 3]!.splice(0, 2),
      ]);
    }
  }

  // 3. Extract 3 đôi thông (ranks 0..11)
  for (let r = RANK_3; r <= RANK_A - 2; r++) {
    if (
      buckets[r]!.length >= 2 &&
      buckets[r + 1]!.length >= 2 &&
      buckets[r + 2]!.length >= 2
    ) {
      threePairs.push([
        ...buckets[r]!.splice(0, 2),
        ...buckets[r + 1]!.splice(0, 2),
        ...buckets[r + 2]!.splice(0, 2),
      ]);
    }
  }

  // 4. Remaining 2s (Heo đen & Heo đỏ)
  for (const card of buckets[RANK_2]!) {
    const suit = getSuit(card);
    if (suit === SUIT_SPADES || suit === SUIT_CLUBS) {
      blackTwos.push(card);
    } else if (suit === SUIT_DIAMONDS || suit === SUIT_HEARTS) {
      redTwos.push(card);
    }
  }

  const labels: string[] = [];
  if (cong) {
    labels.push('Cóng (13 lá)');
  }
  if (redTwos.length > 0) {
    labels.push(`Thối ${redTwos.length} heo đỏ (${redTwos.map(formatCard).join(', ')})`);
  }
  if (blackTwos.length > 0) {
    labels.push(`Thối ${blackTwos.length} heo đen (${blackTwos.map(formatCard).join(', ')})`);
  }
  for (const group of fourPairs) {
    labels.push(`Thối 4 đôi thông (${RANK_LABELS[getRank(group[0]!)]}→${RANK_LABELS[getRank(group[7]!)]})`);
  }
  for (const group of fourOfAKinds) {
    labels.push(`Thối tứ quý ${RANK_LABELS[getRank(group[0]!)]}`);
  }
  for (const group of threePairs) {
    labels.push(`Thối 3 đôi thông (${RANK_LABELS[getRank(group[0]!)]}→${RANK_LABELS[getRank(group[5]!)]})`);
  }

  return {
    blackTwos,
    redTwos,
    threePairs,
    fourPairs,
    fourOfAKinds,
    cong,
    labels,
  };
}
