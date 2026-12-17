/** Optional platform and tenant AI settings on the same verified browser session. */
import { lazyAdminPage } from "@rental-os/platform-admin/application";
import { createPublicAiWorkCenterLanding, createPublicAiWorkCenterPage } from "@rental-os/ai-native-admin/work-center";
import { createPublicAdminApp } from "./App";
import { mountPublicAdmin } from "./main";
import { session } from "./session";

const PlatformSettings = lazyAdminPage(() => import("@rental-os/ai-native-admin/platform-model-settings/public-application")
  .then(m => m.createPublicPlatformModelSettingsPage(session.runtime, { finance: true })));
const TenantSettings = lazyAdminPage(() => import("@rental-os/ai-native-admin/tenant-model-settings/public-application")
  .then(m => m.createPublicTenantModelSettingsPage(session.runtime)));

mountPublicAdmin(createPublicAdminApp(PlatformSettings, TenantSettings,
  createPublicAiWorkCenterPage(session.runtime), createPublicAiWorkCenterLanding(session.runtime)));
