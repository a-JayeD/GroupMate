/**
 * Builds the Express application: one service that serves both the
 * REST API (/api/...) and the static frontend (public/).
 */
const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const session = require('express-session');
const PgSession = require('connect-pg-simple')(session);

const { config, publicConfig } = require('./config');
const { getPool, query } = require('./db/pool');
const { requireAuth, requireProfile } = require('./middleware/auth');
const { apiLimiter, sameOriginOnly } = require('./middleware/security');
const { apiNotFound, errorHandler } = require('./middleware/errors');
const { createAuthRouter } = require('./routes/auth');
const { createProfileRouter } = require('./routes/profile');
const catalogRoutes = require('./routes/catalog');
const groupRoutes = require('./routes/groups');
const requestRoutes = require('./routes/requests');
const notificationRoutes = require('./routes/notifications');
const { createConsoleMailer } = require('./services/mailer');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

// Pages that need a logged-in student, and pages only for visitors.
const PROTECTED_PAGES = new Set([
  '/dashboard',
  '/group',
  '/create-group',
  '/my-groups',
  '/my-requests',
  '/notifications',
  '/profile',
  '/complete-profile',
]);
const GUEST_PAGES = new Set(['/login', '/register', '/forgot-password']);

function createApp({ storage = null, mailer = createConsoleMailer() } = {}) {
  const app = express();

  // Render (and most hosts) sit behind a proxy: needed for secure cookies and correct client IPs.
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'blob:', ...(config.supabaseUrl ? [config.supabaseUrl] : [])],
          connectSrc: ["'self'"],
          fontSrc: ["'self'", 'data:'],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          formAction: ["'self'"],
          baseUri: ["'self'"],
          upgradeInsecureRequests: config.isProduction ? [] : null,
        },
      },
    })
  );

  // Static assets (CSS, JS, images) are served before sessions so they never touch the database.
  const assets = express.static(PUBLIC_DIR, { index: false });
  app.use((req, res, next) => (/\.html?$/i.test(req.path) ? next() : assets(req, res, next)));

  app.use(express.json({ limit: '50kb' }));

  app.use(
    session({
      store: new PgSession({
        pool: getPool(),
        tableName: 'session',
        createTableIfMissing: false,
        disableTouch: true,
        pruneSessionInterval: config.isTest || process.env.VERCEL ? false : 60 * 15,
      }),
      name: 'pm.sid',
      secret: config.sessionSecret,
      resave: false,
      saveUninitialized: false,
      cookie: {
        httpOnly: true,
        secure: config.isProduction, // HTTPS-only cookies in production
        sameSite: 'lax',
        maxAge: config.sessionMaxAgeDays * 24 * 60 * 60 * 1000,
      },
    })
  );

  // ------------------------------------------------------------------
  // API
  // ------------------------------------------------------------------
  app.use('/api', apiLimiter, sameOriginOnly);

  app.get('/api/health', async (req, res) => {
    await query('SELECT 1');
    res.json({ status: 'ok' });
  });
  app.get('/api/config', (req, res) => res.json(publicConfig()));
  app.use('/api/auth', createAuthRouter({ mailer }));

  // Everything below requires a logged-in student.
  app.use('/api', requireAuth);
  app.use('/api/profile', createProfileRouter({ storage }));
  app.use('/api/notifications', notificationRoutes);
  app.use('/api', catalogRoutes);

  // Group features also require a completed profile.
  app.use('/api', requireProfile, groupRoutes, requestRoutes);
  app.use('/api', apiNotFound);

  // ------------------------------------------------------------------
  // Pages
  // ------------------------------------------------------------------
  app.get('/', (req, res) => res.redirect(req.session.userId ? '/dashboard' : '/login'));

  app.use((req, res, next) => {
    if (req.method !== 'GET') return next();
    const page = req.path.replace(/\.html$/i, '');
    const loggedIn = Boolean(req.session.userId);
    if (PROTECTED_PAGES.has(page) && !loggedIn) {
      return res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);
    }
    if (GUEST_PAGES.has(page) && loggedIn) return res.redirect('/dashboard');
    return next();
  });

  app.use(
    express.static(PUBLIC_DIR, {
      index: false,
      extensions: ['html'],
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
      },
    })
  );

  app.use((req, res) => res.status(404).sendFile(path.join(PUBLIC_DIR, '404.html')));
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
