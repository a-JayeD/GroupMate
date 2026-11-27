/**
 * Authentication guards for API routes.
 */
const students = require('../services/students');
const { unauthorized, forbidden } = require('../utils/httpError');

/** Requires a logged-in student and loads them into `req.user` (fresh from the database). */
async function requireAuth(req, res, next) {
  const userId = req.session?.userId;
  if (!userId) return next(unauthorized());
  const user = await students.findById(userId);
  if (!user) {
    // The account no longer exists — end the stale session.
    req.session.destroy(() => {});
    return next(unauthorized());
  }
  req.user = user;
  return next();
}

/** Group features need a name, department and batch first. */
function requireProfile(req, res, next) {
  const u = req.user;
  if (!u.full_name || !u.department || !u.batch) {
    return next(forbidden('Please complete your profile first.', 'PROFILE_INCOMPLETE'));
  }
  return next();
}

module.exports = { requireAuth, requireProfile };
