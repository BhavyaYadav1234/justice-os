import type { RequestHandler } from "express";
import multer from "multer";

const maxPdfBytes = 10 * 1024 * 1024;
const pdfSignature = Buffer.from("%PDF-");
const memory = multer.memoryStorage();

class InvalidPdfError extends Error {}

const upload = multer({
  storage: {
    _handleFile(request, file, callback) {
      memory._handleFile(request, file, (error, info) => {
        if (error) {
          callback(error);
          return;
        }
        if (!info?.buffer?.subarray(0, pdfSignature.length).equals(pdfSignature)) {
          callback(new InvalidPdfError(`${file.originalname} is not a PDF.`));
          return;
        }
        callback(null, info);
      });
    },
    _removeFile: memory._removeFile,
  },
  limits: { files: 10, fileSize: maxPdfBytes, fields: 20, parts: 32 },
}).array("documents", 10);

export const pdfUpload: RequestHandler = (request, response, next) => {
  upload(request, response, (error: unknown) => {
    if (error instanceof InvalidPdfError) {
      response.status(400).json({ error: error.message });
    } else if (error) {
      response.status(400).json({ error: "Upload up to 10 PDFs, with a maximum of 10 MB per file." });
    } else {
      next();
    }
  });
};
