import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      registerType: "prompt",
      injectRegister: false,
      includeAssets: ["icons/*"],
      manifest: {
        name: "Ponica — Jurnal Hidroponik",
        short_name: "Ponica",
        description:
          "Jurnal hidroponik dan jadual berturutan untuk penanam rumah Malaysia. Hydroponic log and zero-gap succession schedule for Malaysian home growers.",
        lang: "ms",
        dir: "ltr",
        start_url: "/",
        scope: "/",
        display: "standalone",
        orientation: "any",
        theme_color: "#1d5a43",
        background_color: "#f7f4ea",
        categories: ["productivity", "utilities", "lifestyle"],
        icons: [
          { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "/icons/maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
          { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
        screenshots: [
          {
            src: "/screenshots/mobile-hari-ini.png",
            sizes: "390x844",
            type: "image/png",
            form_factor: "narrow",
            label: "Hari Ini — tindakan dan jadual berturutan",
          },
          {
            src: "/screenshots/desktop-hari-ini.png",
            sizes: "1440x900",
            type: "image/png",
            form_factor: "wide",
            label: "Hari Ini — paparan desktop",
          },
        ],
      },
      injectManifest: {
        globPatterns: ["**/*.{js,css,html,svg,png,webp,woff2,ico,webmanifest}"],
        // Install screenshots are manifest-only assets; keep them out of the offline precache.
        globIgnores: ["screenshots/**"],
        maximumFileSizeToCacheInBytes: 1_500_000,
      },
      devOptions: { enabled: false },
    }),
  ],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": { target: "http://127.0.0.1:8787", changeOrigin: true },
    },
  },
  preview: {
    port: 4173,
    proxy: {
      "/api": { target: "http://127.0.0.1:8787", changeOrigin: true },
    },
  },
  build: {
    target: "es2022",
    sourcemap: false,
  },
});
