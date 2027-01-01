import crypto from 'node:crypto';
import {
  type ActionAck,
  type CardId,
  type ChatMessage,
  type Combo,
  type GamePhase,
  type GameType,
  type InstantWinInfo,
  type PublicPlayerView,
  type RoomStatePayload,
  type RoundResultEntry,
  type SpecialBannerType,
  type SpecialEventBanner,
  type XiDachOutcome,
  type XiDachSeatStatus,
  type XiDachSeatView,
  type XiDachStage,
  type XiDachTableState,
  CHAT_MAX_LENGTH,
  CHAT_RATE_LIMIT_MS,
  COMBO_LABELS,
  INSTANT_WIN_LABELS,
  MAX_PLAYERS,
  MIN_PLAYERS,
  RANK_2,
  RANK_3,
  SUIT_SPADES,
  TURN_DURATION_MS,
  XIDACH_CATEGORY_LABELS,
  XIDACH_MAX_CARDS,
  canBeat,
  canChopOutOfRound,
  checkInstantWin,
  classifyCombo,
  compareXiDachHands,
  createDeck,
  dealCards,
  evaluateHandPenalties,
  evaluateXiDachHand,
  formatCard,
  getRankLabel,
  isChopMove,
  makeCard,
  shuffleDeck,
  sortCards,
} from '@tienlen/shared';

const THREE_OF_SPADES = makeCard(RANK_3, SUIT_SPADES); // 0
/** Keep disconnected player's seat, hand, and playerToken for at least 5 minutes */
const DEFAULT_DISCONNECT_GRACE_MS = 5 * 60_000;

export interface ServerPlayer {
  id: string;
  token: string;
  name: string;
  socketId: string | null;
  seatIndex: number;
  hand: CardId[];
  passed: boolean;
  ready: boolean;
  connected: boolean;
  isSpectating: boolean;
  leftIntentionally: boolean;
  micOn: boolean;
  lastChatAt: number;
  points: number;
  finishedRank: number | null;
  cardsPlayedCount: number;
  disconnectTimer: ReturnType<typeof setTimeout> | null;
}

interface XiDachInternalSeat {
  status: XiDachSeatStatus;
  outcome: XiDachOutcome | null;
  scoreDelta: number | null;
  outcomeReason: string | null;
}

export interface GameRoomOptions {
  roomCode: string;
  gameType?: GameType;
  onStateChange: (room: GameRoom) => void;
  onRoomEmpty: (roomCode: string) => void;
  onChatMessage?: (room: GameRoom, message: ChatMessage) => void;
  onPeerLeft?: (room: GameRoom, playerId: string) => void;
  turnDurationMs?: number;
  disconnectGraceMs?: number;
  rng?: () => number;
}

export class GameRoom {
  readonly roomCode: string;
  readonly gameType: GameType;
  readonly players: ServerPlayer[] = [];

  phase: GamePhase = 'WAITING';
  hostId: string | null = null;
  dealerId: string | null = null;
  roundNumber = 0;
  previousWinnerId: string | null = null;

  currentTurnPlayerId: string | null = null;
  mustIncludeCard: CardId | null = null;
  lastCombo: Combo | null = null;
  lastPlayedBy: string | null = null;

  turnDeadline: number | null = null;
  lastAction: string | null = null;
  chopNotice: string | null = null;
  specialEvent: SpecialEventBanner | null = null;
  instantWin: InstantWinInfo | null = null;
  roundResults: RoundResultEntry[] | null = null;

  // Xì Dách state (active only when gameType === 'XI_DACH')
  private xiDachDeck: CardId[] = [];
  private xiDachStage: XiDachStage = 'PLAYERS_TURN';
  private xiDachSeats = new Map<string, XiDachInternalSeat>();
  private dealerRoundDelta = 0;

  private finishOrder: string[] = [];
  private turnTimer: ReturnType<typeof setTimeout> | null = null;
  private emptyRoomTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly onStateChange: (room: GameRoom) => void;
  private readonly onRoomEmpty: (roomCode: string) => void;
  private readonly onChatMessage?: (room: GameRoom, message: ChatMessage) => void;
  private readonly onPeerLeft?: (room: GameRoom, playerId: string) => void;
  private readonly turnDurationMs: number;
  private readonly disconnectGraceMs: number;
  private readonly rng: () => number;

  constructor(options: GameRoomOptions) {
    this.roomCode = options.roomCode;
    this.gameType = options.gameType ?? 'TIEN_LEN';
    this.onStateChange = options.onStateChange;
    this.onRoomEmpty = options.onRoomEmpty;
    this.onChatMessage = options.onChatMessage;
    this.onPeerLeft = options.onPeerLeft;
    this.turnDurationMs = options.turnDurationMs ?? TURN_DURATION_MS;
    this.disconnectGraceMs = options.disconnectGraceMs ?? DEFAULT_DISCONNECT_GRACE_MS;
    this.rng = options.rng ?? Math.random;
  }

  // --- Player lifecycle & reconnect ---

  findPlayerById(playerId: string): ServerPlayer | undefined {
    return this.players.find((p) => p.id === playerId);
  }

  findPlayerByToken(token: string): ServerPlayer | undefined {
    return this.players.find((p) => p.token === token);
  }

  findPlayerBySocket(socketId: string): ServerPlayer | undefined {
    return this.players.find((p) => p.socketId === socketId);
  }

  addPlayer(
    rawName: string,
    socketId: string,
    existingToken?: string,
  ): ActionAck<{ player: ServerPlayer; reconnected: boolean }> {
    const name = rawName.trim().slice(0, 20);
    if (!name) {
      return { ok: false, error: 'Vui lòng nhập tên hiển thị.' };
    }

    // Reconnect if token already belongs to a player in this room
    if (existingToken) {
      const existing = this.findPlayerByToken(existingToken);
      if (existing) {
        const res = this.reconnectPlayer(existingToken, socketId);
        if (res.ok && res.data) {
          return { ok: true, data: { player: res.data, reconnected: true } };
        }
      }
    }

    if (this.players.length >= MAX_PLAYERS) {
      return { ok: false, error: 'Phòng đã đủ 4 người' };
    }

    this.clearEmptyRoomTimer();

    const seatIndex = this.findFreeSeat();
    const id = crypto.randomUUID();
    const token = existingToken?.trim() || crypto.randomUUID();
    const isFirst = this.players.length === 0;
    const isSpectating = this.phase !== 'WAITING';

    const player: ServerPlayer = {
      id,
      token,
      name,
      socketId,
      seatIndex,
      hand: [],
      passed: false,
      ready: isFirst || isSpectating, // Host & mid-game spectators auto-ready for next round
      connected: true,
      isSpectating,
      leftIntentionally: false,
      micOn: false,
      lastChatAt: 0,
      points: 0,
      finishedRank: null,
      cardsPlayedCount: 0,
      disconnectTimer: null,
    };

    this.players.push(player);
    this.players.sort((a, b) => a.seatIndex - b.seatIndex);

    if (isFirst || !this.hostId) {
      this.hostId = player.id;
      player.ready = true;
    }
    if (this.gameType === 'XI_DACH' && !this.dealerId) {
      this.dealerId = this.hostId;
    }

    this.lastAction = isSpectating
      ? `${player.name} đã vào phòng (Đang xem).`
      : `${player.name} đã vào phòng.`;
    this.emitState();
    return { ok: true, data: { player, reconnected: false } };
  }

  reconnectPlayer(
    playerToken: string,
    newSocketId: string,
  ): ActionAck<ServerPlayer> {
    const player = this.findPlayerByToken(playerToken);
    if (!player) {
      return { ok: false, error: 'Phiên chơi không tồn tại hoặc đã hết hạn.' };
    }

    if (player.disconnectTimer) {
      clearTimeout(player.disconnectTimer);
      player.disconnectTimer = null;
    }
    this.clearEmptyRoomTimer();

    player.socketId = newSocketId;
    player.connected = true;
    player.leftIntentionally = false;
    player.micOn = false;
    this.lastAction = `${player.name} đã kết nối lại.`;
    this.emitState();
    return { ok: true, data: player };
  }

  handleDisconnect(socketId: string): void {
    const player = this.findPlayerBySocket(socketId);
    if (!player) {
      return;
    }
    // Guard against race where player already reconnected with a newer socketId
    if (player.socketId !== socketId) {
      return;
    }

    player.connected = false;
    player.socketId = null;
    player.micOn = false;
    this.onPeerLeft?.(this, player.id);

    // Keep seat, hand, and playerToken for at least disconnectGraceMs (5 minutes by default).
    // During PLAYING, seat stays reserved for the active round (turn timer auto-passes on timeout).
    if (player.disconnectTimer) {
      clearTimeout(player.disconnectTimer);
    }
    player.disconnectTimer = setTimeout(() => {
      player.disconnectTimer = null;
      if (!player.connected && (this.phase !== 'PLAYING' || player.isSpectating)) {
        this.removePlayerImmediate(player.id);
      }
    }, this.disconnectGraceMs);

    this.checkAllDisconnected();
    this.emitState();
  }

  leavePlayer(playerId: string): ActionAck {
    const player = this.findPlayerById(playerId);
    if (!player) {
      return { ok: false, error: 'Người chơi không ở trong phòng.' };
    }

    if (this.phase === 'PLAYING' && !player.isSpectating) {
      // Keep active player's seat during ongoing game so turn timer stays consistent
      player.connected = false;
      player.leftIntentionally = true;
      player.socketId = null;
      player.micOn = false;
      this.onPeerLeft?.(this, player.id);
      this.lastAction = `${player.name} đã rời bàn.`;
      this.checkAllDisconnected();
      this.emitState();
      return { ok: true };
    }

    this.onPeerLeft?.(this, player.id);
    this.removePlayerImmediate(playerId);
    return { ok: true };
  }

  toggleReady(playerId: string): ActionAck {
    if (this.phase !== 'WAITING') {
      return { ok: false, error: 'Chỉ có thể đổi trạng thái sẵn sàng khi đang chờ.' };
    }
    const player = this.findPlayerById(playerId);
    if (!player) {
      return { ok: false, error: 'Người chơi không ở trong phòng.' };
    }
    if (player.id === this.hostId) {
      player.ready = true;
      this.emitState();
      return { ok: true };
    }

    player.ready = !player.ready;
    this.lastAction = player.ready
      ? `${player.name} đã sẵn sàng.`
      : `${player.name} đã hủy sẵn sàng.`;
    this.emitState();
    return { ok: true };
  }

  // --- Realtime Chat (rate-limited: 1 msg / 500ms, max 150 chars) ---

  sendChatMessage(
    playerId: string,
    rawText: string,
    now = Date.now(),
  ): ActionAck<ChatMessage> {
    const player = this.findPlayerById(playerId);
    if (!player) {
      return { ok: false, error: 'Người chơi không ở trong phòng.' };
    }
    if (typeof rawText !== 'string') {
      return { ok: false, error: 'Nội dung tin nhắn không hợp lệ.' };
    }

    const text = rawText.trim();
    if (text.length === 0) {
      return { ok: false, error: 'Tin nhắn không được để trống.' };
    }
    if (text.length > CHAT_MAX_LENGTH) {
      return {
        ok: false,
        error: `Tin nhắn không được vượt quá ${CHAT_MAX_LENGTH} ký tự.`,
      };
    }

    if (player.lastChatAt > 0 && now - player.lastChatAt < CHAT_RATE_LIMIT_MS) {
      return {
        ok: false,
        error: 'Bạn gửi tin quá nhanh, vui lòng chờ giây lát.',
      };
    }

    player.lastChatAt = now;
    const message: ChatMessage = {
      id: crypto.randomUUID(),
      senderId: player.id,
      senderName: player.name,
      text,
      timestamp: now,
    };

    this.onChatMessage?.(this, message);
    return { ok: true, data: message };
  }

  setMicState(playerId: string, micOn: boolean): void {
    const player = this.findPlayerById(playerId);
    if (!player) return;
    const next = Boolean(micOn);
    if (player.micOn === next) return;
    player.micOn = next;
    this.emitState();
  }

  // --- Game flow ---

  startGame(requesterId: string): ActionAck {
    if (this.phase !== 'WAITING') {
      return { ok: false, error: 'Phòng không ở trạng thái chờ bắt đầu.' };
    }
    if (requesterId !== this.hostId) {
      return { ok: false, error: 'Chỉ chủ phòng mới có thể bắt đầu ván đấu.' };
    }
    if (this.players.length < MIN_PLAYERS || this.players.length > MAX_PLAYERS) {
      return { ok: false, error: 'Cần từ 2 đến 4 người chơi để bắt đầu.' };
    }

    const unready = this.players.filter((p) => p.id !== this.hostId && !p.ready);
    if (unready.length > 0) {
      return {
        ok: false,
        error: `Còn người chơi chưa sẵn sàng: ${unready.map((p) => p.name).join(', ')}.`,
      };
    }

    this.beginRound();
    return { ok: true };
  }

  newGame(requesterId: string): ActionAck {
    if (this.phase !== 'FINISHED') {
      return { ok: false, error: 'Ván đấu chưa kết thúc.' };
    }
    if (requesterId !== this.hostId) {
      return { ok: false, error: 'Chỉ chủ phòng mới có thể bắt đầu ván mới.' };
    }

    // Remove players who explicitly left or whose 5-min disconnect grace already expired
    for (let i = this.players.length - 1; i >= 0; i--) {
      const p = this.players[i]!;
      if (p.leftIntentionally || (!p.connected && p.disconnectTimer === null)) {
        if (p.disconnectTimer) clearTimeout(p.disconnectTimer);
        this.players.splice(i, 1);
      }
    }
    this.reassignHostIfNeeded();

    if (this.players.length < MIN_PLAYERS) {
      this.phase = 'WAITING';
      this.roundResults = null;
      this.instantWin = null;
      this.lastAction = 'Không đủ người chơi, quay lại phòng chờ.';
      this.emitState();
      return { ok: false, error: 'Cần ít nhất 2 người chơi đang kết nối để bắt đầu ván mới.' };
    }

    this.beginRound();
    return { ok: true };
  }

  private beginRound(): void {
    if (this.gameType === 'XI_DACH') {
      this.beginXiDachRound();
      return;
    }

    this.clearTurnTimer();
    this.roundNumber += 1;
    this.phase = 'PLAYING';
    this.lastCombo = null;
    this.lastPlayedBy = null;
    this.chopNotice = null;
    this.specialEvent = null;
    this.instantWin = null;
    this.roundResults = null;
    this.finishOrder = [];

    const dealtHands = dealCards(this.players.length, this.rng);
    for (let i = 0; i < this.players.length; i++) {
      const player = this.players[i]!;
      player.isSpectating = false;
      player.hand = dealtHands[i]!;
      player.passed = false;
      player.finishedRank = null;
      player.cardsPlayedCount = 0;
    }

    // Determine starting player:
    // - Round 1: holder of 3♠ (or smallest dealt card when 2-3 players and 3♠ wasn't dealt), must include that card.
    // - Round 2+: previous winner goes first freely.
    let starterIndex = 0;
    this.mustIncludeCard = null;

    if (this.roundNumber === 1) {
      let minCard = Infinity;
      for (let i = 0; i < this.players.length; i++) {
        const smallestInHand = this.players[i]!.hand[0]!;
        if (smallestInHand < minCard) {
          minCard = smallestInHand;
          starterIndex = i;
        }
      }
      this.mustIncludeCard = minCard;
    } else if (this.previousWinnerId) {
      const winnerIdx = this.players.findIndex((p) => p.id === this.previousWinnerId);
      if (winnerIdx >= 0) {
        starterIndex = winnerIdx;
      }
    }

    // Check Instant Win (Tới trắng) starting from starterIndex clockwise
    for (let offset = 0; offset < this.players.length; offset++) {
      const idx = (starterIndex + offset) % this.players.length;
      const candidate = this.players[idx]!;
      const winType = checkInstantWin(candidate.hand);
      if (winType) {
        this.finishWithInstantWin(candidate, winType);
        return;
      }
    }

    const starter = this.players[starterIndex]!;
    this.currentTurnPlayerId = starter.id;

    if (this.roundNumber === 1 && this.mustIncludeCard !== null) {
      const cardLabel = formatCard(this.mustIncludeCard);
      const isThreeSpades = this.mustIncludeCard === THREE_OF_SPADES;
      this.lastAction = isThreeSpades
        ? `Ván 1 bắt đầu! ${starter.name} giữ 3♠ đi trước (phải kèm 3♠).`
        : `Ván 1 bắt đầu! ${starter.name} giữ lá nhỏ nhất ${cardLabel} đi trước (phải kèm ${cardLabel}).`;
    } else {
      this.lastAction = `Ván ${this.roundNumber} bắt đầu! ${starter.name} (về Nhất ván trước) đi trước.`;
    }

    this.startTurnTimer();
    this.emitState();
  }

  private finishWithInstantWin(
    winner: ServerPlayer,
    type: NonNullable<ReturnType<typeof checkInstantWin>>,
  ): void {
    this.clearTurnTimer();
    this.phase = 'FINISHED';
    this.currentTurnPlayerId = null;
    this.mustIncludeCard = null;
    this.previousWinnerId = winner.id;
    this.instantWin = {
      playerId: winner.id,
      playerName: winner.name,
      type,
    };

    winner.finishedRank = 1;
    const results: RoundResultEntry[] = [
      {
        playerId: winner.id,
        playerName: winner.name,
        rank: 1,
        rankLabel: 'Nhất (Tới trắng)',
        remainingCards: [...winner.hand],
        penalties: evaluateHandPenalties([], winner.cardsPlayedCount, {
          isInstantWinRound: true,
        }),
      },
    ];

    let rankCounter = 2;
    for (const p of this.players) {
      if (p.id === winner.id) continue;
      p.finishedRank = rankCounter;
      results.push({
        playerId: p.id,
        playerName: p.name,
        rank: rankCounter,
        rankLabel: 'Thua',
        remainingCards: [...p.hand],
        penalties: evaluateHandPenalties(p.hand, p.cardsPlayedCount, {
          isInstantWinRound: true,
        }),
      });
      rankCounter += 1;
    }

    this.roundResults = results;
    this.specialEvent = this.createSpecialEvent(
      'INSTANT_WIN',
      'TỚI TRẮNG!',
      `${winner.name} thắng ngay với ${INSTANT_WIN_LABELS[type]}!`,
    );
    this.lastAction = `🎉 ${winner.name} Tới trắng: ${INSTANT_WIN_LABELS[type]}!`;
    this.emitState();
  }

  // --- Gameplay actions (Tiến Lên Miền Nam, server-authoritative) ---

  playCards(playerId: string, cards: readonly CardId[], isAuto = false): ActionAck {
    if (this.gameType !== 'TIEN_LEN') {
      return { ok: false, error: 'Phòng này đang chơi Xì Dách.' };
    }
    if (this.phase !== 'PLAYING') {
      return { ok: false, error: 'Ván đấu chưa bắt đầu hoặc đã kết thúc.' };
    }
    if (!Array.isArray(cards) || cards.length === 0) {
      return { ok: false, error: 'Vui lòng chọn ít nhất một lá bài.' };
    }

    const actorIndex = this.players.findIndex((p) => p.id === playerId);
    if (actorIndex === -1) {
      return { ok: false, error: 'Người chơi không ở trong phòng.' };
    }

    const player = this.players[actorIndex]!;
    if (player.isSpectating) {
      return { ok: false, error: 'Bạn đang xem ván này và sẽ tự động vào chơi ở ván sau.' };
    }
    if (player.finishedRank !== null) {
      return { ok: false, error: 'Bạn đã hết bài trong ván này.' };
    }

    // Verify player owns every submitted card (no duplicates, no spoofing)
    const handSet = new Set(player.hand);
    const seen = new Set<number>();
    for (const card of cards) {
      if (!handSet.has(card) || seen.has(card)) {
        return { ok: false, error: 'Lá bài không hợp lệ hoặc không thuộc bài của bạn.' };
      }
      seen.add(card);
    }

    const nextCombo = classifyCombo(cards);
    if (!nextCombo) {
      return { ok: false, error: 'Bộ bài không hợp lệ theo luật Tiến Lên Miền Nam.' };
    }

    const isNormalTurn = this.currentTurnPlayerId === player.id;
    let outOfRoundChop = false;

    if (isNormalTurn) {
      if (this.lastCombo === null && this.mustIncludeCard !== null) {
        if (!cards.includes(this.mustIncludeCard)) {
          return {
            ok: false,
            error: `Lượt đầu ván 1 bắt buộc phải kèm ${formatCard(this.mustIncludeCard)}.`,
          };
        }
      }
      if (!canBeat(this.lastCombo, cards)) {
        return { ok: false, error: 'Bộ bài không chặt được bài đang ở trên bàn.' };
      }
    } else {
      // Allow 4 đôi thông to chop out-of-round (chặt không cần vòng)
      if (
        this.lastCombo !== null &&
        this.lastPlayedBy !== player.id &&
        canChopOutOfRound(this.lastCombo, cards)
      ) {
        outOfRoundChop = true;
        player.passed = false;
      } else {
        return { ok: false, error: 'Chưa tới lượt của bạn.' };
      }
    }

    const prevCombo = this.lastCombo;
    const prevPlayerName = this.lastPlayedBy
      ? this.findPlayerById(this.lastPlayedBy)?.name ?? ''
      : '';
    const chopped = isChopMove(prevCombo, cards, { outOfRound: outOfRoundChop });

    // Remove played cards from hand
    player.hand = sortCards(player.hand.filter((c) => !seen.has(c)));
    player.cardsPlayedCount += cards.length;
    this.mustIncludeCard = null;
    this.lastCombo = nextCombo;
    this.lastPlayedBy = player.id;

    const cardsText = nextCombo.cards.map(formatCard).join(' ');
    const comboName = COMBO_LABELS[nextCombo.type];

    if (chopped && prevCombo) {
      const prevWasTwo =
        (prevCombo.type === 'SINGLE' || prevCombo.type === 'PAIR') &&
        prevCombo.highRank === RANK_2;

      if (outOfRoundChop) {
        this.chopNotice = `🔥 ${player.name} cướp vòng chặt ${prevPlayerName} bằng ${comboName}!`;
        this.specialEvent = this.createSpecialEvent(
          'STEAL_ROUND',
          'CƯỚP VÒNG!',
          `${player.name} chặt không cần vòng ${prevPlayerName} bằng ${comboName}`,
        );
      } else {
        this.chopNotice = `🔥 ${player.name} chặt ${prevPlayerName} bằng ${comboName}!`;
        this.specialEvent = this.createSpecialEvent(
          'CHOP_TWO',
          prevWasTwo ? 'CHẶT HEO!' : 'CHẶT ĐÈ!',
          `${player.name} chặt ${prevPlayerName} bằng ${comboName} (${cardsText})`,
        );
      }
      this.lastAction = `${this.chopNotice} (${cardsText})`;
    } else {
      this.chopNotice = null;
      this.specialEvent = null;
      this.lastAction = isAuto
        ? `⏱ ${player.name} hết giờ — tự động đánh ${cardsText}.`
        : `${player.name} đánh ${comboName}: ${cardsText}`;
    }

    // Check if player just emptied their hand
    if (player.hand.length === 0) {
      const rank = this.finishOrder.length + 1;
      player.finishedRank = rank;
      this.finishOrder.push(player.id);

      const activeRoundPlayers = this.players.filter((p) => !p.isSpectating);
      const remaining = activeRoundPlayers.filter((p) => p.finishedRank === null);
      if (remaining.length <= 1) {
        if (remaining.length === 1) {
          const loser = remaining[0]!;
          loser.finishedRank = activeRoundPlayers.length;
          this.finishOrder.push(loser.id);
        }
        this.concludeNormalRound();
        return { ok: true };
      }
    }

    this.advanceTurnAfterPlay(actorIndex);
    this.emitState();
    return { ok: true };
  }

  passTurn(playerId: string, isAuto = false): ActionAck {
    if (this.gameType !== 'TIEN_LEN') {
      return { ok: false, error: 'Phòng này đang chơi Xì Dách.' };
    }
    if (this.phase !== 'PLAYING') {
      return { ok: false, error: 'Ván đấu chưa bắt đầu hoặc đã kết thúc.' };
    }
    if (this.currentTurnPlayerId !== playerId) {
      return { ok: false, error: 'Chưa tới lượt của bạn.' };
    }
    if (this.lastCombo === null) {
      return { ok: false, error: 'Bạn đang mở vòng mới nên không thể Bỏ lượt.' };
    }

    const actorIndex = this.players.findIndex((p) => p.id === playerId);
    if (actorIndex === -1) {
      return { ok: false, error: 'Người chơi không ở trong phòng.' };
    }

    const player = this.players[actorIndex]!;
    if (player.isSpectating) {
      return { ok: false, error: 'Bạn đang xem ván này.' };
    }
    player.passed = true;
    this.chopNotice = null;
    this.specialEvent = null;
    this.lastAction = isAuto
      ? `⏱ ${player.name} hết giờ — tự động Bỏ lượt.`
      : `${player.name} đã Bỏ lượt.`;

    this.advanceTurnAfterPass(actorIndex);
    this.emitState();
    return { ok: true };
  }

  private advanceTurnAfterPlay(actorIndex: number): void {
    const n = this.players.length;
    const actor = this.players[actorIndex]!;

    // Find next active (non-spectating, unfinished, un-passed) player clockwise
    for (let offset = 1; offset < n; offset++) {
      const candidate = this.players[(actorIndex + offset) % n]!;
      if (!candidate.isSpectating && candidate.finishedRank === null && !candidate.passed) {
        this.currentTurnPlayerId = candidate.id;
        this.startTurnTimer();
        return;
      }
    }

    // Everyone else has passed -> clear trick
    this.resetTrick();
    if (actor.finishedRank === null) {
      this.currentTurnPlayerId = actor.id;
    } else {
      // Hưởng sái: next unfinished player clockwise from finished player leads
      this.currentTurnPlayerId = this.findNextUnfinishedPlayerId(actorIndex);
    }
    this.startTurnTimer();
  }

  private advanceTurnAfterPass(actorIndex: number): void {
    const n = this.players.length;
    const active = this.players.filter(
      (p) => !p.isSpectating && p.finishedRank === null && !p.passed,
    );
    const lastIdx = this.lastPlayedBy
      ? this.players.findIndex((p) => p.id === this.lastPlayedBy)
      : -1;
    const lastPlayer = lastIdx >= 0 ? this.players[lastIdx]! : null;

    if (lastPlayer && lastPlayer.finishedRank === null) {
      if (active.length === 1 && active[0]!.id === lastPlayer.id) {
        // Trick won by lastPlayer
        this.resetTrick();
        this.currentTurnPlayerId = lastPlayer.id;
        this.lastAction = `${lastPlayer.name} thắng vòng — được quyền mở vòng mới.`;
        this.startTurnTimer();
        return;
      }
    } else if (active.length === 0 && lastIdx >= 0) {
      // Finishing player's combo was not beaten -> Hưởng sái to next unfinished player clockwise
      this.resetTrick();
      const nextId = this.findNextUnfinishedPlayerId(lastIdx);
      this.currentTurnPlayerId = nextId;
      const nextPlayer = nextId ? this.findPlayerById(nextId) : null;
      if (nextPlayer) {
        this.specialEvent = this.createSpecialEvent(
          'STEAL_ROUND',
          'CƯỚP VÒNG!',
          `${nextPlayer.name} hưởng sái — giành quyền mở vòng mới!`,
        );
        this.lastAction = `${nextPlayer.name} được hưởng sái — mở vòng mới.`;
      }
      this.startTurnTimer();
      return;
    }

    // Continue clockwise to next active (non-spectating, unfinished, un-passed) player
    for (let offset = 1; offset < n; offset++) {
      const candidate = this.players[(actorIndex + offset) % n]!;
      if (!candidate.isSpectating && candidate.finishedRank === null && !candidate.passed) {
        this.currentTurnPlayerId = candidate.id;
        this.startTurnTimer();
        return;
      }
    }

    // Fallback safety: reset trick to next unfinished
    this.resetTrick();
    this.currentTurnPlayerId = this.findNextUnfinishedPlayerId(actorIndex);
    this.startTurnTimer();
  }

  private findNextUnfinishedPlayerId(fromIndex: number): string | null {
    const n = this.players.length;
    for (let offset = 1; offset <= n; offset++) {
      const candidate = this.players[(fromIndex + offset) % n]!;
      if (!candidate.isSpectating && candidate.finishedRank === null) {
        return candidate.id;
      }
    }
    return null;
  }

  private resetTrick(): void {
    this.lastCombo = null;
    this.lastPlayedBy = null;
    for (const p of this.players) {
      p.passed = false;
    }
  }

  private concludeNormalRound(): void {
    this.clearTurnTimer();
    this.phase = 'FINISHED';
    this.currentTurnPlayerId = null;
    this.mustIncludeCard = null;
    this.previousWinnerId = this.finishOrder[0] ?? null;

    const total = this.finishOrder.length;
    const results: RoundResultEntry[] = this.finishOrder.map((pid, idx) => {
      const p = this.findPlayerById(pid)!;
      const rank = idx + 1;
      const penalties = evaluateHandPenalties(p.hand, p.cardsPlayedCount);
      return {
        playerId: p.id,
        playerName: p.name,
        rank,
        rankLabel: getRankLabel(rank, total),
        remainingCards: [...p.hand],
        penalties,
      };
    });

    this.roundResults = results;
    const winner = results[0];
    this.lastAction = winner
      ? `Ván ${this.roundNumber} kết thúc! ${winner.playerName} về Nhất.`
      : `Ván ${this.roundNumber} kết thúc!`;
    this.emitState();
  }

  // --- Xì Dách (Vietnamese Blackjack) game loop ---

  setXiDachDealer(requesterId: string, targetPlayerId: string): ActionAck {
    if (this.gameType !== 'XI_DACH') {
      return { ok: false, error: 'Chỉ áp dụng cho chế độ Xì Dách.' };
    }
    if (this.phase === 'PLAYING') {
      return { ok: false, error: 'Chỉ có thể đổi Nhà Cái giữa các ván.' };
    }
    if (requesterId !== this.hostId) {
      return { ok: false, error: 'Chỉ chủ phòng mới có thể đổi Nhà Cái.' };
    }
    const target = this.findPlayerById(targetPlayerId);
    if (!target) {
      return { ok: false, error: 'Không tìm thấy người chơi này trong phòng.' };
    }
    this.dealerId = target.id;
    this.lastAction = `${target.name} đã trở thành Nhà Cái.`;
    this.emitState();
    return { ok: true };
  }

  private ensureValidDealer(): ServerPlayer {
    let dealer = this.dealerId ? this.findPlayerById(this.dealerId) : undefined;
    if (!dealer) {
      dealer = (this.hostId ? this.findPlayerById(this.hostId) : undefined) ?? this.players[0]!;
      this.dealerId = dealer.id;
    }
    return dealer;
  }

  private beginXiDachRound(): void {
    this.clearTurnTimer();
    this.roundNumber += 1;
    this.phase = 'PLAYING';
    this.lastCombo = null;
    this.lastPlayedBy = null;
    this.mustIncludeCard = null;
    this.chopNotice = null;
    this.specialEvent = null;
    this.instantWin = null;
    this.roundResults = null;
    this.finishOrder = [];
    this.dealerRoundDelta = 0;

    const dealer = this.ensureValidDealer();
    this.xiDachDeck = shuffleDeck(createDeck(), this.rng);
    this.xiDachSeats.clear();

    // Deal 2 cards to every player in the room (spectators join automatically)
    for (const player of this.players) {
      player.isSpectating = false;
      player.passed = false;
      player.finishedRank = null;
      player.cardsPlayedCount = 0;
      const c1 = this.xiDachDeck.shift();
      const c2 = this.xiDachDeck.shift();
      player.hand = [c1!, c2!];
      this.xiDachSeats.set(player.id, {
        status: 'WAITING',
        outcome: null,
        scoreDelta: null,
        outcomeReason: null,
      });
    }

    // Check immediate natural for Nhà Cái (Xì Bàng / Xì Dách)
    const dealerEval = evaluateXiDachHand(dealer.hand);
    if (dealerEval.isNatural) {
      for (const player of this.players) {
        if (player.id === dealer.id) continue;
        this.settleSingleXiDachPlayer(player, dealer);
      }
      const bannerType: SpecialBannerType =
        dealerEval.category === 'XI_BANG' ? 'XI_BANG' : 'XI_DACH';
      const title = dealerEval.category === 'XI_BANG' ? 'XÌ BÀNG!' : 'XÌ DÁCH!';
      this.specialEvent = this.createSpecialEvent(
        bannerType,
        title,
        `Nhà Cái ${dealer.name} tới ${XIDACH_CATEGORY_LABELS[dealerEval.category]} ngay 2 lá đầu!`,
      );
      this.concludeXiDachRound(
        `🎉 Nhà Cái ${dealer.name} có ${XIDACH_CATEGORY_LABELS[dealerEval.category]} — khui bài toàn bàn!`,
      );
      return;
    }

    // Otherwise start PLAYERS_TURN with first Nhà Con clockwise after Nhà Cái
    this.xiDachStage = 'PLAYERS_TURN';
    const firstPlayer = this.findNextXiDachWaitingPlayer(
      this.players.findIndex((p) => p.id === dealer.id),
    );
    if (!firstPlayer) {
      this.enterXiDachDealerTurn();
      return;
    }

    this.xiDachSeats.get(firstPlayer.id)!.status = 'PLAYING';
    this.currentTurnPlayerId = firstPlayer.id;
    this.lastAction = `Ván ${this.roundNumber} Xì Dách bắt đầu! Lượt của ${firstPlayer.name}.`;
    this.startTurnTimer();
    this.emitState();
  }

  private settleSingleXiDachPlayer(player: ServerPlayer, dealer: ServerPlayer): void {
    const seat = this.xiDachSeats.get(player.id);
    if (!seat || seat.status === 'REVEALED') return;

    const comparison = compareXiDachHands(player.hand, dealer.hand);
    player.points += comparison.playerDelta;
    dealer.points -= comparison.playerDelta;
    this.dealerRoundDelta -= comparison.playerDelta;

    seat.status = 'REVEALED';
    seat.outcome = comparison.outcome;
    seat.scoreDelta = comparison.playerDelta;
    seat.outcomeReason = comparison.reason;
  }

  private findNextXiDachWaitingPlayer(fromIndex: number): ServerPlayer | null {
    const n = this.players.length;
    for (let offset = 1; offset <= n; offset++) {
      const candidate = this.players[(fromIndex + offset) % n]!;
      if (candidate.isSpectating || candidate.id === this.dealerId) continue;
      const seat = this.xiDachSeats.get(candidate.id);
      if (seat && seat.status === 'WAITING') {
        return candidate;
      }
    }
    return null;
  }

  private hasUnrevealedXiDachPlayers(): boolean {
    for (const player of this.players) {
      if (player.isSpectating || player.id === this.dealerId) continue;
      const seat = this.xiDachSeats.get(player.id);
      if (seat && seat.status !== 'REVEALED') {
        return true;
      }
    }
    return false;
  }

  private advanceXiDachTurn(fromIndex: number): void {
    if (!this.hasUnrevealedXiDachPlayers()) {
      this.concludeXiDachRound();
      return;
    }

    const nextPlayer = this.findNextXiDachWaitingPlayer(fromIndex);
    if (nextPlayer) {
      this.xiDachSeats.get(nextPlayer.id)!.status = 'PLAYING';
      this.currentTurnPlayerId = nextPlayer.id;
      this.startTurnTimer();
      this.emitState();
      return;
    }

    this.enterXiDachDealerTurn();
  }

  private enterXiDachDealerTurn(): void {
    const dealer = this.ensureValidDealer();
    this.xiDachStage = 'DEALER_TURN';
    this.currentTurnPlayerId = dealer.id;
    const dealerSeat = this.xiDachSeats.get(dealer.id);
    if (dealerSeat) {
      dealerSeat.status = 'PLAYING';
    }
    this.lastAction = `Tất cả Nhà Con đã xong — tới lượt Nhà Cái ${dealer.name}.`;
    this.startTurnTimer();
    this.emitState();
  }

  private concludeXiDachRound(customAction?: string): void {
    this.clearTurnTimer();
    this.xiDachStage = 'SETTLED';
    this.phase = 'FINISHED';
    this.currentTurnPlayerId = null;

    const dealer = this.ensureValidDealer();
    const dealerSeat = this.xiDachSeats.get(dealer.id);
    if (dealerSeat) {
      dealerSeat.status = 'REVEALED';
      dealerSeat.scoreDelta = this.dealerRoundDelta;
      dealerSeat.outcome =
        this.dealerRoundDelta > 0
          ? 'DEALER_WIN'
          : this.dealerRoundDelta < 0
            ? 'PLAYER_WIN'
            : 'DRAW';
      dealerSeat.outcomeReason =
        this.dealerRoundDelta > 0
          ? `Nhà Cái lãi +${this.dealerRoundDelta} điểm`
          : this.dealerRoundDelta < 0
            ? `Nhà Cái lỗ ${this.dealerRoundDelta} điểm`
            : 'Nhà Cái hòa vốn (0 điểm)';
    }

    this.lastAction =
      customAction ?? `Ván ${this.roundNumber} Xì Dách đã chốt kết quả!`;
    this.emitState();
  }

  xiDachClaimNatural(playerId: string, isAuto = false): ActionAck {
    if (this.gameType !== 'XI_DACH') {
      return { ok: false, error: 'Chỉ áp dụng cho chế độ Xì Dách.' };
    }
    if (this.phase !== 'PLAYING' || this.xiDachStage !== 'PLAYERS_TURN') {
      return { ok: false, error: 'Không thể khui bài lúc này.' };
    }

    const actorIndex = this.players.findIndex((p) => p.id === playerId);
    if (actorIndex === -1) {
      return { ok: false, error: 'Người chơi không ở trong phòng.' };
    }
    const player = this.players[actorIndex]!;
    if (player.isSpectating || player.id === this.dealerId) {
      return { ok: false, error: 'Chỉ Nhà Con mới có thể khui Xì Dách / Xì Bàng.' };
    }
    const seat = this.xiDachSeats.get(player.id);
    if (!seat || seat.status === 'REVEALED') {
      return { ok: false, error: 'Bài của bạn đã được mở.' };
    }

    const ev = evaluateXiDachHand(player.hand);
    if (!ev.isNatural) {
      return { ok: false, error: 'Bạn không có Xì Bàng hoặc Xì Dách để khui ngay.' };
    }

    const dealer = this.ensureValidDealer();
    this.settleSingleXiDachPlayer(player, dealer);

    const bannerType: SpecialBannerType = ev.category === 'XI_BANG' ? 'XI_BANG' : 'XI_DACH';
    const title = ev.category === 'XI_BANG' ? 'XÌ BÀNG!' : 'XÌ DÁCH!';
    this.specialEvent = this.createSpecialEvent(
      bannerType,
      title,
      `${player.name} khui ${XIDACH_CATEGORY_LABELS[ev.category]} thắng ngay (+2 điểm)!`,
    );
    this.lastAction = isAuto
      ? `🎉 ${player.name} tự động khui ${XIDACH_CATEGORY_LABELS[ev.category]} (+2 điểm)!`
      : `🎉 ${player.name} khui ngay ${XIDACH_CATEGORY_LABELS[ev.category]} (+2 điểm)!`;

    if (!this.hasUnrevealedXiDachPlayers()) {
      this.concludeXiDachRound();
      return { ok: true };
    }

    if (this.currentTurnPlayerId === player.id) {
      this.advanceXiDachTurn(actorIndex);
    } else {
      this.emitState();
    }
    return { ok: true };
  }

  xiDachDraw(playerId: string, isAuto = false): ActionAck {
    if (this.gameType !== 'XI_DACH') {
      return { ok: false, error: 'Chỉ áp dụng cho chế độ Xì Dách.' };
    }
    if (this.phase !== 'PLAYING') {
      return { ok: false, error: 'Ván đấu chưa bắt đầu hoặc đã kết thúc.' };
    }
    if (this.currentTurnPlayerId !== playerId) {
      return { ok: false, error: 'Chưa tới lượt của bạn.' };
    }

    const actorIndex = this.players.findIndex((p) => p.id === playerId);
    if (actorIndex === -1) {
      return { ok: false, error: 'Người chơi không ở trong phòng.' };
    }
    const player = this.players[actorIndex]!;
    if (player.isSpectating) {
      return { ok: false, error: 'Bạn đang xem ván này.' };
    }
    if (player.hand.length >= XIDACH_MAX_CARDS) {
      return { ok: false, error: 'Đã rút tối đa 5 lá bài.' };
    }

    const prevEval = evaluateXiDachHand(player.hand);
    if (prevEval.isBust) {
      return { ok: false, error: 'Bài đã Quắc, không thể rút thêm.' };
    }

    const drawn = this.xiDachDeck.shift();
    if (drawn === undefined) {
      return { ok: false, error: 'Bộ bài đã hết lá để rút.' };
    }

    player.hand.push(drawn);
    const nextEval = evaluateXiDachHand(player.hand);
    this.specialEvent = null;

    if (player.id === this.dealerId) {
      this.lastAction = isAuto
        ? `⏱ Nhà Cái ${player.name} hết giờ (< 15 điểm) — tự rút 1 lá (${player.hand.length} lá).`
        : `Nhà Cái ${player.name} rút thêm 1 lá (${player.hand.length} lá).`;

      if (nextEval.isBust || nextEval.isNguLinh || player.hand.length >= XIDACH_MAX_CARDS) {
        if (nextEval.isNguLinh) {
          this.specialEvent = this.createSpecialEvent(
            'NGU_LINH',
            'NGŨ LINH!',
            `Nhà Cái ${player.name} đạt Ngũ Linh (${nextEval.score} điểm)!`,
          );
        }
        // Dealer hit Bust or 5 cards -> settle all remaining unrevealed Nhà Con immediately
        for (const p of this.players) {
          if (p.isSpectating || p.id === player.id) continue;
          this.settleSingleXiDachPlayer(p, player);
        }
        this.concludeXiDachRound(
          nextEval.isNguLinh
            ? `🔥 Nhà Cái ${player.name} đạt Ngũ Linh (${nextEval.score} điểm) — chốt ván!`
            : `Nhà Cái ${player.name} Quắc (${nextEval.score} điểm) — chốt ván!`,
        );
        return { ok: true };
      }

      this.startTurnTimer();
      this.emitState();
      return { ok: true };
    }

    // Nhà Con drew a card
    this.lastAction = isAuto
      ? `⏱ ${player.name} hết giờ (< 16 điểm) — tự rút 1 lá (${player.hand.length} lá).`
      : `${player.name} rút thêm 1 lá (${player.hand.length} lá).`;

    if (nextEval.isBust || nextEval.isNguLinh || player.hand.length >= XIDACH_MAX_CARDS) {
      // Mask Bust / Ngũ Linh as DONE until Nhà Cái checks!
      this.xiDachSeats.get(player.id)!.status = 'DONE';
      this.advanceXiDachTurn(actorIndex);
      return { ok: true };
    }

    this.startTurnTimer();
    this.emitState();
    return { ok: true };
  }

  xiDachStand(playerId: string, isAuto = false): ActionAck {
    if (this.gameType !== 'XI_DACH') {
      return { ok: false, error: 'Chỉ áp dụng cho chế độ Xì Dách.' };
    }
    if (this.phase !== 'PLAYING' || this.xiDachStage !== 'PLAYERS_TURN') {
      return { ok: false, error: 'Không phải lượt Nhà Con dằn bài.' };
    }
    if (this.currentTurnPlayerId !== playerId) {
      return { ok: false, error: 'Chưa tới lượt của bạn.' };
    }

    const actorIndex = this.players.findIndex((p) => p.id === playerId);
    if (actorIndex === -1) {
      return { ok: false, error: 'Người chơi không ở trong phòng.' };
    }
    const player = this.players[actorIndex]!;
    if (player.id === this.dealerId || player.isSpectating) {
      return { ok: false, error: 'Chỉ Nhà Con mới có thể bấm Dằn.' };
    }

    const ev = evaluateXiDachHand(player.hand);
    if (!ev.canPlayerStand) {
      return { ok: false, error: 'Bạn cần đạt ít nhất 16 điểm mới được Dằn.' };
    }

    this.specialEvent = null;
    this.xiDachSeats.get(player.id)!.status = 'DONE';
    this.lastAction = isAuto
      ? `⏱ ${player.name} hết giờ — tự động Dằn (${player.hand.length} lá).`
      : `${player.name} đã Dằn (${player.hand.length} lá).`;

    this.advanceXiDachTurn(actorIndex);
    return { ok: true };
  }

  xiDachRevealPlayer(requesterId: string, targetPlayerId: string): ActionAck {
    if (this.gameType !== 'XI_DACH') {
      return { ok: false, error: 'Chỉ áp dụng cho chế độ Xì Dách.' };
    }
    if (this.phase !== 'PLAYING' || this.xiDachStage !== 'DEALER_TURN') {
      return { ok: false, error: 'Chưa tới lượt Nhà Cái xét bài.' };
    }
    if (requesterId !== this.dealerId) {
      return { ok: false, error: 'Chỉ Nhà Cái mới có thể xét bài.' };
    }

    const dealer = this.ensureValidDealer();
    const dealerEval = evaluateXiDachHand(dealer.hand);
    if (!dealerEval.canDealerCheck) {
      return { ok: false, error: 'Nhà Cái cần đạt tối thiểu 15 điểm mới được xét bài.' };
    }

    const target = this.findPlayerById(targetPlayerId);
    if (!target || target.isSpectating || target.id === dealer.id) {
      return { ok: false, error: 'Không thể xét người chơi này.' };
    }
    const seat = this.xiDachSeats.get(target.id);
    if (!seat || seat.status === 'REVEALED') {
      return { ok: false, error: 'Bài của người chơi này đã được xét.' };
    }

    this.settleSingleXiDachPlayer(target, dealer);
    const targetEval = evaluateXiDachHand(target.hand);
    if (targetEval.isNguLinh) {
      this.specialEvent = this.createSpecialEvent(
        'NGU_LINH',
        'NGŨ LINH!',
        `${target.name} mở bài Ngũ Linh (${targetEval.score} điểm)!`,
      );
    } else if (targetEval.isNatural) {
      const bannerType: SpecialBannerType =
        targetEval.category === 'XI_BANG' ? 'XI_BANG' : 'XI_DACH';
      this.specialEvent = this.createSpecialEvent(
        bannerType,
        targetEval.category === 'XI_BANG' ? 'XÌ BÀNG!' : 'XÌ DÁCH!',
        `${target.name} mở ${XIDACH_CATEGORY_LABELS[targetEval.category]}!`,
      );
    } else {
      this.specialEvent = null;
    }

    this.lastAction = `Nhà Cái ${dealer.name} xét bài ${target.name}: ${seat.outcomeReason ?? ''}.`;

    if (!this.hasUnrevealedXiDachPlayers()) {
      this.concludeXiDachRound();
      return { ok: true };
    }

    this.startTurnTimer();
    this.emitState();
    return { ok: true };
  }

  xiDachRevealAll(requesterId: string, isAuto = false): ActionAck {
    if (this.gameType !== 'XI_DACH') {
      return { ok: false, error: 'Chỉ áp dụng cho chế độ Xì Dách.' };
    }
    if (this.phase !== 'PLAYING' || this.xiDachStage !== 'DEALER_TURN') {
      return { ok: false, error: 'Chưa tới lượt Nhà Cái xét bài.' };
    }
    if (requesterId !== this.dealerId) {
      return { ok: false, error: 'Chỉ Nhà Cái mới có thể xét tất cả.' };
    }

    const dealer = this.ensureValidDealer();
    const dealerEval = evaluateXiDachHand(dealer.hand);
    if (!dealerEval.canDealerCheck) {
      return { ok: false, error: 'Nhà Cái cần đạt tối thiểu 15 điểm mới được xét tất cả.' };
    }

    this.specialEvent = null;
    for (const player of this.players) {
      if (player.isSpectating || player.id === dealer.id) continue;
      const seat = this.xiDachSeats.get(player.id);
      if (seat && seat.status !== 'REVEALED') {
        this.settleSingleXiDachPlayer(player, dealer);
        const targetEval = evaluateXiDachHand(player.hand);
        if (targetEval.isNguLinh && !this.specialEvent) {
          this.specialEvent = this.createSpecialEvent(
            'NGU_LINH',
            'NGŨ LINH!',
            `${player.name} mở bài Ngũ Linh (${targetEval.score} điểm)!`,
          );
        }
      }
    }

    this.concludeXiDachRound(
      isAuto
        ? `⏱ Nhà Cái ${dealer.name} hết giờ — tự động xét tất cả bài!`
        : `Nhà Cái ${dealer.name} xét tất cả — chốt kết quả ván ${this.roundNumber}!`,
    );
    return { ok: true };
  }

  private handleXiDachTurnTimeout(player: ServerPlayer): void {
    const ev = evaluateXiDachHand(player.hand);
    if (this.xiDachStage === 'PLAYERS_TURN') {
      if (ev.isNatural) {
        this.xiDachClaimNatural(player.id, true);
      } else if (!ev.canPlayerStand && player.hand.length < XIDACH_MAX_CARDS && !ev.isBust) {
        this.xiDachDraw(player.id, true);
      } else {
        this.xiDachStand(player.id, true);
      }
      return;
    }

    if (this.xiDachStage === 'DEALER_TURN') {
      if (!ev.canDealerCheck && player.hand.length < XIDACH_MAX_CARDS && !ev.isBust) {
        this.xiDachDraw(player.id, true);
      } else {
        this.xiDachRevealAll(player.id, true);
      }
    }
  }

  // --- Turn timer (25s countdown) ---

  private startTurnTimer(): void {
    this.clearTurnTimer();
    if (this.phase !== 'PLAYING' || !this.currentTurnPlayerId) {
      return;
    }
    this.turnDeadline = Date.now() + this.turnDurationMs;
    this.turnTimer = setTimeout(() => {
      this.handleTurnTimeout();
    }, this.turnDurationMs);
  }

  private clearTurnTimer(): void {
    if (this.turnTimer) {
      clearTimeout(this.turnTimer);
      this.turnTimer = null;
    }
    this.turnDeadline = null;
  }

  handleTurnTimeout(): void {
    if (this.phase !== 'PLAYING' || !this.currentTurnPlayerId) {
      return;
    }
    const player = this.findPlayerById(this.currentTurnPlayerId);
    if (!player) {
      return;
    }

    if (this.gameType === 'XI_DACH') {
      this.handleXiDachTurnTimeout(player);
      return;
    }

    if (this.lastCombo === null) {
      // Opening new trick -> auto-play smallest card (or mustIncludeCard on round 1 opening)
      const autoCard = this.mustIncludeCard ?? player.hand[0];
      if (autoCard !== undefined) {
        this.playCards(player.id, [autoCard], true);
      }
    } else {
      // Mid-trick -> auto-pass
      this.passTurn(player.id, true);
    }
  }

  // --- State Masking (per-player sanitized view) ---

  getStateForPlayer(playerId: string): RoomStatePayload {
    const viewer = this.findPlayerById(playerId);
    const activeRoundCount =
      this.players.filter((p) => !p.isSpectating).length || this.players.length;

    const publicPlayers: PublicPlayerView[] = this.players.map((p) => ({
      id: p.id,
      name: p.name,
      seatIndex: p.seatIndex,
      cardCount: p.hand.length,
      passed: p.passed,
      ready: p.ready,
      connected: p.connected,
      isHost: p.id === this.hostId,
      isSpectating: p.isSpectating,
      micOn: p.micOn,
      points: p.points,
      finishedRank: p.finishedRank,
      rankLabel:
        p.finishedRank !== null ? getRankLabel(p.finishedRank, activeRoundCount) : null,
    }));

    const lastPlayedByName = this.lastPlayedBy
      ? this.findPlayerById(this.lastPlayedBy)?.name ?? null
      : null;

    let xiDachState: XiDachTableState | null = null;
    if (this.gameType === 'XI_DACH') {
      const seatsRecord: Record<string, XiDachSeatView> = {};
      for (const p of this.players) {
        const seat = this.xiDachSeats.get(p.id);
        const isDealer = p.id === this.dealerId;
        const status: XiDachSeatStatus = seat?.status ?? 'WAITING';
        // STRICT STATE MASKING: only reveal cards/scores when REVEALED or FINISHED
        const revealPublicly =
          !p.isSpectating &&
          p.hand.length > 0 &&
          (this.phase === 'FINISHED' || status === 'REVEALED');

        seatsRecord[p.id] = {
          playerId: p.id,
          isDealer,
          status,
          revealedCards: revealPublicly ? [...p.hand] : null,
          revealedEval: revealPublicly ? evaluateXiDachHand(p.hand) : null,
          outcome: revealPublicly ? (seat?.outcome ?? null) : null,
          scoreDelta: revealPublicly ? (seat?.scoreDelta ?? null) : null,
          outcomeReason: revealPublicly ? (seat?.outcomeReason ?? null) : null,
        };
      }

      xiDachState = {
        dealerId: this.dealerId,
        stage: this.xiDachStage,
        deckRemaining: this.xiDachDeck.length,
        myEval:
          viewer && !viewer.isSpectating && viewer.hand.length > 0
            ? evaluateXiDachHand(viewer.hand)
            : null,
        seats: seatsRecord,
      };
    }

    return {
      roomCode: this.roomCode,
      gameType: this.gameType,
      phase: this.phase,
      roundNumber: this.roundNumber,
      myPlayerId: playerId,
      // STRICT STATE MASKING: only this player's own real cards are ever included
      myHand: viewer ? [...viewer.hand] : [],
      players: publicPlayers,
      currentTurnPlayerId: this.currentTurnPlayerId,
      mustIncludeCard: this.mustIncludeCard,
      lastCombo: this.lastCombo,
      lastPlayedBy: this.lastPlayedBy,
      lastPlayedByName,
      turnDeadline: this.turnDeadline,
      turnDurationMs: this.turnDurationMs,
      serverNow: Date.now(),
      lastAction: this.lastAction,
      chopNotice: this.chopNotice,
      specialEvent: this.specialEvent,
      instantWin: this.instantWin,
      roundResults: this.phase === 'FINISHED' ? this.roundResults : null,
      xiDach: xiDachState,
    };
  }

  // --- Internal cleanup helpers ---

  private findFreeSeat(): number {
    const used = new Set(this.players.map((p) => p.seatIndex));
    for (let seat = 0; seat < MAX_PLAYERS; seat++) {
      if (!used.has(seat)) return seat;
    }
    return this.players.length;
  }

  private removePlayerImmediate(playerId: string): void {
    const idx = this.players.findIndex((p) => p.id === playerId);
    if (idx === -1) return;

    const [removed] = this.players.splice(idx, 1);
    if (removed?.disconnectTimer) {
      clearTimeout(removed.disconnectTimer);
    }

    if (this.players.length === 0) {
      this.destroy();
      this.onRoomEmpty(this.roomCode);
      return;
    }

    this.reassignHostIfNeeded();
    if (removed) {
      this.lastAction = `${removed.name} đã rời phòng.`;
    }
    this.emitState();
  }

  private reassignHostIfNeeded(): void {
    if (!this.hostId || !this.players.some((p) => p.id === this.hostId)) {
      const nextHost = this.players.find((p) => p.connected) ?? this.players[0];
      if (nextHost) {
        this.hostId = nextHost.id;
        nextHost.ready = true;
      } else {
        this.hostId = null;
      }
    }
    if (
      this.gameType === 'XI_DACH' &&
      (!this.dealerId || !this.players.some((p) => p.id === this.dealerId))
    ) {
      this.dealerId = this.hostId;
    }
  }

  private checkAllDisconnected(): void {
    const anyConnected = this.players.some((p) => p.connected);
    if (!anyConnected) {
      this.clearEmptyRoomTimer();
      // Keep empty room alive for at least disconnectGraceMs (5 min) so mobile users can reconnect
      this.emptyRoomTimer = setTimeout(() => {
        if (!this.players.some((p) => p.connected)) {
          this.destroy();
          this.onRoomEmpty(this.roomCode);
        }
      }, Math.max(this.disconnectGraceMs, DEFAULT_DISCONNECT_GRACE_MS));
    }
  }

  private clearEmptyRoomTimer(): void {
    if (this.emptyRoomTimer) {
      clearTimeout(this.emptyRoomTimer);
      this.emptyRoomTimer = null;
    }
  }

  private createSpecialEvent(
    type: SpecialBannerType,
    title: string,
    subtitle: string,
  ): SpecialEventBanner {
    return {
      id: crypto.randomUUID(),
      type,
      title,
      subtitle,
      timestamp: Date.now(),
    };
  }

  private emitState(): void {
    this.onStateChange(this);
  }

  destroy(): void {
    this.clearTurnTimer();
    this.clearEmptyRoomTimer();
    for (const p of this.players) {
      if (p.disconnectTimer) {
        clearTimeout(p.disconnectTimer);
        p.disconnectTimer = null;
      }
    }
  }
}
