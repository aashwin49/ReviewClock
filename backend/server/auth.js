const crypto = require('crypto');
const { promisify } = require('util');
const User = require('./models/User');
const RefreshToken = require('./models/RefreshToken');

const scrypt = promisify(crypto.scrypt);
const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
const REFRESH_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;

async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const key = await scrypt(password, salt, 64);
  return `scrypt$${salt}$${key.toString('hex')}`;
}

async function verifyPassword(password, stored) {
  const [scheme, salt, expectedHex] = String(stored).split('$');
  if (scheme !== 'scrypt' || !salt || !expectedHex) return false;
  const expected = Buffer.from(expectedHex, 'hex');
  const actual = await scrypt(password, salt, expected.length);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function jwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) throw new Error('JWT_SECRET must be configured with at least 32 characters');
  return secret;
}

function signJwt(payload, ttlSeconds) {
  const secret = jwtSecret();
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify({ ...payload, iat: now, exp: now + ttlSeconds })).toString('base64url');
  const input = `${header}.${body}`;
  const signature = crypto.createHmac('sha256', secret).update(input).digest('base64url');
  return `${input}.${signature}`;
}

function verifyJwt(token) {
  const secret = jwtSecret();
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  const [headerPart, payloadPart, signaturePart] = parts;
  let header;
  let payload;
  try {
    header = JSON.parse(Buffer.from(headerPart, 'base64url').toString());
    payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString());
  } catch {
    return null;
  }
  if (header?.alg !== 'HS256' || typeof payload?.sub !== 'string' || !Number.isFinite(payload?.exp)) return null;
  const expected = crypto.createHmac('sha256', secret).update(`${headerPart}.${payloadPart}`).digest();
  const supplied = Buffer.from(signaturePart, 'base64url');
  if (expected.length !== supplied.length || !crypto.timingSafeEqual(expected, supplied)) return null;
  if (payload.exp <= Math.floor(Date.now() / 1000)) return null;
  return payload;
}

function signAccessToken(userId) {
  return signJwt({ sub: String(userId), type: 'access' }, ACCESS_TOKEN_TTL_SECONDS);
}

function signRefreshToken(userId, jti = crypto.randomUUID()) {
  return signJwt({ sub: String(userId), type: 'refresh', jti }, REFRESH_TOKEN_TTL_SECONDS);
}

function verifyAccessToken(token) {
  const payload = verifyJwt(token);
  return payload && payload.type === 'access' ? payload : null;
}

function verifyRefreshToken(token) {
  const payload = verifyJwt(token);
  return payload && payload.type === 'refresh' && typeof payload.jti === 'string' ? payload : null;
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

async function issueTokenPair(userId) {
  const accessToken = signAccessToken(userId);
  const refreshToken = signRefreshToken(userId);
  await RefreshToken.create({
    userId,
    tokenHash: hashToken(refreshToken),
    expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000)
  });
  return {
    token: accessToken,
    accessToken,
    refreshToken,
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    refreshExpiresIn: REFRESH_TOKEN_TTL_SECONDS
  };
}

async function rotateRefreshToken(rawRefreshToken) {
  const payload = verifyRefreshToken(rawRefreshToken);
  if (!payload) return null;

  const tokenHash = hashToken(rawRefreshToken);
  const existing = await RefreshToken.findOne({ tokenHash });
  if (!existing || existing.expiresAt <= new Date()) return null;

  // Revoke all active refresh tokens for this user if an already-rotated token is reused.
  if (existing.revokedAt) {
    if (existing.replacedByTokenHash) {
      await RefreshToken.updateMany(
        { userId: existing.userId, revokedAt: null },
        { $set: { revokedAt: new Date() } }
      );
    }
    return null;
  }

  const user = await User.findById(payload.sub).select('_id email');
  if (!user) return null;

  const nextAccessToken = signAccessToken(user._id);
  const nextRefreshToken = signRefreshToken(user._id);
  const nextTokenHash = hashToken(nextRefreshToken);
  const now = new Date();

  const claimed = await RefreshToken.findOneAndUpdate(
    { _id: existing._id, revokedAt: null },
    { $set: { revokedAt: now, replacedByTokenHash: nextTokenHash } },
    { returnDocument: 'after' }
  );
  if (!claimed) return null;

  await RefreshToken.create({
    userId: user._id,
    tokenHash: nextTokenHash,
    expiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_SECONDS * 1000)
  });

  return {
    user: { id: String(user._id), email: user.email },
    token: nextAccessToken,
    accessToken: nextAccessToken,
    refreshToken: nextRefreshToken,
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    refreshExpiresIn: REFRESH_TOKEN_TTL_SECONDS
  };
}

async function revokeRefreshToken(rawRefreshToken) {
  if (typeof rawRefreshToken !== 'string' || !rawRefreshToken.trim()) return false;
  const tokenHash = hashToken(rawRefreshToken.trim());
  const result = await RefreshToken.updateOne(
    { tokenHash, revokedAt: null },
    { $set: { revokedAt: new Date() } }
  );
  return result.modifiedCount > 0;
}

async function requireAuth(req, res, next) {
  const match = /^Bearer\s+(.+)$/i.exec(req.get('authorization') || '');
  if (!match) return res.status(401).json({ success: false, error: 'Authentication required' });
  try {
    const payload = verifyAccessToken(match[1]);
    if (!payload) return res.status(401).json({ success: false, error: 'Invalid or expired token' });
    const user = await User.findById(payload.sub).select('_id email');
    if (!user) return res.status(401).json({ success: false, error: 'Invalid or expired token' });
    req.user = user;
    return next();
  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error instanceof SyntaxError) {
      return res.status(401).json({ success: false, error: 'Invalid or expired token' });
    }
    return next(error);
  }
}

module.exports = {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_TOKEN_TTL_SECONDS,
  hashPassword,
  verifyPassword,
  signToken: signAccessToken,
  signAccessToken,
  signRefreshToken,
  verifyToken: verifyAccessToken,
  verifyAccessToken,
  verifyRefreshToken,
  hashToken,
  issueTokenPair,
  rotateRefreshToken,
  revokeRefreshToken,
  requireAuth
};
