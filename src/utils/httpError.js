/**
 * An error that carries an HTTP status code and a user-friendly message.
 * Throw it anywhere in a route or service; the error middleware turns it
 * into a JSON response: { error: message, code }.
 */
class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const badRequest = (message, code) => new HttpError(400, message, code);
const unauthorized = (message = 'Please log in to continue.') => new HttpError(401, message, 'UNAUTHENTICATED');
const forbidden = (message = 'You do not have permission to do that.', code) => new HttpError(403, message, code);
const notFound = (message = 'Not found.') => new HttpError(404, message, 'NOT_FOUND');
const conflict = (message, code) => new HttpError(409, message, code);

module.exports = { HttpError, badRequest, unauthorized, forbidden, notFound, conflict };
