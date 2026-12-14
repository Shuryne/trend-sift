import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const proxy = {
  "^/(api/|github(?:/|$|\\?)|repos(?:$|\\?)|repo/|hacker-news|archive|robots\\.txt|sitemap\\.xml|assets/)":
    "http://127.0.0.1:8000",
};

export default defineConfig({
  plugins: [react()],
  // Production serves static files under /assets; hash icons with the other assets.
  build: {
    assetsInlineLimit: 0,
    manifest: true,
    rollupOptions: { input: ["index.html", "src/repositories.ts"] },
  },
  server: {
    port: 8111,
    strictPort: true,
    proxy,
  },
  // Preview the same rendered HTML and response codes as the single-service deployment.
  preview: {
    port: 8111,
    strictPort: true,
    proxy: { "/": "http://127.0.0.1:8000" },
  },
});
