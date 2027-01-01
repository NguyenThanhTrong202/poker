/**
 * Tiến Lên Miền Nam — Shared Types & Constants
 *
 * Card encoding: integer 0..51
 * - rank = Math.floor(id / 4): 0=3, 1=4, ..., 11=A, 12=2
 * - suit = id % 4: 0=Bích (♠), 1=Chuồn (♣), 2=Rô (♦), 3=Cơ (♥)
 *
 * Higher CardId strictly means stronger card.
 */

export type CardId = number;

export type Rank = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12;

export type Suit = 0 | 1 | 2 | 3;

export const DECK_SIZE = 52;
export const HAND_SIZE = 13;
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 4;
export const TURN_DURATION_MS = 25_000;
export const CHAT_MAX_LENGTH = 150;
export const CHAT_RATE_LIMIT_MS = 500;

export const RANK_3: Rank = 0;
export const RANK_4: Rank = 1;
export const RANK_5: Rank = 2;
export const RANK_6: Rank = 3;
export const RANK_7: Rank = 4;
export const RANK_8: Rank = 5;
export const RANK_9: Rank = 6;
export const RANK_10: Rank = 7;
export const RANK_J: Rank = 8;
export const RANK_Q: Rank = 9;
export const RANK_K: Rank = 10;
export const RANK_A: Rank = 11;
export const RANK_2: Rank = 12;

export const SUIT_SPADES: Suit = 0;
export const SUIT_CLUBS: Suit = 1;
export const SUIT_DIAMONDS: Suit = 2;
export const SUIT_HEARTS: Suit = 3;

export const RANK_LABELS: Record<Rank, string> = {
  0: '3',
  1: '4',
  2: '5',
  3: '6',
  4: '7',
  5: '8',
  6: '9',
  7: '10',
  8: 'J',
  9: 'Q',
  10: 'K',
  11: 'A',
  12: '2',
};

export const SUIT_SYMBOLS: Record<Suit, string> = {
  0: '♠',
  1: '♣',
  2: '♦',
  3: '♥',
};

export const SUIT_NAMES: Record<Suit, string> = {
  0: 'Bích',
  1: 'Chuồn',
  2: 'Rô',
  3: 'Cơ',
};

export type ComboType =
  | 'SINGLE'
  | 'PAIR'
  | 'TRIPLE'
  | 'STRAIGHT'
  | 'THREE_PAIRS'
  | 'FOUR_PAIRS'
  | 'FOUR_OF_A_KIND';

export interface Combo {
  type: ComboType;
  /** Cards sorted ascending by CardId */
  cards: CardId[];
  /** Number of cards in this combo */
  length: number;
  /** Highest card in the combo (determines strength for same-type comparisons) */
  highCard: CardId;
  /** Rank of highCard */
  highRank: Rank;
}

export interface CanBeatOptions {
  /**
   * True when the player has already passed / is out of the current round ("không có vòng").
   * In Tiến Lên Miền Nam, only FOUR_PAIRS (4 đôi thông) may chop out-of-round.
   */
  outOfRound?: boolean;
}

export type InstantWinType =
  | 'DRAGON_STRAIGHT'
  | 'FOUR_TWOS'
  | 'FIVE_CONSECUTIVE_PAIRS'
  | 'SIX_PAIRS';

export const COMBO_LABELS: Record<ComboType, string> = {
  SINGLE: 'Rác',
  PAIR: 'Đôi',
  TRIPLE: 'Sám cô',
  STRAIGHT: 'Sảnh',
  THREE_PAIRS: '3 đôi thông',
  FOUR_PAIRS: '4 đôi thông',
  FOUR_OF_A_KIND: 'Tứ quý',
};

export const INSTANT_WIN_LABELS: Record<InstantWinType, string> = {
  DRAGON_STRAIGHT: 'Sảnh rồng (3 → A)',
  FOUR_TWOS: 'Tứ quý 2',
  FIVE_CONSECUTIVE_PAIRS: '5 đôi thông',
  SIX_PAIRS: '6 đôi',
};

// --- End-of-round penalties (Thối 2 / Thối hàng / Cóng) ---

export interface HandPenalties {
  blackTwos: CardId[];
  redTwos: CardId[];
  threePairs: CardId[][];
  fourPairs: CardId[][];
  fourOfAKinds: CardId[][];
  cong: boolean;
  labels: string[];
}

// --- Chat & WebRTC Voice Chat contracts ---

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  timestamp: number;
}

export interface RtcSessionDescriptionPayload {
  type: 'offer' | 'answer' | 'pranswer' | 'rollback';
  sdp?: string;
}

export interface RtcIceCandidatePayload {
  candidate?: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
}

// --- Multiplayer / Socket.IO shared contracts ---

export type GamePhase = 'WAITING' | 'PLAYING' | 'FINISHED';

export interface PublicPlayerView {
  id: string;
  name: string;
  seatIndex: number;
  cardCount: number;
  passed: boolean;
  ready: boolean;
  connected: boolean;
  isHost: boolean;
  isSpectating: boolean;
  micOn: boolean;
  finishedRank: number | null;
  rankLabel: string | null;
}

export interface RoundResultEntry {
  playerId: string;
  playerName: string;
  rank: number;
  rankLabel: string;
  remainingCards: CardId[];
  penalties: HandPenalties;
}

export interface InstantWinInfo {
  playerId: string;
  playerName: string;
  type: InstantWinType;
}

export type SpecialBannerType = 'CHOP_TWO' | 'INSTANT_WIN' | 'STEAL_ROUND';

export interface SpecialEventBanner {
  id: string;
  type: SpecialBannerType;
  title: string;
  subtitle: string;
  timestamp: number;
}

/**
 * Masked game state payload tailored per recipient socket:
 * - `myHand` contains ONLY the recipient's real cards.
 * - `players` contains ONLY `cardCount` for every player (never opponents' hands during play).
 * - `roundResults` reveals remaining cards and penalties ONLY when `phase === 'FINISHED'`.
 */
export interface RoomStatePayload {
  roomCode: string;
  phase: GamePhase;
  roundNumber: number;
  myPlayerId: string;
  myHand: CardId[];
  players: PublicPlayerView[];
  currentTurnPlayerId: string | null;
  mustIncludeCard: CardId | null;
  lastCombo: Combo | null;
  lastPlayedBy: string | null;
  lastPlayedByName: string | null;
  turnDeadline: number | null;
  turnDurationMs: number;
  serverNow: number;
  lastAction: string | null;
  chopNotice: string | null;
  specialEvent: SpecialEventBanner | null;
  instantWin: InstantWinInfo | null;
  roundResults: RoundResultEntry[] | null;
}

export interface ActionAck<T = undefined> {
  ok: boolean;
  error?: string;
  data?: T;
}

export interface RoomSessionData {
  roomCode: string;
  playerId: string;
  playerToken: string;
}

export interface ClientToServerEvents {
  ping: (callback?: (payload: { serverTime: number }) => void) => void;
  'room:create': (
    payload: { playerName: string; playerToken?: string },
    callback?: (res: ActionAck<RoomSessionData>) => void,
  ) => void;
  'room:join': (
    payload: { roomCode: string; playerName: string; playerToken?: string },
    callback?: (res: ActionAck<RoomSessionData>) => void,
  ) => void;
  'room:reconnect': (
    payload: { roomCode: string; playerToken: string },
    callback?: (res: ActionAck<RoomSessionData>) => void,
  ) => void;
  'room:leave': (callback?: (res: ActionAck) => void) => void;
  'room:toggleReady': (callback?: (res: ActionAck) => void) => void;
  'room:startGame': (callback?: (res: ActionAck) => void) => void;
  'room:newGame': (callback?: (res: ActionAck) => void) => void;
  'game:playCards': (
    payload: { cards: CardId[] },
    callback?: (res: ActionAck) => void,
  ) => void;
  'game:pass': (callback?: (res: ActionAck) => void) => void;
  // Chat
  'chat:send': (
    payload: { text: string },
    callback?: (res: ActionAck<ChatMessage>) => void,
  ) => void;
  // WebRTC Signaling (Mesh P2P)
  'rtc:offer': (payload: {
    targetPlayerId: string;
    sdp: RtcSessionDescriptionPayload;
  }) => void;
  'rtc:answer': (payload: {
    targetPlayerId: string;
    sdp: RtcSessionDescriptionPayload;
  }) => void;
  'rtc:ice-candidate': (payload: {
    targetPlayerId: string;
    candidate: RtcIceCandidatePayload;
  }) => void;
  'rtc:mic-state': (payload: { micOn: boolean }) => void;
}

export interface ServerToClientEvents {
  'room:state': (state: RoomStatePayload) => void;
  'room:closed': (payload: { reason: string }) => void;
  // Chat
  'chat:message': (message: ChatMessage) => void;
  // WebRTC Signaling (Mesh P2P)
  'rtc:offer': (payload: {
    fromPlayerId: string;
    sdp: RtcSessionDescriptionPayload;
  }) => void;
  'rtc:answer': (payload: {
    fromPlayerId: string;
    sdp: RtcSessionDescriptionPayload;
  }) => void;
  'rtc:ice-candidate': (payload: {
    fromPlayerId: string;
    candidate: RtcIceCandidatePayload;
  }) => void;
  'rtc:peer-left': (payload: { playerId: string }) => void;
}
