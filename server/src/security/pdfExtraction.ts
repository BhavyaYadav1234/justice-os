import { Worker } from "node:worker_threads";
import { z } from "zod";
import { HttpError } from "./httpError.js";

const reply = z.union([
  z.object({ error: z.enum(["invalid", "limit"]) }),
  z.object({ documents: z.array(z.object({
    pageCount: z.number().int().positive(),
    pages: z.array(z.object({ pageNumber: z.number().int().positive(), text: z.string() })),
  })) }),
]);

export async function extractPdfs(files: readonly Buffer[], signal: AbortSignal, timeoutMs = 12_000) {
  signal.throwIfAborted();
  const buffers = files.map((file) => new Uint8Array(file));
  const worker = new Worker(new URL("./pdfWorker.mjs", import.meta.url), {
    workerData: { files: buffers, maxPages: 100, maxCharacters: 200_000 },
    transferList: buffers.map(({ buffer }) => buffer),
    resourceLimits: { maxOldGenerationSizeMb: 128 },
  });

  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  try {
    const result = reply.parse(await new Promise<unknown>((resolve, reject) => {
      timer = setTimeout(() => reject(new HttpError(413, "PDF processing exceeded its time limit.")), timeoutMs);
      abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort();
      worker.once("message", resolve);
      worker.once("error", () => reject(new HttpError(413, "PDF processing exceeded its resource limits.")));
      worker.once("exit", () => reject(new HttpError(400, "Could not read the uploaded PDFs.")));
    }));
    if ("error" in result) {
      if (result.error === "limit") throw new HttpError(413, "PDFs exceed the page or extracted text limit.");
      throw new HttpError(400, "Could not read the uploaded PDFs. Try unlocked PDFs.");
    }
    if (result.documents.length !== files.length) throw new Error("PDF worker returned an inconsistent result");
    return result.documents;
  } finally {
    clearTimeout(timer);
    if (abort) signal.removeEventListener("abort", abort);
    await worker.terminate();
  }
}
