import {
  type ActionAck,
  type ChatMessage,
  type GameType,
  type RoomSessionData,
} from '@tienlen/shared';
import { GameRoom } from './gameRoom.js';

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_LENGTH = 4;

interface SocketSession {
  roomCode: string;
  playerId: string;
}

export class RoomManager {
  private readonly rooms = new Map<string, GameRoom>();
  private readonly socketToSession = new Map<string, SocketSession>();
  private readonly onRoomStateChange: (room: GameRoom) => void;
  private readonly onChatMessage?: (room: GameRoom, message: ChatMessage) => void;
  private readonly onPeerLeft?: (room: GameRoom, playerId: string) => void;
  private readonly turnDurationMs?: number;
  private readonly disconnectGraceMs?: number;
  private readonly rng?: () => number;

  constructor(options: {
    onRoomStateChange: (room: GameRoom) => void;
    onChatMessage?: (room: GameRoom, message: ChatMessage) => void;
    onPeerLeft?: (room: GameRoom, playerId: string) => void;
    turnDurationMs?: number;
    disconnectGraceMs?: number;
    rng?: () => number;
  }) {
    this.onRoomStateChange = options.onRoomStateChange;
    this.onChatMessage = options.onChatMessage;
    this.onPeerLeft = options.onPeerLeft;
    this.turnDurationMs = options.turnDurationMs;
    this.disconnectGraceMs = options.disconnectGraceMs;
    this.rng = options.rng;
  }

  getRoom(roomCode: string): GameRoom | undefined {
    return this.rooms.get(roomCode.trim().toUpperCase());
  }

  getSessionForSocket(socketId: string): { room: GameRoom; playerId: string } | null {
    const session = this.socketToSession.get(socketId);
    if (!session) return null;
    const room = this.rooms.get(session.roomCode);
    if (!room) {
      this.socketToSession.delete(socketId);
      return null;
    }
    return { room, playerId: session.playerId };
  }

  getRoomCount(): number {
    return this.rooms.size;
  }

  createRoom(
    playerName: string,
    socketId: string,
    playerToken?: string,
    gameType: GameType = 'TIEN_LEN',
  ): ActionAck<RoomSessionData> {
    this.detachSocketIfAny(socketId);

    const normalizedGameType: GameType = gameType === 'XI_DACH' ? 'XI_DACH' : 'TIEN_LEN';
    const roomCode = this.generateUniqueRoomCode();
    const room = new GameRoom({
      roomCode,
      gameType: normalizedGameType,
      onStateChange: this.onRoomStateChange,
      onRoomEmpty: (code) => this.deleteRoom(code),
      onChatMessage: this.onChatMessage,
      onPeerLeft: this.onPeerLeft,
      turnDurationMs: this.turnDurationMs,
      disconnectGraceMs: this.disconnectGraceMs,
      rng: this.rng,
    });

    this.rooms.set(roomCode, room);

    const addRes = room.addPlayer(playerName, socketId, playerToken);
    if (!addRes.ok || !addRes.data) {
      this.deleteRoom(roomCode);
      return { ok: false, error: addRes.error ?? 'Không thể tạo phòng.' };
    }

    const { player } = addRes.data;
    this.socketToSession.set(socketId, { roomCode, playerId: player.id });
    return {
      ok: true,
      data: {
        roomCode,
        playerId: player.id,
        playerToken: player.token,
      },
    };
  }

  joinRoom(
    rawRoomCode: string,
    playerName: string,
    socketId: string,
    playerToken?: string,
  ): ActionAck<RoomSessionData> {
    const roomCode = rawRoomCode.trim().toUpperCase();
    if (!roomCode) {
      return { ok: false, error: 'Vui lòng nhập mã phòng.' };
    }

    const room = this.rooms.get(roomCode);
    if (!room) {
      return { ok: false, error: `Không tìm thấy phòng "${roomCode}".` };
    }

    this.detachSocketIfAny(socketId);

    const prevPlayer = playerToken ? room.findPlayerByToken(playerToken) : undefined;
    const oldSocketId = prevPlayer?.socketId ?? null;

    const addRes = room.addPlayer(playerName, socketId, playerToken);
    if (!addRes.ok || !addRes.data) {
      return { ok: false, error: addRes.error ?? 'Không thể vào phòng.' };
    }

    if (oldSocketId && oldSocketId !== socketId) {
      this.socketToSession.delete(oldSocketId);
    }

    const { player } = addRes.data;
    this.socketToSession.set(socketId, { roomCode, playerId: player.id });
    return {
      ok: true,
      data: {
        roomCode,
        playerId: player.id,
        playerToken: player.token,
      },
    };
  }

  reconnectRoom(
    rawRoomCode: string,
    playerToken: string,
    newSocketId: string,
  ): ActionAck<RoomSessionData> {
    const roomCode = rawRoomCode.trim().toUpperCase();
    const room = this.rooms.get(roomCode);
    if (!room) {
      return { ok: false, error: `Phòng "${roomCode}" không còn tồn tại.` };
    }

    const existing = room.findPlayerByToken(playerToken);
    const oldSocketId = existing?.socketId ?? null;

    const res = room.reconnectPlayer(playerToken, newSocketId);
    if (!res.ok || !res.data) {
      return { ok: false, error: res.error ?? 'Không thể kết nối lại.' };
    }

    if (oldSocketId && oldSocketId !== newSocketId) {
      this.socketToSession.delete(oldSocketId);
    }

    this.socketToSession.set(newSocketId, { roomCode, playerId: res.data.id });
    return {
      ok: true,
      data: {
        roomCode,
        playerId: res.data.id,
        playerToken: res.data.token,
      },
    };
  }

  leaveRoom(socketId: string): ActionAck {
    const session = this.getSessionForSocket(socketId);
    if (!session) {
      return { ok: true };
    }
    this.socketToSession.delete(socketId);
    return session.room.leavePlayer(session.playerId);
  }

  handleDisconnect(socketId: string): void {
    const session = this.getSessionForSocket(socketId);
    if (!session) return;
    this.socketToSession.delete(socketId);
    session.room.handleDisconnect(socketId);
  }

  /**
   * Resolves a WebRTC signaling target strictly within the sender's own room.
   * Returns null if target is not connected or belongs to a different room.
   */
  resolveSignalTarget(
    senderSocketId: string,
    targetPlayerId: string,
  ): { fromPlayerId: string; targetSocketId: string } | null {
    const session = this.getSessionForSocket(senderSocketId);
    if (!session || !targetPlayerId || targetPlayerId === session.playerId) {
      return null;
    }
    const target = session.room.findPlayerById(targetPlayerId);
    if (!target || !target.connected || !target.socketId) {
      return null;
    }
    return {
      fromPlayerId: session.playerId,
      targetSocketId: target.socketId,
    };
  }

  private detachSocketIfAny(socketId: string): void {
    const session = this.getSessionForSocket(socketId);
    if (session) {
      this.socketToSession.delete(socketId);
      session.room.leavePlayer(session.playerId);
    }
  }

  private deleteRoom(roomCode: string): void {
    const room = this.rooms.get(roomCode);
    if (room) {
      room.destroy();
      this.rooms.delete(roomCode);
    }
  }

  private generateUniqueRoomCode(): string {
    for (let attempt = 0; attempt < 500; attempt++) {
      let code = '';
      for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
        const idx = Math.floor(Math.random() * ROOM_CODE_ALPHABET.length);
        code += ROOM_CODE_ALPHABET[idx]!;
      }
      if (!this.rooms.has(code)) {
        return code;
      }
    }
    throw new Error('Unable to generate unique room code');
  }
}
