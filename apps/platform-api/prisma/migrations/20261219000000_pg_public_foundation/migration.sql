-- CreateEnum
CREATE TYPE "TenantStatus" AS ENUM ('active', 'frozen', 'disabled');

-- CreateEnum
CREATE TYPE "OrganizationType" AS ENUM ('operator', 'car_shop', 'store', 'station');

-- CreateEnum
CREATE TYPE "RoleScope" AS ENUM ('operator', 'car_shop', 'store', 'station');

-- CreateEnum
CREATE TYPE "SystemDataScope" AS ENUM ('all', 'organization', 'store', 'own');

-- CreateEnum
CREATE TYPE "PermissionKind" AS ENUM ('menu', 'action', 'button');

-- CreateEnum
CREATE TYPE "ConfigStatus" AS ENUM ('draft', 'effective', 'archived');

-- CreateEnum
CREATE TYPE "SubscriptionPlan" AS ENUM ('standard', 'pro');

-- CreateEnum
CREATE TYPE "SubscriptionSource" AS ENUM ('sale', 'pilot', 'historical_register', 'temp_extension');

-- CreateEnum
CREATE TYPE "SubscriptionSegmentStatus" AS ENUM ('current', 'scheduled', 'historical');

-- CreateEnum
CREATE TYPE "FeatureReleaseStatus" AS ENUM ('planned', 'pilot', 'released', 'paused', 'retired');

-- CreateEnum
CREATE TYPE "FeatureOwnership" AS ENUM ('standard', 'pro');

-- CreateEnum
CREATE TYPE "SubscriptionRequestType" AS ENUM ('upgrade_pro', 'renew_standard', 'renew_pro', 'upgrade_consult', 'next_standard', 'no_renew');

-- CreateEnum
CREATE TYPE "SubscriptionRequestStatus" AS ENUM ('pending', 'processed', 'rejected', 'cancelled');

-- CreateEnum
CREATE TYPE "SubscriptionEventType" AS ENUM ('provision', 'upgrade', 'renew', 'downgrade', 'temp_extension', 'term_correction', 'public_grant', 'public_revoke', 'tenant_grant', 'tenant_revoke', 'catalog_update', 'price_update');

-- CreateTable
CREATE TABLE "Tenant" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "operatorShortName" VARCHAR(64),
    "status" "TenantStatus" NOT NULL DEFAULT 'active',
    "statusReason" TEXT,
    "statusChangedAt" TIMESTAMP(3),
    "statusChangedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Tenant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrganizationUnit" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "parentId" TEXT,
    "type" "OrganizationType" NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'enabled',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrganizationUnit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "organizationId" TEXT,
    "roleId" TEXT,
    "account" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "phone" TEXT,
    "passwordHash" TEXT NOT NULL,
    "isSaasAdmin" BOOLEAN NOT NULL DEFAULT false,
    "isPlatformAdmin" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "mustChangePassword" BOOLEAN NOT NULL DEFAULT true,
    "needsTenantOnboarding" BOOLEAN NOT NULL DEFAULT false,
    "tokenVersion" INTEGER NOT NULL DEFAULT 1,
    "passwordChangedAt" TIMESTAMP(3),
    "lastLoginAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_appearance_preferences" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "themeColor" VARCHAR(16),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_appearance_preferences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth_sessions" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "refreshTokenHash" TEXT NOT NULL,
    "currentWorkspaceId" TEXT,
    "audience" VARCHAR(16) NOT NULL DEFAULT 'operator',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "lastUsedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auth_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth_login_failures" (
    "id" TEXT NOT NULL,
    "loginKeyHash" CHAR(64) NOT NULL,
    "failureCount" INTEGER NOT NULL DEFAULT 0,
    "firstFailedAt" TIMESTAMP(3) NOT NULL,
    "lockedUntil" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "auth_login_failures_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Role" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "scope" "RoleScope" NOT NULL,
    "fixedAllPermissions" BOOLEAN NOT NULL DEFAULT false,
    "enabledBusinessScopes" JSONB NOT NULL,
    "buttonPermissions" JSONB,
    "dataScope" "SystemDataScope" NOT NULL DEFAULT 'store',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Role_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Permission" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "module" TEXT NOT NULL,
    "kind" "PermissionKind" NOT NULL DEFAULT 'action',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Permission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserRole" (
    "userId" TEXT NOT NULL,
    "roleId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserRole_pkey" PRIMARY KEY ("userId","roleId")
);

-- CreateTable
CREATE TABLE "RolePermission" (
    "roleId" TEXT NOT NULL,
    "permissionId" TEXT NOT NULL,

    CONSTRAINT "RolePermission_pkey" PRIMARY KEY ("roleId","permissionId")
);

-- CreateTable
CREATE TABLE "tenant_appearance_profiles" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "brandName" VARCHAR(120),
    "brandLogoUrl" VARCHAR(512),
    "faviconUrl" VARCHAR(512),
    "themeColor" VARCHAR(16),
    "adminCornerRadius" SMALLINT,
    "adminContainerRadius" SMALLINT,
    "adminButtonRadius" SMALLINT,
    "adminInputRadius" SMALLINT,
    "adminLoginJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tenant_appearance_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FileAsset" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "businessModule" TEXT NOT NULL,
    "businessType" TEXT NOT NULL,
    "businessId" TEXT,
    "fileName" TEXT NOT NULL,
    "fileExt" TEXT,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL DEFAULT 0,
    "storageProvider" TEXT NOT NULL DEFAULT 'local_mock',
    "storageKey" VARCHAR(500) NOT NULL,
    "publicUrl" TEXT,
    "checksum" TEXT,
    "uploadScene" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "uploadedBy" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FileAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "file_upload_sessions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "fileAssetId" TEXT NOT NULL,
    "provider" VARCHAR(40) NOT NULL,
    "storageKey" VARCHAR(500) NOT NULL,
    "status" VARCHAR(24) NOT NULL DEFAULT 'pending_upload',
    "idempotencyKey" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),
    "failureReason" VARCHAR(500),
    "cleanupAttempts" INTEGER NOT NULL DEFAULT 0,
    "lastCleanupAt" TIMESTAMP(3),
    "cleanupError" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "file_upload_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OperationLog" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT,
    "rentalOrderId" TEXT,
    "workspaceId" TEXT,
    "action" TEXT NOT NULL,
    "detail" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OperationLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SystemParameterSet" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "versionNo" INTEGER NOT NULL DEFAULT 1,
    "status" "ConfigStatus" NOT NULL DEFAULT 'effective',
    "content" JSONB NOT NULL,
    "operator" TEXT,
    "effectiveAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SystemParameterSet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FilterPreset" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "scopeKey" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "filters" JSONB NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "operator" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FilterPreset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_core_access_locks" (
    "tenant_id" VARCHAR(200) NOT NULL,
    "core_id" VARCHAR(64) NOT NULL,

    CONSTRAINT "platform_core_access_locks_pkey" PRIMARY KEY ("tenant_id","core_id")
);

-- CreateTable
CREATE TABLE "platform_tenant_core_grants" (
    "tenant_id" VARCHAR(200) NOT NULL,
    "core_id" VARCHAR(64) NOT NULL,
    "state" VARCHAR(16) NOT NULL,
    "revision" BIGINT NOT NULL,
    "operation_id" VARCHAR(200) NOT NULL,

    CONSTRAINT "platform_tenant_core_grants_pkey" PRIMARY KEY ("tenant_id","core_id")
);

-- CreateTable
CREATE TABLE "platform_member_core_assignments" (
    "tenant_id" VARCHAR(200) NOT NULL,
    "core_id" VARCHAR(64) NOT NULL,
    "user_id" VARCHAR(200) NOT NULL,
    "state" VARCHAR(16) NOT NULL,
    "revision" BIGINT NOT NULL,
    "operation_id" VARCHAR(200) NOT NULL,

    CONSTRAINT "platform_member_core_assignments_pkey" PRIMARY KEY ("tenant_id","core_id","user_id")
);

-- CreateTable
CREATE TABLE "platform_core_management_operations" (
    "tenant_id" VARCHAR(200) NOT NULL,
    "core_id" VARCHAR(64) NOT NULL,
    "operation_id" VARCHAR(200) NOT NULL,
    "kind" VARCHAR(32) NOT NULL,
    "actor_tenant_id" VARCHAR(200) NOT NULL,
    "actor_id" VARCHAR(200) NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "result" JSONB NOT NULL,

    CONSTRAINT "platform_core_management_operations_pkey" PRIMARY KEY ("tenant_id","core_id","operation_id")
);

-- CreateTable
CREATE TABLE "platform_core_bindings" (
    "tenant_id" VARCHAR(200) NOT NULL,
    "core_id" VARCHAR(64) NOT NULL,
    "scope_hash" CHAR(64) NOT NULL,
    "container_type" VARCHAR(200),
    "container_id" VARCHAR(200),
    "binding_id" VARCHAR(200) NOT NULL,
    "revision" BIGINT NOT NULL,
    "data_version" VARCHAR(80) NOT NULL,

    CONSTRAINT "platform_core_bindings_pkey" PRIMARY KEY ("tenant_id","core_id","scope_hash")
);

-- CreateTable
CREATE TABLE "platform_core_binding_operations" (
    "tenant_id" VARCHAR(200) NOT NULL,
    "core_id" VARCHAR(64) NOT NULL,
    "scope_hash" CHAR(64) NOT NULL,
    "operation_id" VARCHAR(200) NOT NULL,
    "actor_tenant_id" VARCHAR(200) NOT NULL,
    "actor_id" VARCHAR(200) NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "operation" JSONB NOT NULL,
    "binding" JSONB NOT NULL,

    CONSTRAINT "platform_core_binding_operations_pkey" PRIMARY KEY ("tenant_id","core_id","scope_hash","operation_id")
);

-- CreateTable
CREATE TABLE "tenant_subscriptions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "commercePlanVersionId" VARCHAR(191),
    "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
    "plan" "SubscriptionPlan" NOT NULL,
    "source" "SubscriptionSource" NOT NULL,
    "startAt" TIMESTAMP(3),
    "endAt" TIMESTAMP(3),
    "serviceTimeZone" VARCHAR(64),
    "billingAnniversary" TIMESTAMP(3),
    "currentAmount" DECIMAL(12,2),
    "currentCurrency" VARCHAR(8),
    "currentTaxInclusive" BOOLEAN,
    "sourceReason" VARCHAR(512),
    "handledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tenant_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_subscription_segments" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "status" "SubscriptionSegmentStatus" NOT NULL,
    "commercePlanVersionId" VARCHAR(191),
    "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
    "plan" "SubscriptionPlan" NOT NULL,
    "source" "SubscriptionSource" NOT NULL,
    "startAt" TIMESTAMP(3),
    "endAt" TIMESTAMP(3),
    "amount" DECIMAL(12,2),
    "currency" VARCHAR(8),
    "taxInclusive" BOOLEAN,
    "billingAnniversary" TIMESTAMP(3),
    "reason" VARCHAR(512),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_subscription_segments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_feature_catalog" (
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "categories" JSONB NOT NULL,
    "defaultOwnership" "FeatureOwnership" NOT NULL,
    "currentOwnership" "FeatureOwnership" NOT NULL,
    "releaseStatus" "FeatureReleaseStatus" NOT NULL DEFAULT 'planned',
    "valueText" TEXT,
    "prerequisiteText" TEXT,
    "externalFeeNote" TEXT,
    "contentVersion" VARCHAR(64),
    "effectiveAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subscription_feature_catalog_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "tenant_feature_grants" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "featureCode" TEXT NOT NULL,
    "effectiveAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "operator" VARCHAR(191),
    "reason" VARCHAR(512),
    "revokedAt" TIMESTAMP(3),
    "revokedReason" VARCHAR(512),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_feature_grants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_requests" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "type" "SubscriptionRequestType" NOT NULL,
    "targetPlan" "SubscriptionPlan",
    "status" "SubscriptionRequestStatus" NOT NULL DEFAULT 'pending',
    "contactName" VARCHAR(120),
    "contactPhone" VARCHAR(32),
    "moduleIntent" JSONB,
    "note" TEXT,
    "timeline" JSONB,
    "publicReason" VARCHAR(512),
    "dedupeKey" TEXT NOT NULL,
    "handledAmount" DECIMAL(12,2),
    "handledCurrency" VARCHAR(8),
    "handledTaxInclusive" BOOLEAN,
    "linkedEventId" VARCHAR(191),
    "periodText" VARCHAR(191),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subscription_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_events" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT,
    "type" "SubscriptionEventType" NOT NULL,
    "beforeJson" JSONB,
    "afterJson" JSONB,
    "amount" DECIMAL(12,2),
    "currency" VARCHAR(8),
    "handlingNote" TEXT,
    "reason" VARCHAR(512),
    "operator" VARCHAR(191),
    "effectiveAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscription_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_standard_prices" (
    "id" TEXT NOT NULL,
    "plan" "SubscriptionPlan" NOT NULL,
    "annualFee" DECIMAL(12,2),
    "currency" VARCHAR(8),
    "taxInclusive" BOOLEAN,
    "published" BOOLEAN NOT NULL DEFAULT false,
    "priceVersion" VARCHAR(64),
    "note" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subscription_standard_prices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commerce_plan_versions" (
    "id" VARCHAR(191) NOT NULL,
    "planCode" VARCHAR(64) NOT NULL,
    "version" INTEGER NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "policy" JSONB NOT NULL,
    "policyDigest" CHAR(64) NOT NULL,
    "publishedBy" VARCHAR(191) NOT NULL,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retiredAt" TIMESTAMP(3),

    CONSTRAINT "commerce_plan_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commerce_operator_configs" (
    "id" VARCHAR(191) NOT NULL,
    "version" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "selfService" BOOLEAN NOT NULL DEFAULT false,
    "settings" JSONB NOT NULL,
    "sealedCredentials" TEXT NOT NULL,
    "createdBy" VARCHAR(191) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "commerce_operator_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commerce_onboardings" (
    "id" VARCHAR(191) NOT NULL,
    "operationKey" VARCHAR(80) NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "recoveryHash" CHAR(64) NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "verificationCiphertext" TEXT,
    "email" VARCHAR(191) NOT NULL,
    "tenantCode" VARCHAR(64) NOT NULL,
    "tenantName" VARCHAR(120) NOT NULL,
    "displayName" VARCHAR(100) NOT NULL,
    "planVersionId" VARCHAR(191) NOT NULL,
    "configId" VARCHAR(191) NOT NULL,
    "state" VARCHAR(32) NOT NULL,
    "delivery" VARCHAR(32) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "verifiedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "tenantId" VARCHAR(191),
    "userId" VARCHAR(191),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "commerce_onboardings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commerce_invoices" (
    "id" VARCHAR(191) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "operationKey" VARCHAR(80) NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "planVersionId" VARCHAR(191),
    "quote" JSONB NOT NULL,
    "amountMinor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "state" VARCHAR(32) NOT NULL,
    "createdBy" VARCHAR(191) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paidAt" TIMESTAMP(3),
    "appliedAt" TIMESTAMP(3),
    "subscriptionEventId" VARCHAR(191),
    "resolution" JSONB,

    CONSTRAINT "commerce_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commerce_payments" (
    "id" VARCHAR(191) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "invoiceId" VARCHAR(191) NOT NULL,
    "operationKey" VARCHAR(80) NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "method" VARCHAR(32) NOT NULL,
    "configId" VARCHAR(191),
    "providerObjectId" VARCHAR(191),
    "providerChargeId" VARCHAR(191),
    "externalReference" VARCHAR(191),
    "amountMinor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "state" VARCHAR(32) NOT NULL,
    "checkoutUrl" VARCHAR(2048),
    "reason" VARCHAR(512),
    "createdBy" VARCHAR(191) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dispatchedAt" TIMESTAMP(3),
    "confirmedAt" TIMESTAMP(3),

    CONSTRAINT "commerce_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commerce_refunds" (
    "id" VARCHAR(191) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "paymentId" VARCHAR(191) NOT NULL,
    "operationKey" VARCHAR(80) NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "providerObjectId" VARCHAR(191),
    "manualReference" VARCHAR(191),
    "amountMinor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "state" VARCHAR(32) NOT NULL,
    "reason" VARCHAR(512) NOT NULL,
    "policyVersion" VARCHAR(64) NOT NULL,
    "createdBy" VARCHAR(191) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dispatchedAt" TIMESTAMP(3),
    "confirmedAt" TIMESTAMP(3),

    CONSTRAINT "commerce_refunds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commerce_webhook_receipts" (
    "configId" VARCHAR(191) NOT NULL,
    "eventId" VARCHAR(191) NOT NULL,
    "bodyDigest" CHAR(64) NOT NULL,
    "objectId" VARCHAR(191) NOT NULL,
    "state" VARCHAR(32) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),

    CONSTRAINT "commerce_webhook_receipts_pkey" PRIMARY KEY ("configId","eventId")
);

-- CreateTable
CREATE TABLE "commerce_usage_periods" (
    "tenantId" VARCHAR(191) NOT NULL,
    "meterCode" VARCHAR(96) NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "planVersionId" VARCHAR(191) NOT NULL,
    "used" BIGINT NOT NULL DEFAULT 0,
    "closedAt" TIMESTAMP(3),

    CONSTRAINT "commerce_usage_periods_pkey" PRIMARY KEY ("tenantId","meterCode","periodStart")
);

-- CreateTable
CREATE TABLE "commerce_usage_entries" (
    "tenantId" VARCHAR(191) NOT NULL,
    "meterCode" VARCHAR(96) NOT NULL,
    "sourceId" VARCHAR(191) NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "quantity" BIGINT NOT NULL,
    "appliedQuantity" BIGINT NOT NULL,
    "planVersionId" VARCHAR(191) NOT NULL,
    "reason" VARCHAR(512),
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "adjustmentOf" VARCHAR(191),
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "commerce_usage_entries_pkey" PRIMARY KEY ("tenantId","meterCode","sourceId")
);

-- CreateTable
CREATE TABLE "commerce_service_occupancies" (
    "tenantId" VARCHAR(191) NOT NULL,
    "source" VARCHAR(64) NOT NULL,
    "subjectId" VARCHAR(191) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "acquiredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "releasedAt" TIMESTAMP(3),

    CONSTRAINT "commerce_service_occupancies_pkey" PRIMARY KEY ("tenantId","source","subjectId")
);

-- CreateTable
CREATE TABLE "tenant_integration_configs" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "capability" VARCHAR(20) NOT NULL,
    "provider" VARCHAR(40) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "settings" JSONB NOT NULL,
    "credentialsEncrypted" TEXT,
    "secretFields" JSONB NOT NULL,
    "lastTestStatus" VARCHAR(20) NOT NULL DEFAULT 'not_tested',
    "lastTestMode" VARCHAR(20) NOT NULL DEFAULT 'none',
    "lastTestAt" TIMESTAMP(3),
    "lastTestError" VARCHAR(500),
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tenant_integration_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationTemplate" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "channels" JSONB NOT NULL,
    "content" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotificationTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationSendLog" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "templateCode" TEXT,
    "businessType" TEXT NOT NULL,
    "businessId" TEXT,
    "targetType" TEXT NOT NULL,
    "targetName" TEXT,
    "targetMasked" TEXT,
    "channels" JSONB NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'mock',
    "status" TEXT NOT NULL,
    "requestJson" JSONB NOT NULL,
    "responseJson" JSONB,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NotificationSendLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExternalAdapterLog" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "capability" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "businessType" TEXT,
    "businessId" TEXT,
    "status" TEXT NOT NULL,
    "requestJson" JSONB NOT NULL,
    "responseJson" JSONB,
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExternalAdapterLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "official_calendar_sources" (
    "id" TEXT NOT NULL,
    "region" TEXT NOT NULL DEFAULT 'CN',
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "official_calendar_sources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "official_calendar_source_versions" (
    "id" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "version" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "sourceNameSnapshot" TEXT NOT NULL,
    "sourceUrlSnapshot" TEXT NOT NULL,
    "regionSnapshot" TEXT NOT NULL,
    "publishedAt" TIMESTAMP(3) NOT NULL,
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "importedBy" TEXT,
    "days" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "official_calendar_source_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AsyncJob" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "jobType" TEXT NOT NULL,
    "businessType" TEXT,
    "businessId" TEXT,
    "status" TEXT NOT NULL,
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "scheduledAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "operator" TEXT,
    "payload" JSONB NOT NULL,
    "result" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AsyncJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_events" (
    "tenantId" VARCHAR(191) NOT NULL,
    "id" VARCHAR(128) NOT NULL,
    "coreId" VARCHAR(64) NOT NULL,
    "eventType" VARCHAR(80) NOT NULL,
    "eventVersion" INTEGER NOT NULL,
    "objectKey" CHAR(64) NOT NULL,
    "sequenceNo" BIGINT,
    "envelope" JSONB NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "handoff" VARCHAR(32) NOT NULL,
    "receiptReference" VARCHAR(191),
    "state" VARCHAR(32) NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "replayUntil" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "automation_events_pkey" PRIMARY KEY ("tenantId","id")
);

-- CreateTable
CREATE TABLE "automation_object_positions" (
    "tenantId" VARCHAR(191) NOT NULL,
    "objectKey" CHAR(64) NOT NULL,
    "sequenceNo" BIGINT NOT NULL,

    CONSTRAINT "automation_object_positions_pkey" PRIMARY KEY ("tenantId","objectKey")
);

-- CreateTable
CREATE TABLE "automation_receipt_cursors" (
    "tenantId" VARCHAR(191) NOT NULL,
    "coreId" VARCHAR(64) NOT NULL,
    "sourceId" VARCHAR(80) NOT NULL,
    "cursor" VARCHAR(191),
    "revision" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "automation_receipt_cursors_pkey" PRIMARY KEY ("tenantId","coreId","sourceId")
);

-- CreateTable
CREATE TABLE "automation_rules" (
    "tenantId" VARCHAR(191) NOT NULL,
    "id" VARCHAR(191) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "publishedVersion" INTEGER,
    "draft" JSONB NOT NULL,
    "createdBy" VARCHAR(191) NOT NULL,
    "updatedBy" VARCHAR(191) NOT NULL,
    "scheduleCursor" TIMESTAMP(3),
    "lastClaimedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "rateWindowStart" TIMESTAMP(3),
    "rateCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "automation_rules_pkey" PRIMARY KEY ("tenantId","id")
);

-- CreateTable
CREATE TABLE "automation_rule_versions" (
    "tenantId" VARCHAR(191) NOT NULL,
    "ruleId" VARCHAR(191) NOT NULL,
    "version" INTEGER NOT NULL,
    "definition" JSONB NOT NULL,
    "definitionHash" CHAR(64) NOT NULL,
    "delegateUserId" VARCHAR(191) NOT NULL,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "automation_rule_versions_pkey" PRIMARY KEY ("tenantId","ruleId","version")
);

-- CreateTable
CREATE TABLE "automation_executions" (
    "id" VARCHAR(191) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "ruleId" VARCHAR(191) NOT NULL,
    "ruleVersion" INTEGER NOT NULL,
    "triggerKey" CHAR(64) NOT NULL,
    "actionKey" VARCHAR(128) NOT NULL,
    "eventId" VARCHAR(128),
    "scheduledFor" TIMESTAMP(3),
    "fence" INTEGER NOT NULL DEFAULT 0,
    "claimToken" CHAR(64),
    "leaseUntil" TIMESTAMP(3),
    "dispatchedAt" TIMESTAMP(3),
    "reason" VARCHAR(40) NOT NULL,
    "preparationHash" CHAR(64),
    "approvalReference" VARCHAR(191),

    CONSTRAINT "automation_executions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "collaboration_mappings" (
    "tenantId" VARCHAR(191) NOT NULL,
    "id" VARCHAR(128) NOT NULL,
    "definitionId" VARCHAR(80) NOT NULL,
    "definitionVersion" INTEGER NOT NULL,
    "sourceCoreId" VARCHAR(64) NOT NULL,
    "targetCoreId" VARCHAR(64) NOT NULL,
    "sourceKey" CHAR(64) NOT NULL,
    "revision" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "collaboration_mappings_pkey" PRIMARY KEY ("tenantId","id")
);

-- CreateTable
CREATE TABLE "collaboration_mapping_versions" (
    "tenantId" VARCHAR(191) NOT NULL,
    "mappingId" VARCHAR(128) NOT NULL,
    "revision" INTEGER NOT NULL,
    "operationId" VARCHAR(128) NOT NULL,
    "actorId" VARCHAR(191) NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "value" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "collaboration_mapping_versions_pkey" PRIMARY KEY ("tenantId","mappingId","revision")
);

-- CreateTable
CREATE TABLE "collaboration_runs" (
    "tenantId" VARCHAR(191) NOT NULL,
    "id" VARCHAR(128) NOT NULL,
    "definitionId" VARCHAR(80) NOT NULL,
    "definitionVersion" INTEGER NOT NULL,
    "sourceCoreId" VARCHAR(64) NOT NULL,
    "targetCoreId" VARCHAR(64) NOT NULL,
    "sourceEventId" VARCHAR(128) NOT NULL,
    "delegateUserId" VARCHAR(191) NOT NULL,
    "revision" INTEGER NOT NULL,
    "status" VARCHAR(32) NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "collaboration_runs_pkey" PRIMARY KEY ("tenantId","id")
);

-- CreateTable
CREATE TABLE "collaboration_steps" (
    "tenantId" VARCHAR(191) NOT NULL,
    "runId" VARCHAR(128) NOT NULL,
    "stepId" VARCHAR(80) NOT NULL,
    "eventId" VARCHAR(128) NOT NULL,
    "automationExecutionId" VARCHAR(191) NOT NULL,

    CONSTRAINT "collaboration_steps_pkey" PRIMARY KEY ("tenantId","runId","stepId")
);

-- CreateTable
CREATE TABLE "automation_tenants" (
    "tenantId" VARCHAR(191) NOT NULL,
    "lastClaimedAt" TIMESTAMP(3) NOT NULL,
    "paused" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "automation_tenants_pkey" PRIMARY KEY ("tenantId")
);

-- CreateTable
CREATE TABLE "tenant_operator_invitations" (
    "id" VARCHAR(191) NOT NULL,
    "tenantId" TEXT NOT NULL,
    "email" VARCHAR(191) NOT NULL,
    "displayName" VARCHAR(100) NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "idempotencyKey" VARCHAR(128) NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "invitedBy" VARCHAR(191) NOT NULL,
    "accessSnapshot" JSONB NOT NULL,
    "dispatchId" VARCHAR(191) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'pending',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "acceptedUserId" VARCHAR(191),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tenant_operator_invitations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_support_mailboxes" (
    "id" VARCHAR(191) NOT NULL,
    "tenantId" TEXT NOT NULL,
    "configId" VARCHAR(191) NOT NULL,
    "mailboxFingerprint" CHAR(64) NOT NULL,
    "uidValidity" VARCHAR(64),
    "lastUid" BIGINT NOT NULL DEFAULT 0,
    "lastSyncedAt" TIMESTAMP(3),
    "leaseToken" VARCHAR(64),
    "leaseUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tenant_support_mailboxes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_support_emails" (
    "id" VARCHAR(191) NOT NULL,
    "tenantId" TEXT NOT NULL,
    "configId" VARCHAR(191) NOT NULL,
    "mailboxFingerprint" CHAR(64) NOT NULL,
    "uidValidity" VARCHAR(64) NOT NULL,
    "uid" BIGINT NOT NULL,
    "senderEmail" VARCHAR(320) NOT NULL,
    "senderName" VARCHAR(191) NOT NULL,
    "recipient" VARCHAR(1000) NOT NULL,
    "subject" VARCHAR(500) NOT NULL,
    "bodyText" TEXT NOT NULL,
    "attachments" JSONB NOT NULL,
    "messageId" VARCHAR(191),
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_support_emails_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_demo_requests" (
    "id" VARCHAR(36) NOT NULL,
    "requestKey" VARCHAR(36) NOT NULL,
    "payloadHash" VARCHAR(64) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "contactType" VARCHAR(16) NOT NULL,
    "contactValue" VARCHAR(160) NOT NULL,
    "company" VARCHAR(120) NOT NULL DEFAULT '',
    "message" TEXT NOT NULL,
    "language" VARCHAR(8) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_demo_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_api_rate_buckets" (
    "id" TEXT NOT NULL,
    "scopeKey" CHAR(64) NOT NULL,
    "bucketStart" TIMESTAMP(3) NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_api_rate_buckets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_identities" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "ownerUserId" VARCHAR(191) NOT NULL,
    "revision" INTEGER NOT NULL,
    "scopes" JSONB NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_identities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_identity_credentials" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "serviceId" VARCHAR(36) NOT NULL,
    "tokenHash" VARCHAR(64) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL,
    "lastUsedAt" TIMESTAMP(3),

    CONSTRAINT "service_identity_credentials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "federation_providers" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "protocol" VARCHAR(8) NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "revision" INTEGER NOT NULL,
    "version" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "federation_providers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "federation_provider_versions" (
    "tenantId" VARCHAR(191) NOT NULL,
    "providerId" VARCHAR(36) NOT NULL,
    "version" INTEGER NOT NULL,
    "protocol" VARCHAR(8) NOT NULL,
    "issuer" VARCHAR(2048) NOT NULL,
    "configuration" JSONB NOT NULL,
    "configurationHash" VARCHAR(64) NOT NULL,
    "credentialsEncrypted" TEXT NOT NULL,
    "sessionSeconds" INTEGER NOT NULL,
    "metadataExpiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "federation_provider_versions_pkey" PRIMARY KEY ("tenantId","providerId","version")
);

-- CreateTable
CREATE TABLE "federation_bindings" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "providerId" VARCHAR(36) NOT NULL,
    "protocol" VARCHAR(8) NOT NULL,
    "subjectHash" VARCHAR(64) NOT NULL,
    "identityEncrypted" TEXT NOT NULL,
    "userId" VARCHAR(191) NOT NULL,
    "revision" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "federation_bindings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "federation_flows" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "providerId" VARCHAR(36) NOT NULL,
    "providerVersion" INTEGER NOT NULL,
    "browserHash" VARCHAR(64) NOT NULL,
    "stateHash" VARCHAR(64) NOT NULL,
    "privateEncrypted" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "ticketHash" VARCHAR(64),
    "ticketExpiresAt" TIMESTAMP(3),
    "ticketConsumedAt" TIMESTAMP(3),
    "bindingId" VARCHAR(36),
    "authenticatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "federation_flows_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "federation_sessions" (
    "sessionId" VARCHAR(191) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "providerId" VARCHAR(36) NOT NULL,
    "providerVersion" INTEGER NOT NULL,
    "bindingId" VARCHAR(36) NOT NULL,
    "bindingRevision" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "federation_sessions_pkey" PRIMARY KEY ("sessionId")
);

-- CreateTable
CREATE TABLE "federation_policies" (
    "tenantId" VARCHAR(191) NOT NULL,
    "revision" INTEGER NOT NULL,
    "passwordMode" VARCHAR(20) NOT NULL,
    "maintainers" JSONB NOT NULL,

    CONSTRAINT "federation_policies_pkey" PRIMARY KEY ("tenantId")
);

-- CreateTable
CREATE TABLE "federation_replay" (
    "tenantId" VARCHAR(191) NOT NULL,
    "providerId" VARCHAR(36) NOT NULL,
    "keyHash" VARCHAR(64) NOT NULL,
    "value" VARCHAR(4096) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "federation_replay_pkey" PRIMARY KEY ("tenantId","keyHash")
);

-- CreateTable
CREATE TABLE "webhook_connections" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "serviceId" VARCHAR(36) NOT NULL,
    "revision" INTEGER NOT NULL,
    "version" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "direction" VARCHAR(8) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "webhook_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_connection_versions" (
    "tenantId" VARCHAR(191) NOT NULL,
    "connectionId" VARCHAR(36) NOT NULL,
    "version" INTEGER NOT NULL,
    "definition" JSONB NOT NULL,
    "configurationHash" VARCHAR(64) NOT NULL,
    "keyId" VARCHAR(36) NOT NULL,
    "keysEncrypted" TEXT NOT NULL,
    "previousKeyUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "webhook_connection_versions_pkey" PRIMARY KEY ("tenantId","connectionId","version")
);

-- CreateTable
CREATE TABLE "webhook_deliveries" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "connectionId" VARCHAR(36) NOT NULL,
    "targetVersion" INTEGER NOT NULL,
    "eventId" VARCHAR(128) NOT NULL,
    "state" VARCHAR(24) NOT NULL,
    "attempt" INTEGER NOT NULL,
    "claimToken" VARCHAR(36),
    "leaseUntil" TIMESTAMP(3),
    "nextAttemptAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "payloadHash" VARCHAR(64),
    "lastStatus" INTEGER,
    "reason" VARCHAR(80) NOT NULL,
    "originalReceiptId" VARCHAR(36),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL,
    "originalResult" JSONB,

    CONSTRAINT "webhook_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_receipts" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "connectionId" VARCHAR(36) NOT NULL,
    "targetVersion" INTEGER NOT NULL,
    "deliveryId" VARCHAR(36) NOT NULL,
    "eventId" VARCHAR(128) NOT NULL,
    "payloadHash" VARCHAR(64) NOT NULL,
    "envelopeEncrypted" TEXT NOT NULL,
    "originalKey" VARCHAR(191) NOT NULL,
    "state" VARCHAR(24) NOT NULL,
    "dispatchedAt" TIMESTAMP(3),
    "result" JSONB,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "webhook_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Tenant_code_key" ON "Tenant"("code");

-- CreateIndex
CREATE INDEX "OrganizationUnit_tenantId_type_status_idx" ON "OrganizationUnit"("tenantId", "type", "status");

-- CreateIndex
CREATE UNIQUE INDEX "OrganizationUnit_tenantId_code_key" ON "OrganizationUnit"("tenantId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "organization_units_tenant_id_key" ON "OrganizationUnit"("tenantId", "id");

-- CreateIndex
CREATE INDEX "User_tenantId_organizationId_idx" ON "User"("tenantId", "organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "User_tenantId_account_key" ON "User"("tenantId", "account");

-- CreateIndex
CREATE UNIQUE INDEX "users_tenant_id_key" ON "User"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "user_appearance_preferences_user_key" ON "user_appearance_preferences"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "auth_sessions_refreshTokenHash_key" ON "auth_sessions"("refreshTokenHash");

-- CreateIndex
CREATE INDEX "auth_sessions_userId_expiresAt_revokedAt_idx" ON "auth_sessions"("userId", "expiresAt", "revokedAt");

-- CreateIndex
CREATE INDEX "auth_sessions_workspace_idx" ON "auth_sessions"("currentWorkspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "auth_login_failures_login_key_hash_key" ON "auth_login_failures"("loginKeyHash");

-- CreateIndex
CREATE INDEX "auth_login_failures_expires_idx" ON "auth_login_failures"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Role_tenantId_code_key" ON "Role"("tenantId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "Role_tenantId_name_key" ON "Role"("tenantId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "roles_tenant_id_key" ON "Role"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Permission_code_key" ON "Permission"("code");

-- CreateIndex
CREATE INDEX "UserRole_roleId_idx" ON "UserRole"("roleId");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_appearance_profiles_tenant_key" ON "tenant_appearance_profiles"("tenantId");

-- CreateIndex
CREATE INDEX "FileAsset_tenantId_businessType_businessId_idx" ON "FileAsset"("tenantId", "businessType", "businessId");

-- CreateIndex
CREATE INDEX "FileAsset_tenantId_uploadScene_createdAt_idx" ON "FileAsset"("tenantId", "uploadScene", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "file_upload_sessions_fileAssetId_key" ON "file_upload_sessions"("fileAssetId");

-- CreateIndex
CREATE INDEX "file_upload_sessions_scope_status_idx" ON "file_upload_sessions"("tenantId", "status", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "file_upload_sessions_scope_idem_key" ON "file_upload_sessions"("tenantId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "OperationLog_tenantId_action_createdAt_idx" ON "OperationLog"("tenantId", "action", "createdAt");

-- CreateIndex
CREATE INDEX "OperationLog_tenantId_rentalOrderId_createdAt_idx" ON "OperationLog"("tenantId", "rentalOrderId", "createdAt");

-- CreateIndex
CREATE INDEX "OperationLog_tenant_workspace_created_idx" ON "OperationLog"("tenantId", "workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "SystemParameterSet_tenantId_module_status_idx" ON "SystemParameterSet"("tenantId", "module", "status");

-- CreateIndex
CREATE UNIQUE INDEX "SystemParameterSet_tenantId_module_versionNo_key" ON "SystemParameterSet"("tenantId", "module", "versionNo");

-- CreateIndex
CREATE INDEX "FilterPreset_tenantId_scopeKey_isDefault_idx" ON "FilterPreset"("tenantId", "scopeKey", "isDefault");

-- CreateIndex
CREATE INDEX "FilterPreset_tenantId_scopeKey_updatedAt_idx" ON "FilterPreset"("tenantId", "scopeKey", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "FilterPreset_tenantId_scopeKey_name_key" ON "FilterPreset"("tenantId", "scopeKey", "name");

-- CreateIndex
CREATE INDEX "platform_member_core_lookup" ON "platform_member_core_assignments"("tenant_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "platform_core_binding_identity" ON "platform_core_bindings"("tenant_id", "core_id", "binding_id");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_subscriptions_tenantId_key" ON "tenant_subscriptions"("tenantId");

-- CreateIndex
CREATE INDEX "tenant_subscription_segments_tenantId_status_idx" ON "tenant_subscription_segments"("tenantId", "status");

-- CreateIndex
CREATE INDEX "tenant_feature_grants_tenantId_idx" ON "tenant_feature_grants"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_feature_grants_tenantId_featureCode_key" ON "tenant_feature_grants"("tenantId", "featureCode");

-- CreateIndex
CREATE INDEX "subscription_requests_tenantId_status_idx" ON "subscription_requests"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_requests_tenantId_dedupeKey_key" ON "subscription_requests"("tenantId", "dedupeKey");

-- CreateIndex
CREATE INDEX "subscription_events_tenantId_createdAt_idx" ON "subscription_events"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "subscription_events_type_createdAt_idx" ON "subscription_events"("type", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_standard_prices_plan_key" ON "subscription_standard_prices"("plan");

-- CreateIndex
CREATE UNIQUE INDEX "commerce_plan_code_version_key" ON "commerce_plan_versions"("planCode", "version");

-- CreateIndex
CREATE UNIQUE INDEX "commerce_config_version_key" ON "commerce_operator_configs"("version");

-- CreateIndex
CREATE INDEX "commerce_config_active_idx" ON "commerce_operator_configs"("active", "version");

-- CreateIndex
CREATE UNIQUE INDEX "commerce_onboarding_operation_key" ON "commerce_onboardings"("operationKey");

-- CreateIndex
CREATE UNIQUE INDEX "commerce_onboarding_token_key" ON "commerce_onboardings"("tokenHash");

-- CreateIndex
CREATE INDEX "commerce_onboarding_expiry_idx" ON "commerce_onboardings"("state", "expiresAt");

-- CreateIndex
CREATE INDEX "commerce_onboarding_tenant_code_idx" ON "commerce_onboardings"("tenantCode", "state", "expiresAt");

-- CreateIndex
CREATE INDEX "commerce_invoice_tenant_idx" ON "commerce_invoices"("tenantId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "commerce_invoice_operation_key" ON "commerce_invoices"("tenantId", "operationKey");

-- CreateIndex
CREATE UNIQUE INDEX "commerce_invoice_tenant_id_key" ON "commerce_invoices"("tenantId", "id");

-- CreateIndex
CREATE INDEX "commerce_payment_invoice_idx" ON "commerce_payments"("tenantId", "invoiceId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "commerce_payment_operation_key" ON "commerce_payments"("tenantId", "operationKey");

-- CreateIndex
CREATE UNIQUE INDEX "commerce_payment_provider_key" ON "commerce_payments"("configId", "providerObjectId");

-- CreateIndex
CREATE UNIQUE INDEX "commerce_payment_manual_reference_key" ON "commerce_payments"("method", "externalReference");

-- CreateIndex
CREATE UNIQUE INDEX "commerce_payment_tenant_id_key" ON "commerce_payments"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "commerce_refund_manual_reference_key" ON "commerce_refunds"("manualReference");

-- CreateIndex
CREATE INDEX "commerce_refund_payment_idx" ON "commerce_refunds"("tenantId", "paymentId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "commerce_refund_operation_key" ON "commerce_refunds"("tenantId", "operationKey");

-- CreateIndex
CREATE INDEX "commerce_usage_entry_period_idx" ON "commerce_usage_entries"("tenantId", "meterCode", "periodStart");

-- CreateIndex
CREATE INDEX "commerce_usage_entry_adjustment_idx" ON "commerce_usage_entries"("tenantId", "meterCode", "adjustmentOf");

-- CreateIndex
CREATE INDEX "commerce_service_occupancy_active_idx" ON "commerce_service_occupancies"("tenantId", "active");

-- CreateIndex
CREATE INDEX "tenant_integration_configs_scope_capability_idx" ON "tenant_integration_configs"("tenantId", "capability", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_integration_configs_scope_provider_key" ON "tenant_integration_configs"("tenantId", "capability", "provider");

-- CreateIndex
CREATE INDEX "NotificationTemplate_tenantId_category_enabled_idx" ON "NotificationTemplate"("tenantId", "category", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationTemplate_tenantId_code_key" ON "NotificationTemplate"("tenantId", "code");

-- CreateIndex
CREATE INDEX "NotificationSendLog_tenantId_businessType_businessId_idx" ON "NotificationSendLog"("tenantId", "businessType", "businessId");

-- CreateIndex
CREATE INDEX "NotificationSendLog_tenantId_templateCode_createdAt_idx" ON "NotificationSendLog"("tenantId", "templateCode", "createdAt");

-- CreateIndex
CREATE INDEX "NotificationSendLog_tenantId_status_createdAt_idx" ON "NotificationSendLog"("tenantId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "ExternalAdapterLog_tenantId_provider_capability_createdAt_idx" ON "ExternalAdapterLog"("tenantId", "provider", "capability", "createdAt");

-- CreateIndex
CREATE INDEX "ExternalAdapterLog_tenantId_businessType_businessId_idx" ON "ExternalAdapterLog"("tenantId", "businessType", "businessId");

-- CreateIndex
CREATE INDEX "ExternalAdapterLog_tenantId_status_createdAt_idx" ON "ExternalAdapterLog"("tenantId", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "official_calendar_sources_region_name_key" ON "official_calendar_sources"("region", "name");

-- CreateIndex
CREATE INDEX "official_calendar_source_versions_year_idx" ON "official_calendar_source_versions"("year");

-- CreateIndex
CREATE UNIQUE INDEX "official_calendar_source_versions_source_year_version_key" ON "official_calendar_source_versions"("sourceId", "year", "version");

-- CreateIndex
CREATE UNIQUE INDEX "official_calendar_source_versions_source_year_sequence_key" ON "official_calendar_source_versions"("sourceId", "year", "sequence");

-- CreateIndex
CREATE INDEX "AsyncJob_tenantId_jobType_status_idx" ON "AsyncJob"("tenantId", "jobType", "status");

-- CreateIndex
CREATE INDEX "AsyncJob_tenantId_scheduledAt_idx" ON "AsyncJob"("tenantId", "scheduledAt");

-- CreateIndex
CREATE INDEX "AsyncJob_tenantId_businessType_businessId_idx" ON "AsyncJob"("tenantId", "businessType", "businessId");

-- CreateIndex
CREATE INDEX "automation_event_source_idx" ON "automation_events"("tenantId", "coreId", "eventType", "recordedAt", "id");

-- CreateIndex
CREATE INDEX "automation_event_retention_idx" ON "automation_events"("tenantId", "replayUntil");

-- CreateIndex
CREATE INDEX "automation_rule_enabled_idx" ON "automation_rules"("tenantId", "enabled", "id");

-- CreateIndex
CREATE UNIQUE INDEX "automation_execution_action_key" ON "automation_executions"("actionKey");

-- CreateIndex
CREATE INDEX "automation_execution_lease_idx" ON "automation_executions"("tenantId", "leaseUntil", "id");

-- CreateIndex
CREATE UNIQUE INDEX "automation_execution_tenant_identity" ON "automation_executions"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "automation_execution_trigger_key" ON "automation_executions"("tenantId", "ruleId", "ruleVersion", "triggerKey");

-- CreateIndex
CREATE INDEX "collaboration_mapping_source_idx" ON "collaboration_mappings"("tenantId", "definitionId", "definitionVersion", "sourceKey", "id");

-- CreateIndex
CREATE INDEX "collaboration_mapping_cores_idx" ON "collaboration_mappings"("tenantId", "sourceCoreId", "targetCoreId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "collaboration_mapping_operation_key" ON "collaboration_mapping_versions"("tenantId", "operationId");

-- CreateIndex
CREATE INDEX "collaboration_run_cores_idx" ON "collaboration_runs"("tenantId", "sourceCoreId", "targetCoreId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "collaboration_run_event_key" ON "collaboration_runs"("tenantId", "definitionId", "definitionVersion", "sourceEventId");

-- CreateIndex
CREATE UNIQUE INDEX "collaboration_step_execution_key" ON "collaboration_steps"("tenantId", "automationExecutionId");

-- CreateIndex
CREATE INDEX "automation_tenant_fair_idx" ON "automation_tenants"("paused", "lastClaimedAt", "tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_operator_invitations_tokenHash_key" ON "tenant_operator_invitations"("tokenHash");

-- CreateIndex
CREATE INDEX "tenant_operator_invitations_email_idx" ON "tenant_operator_invitations"("tenantId", "email", "status");

-- CreateIndex
CREATE INDEX "tenant_operator_invitations_created_idx" ON "tenant_operator_invitations"("tenantId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_operator_invitations_idempotency_key" ON "tenant_operator_invitations"("tenantId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_support_mailbox_source_key" ON "tenant_support_mailboxes"("tenantId", "configId", "mailboxFingerprint");

-- CreateIndex
CREATE INDEX "tenant_support_email_received_idx" ON "tenant_support_emails"("tenantId", "receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_support_email_uid_key" ON "tenant_support_emails"("tenantId", "configId", "mailboxFingerprint", "uidValidity", "uid");

-- CreateIndex
CREATE UNIQUE INDEX "platform_demo_requests_requestKey_key" ON "platform_demo_requests"("requestKey");

-- CreateIndex
CREATE INDEX "platform_demo_requests_createdAt_id_idx" ON "platform_demo_requests"("createdAt", "id");

-- CreateIndex
CREATE INDEX "platform_api_rate_bucket_expiry_idx" ON "platform_api_rate_buckets"("bucketStart");

-- CreateIndex
CREATE UNIQUE INDEX "platform_api_rate_bucket_key" ON "platform_api_rate_buckets"("scopeKey", "bucketStart");

-- CreateIndex
CREATE INDEX "service_identities_expiry_idx" ON "service_identities"("tenantId", "revokedAt", "expiresAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "service_identities_tenant_id" ON "service_identities"("tenantId", "id");

-- CreateIndex
CREATE INDEX "service_identity_credentials_service_keys" ON "service_identity_credentials"("tenantId", "serviceId");

-- CreateIndex
CREATE INDEX "service_credentials_history_idx" ON "service_identity_credentials"("tenantId", "serviceId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "service_identity_credentials_token_hash" ON "service_identity_credentials"("tokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "federation_providers_tenant_id" ON "federation_providers"("tenantId", "id");

-- CreateIndex
CREATE INDEX "federation_bindings_member" ON "federation_bindings"("tenantId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "federation_bindings_stable_subject" ON "federation_bindings"("tenantId", "providerId", "subjectHash");

-- CreateIndex
CREATE UNIQUE INDEX "federation_bindings_tenant_id" ON "federation_bindings"("tenantId", "id");

-- CreateIndex
CREATE INDEX "federation_flows_expiry" ON "federation_flows"("expiresAt");

-- CreateIndex
CREATE INDEX "federation_flows_provider" ON "federation_flows"("tenantId", "providerId");

-- CreateIndex
CREATE INDEX "federation_flows_tenant_expiry_idx" ON "federation_flows"("tenantId", "expiresAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "federation_flows_ticket" ON "federation_flows"("ticketHash");

-- CreateIndex
CREATE INDEX "federation_sessions_provider" ON "federation_sessions"("tenantId", "providerId");

-- CreateIndex
CREATE INDEX "federation_sessions_binding" ON "federation_sessions"("tenantId", "bindingId");

-- CreateIndex
CREATE INDEX "federation_sessions_expiry_idx" ON "federation_sessions"("tenantId", "expiresAt", "sessionId");

-- CreateIndex
CREATE INDEX "federation_replay_expiry" ON "federation_replay"("expiresAt");

-- CreateIndex
CREATE INDEX "federation_replay_tenant_expiry_idx" ON "federation_replay"("tenantId", "expiresAt", "keyHash");

-- CreateIndex
CREATE INDEX "webhook_connections_outbound_idx" ON "webhook_connections"("tenantId", "enabled", "direction", "id");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_connections_tenant_id" ON "webhook_connections"("tenantId", "id");

-- CreateIndex
CREATE INDEX "webhook_deliveries_due" ON "webhook_deliveries"("tenantId", "state", "nextAttemptAt", "id");

-- CreateIndex
CREATE INDEX "webhook_deliveries_event_reference" ON "webhook_deliveries"("tenantId", "eventId");

-- CreateIndex
CREATE INDEX "webhook_deliveries_retention_idx" ON "webhook_deliveries"("tenantId", "finishedAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_deliveries_event_delivery" ON "webhook_deliveries"("tenantId", "connectionId", "targetVersion", "eventId");

-- CreateIndex
CREATE INDEX "webhook_receipts_retention_idx" ON "webhook_receipts"("tenantId", "finishedAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_receipts_delivery" ON "webhook_receipts"("tenantId", "connectionId", "deliveryId");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_receipts_event_acceptance" ON "webhook_receipts"("tenantId", "connectionId", "eventId");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_receipts_original_action" ON "webhook_receipts"("originalKey");

-- CreateIndex
CREATE INDEX "OrganizationUnit_parentId_idx" ON "OrganizationUnit" USING BTREE ("parentId");

-- CreateIndex
CREATE INDEX "User_organizationId_idx" ON "User" USING BTREE ("organizationId");

-- CreateIndex
CREATE INDEX "User_roleId_idx" ON "User" USING BTREE ("roleId");

-- CreateIndex
CREATE INDEX "RolePermission_permissionId_idx" ON "RolePermission" USING BTREE ("permissionId");

-- CreateIndex
CREATE INDEX "OperationLog_userId_idx" ON "OperationLog" USING BTREE ("userId");

-- CreateIndex
CREATE INDEX "OperationLog_rentalOrderId_idx" ON "OperationLog" USING BTREE ("rentalOrderId");

-- CreateIndex
CREATE INDEX "tenant_subscription_commerce_plan_idx" ON "tenant_subscriptions" USING BTREE ("commercePlanVersionId");

-- CreateIndex
CREATE INDEX "subscription_segment_commerce_plan_idx" ON "tenant_subscription_segments" USING BTREE ("commercePlanVersionId");

-- CreateIndex
CREATE INDEX "commerce_onboarding_plan_idx" ON "commerce_onboardings" USING BTREE ("planVersionId");

-- CreateIndex
CREATE INDEX "commerce_onboarding_config_idx" ON "commerce_onboardings" USING BTREE ("configId");

-- CreateIndex
CREATE INDEX "commerce_onboarding_tenant_idx" ON "commerce_onboardings" USING BTREE ("tenantId");

-- CreateIndex
CREATE INDEX "commerce_invoice_plan_idx" ON "commerce_invoices" USING BTREE ("planVersionId");

-- CreateIndex
CREATE INDEX "commerce_usage_period_plan_idx" ON "commerce_usage_periods" USING BTREE ("planVersionId");

-- CreateIndex
CREATE INDEX "commerce_usage_entry_plan_idx" ON "commerce_usage_entries" USING BTREE ("planVersionId");

-- CreateIndex
CREATE INDEX "automation_executions_event_idx" ON "automation_executions" USING BTREE ("tenantId", "eventId");

-- CreateIndex
CREATE INDEX "service_identities_owner_idx" ON "service_identities" USING BTREE ("tenantId", "ownerUserId");

-- CreateIndex
CREATE INDEX "federation_flows_version_idx" ON "federation_flows" USING BTREE ("tenantId", "providerId", "providerVersion");

-- CreateIndex
CREATE INDEX "federation_flows_binding_idx" ON "federation_flows" USING BTREE ("tenantId", "bindingId");

-- CreateIndex
CREATE INDEX "federation_sessions_version_idx" ON "federation_sessions" USING BTREE ("tenantId", "providerId", "providerVersion");

-- CreateIndex
CREATE INDEX "federation_replay_provider_idx" ON "federation_replay" USING BTREE ("tenantId", "providerId");

-- CreateIndex
CREATE INDEX "webhook_connections_service_idx" ON "webhook_connections" USING BTREE ("tenantId", "serviceId");

-- CreateIndex
CREATE INDEX "webhook_receipts_version_idx" ON "webhook_receipts" USING BTREE ("tenantId", "connectionId", "targetVersion");

-- AddForeignKey
ALTER TABLE "OrganizationUnit" ADD CONSTRAINT "OrganizationUnit_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationUnit" ADD CONSTRAINT "OrganizationUnit_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "OrganizationUnit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "OrganizationUnit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_appearance_preferences" ADD CONSTRAINT "user_appearance_preferences_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Role" ADD CONSTRAINT "Role_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserRole" ADD CONSTRAINT "UserRole_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserRole" ADD CONSTRAINT "UserRole_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RolePermission" ADD CONSTRAINT "RolePermission_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RolePermission" ADD CONSTRAINT "RolePermission_permissionId_fkey" FOREIGN KEY ("permissionId") REFERENCES "Permission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FileAsset" ADD CONSTRAINT "FileAsset_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "file_upload_sessions" ADD CONSTRAINT "file_upload_sessions_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "file_upload_sessions" ADD CONSTRAINT "file_upload_sessions_fileAssetId_fkey" FOREIGN KEY ("fileAssetId") REFERENCES "FileAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OperationLog" ADD CONSTRAINT "OperationLog_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OperationLog" ADD CONSTRAINT "OperationLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SystemParameterSet" ADD CONSTRAINT "SystemParameterSet_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FilterPreset" ADD CONSTRAINT "FilterPreset_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_subscriptions" ADD CONSTRAINT "tenant_subscriptions_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_subscriptions" ADD CONSTRAINT "tenant_subscription_commerce_plan_fkey" FOREIGN KEY ("commercePlanVersionId") REFERENCES "commerce_plan_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_subscription_segments" ADD CONSTRAINT "tenant_subscription_segments_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_subscription_segments" ADD CONSTRAINT "subscription_segment_commerce_plan_fkey" FOREIGN KEY ("commercePlanVersionId") REFERENCES "commerce_plan_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_feature_grants" ADD CONSTRAINT "tenant_feature_grants_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_requests" ADD CONSTRAINT "subscription_requests_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_events" ADD CONSTRAINT "subscription_events_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commerce_onboardings" ADD CONSTRAINT "commerce_onboarding_plan_fkey" FOREIGN KEY ("planVersionId") REFERENCES "commerce_plan_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commerce_onboardings" ADD CONSTRAINT "commerce_onboarding_config_fkey" FOREIGN KEY ("configId") REFERENCES "commerce_operator_configs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commerce_onboardings" ADD CONSTRAINT "commerce_onboarding_tenant_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commerce_invoices" ADD CONSTRAINT "commerce_invoice_tenant_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commerce_invoices" ADD CONSTRAINT "commerce_invoice_plan_fkey" FOREIGN KEY ("planVersionId") REFERENCES "commerce_plan_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commerce_payments" ADD CONSTRAINT "commerce_payment_tenant_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commerce_payments" ADD CONSTRAINT "commerce_payment_invoice_fkey" FOREIGN KEY ("tenantId", "invoiceId") REFERENCES "commerce_invoices"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commerce_payments" ADD CONSTRAINT "commerce_payment_config_fkey" FOREIGN KEY ("configId") REFERENCES "commerce_operator_configs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commerce_refunds" ADD CONSTRAINT "commerce_refund_tenant_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commerce_refunds" ADD CONSTRAINT "commerce_refund_payment_fkey" FOREIGN KEY ("tenantId", "paymentId") REFERENCES "commerce_payments"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commerce_webhook_receipts" ADD CONSTRAINT "commerce_webhook_config_fkey" FOREIGN KEY ("configId") REFERENCES "commerce_operator_configs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commerce_usage_periods" ADD CONSTRAINT "commerce_usage_period_tenant_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commerce_usage_periods" ADD CONSTRAINT "commerce_usage_period_plan_fkey" FOREIGN KEY ("planVersionId") REFERENCES "commerce_plan_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commerce_usage_entries" ADD CONSTRAINT "commerce_usage_entry_tenant_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commerce_usage_entries" ADD CONSTRAINT "commerce_usage_entry_plan_fkey" FOREIGN KEY ("planVersionId") REFERENCES "commerce_plan_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commerce_service_occupancies" ADD CONSTRAINT "commerce_service_occupancy_tenant_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_integration_configs" ADD CONSTRAINT "tenant_integration_configs_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationTemplate" ADD CONSTRAINT "NotificationTemplate_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationSendLog" ADD CONSTRAINT "NotificationSendLog_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalAdapterLog" ADD CONSTRAINT "ExternalAdapterLog_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "official_calendar_source_versions" ADD CONSTRAINT "official_calendar_source_versions_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "official_calendar_sources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AsyncJob" ADD CONSTRAINT "AsyncJob_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_events" ADD CONSTRAINT "automation_events_tenant_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_object_positions" ADD CONSTRAINT "automation_object_positions_tenant_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_receipt_cursors" ADD CONSTRAINT "automation_receipt_cursors_tenant_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_rules" ADD CONSTRAINT "automation_rules_tenant_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_rule_versions" ADD CONSTRAINT "automation_rule_versions_tenant_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_rule_versions" ADD CONSTRAINT "automation_rule_versions_rule_fkey" FOREIGN KEY ("tenantId", "ruleId") REFERENCES "automation_rules"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_executions" ADD CONSTRAINT "automation_executions_job_fkey" FOREIGN KEY ("id") REFERENCES "AsyncJob"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_executions" ADD CONSTRAINT "automation_executions_tenant_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_executions" ADD CONSTRAINT "automation_executions_version_fkey" FOREIGN KEY ("tenantId", "ruleId", "ruleVersion") REFERENCES "automation_rule_versions"("tenantId", "ruleId", "version") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_executions" ADD CONSTRAINT "automation_executions_event_fkey" FOREIGN KEY ("tenantId", "eventId") REFERENCES "automation_events"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collaboration_mappings" ADD CONSTRAINT "collaboration_mappings_tenant_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collaboration_mapping_versions" ADD CONSTRAINT "collaboration_mapping_versions_mapping_fkey" FOREIGN KEY ("tenantId", "mappingId") REFERENCES "collaboration_mappings"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collaboration_runs" ADD CONSTRAINT "collaboration_runs_tenant_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collaboration_steps" ADD CONSTRAINT "collaboration_steps_run_fkey" FOREIGN KEY ("tenantId", "runId") REFERENCES "collaboration_runs"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collaboration_steps" ADD CONSTRAINT "collaboration_steps_execution_fkey" FOREIGN KEY ("tenantId", "automationExecutionId") REFERENCES "automation_executions"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_tenants" ADD CONSTRAINT "automation_tenants_tenant_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_operator_invitations" ADD CONSTRAINT "tenant_operator_invitations_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_support_mailboxes" ADD CONSTRAINT "tenant_support_mailboxes_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_support_emails" ADD CONSTRAINT "tenant_support_emails_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_identities" ADD CONSTRAINT "service_identities_tenant_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_identities" ADD CONSTRAINT "service_identities_owner_fkey" FOREIGN KEY ("tenantId", "ownerUserId") REFERENCES "User"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_identity_credentials" ADD CONSTRAINT "service_identity_credentials_service_fkey" FOREIGN KEY ("tenantId", "serviceId") REFERENCES "service_identities"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "federation_providers" ADD CONSTRAINT "federation_providers_tenant_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "federation_provider_versions" ADD CONSTRAINT "federation_versions_provider_fkey" FOREIGN KEY ("tenantId", "providerId") REFERENCES "federation_providers"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "federation_bindings" ADD CONSTRAINT "federation_bindings_provider_fkey" FOREIGN KEY ("tenantId", "providerId") REFERENCES "federation_providers"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "federation_bindings" ADD CONSTRAINT "federation_bindings_user_fkey" FOREIGN KEY ("tenantId", "userId") REFERENCES "User"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "federation_flows" ADD CONSTRAINT "federation_flows_version_fkey" FOREIGN KEY ("tenantId", "providerId", "providerVersion") REFERENCES "federation_provider_versions"("tenantId", "providerId", "version") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "federation_flows" ADD CONSTRAINT "federation_flows_binding_fkey" FOREIGN KEY ("tenantId", "bindingId") REFERENCES "federation_bindings"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "federation_sessions" ADD CONSTRAINT "federation_sessions_auth_fkey" FOREIGN KEY ("sessionId") REFERENCES "auth_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "federation_sessions" ADD CONSTRAINT "federation_sessions_version_fkey" FOREIGN KEY ("tenantId", "providerId", "providerVersion") REFERENCES "federation_provider_versions"("tenantId", "providerId", "version") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "federation_sessions" ADD CONSTRAINT "federation_sessions_binding_fkey" FOREIGN KEY ("tenantId", "bindingId") REFERENCES "federation_bindings"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "federation_policies" ADD CONSTRAINT "federation_policies_tenant_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "federation_replay" ADD CONSTRAINT "federation_replay_provider_fkey" FOREIGN KEY ("tenantId", "providerId") REFERENCES "federation_providers"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_connections" ADD CONSTRAINT "webhook_connections_service_fkey" FOREIGN KEY ("tenantId", "serviceId") REFERENCES "service_identities"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_connection_versions" ADD CONSTRAINT "webhook_versions_connection_fkey" FOREIGN KEY ("tenantId", "connectionId") REFERENCES "webhook_connections"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_version_fkey" FOREIGN KEY ("tenantId", "connectionId", "targetVersion") REFERENCES "webhook_connection_versions"("tenantId", "connectionId", "version") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_event_fkey" FOREIGN KEY ("tenantId", "eventId") REFERENCES "automation_events"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_receipts" ADD CONSTRAINT "webhook_receipts_version_fkey" FOREIGN KEY ("tenantId", "connectionId", "targetVersion") REFERENCES "webhook_connection_versions"("tenantId", "connectionId", "version") ON DELETE RESTRICT ON UPDATE CASCADE;


-- AddCheckConstraint (core_access & core_bindings)
ALTER TABLE "platform_tenant_core_grants" ADD CONSTRAINT "platform_tenant_core_state" CHECK ("state" IN ('enabled', 'disabled'));
ALTER TABLE "platform_tenant_core_grants" ADD CONSTRAINT "platform_tenant_core_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991);
ALTER TABLE "platform_member_core_assignments" ADD CONSTRAINT "platform_member_core_state" CHECK ("state" IN ('assigned', 'revoked'));
ALTER TABLE "platform_member_core_assignments" ADD CONSTRAINT "platform_member_core_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991);
ALTER TABLE "platform_core_management_operations" ADD CONSTRAINT "platform_core_management_kind" CHECK ("kind" IN ('tenant_grant', 'member_assignment'));
ALTER TABLE "platform_core_bindings" ADD CONSTRAINT "platform_core_binding_container" CHECK (("container_type" IS NULL AND "container_id" IS NULL) OR ("container_type" IS NOT NULL AND "container_id" IS NOT NULL));
ALTER TABLE "platform_core_bindings" ADD CONSTRAINT "platform_core_binding_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991);
