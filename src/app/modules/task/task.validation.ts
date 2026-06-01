import { z } from 'zod';
import { Status } from '@prisma/client';

const createSchema = z.object({
  title: z.string({ required_error: 'title is required', invalid_type_error: 'Invalid title' }),
  description: z.string({ required_error: 'description is required', invalid_type_error: 'Invalid description' }).optional(),
  files: z.string({ required_error: 'files is required', invalid_type_error: 'Invalid files' }).optional(),
  status: z.nativeEnum(Status, { required_error: 'status is required', invalid_type_error: 'Invalid status' }).optional(),
  isDeleted: z.boolean({ required_error: 'isDeleted is required', invalid_type_error: 'Invalid isDeleted' }).optional(),
});

const updateSchema = z.object({
  title: z.string({ required_error: 'title is required', invalid_type_error: 'Invalid title' }).optional(),
  description: z.string({ required_error: 'description is required', invalid_type_error: 'Invalid description' }).optional(),
  files: z.string({ required_error: 'files is required', invalid_type_error: 'Invalid files' }).optional(),
  status: z.nativeEnum(Status, { required_error: 'status is required', invalid_type_error: 'Invalid status' }).optional(),
  isDeleted: z.boolean({ required_error: 'isDeleted is required', invalid_type_error: 'Invalid isDeleted' }).optional(),
});

export const taskValidation = {
  createSchema,
  updateSchema,
};