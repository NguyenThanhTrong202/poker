import { describe, expect, it } from 'vitest';
import {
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
  makeCard,
} from './index';
import { compareXiDachHands, evaluateXiDachHand } from './xidach';

const c = makeCard;

describe('Xì Dách (Vietnamese Blackjack) — evaluateXiDachHand', () => {
  it('detects Xì Bàng (2 Aces) and Xì Dách (A + 10/J/Q/K)', () => {
    const xiBang = evaluateXiDachHand([c(RANK_A, SUIT_SPADES), c(RANK_A, SUIT_HEARTS)]);
    expect(xiBang.category).toBe('XI_BANG');
    expect(xiBang.isNatural).toBe(true);
    expect(xiBang.score).toBe(21);

    for (const tenRank of [RANK_10, RANK_J, RANK_Q, RANK_K] as const) {
      const xiDach = evaluateXiDachHand([c(RANK_A, SUIT_CLUBS), c(tenRank, SUIT_DIAMONDS)]);
      expect(xiDach.category).toBe('XI_DACH');
      expect(xiDach.isNatural).toBe(true);
      expect(xiDach.score).toBe(21);
    }

    // 3 cards totaling 21 is NORMAL (not Xì Dách)
    const threeCard21 = evaluateXiDachHand([
      c(RANK_A, SUIT_SPADES),
      c(RANK_5, SUIT_CLUBS),
      c(RANK_5, SUIT_DIAMONDS),
    ]);
    expect(threeCard21.category).toBe('NORMAL');
    expect(threeCard21.score).toBe(21);
    expect(threeCard21.isNatural).toBe(false);
  });

  it('scores Ace optimally across 2, 3, 4, and 5 cards', () => {
    // 2 cards: A counts as 10 or 11 (best <= 21)
    expect(evaluateXiDachHand([c(RANK_A, SUIT_SPADES), c(RANK_5, SUIT_CLUBS)]).score).toBe(16);
    expect(evaluateXiDachHand([c(RANK_A, SUIT_SPADES), c(RANK_4, SUIT_CLUBS)]).score).toBe(15);
    expect(evaluateXiDachHand([c(RANK_A, SUIT_SPADES), c(RANK_9, SUIT_CLUBS)]).score).toBe(20);

    // 3 cards: A can be 1, 10, or 11 (A + 6 + 5 = 21 with A = 10!)
    expect(
      evaluateXiDachHand([c(RANK_A, SUIT_SPADES), c(RANK_6, SUIT_CLUBS), c(RANK_5, SUIT_HEARTS)])
        .score,
    ).toBe(21);
    // 3 cards: A + 7 + 5 -> must drop to A = 1 -> 13 (not bust)
    expect(
      evaluateXiDachHand([c(RANK_A, SUIT_SPADES), c(RANK_7, SUIT_CLUBS), c(RANK_5, SUIT_HEARTS)])
        .score,
    ).toBe(13);
    // 3 Aces: 10 + 10 + 1 = 21
    expect(
      evaluateXiDachHand([c(RANK_A, SUIT_SPADES), c(RANK_A, SUIT_CLUBS), c(RANK_A, SUIT_HEARTS)])
        .score,
    ).toBe(21);

    // 4 cards: drops A to 1 when 10/11 busts
    expect(
      evaluateXiDachHand([
        c(RANK_A, SUIT_SPADES),
        c(RANK_7, SUIT_CLUBS),
        c(RANK_5, SUIT_DIAMONDS),
        c(RANK_4, SUIT_HEARTS),
      ]).score,
    ).toBe(17);
    // 4 cards with small non-Aces: A = 11 gives 20
    expect(
      evaluateXiDachHand([
        c(RANK_A, SUIT_SPADES),
        c(RANK_2, SUIT_CLUBS),
        c(RANK_3, SUIT_DIAMONDS),
        c(RANK_4, SUIT_HEARTS),
      ]).score,
    ).toBe(20);

    // 5 cards: A = 1 maximizes Ngũ Linh chance & minimizes Ngũ Linh score
    const nguLinhWithAce = evaluateXiDachHand([
      c(RANK_A, SUIT_SPADES),
      c(RANK_2, SUIT_CLUBS),
      c(RANK_3, SUIT_DIAMONDS),
      c(RANK_4, SUIT_HEARTS),
      c(RANK_5, SUIT_SPADES),
    ]);
    expect(nguLinhWithAce.category).toBe('NGU_LINH');
    expect(nguLinhWithAce.score).toBe(15);

    const lowNguLinh = evaluateXiDachHand([
      c(RANK_A, SUIT_SPADES),
      c(RANK_2, SUIT_CLUBS),
      c(RANK_2, SUIT_DIAMONDS),
      c(RANK_2, SUIT_HEARTS),
      c(RANK_2, SUIT_SPADES),
    ]);
    expect(lowNguLinh.category).toBe('NGU_LINH');
    expect(lowNguLinh.score).toBe(9);
  });

  it('enforces >= 16 stand rule for Nhà Con and >= 15 check rule for Nhà Cái', () => {
    const score14 = evaluateXiDachHand([c(RANK_9, SUIT_SPADES), c(RANK_5, SUIT_CLUBS)]);
    expect(score14.score).toBe(14);
    expect(score14.canPlayerStand).toBe(false);
    expect(score14.canDealerCheck).toBe(false);

    const score15 = evaluateXiDachHand([c(RANK_10, SUIT_SPADES), c(RANK_5, SUIT_CLUBS)]);
    expect(score15.score).toBe(15);
    expect(score15.canPlayerStand).toBe(false);
    expect(score15.canDealerCheck).toBe(true);

    const score16 = evaluateXiDachHand([c(RANK_10, SUIT_SPADES), c(RANK_6, SUIT_CLUBS)]);
    expect(score16.score).toBe(16);
    expect(score16.canPlayerStand).toBe(true);
    expect(score16.canDealerCheck).toBe(true);

    const bust24 = evaluateXiDachHand([
      c(RANK_K, SUIT_SPADES),
      c(RANK_Q, SUIT_CLUBS),
      c(RANK_4, SUIT_DIAMONDS),
    ]);
    expect(bust24.category).toBe('BUST');
    expect(bust24.score).toBe(24);
    expect(bust24.canPlayerStand).toBe(false);
    expect(bust24.canDealerCheck).toBe(true);
  });
});

describe('Xì Dách — compareXiDachHands hierarchy & scoring', () => {
  const xiBang = [c(RANK_A, SUIT_SPADES), c(RANK_A, SUIT_CLUBS)];
  const xiDach = [c(RANK_A, SUIT_HEARTS), c(RANK_K, SUIT_SPADES)];
  const nguLinh16 = [
    c(RANK_2, SUIT_SPADES),
    c(RANK_3, SUIT_CLUBS),
    c(RANK_3, SUIT_DIAMONDS),
    c(RANK_4, SUIT_HEARTS),
    c(RANK_4, SUIT_SPADES),
  ]; // 2+3+3+4+4 = 16
  const nguLinh19 = [
    c(RANK_2, SUIT_CLUBS),
    c(RANK_4, SUIT_CLUBS),
    c(RANK_4, SUIT_DIAMONDS),
    c(RANK_4, SUIT_HEARTS),
    c(RANK_5, SUIT_SPADES),
  ]; // 2+4+4+4+5 = 19
  const normal21 = [c(RANK_7, SUIT_SPADES), c(RANK_7, SUIT_CLUBS), c(RANK_7, SUIT_DIAMONDS)];
  const normal18 = [c(RANK_10, SUIT_SPADES), c(RANK_8, SUIT_CLUBS)];
  const normal15 = [c(RANK_10, SUIT_CLUBS), c(RANK_5, SUIT_DIAMONDS)];
  const bust23 = [c(RANK_K, SUIT_SPADES), c(RANK_8, SUIT_CLUBS), c(RANK_5, SUIT_HEARTS)];
  const bust26 = [c(RANK_Q, SUIT_SPADES), c(RANK_J, SUIT_CLUBS), c(RANK_6, SUIT_HEARTS)];

  it('orders Xì Bàng > Xì Dách > Ngũ Linh > 21 (normal) > Quắc with ±2 / ±1 deltas', () => {
    expect(compareXiDachHands(xiBang, xiDach)).toMatchObject({
      outcome: 'PLAYER_WIN',
      playerDelta: 2,
    });
    expect(compareXiDachHands(xiDach, xiBang)).toMatchObject({
      outcome: 'DEALER_WIN',
      playerDelta: -2,
    });
    expect(compareXiDachHands(xiDach, nguLinh16)).toMatchObject({
      outcome: 'PLAYER_WIN',
      playerDelta: 2,
    });
    expect(compareXiDachHands(nguLinh19, normal21)).toMatchObject({
      outcome: 'PLAYER_WIN',
      playerDelta: 2,
    });
    expect(compareXiDachHands(normal21, normal18)).toMatchObject({
      outcome: 'PLAYER_WIN',
      playerDelta: 1,
    });
    expect(compareXiDachHands(normal18, normal21)).toMatchObject({
      outcome: 'DEALER_WIN',
      playerDelta: -1,
    });
  });

  it('awards win to the SMALLER score when both sides have Ngũ Linh', () => {
    expect(compareXiDachHands(nguLinh16, nguLinh19)).toMatchObject({
      outcome: 'PLAYER_WIN',
      playerDelta: 2,
    });
    expect(compareXiDachHands(nguLinh19, nguLinh16)).toMatchObject({
      outcome: 'DEALER_WIN',
      playerDelta: -2,
    });
    expect(compareXiDachHands(nguLinh16, nguLinh16)).toMatchObject({
      outcome: 'DRAW',
      playerDelta: 0,
    });
  });

  it('treats mutual Quắc as DRAW (0) and valid dealer (>= 15) as winner over Quắc', () => {
    expect(compareXiDachHands(bust23, bust26)).toMatchObject({
      outcome: 'DRAW',
      playerDelta: 0,
    });
    expect(compareXiDachHands(bust23, normal15)).toMatchObject({
      outcome: 'DEALER_WIN',
      playerDelta: -1,
    });
    expect(compareXiDachHands(normal18, bust26)).toMatchObject({
      outcome: 'PLAYER_WIN',
      playerDelta: 1,
    });
    expect(compareXiDachHands(xiDach, bust26)).toMatchObject({
      outcome: 'PLAYER_WIN',
      playerDelta: 2,
    });
  });
});
