import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:8787",
      "/mcp": "http://localhost:8787",
      "/openapi.json": "http://localhost:8787",
      "/collab": {
        target: "ws://localhost:8787",
        ws: true
      }
    }
  },
  build: {
    target: "esnext",
    outDir: "dist",
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return;
          if (id.includes("react-dom") || id.includes("/react/")) return "react";
          if (id.includes("yjs") || id.includes("y-indexeddb") || id.includes("@hocuspocus") || id.includes("lib0")) {
            return "collab";
          }
          if (id.includes("roughjs") || id.includes("perfect-freehand") || id.includes("rbush")) return "canvas";
          if (id.includes("lucide-react")) return "icons";
          if (id.includes("zod")) return "zod";
        }
      }
    }
  }
});
