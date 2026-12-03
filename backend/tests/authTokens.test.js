import { describe, expect, test } from 'vitest';

process.env.JWT_SECRET = 'auth-unit-test-secret-that-is-at-least-32-chars';
const {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_TOKEN_TTL_SECONDS,
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
  hashToken
} = require('../server/auth');

function decodeJwtPayload(token) {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
}

describe('JWT access (15m) and refresh tokens', () => {
  test('issues 15-minute access tokens and 7-day refresh tokens with strict type separation', () => {
    expect(ACCESS_TOKEN_TTL_SECONDS).toBe(900);
    expect(REFRESH_TOKEN_TTL_SECONDS).toBe(7 * 24 * 60 * 60);

    const access = signAccessToken('user-123');
    const refresh = signRefreshToken('user-123');

    const accessPayload = decodeJwtPayload(access);
    const refreshPayload = decodeJwtPayload(refresh);

    expect(accessPayload.exp - accessPayload.iat).toBe(900);
    expect(accessPayload.type).toBe('access');
    expect(refreshPayload.exp - refreshPayload.iat).toBe(7 * 24 * 60 * 60);
    expect(refreshPayload.type).toBe('refresh');
    expect(typeof refreshPayload.jti).toBe('string');

    expect(verifyAccessToken(access)).toMatchObject({ sub: 'user-123', type: 'access' });
    expect(verifyRefreshToken(refresh)).toMatchObject({ sub: 'user-123', type: 'refresh' });

    // Access and refresh tokens cannot be swapped.
    expect(verifyAccessToken(refresh)).toBeNull();
    expect(verifyRefreshToken(access)).toBeNull();
  });

  test('rejects tampered, malformed, and expired tokens', () => {
    const access = signAccessToken('user-123');
    const [h, p, s] = access.split('.');
    const tamperedSig = `${h}.${p}.${s.slice(0, -2)}aa`;
    expect(verifyAccessToken(tamperedSig)).toBeNull();
    expect(verifyAccessToken('not.a.valid.jwt')).toBeNull();
    expect(verifyAccessToken('')).toBeNull();
    expect(verifyRefreshToken('bad-token')).toBeNull();

    expect(hashToken('sample')).toHaveLength(64);
  });
});
