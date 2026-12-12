import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@shared": path.resolve(__dirname, "../src/dashboard/shared"),
    },
  },
  server: {
    port: 5174,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:4170",
        changeOrigin: true,
      },
      "/ws": {
        target: "ws://127.0.0.1:4170",
        ws: true,
      },
    },
  },
  build: {
    outDir: "dist",
    rollupOptions: {
      output: {
        manualChunks: {
          // Core vendor chunks
          "vendor-react": ["react", "react-dom", "react-router-dom"],
          "vendor-query": ["@tanstack/react-query"],
          "vendor-state": ["zustand"],
          "vendor-form": ["react-hook-form", "@hookform/resolvers", "zod"],
          "vendor-ui": ["clsx", "tailwind-merge", "class-variance-authority", "lucide-react", "date-fns"],
          "vendor-dnd": ["@dnd-kit/core", "@dnd-kit/sortable", "@dnd-kit/utilities"],
          "vendor-radix": [
            "@radix-ui/react-dialog",
            "@radix-ui/react-dropdown-menu",
            "@radix-ui/react-popover",
            "@radix-ui/react-select",
            "@radix-ui/react-slider",
            "@radix-ui/react-slot",
            "@radix-ui/react-switch",
            "@radix-ui/react-tabs",
            "@radix-ui/react-tooltip",
            "@radix-ui/react-checkbox",
          ],
          // Feature chunks (loaded on demand)
          "feature-charts": ["recharts"],
          "feature-flow": ["@xyflow/react"],
          "feature-viewer": ["react-zoom-pan-pinch"],
          "feature-table": ["@tanstack/react-table", "@tanstack/react-virtual"],
          "feature-cmdk": ["cmdk"],
          "feature-resizable": ["react-resizable-panels"],
          "feature-sonner": ["sonner"],
        },
        // Ensure assets are properly hashed
        assetFileNames: "assets/[name]-[hash][extname]",
        chunkFileNames: "assets/[name]-[hash].js",
        entryFileNames: "assets/[name]-[hash].js",
      },
    },
    // Increase chunk size warning limit to 800kb (from default 500kb)
    chunkSizeWarningLimit: 800,
    // Generate sourcemaps for production debugging
    sourcemap: true,
    // Minify with terser for better compression
    minify: "terser",
    terserOptions: {
      compress: {
        drop_console: true,
        drop_debugger: true,
      },
    },
  },
});
