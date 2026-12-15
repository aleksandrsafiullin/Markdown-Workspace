import { defaultClientConditions, defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// @ts-expect-error process is a nodejs global
const { TAURI_DEV_HOST: host, MW_UPDATE_CHANNEL: channel } = process.env;

// https://vite.dev/config/
export default defineConfig(async () => ({
  plugins: [react()],
  define: {
    "import.meta.env.VITE_MW_MANUAL_BETA": JSON.stringify(
      channel?.trim() === "beta" ? "1" : "0",
    ),
  },
  // Markdown parsing runs both in the WebView and in dedicated workers.
  // Use the worker-safe HTML entity decoder in their shared dependency graph.
  resolve: { conditions: [...defaultClientConditions, "worker"] },
  // Local verification bundles may contain symlinks to other applications.
  // Only scan our entry page when pre-bundling dependencies.
  optimizeDeps: { entries: ["index.html"] },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
