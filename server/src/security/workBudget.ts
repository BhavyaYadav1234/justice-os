import type { Request, RequestHandler, Response } from "express";
import { HttpError } from "./httpError.js";

export function createWorkBudget(maxConcurrent: number) {
  let active = 0;
  const slots = new WeakMap<object, { controller: AbortController; working: boolean; release: () => void }>();
  const acquire: RequestHandler = (request, response, next) => {
    if (active >= maxConcurrent) {
      next(new HttpError(429, "Document processing is busy. Try again shortly."));
      return;
    }
    active++;
    const controller = new AbortController();
    const slot = { controller, working: false, release };
    slots.set(request, slot);
    function release() {
      if (!slots.delete(request)) return;
      clearTimeout(bodyTimeout);
      response.off("finish", closed);
      response.off("close", closed);
      active--;
    }
    function closed() {
      if (!response.writableFinished) controller.abort();
      if (!slot.working) release();
    }
    const bodyTimeout = setTimeout(() => {
      if (!request.complete) request.destroy();
    }, 20_000);
    response.once("finish", closed);
    response.once("close", closed);
    next();
  };
  function run<Params>(handler: (request: Request<Params>, response: Response, signal: AbortSignal) => Promise<void>) {
    return async (request: Request<Params>, response: Response) => {
      const slot = slots.get(request);
      if (!slot || response.destroyed) return;
      slot.working = true;
      try {
        await handler(request, response, slot.controller.signal);
      } finally {
        slot.release();
      }
    };
  }
  return { acquire, run };
}
