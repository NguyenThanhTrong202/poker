import http from 'node:http';
import cors from 'cors';
import express from 'express';
import { Server } from 'socket.io';
import {
  type ChatMessage,
  type ClientToServerEvents,
  type ServerToClientEvents,
  DECK_SIZE,
  HAND_SIZE,
} from '@tienlen/shared';
import { type GameRoom } from './gameRoom.js';
import { RoomManager } from './roomManager.js';

const PORT = Number(process.env.PORT) || 3001;

function parseAllowedOrigins(raw?: string): Set<string> {
  const list = (raw || 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter((origin) => origin.length > 0 && origin !== '*');

  if (list.length === 0) {
    return new Set(['http://localhost:5173']);
  }
  return new Set(list);
}

const allowedOrigins = parseAllowedOrigins(process.env.CLIENT_ORIGIN);

const corsOriginValidator: cors.CorsOptions['origin'] = (origin, callback) => {
  // Allow non-browser / healthcheck requests with no Origin header
  if (!origin) {
    callback(null, true);
    return;
  }
  const normalized = origin.replace(/\/+$/, '');
  if (allowedOrigins.has(normalized)) {
    callback(null, true);
    return;
  }
  callback(new Error(`Origin not allowed by CORS: ${origin}`));
};

const app = express();
app.use(
  cors({
    origin: corsOriginValidator,
    methods: ['GET', 'POST'],
    credentials: true,
  }),
);
app.use(express.json());

const httpServer = http.createServer(app);
const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer, {
  pingInterval: 15_000,
  pingTimeout: 45_000,
  cors: {
    origin: corsOriginValidator,
    methods: ['GET', 'POST'],
    credentials: true,
  },
});

/**
 * State Masking broadcaster:
 * Sends each connected player ONLY their own sanitized view (`myHand` for them, `cardCount` for others).
 */
function broadcastMaskedRoomState(room: GameRoom): void {
  for (const player of room.players) {
    if (player.connected && player.socketId) {
      io.to(player.socketId).emit('room:state', room.getStateForPlayer(player.id));
    }
  }
}

function broadcastChatMessage(room: GameRoom, message: ChatMessage): void {
  for (const player of room.players) {
    if (player.connected && player.socketId) {
      io.to(player.socketId).emit('chat:message', message);
    }
  }
}

function broadcastPeerLeft(room: GameRoom, leftPlayerId: string): void {
  for (const player of room.players) {
    if (player.id !== leftPlayerId && player.connected && player.socketId) {
      io.to(player.socketId).emit('rtc:peer-left', { playerId: leftPlayerId });
    }
  }
}

const roomManager = new RoomManager({
  onRoomStateChange: broadcastMaskedRoomState,
  onChatMessage: broadcastChatMessage,
  onPeerLeft: broadcastPeerLeft,
});

app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    game: 'tien-len-mien-nam',
    deckSize: DECK_SIZE,
    handSize: HAND_SIZE,
    activeRooms: roomManager.getRoomCount(),
  });
});

io.on('connection', (socket) => {
  console.log(`[socket] connected: ${socket.id}`);

  socket.on('ping', (callback) => {
    callback?.({ serverTime: Date.now() });
  });

  socket.on('room:create', (payload, callback) => {
    const res = roomManager.createRoom(
      payload?.playerName ?? '',
      socket.id,
      payload?.playerToken,
      payload?.gameType,
    );
    callback?.(res);
  });

  socket.on('room:join', (payload, callback) => {
    const res = roomManager.joinRoom(
      payload?.roomCode ?? '',
      payload?.playerName ?? '',
      socket.id,
      payload?.playerToken,
    );
    callback?.(res);
  });

  socket.on('room:reconnect', (payload, callback) => {
    const res = roomManager.reconnectRoom(
      payload?.roomCode ?? '',
      payload?.playerToken ?? '',
      socket.id,
    );
    callback?.(res);
  });

  socket.on('room:leave', (callback) => {
    const res = roomManager.leaveRoom(socket.id);
    callback?.(res);
  });

  socket.on('room:toggleReady', (callback) => {
    const session = roomManager.getSessionForSocket(socket.id);
    if (!session) {
      callback?.({ ok: false, error: 'Bạn chưa ở trong phòng nào.' });
      return;
    }
    callback?.(session.room.toggleReady(session.playerId));
  });

  socket.on('room:startGame', (callback) => {
    const session = roomManager.getSessionForSocket(socket.id);
    if (!session) {
      callback?.({ ok: false, error: 'Bạn chưa ở trong phòng nào.' });
      return;
    }
    callback?.(session.room.startGame(session.playerId));
  });

  socket.on('room:newGame', (callback) => {
    const session = roomManager.getSessionForSocket(socket.id);
    if (!session) {
      callback?.({ ok: false, error: 'Bạn chưa ở trong phòng nào.' });
      return;
    }
    callback?.(session.room.newGame(session.playerId));
  });

  socket.on('game:playCards', (payload, callback) => {
    const session = roomManager.getSessionForSocket(socket.id);
    if (!session) {
      callback?.({ ok: false, error: 'Bạn chưa ở trong phòng nào.' });
      return;
    }
    callback?.(session.room.playCards(session.playerId, payload?.cards ?? []));
  });

  socket.on('game:pass', (callback) => {
    const session = roomManager.getSessionForSocket(socket.id);
    if (!session) {
      callback?.({ ok: false, error: 'Bạn chưa ở trong phòng nào.' });
      return;
    }
    callback?.(session.room.passTurn(session.playerId));
  });

  // --- Xì Dách (Vietnamese Blackjack) ---

  socket.on('xidach:draw', (callback) => {
    const session = roomManager.getSessionForSocket(socket.id);
    if (!session) {
      callback?.({ ok: false, error: 'Bạn chưa ở trong phòng nào.' });
      return;
    }
    callback?.(session.room.xiDachDraw(session.playerId));
  });

  socket.on('xidach:stand', (callback) => {
    const session = roomManager.getSessionForSocket(socket.id);
    if (!session) {
      callback?.({ ok: false, error: 'Bạn chưa ở trong phòng nào.' });
      return;
    }
    callback?.(session.room.xiDachStand(session.playerId));
  });

  socket.on('xidach:claimNatural', (callback) => {
    const session = roomManager.getSessionForSocket(socket.id);
    if (!session) {
      callback?.({ ok: false, error: 'Bạn chưa ở trong phòng nào.' });
      return;
    }
    callback?.(session.room.xiDachClaimNatural(session.playerId));
  });

  socket.on('xidach:revealPlayer', (payload, callback) => {
    const session = roomManager.getSessionForSocket(socket.id);
    if (!session) {
      callback?.({ ok: false, error: 'Bạn chưa ở trong phòng nào.' });
      return;
    }
    callback?.(session.room.xiDachRevealPlayer(session.playerId, payload?.targetPlayerId ?? ''));
  });

  socket.on('xidach:revealAll', (callback) => {
    const session = roomManager.getSessionForSocket(socket.id);
    if (!session) {
      callback?.({ ok: false, error: 'Bạn chưa ở trong phòng nào.' });
      return;
    }
    callback?.(session.room.xiDachRevealAll(session.playerId));
  });

  socket.on('xidach:setDealer', (payload, callback) => {
    const session = roomManager.getSessionForSocket(socket.id);
    if (!session) {
      callback?.({ ok: false, error: 'Bạn chưa ở trong phòng nào.' });
      return;
    }
    callback?.(session.room.setXiDachDealer(session.playerId, payload?.targetPlayerId ?? ''));
  });

  // --- Realtime Chat ---

  socket.on('chat:send', (payload, callback) => {
    const session = roomManager.getSessionForSocket(socket.id);
    if (!session) {
      callback?.({ ok: false, error: 'Bạn chưa ở trong phòng nào.' });
      return;
    }
    callback?.(session.room.sendChatMessage(session.playerId, payload?.text ?? ''));
  });

  // --- WebRTC Mesh P2P Signaling ---

  socket.on('rtc:offer', (payload) => {
    if (!payload?.targetPlayerId || !payload?.sdp) return;
    const route = roomManager.resolveSignalTarget(socket.id, payload.targetPlayerId);
    if (!route) return;
    io.to(route.targetSocketId).emit('rtc:offer', {
      fromPlayerId: route.fromPlayerId,
      sdp: payload.sdp,
    });
  });

  socket.on('rtc:answer', (payload) => {
    if (!payload?.targetPlayerId || !payload?.sdp) return;
    const route = roomManager.resolveSignalTarget(socket.id, payload.targetPlayerId);
    if (!route) return;
    io.to(route.targetSocketId).emit('rtc:answer', {
      fromPlayerId: route.fromPlayerId,
      sdp: payload.sdp,
    });
  });

  socket.on('rtc:ice-candidate', (payload) => {
    if (!payload?.targetPlayerId || !payload?.candidate) return;
    const route = roomManager.resolveSignalTarget(socket.id, payload.targetPlayerId);
    if (!route) return;
    io.to(route.targetSocketId).emit('rtc:ice-candidate', {
      fromPlayerId: route.fromPlayerId,
      candidate: payload.candidate,
    });
  });

  socket.on('rtc:mic-state', (payload) => {
    const session = roomManager.getSessionForSocket(socket.id);
    if (!session) return;
    session.room.setMicState(session.playerId, Boolean(payload?.micOn));
  });

  socket.on('disconnect', (reason) => {
    console.log(`[socket] disconnected: ${socket.id} (${reason})`);
    roomManager.handleDisconnect(socket.id);
  });
});

httpServer.listen(PORT, () => {
  console.log(`[server] Tiến Lên Miền Nam listening on http://localhost:${PORT}`);
});
