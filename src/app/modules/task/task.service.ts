import httpStatus from 'http-status';
import { Prisma } from '@prisma/client';
import prisma from '../../utils/prisma';
import { IPaginationOptions } from '../../interface/pagination.type';
import { paginationHelper } from '../../utils/calculatePagination';
import ApiError from '../../errors/AppError';
import { Request } from 'express';
import { handleFileUploads } from '../../utils/handleFile';
import { taskSelect } from './task.select';
import { buildFilterConditions } from './task.utils';

// Bring in your Redis caching layer utilities
import { cacheOr, CacheKeys, CacheInvalidator, TTL } from '../../redis/redis'; 

// -------------------------------------------------------
// create Task
// -------------------------------------------------------
const createTask = async (req: Request) => {
  const userId = req.user.id;
  const data = req.body;
  const files = req.files as
    | { [fieldname: string]: Express.Multer.File[] }
    | undefined;

  const uploadedFiles = await handleFileUploads(files);
  const addedData = { ...data, ...uploadedFiles, userId };
  
  const result = await prisma.task.create({
    data: addedData,
    select: taskSelect,
  });

  // INVALIDATE: Clear all task lists because a new task changes pagination offsets
  await CacheInvalidator.onRecordCreate('task');

  return result;
};

// -------------------------------------------------------
// get all Task (Global List)
// -------------------------------------------------------
type ITaskFilterRequest = {
  searchTerm?: string;
  id?: string;
  createdAt?: string;
  status?: string;
};

// NOTE: Ensure these fields actually exist on your Task model! 
// If they belong to a related User model, they must be formatted inside a relation query block.
const taskSearchAbleFields = ['title', 'description']; 

const getTaskList = async (
  options: IPaginationOptions,
  filters: ITaskFilterRequest,
) => {
  const { page, limit, skip } = paginationHelper.calculatePagination(options);
  const { searchTerm, ...filterData } = filters;

  const andConditions: Prisma.TaskWhereInput[] = [];

  if (searchTerm && taskSearchAbleFields.length > 0) {
    andConditions.push({
      OR: taskSearchAbleFields.map(field => ({
        [field]: { contains: searchTerm, mode: 'insensitive' },
      })),
    });
  }

  if (Object.keys(filterData).length) {
    andConditions.push(...buildFilterConditions(filterData));
  }

  const whereConditions: Prisma.TaskWhereInput =
    andConditions.length > 0 ? { AND: andConditions } : {};

  // CACHE: Unique entry key for this exact combination of global queries
  const cacheKey = CacheKeys.list('task', { ...options, ...filters });

  return cacheOr(cacheKey, TTL.SHORT, async () => {
    const [result, total] = await Promise.all([
      prisma.task.findMany({
        skip,
        take: limit,
        where: whereConditions,
        orderBy: { createdAt: 'desc' },
        select: taskSelect,
      }),
      prisma.task.count({ where: whereConditions }),
    ]);

    return { meta: { total, page, limit }, data: result };
  });
};

// -------------------------------------------------------
// get Task by id
// -------------------------------------------------------
const getTaskById = async (id: string) => {
  const cacheKey = CacheKeys.single('task', id);

  return cacheOr(cacheKey, TTL.MEDIUM, async () => {
    const result = await prisma.task.findUnique({
      where: { id },
      select: taskSelect,
    });
    if (!result) {
      throw new ApiError(httpStatus.NOT_FOUND, 'Task not found');
    }
    return result;
  });
};

// -------------------------------------------------------
// get my Task (Personal Filtered List)
// -------------------------------------------------------
const getMyTask = async (
  req: Request,
  options: IPaginationOptions,
  filters: ITaskFilterRequest,
) => {
  const userId = req.user.id;
  const { page, limit, skip } = paginationHelper.calculatePagination(options);
  const { searchTerm, ...filterData } = filters;

  // FIXED SECURITY HOLE: Enforce ownership constraint so users can't pull random entries
  const andConditions: Prisma.TaskWhereInput[] = [{ userId }];

  if (searchTerm && taskSearchAbleFields.length > 0) {
    andConditions.push({
      OR: taskSearchAbleFields.map(field => ({
        [field]: { contains: searchTerm, mode: 'insensitive' },
      })),
    });
  }

  if (Object.keys(filterData).length) {
    andConditions.push(...buildFilterConditions(filterData));
  }

  const whereConditions: Prisma.TaskWhereInput = { AND: andConditions };

  // CACHE: Scoped tightly to this individual user's key namespace
  const cacheKey = CacheKeys.myList('task', userId, { ...options, ...filters });

  return cacheOr(cacheKey, TTL.SHORT, async () => {
    const [result, total] = await Promise.all([
      prisma.task.findMany({
        skip,
        take: limit,
        where: whereConditions,
        orderBy: { createdAt: 'desc' },
        select: taskSelect,
      }),
      prisma.task.count({ where: whereConditions }),
    ]);

    return { meta: { total, page, limit }, data: result };
  });
};

// -------------------------------------------------------
// update Task
// -------------------------------------------------------
const updateTask = async (req: Request) => {
  const { id } = req.params;
  const data = req.body;
  const files = req.files as
    | { [fieldname: string]: Express.Multer.File[] }
    | undefined;

  const uploadedFiles = await handleFileUploads(files);

  const existingTask = await prisma.task.findUnique({ where: { id } });
  if (!existingTask) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Task not found');
  }

  const result = await prisma.task.update({
    where: { id },
    data: {

      title: data.title ?? (existingTask as any).title,
      description: data.description ?? (existingTask as any).description,
      status: data.status ?? (existingTask as any).status,
      isDeleted: data.isDeleted ?? (existingTask as any).isDeleted,
    },
    select: taskSelect,
  });

  // INVALIDATE: Wipes single record cache + all global lists + owner's specific query arrays
  await CacheInvalidator.onOwnedRecordUpdate('task', id, existingTask.userId);

  return result;
};

// -------------------------------------------------------
// toggle status Task
// -------------------------------------------------------
const toggleStatusTask = async (id: string) => {
  const existingTask = await prisma.task.findUnique({ where: { id } });
  if (!existingTask) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Task not found');
  }

  const currentStatus = (existingTask as any).status;
  // Put your real enum state swapping logic here, example:
  const newStatus = currentStatus === 'Pending' ? 'Complete' : 'Pending';

  const result = await prisma.task.update({
    where: { id },
    data: { status: newStatus },
    select: taskSelect,
  });

  // INVALIDATE: Wipes single cache + changes elements across active search lists
  await CacheInvalidator.onOwnedRecordUpdate('task', id, existingTask.userId);

  return result;
};

// -------------------------------------------------------
// soft delete Task
// -------------------------------------------------------
const softDeleteTask = async (id: string) => {
  const existingTask = await prisma.task.findUnique({ where: { id, isDeleted: false } });
  if (!existingTask) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Task not found or Task is already deleted');
  }

  const result = await prisma.task.update({
    where: { id },
    data: { isDeleted: true },
    select: taskSelect,
  });

  // INVALIDATE: Erase item cache and reset counts across listing pages
  await CacheInvalidator.onRecordDelete('task', id, existingTask.userId);

  return result;
};

// -------------------------------------------------------
// hard delete Task
// -------------------------------------------------------
const deleteTask = async (id: string) => {
  const existingTask = await prisma.task.findUnique({ where: { id } });
  if (!existingTask) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Task not found');
  }
  
  const result = await prisma.task.delete({ where: { id } });

  // INVALIDATE: Complete removal across your data maps
  await CacheInvalidator.onRecordDelete('task', id, existingTask.userId);

  return result;
};

export const taskService = {
  createTask,
  getTaskList,
  getTaskById,
  getMyTask,
  updateTask,
  toggleStatusTask,
  softDeleteTask,
  deleteTask,
};