/** 默认空Core组合。其他宿主提供已验证注册表即可复用同一应用，不改公共内部路由。 */
import { ADMIN_BRAND_NAME, AdminBrandMark } from "@rental-os/platform-admin/shell";
import { createPlatformAdminApplication, lazyAdminPage, type PlatformAgentLandingReaders, type PlatformAgentPageProps } from "@rental-os/platform-admin/application";
import type { ComponentType } from "react";
import { session } from "./session";

const CommerceTenantPage = lazyAdminPage(() => import("@rental-os/platform-admin/commerce").then(m => m.CommerceTenantPage));
const CommerceOperatorPage = lazyAdminPage(() => import("@rental-os/platform-admin/commerce").then(m => m.CommerceOperatorPage));
const CommerceOnboardingPage = lazyAdminPage(() => import("@rental-os/platform-admin/commerce").then(m => m.CommerceOnboardingPage));
const AutomationPage = lazyAdminPage(() => import("@rental-os/platform-admin/automation").then(m => m.AutomationPage));

export function createPublicAdminApp(platformAiPage?: ComponentType, tenantAiPage?: ComponentType,
  agentPage?: ComponentType<PlatformAgentPageProps>, agentLanding?: PlatformAgentLandingReaders) {
  return createPlatformAdminApplication({ brandName: ADMIN_BRAND_NAME, brand: <AdminBrandMark />, session, platformAiPage, tenantAiPage, agentPage, agentLanding, automationPage: AutomationPage,
    commerce: { tenantPage: CommerceTenantPage, operatorPage: CommerceOperatorPage, onboardingPage: CommerceOnboardingPage } });
}
