export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export const unauthorized = (message = "Authentication required") =>
  new HttpError(401, "UNAUTHORIZED", message);

export const forbidden = (message = "You do not have permission to do this") =>
  new HttpError(403, "FORBIDDEN", message);

// Used for cross-tenant access too: we answer 404, not 403, so a caller
// cannot learn that a record exists in another organization.
export const notFound = (message = "Not found") => new HttpError(404, "NOT_FOUND", message);

export const badRequest = (message: string) => new HttpError(400, "BAD_REQUEST", message);
