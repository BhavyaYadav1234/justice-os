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
          callback(new InvalidPdfError("The uploaded file is not a PDF."));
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
  if (!request.is("multipart/form-data")) {
    response.status(415).json({ error: "Send documents as multipart form data." });
    return;
  }
  upload(request, response, (error: unknown) => {
    if (error instanceof InvalidPdfError) {
      response.status(415).json({ error: error.message });
    } else if (error instanceof multer.MulterError &&
      ["LIMIT_FILE_SIZE", "LIMIT_FILE_COUNT", "LIMIT_FIELD_COUNT", "LIMIT_FIELD_VALUE",
        "LIMIT_FIELD_KEY", "LIMIT_PART_COUNT"].includes(error.code)) {
      response.status(413).json({ error: "Upload up to 10 PDFs, with a maximum of 10 MB per file." });
    } else if (error) {
      response.status(400).json({ error: "Invalid multipart upload." });
    } else {
      next();
    }
  });
};
