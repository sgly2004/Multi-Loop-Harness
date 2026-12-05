import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(root, "src"),
      "@collwe/shared": path.resolve(root, "../reference/collwe/packages/shared/src/index.ts"),
      lexical: path.resolve(root, "node_modules/lexical/Lexical.mjs"),
      zod: path.resolve(root, "node_modules/zod"),
    },
  },
  server: {
    port: 5174,
    strictPort: true,
    proxy: {
      "/api": "http://127.0.0.1:3180",
    },
  },
});
