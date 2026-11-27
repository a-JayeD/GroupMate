/**
 * Security middleware: rate limits and a same-origin check for state-changing requests.
 */
const rateLimit = require('express-rate-limit');
const { config } = require('../config');

const json429 = (message) => (req, res) => res.status(429).json({ error: message, code: 'RATE_LIMITED' });

// Tests run hundreds of requests from one IP, so limits are relaxed there.
const scale = (n) => (config.isTest ? n * 1000 : n);

/** Failed logins only: 10 per 15 minutes per IP. */
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: scale(10),
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: json429('Too many login attempts. Please wait 15 minutes and try again.'),
});

const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: scale(10),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: json429('Too many accounts created from this network. Please try again later.'),
});

const uploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: scale(20),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: json429('Too many uploads. Please try again later.'),
});

/** General ceiling for the whole API. */
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: scale(600),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: json429('Too many requests. Please slow down and try again shortly.'),
});

/**
 * Defence in depth against cross-site request forgery: browsers always send an
 * Origin header on cross-site POST/PUT/DELETE, so reject any that don't match.
 * (Session cookies are also SameSite=Lax.)
 */
function sameOriginOnly(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (!origin) return next();
  try {
    if (new URL(origin).host === req.get('host')) return next();
  } catch {
    /* invalid origin header */
  }
  return res.status(403).json({ error: 'Cross-site request blocked.', code: 'BAD_ORIGIN' });
}

module.exports = { loginLimiter, registerLimiter, uploadLimiter, apiLimiter, sameOriginOnly };
