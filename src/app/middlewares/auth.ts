import { NextFunction, Request, Response } from 'express';
import httpStatus from 'http-status';
import { Secret } from 'jsonwebtoken';
import config from '../../config';
import AppError from '../errors/AppError';
import { verifyToken } from '../utils/verifyToken';
import { UserRoleEnum, UserStatus } from '@prisma/client';
import { insecurePrisma } from '../utils/prisma';
import { cacheOr, isTokenBlacklisted, CacheKeys, TTL } from '../redis/redis';

// ─────────────────────────────────────────────────────────────────────────────
// Compile-time duplicate-role guard
// ─────────────────────────────────────────────────────────────────────────────

type TupleHasDuplicate<T extends readonly unknown[]> = T extends [
  infer F,
  ...infer R,
]
  ? F extends R[number]
    ? true
    : TupleHasDuplicate<R>
  : false;

type NoDuplicates<T extends readonly unknown[]> =
  TupleHasDuplicate<T> extends true ? never : T;

// ─────────────────────────────────────────────────────────────────────────────
// auth() middleware factory
// ─────────────────────────────────────────────────────────────────────────────

const auth = <T extends readonly (UserRoleEnum | 'ANY')[]>(
  ...roles: NoDuplicates<T> extends never ? never : T
) => {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const token = req.headers.authorization;
      if (!token) {
        throw new AppError(httpStatus.UNAUTHORIZED, 'You are not authorized!');
      }

      // 1. Reject blacklisted tokens (logout / revoked JWTs)
      const blacklisted = await isTokenBlacklisted(token);
      if (blacklisted) {
        throw new AppError(httpStatus.UNAUTHORIZED, 'Token has been revoked. Please log in again.');
      }

      // 2. Verify signature + expiry
      const verifyUserToken = verifyToken(token, config.jwt.access_secret as Secret);

      // 3. Fetch user from cache (primed on login; falls back to DB on miss)
      const user = await cacheOr(
        CacheKeys.auth(verifyUserToken.id),
        TTL.AUTH,
        () =>
          insecurePrisma.user.findUnique({
            where: { id: verifyUserToken.id },
          }),
      );

      if (!user) {
        throw new AppError(httpStatus.UNAUTHORIZED, 'You are not authorized!');
      }

      // 4. Status check — toggleStatusUser busts this cache key immediately,
      //    so a newly suspended user is blocked on their very next request.
      if (user.status === UserStatus.SUSPENDED) {
        throw new AppError(httpStatus.UNAUTHORIZED, 'Your account is suspended!');
      }

      // 5. Attach decoded payload to request
      req.user = verifyUserToken;

      // 6. Role check
      if (roles.includes('ANY') || !roles.length) {
        return next();
      }

      if (!roles.includes(verifyUserToken.role)) {
        throw new AppError(httpStatus.FORBIDDEN, 'Forbidden!');
      }

      next();
    } catch (error) {
      next(error);
    }
  };
};

export default auth;