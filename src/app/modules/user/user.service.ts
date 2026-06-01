import httpStatus from 'http-status';
import { Prisma } from '@prisma/client';
import prisma from '../../utils/prisma';
import { IPaginationOptions } from '../../interface/pagination.type';
import { paginationHelper } from '../../utils/calculatePagination';
import ApiError from '../../errors/AppError';
import { Request } from 'express';
import { userSelect } from './user.select';
import { buildFilterConditions } from './user.utils';
import {
  cacheOr,
  invalidateKeys,
  CacheKeys,
  CacheInvalidator,
  TTL,
} from '../../redis/redis';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

type IUserFilterRequest = {
  searchTerm?: string;
  id?: string;
  createdAt?: string;
  status?: string;
};

const userSearchAbleFields = ['fullName', 'email'];

// ─────────────────────────────────────────────────────────────────────────────
// get all Users  (cached paginated list)
// ─────────────────────────────────────────────────────────────────────────────

const getUserList = async (
  options: IPaginationOptions,
  filters: IUserFilterRequest,
) => {
  const { page, limit, skip } = paginationHelper.calculatePagination(options);
  const { searchTerm, ...filterData } = filters;

  const andConditions: Prisma.UserWhereInput[] = [];

  if (searchTerm) {
    andConditions.push({
      OR: userSearchAbleFields.map(field => ({
        [field]: { contains: searchTerm, mode: 'insensitive' },
      })),
    });
  }

  if (Object.keys(filterData).length) {
    andConditions.push(...buildFilterConditions(filterData));
  }

  const whereConditions: Prisma.UserWhereInput =
    andConditions.length > 0 ? { AND: andConditions } : {};

  // Cache key encodes all query params so each unique query gets its own entry
  const cacheKey = CacheKeys.list('user', { ...options, ...filters });

  return cacheOr(cacheKey, TTL.SHORT, async () => {
    const [result, total] = await Promise.all([
      prisma.user.findMany({
        skip,
        take: limit,
        where: whereConditions,
        orderBy: { createdAt: 'desc' },
        select: userSelect,
      }),
      prisma.user.count({ where: whereConditions }),
    ]);

    return { meta: { total, page, limit }, data: result };
  });
};

// ─────────────────────────────────────────────────────────────────────────────
// get User by id  (cached single record)
// ─────────────────────────────────────────────────────────────────────────────

const getUserById = async (id: string) => {
  return cacheOr(CacheKeys.single('user', id), TTL.MEDIUM, async () => {
    const result = await prisma.user.findUnique({
      where: { id },
      select: userSelect,
    });
    if (!result) {
      throw new ApiError(httpStatus.NOT_FOUND, 'User not found');
    }
    return result;
  });
};

// ─────────────────────────────────────────────────────────────────────────────
// get my profile  (cached per user)
// ─────────────────────────────────────────────────────────────────────────────

const getMyProfile = async (req: Request) => {
  const userId = req.user.id;

  return cacheOr(CacheKeys.single('user', `profile:${userId}`), TTL.MEDIUM, async () => {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new ApiError(httpStatus.NOT_FOUND, 'User not found');
    }
    return user;
  });
};

// ─────────────────────────────────────────────────────────────────────────────
// update User  → invalidate record + lists + auth cache
// ─────────────────────────────────────────────────────────────────────────────

const updateUser = async (req: Request) => {
  const { id } = req.params;
  const data = req.body;

  const existingUser = await prisma.user.findUnique({ where: { id } });
  if (!existingUser) {
    throw new ApiError(httpStatus.NOT_FOUND, 'User not found');
  }

  const result = await prisma.user.update({
    where: { id },
    data: {
      fullName: data.fullName ?? (existingUser as any).fullName,
      status:   data.status   ?? (existingUser as any).status,
    },
    select: userSelect,
  });

  // Invalidate: single record, all list pages, profile cache, auth middleware cache
  await Promise.all([
    CacheInvalidator.onRecordUpdate('user', id),
    invalidateKeys(
      CacheKeys.single('user', `profile:${id}`),
      CacheKeys.auth(id),
    ),
  ]);

  return result;
};

// ─────────────────────────────────────────────────────────────────────────────
// toggle status  → must also bust the auth middleware cache so the new
//                  status is visible to the next request immediately
// ─────────────────────────────────────────────────────────────────────────────

const toggleStatusUser = async (id: string) => {
  const existingUser = await prisma.user.findUnique({ where: { id } });
  if (!existingUser) {
    throw new ApiError(httpStatus.NOT_FOUND, 'User not found');
  }

  const currentStatus = (existingUser as any).status;
  const newStatus = currentStatus === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';

  const result = await prisma.user.update({
    where: { id },
    data: { status: newStatus },
    select: userSelect,
  });

  // Critical: bust the auth cache so SUSPENDED status takes effect immediately
  await Promise.all([
    CacheInvalidator.onRecordUpdate('user', id),
    invalidateKeys(
      CacheKeys.single('user', `profile:${id}`),
      CacheKeys.auth(id),
    ),
  ]);

  return result;
};

// ─────────────────────────────────────────────────────────────────────────────
// hard delete User  → wipe all related cache entries
// ─────────────────────────────────────────────────────────────────────────────

const deleteUser = async (id: string) => {
  const existingUser = await prisma.user.findUnique({ where: { id } });
  if (!existingUser) {
    throw new ApiError(httpStatus.NOT_FOUND, 'User not found');
  }

  const result = await prisma.user.delete({ where: { id } });

  await Promise.all([
    CacheInvalidator.onRecordDelete('user', id),
    invalidateKeys(
      CacheKeys.single('user', `profile:${id}`),
      CacheKeys.auth(id),
    ),
  ]);

  return result;
};

// ─────────────────────────────────────────────────────────────────────────────

export const userService = {
  getUserList,
  getUserById,
  getMyProfile,
  updateUser,
  toggleStatusUser,
  deleteUser,
};