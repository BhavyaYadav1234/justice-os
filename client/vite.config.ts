import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const fromClient = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    fs: {
      allow: [
        fromClient("./index.html"),
        fromClient("./src"),
        fromClient("./node_modules"),
        fromClient("../node_modules"),
        fromClient("../server/src/apiContracts.ts"),
        fromClient("../server/src/engines/readinessScorer.ts"),
        fromClient("../server/src/engines/escalationNavigator.ts"),
        fromClient("../server/src/engines/chronologyValidator.ts"),
      ],
      deny: [
        ".env", ".env.*", "*.{crt,pem,key}", "**/.git/**",
        "**/justice-os-uploads/**", "**/*.{pdf,sqlite,sqlite3,db}", "**/*.{sqlite,sqlite3,db}-*",
      ],
    },
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${process.env.PORT ?? 3001}`,
        changeOrigin: false,
      },
    },
  },
});
