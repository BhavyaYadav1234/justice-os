import { join, resolve } from "node:path";

export function resolveDataPaths(env: NodeJS.ProcessEnv, cwd = process.cwd()) {
  const defaultDirectory = env.NODE_ENV === "production" ? "/app/data" : "./data";
  const dataDirectory = resolve(cwd, env.DATA_DIR ?? defaultDirectory);

  return {
    dataDirectory,
    databasePath: join(dataDirectory, "justice-os.sqlite"),
    uploadsDirectory: join(dataDirectory, "justice-os-uploads"),
  };
}
