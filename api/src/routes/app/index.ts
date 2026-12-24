import express from 'express';
import { verifyCsrfToken } from '../../middleware/csrf';
import { idempotency } from '../../middleware/idempotency';
import { authenticateUser } from '../../middleware/auth';
import authRoutes from './auth';
import oauthRoutes from './oauth';
import organizationRoutes from './organizations';
import invitationRoutes from './invitations';
import teamRoutes from './teams';
import memberRoutes from './members';
import aiRoutes from './ai';
import profileRoutes from './profile';
import chatRoutes from './chat';
import calendarRoutes from './calendar';
import calendarEntryRoutes from './calendarEntries';
import approvalRoutes from './approvals';
import peopleRoutes from './people';
import employeeRoutes from './employees';
import companyRoutes from './company';
import notificationRoutes from './notifications';
import taskRoutes from './tasks';
import guestRoutes from './guest';
import meetingRoutes from './meetings';
import leaveRoutes from './leave';

// Everything the web app (and Pimon, via the internal key) calls lives under /api/app.
const router = express.Router();

router.use(verifyCsrfToken);
router.use(idempotency);

// Sign-in and session. OAuth start/callback are public; /auth/me and the switcher authenticate
// themselves (they also serve users who have no workspace yet).
router.use('/auth', authRoutes);
router.use('/auth', oauthRoutes);

// Onboarding + workspace settings, and invitations — each route picks its own auth
// (authenticateIdentity for "no workspace yet", authenticateUser inside one, public preview).
router.use('/', organizationRoutes);
router.use('/invitations', invitationRoutes);
// A meeting guest's link (D43): public, the token is the key to one meeting's room only.
router.use('/guest', guestRoutes);

// Business modules — always behind authenticateUser, which pins req.user to one workspace.
router.use('/teams', authenticateUser, teamRoutes);
router.use('/members', authenticateUser, memberRoutes);
router.use('/ai', authenticateUser, aiRoutes);
router.use('/profile', authenticateUser, profileRoutes);
router.use('/chat', authenticateUser, chatRoutes);
router.use('/calendar/entries', authenticateUser, calendarEntryRoutes);
router.use('/calendar', authenticateUser, calendarRoutes);
router.use('/people', authenticateUser, peopleRoutes);
router.use('/approvals', authenticateUser, approvalRoutes);
router.use('/employees', authenticateUser, employeeRoutes);
router.use('/company', authenticateUser, companyRoutes);
router.use('/notifications', authenticateUser, notificationRoutes);
router.use('/tasks', authenticateUser, taskRoutes);
router.use('/meetings', authenticateUser, meetingRoutes);
router.use('/leave', authenticateUser, leaveRoutes);

export default router;
