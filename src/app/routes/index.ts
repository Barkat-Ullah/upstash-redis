import express from 'express';
import { userRoutes } from '../modules/user/user.routes';
import { taskRoutes } from "../modules/task/task.routes";
import { authRoutes } from '../modules/auth/auth.route';

const router = express.Router();

const moduleRoutes = [
  {
    path: '/auth',
    route: authRoutes,
  },
  {
    path: "/user",
    route: userRoutes,
  },

  {
    path: "/tasks",
    route: taskRoutes,
  },
];

moduleRoutes.forEach(route => router.use(route.path, route.route));

export default router;
