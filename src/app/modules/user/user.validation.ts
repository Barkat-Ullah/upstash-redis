import { z } from 'zod';
import { UserRoleEnum, UserStatus } from '@prisma/client';

const createSchema = z.object({
  fullName: z.string({ required_error: 'fullName is required', invalid_type_error: 'Invalid fullName' }),
  email: z.string({ required_error: 'email is required', invalid_type_error: 'Invalid email' }),
  password: z.string({ required_error: 'password is required', invalid_type_error: 'Invalid password' }),
  role: z.nativeEnum(UserRoleEnum, { required_error: 'role is required', invalid_type_error: 'Invalid role' }).optional(),
  status: z.nativeEnum(UserStatus, { required_error: 'status is required', invalid_type_error: 'Invalid status' }).optional(),
});

const updateSchema = z.object({
  fullName: z.string({ required_error: 'fullName is required', invalid_type_error: 'Invalid fullName' }).optional(),
  email: z.string({ required_error: 'email is required', invalid_type_error: 'Invalid email' }).optional(),
  password: z.string({ required_error: 'password is required', invalid_type_error: 'Invalid password' }).optional(),
  role: z.nativeEnum(UserRoleEnum, { required_error: 'role is required', invalid_type_error: 'Invalid role' }).optional(),
  status: z.nativeEnum(UserStatus, { required_error: 'status is required', invalid_type_error: 'Invalid status' }).optional(),
});

export const userValidation = {
  createSchema,
  updateSchema,
};