import express from 'express';
import { prisma } from '../../utils/prisma';
import { generateToken } from '../../utils/generateToken';
import { Secret, SignOptions } from 'jsonwebtoken';
import config from '../../../config';
import bcrypt from 'bcrypt';
import catchAsync from '../../utils/catchAsync';
import { verifyToken } from '../../utils/verifyToken';
import redis, {
  blacklistToken,
  invalidateKeys,
  CacheKeys,
  TTL,
} from '../../redis/redis';
import auth from '../../middlewares/auth';

const router = express.Router();

// ─────────────────────────────────────────────────────────────────────────────
// POST /auth/login
// ─────────────────────────────────────────────────────────────────────────────

router.post('/login', catchAsync(async (req, res) => {
  const { email, password } = req.body;

  const user = await prisma.user.findUnique({
    where: { email },
    select: {
      id:       true,
      fullName: true,
      email:    true,
      password: true,
      role:     true,
      status:   true,
    },
  });

  if (!user) {
    return res.status(401).json({ message: 'Invalid email or password' });
  }

  const isPasswordValid = await bcrypt.compare(password, user.password);
  if (!isPasswordValid) {
    return res.status(401).json({ message: 'Invalid email or password' });
  }

  if (user.status === 'SUSPENDED') {
    return res.status(403).json({ message: 'Your account is suspended' });
  }

  const accessToken = await generateToken(
    {
      id:    user.id,
      name:  user.fullName,
      email: user.email,
      role:  user.role,
    },
    config.jwt.access_secret as Secret,
    config.jwt.access_expires_in as SignOptions['expiresIn'],
  );

  // Prime the auth middleware cache so the very first authenticated request
  // after login is a cache HIT — no extra DB round-trip needed.
  const { password: _pw, ...safeUser } = user;
  await redis
    .set(CacheKeys.auth(user.id), safeUser, { ex: TTL.AUTH })
    .catch((err: Error) => console.error(`[Redis] Cache prime failed on login: ${err.message}`));

  return res.json({ accessToken });
}));

// ─────────────────────────────────────────────────────────────────────────────
// POST /auth/logout
// Blacklists the current token so it can't be reused, and busts the auth cache.
// ─────────────────────────────────────────────────────────────────────────────

router.post('/logout', auth('ANY'), catchAsync(async (req, res) => {
  const token = req.headers.authorization!;

  // Decode to get expiry for accurate TTL on the blacklist key
  const decoded = verifyToken(token, config.jwt.access_secret as Secret);
  const ttlSeconds = decoded.exp
    ? Math.max(decoded.exp - Math.floor(Date.now() / 1000), 1)
    : TTL.TOKEN;

  await Promise.all([
    blacklistToken(token, ttlSeconds),
    invalidateKeys(CacheKeys.auth(req.user.id)),
  ]);

  return res.json({ message: 'Logged out successfully' });
}));

export const authRoutes = router;