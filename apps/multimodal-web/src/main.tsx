/// <reference types="vite/client" />
/** 站点租户来自受信构建配置，URL和本机缓存不能选择身份、API或业务范围。 */
import { createRoot } from "react-dom/client";
import { createMultimodalBrowserWebsite } from "./browser";

declare const MULTIMODAL_WEBSITE_TENANT: string;
declare const MULTIMODAL_WEBSITE_TRANSPORT_TASKS: boolean;
const element = document.getElementById("root");
if (!element) throw new Error("货主站缺少原挂载节点");
const website = createMultimodalBrowserWebsite({ tenantCode: MULTIMODAL_WEBSITE_TENANT, transportTasks: MULTIMODAL_WEBSITE_TRANSPORT_TASKS });
const root = createRoot(element), Website = website.Website;
root.render(<Website />);
void website.refresh();
if (import.meta.hot) import.meta.hot.dispose(() => { root.unmount(); website.dispose(); });
