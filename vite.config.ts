import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Browsers keep documents per address, port included. If the port moved between runs, the
// documents would seem to be gone, so it is fixed and the server refuses to start elsewhere.
const server = {
  port: 3840,
  strictPort: true,
  // Browsers let the model use several threads only on pages that keep to themselves like this.
  headers: {
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "require-corp",
  },
};

export default defineConfig({
  base: "./", // works from any folder of a static host
  plugins: [react()],
  worker: { format: "es" },
  build: { rollupOptions: { input: ["index.html", "loom.html"] } },
  server,
  preview: server,
});
