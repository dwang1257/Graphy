import { crx } from "@crxjs/vite-plugin";
import { buildSync, context, type BuildOptions } from "esbuild";
import { copyFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";
import type { Plugin, PluginOption } from "vite";
import manifest from "./manifest.config.js";

const PAGE_WORLD_OUT = "public/injected.js";

/**
 * The page-world script must be a standalone IIFE served from
 * web_accessible_resources, so it is bundled outside the extension graph.
 */
function pageWorldBundle(minify: boolean): Plugin {
  const options: BuildOptions = {
    entryPoints: ["src/main-world/inject.ts"],
    outfile: PAGE_WORLD_OUT,
    bundle: true,
    format: "iife",
    target: "chrome110",
    minify,
    legalComments: "none",
    logLevel: "warning",
  };
  return {
    name: "graphy:page-world",
    buildStart() {
      buildSync(options);
    },
    async configureServer(server) {
      const outDir = resolve(server.config.root, server.config.build.outDir);
      const watcher = await context({
        ...options,
        plugins: [{
          name: "graphy:page-world-dist",
          setup(build) {
            build.onEnd((result) => {
              if (result.errors.length > 0) return;
              mkdirSync(outDir, { recursive: true });
              copyFileSync(PAGE_WORLD_OUT, resolve(outDir, "injected.js"));
            });
          },
        }],
      });
      await watcher.watch();
      server.httpServer?.once("close", () => void watcher.dispose());
    },
  };
}

function renderBlockingPanelEntry(): Plugin {
  return {
    name: "graphy:render-blocking-panel-entry",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(html, { path }) {
        if (!path.endsWith("src/panel/index.html")) return html;
        return html.replace(/<script type="module"(?![^>]*blocking=)/g, '<script type="module" blocking="render"');
      },
    },
  };
}

export default defineConfig(async ({ command }) => {
  const plugins: PluginOption[] = [pageWorldBundle(command === "build"), crx({ manifest }), renderBlockingPanelEntry()];
  // @preact/preset-vite pulls in Babel + fsevents on import, which can stall
  // `vite build`. Production JSX is handled by Oxc; Prefresh is only for serve.
  if (command === "serve") {
    const { default: preact } = await import("@preact/preset-vite");
    plugins.unshift(preact());
  }
  return {
    plugins,
    oxc: {
      jsx: { runtime: "automatic" as const, importSource: "preact" },
    },
    worker: { format: "es" as const },
    build: {
      target: "chrome110",
      chunkSizeWarningLimit: 2048,
      assetsInlineLimit: 0,
      rollupOptions: {
        // The panel is only referenced from web_accessible_resources, so CRXJS
        // does not pick it up as an entry on its own.
        input: { panel: "src/panel/index.html" },
        output: { chunkFileNames: "assets/[name]-[hash].js" },
      },
    },
  };
});
