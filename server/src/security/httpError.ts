import type { ErrorRequestHandler } from "express";

export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const safeMessages: Readonly<Record<number, string>> = {
  400: "Invalid request.",
  403: "Request forbidden.",
  404: "Resource not found.",
  413: "Request exceeds its size limit.",
  415: "Unsupported request format.",
};

export const respondToError: ErrorRequestHandler = (error: unknown, _request, response, next) => {
  if (response.headersSent) {
    // Express closes the incomplete stream. Forward only a sanitized failure.
    next(new Error("Response stream failed."));
    return;
  }
  if (response.destroyed) return;
  response.set("Cache-Control", "no-store");
  if (error instanceof HttpError) {
    response.status(error.status).json({ error: error.message });
    return;
  }
  const candidate = typeof error === "object" && error !== null && "status" in error ? error.status : undefined;
  const status = typeof candidate === "number" && Object.hasOwn(safeMessages, candidate) ? candidate : 500;
  if (status === 500) console.error("JusticeOS request failed");
  response.status(status).json({ error: safeMessages[status] ?? "The request could not be completed." });
};
