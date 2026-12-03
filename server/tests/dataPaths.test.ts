import { describe, expect, it } from "vitest";
import { resolveDataPaths } from "../src/dataPaths.js";

describe("persistent data paths", () => {
  it("uses DATA_DIR for both SQLite and uploaded PDFs", () => {
    expect(resolveDataPaths({ DATA_DIR: "/srv/justice-os" }, "/workspace")).toEqual({
      dataDirectory: "/srv/justice-os",
      databasePath: "/srv/justice-os/justice-os.sqlite",
      uploadsDirectory: "/srv/justice-os/justice-os-uploads",
    });
  });

  it("defaults to ./data for local development and /app/data in production", () => {
    expect(resolveDataPaths({ NODE_ENV: "development" }, "/workspace")).toEqual({
      dataDirectory: "/workspace/data",
      databasePath: "/workspace/data/justice-os.sqlite",
      uploadsDirectory: "/workspace/data/justice-os-uploads",
    });
    expect(resolveDataPaths({ NODE_ENV: "production" }, "/workspace")).toEqual({
      dataDirectory: "/app/data",
      databasePath: "/app/data/justice-os.sqlite",
      uploadsDirectory: "/app/data/justice-os-uploads",
    });
  });
});
