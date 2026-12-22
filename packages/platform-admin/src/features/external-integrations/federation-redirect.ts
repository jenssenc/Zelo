import type { PlatformLoginResponse } from "@rental-os/platform-contracts";
import type { FederationBrowserStart } from "@rental-os/platform-contracts/federation";
import type { createBrowserAdminSession } from "../../runtime";

export interface FederationLoginPageProps {
  session: ReturnType<typeof createBrowserAdminSession>;
  onLoginStart?(result: FederationBrowserStart, tenantCode: string): void;
  tenantCode?: string;
  brandName: string;
  onSignedIn(result: PlatformLoginResponse): void;
}

/** URL仅来自已登记服务端协议开始响应；不读取query/claim提供的跳转。 */
export function continueFederation(start: FederationBrowserStart) {
  const target = new URL(start.redirect);
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(target.hostname);
  if (target.username || target.password || !(target.protocol === "https:" || target.protocol === "http:" && local)) throw new Error("federation_redirect_rejected");
  window.location.assign(target.href);
}
