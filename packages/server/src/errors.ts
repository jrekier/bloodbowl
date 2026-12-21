/** An error with the HTTP status the client should get. */
export class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
