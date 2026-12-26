import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  type CardId,
  type ChatMessage,
  type ClientToServerEvents,
  type RoomStatePayload,
  type ServerToClientEvents,
} from '@tienlen/shared';
import { GameTable } from './components/GameTable';
import { Lobby } from './components/Lobby';
import {
  clearStoredSession,
  getOrCreatePlayerToken,
  loadLastPlayerName,
  loadStoredSession,
  saveStoredSession,
} from './sessionStorage';
import { useVoiceChat } from './voice/useVoiceChat';

const CHAT_BUBBLE_DURATION_MS = 3000;
const MAX_CHAT_HISTORY = 80;

export default function App() {
  const [socketInstance, setSocketInstance] = useState<Socket<
    ServerToClientEvents,
    ClientToServerEvents
  > | null>(null);
  const socketRef = useRef<Socket<ServerToClientEvents, ClientToServerEvents> | null>(null);
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [roomState, setRoomState] = useState<RoomStatePayload | null>(null);
  const [lobbyError, setLobbyError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Realtime chat state
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatOpen, setChatOpen] = useState(false);
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [chatError, setChatError] = useState<string | null>(null);
  const [chatBubbles, setChatBubbles] = useState<Record<string, { id: string; text: string }>>({});

  const chatOpenRef = useRef(chatOpen);
  chatOpenRef.current = chatOpen;

  const myPlayerIdRef = useRef<string | null>(null);
  myPlayerIdRef.current = roomState?.myPlayerId ?? null;

  const errorTimerRef = useRef<number | null>(null);
  const chatErrorTimerRef = useRef<number | null>(null);
  const bubbleTimersRef = useRef<Map<string, number>>(new Map());

  const clearAllChatState = useCallback(() => {
    for (const timer of bubbleTimersRef.current.values()) {
      window.clearTimeout(timer);
    }
    bubbleTimersRef.current.clear();
    setChatMessages([]);
    setChatOpen(false);
    setUnreadChatCount(0);
    setChatError(null);
    setChatBubbles({});
  }, []);

  const showTemporaryActionError = useCallback((msg: string) => {
    setActionError(msg);
    if (errorTimerRef.current) {
      window.clearTimeout(errorTimerRef.current);
    }
    errorTimerRef.current = window.setTimeout(() => {
      setActionError(null);
    }, 3500);
  }, []);

  const showTemporaryChatError = useCallback((msg: string) => {
    setChatError(msg);
    if (chatErrorTimerRef.current) {
      window.clearTimeout(chatErrorTimerRef.current);
    }
    chatErrorTimerRef.current = window.setTimeout(() => {
      setChatError(null);
    }, 2500);
  }, []);

  const showChatBubbleForSender = useCallback((senderId: string, id: string, text: string) => {
    const prevTimer = bubbleTimersRef.current.get(senderId);
    if (prevTimer) {
      window.clearTimeout(prevTimer);
    }
    setChatBubbles((prev) => ({
      ...prev,
      [senderId]: { id, text },
    }));

    const timer = window.setTimeout(() => {
      bubbleTimersRef.current.delete(senderId);
      setChatBubbles((prev) => {
        if (prev[senderId]?.id !== id) return prev;
        const next = { ...prev };
        delete next[senderId];
        return next;
      });
    }, CHAT_BUBBLE_DURATION_MS);

    bubbleTimersRef.current.set(senderId, timer);
  }, []);

  useEffect(() => {
    const serverUrl = (import.meta.env.VITE_SERVER_URL ?? '').trim() || undefined;
    const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io(serverUrl, {
      autoConnect: true,
      reconnection: true,
      transports: ['websocket', 'polling'],
    });
    socketRef.current = socket;
    setSocketInstance(socket);

    const attemptReconnectIfStored = () => {
      const stored = loadStoredSession();
      if (!stored) return;
      socket.emit(
        'room:reconnect',
        { roomCode: stored.roomCode, playerToken: stored.playerToken },
        (res) => {
          if (!res.ok) {
            clearStoredSession();
            setRoomState(null);
            clearAllChatState();
            setLobbyError(res.error ?? 'Phiên chơi cũ đã hết hạn.');
          }
        },
      );
    };

    socket.on('connect', () => {
      setConnected(true);
      attemptReconnectIfStored();
    });

    socket.on('disconnect', () => {
      setConnected(false);
    });

    socket.on('room:state', (nextState) => {
      setRoomState(nextState);
      setLobbyError(null);
    });

    socket.on('room:closed', ({ reason }) => {
      clearStoredSession();
      setRoomState(null);
      clearAllChatState();
      setLobbyError(reason);
    });

    socket.on('chat:message', (message) => {
      setChatMessages((prev) => [...prev.slice(-(MAX_CHAT_HISTORY - 1)), message]);
      showChatBubbleForSender(message.senderId, message.id, message.text);
      if (!chatOpenRef.current && message.senderId !== myPlayerIdRef.current) {
        setUnreadChatCount((c) => c + 1);
      }
    });

    return () => {
      if (errorTimerRef.current) {
        window.clearTimeout(errorTimerRef.current);
      }
      if (chatErrorTimerRef.current) {
        window.clearTimeout(chatErrorTimerRef.current);
      }
      for (const timer of bubbleTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      bubbleTimersRef.current.clear();
      socket.disconnect();
      socketRef.current = null;
      setSocketInstance(null);
    };
  }, [clearAllChatState, showChatBubbleForSender]);

  const connectedPeerIds = useMemo(() => {
    if (!roomState) return [];
    return roomState.players
      .filter((p) => p.connected && p.id !== roomState.myPlayerId)
      .map((p) => p.id);
  }, [roomState]);

  const voice = useVoiceChat({
    socket: socketInstance,
    roomCode: roomState?.roomCode ?? null,
    myPlayerId: roomState?.myPlayerId ?? null,
    connectedPeerIds,
  });

  const handleCreateRoom = (playerName: string) => {
    const socket = socketRef.current;
    if (!socket) return;
    setBusy(true);
    setLobbyError(null);
    clearAllChatState();
    const playerToken = getOrCreatePlayerToken();

    socket.emit('room:create', { playerName, playerToken }, (res) => {
      setBusy(false);
      if (!res.ok || !res.data) {
        setLobbyError(res.error ?? 'Không thể tạo phòng.');
        return;
      }
      saveStoredSession({
        roomCode: res.data.roomCode,
        playerId: res.data.playerId,
        playerToken: res.data.playerToken,
        playerName,
      });
    });
  };

  const handleJoinRoom = (roomCode: string, playerName: string) => {
    const socket = socketRef.current;
    if (!socket) return;
    setBusy(true);
    setLobbyError(null);
    clearAllChatState();
    const playerToken = getOrCreatePlayerToken();

    socket.emit('room:join', { roomCode, playerName, playerToken }, (res) => {
      setBusy(false);
      if (!res.ok || !res.data) {
        setLobbyError(res.error ?? 'Không thể vào phòng.');
        return;
      }
      saveStoredSession({
        roomCode: res.data.roomCode,
        playerId: res.data.playerId,
        playerToken: res.data.playerToken,
        playerName,
      });
    });
  };

  const handleLeaveRoom = () => {
    const socket = socketRef.current;
    clearStoredSession();
    clearAllChatState();
    setRoomState(null);
    setActionError(null);
    socket?.emit('room:leave');
  };

  const handleToggleReady = () => {
    socketRef.current?.emit('room:toggleReady', (res) => {
      if (!res.ok && res.error) showTemporaryActionError(res.error);
    });
  };

  const handleStartGame = () => {
    socketRef.current?.emit('room:startGame', (res) => {
      if (!res.ok && res.error) showTemporaryActionError(res.error);
    });
  };

  const handleNewGame = () => {
    socketRef.current?.emit('room:newGame', (res) => {
      if (!res.ok && res.error) showTemporaryActionError(res.error);
    });
  };

  const handlePlayCards = (cards: CardId[]) => {
    socketRef.current?.emit('game:playCards', { cards }, (res) => {
      if (!res.ok && res.error) showTemporaryActionError(res.error);
    });
  };

  const handlePass = () => {
    socketRef.current?.emit('game:pass', (res) => {
      if (!res.ok && res.error) showTemporaryActionError(res.error);
    });
  };

  const handleToggleChatOpen = () => {
    setChatOpen((prev) => {
      const next = !prev;
      if (next) {
        setUnreadChatCount(0);
      }
      return next;
    });
  };

  const handleSendChat = (text: string) => {
    socketRef.current?.emit('chat:send', { text }, (res) => {
      if (!res.ok && res.error) {
        showTemporaryChatError(res.error);
      }
    });
  };

  if (!roomState) {
    return (
      <Lobby
        connected={connected}
        initialName={loadLastPlayerName()}
        busy={busy}
        error={lobbyError}
        onCreateRoom={handleCreateRoom}
        onJoinRoom={handleJoinRoom}
      />
    );
  }

  return (
    <GameTable
      state={roomState}
      connected={connected}
      actionError={actionError}
      chatMessages={chatMessages}
      chatOpen={chatOpen}
      unreadChatCount={unreadChatCount}
      chatError={chatError}
      chatBubbles={chatBubbles}
      voice={voice}
      onToggleReady={handleToggleReady}
      onStartGame={handleStartGame}
      onNewGame={handleNewGame}
      onPlayCards={handlePlayCards}
      onPass={handlePass}
      onLeaveRoom={handleLeaveRoom}
      onToggleChatOpen={handleToggleChatOpen}
      onSendChat={handleSendChat}
    />
  );
}
