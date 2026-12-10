import { fileURLToPath, URL } from "node:url";

import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

export default defineConfig({
  base: "/admin/",
  plugins: [vue()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  root: fileURLToPath(new URL(".", import.meta.url)),
  optimizeDeps: {
    include: [
      "vue3-apexcharts/core",
      "apexcharts/core",
      "apexcharts/bar",
      "apexcharts/donut",
      "apexcharts/line",
      "apexcharts/features/keyboard",
      "apexcharts/features/legend",
    ],
  },
  server: {
    proxy: {
      "/admin/api": "http://127.0.0.1:3001",
    },
  },
});
