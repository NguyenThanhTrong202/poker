import { describe, expect, it } from 'vitest';
import {
  DECK_SIZE,
  HAND_SIZE,
  RANK_10,
  RANK_2,
  RANK_3,
  RANK_4,
  RANK_5,
  RANK_6,
  RANK_7,
  RANK_8,
  RANK_9,
  RANK_A,
  RANK_J,
  RANK_K,
  RANK_Q,
  SUIT_CLUBS,
  SUIT_DIAMONDS,
  SUIT_HEARTS,
  SUIT_SPADES,
  type CardId,
  type Rank,
  type Suit,
} from './types';
import {
  canBeat,
  canChopOutOfRound,
  checkInstantWin,
  classifyCombo,
  createDeck,
  dealCards,
  evaluateHandPenalties,
  formatCard,
  getRank,
  getRankLabel,
  getSuit,
  isChopMove,
  isTwo,
  isValidCard,
  makeCard,
  shuffleDeck,
  sortCards,
  sortCardsByGroups,
  suggestSelection,
} from './engine';

// Shorthand helper for readable test cards: c(RANK_3, SUIT_SPADES) => 0
const c = (rank: Rank, suit: Suit): CardId => makeCard(rank, suit);

// Shorthand for a pair of the same rank using ♠ and ♣ (or custom suits)
const pair = (rank: Rank, s1: Suit = SUIT_SPADES, s2: Suit = SUIT_CLUBS): CardId[] => [
  c(rank, s1),
  c(rank, s2),
];

// Shorthand for a four-of-a-kind of a rank
const quad = (rank: Rank): CardId[] => [
  c(rank, SUIT_SPADES),
  c(rank, SUIT_CLUBS),
  c(rank, SUIT_DIAMONDS),
  c(rank, SUIT_HEARTS),
];

describe('Card encoding (0..51)', () => {
  it('encodes and decodes all 52 cards consistently', () => {
    for (let id = 0; id < DECK_SIZE; id++) {
      expect(isValidCard(id)).toBe(true);
      const rank = getRank(id);
      const suit = getSuit(id);
      expect(rank).toBe(Math.floor(id / 4));
      expect(suit).toBe(id % 4);
      expect(makeCard(rank, suit)).toBe(id);
    }
  });

  it('maps boundary cards accurately (3♠=0, 3♥=3, A♥=47, 2♠=48, 2♥=51)', () => {
    expect(formatCard(0)).toBe('3♠');
    expect(formatCard(1)).toBe('3♣');
    expect(formatCard(2)).toBe('3♦');
    expect(formatCard(3)).toBe('3♥');
    expect(formatCard(44)).toBe('A♠');
    expect(formatCard(47)).toBe('A♥');
    expect(formatCard(48)).toBe('2♠');
    expect(formatCard(49)).toBe('2♣');
    expect(formatCard(50)).toBe('2♦');
    expect(formatCard(51)).toBe('2♥');
  });

  it('validates card ids and identifies 2s (Heo)', () => {
    expect(isValidCard(-1)).toBe(false);
    expect(isValidCard(52)).toBe(false);
    expect(isValidCard(1.5)).toBe(false);
    expect(isValidCard(Number.NaN)).toBe(false);
    expect(() => formatCard(52)).toThrow(RangeError);

    expect(isTwo(47)).toBe(false);
    expect(isTwo(48)).toBe(true);
    expect(isTwo(49)).toBe(true);
    expect(isTwo(50)).toBe(true);
    expect(isTwo(51)).toBe(true);
  });
});

describe('Deck shuffling and dealing', () => {
  it('creates a 52-card deck and shuffles without mutating original', () => {
    const original = createDeck();
    expect(original).toHaveLength(DECK_SIZE);
    const snapshot = [...original];

    let seed = 42;
    const seededRng = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };

    const shuffled = shuffleDeck(original, seededRng);
    expect(original).toEqual(snapshot);
    expect(shuffled).toHaveLength(DECK_SIZE);
    expect(new Set(shuffled).size).toBe(DECK_SIZE);
    expect(shuffled).not.toEqual(original);
  });

  it.each([2, 3, 4])('deals 13 unique sorted cards each for %i players', (playerCount) => {
    const hands = dealCards(playerCount);
    expect(hands).toHaveLength(playerCount);

    const allCards = new Set<number>();
    for (const hand of hands) {
      expect(hand).toHaveLength(HAND_SIZE);
      for (let i = 0; i < hand.length; i++) {
        const card = hand[i]!;
        expect(isValidCard(card)).toBe(true);
        expect(allCards.has(card)).toBe(false);
        allCards.add(card);
        if (i > 0) {
          expect(card).toBeGreaterThan(hand[i - 1]!);
        }
      }
    }
    expect(allCards.size).toBe(playerCount * HAND_SIZE);
  });

  it('rejects unsupported player counts', () => {
    expect(() => dealCards(0)).toThrow(RangeError);
    expect(() => dealCards(1)).toThrow(RangeError);
    expect(() => dealCards(5)).toThrow(RangeError);
    expect(() => dealCards(2.5)).toThrow(RangeError);
  });
});

describe('classifyCombo', () => {
  it('rejects empty, invalid, out-of-range, and duplicate cards', () => {
    expect(classifyCombo([])).toBeNull();
    expect(classifyCombo([-1])).toBeNull();
    expect(classifyCombo([52])).toBeNull();
    expect(classifyCombo([1.2])).toBeNull();
    expect(classifyCombo([0, 0])).toBeNull();
    expect(classifyCombo([0, 1, 1])).toBeNull();
  });

  it('classifies SINGLE, PAIR, TRIPLE, and FOUR_OF_A_KIND', () => {
    expect(classifyCombo([0])).toEqual({
      type: 'SINGLE',
      cards: [0],
      length: 1,
      highCard: 0,
      highRank: RANK_3,
    });

    expect(classifyCombo([51])).toEqual({
      type: 'SINGLE',
      cards: [51],
      length: 1,
      highCard: 51,
      highRank: RANK_2,
    });

    // Unsorted input is normalized ascending
    expect(classifyCombo([c(RANK_K, SUIT_HEARTS), c(RANK_K, SUIT_SPADES)])).toEqual({
      type: 'PAIR',
      cards: [c(RANK_K, SUIT_SPADES), c(RANK_K, SUIT_HEARTS)],
      length: 2,
      highCard: c(RANK_K, SUIT_HEARTS),
      highRank: RANK_K,
    });

    expect(
      classifyCombo([c(RANK_7, SUIT_HEARTS), c(RANK_7, SUIT_SPADES), c(RANK_7, SUIT_DIAMONDS)]),
    ).toEqual({
      type: 'TRIPLE',
      cards: [c(RANK_7, SUIT_SPADES), c(RANK_7, SUIT_DIAMONDS), c(RANK_7, SUIT_HEARTS)],
      length: 3,
      highCard: c(RANK_7, SUIT_HEARTS),
      highRank: RANK_7,
    });

    expect(classifyCombo(quad(RANK_9))).toEqual({
      type: 'FOUR_OF_A_KIND',
      cards: quad(RANK_9),
      length: 4,
      highCard: c(RANK_9, SUIT_HEARTS),
      highRank: RANK_9,
    });

    // Non-matching ranks
    expect(classifyCombo([c(RANK_3, SUIT_SPADES), c(RANK_4, SUIT_SPADES)])).toBeNull();
    expect(classifyCombo([c(RANK_3, SUIT_SPADES), c(RANK_3, SUIT_CLUBS), c(RANK_4, SUIT_SPADES)])).toBeNull();
  });

  it('classifies valid STRAIGHT (>= 3 cards up to 3→A) and rejects straights containing 2', () => {
    // 3-card straight (unsorted, mixed suits)
    const s3 = classifyCombo([
      c(RANK_5, SUIT_HEARTS),
      c(RANK_3, SUIT_CLUBS),
      c(RANK_4, SUIT_DIAMONDS),
    ]);
    expect(s3).toEqual({
      type: 'STRAIGHT',
      cards: [c(RANK_3, SUIT_CLUBS), c(RANK_4, SUIT_DIAMONDS), c(RANK_5, SUIT_HEARTS)],
      length: 3,
      highCard: c(RANK_5, SUIT_HEARTS),
      highRank: RANK_5,
    });

    // Q-K-A straight (highest legal rank is A)
    const qka = classifyCombo([
      c(RANK_Q, SUIT_SPADES),
      c(RANK_K, SUIT_CLUBS),
      c(RANK_A, SUIT_DIAMONDS),
    ]);
    expect(qka?.type).toBe('STRAIGHT');
    expect(qka?.highRank).toBe(RANK_A);

    // 12-card dragon straight 3..A
    const dragon12 = Array.from({ length: 12 }, (_, r) => c(r as Rank, SUIT_SPADES));
    const classifiedDragon = classifyCombo(dragon12);
    expect(classifiedDragon?.type).toBe('STRAIGHT');
    expect(classifiedDragon?.length).toBe(12);
    expect(classifiedDragon?.highRank).toBe(RANK_A);

    // INVALID: straights containing 2 (Heo)
    expect(
      classifyCombo([c(RANK_K, SUIT_SPADES), c(RANK_A, SUIT_CLUBS), c(RANK_2, SUIT_DIAMONDS)]),
    ).toBeNull(); // K-A-2
    expect(
      classifyCombo([
        c(RANK_Q, SUIT_SPADES),
        c(RANK_K, SUIT_CLUBS),
        c(RANK_A, SUIT_DIAMONDS),
        c(RANK_2, SUIT_HEARTS),
      ]),
    ).toBeNull(); // Q-K-A-2
    expect(
      classifyCombo([c(RANK_A, SUIT_SPADES), c(RANK_2, SUIT_CLUBS), c(RANK_3, SUIT_DIAMONDS)]),
    ).toBeNull(); // A-2-3
    expect(
      classifyCombo([c(RANK_2, SUIT_SPADES), c(RANK_3, SUIT_CLUBS), c(RANK_4, SUIT_DIAMONDS)]),
    ).toBeNull(); // 2-3-4
    expect(
      classifyCombo([...dragon12, c(RANK_2, SUIT_SPADES)]),
    ).toBeNull(); // 3..A..2 (13 cards)

    // INVALID: gap in ranks or duplicate rank
    expect(
      classifyCombo([c(RANK_3, SUIT_SPADES), c(RANK_4, SUIT_CLUBS), c(RANK_6, SUIT_DIAMONDS)]),
    ).toBeNull();
    expect(
      classifyCombo([
        c(RANK_3, SUIT_SPADES),
        c(RANK_3, SUIT_CLUBS),
        c(RANK_4, SUIT_DIAMONDS),
        c(RANK_5, SUIT_HEARTS),
      ]),
    ).toBeNull();
  });

  it('classifies THREE_PAIRS and FOUR_PAIRS and rejects consecutive pairs containing 2', () => {
    const threePairs = classifyCombo([...pair(RANK_3), ...pair(RANK_4), ...pair(RANK_5)]);
    expect(threePairs?.type).toBe('THREE_PAIRS');
    expect(threePairs?.highCard).toBe(c(RANK_5, SUIT_CLUBS));

    const maxThreePairs = classifyCombo([...pair(RANK_Q), ...pair(RANK_K), ...pair(RANK_A)]);
    expect(maxThreePairs?.type).toBe('THREE_PAIRS');
    expect(maxThreePairs?.highRank).toBe(RANK_A);

    const fourPairs = classifyCombo([
      ...pair(RANK_J),
      ...pair(RANK_Q),
      ...pair(RANK_K),
      ...pair(RANK_A),
    ]);
    expect(fourPairs?.type).toBe('FOUR_PAIRS');
    expect(fourPairs?.highRank).toBe(RANK_A);

    // INVALID: consecutive pairs containing 2
    expect(classifyCombo([...pair(RANK_K), ...pair(RANK_A), ...pair(RANK_2)])).toBeNull();
    expect(
      classifyCombo([...pair(RANK_Q), ...pair(RANK_K), ...pair(RANK_A), ...pair(RANK_2)]),
    ).toBeNull();

    // INVALID: non-consecutive pairs, quad + pair, two triples, 2 pairs, 5 pairs
    expect(classifyCombo([...pair(RANK_3), ...pair(RANK_4), ...pair(RANK_6)])).toBeNull();
    expect(classifyCombo([...quad(RANK_3), ...pair(RANK_4)])).toBeNull();
    expect(
      classifyCombo([
        c(RANK_3, SUIT_SPADES),
        c(RANK_3, SUIT_CLUBS),
        c(RANK_3, SUIT_DIAMONDS),
        c(RANK_4, SUIT_SPADES),
        c(RANK_4, SUIT_CLUBS),
        c(RANK_4, SUIT_DIAMONDS),
      ]),
    ).toBeNull();
    expect(classifyCombo([...pair(RANK_3), ...pair(RANK_4)])).toBeNull();
    expect(
      classifyCombo([
        ...pair(RANK_3),
        ...pair(RANK_4),
        ...pair(RANK_5),
        ...pair(RANK_6),
        ...pair(RANK_7),
      ]),
    ).toBeNull();
  });
});

describe('canBeat — standard comparisons', () => {
  it('allows any valid combo when prevCombo is null (leading a new trick)', () => {
    expect(canBeat(null, [c(RANK_3, SUIT_SPADES)])).toBe(true);
    expect(canBeat(null, pair(RANK_A))).toBe(true);
    expect(canBeat(null, [c(RANK_3, SUIT_SPADES), c(RANK_4, SUIT_CLUBS), c(RANK_5, SUIT_DIAMONDS)])).toBe(true);
    expect(canBeat(null, [])).toBe(false);
    expect(canBeat(null, [c(RANK_K, SUIT_SPADES), c(RANK_A, SUIT_CLUBS), c(RANK_2, SUIT_DIAMONDS)])).toBe(false);
    // Cannot lead a new trick when out of round
    expect(canBeat(null, [...pair(RANK_3), ...pair(RANK_4), ...pair(RANK_5), ...pair(RANK_6)], { outOfRound: true })).toBe(false);
  });

  it('compares SINGLEs by rank and suit (♠ < ♣ < ♦ < ♥)', () => {
    const threeSpades = classifyCombo([c(RANK_3, SUIT_SPADES)])!;
    const threeHearts = classifyCombo([c(RANK_3, SUIT_HEARTS)])!;
    const twoDiamonds = classifyCombo([c(RANK_2, SUIT_DIAMONDS)])!;

    expect(canBeat(threeSpades, [c(RANK_3, SUIT_CLUBS)])).toBe(true);
    expect(canBeat(threeHearts, [c(RANK_4, SUIT_SPADES)])).toBe(true);
    expect(canBeat(threeHearts, [c(RANK_3, SUIT_DIAMONDS)])).toBe(false);
    expect(canBeat(twoDiamonds, [c(RANK_2, SUIT_HEARTS)])).toBe(true);
    expect(canBeat(twoDiamonds, [c(RANK_2, SUIT_CLUBS)])).toBe(false);
  });

  it('compares PAIRs by rank and highest suit', () => {
    const pair3ClubDiamond = classifyCombo(pair(RANK_3, SUIT_CLUBS, SUIT_DIAMONDS))!;
    const pair3SpadeHeart = classifyCombo(pair(RANK_3, SUIT_SPADES, SUIT_HEARTS))!;
    const pair2ClubDiamond = classifyCombo(pair(RANK_2, SUIT_CLUBS, SUIT_DIAMONDS))!;

    // Same rank: {3♠, 3♥} beats {3♣, 3♦} because 3♥ > 3♦
    expect(canBeat(pair3ClubDiamond, pair(RANK_3, SUIT_SPADES, SUIT_HEARTS))).toBe(true);
    expect(canBeat(pair3SpadeHeart, pair(RANK_3, SUIT_CLUBS, SUIT_DIAMONDS))).toBe(false);
    // Higher rank beats lower rank regardless of suit
    expect(canBeat(pair3SpadeHeart, pair(RANK_4, SUIT_SPADES, SUIT_CLUBS))).toBe(true);
    // Pair of 2s suit tiebreak
    expect(canBeat(pair2ClubDiamond, pair(RANK_2, SUIT_SPADES, SUIT_HEARTS))).toBe(true);
  });

  it('compares TRIPLEs by rank', () => {
    const triple5 = classifyCombo([
      c(RANK_5, SUIT_SPADES),
      c(RANK_5, SUIT_CLUBS),
      c(RANK_5, SUIT_DIAMONDS),
    ])!;
    expect(
      canBeat(triple5, [c(RANK_6, SUIT_SPADES), c(RANK_6, SUIT_CLUBS), c(RANK_6, SUIT_DIAMONDS)]),
    ).toBe(true);
    expect(
      canBeat(triple5, [c(RANK_4, SUIT_SPADES), c(RANK_4, SUIT_CLUBS), c(RANK_4, SUIT_HEARTS)]),
    ).toBe(false);
  });

  it('compares STRAIGHTs requiring exact same length and higher highCard', () => {
    const s345Diamond = classifyCombo([
      c(RANK_3, SUIT_HEARTS),
      c(RANK_4, SUIT_HEARTS),
      c(RANK_5, SUIT_DIAMONDS),
    ])!;

    // Same length, same top rank, higher top suit (5♥ > 5♦)
    expect(
      canBeat(s345Diamond, [c(RANK_3, SUIT_SPADES), c(RANK_4, SUIT_SPADES), c(RANK_5, SUIT_HEARTS)]),
    ).toBe(true);
    // Same length, same top rank, lower top suit (5♣ < 5♦)
    expect(
      canBeat(s345Diamond, [c(RANK_3, SUIT_SPADES), c(RANK_4, SUIT_SPADES), c(RANK_5, SUIT_CLUBS)]),
    ).toBe(false);
    // Same length, higher top rank
    expect(
      canBeat(s345Diamond, [c(RANK_4, SUIT_SPADES), c(RANK_5, SUIT_SPADES), c(RANK_6, SUIT_SPADES)]),
    ).toBe(true);
    // Different length (4 cards vs 3 cards) -> invalid!
    expect(
      canBeat(s345Diamond, [
        c(RANK_4, SUIT_SPADES),
        c(RANK_5, SUIT_SPADES),
        c(RANK_6, SUIT_SPADES),
        c(RANK_7, SUIT_SPADES),
      ]),
    ).toBe(false);
    // Straight containing 2 -> invalid!
    expect(
      canBeat(s345Diamond, [c(RANK_K, SUIT_SPADES), c(RANK_A, SUIT_CLUBS), c(RANK_2, SUIT_HEARTS)]),
    ).toBe(false);
  });

  it('rejects unrelated cross-type moves', () => {
    const singleAce = classifyCombo([c(RANK_A, SUIT_HEARTS)])!;
    const pairAces = classifyCombo(pair(RANK_A, SUIT_DIAMONDS, SUIT_HEARTS))!;
    const tripleTwos = classifyCombo([
      c(RANK_2, SUIT_SPADES),
      c(RANK_2, SUIT_CLUBS),
      c(RANK_2, SUIT_DIAMONDS),
    ])!;

    expect(canBeat(singleAce, pair(RANK_2))).toBe(false);
    expect(canBeat(pairAces, [c(RANK_2, SUIT_HEARTS)])).toBe(false);
    expect(canBeat(tripleTwos, quad(RANK_A))).toBe(false);
    expect(
      canBeat(tripleTwos, [...pair(RANK_3), ...pair(RANK_4), ...pair(RANK_5), ...pair(RANK_6)]),
    ).toBe(false);
  });
});

describe('canBeat — Luật chặt Miền Nam (chặt, chặt đè, chặt không cần vòng)', () => {
  const single2Spade = classifyCombo([c(RANK_2, SUIT_SPADES)])!;
  const single2Heart = classifyCombo([c(RANK_2, SUIT_HEARTS)])!;
  const singleAceHeart = classifyCombo([c(RANK_A, SUIT_HEARTS)])!;

  const pair2Black = classifyCombo(pair(RANK_2, SUIT_SPADES, SUIT_CLUBS))!;
  const pair2Red = classifyCombo(pair(RANK_2, SUIT_DIAMONDS, SUIT_HEARTS))!;
  const pairAceRed = classifyCombo(pair(RANK_A, SUIT_DIAMONDS, SUIT_HEARTS))!;

  const threePairs345Cards = [...pair(RANK_3), ...pair(RANK_4), ...pair(RANK_5)];
  const threePairs345 = classifyCombo(threePairs345Cards)!;

  const threePairs678Cards = [...pair(RANK_6), ...pair(RANK_7), ...pair(RANK_8)];
  const threePairs678 = classifyCombo(threePairs678Cards)!;

  const threePairsQKACards = [
    ...pair(RANK_Q, SUIT_DIAMONDS, SUIT_HEARTS),
    ...pair(RANK_K, SUIT_DIAMONDS, SUIT_HEARTS),
    ...pair(RANK_A, SUIT_DIAMONDS, SUIT_HEARTS),
  ];
  const threePairsQKA = classifyCombo(threePairsQKACards)!;

  const quad3Cards = quad(RANK_3);
  const quad3 = classifyCombo(quad3Cards)!;
  const quadACards = quad(RANK_A);
  const quadA = classifyCombo(quadACards)!;

  const fourPairs3456Cards = [
    ...pair(RANK_3),
    ...pair(RANK_4),
    ...pair(RANK_5),
    ...pair(RANK_6),
  ];
  const fourPairs3456 = classifyCombo(fourPairs3456Cards)!;

  const fourPairs78910Cards = [
    ...pair(RANK_7),
    ...pair(RANK_8),
    ...pair(RANK_9),
    ...pair(RANK_10),
  ];

  describe('3 đôi thông (THREE_PAIRS)', () => {
    it('chops any single 2 (both black and red Heo)', () => {
      expect(canBeat(single2Spade, threePairs345Cards)).toBe(true);
      expect(canBeat(single2Heart, threePairs345Cards)).toBe(true);
      expect(isChopMove(single2Heart, threePairs345Cards)).toBe(true);
    });

    it('cannot chop non-2 single, pair of 2s, quad, or 4 pairs', () => {
      expect(canBeat(singleAceHeart, threePairs345Cards)).toBe(false);
      expect(canBeat(pair2Black, threePairs345Cards)).toBe(false);
      expect(canBeat(pair2Red, threePairsQKACards)).toBe(false);
      expect(canBeat(quad3, threePairsQKACards)).toBe(false);
      expect(canBeat(fourPairs3456, threePairsQKACards)).toBe(false);
    });

    it('supports chặt đè with higher 3 đôi thông (by rank and by top suit)', () => {
      expect(canBeat(threePairs345, threePairs678Cards)).toBe(true);
      expect(canBeat(threePairs678, threePairs345Cards)).toBe(false);

      // Same ranks 3-4-5, higher suit on 5 (5♥ > 5♦)
      const lowerSuit = classifyCombo([
        ...pair(RANK_3, SUIT_DIAMONDS, SUIT_HEARTS),
        ...pair(RANK_4, SUIT_DIAMONDS, SUIT_HEARTS),
        ...pair(RANK_5, SUIT_CLUBS, SUIT_DIAMONDS),
      ])!;
      const higherSuitCards = [
        ...pair(RANK_3, SUIT_SPADES, SUIT_CLUBS),
        ...pair(RANK_4, SUIT_SPADES, SUIT_CLUBS),
        ...pair(RANK_5, SUIT_SPADES, SUIT_HEARTS),
      ];
      expect(canBeat(lowerSuit, higherSuitCards)).toBe(true);
    });

    it('cannot chop out-of-round (không có vòng)', () => {
      expect(canBeat(single2Heart, threePairs345Cards, { outOfRound: true })).toBe(false);
      expect(canBeat(threePairs345, threePairs678Cards, { outOfRound: true })).toBe(false);
      expect(canChopOutOfRound(single2Heart, threePairs345Cards)).toBe(false);
    });
  });

  describe('Tứ quý (FOUR_OF_A_KIND)', () => {
    it('chops single 2, pair of 2s, and any 3 đôi thông', () => {
      expect(canBeat(single2Spade, quad3Cards)).toBe(true);
      expect(canBeat(single2Heart, quad3Cards)).toBe(true);
      expect(canBeat(pair2Black, quad3Cards)).toBe(true);
      expect(canBeat(pair2Red, quad3Cards)).toBe(true);
      expect(canBeat(threePairs345, quad3Cards)).toBe(true);
      expect(canBeat(threePairsQKA, quad3Cards)).toBe(true);
    });

    it('supports chặt đè with higher Tứ quý', () => {
      expect(canBeat(quad3, quadACards)).toBe(true);
      expect(canBeat(quadA, quad3Cards)).toBe(false);
      expect(isChopMove(quad3, quadACards)).toBe(true);
    });

    it('cannot chop normal single/pair or 4 đôi thông', () => {
      expect(canBeat(singleAceHeart, quad3Cards)).toBe(false);
      expect(canBeat(pairAceRed, quad3Cards)).toBe(false);
      expect(canBeat(fourPairs3456, quadACards)).toBe(false);
    });

    it('cannot chop out-of-round (không có vòng)', () => {
      expect(canBeat(single2Heart, quad3Cards, { outOfRound: true })).toBe(false);
      expect(canBeat(pair2Red, quad3Cards, { outOfRound: true })).toBe(false);
      expect(canBeat(threePairs345, quad3Cards, { outOfRound: true })).toBe(false);
      expect(canBeat(quad3, quadACards, { outOfRound: true })).toBe(false);
      expect(canChopOutOfRound(pair2Red, quad3Cards)).toBe(false);
    });
  });

  describe('4 đôi thông (FOUR_PAIRS)', () => {
    it('chops single 2, pair of 2s, 3 đôi thông, and any Tứ quý', () => {
      expect(canBeat(single2Spade, fourPairs3456Cards)).toBe(true);
      expect(canBeat(single2Heart, fourPairs3456Cards)).toBe(true);
      expect(canBeat(pair2Black, fourPairs3456Cards)).toBe(true);
      expect(canBeat(pair2Red, fourPairs3456Cards)).toBe(true);
      expect(canBeat(threePairsQKA, fourPairs3456Cards)).toBe(true);
      expect(canBeat(quad3, fourPairs3456Cards)).toBe(true);
      expect(canBeat(quadA, fourPairs3456Cards)).toBe(true);
    });

    it('supports chặt đè with higher 4 đôi thông (by rank and top suit)', () => {
      expect(canBeat(fourPairs3456, fourPairs78910Cards)).toBe(true);
      expect(canBeat(classifyCombo(fourPairs78910Cards)!, fourPairs3456Cards)).toBe(false);

      const lowerSuit4Pairs = classifyCombo([
        ...pair(RANK_3, SUIT_DIAMONDS, SUIT_HEARTS),
        ...pair(RANK_4, SUIT_DIAMONDS, SUIT_HEARTS),
        ...pair(RANK_5, SUIT_DIAMONDS, SUIT_HEARTS),
        ...pair(RANK_6, SUIT_CLUBS, SUIT_DIAMONDS),
      ])!;
      const higherSuit4PairsCards = [
        ...pair(RANK_3, SUIT_SPADES, SUIT_CLUBS),
        ...pair(RANK_4, SUIT_SPADES, SUIT_CLUBS),
        ...pair(RANK_5, SUIT_SPADES, SUIT_CLUBS),
        ...pair(RANK_6, SUIT_SPADES, SUIT_HEARTS),
      ];
      expect(canBeat(lowerSuit4Pairs, higherSuit4PairsCards)).toBe(true);
    });

    it('allows chặt không cần vòng (outOfRound: true) against 2, đôi 2, 3 đôi thông, tứ quý, smaller 4 đôi thông', () => {
      expect(canBeat(single2Heart, fourPairs3456Cards, { outOfRound: true })).toBe(true);
      expect(canBeat(pair2Red, fourPairs3456Cards, { outOfRound: true })).toBe(true);
      expect(canBeat(threePairsQKA, fourPairs3456Cards, { outOfRound: true })).toBe(true);
      expect(canBeat(quadA, fourPairs3456Cards, { outOfRound: true })).toBe(true);
      expect(canBeat(fourPairs3456, fourPairs78910Cards, { outOfRound: true })).toBe(true);

      // Convenience helper matches
      expect(canChopOutOfRound(quadA, fourPairs3456Cards)).toBe(true);
      expect(canChopOutOfRound(classifyCombo(fourPairs78910Cards)!, fourPairs3456Cards)).toBe(false);
    });

    it('cannot beat normal non-2 single/pair either in-round or out-of-round', () => {
      expect(canBeat(singleAceHeart, fourPairs3456Cards)).toBe(false);
      expect(canBeat(pairAceRed, fourPairs3456Cards)).toBe(false);
      expect(canBeat(singleAceHeart, fourPairs3456Cards, { outOfRound: true })).toBe(false);
      expect(canBeat(pairAceRed, fourPairs3456Cards, { outOfRound: true })).toBe(false);
    });
  });

  describe('Full chặt đè escalation chain', () => {
    it('validates 2♠ → 3 đôi thông → 3 đôi thông lớn → Tứ quý nhỏ → Tứ quý lớn → 4 đôi thông nhỏ (out-of-round) → 4 đôi thông lớn (out-of-round)', () => {
      const steps: Array<{ cards: CardId[]; outOfRound?: boolean }> = [
        { cards: [c(RANK_2, SUIT_SPADES)] },
        { cards: threePairs345Cards },
        { cards: threePairs678Cards },
        { cards: quad3Cards },
        { cards: quadACards },
        { cards: fourPairs3456Cards, outOfRound: true },
        { cards: fourPairs78910Cards, outOfRound: true },
      ];

      let prev = classifyCombo(steps[0]!.cards)!;
      expect(prev).not.toBeNull();

      for (let i = 1; i < steps.length; i++) {
        const step = steps[i]!;
        expect(canBeat(prev, step.cards, { outOfRound: step.outOfRound })).toBe(true);
        expect(isChopMove(prev, step.cards, { outOfRound: step.outOfRound })).toBe(true);
        prev = classifyCombo(step.cards)!;
      }
    });
  });
});

describe('checkInstantWin (Tới trắng)', () => {
  it('detects DRAGON_STRAIGHT (Sảnh rồng 3 → A)', () => {
    const dragonBase = Array.from({ length: 12 }, (_, r) => c(r as Rank, (r % 4) as Suit));

    // 3..A + 2♠
    expect(checkInstantWin([...dragonBase, c(RANK_2, SUIT_SPADES)])).toBe('DRAGON_STRAIGHT');
    // 3..A + extra 3♥ (unsorted)
    expect(checkInstantWin([c(RANK_3, SUIT_HEARTS), ...dragonBase.reverse()])).toBe(
      'DRAGON_STRAIGHT',
    );

    // Missing 3 (4..A + 2♠, 2♣) is NOT dragon straight
    const missing3 = [
      ...Array.from({ length: 11 }, (_, i) => c((i + 1) as Rank, SUIT_SPADES)),
      c(RANK_2, SUIT_SPADES),
      c(RANK_2, SUIT_CLUBS),
    ];
    expect(checkInstantWin(missing3)).toBeNull();

    // Missing A (3..K + 2♠, 2♣) is NOT dragon straight
    const missingA = [
      ...Array.from({ length: 11 }, (_, i) => c(i as Rank, SUIT_SPADES)),
      c(RANK_2, SUIT_SPADES),
      c(RANK_2, SUIT_CLUBS),
    ];
    expect(checkInstantWin(missingA)).toBeNull();
  });

  it('detects FOUR_TWOS (Tứ quý 2)', () => {
    const hand = [
      ...quad(RANK_2),
      c(RANK_3, SUIT_SPADES),
      c(RANK_5, SUIT_CLUBS),
      c(RANK_7, SUIT_DIAMONDS),
      c(RANK_9, SUIT_HEARTS),
      c(RANK_J, SUIT_SPADES),
      c(RANK_K, SUIT_CLUBS),
      c(RANK_4, SUIT_DIAMONDS),
      c(RANK_6, SUIT_HEARTS),
      c(RANK_8, SUIT_SPADES),
    ];
    expect(checkInstantWin(hand)).toBe('FOUR_TWOS');

    // Prioritize FOUR_TWOS over SIX_PAIRS when both hold
    const quadTwosAndSixPairs = [
      ...quad(RANK_2),
      ...pair(RANK_3),
      ...pair(RANK_5),
      ...pair(RANK_7),
      ...pair(RANK_9),
      c(RANK_A, SUIT_SPADES),
    ];
    expect(checkInstantWin(quadTwosAndSixPairs)).toBe('FOUR_TWOS');

    // Only three 2s is NOT instant win
    const threeTwos = [
      c(RANK_2, SUIT_SPADES),
      c(RANK_2, SUIT_CLUBS),
      c(RANK_2, SUIT_DIAMONDS),
      c(RANK_3, SUIT_SPADES),
      c(RANK_5, SUIT_CLUBS),
      c(RANK_7, SUIT_DIAMONDS),
      c(RANK_9, SUIT_HEARTS),
      c(RANK_J, SUIT_SPADES),
      c(RANK_K, SUIT_CLUBS),
      c(RANK_4, SUIT_DIAMONDS),
      c(RANK_6, SUIT_HEARTS),
      c(RANK_8, SUIT_SPADES),
      c(RANK_10, SUIT_CLUBS),
    ];
    expect(checkInstantWin(threeTwos)).toBeNull();
  });

  it('detects FIVE_CONSECUTIVE_PAIRS (5 đôi thông) and rejects 2s in đôi thông', () => {
    const low5Pairs = [
      ...pair(RANK_3),
      ...pair(RANK_4),
      ...pair(RANK_5),
      ...pair(RANK_6),
      ...pair(RANK_7),
      c(RANK_9, SUIT_SPADES),
      c(RANK_J, SUIT_CLUBS),
      c(RANK_A, SUIT_DIAMONDS),
    ];
    expect(checkInstantWin(low5Pairs)).toBe('FIVE_CONSECUTIVE_PAIRS');

    // Highest legal 5 đôi thông: 10-J-Q-K-A
    const high5Pairs = [
      ...pair(RANK_10),
      ...pair(RANK_J),
      ...pair(RANK_Q),
      ...pair(RANK_K),
      ...pair(RANK_A),
      c(RANK_3, SUIT_SPADES),
      c(RANK_5, SUIT_CLUBS),
      c(RANK_7, SUIT_DIAMONDS),
    ];
    expect(checkInstantWin(high5Pairs)).toBe('FIVE_CONSECUTIVE_PAIRS');

    // 5 đôi thông with one rank having a triple still counts
    const fivePairsWithTriple = [
      c(RANK_3, SUIT_SPADES),
      c(RANK_3, SUIT_CLUBS),
      c(RANK_3, SUIT_DIAMONDS),
      ...pair(RANK_4),
      ...pair(RANK_5),
      ...pair(RANK_6),
      ...pair(RANK_7),
      c(RANK_J, SUIT_SPADES),
      c(RANK_A, SUIT_HEARTS),
    ];
    expect(checkInstantWin(fivePairsWithTriple)).toBe('FIVE_CONSECUTIVE_PAIRS');

    // 5 đôi thông + extra pair prioritizes FIVE_CONSECUTIVE_PAIRS over SIX_PAIRS
    const fiveConsecPlusExtra = [
      ...pair(RANK_3),
      ...pair(RANK_4),
      ...pair(RANK_5),
      ...pair(RANK_6),
      ...pair(RANK_7),
      ...pair(RANK_K),
      c(RANK_A, SUIT_SPADES),
    ];
    expect(checkInstantWin(fiveConsecPlusExtra)).toBe('FIVE_CONSECUTIVE_PAIRS');

    // INVALID as 5 đôi thông: J-Q-K-A-2 (2 cannot be part of đôi thông)
    const fake5PairsWithTwo = [
      ...pair(RANK_J),
      ...pair(RANK_Q),
      ...pair(RANK_K),
      ...pair(RANK_A),
      ...pair(RANK_2),
      c(RANK_3, SUIT_SPADES),
      c(RANK_5, SUIT_CLUBS),
      c(RANK_7, SUIT_DIAMONDS),
    ];
    expect(checkInstantWin(fake5PairsWithTwo)).toBeNull();
  });

  it('detects SIX_PAIRS (6 đôi) including triples, quads, and đôi 2', () => {
    const sixNonConsec = [
      ...pair(RANK_3),
      ...pair(RANK_5),
      ...pair(RANK_7),
      ...pair(RANK_9),
      ...pair(RANK_J),
      ...pair(RANK_A),
      c(RANK_K, SUIT_SPADES),
    ];
    expect(checkInstantWin(sixNonConsec)).toBe('SIX_PAIRS');

    // 6 pairs including đôi heo (22)
    const sixWithTwos = [
      ...pair(RANK_3),
      ...pair(RANK_5),
      ...pair(RANK_7),
      ...pair(RANK_9),
      ...pair(RANK_J),
      ...pair(RANK_2),
      c(RANK_A, SUIT_SPADES),
    ];
    expect(checkInstantWin(sixWithTwos)).toBe('SIX_PAIRS');

    // J-Q-K-A-2-3 + 5♠ -> not 5 đôi thông (2 excluded), but still 6 pairs!
    const sixWithFake5Consec = [
      ...pair(RANK_J),
      ...pair(RANK_Q),
      ...pair(RANK_K),
      ...pair(RANK_A),
      ...pair(RANK_2),
      ...pair(RANK_3),
      c(RANK_5, SUIT_SPADES),
    ];
    expect(checkInstantWin(sixWithFake5Consec)).toBe('SIX_PAIRS');

    // 1 triple + 5 pairs = 6 pairs
    const tripleAndFivePairs = [
      c(RANK_3, SUIT_SPADES),
      c(RANK_3, SUIT_CLUBS),
      c(RANK_3, SUIT_DIAMONDS),
      ...pair(RANK_5),
      ...pair(RANK_7),
      ...pair(RANK_9),
      ...pair(RANK_J),
      ...pair(RANK_A),
    ];
    expect(checkInstantWin(tripleAndFivePairs)).toBe('SIX_PAIRS');

    // 1 non-2 quad (= 2 pairs) + 4 pairs + 1 single = 6 pairs
    const quadAndFourPairs = [
      ...quad(RANK_3),
      ...pair(RANK_5),
      ...pair(RANK_7),
      ...pair(RANK_9),
      ...pair(RANK_J),
      c(RANK_A, SUIT_SPADES),
    ];
    expect(checkInstantWin(quadAndFourPairs)).toBe('SIX_PAIRS');

    // 2 triples + 3 pairs + 1 single = only 5 pairs -> null
    const twoTriplesThreePairs = [
      c(RANK_3, SUIT_SPADES),
      c(RANK_3, SUIT_CLUBS),
      c(RANK_3, SUIT_DIAMONDS),
      c(RANK_5, SUIT_SPADES),
      c(RANK_5, SUIT_CLUBS),
      c(RANK_5, SUIT_DIAMONDS),
      ...pair(RANK_7),
      ...pair(RANK_9),
      ...pair(RANK_J),
      c(RANK_A, SUIT_SPADES),
    ];
    expect(checkInstantWin(twoTriplesThreePairs)).toBeNull();
  });

  it('returns null for normal hands and invalid hand sizes or duplicates', () => {
    const normalHand = [
      ...pair(RANK_3),
      ...pair(RANK_5),
      c(RANK_6, SUIT_SPADES),
      c(RANK_7, SUIT_CLUBS),
      c(RANK_8, SUIT_DIAMONDS),
      c(RANK_9, SUIT_HEARTS),
      c(RANK_J, SUIT_SPADES),
      c(RANK_Q, SUIT_CLUBS),
      c(RANK_K, SUIT_DIAMONDS),
      c(RANK_A, SUIT_HEARTS),
      c(RANK_2, SUIT_SPADES),
    ];
    expect(checkInstantWin(normalHand)).toBeNull();

    // 12 cards (too short)
    expect(
      checkInstantWin(Array.from({ length: 12 }, (_, r) => c(r as Rank, SUIT_SPADES))),
    ).toBeNull();

    // 14 cards (too long)
    expect(
      checkInstantWin([
        ...Array.from({ length: 13 }, (_, r) => c(r as Rank, SUIT_SPADES)),
        c(RANK_3, SUIT_CLUBS),
      ]),
    ).toBeNull();

    // Duplicate card in 13-card hand
    const duplicateHand = [
      ...quad(RANK_2),
      c(RANK_3, SUIT_SPADES),
      c(RANK_3, SUIT_SPADES),
      c(RANK_5, SUIT_SPADES),
      c(RANK_6, SUIT_SPADES),
      c(RANK_7, SUIT_SPADES),
      c(RANK_8, SUIT_SPADES),
      c(RANK_9, SUIT_SPADES),
      c(RANK_10, SUIT_SPADES),
      c(RANK_J, SUIT_SPADES),
    ];
    expect(checkInstantWin(duplicateHand)).toBeNull();
  });
});

describe('sortCardsByGroups (Xếp bài theo bộ)', () => {
  it('preserves all cards without dropping or duplicating and groups combos cleanly', () => {
    const hand = [
      c(RANK_2, SUIT_HEARTS),
      c(RANK_3, SUIT_SPADES),
      c(RANK_9, SUIT_CLUBS),
      c(RANK_4, SUIT_DIAMONDS),
      c(RANK_5, SUIT_CLUBS),
      c(RANK_K, SUIT_SPADES),
      c(RANK_K, SUIT_HEARTS),
      c(RANK_7, SUIT_SPADES),
      c(RANK_7, SUIT_CLUBS),
      c(RANK_7, SUIT_DIAMONDS),
      c(RANK_7, SUIT_HEARTS),
      c(RANK_6, SUIT_HEARTS),
      c(RANK_A, SUIT_SPADES),
    ];

    const grouped = sortCardsByGroups(hand);
    expect(grouped).toHaveLength(hand.length);
    expect(sortCards(grouped)).toEqual(sortCards(hand));

    // Quad 7s should appear first
    expect(grouped.slice(0, 4)).toEqual(quad(RANK_7));
    // Straight 3-4-5-6 should follow
    expect(grouped.slice(4, 8).map(getRank)).toEqual([RANK_3, RANK_4, RANK_5, RANK_6]);
    // Pair of Ks should follow
    expect(grouped.slice(8, 10).map(getRank)).toEqual([RANK_K, RANK_K]);
  });
});

describe('evaluateHandPenalties & getRankLabel (Thối 2 / hàng / cóng)', () => {
  it('formats rank labels accurately for 2, 3, and 4 players', () => {
    expect([getRankLabel(1, 2), getRankLabel(2, 2)]).toEqual(['Nhất', 'Bét']);
    expect([getRankLabel(1, 3), getRankLabel(2, 3), getRankLabel(3, 3)]).toEqual([
      'Nhất',
      'Nhì',
      'Bét',
    ]);
    expect([
      getRankLabel(1, 4),
      getRankLabel(2, 4),
      getRankLabel(3, 4),
      getRankLabel(4, 4),
    ]).toEqual(['Nhất', 'Nhì', 'Ba', 'Bét']);
  });

  it('detects thối heo đen/đỏ, thối hàng (tứ quý, 3/4 đôi thông) and cóng', () => {
    const leftover = [
      c(RANK_2, SUIT_SPADES),
      c(RANK_2, SUIT_HEARTS),
      ...quad(RANK_8),
      ...pair(RANK_3),
      ...pair(RANK_4),
      ...pair(RANK_5),
      c(RANK_A, SUIT_CLUBS),
    ];
    const result = evaluateHandPenalties(leftover, 0);
    expect(result.cong).toBe(true);
    expect(result.blackTwos).toEqual([c(RANK_2, SUIT_SPADES)]);
    expect(result.redTwos).toEqual([c(RANK_2, SUIT_HEARTS)]);
    expect(result.fourOfAKinds).toHaveLength(1);
    expect(result.threePairs).toHaveLength(1);
    expect(result.labels.length).toBeGreaterThanOrEqual(5);

    // Not cóng if instant-win round or if player played at least 1 card
    expect(evaluateHandPenalties(leftover, 0, { isInstantWinRound: true }).cong).toBe(false);
    expect(evaluateHandPenalties(leftover.slice(0, 6), 7).cong).toBe(false);
  });

  it('detects thối 4 đôi thông without double-counting as 3 đôi thông', () => {
    const fourPairsLeft = [...pair(RANK_4), ...pair(RANK_5), ...pair(RANK_6), ...pair(RANK_7)];
    const result = evaluateHandPenalties(fourPairsLeft, 5);
    expect(result.fourPairs).toHaveLength(1);
    expect(result.threePairs).toHaveLength(0);
    expect(result.cong).toBe(false);
  });
});

describe('suggestSelection (Smart Auto-Select)', () => {
  it('returns single tapped card when opening a new round (lastCombo === null)', () => {
    const hand = [c(RANK_7, SUIT_SPADES), c(RANK_7, SUIT_CLUBS), c(RANK_7, SUIT_HEARTS)];
    expect(suggestSelection(hand, c(RANK_7, SUIT_SPADES), null)).toEqual([c(RANK_7, SUIT_SPADES)]);
    expect(suggestSelection(hand, c(RANK_3, SUIT_SPADES), null)).toEqual([]);
  });

  it('auto-selects PAIR preferring lowest-suit partner that still beats lastCombo', () => {
    const prevPair5 = classifyCombo(pair(RANK_5, SUIT_SPADES, SUIT_CLUBS))!;
    const hand = [
      c(RANK_4, SUIT_SPADES),
      c(RANK_4, SUIT_HEARTS),
      c(RANK_7, SUIT_SPADES),
      c(RANK_7, SUIT_DIAMONDS),
      c(RANK_7, SUIT_HEARTS),
    ];

    // Tapping 7♠ pairs with 7♦ (saving stronger 7♥)
    expect(suggestSelection(hand, c(RANK_7, SUIT_SPADES), prevPair5)).toEqual([
      c(RANK_7, SUIT_SPADES),
      c(RANK_7, SUIT_DIAMONDS),
    ]);

    // Same rank tiebreak: against {7♣, 7♦} must pair 7♠ with 7♥ (not lower suit)
    const prevPair7Diamond = classifyCombo(pair(RANK_7, SUIT_CLUBS, SUIT_DIAMONDS))!;
    const handTiebreak = [c(RANK_7, SUIT_SPADES), c(RANK_7, SUIT_HEARTS)];
    expect(suggestSelection(handTiebreak, c(RANK_7, SUIT_SPADES), prevPair7Diamond)).toEqual([
      c(RANK_7, SUIT_SPADES),
      c(RANK_7, SUIT_HEARTS),
    ]);

    // Lower rank pair cannot beat -> falls back to tapped card only
    expect(suggestSelection(hand, c(RANK_4, SUIT_SPADES), prevPair5)).toEqual([
      c(RANK_4, SUIT_SPADES),
    ]);
  });

  it('auto-selects Tứ quý or 4 đôi thông when tapping a card against Đôi Heo', () => {
    const pairTwos = classifyCombo(pair(RANK_2, SUIT_DIAMONDS, SUIT_HEARTS))!;

    // Tứ quý chops Đôi Heo
    const handWithQuad = [...quad(RANK_6), c(RANK_9, SUIT_SPADES)];
    expect(suggestSelection(handWithQuad, c(RANK_6, SUIT_DIAMONDS), pairTwos)).toEqual(
      quad(RANK_6),
    );

    // 4 đôi thông chops Đôi Heo
    const fourPairsCards = [
      ...pair(RANK_3),
      ...pair(RANK_4),
      ...pair(RANK_5),
      ...pair(RANK_6),
    ];
    expect(suggestSelection(fourPairsCards, c(RANK_5, SUIT_CLUBS), pairTwos)).toEqual(
      fourPairsCards,
    );

    // 3 đôi thông CANNOT chop Đôi Heo -> falls back to single tapped card
    const threePairsCards = [...pair(RANK_3), ...pair(RANK_4), ...pair(RANK_5)];
    expect(suggestSelection(threePairsCards, c(RANK_4, SUIT_SPADES), pairTwos)).toEqual([
      c(RANK_4, SUIT_SPADES),
    ]);
  });

  it('auto-selects TRIPLE larger than lastCombo while preserving highest 4th suit if quad held', () => {
    const prevTriple5 = classifyCombo([
      c(RANK_5, SUIT_SPADES),
      c(RANK_5, SUIT_CLUBS),
      c(RANK_5, SUIT_DIAMONDS),
    ])!;
    const hand = [...quad(RANK_8), c(RANK_3, SUIT_SPADES)];
    expect(suggestSelection(hand, c(RANK_8, SUIT_SPADES), prevTriple5)).toEqual([
      c(RANK_8, SUIT_SPADES),
      c(RANK_8, SUIT_CLUBS),
      c(RANK_8, SUIT_DIAMONDS),
    ]);
  });

  it('auto-selects smallest winning STRAIGHT of exact length N with lowest suits (and winning top suit on tie)', () => {
    const prevS345Diamond = classifyCombo([
      c(RANK_3, SUIT_SPADES),
      c(RANK_4, SUIT_SPADES),
      c(RANK_5, SUIT_DIAMONDS),
    ])!;

    // Same top rank (5): must pick 5♥ (> 5♦) while keeping lowest suit 4♣ (saving 4♥)
    const handTie = [
      c(RANK_3, SUIT_CLUBS),
      c(RANK_4, SUIT_CLUBS),
      c(RANK_4, SUIT_HEARTS),
      c(RANK_5, SUIT_SPADES),
      c(RANK_5, SUIT_HEARTS),
      c(RANK_6, SUIT_SPADES),
    ];
    expect(suggestSelection(handTie, c(RANK_3, SUIT_CLUBS), prevS345Diamond)).toEqual([
      c(RANK_3, SUIT_CLUBS),
      c(RANK_4, SUIT_CLUBS),
      c(RANK_5, SUIT_HEARTS),
    ]);

    // When 3-4-5 cannot beat top suit (only 5♠), tapping 4♣ automatically shifts to 4-5-6
    const handShift = [
      c(RANK_3, SUIT_CLUBS),
      c(RANK_4, SUIT_CLUBS),
      c(RANK_5, SUIT_SPADES),
      c(RANK_6, SUIT_SPADES),
      c(RANK_7, SUIT_SPADES),
    ];
    expect(suggestSelection(handShift, c(RANK_4, SUIT_CLUBS), prevS345Diamond)).toEqual([
      c(RANK_4, SUIT_CLUBS),
      c(RANK_5, SUIT_SPADES),
      c(RANK_6, SUIT_SPADES),
    ]);

    // Never includes 2 in a straight -> falls back to tapped card
    const handWithTwo = [c(RANK_K, SUIT_SPADES), c(RANK_A, SUIT_CLUBS), c(RANK_2, SUIT_HEARTS)];
    expect(suggestSelection(handWithTwo, c(RANK_K, SUIT_SPADES), prevS345Diamond)).toEqual([
      c(RANK_K, SUIT_SPADES),
    ]);
  });

  it('handles single Heo: selects bigger Heo as single, or smallest chop combo (3ĐT -> Tứ quý -> 4ĐT)', () => {
    const single2Spade = classifyCombo([c(RANK_2, SUIT_SPADES)])!;

    // Bigger Heo -> single card
    const handBiggerTwo = [c(RANK_2, SUIT_HEARTS), ...quad(RANK_5)];
    expect(suggestSelection(handBiggerTwo, c(RANK_2, SUIT_HEARTS), single2Spade)).toEqual([
      c(RANK_2, SUIT_HEARTS),
    ]);

    // Tapping a card inside 3 đôi thông -> selects 3 đôi thông (even if 4 đôi thông exists, picks smallest chop in-round)
    const handFourPairs = [
      ...pair(RANK_3),
      ...pair(RANK_4),
      ...pair(RANK_5),
      ...pair(RANK_6),
    ];
    expect(suggestSelection(handFourPairs, c(RANK_3, SUIT_SPADES), single2Spade)).toEqual([
      ...pair(RANK_3),
      ...pair(RANK_4),
      ...pair(RANK_5),
    ]);

    // Out-of-round against 1 Heo -> skips 3 đôi thông and selects full 4 đôi thông!
    expect(
      suggestSelection(handFourPairs, c(RANK_3, SUIT_SPADES), single2Spade, { outOfRound: true }),
    ).toEqual(handFourPairs);

    // Tapping a card inside Tứ quý against 1 Heo -> selects Tứ quý
    expect(suggestSelection(handBiggerTwo, c(RANK_5, SUIT_CLUBS), single2Spade)).toEqual(
      quad(RANK_5),
    );
  });

  it('handles chặt đè suggestions against 3 đôi thông, Tứ quý, and 4 đôi thông', () => {
    const threePairs345 = classifyCombo([...pair(RANK_3), ...pair(RANK_4), ...pair(RANK_5)])!;
    const quad6 = classifyCombo(quad(RANK_6))!;
    const fourPairs3456 = classifyCombo([
      ...pair(RANK_3),
      ...pair(RANK_4),
      ...pair(RANK_5),
      ...pair(RANK_6),
    ])!;

    // Higher 3 đôi thông over 3 đôi thông
    const hand3Pairs678 = [...pair(RANK_6), ...pair(RANK_7), ...pair(RANK_8)];
    expect(suggestSelection(hand3Pairs678, c(RANK_7, SUIT_SPADES), threePairs345)).toEqual(
      hand3Pairs678,
    );

    // Tứ quý chops 3 đôi thông
    expect(suggestSelection(quad(RANK_3), c(RANK_3, SUIT_HEARTS), threePairs345)).toEqual(
      quad(RANK_3),
    );

    // Bigger Tứ quý chops Tứ quý
    expect(suggestSelection(quad(RANK_9), c(RANK_9, SUIT_DIAMONDS), quad6)).toEqual(quad(RANK_9));

    // 4 đôi thông chops Tứ quý (and works out-of-round)
    const hand4Pairs78910 = [
      ...pair(RANK_7),
      ...pair(RANK_8),
      ...pair(RANK_9),
      ...pair(RANK_10),
    ];
    expect(suggestSelection(hand4Pairs78910, c(RANK_8, SUIT_CLUBS), quad6)).toEqual(
      hand4Pairs78910,
    );
    expect(
      suggestSelection(hand4Pairs78910, c(RANK_8, SUIT_CLUBS), quad6, { outOfRound: true }),
    ).toEqual(hand4Pairs78910);

    // Bigger 4 đôi thông chops smaller 4 đôi thông
    expect(suggestSelection(hand4Pairs78910, c(RANK_9, SUIT_SPADES), fourPairs3456)).toEqual(
      hand4Pairs78910,
    );
  });
});

