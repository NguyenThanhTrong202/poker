export const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
];

/**
 * Parses `VITE_ICE_SERVERS` into an `RTCIceServer[]` array.
 * Accepts either:
 * 1. A JSON array of RTCIceServer objects (e.g. `[{"urls":"stun:..."},{"urls":"turn:...","username":"u","credential":"p"}]`)
 * 2. A comma-separated list of STUN/TURN URLs (e.g. `stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302`)
 * Falls back to Google's public STUN server if empty or invalid.
 */
export function parseIceServers(raw?: string): RTCIceServer[] {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return DEFAULT_ICE_SERVERS;
  }

  if (trimmed.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        const valid = parsed.filter(
          (entry): entry is RTCIceServer =>
            typeof entry === 'object' &&
            entry !== null &&
            'urls' in entry &&
            (typeof (entry as RTCIceServer).urls === 'string' ||
              Array.isArray((entry as RTCIceServer).urls)),
        );
        if (valid.length > 0) {
          return valid;
        }
      }
    } catch {
      return DEFAULT_ICE_SERVERS;
    }
  }

  const urls = trimmed
    .split(',')
    .map((u) => u.trim())
    .filter((u) => u.length > 0);

  if (urls.length > 0) {
    return urls.map((url) => ({ urls: url }));
  }

  return DEFAULT_ICE_SERVERS;
}

export function getIceServersFromEnv(): RTCIceServer[] {
  const raw = import.meta.env.VITE_ICE_SERVERS as string | undefined;
  return parseIceServers(raw);
}
