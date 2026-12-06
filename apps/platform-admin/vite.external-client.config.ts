/** 显式客户管理宿主；构建不读.env，开发只代理获配置的回环API，保留前端Host供官网权威核定。 */
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { platformAdminVite } from "../../packages/platform-admin/config/vite";

export default defineConfig(() => {
  const platform = platformAdminVite(), api = new URL(process.env.ZELO_EXTERNAL_CLIENT_API_ORIGIN ?? "http://127.0.0.1:3092");
  const port = Number(process.env.ZELO_EXTERNAL_CLIENT_ADMIN_PORT ?? 5178);
  if (api.protocol !== "http:" || !["127.0.0.1", "[::1]"].includes(api.hostname) || api.pathname !== "/" || api.search || api.hash
    || api.username || api.password || !Number.isSafeInteger(port) || port < 1024 || port > 65535) throw new Error("须指定有效回环API和独立客户管理端口");
  return { envDir: false as const, envPrefix: [], publicDir: platform.publicDir,
    plugins: [{ name: "external-client-management-entry", transformIndexHtml: { order: "pre" as const,
      handler: (html: string) => html.replace("/src/start.tsx", "/src/start-external-client.tsx") } }, ...platform.plugins, tailwindcss(), react()],
    css: { postcss: { plugins: platform.postcss } }, resolve: { alias: platform.alias, extensions: platform.extensions, dedupe: ["react", "react-dom"] },
    optimizeDeps: { ...platform.optimizeDeps, entries: ["src/start-external-client.tsx"] },
    server: { host: "127.0.0.1", port, strictPort: true, proxy: { "/api": { target: api.origin, changeOrigin: false } } },
    build: { outDir: "dist-external-client" } };
});
