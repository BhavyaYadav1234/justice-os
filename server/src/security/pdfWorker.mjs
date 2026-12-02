import { parentPort, workerData } from "node:worker_threads";
import { PDFParse } from "pdf-parse";

const { files, maxPages, maxCharacters } = workerData;
let pagesLeft = maxPages;
let charactersLeft = maxCharacters;

async function extract() {
  const documents = [];
  for (const data of files) {
    // Reject plainly incomplete PDFs before asking pdf.js to scan for a missing trailer.
    if (!Buffer.from(data.subarray(-4096)).includes("%%EOF")) return { error: "invalid" };
    const parser = new PDFParse({ data, isEvalSupported: false });
    try {
      const { total, pages: firstPage } = await parser.getText({ first: 1 });
      if (!Number.isSafeInteger(total) || total < 1) return { error: "invalid" };
      if (total > pagesLeft) return { error: "limit" };
      pagesLeft -= total;
      const extracted = [];
      for (let pageNumber = 1; pageNumber <= total; pageNumber++) {
        const pages = pageNumber === 1 ? firstPage : (await parser.getText({ partial: [pageNumber] })).pages;
        const text = pages[0]?.text;
        if (typeof text !== "string") return { error: "invalid" };
        charactersLeft -= text.length;
        if (charactersLeft < 0) return { error: "limit" };
        extracted.push({ pageNumber, text });
      }
      documents.push({ pageCount: total, pages: extracted });
    } finally {
      await parser.destroy();
    }
  }
  return { documents };
}

try {
  parentPort.postMessage(await extract());
} catch {
  parentPort.postMessage({ error: "invalid" });
}
