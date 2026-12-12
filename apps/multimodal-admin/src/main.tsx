/** 已有公共后台的薄装配；本Core仅登记业务页面，身份、路由、主题和缓存继续由底座管理。 */
import "@rental-os/platform-admin/styles";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerCoreAdminPages } from "@rental-os/core-contracts";
import { ADMIN_BRAND_NAME, AdminBrandMark } from "@rental-os/platform-admin/shell";
import { createPlatformAdminApplication } from "@rental-os/platform-admin/application";
import { createBrowserAdminSession } from "@rental-os/platform-admin/runtime";
import { applyMotionPreference, isMotionReduced } from "@rental-os/platform-admin/motion";
import { MotionGlobalConfig } from "motion/react";
import { createMultimodalAdmin } from "@rental-os/multimodal-core/admin";
import manifest from "virtual:core-manifest";
const registered = registerCoreAdminPages([{ manifest, contribution: createMultimodalAdmin() }]);
if (!registered.ok) throw new Error(registered.issues.map(issue => `${issue.field}: ${issue.message}`).join("\n"));
const session = createBrowserAdminSession({ baseURL: import.meta.env.VITE_API_BASE_URL ?? "/api", storageKey: "zelo:multimodal-admin" });
const App = createPlatformAdminApplication({ brandName: ADMIN_BRAND_NAME, brand: <AdminBrandMark />, session, pages: registered.pages, initialPage: {coreId: "multimodal", pageId: "my-business"} });
applyMotionPreference(); MotionGlobalConfig.skipAnimations = isMotionReduced();
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
if (import.meta.hot) import.meta.hot.dispose(() => session.dispose());
