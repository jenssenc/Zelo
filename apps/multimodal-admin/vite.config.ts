/** 只消费同一固定标准包；构建不读取.env，主题和源码适配由原公共Vite出口提供。 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createRequire } from "node:module";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { CoreDeploymentLockSchema, coreDeploymentHostVersions } from "@rental-os/core-contracts";
import { requireCorePackagePin } from "@rental-os/core-contracts/install";
import { platformAdminVite } from "@rental-os/platform-admin/vite";
export default defineConfig(() => {
  if (!process.env.CORE_DEPLOYMENT_LOCK) throw new Error("多式联运后台需要与API一致的固定CORE_DEPLOYMENT_LOCK");
  const lock = CoreDeploymentLockSchema.parse(JSON.parse(readFileSync(process.env.CORE_DEPLOYMENT_LOCK, "utf8")));
  if (lock.cores.length !== 1 || lock.cores[0].manifest.id !== "multimodal" || lock.dataCapabilities?.length)
    throw new Error("多式联运后台只装配本Core当前已实现的标准包");
  const require = createRequire(import.meta.url), root = resolve(dirname(require.resolve("@rental-os/multimodal-core")), "..");
  const { manifest } = requireCorePackagePin(root, lock.cores[0], coreDeploymentHostVersions(lock));
  const platform = platformAdminVite(), virtual = "\0multimodal-manifest";
  return { envDir: false as const, envPrefix: [], publicDir: platform.publicDir,
    define: { "import.meta.env.VITE_API_BASE_URL": JSON.stringify(process.env.VITE_API_BASE_URL ?? "/api") },
    plugins: [...platform.plugins, { name: "multimodal-fixed-manifest",
      resolveId: (id: string) => id === "virtual:core-manifest" ? virtual : undefined,
      load: (id: string) => id === virtual ? `export default ${JSON.stringify(manifest)};` : undefined }, tailwindcss(), react()],
    css: { postcss: { plugins: platform.postcss } }, resolve: { alias: platform.alias, extensions: platform.extensions },
    // 同仓链接的正式合同输出为CommonJS，开发服务器须预构建这些实际浏览器消费者。
    // 保留正式出口，不把浏览器指到包内源码或引入第二份UI／会话实现。
    optimizeDeps: { include: [
      ...["", "/automation", "/automation/http", "/business-components", "/business-components-http", "/collaboration", "/collaboration/http",
        "/external-webhooks", "/federation", "/github-discovery", "/service-identities"].map(entry => `@rental-os/core-contracts${entry}`),
      ...["", "/automation", "/commerce", "/connectors", "/external-webhooks", "/federation", "/rich-text", "/service-identities", "/subscription"]
        .map(entry => `@rental-os/platform-contracts${entry}`),
      ...["core-package-ports", "core-package-preparation/protocol", "core-package-selection/protocol", "core-package-source-protocol"]
        .map(entry => `@rental-os/platform-core-host/${entry}`),
      "@rental-os/multimodal-core/contracts", "@rental-os/multimodal-core/http"
    ] },
    server: { host: "127.0.0.1", port: 5188, strictPort: true,
      ...(process.env.API_PROXY_TARGET ? { proxy: { "/api": { target: process.env.API_PROXY_TARGET, changeOrigin: true } } } : {}) }
  };
});
