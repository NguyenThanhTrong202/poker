export interface StoredPlayerSession {
  roomCode: string;
  playerId: string;
  playerToken: string;
  playerName: string;
}

const TAB_ID_KEY = 'tlmn_tab_id';
const SESSION_PREFIX = 'tlmn_player_session_';
const TOKEN_PREFIX = 'tlmn_player_token_';
const LAST_NAME_KEY = 'tlmn_last_player_name';

function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Each browser tab gets its own tabId preserved across F5 refreshes via sessionStorage,
 * while the actual playerToken and session live in localStorage keyed by tabId.
 * This allows both seamless F5 reconnect AND multi-tab testing on localhost without tab conflicts.
 */
function getTabId(): string {
  let tabId = sessionStorage.getItem(TAB_ID_KEY);
  if (!tabId) {
    tabId = generateId();
    sessionStorage.setItem(TAB_ID_KEY, tabId);
  }
  return tabId;
}

export function getOrCreatePlayerToken(): string {
  const key = `${TOKEN_PREFIX}${getTabId()}`;
  let token = localStorage.getItem(key);
  if (!token) {
    token = generateId();
    localStorage.setItem(key, token);
  }
  return token;
}

export function loadStoredSession(): StoredPlayerSession | null {
  const raw = localStorage.getItem(`${SESSION_PREFIX}${getTabId()}`);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredPlayerSession>;
    if (
      typeof parsed.roomCode === 'string' &&
      typeof parsed.playerToken === 'string' &&
      typeof parsed.playerId === 'string'
    ) {
      return {
        roomCode: parsed.roomCode,
        playerId: parsed.playerId,
        playerToken: parsed.playerToken,
        playerName: typeof parsed.playerName === 'string' ? parsed.playerName : '',
      };
    }
  } catch {
    // Ignore malformed storage entry
  }
  return null;
}

export function saveStoredSession(session: StoredPlayerSession): void {
  const tabId = getTabId();
  localStorage.setItem(`${TOKEN_PREFIX}${tabId}`, session.playerToken);
  localStorage.setItem(`${SESSION_PREFIX}${tabId}`, JSON.stringify(session));
  if (session.playerName.trim()) {
    localStorage.setItem(LAST_NAME_KEY, session.playerName.trim());
  }
}

export function clearStoredSession(): void {
  localStorage.removeItem(`${SESSION_PREFIX}${getTabId()}`);
}

export function loadLastPlayerName(): string {
  return localStorage.getItem(LAST_NAME_KEY) ?? '';
}
