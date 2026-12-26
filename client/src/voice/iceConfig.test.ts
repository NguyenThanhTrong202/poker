import { describe, expect, it } from 'vitest';
import { DEFAULT_ICE_SERVERS, parseIceServers } from './iceConfig';

describe('parseIceServers (VITE_ICE_SERVERS)', () => {
  it('defaults to Google public STUN when unset or blank', () => {
    expect(parseIceServers(undefined)).toEqual(DEFAULT_ICE_SERVERS);
    expect(parseIceServers('')).toEqual(DEFAULT_ICE_SERVERS);
    expect(parseIceServers('   ')).toEqual(DEFAULT_ICE_SERVERS);
  });

  it('parses JSON array of STUN/TURN server configs', () => {
    const raw = JSON.stringify([
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'turn:turn.example.com:3478', username: 'u', credential: 'p' },
    ]);
    expect(parseIceServers(raw)).toEqual([
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'turn:turn.example.com:3478', username: 'u', credential: 'p' },
    ]);
  });

  it('parses comma-separated STUN/TURN URLs and falls back on invalid JSON', () => {
    expect(
      parseIceServers('stun:stun.l.google.com:19302, stun:stun1.l.google.com:19302'),
    ).toEqual([
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
    ]);

    expect(parseIceServers('[invalid json')).toEqual(DEFAULT_ICE_SERVERS);
  });
});
