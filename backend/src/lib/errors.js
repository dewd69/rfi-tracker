/**
 * Custom application error carrying an HTTP status code and machine-readable error code.
 */
export class AppError extends Error {
  /**
   * @param {string} message Human-readable error explanation.
   * @param {number} [status=500] HTTP status code.
   * @param {string} [code='INTERNAL_ERROR'] Machine-readable error code.
   */
  constructor(message, status = 500, code = 'INTERNAL_ERROR') {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, AppError);
    }
  }
}

/**
 * Creates a 400 Bad Request AppError.
 *
 * @param {string} msg
 * @param {string} [code='BAD_REQUEST']
 * @returns {AppError}
 */
export function badRequest(msg, code = 'BAD_REQUEST') {
  return new AppError(msg, 400, code);
}

/**
 * Creates a 403 Forbidden AppError.
 *
 * @param {string} msg
 * @param {string} [code='FORBIDDEN']
 * @returns {AppError}
 */
export function forbidden(msg, code = 'FORBIDDEN') {
  return new AppError(msg, 403, code);
}

/**
 * Creates a 404 Not Found AppError.
 *
 * @param {string} msg
 * @param {string} [code='NOT_FOUND']
 * @returns {AppError}
 */
export function notFound(msg, code = 'NOT_FOUND') {
  return new AppError(msg, 404, code);
}

/**
 * Creates a 409 Conflict AppError.
 *
 * @param {string} msg
 * @param {string} [code='CONFLICT']
 * @returns {AppError}
 */
export function conflict(msg, code = 'CONFLICT') {
  return new AppError(msg, 409, code);
}