import express from 'express';
import { verifyCsrfToken } from '../../middleware/csrf';
import { idempotency } from '../../middleware/idempotency';
import { authenticateUser } from '../../middleware/auth';
import authRoutes from './auth';
import teamRoutes from './teams';
import memberRoutes from './members';
import aiRoutes from './ai';

// Everything the web app (and Pimon, via the internal key) calls lives under /api/app.
const router = express.Router();

router.use(verifyCsrfToken);
router.use(idempotency);

// Public (register/login/refresh/logout); /auth/me authenticates itself.
router.use('/auth', authRoutes);

// Business modules — always behind authenticateUser, which pins req.user to one organization.
router.use('/teams', authenticateUser, teamRoutes);
router.use('/members', authenticateUser, memberRoutes);
router.use('/ai', authenticateUser, aiRoutes);

export default router;
