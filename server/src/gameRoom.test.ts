import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  RANK_2,
  RANK_3,
  RANK_4,
  RANK_5,
  RANK_6,
  RANK_7,
  RANK_8,
  SUIT_CLUBS,
  SUIT_DIAMONDS,
  SUIT_HEARTS,
  SUIT_SPADES,
  makeCard,
} from '@tienlen/shared';
import { RoomManager } from './roomManager';

const c = makeCard;

function createSeededRng(initialSeed = 12345): () => number {
  let seed = initialSeed;
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

describe('Server RoomManager & GameRoom', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('creates 4-char uppercase room code, joins up to 4 players, enforces ready and host start', () => {
    const manager = new RoomManager({
      onRoomStateChange: () => {},
      rng: createSeededRng(7),
    });

    const created = manager.createRoom('An', 'sock-1');
    expect(created.ok).toBe(true);
    const code = created.data!.roomCode;
    expect(code).toMatch(/^[A-Z0-9]{4}$/);

    const room = manager.getRoom(code)!;

    // Cannot start with only 1 player
    expect(room.startGame(created.data!.playerId).ok).toBe(false);

    const p2 = manager.joinRoom(code.toLowerCase(), 'Bình', 'sock-2');
    expect(p2.ok).toBe(true);

    // Non-host cannot start
    expect(room.startGame(p2.data!.playerId).ok).toBe(false);
    // Host cannot start while Bình is not ready
    expect(room.startGame(created.data!.playerId).ok).toBe(false);

    expect(room.toggleReady(p2.data!.playerId).ok).toBe(true);

    const p3 = manager.joinRoom(code, 'Chi', 'sock-3');
    const p4 = manager.joinRoom(code, 'Dũng', 'sock-4');
    expect(p3.ok).toBe(true);
    expect(p4.ok).toBe(true);
    // 5th player rejected
    expect(manager.joinRoom(code, 'Em', 'sock-5').ok).toBe(false);

    room.toggleReady(p3.data!.playerId);
    room.toggleReady(p4.data!.playerId);

    expect(room.startGame(created.data!.playerId).ok).toBe(true);
    expect(room.phase).toBe('PLAYING');
    room.destroy();
  });

  it('enforces strict State Masking (each socket receives only its own real hand)', () => {
    const manager = new RoomManager({
      onRoomStateChange: () => {},
      rng: createSeededRng(101),
    });

    const p1 = manager.createRoom('An', 'sock-1').data!;
    const p2 = manager.joinRoom(p1.roomCode, 'Bình', 'sock-2').data!;
    const room = manager.getRoom(p1.roomCode)!;

    room.toggleReady(p2.playerId);
    room.startGame(p1.playerId);

    const stateForP1 = room.getStateForPlayer(p1.playerId);
    const stateForP2 = room.getStateForPlayer(p2.playerId);

    expect(stateForP1.myHand).toHaveLength(13);
    expect(stateForP2.myHand).toHaveLength(13);

    // Hands are completely disjoint
    const p1Set = new Set(stateForP1.myHand);
    for (const card of stateForP2.myHand) {
      expect(p1Set.has(card)).toBe(false);
    }

    // Public players array only exposes cardCount, never opponent hand arrays
    for (const view of stateForP1.players) {
      expect(view.cardCount).toBe(13);
      expect('hand' in view).toBe(false);
    }
    expect(stateForP1.roundResults).toBeNull();
    room.destroy();
  });

  it('requires 3♠ holder to go first and include 3♠ on round 1 opening move', () => {
    const manager = new RoomManager({
      onRoomStateChange: () => {},
      rng: createSeededRng(2025),
    });

    const p1 = manager.createRoom('An', 'sock-1').data!;
    const p2 = manager.joinRoom(p1.roomCode, 'Bình', 'sock-2').data!;
    const p3 = manager.joinRoom(p1.roomCode, 'Chi', 'sock-3').data!;
    const p4 = manager.joinRoom(p1.roomCode, 'Dũng', 'sock-4').data!;
    const room = manager.getRoom(p1.roomCode)!;

    room.toggleReady(p2.playerId);
    room.toggleReady(p3.playerId);
    room.toggleReady(p4.playerId);
    room.startGame(p1.playerId);

    const threeSpades = c(RANK_3, SUIT_SPADES);
    const holder = room.players.find((p) => p.hand.includes(threeSpades))!;
    expect(holder).toBeDefined();
    expect(room.currentTurnPlayerId).toBe(holder.id);
    expect(room.mustIncludeCard).toBe(threeSpades);

    // Cannot pass on opening turn
    expect(room.passTurn(holder.id).ok).toBe(false);

    // Cannot play a card that does NOT include 3♠
    const otherCard = holder.hand.find((card) => card !== threeSpades)!;
    expect(room.playCards(holder.id, [otherCard]).ok).toBe(false);

    // Playing 3♠ succeeds and clears mustIncludeCard
    expect(room.playCards(holder.id, [threeSpades]).ok).toBe(true);
    expect(room.mustIncludeCard).toBeNull();
    expect(room.currentTurnPlayerId).not.toBe(holder.id);
    room.destroy();
  });

  it('handles 25s turn timeout: auto-plays smallest card on opening trick and auto-passes mid-trick', () => {
    vi.useFakeTimers();
    const manager = new RoomManager({
      onRoomStateChange: () => {},
      turnDurationMs: 25_000,
      rng: createSeededRng(42),
    });

    const p1 = manager.createRoom('An', 'sock-1').data!;
    const p2 = manager.joinRoom(p1.roomCode, 'Bình', 'sock-2').data!;
    const room = manager.getRoom(p1.roomCode)!;
    room.toggleReady(p2.playerId);
    room.startGame(p1.playerId);

    const starterId = room.currentTurnPlayerId!;
    const starter = room.findPlayerById(starterId)!;
    const expectedSmallest = room.mustIncludeCard ?? starter.hand[0]!;

    // Advance 25s -> auto-plays smallest card
    vi.advanceTimersByTime(25_000);
    expect(room.lastCombo?.cards).toEqual([expectedSmallest]);
    expect(room.lastPlayedBy).toBe(starterId);

    const responderId = room.currentTurnPlayerId!;
    expect(responderId).not.toBe(starterId);

    // Advance another 25s -> responder auto-passes -> starter wins trick and opens new round
    vi.advanceTimersByTime(25_000);
    expect(room.lastCombo).toBeNull();
    expect(room.currentTurnPlayerId).toBe(starterId);
    room.destroy();
  });

  it('preserves seat and hand on disconnect and restores session via playerToken reconnect', () => {
    const manager = new RoomManager({
      onRoomStateChange: () => {},
      rng: createSeededRng(99),
    });

    const p1 = manager.createRoom('An', 'sock-1').data!;
    const p2 = manager.joinRoom(p1.roomCode, 'Bình', 'sock-2').data!;
    const room = manager.getRoom(p1.roomCode)!;
    room.toggleReady(p2.playerId);
    room.startGame(p1.playerId);

    const originalHand = [...room.findPlayerById(p2.playerId)!.hand];
    const originalSeat = room.findPlayerById(p2.playerId)!.seatIndex;

    // Simulate F5 disconnect
    manager.handleDisconnect('sock-2');
    expect(room.findPlayerById(p2.playerId)!.connected).toBe(false);
    expect(room.findPlayerById(p2.playerId)!.hand).toEqual(originalHand);

    // Reconnect with new socket and saved playerToken
    const reconnected = manager.reconnectRoom(p1.roomCode, p2.playerToken, 'sock-2-new');
    expect(reconnected.ok).toBe(true);
    expect(reconnected.data?.playerId).toBe(p2.playerId);

    const restored = room.findPlayerById(p2.playerId)!;
    expect(restored.connected).toBe(true);
    expect(restored.socketId).toBe('sock-2-new');
    expect(restored.seatIndex).toBe(originalSeat);
    expect(restored.hand).toEqual(originalHand);

    // Late disconnect from old socket must not clobber new socket
    room.handleDisconnect('sock-2');
    expect(restored.connected).toBe(true);
    expect(restored.socketId).toBe('sock-2-new');
    room.destroy();
  });

  it('allows out-of-round 4 đôi thông chop, records rankings/penalties, and lets winner lead round 2', () => {
    const manager = new RoomManager({
      onRoomStateChange: () => {},
      rng: createSeededRng(77),
    });

    const p1 = manager.createRoom('An', 'sock-1').data!;
    const p2 = manager.joinRoom(p1.roomCode, 'Bình', 'sock-2').data!;
    const p3 = manager.joinRoom(p1.roomCode, 'Chi', 'sock-3').data!;
    const room = manager.getRoom(p1.roomCode)!;
    room.toggleReady(p2.playerId);
    room.toggleReady(p3.playerId);
    room.startGame(p1.playerId);

    // Inject controlled hands to test out-of-round chop + thối 2 + cóng + round 2 winner first
    const pl1 = room.findPlayerById(p1.playerId)!;
    const pl2 = room.findPlayerById(p2.playerId)!;
    const pl3 = room.findPlayerById(p3.playerId)!;

    pl1.hand = [c(RANK_3, SUIT_SPADES), c(RANK_2, SUIT_HEARTS)];
    pl2.hand = [
      c(RANK_3, SUIT_CLUBS),
      c(RANK_3, SUIT_DIAMONDS),
      c(RANK_4, SUIT_SPADES),
      c(RANK_4, SUIT_CLUBS),
      c(RANK_5, SUIT_SPADES),
      c(RANK_5, SUIT_CLUBS),
      c(RANK_6, SUIT_SPADES),
      c(RANK_6, SUIT_CLUBS),
    ];
    // pl3 has 13 cards including 2♠ to test Cóng + Thối heo đen
    pl3.hand = [
      c(RANK_3, SUIT_HEARTS),
      c(RANK_4, SUIT_DIAMONDS),
      c(RANK_4, SUIT_HEARTS),
      c(RANK_5, SUIT_DIAMONDS),
      c(RANK_5, SUIT_HEARTS),
      c(RANK_6, SUIT_DIAMONDS),
      c(RANK_6, SUIT_HEARTS),
      c(RANK_7, SUIT_SPADES),
      c(RANK_7, SUIT_CLUBS),
      c(RANK_8, SUIT_SPADES),
      c(RANK_8, SUIT_CLUBS),
      c(RANK_8, SUIT_DIAMONDS),
      c(RANK_2, SUIT_SPADES),
    ];
    room.currentTurnPlayerId = pl1.id;
    room.mustIncludeCard = c(RANK_3, SUIT_SPADES);
    room.lastCombo = null;
    room.lastPlayedBy = null;

    // pl1 plays 3♠ -> turn moves to pl2
    expect(room.playCards(pl1.id, [c(RANK_3, SUIT_SPADES)]).ok).toBe(true);
    // pl2 passes -> turn moves to pl3
    expect(room.passTurn(pl2.id).ok).toBe(true);
    // pl3 passes -> trick resets to pl1
    expect(room.passTurn(pl3.id).ok).toBe(true);
    expect(room.currentTurnPlayerId).toBe(pl1.id);

    // pl1 plays 2♥ -> pl1 finishes 1st (Nhất)! Turn goes to pl2
    expect(room.playCards(pl1.id, [c(RANK_2, SUIT_HEARTS)]).ok).toBe(true);
    expect(pl1.finishedRank).toBe(1);
    expect(room.phase).toBe('PLAYING');

    // pl2 passes -> turn goes to pl3; now pl2 is OUT OF ROUND!
    expect(room.passTurn(pl2.id).ok).toBe(true);
    expect(room.currentTurnPlayerId).toBe(pl3.id);

    // pl2 chops pl1's 2♥ OUT OF ROUND using 4 đôi thông (emptying pl2's hand -> Nhì, round ends!)
    const fourPairs = [...pl2.hand];
    expect(room.playCards(pl2.id, fourPairs).ok).toBe(true);
    expect(room.phase).toBe('FINISHED');

    expect(room.roundResults).toHaveLength(3);
    expect(room.roundResults![0]!.playerId).toBe(pl1.id);
    expect(room.roundResults![0]!.rankLabel).toBe('Nhất');
    expect(room.roundResults![1]!.playerId).toBe(pl2.id);
    expect(room.roundResults![1]!.rankLabel).toBe('Nhì');
    expect(room.roundResults![2]!.playerId).toBe(pl3.id);
    expect(room.roundResults![2]!.rankLabel).toBe('Bét');
    expect(room.roundResults![2]!.penalties.cong).toBe(true);
    expect(room.roundResults![2]!.penalties.blackTwos).toEqual([c(RANK_2, SUIT_SPADES)]);

    // Start Round 2 -> previous winner (pl1) goes first freely with mustIncludeCard = null
    expect(room.newGame(p1.playerId).ok).toBe(true);
    expect(room.roundNumber).toBe(2);
    if (room.phase === 'PLAYING') {
      expect(room.currentTurnPlayerId).toBe(pl1.id);
      expect(room.mustIncludeCard).toBeNull();
    }
    room.destroy();
  });

  it('enforces chat 150-char limit and 500ms anti-spam rate limit', () => {
    const received: Array<{ senderId: string; text: string }> = [];
    const manager = new RoomManager({
      onRoomStateChange: () => {},
      onChatMessage: (_room, msg) => received.push({ senderId: msg.senderId, text: msg.text }),
    });

    const p1 = manager.createRoom('An', 'sock-1').data!;
    const room = manager.getRoom(p1.roomCode)!;

    // Empty / whitespace rejected
    expect(room.sendChatMessage(p1.playerId, '   ', 1000).ok).toBe(false);
    // Over 150 chars rejected
    expect(room.sendChatMessage(p1.playerId, 'a'.repeat(151), 1000).ok).toBe(false);
    // Exactly 150 chars accepted
    expect(room.sendChatMessage(p1.playerId, 'a'.repeat(150), 1000).ok).toBe(true);
    // Rate limited within 500ms
    expect(room.sendChatMessage(p1.playerId, 'Nhanh lên!', 1499).ok).toBe(false);
    // Allowed at >= 500ms
    expect(room.sendChatMessage(p1.playerId, 'Chặt luôn!', 1500).ok).toBe(true);

    expect(received).toHaveLength(2);
    expect(received[1]).toEqual({ senderId: p1.playerId, text: 'Chặt luôn!' });
    room.destroy();
  });

  it('scopes WebRTC signaling strictly within same room and notifies rtc:peer-left on disconnect/leave', () => {
    const peerLeftEvents: Array<{ roomCode: string; playerId: string }> = [];
    const manager = new RoomManager({
      onRoomStateChange: () => {},
      onPeerLeft: (room, playerId) =>
        peerLeftEvents.push({ roomCode: room.roomCode, playerId }),
    });

    const p1 = manager.createRoom('An', 'sock-1').data!;
    const p2 = manager.joinRoom(p1.roomCode, 'Bình', 'sock-2').data!;
    const otherRoomPlayer = manager.createRoom('Khách', 'sock-9').data!;

    // Same-room signaling allowed
    expect(manager.resolveSignalTarget('sock-1', p2.playerId)).toEqual({
      fromPlayerId: p1.playerId,
      targetSocketId: 'sock-2',
    });

    // Self-targeting blocked
    expect(manager.resolveSignalTarget('sock-1', p1.playerId)).toBeNull();

    // Cross-room signaling blocked
    expect(manager.resolveSignalTarget('sock-1', otherRoomPlayer.playerId)).toBeNull();

    // Mic state defaults to false and resets on disconnect
    const room1 = manager.getRoom(p1.roomCode)!;
    expect(room1.findPlayerById(p2.playerId)!.micOn).toBe(false);
    room1.setMicState(p2.playerId, true);
    expect(room1.findPlayerById(p2.playerId)!.micOn).toBe(true);

    manager.handleDisconnect('sock-2');
    expect(room1.findPlayerById(p2.playerId)!.micOn).toBe(false);
    expect(peerLeftEvents).toContainEqual({
      roomCode: p1.roomCode,
      playerId: p2.playerId,
    });
    // Disconnected target cannot receive signaling
    expect(manager.resolveSignalTarget('sock-1', p2.playerId)).toBeNull();

    room1.destroy();
    manager.getRoom(otherRoomPlayer.roomCode)?.destroy();
  });

  it('supports a full 2-player match with CHẶT HEO! banner, Nhất/Bét ranking, and round 2 newGame', () => {
    const manager = new RoomManager({
      onRoomStateChange: () => {},
      rng: createSeededRng(555),
    });

    const p1 = manager.createRoom('An', 'sock-1').data!;
    const p2 = manager.joinRoom(p1.roomCode, 'Bình', 'sock-2').data!;
    const room = manager.getRoom(p1.roomCode)!;

    expect(room.toggleReady(p2.playerId).ok).toBe(true);
    expect(room.startGame(p1.playerId).ok).toBe(true);
    expect(room.phase).toBe('PLAYING');

    const pl1 = room.findPlayerById(p1.playerId)!;
    const pl2 = room.findPlayerById(p2.playerId)!;

    // Controlled 2-player chop scenario -> CHẶT HEO!
    pl1.hand = [c(RANK_3, SUIT_SPADES), c(RANK_2, SUIT_HEARTS)];
    pl2.hand = [
      c(RANK_4, SUIT_SPADES),
      c(RANK_4, SUIT_CLUBS),
      c(RANK_4, SUIT_DIAMONDS),
      c(RANK_4, SUIT_HEARTS),
    ];
    room.currentTurnPlayerId = pl1.id;
    room.mustIncludeCard = c(RANK_3, SUIT_SPADES);
    room.lastCombo = null;
    room.lastPlayedBy = null;

    expect(room.playCards(pl1.id, [c(RANK_3, SUIT_SPADES)]).ok).toBe(true);
    expect(room.passTurn(pl2.id).ok).toBe(true);
    expect(room.currentTurnPlayerId).toBe(pl1.id);

    // Put one extra card on pl1 so pl1 doesn't finish on 2♥ yet, letting pl2 chop 2♥!
    pl1.hand.push(c(RANK_5, SUIT_SPADES));
    expect(room.playCards(pl1.id, [c(RANK_2, SUIT_HEARTS)]).ok).toBe(true);

    // pl2 chops 2♥ with Tứ quý 4 (last 4 cards -> finishes Nhất + emits CHẶT HEO!)
    expect(room.playCards(pl2.id, [...pl2.hand]).ok).toBe(true);
    expect(room.specialEvent?.type).toBe('CHOP_TWO');
    expect(room.specialEvent?.title).toBe('CHẶT HEO!');
    expect(room.phase).toBe('FINISHED');
    expect(room.roundResults?.map((r) => `${r.playerName}:${r.rankLabel}`)).toEqual([
      'Bình:Nhất',
      'An:Bét',
    ]);

    // 2 players can immediately start Round 2 with winner (Bình) going first
    expect(room.newGame(p1.playerId).ok).toBe(true);
    expect(room.roundNumber).toBe(2);
    if (room.phase === 'PLAYING') {
      expect(room.currentTurnPlayerId).toBe(pl2.id);
      expect(room.mustIncludeCard).toBeNull();
    }
    room.destroy();
  });

  it('keeps disconnected seat, hand, and playerToken for at least 5 minutes while auto-passing timeouts', () => {
    vi.useFakeTimers();
    const manager = new RoomManager({
      onRoomStateChange: () => {},
      turnDurationMs: 25_000,
      rng: createSeededRng(321),
    });

    const p1 = manager.createRoom('An', 'sock-1').data!;
    const p2 = manager.joinRoom(p1.roomCode, 'Bình', 'sock-2').data!;
    const room = manager.getRoom(p1.roomCode)!;
    room.toggleReady(p2.playerId);
    room.startGame(p1.playerId);

    const seatBefore = room.findPlayerById(p2.playerId)!.seatIndex;

    // Simulate mobile disconnect mid-game
    manager.handleDisconnect('sock-2');
    expect(room.findPlayerById(p2.playerId)!.connected).toBe(false);

    // Wait 4 minutes and 30 seconds (less than 5 minutes); room & seat must still exist
    vi.advanceTimersByTime(4 * 60_000 + 30_000);
    expect(manager.getRoom(p1.roomCode)).toBeDefined();
    expect(room.findPlayerById(p2.playerId)).toBeDefined();

    // Reconnect after 4m30s with saved playerToken -> restored into exact same seat
    const recon = manager.reconnectRoom(p1.roomCode, p2.playerToken, 'sock-2-mobile');
    expect(recon.ok).toBe(true);
    expect(room.findPlayerById(p2.playerId)!.connected).toBe(true);
    expect(room.findPlayerById(p2.playerId)!.seatIndex).toBe(seatBefore);
    room.destroy();
  });

  it('allows players 3 and 4 to join as spectators mid-game (strict masking, skip turn), blocks player 5, and deals all 4 on newGame', () => {
    const chatLog: string[] = [];
    const manager = new RoomManager({
      onRoomStateChange: () => {},
      onChatMessage: (_room, msg) => chatLog.push(`${msg.senderName}:${msg.text}`),
      rng: createSeededRng(888),
    });

    // Start 2-player game
    const p1 = manager.createRoom('An', 'sock-1').data!;
    const p2 = manager.joinRoom(p1.roomCode, 'Bình', 'sock-2').data!;
    const room = manager.getRoom(p1.roomCode)!;
    room.toggleReady(p2.playerId);
    expect(room.startGame(p1.playerId).ok).toBe(true);
    expect(room.phase).toBe('PLAYING');

    // Player 3 & 4 join while PLAYING -> accepted as spectators
    const p3Res = manager.joinRoom(p1.roomCode, 'Chi', 'sock-3');
    const p4Res = manager.joinRoom(p1.roomCode, 'Dũng', 'sock-4');
    expect(p3Res.ok).toBe(true);
    expect(p4Res.ok).toBe(true);

    const p3 = p3Res.data!;
    const p4 = p4Res.data!;

    // Player 5 rejected ("Phòng đã đủ 4 người")
    const p5Res = manager.joinRoom(p1.roomCode, 'Em', 'sock-5');
    expect(p5Res.ok).toBe(false);
    expect(p5Res.error).toContain('Phòng đã đủ 4 người');

    // Strict State Masking for spectators: hand is [], opponents only show cardCount
    const specState = room.getStateForPlayer(p3.playerId);
    expect(specState.myHand).toEqual([]);
    expect(specState.players.find((p) => p.id === p3.playerId)?.isSpectating).toBe(true);
    expect(specState.players.find((p) => p.id === p4.playerId)?.isSpectating).toBe(true);
    expect(specState.players.find((p) => p.id === p1.playerId)?.cardCount).toBe(13);
    expect(specState.players.find((p) => p.id === p2.playerId)?.cardCount).toBe(13);
    for (const view of specState.players) {
      expect('hand' in view).toBe(false);
    }

    // Spectators can chat & signal WebRTC, but cannot play or pass
    expect(room.sendChatMessage(p3.playerId, 'Chặt luôn!').ok).toBe(true);
    expect(chatLog).toContain('Chi:Chặt luôn!');
    expect(manager.resolveSignalTarget('sock-3', p1.playerId)).toEqual({
      fromPlayerId: p3.playerId,
      targetSocketId: 'sock-1',
    });
    expect(room.playCards(p3.playerId, [0]).ok).toBe(false);
    expect(room.passTurn(p3.playerId).ok).toBe(false);

    // Finish the 2-player round cleanly — turns must skip spectators and rank only An & Bình
    const pl1 = room.findPlayerById(p1.playerId)!;
    const pl2 = room.findPlayerById(p2.playerId)!;
    pl1.hand = [c(RANK_3, SUIT_SPADES), c(RANK_5, SUIT_SPADES)];
    pl2.hand = [c(RANK_4, SUIT_SPADES), c(RANK_6, SUIT_SPADES)];
    room.currentTurnPlayerId = pl1.id;
    room.mustIncludeCard = c(RANK_3, SUIT_SPADES);
    room.lastCombo = null;
    room.lastPlayedBy = null;

    expect(room.playCards(pl1.id, [c(RANK_3, SUIT_SPADES)]).ok).toBe(true);
    expect(room.currentTurnPlayerId).toBe(pl2.id); // skipped Chi & Dũng
    expect(room.passTurn(pl2.id).ok).toBe(true);
    expect(room.currentTurnPlayerId).toBe(pl1.id); // trick returned to An, skipped Chi & Dũng

    // An plays last card -> round ends with only 2 ranked players (Nhất & Bét)
    expect(room.playCards(pl1.id, [c(RANK_5, SUIT_SPADES)]).ok).toBe(true);
    expect(room.phase).toBe('FINISHED');
    expect(room.roundResults).toHaveLength(2);
    expect(room.roundResults!.map((r) => `${r.playerName}:${r.rankLabel}`)).toEqual([
      'An:Nhất',
      'Bình:Bét',
    ]);

    // New game deals 13 cards to ALL 4 players and clears isSpectating
    expect(room.newGame(p1.playerId).ok).toBe(true);
    expect(room.roundNumber).toBe(2);
    for (const pl of room.players) {
      expect(pl.isSpectating).toBe(false);
      expect(pl.hand).toHaveLength(13);
    }
    room.destroy();
  });
});
