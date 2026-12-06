/** 同源官网构建复用公共UI适配；不读.env。开发代理保留原Host，不占用现有Agent端口。 */
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { platformAdminVite } from "../../../packages/platform-admin/config/vite";
export default defineConfig(() => {
  const platform = platformAdminVite(), api = new URL(process.env.ZELO_EXTERNAL_CLIENT_API_ORIGIN ?? "http://127.0.0.1:3092");
  const port = Number(process.env.ZELO_EXTERNAL_CLIENT_WEB_PORT ?? 5179);
  if (api.protocol !== "http:" || !["127.0.0.1", "[::1]"].includes(api.hostname) || api.pathname !== "/" || api.search || api.hash || api.username || api.password
    || !Number.isSafeInteger(port) || port < 1024 || port > 65535) throw new Error("须指定有效回环API和独立官网端口");
  return { envDir: false as const, envPrefix: [], publicDir: platform.publicDir, plugins: [...platform.plugins, tailwindcss(), react()],
    css: { postcss: { plugins: platform.postcss } }, resolve: { alias: platform.alias, extensions: platform.extensions },
    server: { host: "127.0.0.1", port, strictPort: true, proxy: { "/api": { target: api.origin, changeOrigin: false } } }, build: { outDir: "dist" } };
});
