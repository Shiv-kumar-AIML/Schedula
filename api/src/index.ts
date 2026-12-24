import 'dotenv/config';
import crypto from 'crypto';
import http from 'http';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import swaggerSpec from './swagger';
import { ensureCsrfCookie } from './middleware/csrf';
import appRoutes from './routes/app';
import { initRealtime } from './realtime/socket';
import { prisma } from './lib/prisma';
import { typingRecipients } from './services/ChatService';
import { startMaintenance, stopMaintenance } from './jobs/scheduler';
import { closeRedis } from './lib/redis';
import { MeetingError, handleVideoWebhook } from './services/MeetingService';

const app = express();
app.set('trust proxy', 1);
const port = Number(process.env.PORT) || 5010;

app.use(helmet());

const allowedOrigins = (process.env.ALLOWED_ORIGINS || 'http://localhost:4051,http://localhost:5173')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

app.use(
  cors({
    origin: (origin, callback) => {
      // No Origin = same-origin, server-to-server (ai-service) or tools like curl.
      if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
      callback(new Error('Not allowed by CORS'));
    },
    credentials: true,
  }),
);
app.use(cookieParser());
app.use(ensureCsrfCookie);
app.use(express.json({ limit: '100kb' }));

// LiveKit's webhooks (room closed → meeting ended). No session: LiveKit signs each call with our
// API secret, and the signature (with a hash of this exact body) is checked before anything runs.
app.post('/api/livekit/webhook', express.raw({ type: 'application/webhook+json', limit: '64kb' }), async (req, res) => {
  try {
    await handleVideoWebhook(Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '', req.get('Authorization'));
    return res.status(200).json({ ok: true });
  } catch (error) {
    if (error instanceof MeetingError) return res.status(error.status).json({ message: error.message });
    console.error('Error in POST /api/livekit/webhook:', error);
    return res.status(500).json({ message: 'Webhook failed' });
  }
});

// API docs expose the whole surface, so they need both the flag AND basic-auth credentials.
if (process.env.ENABLE_API_DOCS === 'true') {
  const user = process.env.API_DOCS_USERNAME;
  const pass = process.env.API_DOCS_PASSWORD;
  if (!user || !pass) {
    console.warn('ENABLE_API_DOCS is true but API_DOCS_USERNAME/API_DOCS_PASSWORD are not set — /api-docs will not be mounted.');
  } else {
    const safeEqual = (a: string, b: string) => {
      const x = Buffer.from(a);
      const y = Buffer.from(b);
      return x.length === y.length && crypto.timingSafeEqual(x, y);
    };
    const docsAuth = (req: Request, res: Response, next: NextFunction) => {
      const [scheme, encoded] = (req.headers.authorization || '').split(' ');
      if (scheme === 'Basic' && encoded) {
        const [u = '', p = ''] = Buffer.from(encoded, 'base64').toString('utf8').split(':');
        if (safeEqual(u, user) && safeEqual(p, pass)) return next();
      }
      res.set('WWW-Authenticate', 'Basic realm="API Docs"');
      return res.status(401).send('Authentication required');
    };
    app.use('/api-docs', helmet({ contentSecurityPolicy: false }), docsAuth, swaggerUi.serve, swaggerUi.setup(swaggerSpec));
  }
}

app.use('/api/app', appRoutes);

/**
 * @openapi
 * /health:
 *   get:
 *     description: Liveness check
 *     responses:
 *       200:
 *         description: The API process is up
 */
app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok', service: 'skedula-api' });
});

// Only listen when run directly — tests import `app` and drive it with supertest.
if (require.main === module) {
  for (const name of ['INTERNAL_SERVICE_KEY', 'JWT_SECRET', 'TOKEN_ENCRYPTION_KEY']) {
    if (!process.env[name]) throw new Error(`FATAL: ${name} must be set`);
  }
  process.on('unhandledRejection', (reason) => {
    console.error('Unhandled promise rejection (process kept running):', reason);
  });
  // One HTTP server for REST and Socket.IO (chat push), so they share the port and cookies.
  const server = http.createServer(app);
  const io = initRealtime(server, allowedOrigins, typingRecipients);
  server.listen(port, () => {
    console.log(`Skedula API listening on port ${port} (REST + realtime${process.env.REDIS_URL ? ', Redis' : ''})`);
  });
  startMaintenance().catch((error) => console.error('Maintenance jobs did not start:', error));

  // Finish in-flight work on deploy/restart: stop taking jobs, then close connections.
  let closing = false;
  const shutdown = (signal: string) => {
    if (closing) return;
    closing = true;
    console.log(`${signal} received, shutting down`);
    const force = setTimeout(() => process.exit(1), 10_000);
    force.unref();
    // io.close() disconnects sockets and closes the HTTP server; the callback runs once the
    // in-flight requests have finished (or the force timer above ends it).
    void new Promise<void>((resolve) => io.close(() => resolve()))
      .then(stopMaintenance)
      .then(closeRedis)
      .then(() => prisma.$disconnect())
      .catch((error) => console.error('Shutdown error:', error))
      .finally(() => process.exit(0));
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

export default app;
