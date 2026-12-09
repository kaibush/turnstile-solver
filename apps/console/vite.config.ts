import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

const proxyTarget = process.env.VITE_API_TARGET || "http://127.0.0.1:8191"

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  server: {
    host: "0.0.0.0",
    port: 5178,
    proxy: {
      "/api": { target: proxyTarget, changeOrigin: true },
      "/solve": { target: proxyTarget, changeOrigin: true },
      "/turnstile": { target: proxyTarget, changeOrigin: true },
      "/result": { target: proxyTarget, changeOrigin: true },
      "/createTask": { target: proxyTarget, changeOrigin: true },
      "/getTaskResult": { target: proxyTarget, changeOrigin: true },
      "/cf_clearance": { target: proxyTarget, changeOrigin: true },
      "/health": { target: proxyTarget, changeOrigin: true },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 900,
  },
})
