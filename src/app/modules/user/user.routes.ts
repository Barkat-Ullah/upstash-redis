import express from 'express';
import auth from '../../middlewares/auth';
import validateRequest from '../../middlewares/validateRequest';
import { userController } from './user.controller';
import { userValidation } from './user.validation';

const router = express.Router();

router.get('/', auth(), userController.getUserList);

router.get('/my', auth(), userController.getMyProfile);

router.get('/:id', auth(), userController.getUserById);

router.put(
  '/:id',
  auth(),
  validateRequest(userValidation.updateSchema),
  userController.updateUser,
);

router.patch(
  '/toggle-status/:id',
  auth(),
  userController.toggleStatusUser,
);

router.delete('/:id', auth(), userController.deleteUser);

export const userRoutes = router;