// import httpStatus from 'http-status';
// import { Prisma } from '@prisma/client';
// import { Request } from 'express';

// import {
//   CacheKeys,
//   CacheInvalidator,
//   TTL,
//   cacheOr,
//   invalidatePattern,
// } from '../../../src/app/redis/redis';
// import { handleFileUploads } from '../utils/handleFile';
// import { prisma } from '../utils/prisma';
// import { IPaginationOptions } from '../interface/pagination.type';
// import { paginationHelper } from '../utils/calculatePagination';
// import ApiError from '../errors/AppError';

// // ─────────────────────────────────────────────────────────────────────────────
// // Model name — single source of truth for all cache key namespacing.
// // Change 'test' to match your model if you copy this to another module.
// // ─────────────────────────────────────────────────────────────────────────────
// const MODEL = 'test';

// // ─────────────────────────────────────────────────────────────────────────────
// // Types
// // ─────────────────────────────────────────────────────────────────────────────
// type ITestFilterRequest = {
//   searchTerm?: string;
//   id?: string;
//   createdAt?: string;
//   status?: string;
// };

// const testSearchAbleFields = ['fullName', 'email'];

// // -------------------------------------------------------
// // create Test
// // -------------------------------------------------------
// const createTest = async (req: Request) => {
//   const userId = req.user.id;
//   const data = req.body;
//   const files = req.files as
//     | { [fieldname: string]: Express.Multer.File[] }
//     | undefined;

//   const uploadedFiles = await handleFileUploads(files);
//   const addedData = { ...data, ...uploadedFiles, userId };

//   const result = await prisma.test.create({
//     data: addedData,
//   });

//   // New record can appear on any list page → wipe all list + my-list caches.
//   // Single-record caches are unaffected (nothing existed before).
//   await CacheInvalidator.onRecordCreate(MODEL);

//   // If other models aggregate or display Test data uncomment as needed:
//   // await CacheInvalidator.onRelatedChange('user');

//   return result;
// };

// // -------------------------------------------------------
// // get all Test
// // -------------------------------------------------------
// const getTestList = async (
//   req: Request,
//   options: IPaginationOptions,
//   filters: ITestFilterRequest,
// ) => {
//   const { page, limit, skip } = paginationHelper.calculatePagination(options);
//   const { searchTerm, ...filterData } = filters;

//   // Every unique combination of page + limit + searchTerm + filters gets
//   // its own Redis slot via a stable hash of the params object.
//   const cacheKey = CacheKeys.list(MODEL, {
//     page,
//     limit,
//     searchTerm,
//     ...filterData,
//   });

//   return cacheOr(cacheKey, TTL.SHORT, async () => {
//     const andConditions: Prisma.TestWhereInput[] = [];

//     if (searchTerm) {
//       andConditions.push({
//         OR: testSearchAbleFields.map(field => ({
//           [field]: { contains: searchTerm, mode: 'insensitive' },
//         })),
//       });
//     }

//     // if (Object.keys(filterData).length) {
//     //   andConditions.push(...buildFilterConditions(filterData));
//     // }

//     const whereConditions: Prisma.TestWhereInput =
//       andConditions.length > 0 ? { AND: andConditions } : {};

//     const [result, total] = await Promise.all([
//       prisma.test.findMany({
//         skip,
//         take: limit,
//         where: whereConditions,
//         orderBy: { createdAt: 'desc' },
//       }),
//       prisma.test.count({ where: whereConditions }),
//     ]);

//     return { meta: { total, page, limit }, data: result };
//   });
// };

// // -------------------------------------------------------
// // get Test by id
// // -------------------------------------------------------
// const getTestById = async (req: Request) => {
//   const { id } = req.params;

//   const cacheKey = CacheKeys.single(MODEL, id);

//   return cacheOr(cacheKey, TTL.MEDIUM, async () => {
//     const result = await prisma.test.findUnique({
//       where: { id },
//     });

//     if (!result) throw new ApiError(httpStatus.NOT_FOUND, 'Test not found');
//     return result;
//   });
// };

// // -------------------------------------------------------
// // get my Test
// // -------------------------------------------------------
// const getMyTest = async (
//   req: Request,
//   options: IPaginationOptions,
//   filters: ITestFilterRequest,
// ) => {
//   const userId = req.user.id;
//   const { page, limit, skip } = paginationHelper.calculatePagination(options);
//   const { searchTerm, ...filterData } = filters;

//   // User-scoped key: test:my:<userId>:<hash>
//   const cacheKey = CacheKeys.myList(MODEL, userId, {
//     page,
//     limit,
//     searchTerm,
//     ...filterData,
//   });

//   return cacheOr(cacheKey, TTL.SHORT, async () => {
//     const andConditions: Prisma.TestWhereInput[] = [];
//     // const andConditions: Prisma.TestWhereInput[] = [{ userId }];

//     if (searchTerm) {
//       andConditions.push({
//         OR: testSearchAbleFields.map(field => ({
//           [field]: { contains: searchTerm, mode: 'insensitive' },
//         })),
//       });
//     }

//     // if (Object.keys(filterData).length) {
//     //   andConditions.push(...buildFilterConditions(filterData));
//     // }

//     const whereConditions: Prisma.TestWhereInput = { AND: andConditions };

//     const [result, total] = await Promise.all([
//       prisma.test.findMany({
//         skip,
//         take: limit,
//         where: whereConditions,
//         orderBy: { createdAt: 'desc' },
//       }),
//       prisma.test.count({ where: whereConditions }),
//     ]);

//     return { meta: { total, page, limit }, data: result };
//   });
// };

// // -------------------------------------------------------
// // update Test
// // -------------------------------------------------------
// const updateTest = async (req: Request) => {
//   const { id } = req.params;
//   const data = req.body;
//   const files = req.files as
//     | { [fieldname: string]: Express.Multer.File[] }
//     | undefined;

//   await handleFileUploads(files);

//   const existingTest = await prisma.test.findUnique({ where: { id } });
//   if (!existingTest) {
//     throw new ApiError(httpStatus.NOT_FOUND, 'Test not found');
//   }

//   const result = await prisma.test.update({
//     where: { id },
//     data: {
//       userId: data.userId ?? (existingTest as any).userId,
//       title: data.title ?? (existingTest as any).title,
//       description: data.description ?? (existingTest as any).description,
//       status: data.status ?? (existingTest as any).status,
//       isDeleted: data.isDeleted ?? (existingTest as any).isDeleted,
//     },
//   });

//   // Wipe: test:id:<id>  +  test:list:*  +  test:my:<userId>:*
//   await CacheInvalidator.onOwnedRecordUpdate(
//     MODEL,
//     id,
//     (existingTest as any).userId,
//   );

//   // If a related model caches data that embeds Test info, clear it too:
//   // await CacheInvalidator.onRelatedChange('user');

//   return result;
// };

// // -------------------------------------------------------
// // toggle status Test
// // -------------------------------------------------------
// const toggleStatusTest = async (req: Request) => {
//   const { id } = req.params;

//   const existingTest = await prisma.test.findUnique({ where: { id } });
//   if (!existingTest) {
//     throw new ApiError(httpStatus.NOT_FOUND, 'Test not found');
//   }

//   // TODO: replace with your real enum toggle logic
//   // Example: const newStatus = currentStatus === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
//   const currentStatus = (existingTest as any).status;

//   const result = await prisma.test.update({
//     where: { id },
//     data: { status: currentStatus /* replace with newStatus */ },
//   });

//   // Status visible on list pages → wipe record + all lists
//   await CacheInvalidator.onOwnedRecordUpdate(
//     MODEL,
//     id,
//     (existingTest as any).userId,
//   );

//   // If another model (e.g. 'order') has a status that cascades to Test,
//   // also invalidate that model's lists:
//   // await CacheInvalidator.onRelatedChange('order');

//   return result;
// };

// // -------------------------------------------------------
// // soft delete Test
// // -------------------------------------------------------
// const softDeleteTest = async (req: Request) => {
//   const { id } = req.params;

//   const existingTest = await prisma.test.findUnique({
//     where: { id, isDeleted: false },
//   });
//   if (!existingTest) {
//     throw new ApiError(
//       httpStatus.NOT_FOUND,
//       'Test not found or Test is already deleted',
//     );
//   }

//   const result = await prisma.test.update({
//     where: { id },
//     data: { isDeleted: true },
//   });

//   // Wipe record + all list caches + owner's personal lists
//   await CacheInvalidator.onRecordDelete(
//     MODEL,
//     id,
//     (existingTest as any).userId,
//   );

//   return result;
// };

// // -------------------------------------------------------
// // hard delete Test
// // -------------------------------------------------------
// const deleteTest = async (req: Request) => {
//   const { id } = req.params;

//   const existingTest = await prisma.test.findUnique({ where: { id } });
//   if (!existingTest) {
//     throw new ApiError(httpStatus.NOT_FOUND, 'Test not found');
//   }

//   const result = await prisma.test.delete({ where: { id } });

//   // Wipe record + all list caches + owner's personal lists
//   await CacheInvalidator.onRecordDelete(
//     MODEL,
//     id,
//     (existingTest as any).userId,
//   );

//   return result;
// };

// export const testService = {
//   createTest,
//   getTestList,
//   getTestById,
//   getMyTest,
//   updateTest,
//   toggleStatusTest,
//   softDeleteTest,
//   deleteTest,
// };
