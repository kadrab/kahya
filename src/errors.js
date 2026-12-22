/** An error that can be shown to the user as is. `statusCode` becomes the HTTP status. */
export class UserError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}
