/**
 * Error handling: every error becomes a JSON response { error, code }.
 * Unexpected errors are logged on the server and hidden from the client.
 */
const multer = require('multer');
const { HttpError } = require('../utils/httpError');

function apiNotFound(req, res) {
  res.status(404).json({ error: 'API endpoint not found.', code: 'NOT_FOUND' });
}

// Express recognises error handlers by their four arguments.
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message, code: err.code });
  }
  if (err instanceof multer.MulterError) {
    const message = err.code === 'LIMIT_FILE_SIZE' ? 'That image is too large.' : 'The upload could not be processed.';
    return res.status(400).json({ error: message, code: err.code });
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'The request body is not valid JSON.', code: 'BAD_JSON' });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'The request is too large.', code: 'TOO_LARGE' });
  }
  if (err.code === '23505') {
    return res.status(409).json({ error: 'That conflicts with existing data. Please refresh and try again.', code: 'CONFLICT' });
  }
  if (err.code === '40P01' || err.code === '40001') {
    return res.status(409).json({ error: 'Someone else changed this at the same moment. Please try again.', code: 'RETRY' });
  }

  console.error(`[error] ${req.method} ${req.originalUrl}`, err);
  return res.status(500).json({ error: 'Something went wrong on our side. Please try again.', code: 'SERVER_ERROR' });
}

module.exports = { apiNotFound, errorHandler };
