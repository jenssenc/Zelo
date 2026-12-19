-- CreateEnum
CREATE TYPE "WorkspaceStatus" AS ENUM ('active', 'frozen', 'disabled');

-- CreateEnum
CREATE TYPE "RentalInventoryMode" AS ENUM ('serialized', 'quantity', 'consumable', 'bundle');

-- CreateEnum
CREATE TYPE "RentalAssetState" AS ENUM ('available', 'reserved', 'rented', 'inspection', 'maintenance', 'disabled');

-- CreateEnum
CREATE TYPE "RentalOrderV1Status" AS ENUM ('draft', 'reserved', 'pickup_overdue', 'ready_for_pickup', 'renting', 'return_inspection', 'settling', 'completed', 'cancelled', 'no_show');

-- CreateEnum
CREATE TYPE "RentalReservationState" AS ENUM ('soft', 'confirmed', 'fulfilled', 'released', 'expired', 'cancelled');

-- CreateTable
CREATE TABLE "business_workspaces" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "categoryCode" VARCHAR(64) NOT NULL,
    "categoryVersionId" VARCHAR(191),
    "categoryAdoptionRevision" INTEGER NOT NULL DEFAULT 0,
    "status" "WorkspaceStatus" NOT NULL DEFAULT 'active',
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "defaultMarker" TEXT NOT NULL,
    "runMode" TEXT NOT NULL DEFAULT 'development',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "business_workspaces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workspace_members" (
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "roleId" TEXT,
    "dataScope" "SystemDataScope",
    "locationScope" JSONB,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workspace_members_pkey" PRIMARY KEY ("workspaceId","userId")
);

-- CreateTable
CREATE TABLE "rental_core_state_snapshots" (
    "workspaceId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "state" JSONB NOT NULL,
    "configurationRevision" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_core_state_snapshots_pkey" PRIMARY KEY ("workspaceId")
);

-- CreateTable
CREATE TABLE "rental_business_state_snapshots" (
    "workspaceId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "state" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_business_state_snapshots_pkey" PRIMARY KEY ("workspaceId")
);

-- CreateTable
CREATE TABLE "customer_profiles" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "customerType" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "phoneMasked" TEXT NOT NULL,
    "email" TEXT,
    "identityVerified" BOOLEAN NOT NULL DEFAULT false,
    "identityNoMasked" TEXT,
    "gender" VARCHAR(16),
    "birthday" DATE,
    "sourceChannel" VARCHAR(32),
    "region" VARCHAR(64),
    "avatarStorageKey" VARCHAR(191),
    "createdByUserId" VARCHAR(191),
    "createdInWorkspaceId" VARCHAR(191),
    "qualifications" JSONB NOT NULL,
    "corporateName" TEXT,
    "corporateTaxNo" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "sourceMemberId" TEXT,
    "mergedIntoCustomerId" TEXT,
    "ordinaryRevision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_approved_profile_changes" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "actorId" VARCHAR(191) NOT NULL,
    "changeKey" VARCHAR(128) NOT NULL,
    "baseRevision" INTEGER NOT NULL,
    "beforeName" VARCHAR(191) NOT NULL,
    "afterName" VARCHAR(191) NOT NULL,
    "changeHash" CHAR(64) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_approved_profile_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_approved_profile_operations" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "actorId" VARCHAR(191) NOT NULL,
    "operationKey" VARCHAR(191) NOT NULL,
    "commandHash" CHAR(64) NOT NULL,
    "changeId" VARCHAR(36) NOT NULL,
    "changeHash" CHAR(64) NOT NULL,
    "baseRevision" INTEGER NOT NULL,
    "resultRevision" INTEGER NOT NULL,
    "resultName" VARCHAR(191) NOT NULL,
    "resultHash" CHAR(64) NOT NULL,
    "approvalRef" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_approved_profile_operations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_identity_verifications" (
    "id" TEXT NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "customerId" VARCHAR(191) NOT NULL,
    "credentialType" VARCHAR(32) NOT NULL,
    "result" VARCHAR(16) NOT NULL,
    "evidenceFileAssetIds" JSONB NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "reviewerUserId" VARCHAR(191) NOT NULL,
    "reviewerName" VARCHAR(120) NOT NULL,
    "reviewedAt" TIMESTAMP(3) NOT NULL,
    "verifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_identity_verifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_memberships" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "levelName" TEXT NOT NULL DEFAULT '普通会员',
    "status" TEXT NOT NULL DEFAULT 'active',
    "firstOrderAt" TIMESTAMP(3),
    "suspendedAt" TIMESTAMP(3),
    "restrictedAt" TIMESTAMP(3),
    "exitedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_memberships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_accounts" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "loginPhone" TEXT NOT NULL,
    "loginPhoneMasked" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "suspendedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "lastReason" TEXT,
    "lastOperator" TEXT,
    "passwordHash" TEXT,
    "passwordUpdatedAt" TIMESTAMP(3),
    "mustChangePassword" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_channel_profiles" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "brandName" VARCHAR(191),
    "brandLogoUrl" VARCHAR(512),
    "faviconUrl" VARCHAR(512),
    "customerServicePhone" VARCHAR(32),
    "customerServiceHours" VARCHAR(64),
    "userAgreementName" VARCHAR(64),
    "userAgreementVersion" VARCHAR(64),
    "userAgreementUrl" VARCHAR(512),
    "userAgreementBody" TEXT,
    "privacyPolicyName" VARCHAR(64),
    "privacyPolicyVersion" VARCHAR(64),
    "privacyPolicyUrl" VARCHAR(512),
    "privacyPolicyBody" TEXT,
    "helpIntro" TEXT,
    "helpFaqJson" JSONB,
    "bannerTitle" VARCHAR(64),
    "bannerSubtitle" VARCHAR(120),
    "themeColor" VARCHAR(16),
    "adminCornerRadius" INTEGER,
    "adminContainerRadius" INTEGER,
    "adminButtonRadius" INTEGER,
    "adminInputRadius" INTEGER,
    "smsLoginEnabled" BOOLEAN NOT NULL DEFAULT true,
    "passwordLoginEnabled" BOOLEAN NOT NULL DEFAULT true,
    "defaultWorkspaceId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_channel_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_channel_workspaces" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_channel_workspaces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "website_channel_profiles" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "slogan" VARCHAR(120),
    "heroTitle" VARCHAR(120),
    "heroDescription" VARCHAR(400),
    "heroImageUrl" VARCHAR(512),
    "secondaryColor" VARCHAR(16),
    "footerText" VARCHAR(600),
    "contactAddress" VARCHAR(256),
    "ctaTitle" VARCHAR(120),
    "ctaDescription" VARCHAR(400),
    "seoTitle" VARCHAR(120),
    "seoDescription" VARCHAR(400),
    "seoKeywords" VARCHAR(256),
    "showPoweredBy" BOOLEAN NOT NULL DEFAULT true,
    "customDomain" VARCHAR(191),
    "categoryImagesJson" JSONB,
    "advantagesJson" JSONB,
    "stepsJson" JSONB,
    "testimonialsJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "website_channel_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "website_assets" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "scene" VARCHAR(32) NOT NULL,
    "mimeType" VARCHAR(64) NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "website_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mini_program_channels" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "appId" VARCHAR(191) NOT NULL,
    "appSecretEncrypted" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "lastTestStatus" VARCHAR(32) NOT NULL DEFAULT 'not_tested',
    "lastTestAt" TIMESTAMP(3),
    "lastTestError" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "mini_program_channels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_wechat_identities" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "openId" VARCHAR(191) NOT NULL,
    "unionId" VARCHAR(191),
    "appId" VARCHAR(191) NOT NULL,
    "boundAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_wechat_identities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_delivery_addresses" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "recipient" VARCHAR(120) NOT NULL,
    "phone" VARCHAR(32) NOT NULL,
    "phoneMasked" VARCHAR(32) NOT NULL,
    "countryCode" VARCHAR(8) NOT NULL DEFAULT 'CN',
    "province" VARCHAR(64) NOT NULL,
    "city" VARCHAR(64) NOT NULL,
    "district" VARCHAR(64),
    "detail" VARCHAR(255) NOT NULL,
    "postalCode" VARCHAR(16),
    "latitude" DECIMAL(10,7),
    "longitude" DECIMAL(10,7),
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "status" VARCHAR(16) NOT NULL DEFAULT 'active',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_delivery_addresses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_order_delivery_snapshots" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "quoteId" TEXT NOT NULL,
    "orderId" TEXT,
    "addressId" TEXT,
    "snapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_order_delivery_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_registration_challenges" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "sourceWorkspaceId" TEXT,
    "method" VARCHAR(16) NOT NULL,
    "purpose" VARCHAR(32) NOT NULL DEFAULT 'registration',
    "identifierHash" CHAR(64) NOT NULL,
    "maskedDestination" VARCHAR(64) NOT NULL,
    "codeHash" CHAR(64) NOT NULL,
    "status" VARCHAR(32) NOT NULL DEFAULT 'pending_verification',
    "deliveryMode" VARCHAR(24) NOT NULL DEFAULT 'development',
    "requestKey" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "verifiedAt" TIMESTAMP(3),
    "verificationTokenHash" CHAR(64),
    "consumedAt" TIMESTAMP(3),
    "registrationId" TEXT,
    "registeredCustomerId" TEXT,
    "registrationResult" VARCHAR(32),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_registration_challenges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_auth_sessions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "refreshTokenHash" CHAR(64) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "lastUsedAt" TIMESTAMP(3),
    "wechatIdentityId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_auth_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_api_rate_buckets" (
    "id" TEXT NOT NULL,
    "scopeKey" CHAR(64) NOT NULL,
    "bucketStart" TIMESTAMP(3) NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_api_rate_buckets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_corporate_profiles" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "legalName" TEXT NOT NULL,
    "unifiedSocialCreditCode" TEXT NOT NULL,
    "unifiedSocialCreditCodeMasked" TEXT NOT NULL,
    "registeredAddress" TEXT,
    "legalRepName" TEXT,
    "legalRepPhoneMasked" TEXT,
    "industry" TEXT,
    "scale" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_corporate_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_corporate_invoice_profiles" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "invoiceType" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "taxNo" TEXT NOT NULL,
    "registeredAddress" TEXT,
    "bankName" TEXT,
    "bankAccountMasked" TEXT,
    "contactPhoneMasked" TEXT,
    "receiveEmail" TEXT,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "defaultMarker" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_corporate_invoice_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_corporate_contracts" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "contractNo" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "signedAt" TIMESTAMP(3),
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "effectiveTo" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'draft',
    "fileRef" TEXT,
    "terminatedReason" TEXT,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_corporate_contracts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_corporate_credits" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "creditLimit" DECIMAL(12,2) NOT NULL,
    "settlementTermDays" INTEGER NOT NULL DEFAULT 0,
    "billingCycle" TEXT NOT NULL DEFAULT 'monthly',
    "status" TEXT NOT NULL DEFAULT 'active',
    "approvedBy" TEXT,
    "approvedAt" TIMESTAMP(3),
    "reason" TEXT,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_corporate_credits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_corporate_credit_ledger" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "workspaceId" TEXT,
    "orderId" TEXT,
    "entryType" VARCHAR(24) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "reservedDelta" DECIMAL(12,2) NOT NULL,
    "receivableDelta" DECIMAL(12,2) NOT NULL,
    "reservedAfter" DECIMAL(12,2) NOT NULL,
    "receivableAfter" DECIMAL(12,2) NOT NULL,
    "currency" VARCHAR(8) NOT NULL DEFAULT 'CNY',
    "idempotencyKey" VARCHAR(191) NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "operator" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_corporate_credit_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_contacts" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "phoneMasked" TEXT NOT NULL,
    "email" TEXT,
    "relation" TEXT,
    "linkedCustomerId" TEXT,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'active',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_contacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_authorized_agents" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "agentName" TEXT NOT NULL,
    "agentPhone" TEXT NOT NULL,
    "agentPhoneMasked" TEXT NOT NULL,
    "agentIdNoMasked" TEXT,
    "authorityScope" JSONB NOT NULL,
    "validFrom" TIMESTAMP(3) NOT NULL,
    "validTo" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'active',
    "evidenceRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_authorized_agents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_status_history" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "workspaceId" TEXT,
    "action" TEXT NOT NULL,
    "fromStatus" TEXT,
    "toStatus" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "operator" TEXT,
    "approver" TEXT,
    "at" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_risk_records" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "workspaceId" TEXT,
    "riskType" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "detail" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "raisedBy" TEXT,
    "raisedAt" TIMESTAMP(3) NOT NULL,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "closeReason" TEXT,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_risk_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_qualification_refs" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "qualificationType" TEXT NOT NULL,
    "referenceNoMasked" TEXT,
    "issuedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "verifiedAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'not_submitted',
    "source" VARCHAR(32) NOT NULL DEFAULT 'manual',
    "currentRevisionId" TEXT,
    "evidenceRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_qualification_refs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_membership_registration_settings" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "registrationMode" TEXT NOT NULL DEFAULT 'manual',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_membership_registration_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_membership_reviews" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "sourceWorkspaceId" TEXT,
    "customerId" TEXT NOT NULL,
    "reviewType" TEXT NOT NULL,
    "qualificationType" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "channel" TEXT NOT NULL,
    "requestKey" TEXT,
    "payload" JSONB,
    "reason" TEXT,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_membership_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_qualification_revisions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "qualificationType" TEXT NOT NULL,
    "categoryCode" TEXT NOT NULL,
    "capabilityCode" TEXT,
    "applicableScope" JSONB NOT NULL,
    "referenceNoMasked" TEXT,
    "issuedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "evidenceRef" VARCHAR(512),
    "source" VARCHAR(32) NOT NULL,
    "submittedBy" TEXT,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "qualificationStatus" VARCHAR(32) NOT NULL DEFAULT 'pending',
    "reviewStatus" VARCHAR(32) NOT NULL DEFAULT 'pending',
    "reviewReason" TEXT,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_qualification_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_membership_qualification_types" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "categoryCode" TEXT NOT NULL,
    "capabilityCode" TEXT,
    "requiredForBooking" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'enabled',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_membership_qualification_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_corporate_memberships" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "corporateCustomerId" TEXT NOT NULL,
    "personalCustomerId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'employee',
    "department" TEXT,
    "employeeNo" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveTo" TIMESTAMP(3),
    "reason" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_corporate_memberships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "enterprise_corporate_status_recipients" (
    "tenantId" TEXT NOT NULL,
    "historyId" TEXT NOT NULL,
    "corporateCustomerId" TEXT NOT NULL,
    "recipientCustomerId" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "membershipUpdatedAt" TIMESTAMP(3) NOT NULL,
    "capturedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "enterprise_corporate_status_recipients_pkey" PRIMARY KEY ("tenantId","historyId","recipientCustomerId")
);

-- CreateTable
CREATE TABLE "enterprise_portal_tenant_settings" (
    "tenantId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "enterprise_portal_tenant_settings_pkey" PRIMARY KEY ("tenantId")
);

-- CreateTable
CREATE TABLE "enterprise_corporate_portals" (
    "tenantId" TEXT NOT NULL,
    "corporateCustomerId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "enterprise_corporate_portals_pkey" PRIMARY KEY ("tenantId","corporateCustomerId")
);

-- CreateTable
CREATE TABLE "enterprise_portal_grants" (
    "tenantId" TEXT NOT NULL,
    "corporateCustomerId" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "action" VARCHAR(40) NOT NULL,
    "membershipUpdatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "enterprise_portal_grants_pkey" PRIMARY KEY ("tenantId","corporateCustomerId","membershipId","action")
);

-- CreateTable
CREATE TABLE "enterprise_workflow_requests" (
    "tenantId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "kind" VARCHAR(40) NOT NULL,
    "applicantCustomerId" TEXT NOT NULL,
    "corporateCustomerId" TEXT,
    "state" VARCHAR(40) NOT NULL DEFAULT 'draft',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "payload" JSONB NOT NULL,
    "decisionReason" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "enterprise_workflow_requests_pkey" PRIMARY KEY ("tenantId","id")
);

-- CreateTable
CREATE TABLE "enterprise_invite_policies" (
    "tenantId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "policy" JSONB NOT NULL,

    CONSTRAINT "enterprise_invite_policies_pkey" PRIMARY KEY ("tenantId")
);

-- CreateTable
CREATE TABLE "enterprise_invites" (
    "tenantId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "corporateCustomerId" TEXT NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'active',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "maxUses" INTEGER NOT NULL,
    "used" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "enterprise_invites_pkey" PRIMARY KEY ("tenantId","id")
);

-- CreateTable
CREATE TABLE "enterprise_scope_policies" (
    "tenantId" TEXT NOT NULL,
    "corporateCustomerId" TEXT NOT NULL,
    "scopeKey" TEXT NOT NULL,
    "membershipUpdatedAt" TIMESTAMP(3),
    "revision" INTEGER NOT NULL DEFAULT 1,
    "policy" JSONB NOT NULL,

    CONSTRAINT "enterprise_scope_policies_pkey" PRIMARY KEY ("tenantId","corporateCustomerId","scopeKey")
);

-- CreateTable
CREATE TABLE "enterprise_booking_approvals" (
    "tenantId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "corporateCustomerId" TEXT NOT NULL,
    "applicantCustomerId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "quoteId" TEXT NOT NULL,
    "state" VARCHAR(20) NOT NULL DEFAULT 'pending',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "requestFingerprint" CHAR(64) NOT NULL,
    "request" JSONB NOT NULL,
    "quote" JSONB NOT NULL,
    "basis" JSONB NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "purpose" VARCHAR(500) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "orderId" TEXT,
    "approvedBy" TEXT,
    "reviewerMembershipId" TEXT,
    "reviewerMembershipUpdatedAt" TIMESTAMP(3),
    "executionKey" VARCHAR(128),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "enterprise_booking_approvals_pkey" PRIMARY KEY ("tenantId","id")
);

-- CreateTable
CREATE TABLE "enterprise_extension_approvals" (
    "tenantId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "corporateCustomerId" TEXT NOT NULL,
    "applicantCustomerId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "expectedOrderUpdatedAt" VARCHAR(40) NOT NULL,
    "requestFingerprint" CHAR(64) NOT NULL,
    "previewFingerprint" CHAR(64) NOT NULL,
    "request" JSONB NOT NULL,
    "preview" JSONB NOT NULL,
    "basis" JSONB NOT NULL,
    "state" VARCHAR(20) NOT NULL DEFAULT 'pending',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "reason" VARCHAR(500) NOT NULL,
    "decisionReason" VARCHAR(500),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "approvedBy" TEXT,
    "reviewerMembershipId" TEXT,
    "reviewerMembershipUpdatedAt" TIMESTAMP(3),
    "extensionId" TEXT,
    "executionKey" VARCHAR(128),
    "closedOperationKey" VARCHAR(128),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "enterprise_extension_approvals_pkey" PRIMARY KEY ("tenantId","id")
);

-- CreateTable
CREATE TABLE "enterprise_rental_handoff_requests" (
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "applicantCustomerId" TEXT NOT NULL,
    "corporateCustomerId" TEXT NOT NULL,
    "corporateMembershipId" TEXT NOT NULL,
    "state" VARCHAR(40) NOT NULL DEFAULT 'pending',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "material" JSONB NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "pendingMarker" CHAR(64),
    "merchantReviewReason" VARCHAR(500),
    "reviewedBy" VARCHAR(191),
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "enterprise_rental_handoff_requests_pkey" PRIMARY KEY ("tenantId","workspaceId","id")
);

-- CreateTable
CREATE TABLE "enterprise_portal_operations" (
    "tenantId" TEXT NOT NULL,
    "operationKey" VARCHAR(128) NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "target" VARCHAR(191) NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "result" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "enterprise_portal_operations_pkey" PRIMARY KEY ("tenantId","operationKey")
);

-- CreateTable
CREATE TABLE "customer_membership_plans" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_membership_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_membership_plan_versions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "levelRank" INTEGER NOT NULL DEFAULT 1,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isRecommended" BOOLEAN NOT NULL DEFAULT false,
    "appVisible" BOOLEAN NOT NULL DEFAULT false,
    "effectiveFrom" TIMESTAMP(3),
    "effectiveTo" TIMESTAMP(3),
    "eligibility" JSONB NOT NULL,
    "benefits" JSONB NOT NULL,
    "createdBy" TEXT,
    "publishedBy" TEXT,
    "publishedAt" TIMESTAMP(3),
    "disabledBy" TEXT,
    "disabledAt" TIMESTAMP(3),
    "disableReason" TEXT,
    "restoredFromVersionId" TEXT,
    "restoreReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_membership_plan_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_membership_plan_assignments" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "planVersionId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveTo" TIMESTAMP(3),
    "reason" TEXT,
    "grantedBy" TEXT,
    "revokedBy" TEXT,
    "revokedAt" TIMESTAMP(3),
    "revokeReason" TEXT,
    "snapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_membership_plan_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_merge_mappings" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "sourceCustomerId" TEXT NOT NULL,
    "targetCustomerId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "operator" TEXT,
    "approver" TEXT,
    "fieldDiff" JSONB,
    "membershipSnapshot" JSONB,
    "mergedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_merge_mappings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_sensitive_access_audits" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT,
    "customerId" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "revealed" BOOLEAN NOT NULL DEFAULT false,
    "operator" TEXT,
    "permission" TEXT,
    "reason" TEXT,
    "at" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_sensitive_access_audits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentPrintJob" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "documentNo" TEXT NOT NULL,
    "documentType" TEXT NOT NULL,
    "templateCode" TEXT NOT NULL,
    "businessType" TEXT NOT NULL,
    "businessId" TEXT,
    "status" TEXT NOT NULL,
    "fileAssetId" TEXT,
    "operator" TEXT,
    "payload" JSONB NOT NULL,
    "result" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DocumentPrintJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TBoxDevice" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "cid" TEXT NOT NULL,
    "simNo" TEXT,
    "model" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'unbound',
    "boundVehicleId" TEXT,
    "boundPlateNo" TEXT,
    "vehicleModel" TEXT,
    "firmwareVersion" TEXT,
    "appVersion" TEXT,
    "warrantyExpireAt" TIMESTAMP(3),
    "supportsIButton" BOOLEAN NOT NULL DEFAULT false,
    "iButtonCode" TEXT,
    "powerOnAt" TIMESTAMP(3),
    "lastHeartbeatAt" TIMESTAMP(3),
    "telemetry" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TBoxDevice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_category_definitions" (
    "code" VARCHAR(64) NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "supportedInventoryModes" JSONB NOT NULL,
    "defaultCapabilities" JSONB NOT NULL,
    "terminology" JSONB NOT NULL,
    "attributeSchema" JSONB NOT NULL,
    "businessModel" JSONB NOT NULL,
    "version" TEXT NOT NULL,
    "openingScope" VARCHAR(24) NOT NULL DEFAULT 'all',
    "openingTenantIds" JSONB,
    "openingRevision" INTEGER NOT NULL DEFAULT 0,
    "recommendedVersionId" VARCHAR(191),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_category_definitions_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "rental_category_versions" (
    "id" VARCHAR(191) NOT NULL,
    "categoryCode" VARCHAR(64) NOT NULL,
    "versionLabel" VARCHAR(64) NOT NULL,
    "structureVersion" INTEGER NOT NULL DEFAULT 1,
    "sourceVersionId" VARCHAR(191),
    "sourceKind" VARCHAR(32) NOT NULL,
    "status" VARCHAR(24) NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "definition" JSONB NOT NULL,
    "dependencyDigest" JSONB,
    "publishedAt" TIMESTAMP(3),
    "publishedBy" VARCHAR(191),
    "publishReason" VARCHAR(512),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_category_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_category_version_policies" (
    "versionId" VARCHAR(191) NOT NULL,
    "createScope" VARCHAR(24) NOT NULL DEFAULT 'all',
    "createTenantIds" JSONB,
    "upgradeScope" VARCHAR(24) NOT NULL DEFAULT 'all',
    "upgradeTenantIds" JSONB,
    "restoreScope" VARCHAR(24) NOT NULL DEFAULT 'all',
    "restoreTenantIds" JSONB,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_category_version_policies_pkey" PRIMARY KEY ("versionId")
);

-- CreateTable
CREATE TABLE "rental_category_governance_audits" (
    "id" VARCHAR(191) NOT NULL,
    "categoryCode" VARCHAR(64) NOT NULL,
    "versionId" VARCHAR(191),
    "action" VARCHAR(48) NOT NULL,
    "actorId" VARCHAR(191) NOT NULL,
    "reason" VARCHAR(512) NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rental_category_governance_audits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_category_adoption_audits" (
    "id" VARCHAR(191) NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "fromVersionId" VARCHAR(191),
    "toVersionId" VARCHAR(191) NOT NULL,
    "fromRevision" INTEGER NOT NULL,
    "toRevision" INTEGER NOT NULL,
    "action" VARCHAR(24) NOT NULL,
    "actorId" VARCHAR(191) NOT NULL,
    "reason" VARCHAR(512) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rental_category_adoption_audits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_category_adoption_preparations" (
    "id" VARCHAR(191) NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "targetVersionId" VARCHAR(191) NOT NULL,
    "sourceRevision" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "patches" JSONB NOT NULL,
    "createdBy" VARCHAR(191) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_category_adoption_preparations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_category_preparation_batches" (
    "id" VARCHAR(191) NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "preparationId" VARCHAR(191) NOT NULL,
    "batchId" VARCHAR(128) NOT NULL,
    "actorId" VARCHAR(191) NOT NULL,
    "inputFingerprint" CHAR(64) NOT NULL,
    "result" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rental_category_preparation_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_rental_profiles" (
    "tenantId" TEXT NOT NULL,
    "categoryCode" VARCHAR(64) NOT NULL,
    "capabilities" JSONB NOT NULL,
    "terminology" JSONB NOT NULL,
    "configVersion" TEXT NOT NULL,
    "configurationRevision" INTEGER NOT NULL DEFAULT 1,
    "initializedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tenant_rental_profiles_pkey" PRIMARY KEY ("tenantId")
);

-- CreateTable
CREATE TABLE "workspace_capability_instances" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "implementationVersion" TEXT NOT NULL,
    "configVersion" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "enabledAt" TIMESTAMP(3),
    "pausedAt" TIMESTAMP(3),
    "disabledAt" TIMESTAMP(3),
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workspace_capability_instances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workspace_capability_audits" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "fromStatus" TEXT,
    "toStatus" TEXT NOT NULL,
    "implementationVersion" TEXT,
    "configVersion" TEXT,
    "configSnapshot" JSONB,
    "reason" TEXT NOT NULL,
    "operator" TEXT,
    "at" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workspace_capability_audits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "capability_hook_audits" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "point" TEXT NOT NULL,
    "capability" TEXT NOT NULL,
    "implementationVersion" TEXT NOT NULL,
    "configVersion" TEXT NOT NULL,
    "decision" TEXT NOT NULL,
    "failed" BOOLEAN NOT NULL DEFAULT false,
    "subjectType" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "blockReasons" JSONB,
    "notices" JSONB,
    "linkedTasks" JSONB,
    "feeBases" JSONB,
    "operator" TEXT,
    "at" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "capability_hook_audits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_coupon_templates" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "discountType" TEXT NOT NULL,
    "discountValue" DECIMAL(12,2) NOT NULL,
    "minimumSpend" DECIMAL(12,2) NOT NULL,
    "maximumDiscount" DECIMAL(12,2),
    "appliesTo" TEXT NOT NULL DEFAULT 'rental',
    "stackableWithDiscountPlans" BOOLEAN NOT NULL DEFAULT true,
    "totalQuota" INTEGER NOT NULL,
    "claimedQuantity" INTEGER NOT NULL DEFAULT 0,
    "perCustomerLimit" INTEGER NOT NULL DEFAULT 1,
    "perCustomerUseLimit" INTEGER NOT NULL DEFAULT 1,
    "totalBudget" DECIMAL(12,2),
    "lockedBudget" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "redeemedBudget" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "claimFrom" TIMESTAMP(3) NOT NULL,
    "claimTo" TIMESTAMP(3) NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "effectiveTo" TIMESTAMP(3) NOT NULL,
    "applicableRentalFrom" TIMESTAMP(3),
    "applicableRentalTo" TIMESTAMP(3),
    "applicableItemGroupIds" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "version" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_coupon_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_fulfillment_locations" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "organizationId" VARCHAR(191),
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "operatorId" TEXT,
    "operatorType" TEXT,
    "operatorName" TEXT,
    "parentLocationId" TEXT,
    "capabilities" JSONB NOT NULL,
    "address" TEXT,
    "province" VARCHAR(64),
    "city" VARCHAR(64),
    "district" VARCHAR(64),
    "timezone" VARCHAR(64),
    "latitude" DECIMAL(10,7),
    "longitude" DECIMAL(10,7),
    "contactName" TEXT,
    "contactPhone" TEXT,
    "businessHours" TEXT,
    "status" TEXT NOT NULL DEFAULT 'enabled',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_fulfillment_locations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_item_groups" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "categoryCode" VARCHAR(64) NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "inventoryMode" "RentalInventoryMode" NOT NULL,
    "unit" TEXT NOT NULL DEFAULT '件',
    "description" TEXT,
    "attributes" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'enabled',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_item_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_pricing_groups" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "categoryCode" VARCHAR(64) NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "defaultPricingUnit" TEXT,
    "status" TEXT NOT NULL DEFAULT 'enabled',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_pricing_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_pricing_group_members" (
    "id" TEXT NOT NULL,
    "pricingGroupId" TEXT NOT NULL,
    "itemGroupId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rental_pricing_group_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_bundle_components" (
    "id" TEXT NOT NULL,
    "bundleItemGroupId" TEXT NOT NULL,
    "componentItemGroupId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "optional" BOOLEAN NOT NULL DEFAULT false,
    "substitutionGroup" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rental_bundle_components_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_assets" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "itemGroupId" TEXT NOT NULL,
    "assetNo" TEXT NOT NULL,
    "serialNo" TEXT,
    "locationId" TEXT NOT NULL,
    "status" "RentalAssetState" NOT NULL DEFAULT 'available',
    "attributes" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_asset_status_history" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "assetNo" VARCHAR(191) NOT NULL,
    "fromStatus" "RentalAssetState",
    "toStatus" "RentalAssetState" NOT NULL,
    "source" VARCHAR(24) NOT NULL,
    "sourceId" VARCHAR(191),
    "reason" VARCHAR(500) NOT NULL,
    "operator" VARCHAR(191) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rental_asset_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_attribute_unique_values" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "entityType" VARCHAR(32) NOT NULL,
    "fieldCode" VARCHAR(64) NOT NULL,
    "normalizedHash" CHAR(64) NOT NULL,
    "normalizedValue" VARCHAR(512) NOT NULL,
    "entityId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_attribute_unique_values_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_stock_balances" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "itemGroupId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "onHandQuantity" INTEGER NOT NULL DEFAULT 0,
    "reservedQuantity" INTEGER NOT NULL DEFAULT 0,
    "maintenanceQuantity" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_stock_balances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_stock_ledger_entries" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "operationId" VARCHAR(191) NOT NULL,
    "entryKind" VARCHAR(8) NOT NULL,
    "operationType" VARCHAR(24) NOT NULL,
    "itemGroupId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "quantityDelta" INTEGER NOT NULL,
    "onHandBefore" INTEGER NOT NULL,
    "onHandAfter" INTEGER NOT NULL,
    "maintenanceDelta" INTEGER NOT NULL DEFAULT 0,
    "reservedQuantity" INTEGER NOT NULL,
    "maintenanceQuantity" INTEGER NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "batchNo" VARCHAR(100),
    "sourceDocumentNo" VARCHAR(100),
    "sourceOrderId" VARCHAR(191),
    "sourceInspectionId" VARCHAR(191),
    "sourceDispositionId" VARCHAR(191),
    "idempotencyKey" VARCHAR(191) NOT NULL,
    "requestFingerprint" CHAR(64) NOT NULL,
    "operator" VARCHAR(191) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rental_stock_ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_stock_dispositions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "inspectionId" TEXT,
    "returnBatchKey" VARCHAR(191) NOT NULL,
    "dedupeKey" VARCHAR(191) NOT NULL,
    "itemGroupId" VARCHAR(191) NOT NULL,
    "locationId" VARCHAR(191) NOT NULL,
    "assetId" VARCHAR(191),
    "quantity" INTEGER NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "bufferUntil" TIMESTAMP(3) NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "blockReason" VARCHAR(500),
    "restoredQuantity" INTEGER NOT NULL DEFAULT 0,
    "restoredAt" TIMESTAMP(3),
    "restoredBy" VARCHAR(191),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_stock_dispositions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_work_orders" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "workNo" TEXT NOT NULL,
    "type" VARCHAR(24) NOT NULL,
    "status" VARCHAR(24) NOT NULL,
    "dispositionId" TEXT,
    "orderId" TEXT,
    "inspectionId" TEXT,
    "itemGroupId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "assetId" TEXT,
    "quantity" INTEGER NOT NULL,
    "assigneeId" TEXT,
    "assigneeName" TEXT,
    "reason" TEXT NOT NULL,
    "result" TEXT,
    "attachments" JSONB NOT NULL,
    "startedAt" TIMESTAMP(3),
    "submittedAt" TIMESTAMP(3),
    "reviewedAt" TIMESTAMP(3),
    "reviewedBy" TEXT,
    "reviewReason" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_work_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_orders" (
    "categoryVersionId" VARCHAR(191),
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "orderNo" TEXT NOT NULL,
    "assignment" JSONB,
    "categoryCode" VARCHAR(64) NOT NULL,
    "status" "RentalOrderV1Status" NOT NULL DEFAULT 'reserved',
    "customerType" TEXT NOT NULL,
    "customerId" TEXT,
    "customerName" TEXT NOT NULL,
    "contactPhone" TEXT,
    "membershipSnapshot" JSONB,
    "membershipBenefitEvaluations" JSONB,
    "fulfillmentMode" TEXT NOT NULL,
    "fulfillmentLocationId" TEXT NOT NULL,
    "fulfillmentLocationName" TEXT NOT NULL,
    "fulfillmentLocationSnapshot" JSONB,
    "returnLocationId" TEXT,
    "returnLocationName" TEXT,
    "returnLocationSnapshot" JSONB,
    "deliveryAddressSnapshot" JSONB,
    "startAt" TIMESTAMP(3) NOT NULL,
    "actualRentalStartAt" TIMESTAMP(3),
    "endAt" TIMESTAMP(3) NOT NULL,
    "effectiveEndAt" TIMESTAMP(3),
    "carrierRentalDueAt" TIMESTAMP(3),
    "quoteId" TEXT NOT NULL,
    "quoteNo" TEXT NOT NULL,
    "pricingPlanVersion" TEXT NOT NULL,
    "ruleVersion" TEXT NOT NULL,
    "ruleSnapshot" JSONB NOT NULL,
    "inspectionTemplateSnapshots" JSONB,
    "calendarVersion" TEXT,
    "calendarSnapshot" JSONB,
    "capabilitySnapshot" JSONB,
    "capabilityRequirementsSnapshot" JSONB,
    "capabilityDecisions" JSONB,
    "capabilityExceptions" JSONB,
    "serviceSnapshots" JSONB,
    "priceVersionId" TEXT,
    "priceVersion" TEXT,
    "contractSubjectCustomerId" TEXT,
    "payerSubjectCustomerId" TEXT,
    "userSubjectCustomerId" TEXT,
    "agentId" TEXT,
    "subjectSnapshot" JSONB,
    "chargeLines" JSONB NOT NULL,
    "feeReviews" JSONB,
    "rentalAmount" DECIMAL(12,2) NOT NULL,
    "discountAmount" DECIMAL(12,2) NOT NULL,
    "couponAmount" DECIMAL(12,2) NOT NULL,
    "serviceAmount" DECIMAL(12,2) NOT NULL,
    "fulfillmentAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "depositAmount" DECIMAL(12,2) NOT NULL,
    "preAuthAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "legacyDepositUnverified" BOOLEAN NOT NULL DEFAULT false,
    "legacyDepositUnverifiedAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "payableAmount" DECIMAL(12,2) NOT NULL,
    "adjustmentAmount" DECIMAL(12,2) NOT NULL,
    "finalPayableAmount" DECIMAL(12,2) NOT NULL,
    "taxRate" DECIMAL(6,4) NOT NULL DEFAULT 0,
    "taxAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "currency" VARCHAR(8) NOT NULL DEFAULT 'CNY',
    "totalAmount" DECIMAL(12,2) NOT NULL,
    "cancellationReason" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "pickupOverdueAt" TIMESTAMP(3),
    "noShowNoticeAt" TIMESTAMP(3),
    "noShowAt" TIMESTAMP(3),
    "noShowReason" TEXT,
    "completedAt" TIMESTAMP(3),
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_order_document_snapshots" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "documentType" VARCHAR(32) NOT NULL,
    "templateCode" VARCHAR(64) NOT NULL,
    "documentNo" VARCHAR(191) NOT NULL,
    "sourceOrderUpdatedAt" TIMESTAMP(3) NOT NULL,
    "snapshotAt" TIMESTAMP(3) NOT NULL,
    "contentHash" CHAR(64) NOT NULL,
    "snapshot" JSONB NOT NULL,
    "html" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rental_order_document_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_funding_events" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "instrument" VARCHAR(20) NOT NULL,
    "action" VARCHAR(20) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "balanceAfter" DECIMAL(12,2) NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'mock',
    "paymentMethod" VARCHAR(24),
    "idempotencyKey" TEXT NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "operator" TEXT,
    "failureCode" TEXT,
    "at" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rental_funding_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_carrier_shipment_events" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "type" VARCHAR(32) NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "carrierName" VARCHAR(120) NOT NULL,
    "trackingNumber" VARCHAR(191) NOT NULL,
    "evidenceFileAssetIds" JSONB NOT NULL,
    "recordedBy" VARCHAR(191) NOT NULL,
    "idempotencyKey" VARCHAR(191) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rental_carrier_shipment_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_offline_payment_registrations" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "instrument" VARCHAR(20) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "paymentMethod" VARCHAR(24) NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "evidenceFileAssetId" VARCHAR(191),
    "status" VARCHAR(16) NOT NULL DEFAULT 'pending',
    "idempotencyKey" VARCHAR(191) NOT NULL,
    "registeredBy" TEXT,
    "registeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedBy" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "fundingEventId" VARCHAR(191),

    CONSTRAINT "rental_offline_payment_registrations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_payment_intents" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "instrument" VARCHAR(24) NOT NULL,
    "provider" VARCHAR(40) NOT NULL,
    "method" VARCHAR(24) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" VARCHAR(8) NOT NULL DEFAULT 'CNY',
    "merchantOrderNo" TEXT NOT NULL,
    "idempotencyKey" VARCHAR(191) NOT NULL,
    "idempotencyHash" CHAR(64) NOT NULL,
    "status" VARCHAR(32) NOT NULL DEFAULT 'pending',
    "checkoutUrl" TEXT,
    "externalTransactionId" VARCHAR(191),
    "responseJson" JSONB,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "paidAt" TIMESTAMP(3),
    "failureReason" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_payment_intents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_payment_refunds" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "paymentIntentId" TEXT NOT NULL,
    "provider" VARCHAR(40) NOT NULL,
    "method" VARCHAR(24) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" VARCHAR(8) NOT NULL,
    "merchantRefundNo" TEXT NOT NULL,
    "idempotencyKey" VARCHAR(191) NOT NULL,
    "idempotencyHash" CHAR(64) NOT NULL,
    "status" VARCHAR(32) NOT NULL DEFAULT 'pending',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "externalRefundId" VARCHAR(191),
    "externalStatus" VARCHAR(40),
    "responseJson" JSONB,
    "reason" VARCHAR(500) NOT NULL,
    "requestedBy" TEXT,
    "failureReason" VARCHAR(500),
    "acceptedAt" TIMESTAMP(3),
    "succeededAt" TIMESTAMP(3),
    "fundedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_payment_refunds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_webhook_events" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "provider" VARCHAR(40) NOT NULL,
    "eventId" VARCHAR(191) NOT NULL,
    "paymentIntentId" VARCHAR(191),
    "payloadHash" CHAR(64) NOT NULL,
    "status" VARCHAR(24) NOT NULL,
    "errorMessage" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),

    CONSTRAINT "payment_webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_reconciliation_batches" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "provider" VARCHAR(40) NOT NULL,
    "fileName" VARCHAR(180) NOT NULL,
    "fileSha256" CHAR(64) NOT NULL,
    "status" VARCHAR(24) NOT NULL,
    "totalRows" INTEGER NOT NULL,
    "matchedRows" INTEGER NOT NULL DEFAULT 0,
    "differenceRows" INTEGER NOT NULL DEFAULT 0,
    "acknowledgedRows" INTEGER NOT NULL DEFAULT 0,
    "importedBy" TEXT,
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_reconciliation_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_reconciliation_lines" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "rowNumber" INTEGER NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "merchantOrderNo" VARCHAR(191) NOT NULL,
    "merchantRefundNo" VARCHAR(191),
    "externalId" VARCHAR(191),
    "statementStatus" VARCHAR(80) NOT NULL,
    "normalizedStatus" VARCHAR(24) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" VARCHAR(8) NOT NULL,
    "occurredAt" TIMESTAMP(3),
    "localRecordId" VARCHAR(191),
    "localStatus" VARCHAR(32),
    "differenceCodes" JSONB NOT NULL,
    "differenceDetail" VARCHAR(1000),
    "reviewStatus" VARCHAR(24) NOT NULL DEFAULT 'not_required',
    "reviewReason" VARCHAR(500),
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_reconciliation_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_order_extensions" (
    "executionBasis" JSONB,
    "pricingSnapshot" JSONB,
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "originalEndAt" TIMESTAMP(3) NOT NULL,
    "newEndAt" TIMESTAMP(3) NOT NULL,
    "billableUnits" DECIMAL(12,2) NOT NULL,
    "rentalAmount" DECIMAL(12,2) NOT NULL,
    "serviceAmount" DECIMAL(12,2) NOT NULL,
    "depositDelta" DECIMAL(12,2) NOT NULL,
    "preAuthDelta" DECIMAL(12,2) NOT NULL,
    "payableAmount" DECIMAL(12,2) NOT NULL,
    "currency" VARCHAR(8) NOT NULL DEFAULT 'CNY',
    "priceVersionId" TEXT,
    "priceVersion" TEXT,
    "ruleVersion" TEXT NOT NULL,
    "rateSnapshot" JSONB NOT NULL,
    "ruleSnapshot" JSONB NOT NULL,
    "calendarSnapshot" JSONB NOT NULL,
    "serviceSnapshots" JSONB,
    "settlementMode" VARCHAR(20) NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "memo" VARCHAR(500),
    "paidAt" TIMESTAMP(3),
    "effectiveAt" TIMESTAMP(3),
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_order_extensions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_order_changes" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "type" VARCHAR(32) NOT NULL,
    "status" VARCHAR(24) NOT NULL,
    "request" JSONB NOT NULL,
    "beforeSnapshot" JSONB NOT NULL,
    "afterSnapshot" JSONB NOT NULL,
    "diff" JSONB NOT NULL,
    "refundAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "additionalAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "depositDelta" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "preAuthDelta" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "idempotencyKey" VARCHAR(191) NOT NULL,
    "requestedBy" TEXT NOT NULL,
    "appliedBy" TEXT,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "appliedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rental_order_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_order_lines" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "itemGroupId" TEXT NOT NULL,
    "pricingGroupId" TEXT,
    "pricingGroupCode" TEXT,
    "pricingGroupName" TEXT,
    "reservationPrecision" VARCHAR(20) NOT NULL DEFAULT 'group',
    "pricingGroupMemberItemGroupIds" JSONB,
    "itemGroupCode" TEXT NOT NULL,
    "itemGroupName" TEXT NOT NULL,
    "inventoryMode" "RentalInventoryMode" NOT NULL,
    "quantity" INTEGER NOT NULL,
    "cancelledQuantity" INTEGER NOT NULL DEFAULT 0,
    "unitPrice" DECIMAL(12,2) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rental_order_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_reservations" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "orderLineId" TEXT NOT NULL,
    "itemGroupId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "releasedQuantity" INTEGER NOT NULL DEFAULT 0,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "status" "RentalReservationState" NOT NULL DEFAULT 'soft',
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_reservations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_allocations" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "orderLineId" TEXT NOT NULL,
    "itemGroupId" TEXT,
    "assetId" TEXT,
    "assetNo" TEXT,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'allocated',
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_inspection_templates" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "categoryCode" VARCHAR(64) NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "stage" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "fields" JSONB NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_inspection_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_inspection_records" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "stage" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "templateCode" TEXT NOT NULL,
    "templateVersion" TEXT NOT NULL,
    "results" JSONB NOT NULL,
    "exceptions" JSONB NOT NULL,
    "attachments" JSONB NOT NULL,
    "operator" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rental_inspection_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_fulfillment_operators" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "contactName" TEXT,
    "contactPhone" TEXT,
    "settlementMode" TEXT,
    "status" TEXT NOT NULL DEFAULT 'enabled',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_fulfillment_operators_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_tenant_business_settings" (
    "workspaceId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "categoryCode" VARCHAR(64) NOT NULL,
    "configVersion" TEXT NOT NULL,
    "settingsRevision" INTEGER NOT NULL DEFAULT 1,
    "settings" JSONB NOT NULL,
    "updatedBy" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_tenant_business_settings_pkey" PRIMARY KEY ("workspaceId")
);

-- CreateTable
CREATE TABLE "rental_approved_settings_changes" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "actorId" VARCHAR(191) NOT NULL,
    "changeKey" VARCHAR(128) NOT NULL,
    "baseRevision" INTEGER NOT NULL,
    "baseSettingsHash" CHAR(64) NOT NULL,
    "categoryVersionId" VARCHAR(191) NOT NULL,
    "categoryAdoptionRevision" INTEGER NOT NULL,
    "beforeNotifications" JSONB NOT NULL,
    "afterNotifications" JSONB NOT NULL,
    "changeHash" CHAR(64) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rental_approved_settings_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_approved_settings_operations" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "actorId" VARCHAR(191) NOT NULL,
    "operationKey" VARCHAR(191) NOT NULL,
    "commandHash" CHAR(64) NOT NULL,
    "changeId" VARCHAR(36) NOT NULL,
    "changeHash" CHAR(64) NOT NULL,
    "baseRevision" INTEGER NOT NULL,
    "resultRevision" INTEGER NOT NULL,
    "resultHash" CHAR(64) NOT NULL,
    "approvalRef" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rental_approved_settings_operations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_pricing_plans" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "categoryCode" VARCHAR(64) NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'CNY',
    "status" TEXT NOT NULL DEFAULT 'draft',
    "version" TEXT NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "effectiveTo" TIMESTAMP(3),
    "rates" JSONB NOT NULL,
    "fulfillmentFees" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_pricing_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_price_versions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "rates" JSONB NOT NULL,
    "changeReason" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rental_price_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_price_adjustment_plans" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "changes" JSONB NOT NULL,
    "scheduledAt" TIMESTAMP(3),
    "resultVersionId" TEXT,
    "baseVersionId" TEXT,
    "finalRates" JSONB,
    "cancelReason" TEXT,
    "changeReason" TEXT NOT NULL,
    "createdBy" TEXT,
    "confirmedBy" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "failureReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_price_adjustment_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_discount_plans" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "categoryCode" VARCHAR(64) NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "discountType" TEXT NOT NULL,
    "discountValue" DECIMAL(12,2) NOT NULL,
    "minimumSpend" DECIMAL(12,2) NOT NULL,
    "thresholdAmount" DECIMAL(12,2),
    "maximumDiscount" DECIMAL(12,2),
    "appliesTo" TEXT NOT NULL DEFAULT 'rental',
    "exclusiveGroup" TEXT,
    "stackableWithOtherPlans" BOOLEAN NOT NULL DEFAULT false,
    "customerScope" TEXT NOT NULL DEFAULT 'all',
    "applicableItemGroupIds" JSONB NOT NULL,
    "applicablePricingGroupIds" JSONB NOT NULL,
    "applicableDayTypes" JSONB NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "stackableWithCoupon" BOOLEAN NOT NULL DEFAULT true,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "effectiveTo" TIMESTAMP(3),
    "version" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_discount_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_service_capacities" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "windowStart" TIMESTAMP(3) NOT NULL,
    "windowEnd" TIMESTAMP(3) NOT NULL,
    "totalCapacity" INTEGER NOT NULL,
    "reservedQuantity" INTEGER NOT NULL DEFAULT 0,
    "usedQuantity" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'enabled',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_service_capacities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_service_reservations" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "capacityId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'reserved',
    "idempotencyKey" TEXT NOT NULL,
    "reservedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "confirmedAt" TIMESTAMP(3),
    "usedAt" TIMESTAMP(3),
    "releasedAt" TIMESTAMP(3),
    "releaseReason" TEXT,

    CONSTRAINT "rental_service_reservations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_value_added_services" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "categoryCode" VARCHAR(64) NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "serviceType" TEXT NOT NULL,
    "billingUnit" TEXT NOT NULL,
    "price" DECIMAL(12,2) NOT NULL,
    "minimumQuantity" INTEGER NOT NULL DEFAULT 1,
    "maximumQuantity" INTEGER NOT NULL DEFAULT 1,
    "coverageLimit" DECIMAL(12,2),
    "deductible" DECIMAL(12,2),
    "termsVersion" TEXT NOT NULL,
    "terms" TEXT NOT NULL,
    "applicableItemGroupIds" JSONB NOT NULL,
    "applicableFulfillmentModes" JSONB,
    "applicableLocationIds" JSONB,
    "customerScope" TEXT NOT NULL DEFAULT 'all',
    "selectionMode" TEXT NOT NULL DEFAULT 'optional',
    "mandatoryRule" JSONB,
    "insuranceProviderStatus" TEXT,
    "insuranceProviderName" TEXT,
    "requiresCapacity" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'enabled',
    "version" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_value_added_services_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_value_added_service_versions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "serviceVersion" TEXT NOT NULL,
    "termsVersion" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rental_value_added_service_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_rule_version_audits" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "ruleVersionId" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "fromStatus" TEXT,
    "toStatus" TEXT NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "operator" TEXT,
    "at" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rental_rule_version_audits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_rule_versions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "categoryCode" VARCHAR(64) NOT NULL,
    "version" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "config" JSONB NOT NULL,
    "changeReason" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "effectiveFrom" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publishedAt" TIMESTAMP(3),
    "publishedBy" TEXT,
    "supersededAt" TIMESTAMP(3),
    "previousVersion" TEXT,
    "restoredFromVersion" TEXT,
    "restoreReason" TEXT,
    "voidedAt" TIMESTAMP(3),
    "voidedBy" TEXT,
    "voidReason" TEXT,

    CONSTRAINT "rental_rule_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_business_calendars" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "region" TEXT NOT NULL DEFAULT 'CN',
    "version" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "sourceName" TEXT,
    "sourceUrl" TEXT,
    "sourcePublishedAt" TIMESTAMP(3),
    "sourceVersionId" TEXT,
    "sourceVersion" TEXT,
    "importedAt" TIMESTAMP(3),
    "publishedAt" TIMESTAMP(3),
    "supersededAt" TIMESTAMP(3),
    "publishedBy" TEXT,
    "changeReason" TEXT,
    "previousVersion" TEXT,
    "restoredFromVersion" TEXT,
    "restoreReason" TEXT,
    "voidedAt" TIMESTAMP(3),
    "voidedBy" TEXT,
    "voidReason" TEXT,
    "publishDiff" JSONB,
    "overrideAudits" JSONB,
    "importPreservedOverrides" JSONB,
    "days" JSONB NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_business_calendars_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_calendar_override_audits" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "version" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "operator" TEXT,
    "at" TIMESTAMP(3) NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "batchId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rental_calendar_override_audits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_notification_templates" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "eventCode" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "providerTemplateCode" TEXT,
    "variableSchema" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'enabled',
    "version" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_notification_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_quotes" (
    "sourceSnapshot" JSONB,
    "inventoryBasis" JSONB,
    "deliveryAddressSnapshot" JSONB,
    "rentalLineAmounts" JSONB,
    "originalOperationKey" VARCHAR(64),
    "originalInputHash" VARCHAR(64),
    "categoryVersionId" VARCHAR(191),
    "pricingContext" JSONB,
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "quoteNo" TEXT NOT NULL,
    "categoryCode" VARCHAR(64) NOT NULL,
    "request" JSONB NOT NULL,
    "membershipSnapshot" JSONB,
    "membershipBenefitEvaluations" JSONB,
    "chargeLines" JSONB NOT NULL,
    "rentalAmount" DECIMAL(12,2) NOT NULL,
    "discountAmount" DECIMAL(12,2) NOT NULL,
    "couponAmount" DECIMAL(12,2) NOT NULL,
    "serviceAmount" DECIMAL(12,2) NOT NULL,
    "fulfillmentAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "depositAmount" DECIMAL(12,2) NOT NULL,
    "preAuthAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "payableAmount" DECIMAL(12,2) NOT NULL,
    "receivableAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "taxRate" DECIMAL(6,4) NOT NULL DEFAULT 0,
    "taxAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "currency" VARCHAR(8) NOT NULL DEFAULT 'CNY',
    "legacyDepositUnverified" BOOLEAN NOT NULL DEFAULT false,
    "legacyDepositUnverifiedAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "pricingPlanVersion" TEXT NOT NULL,
    "rateSnapshot" JSONB,
    "ruleVersion" TEXT NOT NULL,
    "ruleSnapshot" JSONB NOT NULL,
    "inspectionTemplateSnapshots" JSONB,
    "calendarVersion" TEXT,
    "calendarSnapshot" JSONB,
    "calendarWarnings" JSONB,
    "appliedDiscountPlanIds" JSONB NOT NULL,
    "discountEvaluations" JSONB,
    "serviceSnapshots" JSONB,
    "couponEvaluation" JSONB,
    "capabilitySnapshot" JSONB,
    "capabilityRequirementsSnapshot" JSONB,
    "capabilityDecisions" JSONB,
    "priceVersionId" TEXT,
    "priceVersion" TEXT,
    "customerCouponId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "consumedOrderId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rental_quotes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_customer_coupons" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "templateCode" TEXT NOT NULL,
    "templateName" TEXT NOT NULL,
    "templateVersion" TEXT NOT NULL,
    "discountType" TEXT NOT NULL,
    "discountValue" DECIMAL(12,2) NOT NULL,
    "minimumSpend" DECIMAL(12,2) NOT NULL,
    "maximumDiscount" DECIMAL(12,2),
    "appliesTo" TEXT NOT NULL DEFAULT 'rental',
    "stackableWithDiscountPlans" BOOLEAN NOT NULL DEFAULT true,
    "applicableItemGroupIds" JSONB NOT NULL,
    "grantReason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'claimed',
    "claimedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "applicableRentalFrom" TIMESTAMP(3),
    "applicableRentalTo" TIMESTAMP(3),
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "effectiveTo" TIMESTAMP(3) NOT NULL,
    "lockedOrderId" TEXT,
    "lockedAt" TIMESTAMP(3),
    "lockedDiscountAmount" DECIMAL(12,2),
    "redeemedOrderId" TEXT,
    "redeemedAt" TIMESTAMP(3),
    "releasedAt" TIMESTAMP(3),
    "releaseReason" TEXT,
    "expiredAt" TIMESTAMP(3),
    "voidedAt" TIMESTAMP(3),
    "voidReason" TEXT,

    CONSTRAINT "rental_customer_coupons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_reward_ledger_entries" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "rewardType" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "triggerType" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "relatedCustomerId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'granted',
    "reason" TEXT NOT NULL,
    "benefitReferenceIds" JSONB,
    "appliedAt" TIMESTAMP(3),
    "reversedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rental_reward_ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_benefit_accounts" (
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "pointsBalance" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "marketingBalance" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "availableRewardCouponCount" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_benefit_accounts_pkey" PRIMARY KEY ("workspaceId","customerId")
);

-- CreateTable
CREATE TABLE "rental_referrals" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "inviteeCustomerId" TEXT NOT NULL,
    "referrerCustomerId" TEXT NOT NULL,
    "registeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rental_referrals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_notification_logs" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "templateVersion" TEXT NOT NULL,
    "eventCode" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "recipientEncrypted" TEXT,
    "recipientFingerprint" CHAR(64),
    "renderedTitle" TEXT NOT NULL,
    "renderedBody" TEXT NOT NULL,
    "variables" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "provider" TEXT NOT NULL,
    "providerMessageId" TEXT,
    "errorMessage" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3),
    "lastAttemptAt" TIMESTAMP(3),
    "leaseUntil" TIMESTAMP(3),
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "businessObjectType" TEXT,
    "businessObjectId" TEXT,
    "idempotencyKey" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rental_notification_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_notification_rate_buckets" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "scopeKey" VARCHAR(128) NOT NULL,
    "bucketStart" TIMESTAMP(3) NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_notification_rate_buckets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_order_idempotency_records" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "orderId" TEXT,
    "action" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'succeeded',
    "response" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rental_order_idempotency_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "business_workspaces_category_idx" ON "business_workspaces"("categoryCode");

-- CreateIndex
CREATE INDEX "business_workspaces_tenant_status_idx" ON "business_workspaces"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "business_workspaces_tenant_code_key" ON "business_workspaces"("tenantId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "business_workspaces_tenant_default_key" ON "business_workspaces"("tenantId", "defaultMarker");

-- CreateIndex
CREATE UNIQUE INDEX "business_workspaces_tenant_id_key" ON "business_workspaces"("tenantId", "id");

-- CreateIndex
CREATE INDEX "workspace_members_tenant_user_idx" ON "workspace_members"("tenantId", "userId");

-- CreateIndex
CREATE INDEX "workspace_members_role_idx" ON "workspace_members"("tenantId", "roleId");

-- CreateIndex
CREATE INDEX "core_snapshot_tenant_idx" ON "rental_core_state_snapshots"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "core_snapshot_tenant_ws_key" ON "rental_core_state_snapshots"("tenantId", "workspaceId");

-- CreateIndex
CREATE INDEX "business_snapshot_tenant_idx" ON "rental_business_state_snapshots"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "business_snapshot_tenant_ws_key" ON "rental_business_state_snapshots"("tenantId", "workspaceId");

-- CreateIndex
CREATE INDEX "customer_profiles_tenant_status_idx" ON "customer_profiles"("tenantId", "status");

-- CreateIndex
CREATE INDEX "customer_profiles_creator_scope_idx" ON "customer_profiles"("tenantId", "createdInWorkspaceId", "createdByUserId");

-- CreateIndex
CREATE UNIQUE INDEX "customer_profiles_tenant_id_key" ON "customer_profiles"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_profiles_tenant_phone_key" ON "customer_profiles"("tenantId", "phone");

-- CreateIndex
CREATE UNIQUE INDEX "customer_profiles_tenant_source_member_key" ON "customer_profiles"("tenantId", "sourceMemberId");

-- CreateIndex
CREATE UNIQUE INDEX "customer_profile_change_key" ON "customer_approved_profile_changes"("tenantId", "customerId", "actorId", "changeKey");

-- CreateIndex
CREATE UNIQUE INDEX "customer_profile_change_binding" ON "customer_approved_profile_changes"("tenantId", "workspaceId", "customerId", "id", "changeHash");

-- CreateIndex
CREATE UNIQUE INDEX "customer_profile_operation_key" ON "customer_approved_profile_operations"("tenantId", "customerId", "operationKey");

-- CreateIndex
CREATE UNIQUE INDEX "customer_profile_change_once" ON "customer_approved_profile_operations"("tenantId", "customerId", "changeId");

-- CreateIndex
CREATE INDEX "customer_identity_verifications_customer_time_idx" ON "customer_identity_verifications"("tenantId", "customerId", "reviewedAt");

-- CreateIndex
CREATE INDEX "customer_memberships_tenant_status_idx" ON "customer_memberships"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "customer_memberships_tenant_customer_key" ON "customer_memberships"("tenantId", "customerId");

-- CreateIndex
CREATE INDEX "customer_accounts_tenant_status_idx" ON "customer_accounts"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "customer_accounts_tenant_customer_key" ON "customer_accounts"("tenantId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "customer_accounts_tenant_login_key" ON "customer_accounts"("tenantId", "loginPhone");

-- CreateIndex
CREATE UNIQUE INDEX "client_channel_profiles_tenant_key" ON "client_channel_profiles"("tenantId");

-- CreateIndex
CREATE INDEX "client_channel_workspace_scope_idx" ON "client_channel_workspaces"("tenantId", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "client_channel_workspace_key" ON "client_channel_workspaces"("tenantId", "workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "website_channel_profiles_tenant_key" ON "website_channel_profiles"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "website_channel_profiles_domain_key" ON "website_channel_profiles"("customDomain");

-- CreateIndex
CREATE INDEX "website_assets_tenant_idx" ON "website_assets"("tenantId");

-- CreateIndex
CREATE INDEX "mini_program_channels_tenant_enabled_idx" ON "mini_program_channels"("tenantId", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "mini_program_channels_tenant_app_key" ON "mini_program_channels"("tenantId", "appId");

-- CreateIndex
CREATE UNIQUE INDEX "mini_program_channels_app_id_key" ON "mini_program_channels"("appId");

-- CreateIndex
CREATE INDEX "client_wechat_identity_customer_idx" ON "client_wechat_identities"("tenantId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "client_wechat_identities_tenant_id_key" ON "client_wechat_identities"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "client_wechat_identity_open_key" ON "client_wechat_identities"("tenantId", "channelId", "openId");

-- CreateIndex
CREATE UNIQUE INDEX "client_wechat_identity_customer_key" ON "client_wechat_identities"("tenantId", "channelId", "customerId");

-- CreateIndex
CREATE INDEX "customer_delivery_addresses_owner_idx" ON "customer_delivery_addresses"("tenantId", "customerId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "client_order_delivery_snapshots_quote_key" ON "client_order_delivery_snapshots"("quoteId");

-- CreateIndex
CREATE UNIQUE INDEX "client_order_delivery_snapshots_order_key" ON "client_order_delivery_snapshots"("orderId");

-- CreateIndex
CREATE INDEX "client_order_delivery_snapshots_customer_idx" ON "client_order_delivery_snapshots"("tenantId", "customerId");

-- CreateIndex
CREATE INDEX "client_registration_challenges_lookup_idx" ON "client_registration_challenges"("tenantId", "identifierHash", "createdAt");

-- CreateIndex
CREATE INDEX "client_registration_challenges_source_workspace_idx" ON "client_registration_challenges"("tenantId", "sourceWorkspaceId");

-- CreateIndex
CREATE INDEX "client_registration_challenges_expiry_idx" ON "client_registration_challenges"("expiresAt", "status");

-- CreateIndex
CREATE UNIQUE INDEX "client_registration_challenges_tenant_request_key" ON "client_registration_challenges"("tenantId", "requestKey");

-- CreateIndex
CREATE UNIQUE INDEX "client_auth_sessions_refreshTokenHash_key" ON "client_auth_sessions"("refreshTokenHash");

-- CreateIndex
CREATE INDEX "client_auth_sessions_customer_idx" ON "client_auth_sessions"("tenantId", "customerId", "revokedAt");

-- CreateIndex
CREATE INDEX "client_auth_sessions_workspace_idx" ON "client_auth_sessions"("tenantId", "workspaceId", "revokedAt");

-- CreateIndex
CREATE INDEX "client_api_rate_bucket_expiry_idx" ON "client_api_rate_buckets"("bucketStart");

-- CreateIndex
CREATE UNIQUE INDEX "client_api_rate_bucket_key" ON "client_api_rate_buckets"("scopeKey", "bucketStart");

-- CreateIndex
CREATE UNIQUE INDEX "customer_corporate_profiles_tenant_customer_key" ON "customer_corporate_profiles"("tenantId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "customer_corporate_profiles_tenant_uscc_key" ON "customer_corporate_profiles"("tenantId", "unifiedSocialCreditCode");

-- CreateIndex
CREATE INDEX "customer_invoice_profiles_tenant_customer_idx" ON "customer_corporate_invoice_profiles"("tenantId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "customer_invoice_profiles_default_key" ON "customer_corporate_invoice_profiles"("tenantId", "customerId", "defaultMarker");

-- CreateIndex
CREATE INDEX "customer_contracts_customer_status_idx" ON "customer_corporate_contracts"("tenantId", "customerId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "customer_contracts_tenant_no_key" ON "customer_corporate_contracts"("tenantId", "contractNo");

-- CreateIndex
CREATE UNIQUE INDEX "customer_credits_tenant_customer_key" ON "customer_corporate_credits"("tenantId", "customerId");

-- CreateIndex
CREATE INDEX "customer_credit_ledger_account_time_idx" ON "customer_corporate_credit_ledger"("tenantId", "customerId", "occurredAt");

-- CreateIndex
CREATE INDEX "customer_credit_ledger_order_idx" ON "customer_corporate_credit_ledger"("tenantId", "customerId", "orderId");

-- CreateIndex
CREATE INDEX "customer_credit_ledger_scope_order_idx" ON "customer_corporate_credit_ledger"("tenantId", "workspaceId", "orderId");

-- CreateIndex
CREATE UNIQUE INDEX "customer_credit_ledger_idem_key" ON "customer_corporate_credit_ledger"("tenantId", "customerId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "customer_contacts_tenant_customer_idx" ON "customer_contacts"("tenantId", "customerId");

-- CreateIndex
CREATE INDEX "customer_contacts_tenant_phone_idx" ON "customer_contacts"("tenantId", "phone");

-- CreateIndex
CREATE INDEX "customer_agents_tenant_customer_idx" ON "customer_authorized_agents"("tenantId", "customerId");

-- CreateIndex
CREATE INDEX "customer_agents_tenant_phone_idx" ON "customer_authorized_agents"("tenantId", "agentPhone");

-- CreateIndex
CREATE INDEX "customer_status_history_customer_at_idx" ON "customer_status_history"("tenantId", "customerId", "at");

-- CreateIndex
CREATE INDEX "customer_status_history_ws_at_idx" ON "customer_status_history"("tenantId", "workspaceId", "at");

-- CreateIndex
CREATE UNIQUE INDEX "customer_status_history_recipient_scope_key" ON "customer_status_history"("tenantId", "id", "customerId");

-- CreateIndex
CREATE INDEX "customer_risk_customer_status_idx" ON "customer_risk_records"("tenantId", "customerId", "status");

-- CreateIndex
CREATE INDEX "customer_risk_ws_status_idx" ON "customer_risk_records"("tenantId", "workspaceId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "customer_qualification_refs_currentRevisionId_key" ON "customer_qualification_refs"("currentRevisionId");

-- CreateIndex
CREATE INDEX "customer_qualification_refs_tenant_status_idx" ON "customer_qualification_refs"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "customer_qualification_refs_unique_type_key" ON "customer_qualification_refs"("tenantId", "customerId", "qualificationType");

-- CreateIndex
CREATE UNIQUE INDEX "customer_membership_registration_settings_tenantId_key" ON "customer_membership_registration_settings"("tenantId");

-- CreateIndex
CREATE INDEX "customer_membership_reviews_tenant_status_type_idx" ON "customer_membership_reviews"("tenantId", "status", "reviewType");

-- CreateIndex
CREATE INDEX "customer_membership_reviews_source_workspace_idx" ON "customer_membership_reviews"("tenantId", "sourceWorkspaceId");

-- CreateIndex
CREATE INDEX "customer_membership_reviews_customer_created_idx" ON "customer_membership_reviews"("tenantId", "customerId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "customer_membership_reviews_tenant_request_key" ON "customer_membership_reviews"("tenantId", "requestKey");

-- CreateIndex
CREATE UNIQUE INDEX "customer_qualification_revisions_reviewId_key" ON "customer_qualification_revisions"("reviewId");

-- CreateIndex
CREATE INDEX "customer_qualification_revisions_scope_customer_type_idx" ON "customer_qualification_revisions"("tenantId", "workspaceId", "customerId", "qualificationType", "submittedAt");

-- CreateIndex
CREATE INDEX "customer_qualification_revisions_customer_created_idx" ON "customer_qualification_revisions"("tenantId", "customerId", "createdAt");

-- CreateIndex
CREATE INDEX "customer_membership_qualification_types_scope_status_idx" ON "customer_membership_qualification_types"("tenantId", "workspaceId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "customer_membership_qualification_types_workspace_code_key" ON "customer_membership_qualification_types"("workspaceId", "code");

-- CreateIndex
CREATE INDEX "customer_corporate_memberships_person_scope_status_idx" ON "customer_corporate_memberships"("tenantId", "personalCustomerId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "corporate_memberships_status_recipient_key" ON "customer_corporate_memberships"("tenantId", "corporateCustomerId", "id", "personalCustomerId");

-- CreateIndex
CREATE UNIQUE INDEX "corporate_memberships_portal_scope_key" ON "customer_corporate_memberships"("tenantId", "corporateCustomerId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_corporate_memberships_tenant_company_person_key" ON "customer_corporate_memberships"("tenantId", "corporateCustomerId", "personalCustomerId");

-- CreateIndex
CREATE INDEX "corporate_status_recipient_person_at_idx" ON "enterprise_corporate_status_recipients"("tenantId", "recipientCustomerId", "capturedAt");

-- CreateIndex
CREATE UNIQUE INDEX "enterprise_corporate_portals_corporateCustomerId_key" ON "enterprise_corporate_portals"("corporateCustomerId");

-- CreateIndex
CREATE INDEX "enterprise_request_applicant" ON "enterprise_workflow_requests"("tenantId", "applicantCustomerId", "kind", "createdAt");

-- CreateIndex
CREATE INDEX "enterprise_request_company" ON "enterprise_workflow_requests"("tenantId", "corporateCustomerId", "kind", "state");

-- CreateIndex
CREATE UNIQUE INDEX "enterprise_invite_token" ON "enterprise_invites"("tokenHash");

-- CreateIndex
CREATE INDEX "enterprise_invite_company" ON "enterprise_invites"("tenantId", "corporateCustomerId", "createdAt");

-- CreateIndex
CREATE INDEX "enterprise_approval_company" ON "enterprise_booking_approvals"("tenantId", "corporateCustomerId", "state");

-- CreateIndex
CREATE UNIQUE INDEX "enterprise_approval_quote" ON "enterprise_booking_approvals"("tenantId", "quoteId");

-- CreateIndex
CREATE INDEX "enterprise_extension_applicant" ON "enterprise_extension_approvals"("tenantId", "applicantCustomerId", "workspaceId", "state");

-- CreateIndex
CREATE INDEX "enterprise_extension_company" ON "enterprise_extension_approvals"("tenantId", "corporateCustomerId", "workspaceId", "state");

-- CreateIndex
CREATE UNIQUE INDEX "enterprise_extension_consumed" ON "enterprise_extension_approvals"("tenantId", "workspaceId", "extensionId");

-- CreateIndex
CREATE INDEX "enterprise_handoff_own_idx" ON "enterprise_rental_handoff_requests"("tenantId", "workspaceId", "applicantCustomerId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "enterprise_handoff_pending_key" ON "enterprise_rental_handoff_requests"("tenantId", "workspaceId", "pendingMarker");

-- CreateIndex
CREATE INDEX "customer_membership_plans_scope_type_status_idx" ON "customer_membership_plans"("tenantId", "targetType", "status");

-- CreateIndex
CREATE UNIQUE INDEX "customer_membership_plans_tenant_code_key" ON "customer_membership_plans"("tenantId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "customer_membership_plans_tenant_id_key" ON "customer_membership_plans"("tenantId", "id");

-- CreateIndex
CREATE INDEX "customer_membership_plan_versions_scope_status_effective_idx" ON "customer_membership_plan_versions"("tenantId", "status", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "customer_membership_plan_versions_plan_version_key" ON "customer_membership_plan_versions"("planId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "customer_membership_plan_versions_tenant_id_key" ON "customer_membership_plan_versions"("tenantId", "id");

-- CreateIndex
CREATE INDEX "customer_membership_plan_assignments_scope_customer_status_idx" ON "customer_membership_plan_assignments"("tenantId", "customerId", "status");

-- CreateIndex
CREATE INDEX "customer_merge_mappings_target_idx" ON "customer_merge_mappings"("tenantId", "targetCustomerId");

-- CreateIndex
CREATE UNIQUE INDEX "customer_merge_mappings_source_key" ON "customer_merge_mappings"("tenantId", "sourceCustomerId");

-- CreateIndex
CREATE INDEX "customer_sensitive_access_customer_at_idx" ON "customer_sensitive_access_audits"("tenantId", "customerId", "at");

-- CreateIndex
CREATE INDEX "customer_sensitive_access_ws_at_idx" ON "customer_sensitive_access_audits"("tenantId", "workspaceId", "at");

-- CreateIndex
CREATE INDEX "customer_sensitive_access_operator_at_idx" ON "customer_sensitive_access_audits"("tenantId", "operator", "at");

-- CreateIndex
CREATE INDEX "DocumentPrintJob_tenantId_documentType_createdAt_idx" ON "DocumentPrintJob"("tenantId", "documentType", "createdAt");

-- CreateIndex
CREATE INDEX "DocumentPrintJob_tenantId_businessType_businessId_idx" ON "DocumentPrintJob"("tenantId", "businessType", "businessId");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentPrintJob_tenantId_documentNo_key" ON "DocumentPrintJob"("tenantId", "documentNo");

-- CreateIndex
CREATE INDEX "TBoxDevice_tenantId_status_idx" ON "TBoxDevice"("tenantId", "status");

-- CreateIndex
CREATE INDEX "TBoxDevice_tenantId_boundPlateNo_idx" ON "TBoxDevice"("tenantId", "boundPlateNo");

-- CreateIndex
CREATE UNIQUE INDEX "TBoxDevice_tenantId_cid_key" ON "TBoxDevice"("tenantId", "cid");

-- CreateIndex
CREATE INDEX "rental_category_versions_code_status_idx" ON "rental_category_versions"("categoryCode", "status");

-- CreateIndex
CREATE UNIQUE INDEX "rental_category_versions_code_id_key" ON "rental_category_versions"("categoryCode", "id");

-- CreateIndex
CREATE UNIQUE INDEX "rental_category_versions_code_label_key" ON "rental_category_versions"("categoryCode", "versionLabel");

-- CreateIndex
CREATE INDEX "rental_category_governance_audits_code_time_idx" ON "rental_category_governance_audits"("categoryCode", "createdAt");

-- CreateIndex
CREATE INDEX "rental_category_adoptions_tenant_ws_time_idx" ON "rental_category_adoption_audits"("tenantId", "workspaceId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "rental_category_adoptions_workspace_revision_key" ON "rental_category_adoption_audits"("workspaceId", "toRevision");

-- CreateIndex
CREATE INDEX "rental_category_preparations_tenant_ws_idx" ON "rental_category_adoption_preparations"("tenantId", "workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "rental_category_preparations_ws_version_key" ON "rental_category_adoption_preparations"("workspaceId", "targetVersionId");

-- CreateIndex
CREATE UNIQUE INDEX "rental_category_preparations_tenant_ws_id_key" ON "rental_category_adoption_preparations"("tenantId", "workspaceId", "id");

-- CreateIndex
CREATE INDEX "rental_category_preparation_batches_tenant_ws_time_idx" ON "rental_category_preparation_batches"("tenantId", "workspaceId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "rental_category_preparation_batches_prep_batch_key" ON "rental_category_preparation_batches"("preparationId", "batchId");

-- CreateIndex
CREATE INDEX "tenant_rental_profiles_categoryCode_idx" ON "tenant_rental_profiles"("categoryCode");

-- CreateIndex
CREATE INDEX "workspace_capability_instances_tenant_code_idx" ON "workspace_capability_instances"("tenantId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "workspace_capability_instances_ws_code_key" ON "workspace_capability_instances"("workspaceId", "code");

-- CreateIndex
CREATE INDEX "workspace_capability_audits_ws_code_idx" ON "workspace_capability_audits"("workspaceId", "code");

-- CreateIndex
CREATE INDEX "workspace_capability_audits_tenant_at_idx" ON "workspace_capability_audits"("tenantId", "at");

-- CreateIndex
CREATE INDEX "capability_hook_audits_ws_point_idx" ON "capability_hook_audits"("workspaceId", "point");

-- CreateIndex
CREATE INDEX "capability_hook_audits_tenant_subject_idx" ON "capability_hook_audits"("tenantId", "subjectType", "subjectId");

-- CreateIndex
CREATE INDEX "capability_hook_audits_tenant_at_idx" ON "capability_hook_audits"("tenantId", "at");

-- CreateIndex
CREATE INDEX "rental_coupon_templates_tenant_status_effective_idx" ON "rental_coupon_templates"("tenantId", "status", "effectiveFrom", "effectiveTo");

-- CreateIndex
CREATE UNIQUE INDEX "rental_coupon_templates_ws_code_key" ON "rental_coupon_templates"("workspaceId", "code");

-- CreateIndex
CREATE INDEX "rental_fulfillment_locations_tenantId_status_idx" ON "rental_fulfillment_locations"("tenantId", "status");

-- CreateIndex
CREATE INDEX "rental_locations_tenant_ws_org_idx" ON "rental_fulfillment_locations"("tenantId", "workspaceId", "organizationId");

-- CreateIndex
CREATE INDEX "rental_fulfillment_locations_operatorId_idx" ON "rental_fulfillment_locations"("operatorId");

-- CreateIndex
CREATE UNIQUE INDEX "rental_locations_ws_code_key" ON "rental_fulfillment_locations"("workspaceId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "rental_locations_scope_id_key" ON "rental_fulfillment_locations"("tenantId", "workspaceId", "id");

-- CreateIndex
CREATE INDEX "rental_item_groups_tenant_category_mode_status_idx" ON "rental_item_groups"("tenantId", "categoryCode", "inventoryMode", "status");

-- CreateIndex
CREATE UNIQUE INDEX "rental_item_groups_ws_code_key" ON "rental_item_groups"("workspaceId", "code");

-- CreateIndex
CREATE INDEX "rental_pricing_groups_scope_status_idx" ON "rental_pricing_groups"("tenantId", "categoryCode", "status");

-- CreateIndex
CREATE UNIQUE INDEX "rental_pricing_groups_ws_code_key" ON "rental_pricing_groups"("workspaceId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "rental_pricing_groups_scope_id_key" ON "rental_pricing_groups"("tenantId", "workspaceId", "id");

-- CreateIndex
CREATE INDEX "rental_pricing_group_members_item_idx" ON "rental_pricing_group_members"("itemGroupId");

-- CreateIndex
CREATE UNIQUE INDEX "rental_pricing_group_members_pair_key" ON "rental_pricing_group_members"("pricingGroupId", "itemGroupId");

-- CreateIndex
CREATE INDEX "rental_bundle_components_componentItemGroupId_idx" ON "rental_bundle_components"("componentItemGroupId");

-- CreateIndex
CREATE UNIQUE INDEX "rental_bundle_components_bundle_component_key" ON "rental_bundle_components"("bundleItemGroupId", "componentItemGroupId");

-- CreateIndex
CREATE INDEX "rental_assets_tenantId_itemGroupId_locationId_status_idx" ON "rental_assets"("tenantId", "itemGroupId", "locationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "rental_assets_ws_asset_no_key" ON "rental_assets"("workspaceId", "assetNo");

-- CreateIndex
CREATE UNIQUE INDEX "rental_assets_ws_serial_no_key" ON "rental_assets"("workspaceId", "serialNo");

-- CreateIndex
CREATE INDEX "rental_asset_status_history_scope_idx" ON "rental_asset_status_history"("tenantId", "workspaceId", "assetId", "createdAt");

-- CreateIndex
CREATE INDEX "rental_asset_status_history_source_idx" ON "rental_asset_status_history"("workspaceId", "source", "sourceId");

-- CreateIndex
CREATE INDEX "rental_attr_unique_tenant_workspace_entity_idx" ON "rental_attribute_unique_values"("tenantId", "workspaceId", "entityId");

-- CreateIndex
CREATE UNIQUE INDEX "rental_attr_unique_value_key" ON "rental_attribute_unique_values"("workspaceId", "entityType", "fieldCode", "normalizedHash");

-- CreateIndex
CREATE UNIQUE INDEX "rental_attr_unique_entity_key" ON "rental_attribute_unique_values"("workspaceId", "entityType", "fieldCode", "entityId");

-- CreateIndex
CREATE INDEX "rental_stock_balances_tenantId_locationId_idx" ON "rental_stock_balances"("tenantId", "locationId");

-- CreateIndex
CREATE UNIQUE INDEX "rental_stock_ws_group_location_key" ON "rental_stock_balances"("workspaceId", "itemGroupId", "locationId");

-- CreateIndex
CREATE INDEX "rental_stock_ledger_scope_created_idx" ON "rental_stock_ledger_entries"("tenantId", "workspaceId", "itemGroupId", "locationId", "createdAt");

-- CreateIndex
CREATE INDEX "rental_stock_ledger_batch_idx" ON "rental_stock_ledger_entries"("tenantId", "workspaceId", "batchNo", "createdAt");

-- CreateIndex
CREATE INDEX "rental_stock_ledger_document_idx" ON "rental_stock_ledger_entries"("tenantId", "workspaceId", "sourceDocumentNo", "createdAt");

-- CreateIndex
CREATE INDEX "rental_stock_ledger_order_idx" ON "rental_stock_ledger_entries"("tenantId", "workspaceId", "sourceOrderId", "createdAt");

-- CreateIndex
CREATE INDEX "rental_stock_ledger_inspection_idx" ON "rental_stock_ledger_entries"("tenantId", "workspaceId", "sourceInspectionId", "createdAt");

-- CreateIndex
CREATE INDEX "rental_stock_ledger_disposition_idx" ON "rental_stock_ledger_entries"("tenantId", "workspaceId", "sourceDispositionId", "createdAt");

-- CreateIndex
CREATE INDEX "rental_stock_ledger_operation_idx" ON "rental_stock_ledger_entries"("workspaceId", "operationId");

-- CreateIndex
CREATE UNIQUE INDEX "rental_stock_ledger_idem_entry_key" ON "rental_stock_ledger_entries"("workspaceId", "idempotencyKey", "entryKind");

-- CreateIndex
CREATE INDEX "rental_stock_dispositions_scope_idx" ON "rental_stock_dispositions"("tenantId", "workspaceId", "itemGroupId", "locationId");

-- CreateIndex
CREATE INDEX "rental_stock_dispositions_scope_status_idx" ON "rental_stock_dispositions"("tenantId", "workspaceId", "status");

-- CreateIndex
CREATE INDEX "rental_stock_dispositions_asset_status_idx" ON "rental_stock_dispositions"("workspaceId", "assetId", "status");

-- CreateIndex
CREATE INDEX "rental_stock_dispositions_orderId_inspectionId_idx" ON "rental_stock_dispositions"("orderId", "inspectionId");

-- CreateIndex
CREATE UNIQUE INDEX "rental_stock_disp_batch_resource_key" ON "rental_stock_dispositions"("workspaceId", "dedupeKey");

-- CreateIndex
CREATE INDEX "rental_work_orders_tenantId_workspaceId_status_type_idx" ON "rental_work_orders"("tenantId", "workspaceId", "status", "type");

-- CreateIndex
CREATE INDEX "rental_work_orders_asset_status_idx" ON "rental_work_orders"("workspaceId", "assetId", "status");

-- CreateIndex
CREATE INDEX "rental_work_orders_orderId_inspectionId_idx" ON "rental_work_orders"("orderId", "inspectionId");

-- CreateIndex
CREATE UNIQUE INDEX "rental_work_orders_ws_no_key" ON "rental_work_orders"("workspaceId", "workNo");

-- CreateIndex
CREATE UNIQUE INDEX "rental_work_orders_disp_type_key" ON "rental_work_orders"("workspaceId", "dispositionId", "type");

-- CreateIndex
CREATE INDEX "rental_orders_tenantId_status_startAt_idx" ON "rental_orders"("tenantId", "status", "startAt");

-- CreateIndex
CREATE INDEX "rental_orders_tenantId_customerType_customerId_idx" ON "rental_orders"("tenantId", "customerType", "customerId");

-- CreateIndex
CREATE INDEX "rental_orders_tenantId_quoteId_idx" ON "rental_orders"("tenantId", "quoteId");

-- CreateIndex
CREATE INDEX "rental_orders_contract_subject_idx" ON "rental_orders"("tenantId", "contractSubjectCustomerId");

-- CreateIndex
CREATE INDEX "rental_orders_payer_subject_idx" ON "rental_orders"("tenantId", "payerSubjectCustomerId");

-- CreateIndex
CREATE INDEX "rental_orders_user_subject_idx" ON "rental_orders"("tenantId", "userSubjectCustomerId");

-- CreateIndex
CREATE UNIQUE INDEX "rental_orders_ws_order_no_key" ON "rental_orders"("workspaceId", "orderNo");

-- CreateIndex
CREATE UNIQUE INDEX "rental_orders_scope_id_key" ON "rental_orders"("tenantId", "workspaceId", "id");

-- CreateIndex
CREATE INDEX "rental_order_document_snapshots_history_idx" ON "rental_order_document_snapshots"("tenantId", "workspaceId", "orderId", "documentType", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "rental_order_document_snapshots_content_key" ON "rental_order_document_snapshots"("tenantId", "workspaceId", "orderId", "documentType", "contentHash");

-- CreateIndex
CREATE INDEX "rental_funding_events_scope_idx" ON "rental_funding_events"("tenantId", "workspaceId", "orderId");

-- CreateIndex
CREATE INDEX "rental_funding_events_instrument_idx" ON "rental_funding_events"("orderId", "instrument", "at");

-- CreateIndex
CREATE UNIQUE INDEX "rental_funding_events_idem_key" ON "rental_funding_events"("workspaceId", "orderId", "instrument", "action", "idempotencyKey");

-- CreateIndex
CREATE INDEX "rental_carrier_shipment_events_order_time_idx" ON "rental_carrier_shipment_events"("tenantId", "workspaceId", "orderId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "rental_carrier_shipment_events_idem_key" ON "rental_carrier_shipment_events"("tenantId", "workspaceId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "rental_offline_payments_pending_idx" ON "rental_offline_payment_registrations"("tenantId", "workspaceId", "status", "registeredAt");

-- CreateIndex
CREATE INDEX "rental_offline_payments_order_idx" ON "rental_offline_payment_registrations"("orderId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "rental_offline_payments_idem_key" ON "rental_offline_payment_registrations"("workspaceId", "orderId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "rental_payment_intents_merchant_order_no_key" ON "rental_payment_intents"("merchantOrderNo");

-- CreateIndex
CREATE INDEX "rental_payment_intents_provider_status_idx" ON "rental_payment_intents"("tenantId", "provider", "status");

-- CreateIndex
CREATE INDEX "rental_payment_intents_order_status_idx" ON "rental_payment_intents"("tenantId", "workspaceId", "orderId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "rental_payment_intents_scope_idem_key" ON "rental_payment_intents"("tenantId", "workspaceId", "orderId", "instrument", "idempotencyHash");

-- CreateIndex
CREATE UNIQUE INDEX "rental_payment_refunds_merchant_no_key" ON "rental_payment_refunds"("merchantRefundNo");

-- CreateIndex
CREATE INDEX "rental_payment_refunds_order_status_idx" ON "rental_payment_refunds"("tenantId", "workspaceId", "orderId", "status");

-- CreateIndex
CREATE INDEX "rental_payment_refunds_provider_status_idx" ON "rental_payment_refunds"("tenantId", "provider", "status", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "rental_payment_refunds_scope_id_key" ON "rental_payment_refunds"("tenantId", "workspaceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "rental_payment_refunds_intent_idem_key" ON "rental_payment_refunds"("paymentIntentId", "idempotencyHash");

-- CreateIndex
CREATE INDEX "payment_webhook_events_scope_created_idx" ON "payment_webhook_events"("tenantId", "provider", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "payment_webhook_events_provider_event_key" ON "payment_webhook_events"("provider", "eventId");

-- CreateIndex
CREATE INDEX "payment_reconciliation_batch_scope_idx" ON "payment_reconciliation_batches"("tenantId", "workspaceId", "status", "importedAt");

-- CreateIndex
CREATE UNIQUE INDEX "payment_reconciliation_batch_file_key" ON "payment_reconciliation_batches"("tenantId", "workspaceId", "provider", "fileSha256");

-- CreateIndex
CREATE INDEX "payment_reconciliation_line_review_idx" ON "payment_reconciliation_lines"("batchId", "reviewStatus");

-- CreateIndex
CREATE UNIQUE INDEX "payment_reconciliation_line_row_key" ON "payment_reconciliation_lines"("batchId", "rowNumber");

-- CreateIndex
CREATE INDEX "rental_order_extensions_scope_idx" ON "rental_order_extensions"("tenantId", "workspaceId", "orderId");

-- CreateIndex
CREATE INDEX "rental_order_extensions_status_idx" ON "rental_order_extensions"("orderId", "status", "newEndAt");

-- CreateIndex
CREATE UNIQUE INDEX "rental_order_extensions_idem_key" ON "rental_order_extensions"("workspaceId", "orderId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "rental_order_extensions_seq_key" ON "rental_order_extensions"("orderId", "sequence");

-- CreateIndex
CREATE INDEX "rental_order_changes_scope_idx" ON "rental_order_changes"("tenantId", "workspaceId", "orderId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "rental_order_changes_idem_key" ON "rental_order_changes"("workspaceId", "orderId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "rental_order_changes_seq_key" ON "rental_order_changes"("orderId", "sequence");

-- CreateIndex
CREATE INDEX "rental_order_lines_orderId_itemGroupId_idx" ON "rental_order_lines"("orderId", "itemGroupId");

-- CreateIndex
CREATE INDEX "rental_order_lines_pricingGroupId_idx" ON "rental_order_lines"("pricingGroupId");

-- CreateIndex
CREATE INDEX "rental_reservations_tenant_group_loc_period_status_idx" ON "rental_reservations"("tenantId", "itemGroupId", "locationId", "startAt", "endAt", "status");

-- CreateIndex
CREATE INDEX "rental_reservations_orderId_orderLineId_idx" ON "rental_reservations"("orderId", "orderLineId");

-- CreateIndex
CREATE INDEX "rental_allocations_orderId_orderLineId_idx" ON "rental_allocations"("orderId", "orderLineId");

-- CreateIndex
CREATE INDEX "rental_allocations_itemGroupId_status_idx" ON "rental_allocations"("itemGroupId", "status");

-- CreateIndex
CREATE INDEX "rental_allocations_assetId_status_idx" ON "rental_allocations"("assetId", "status");

-- CreateIndex
CREATE INDEX "rental_inspection_templates_tenant_category_stage_idx" ON "rental_inspection_templates"("tenantId", "categoryCode", "stage", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "rental_inspection_tpl_ws_code_ver_key" ON "rental_inspection_templates"("workspaceId", "code", "version");

-- CreateIndex
CREATE INDEX "rental_inspection_records_tenantId_orderId_stage_idx" ON "rental_inspection_records"("tenantId", "orderId", "stage");

-- CreateIndex
CREATE UNIQUE INDEX "rental_inspection_event_source_key" ON "rental_inspection_records"("tenantId", "workspaceId", "id", "orderId");

-- CreateIndex
CREATE INDEX "rental_fulfillment_operators_tenantId_status_idx" ON "rental_fulfillment_operators"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "rental_operators_ws_code_key" ON "rental_fulfillment_operators"("workspaceId", "code");

-- CreateIndex
CREATE INDEX "rental_business_settings_tenant_idx" ON "rental_tenant_business_settings"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "rental_business_settings_scope_key" ON "rental_tenant_business_settings"("tenantId", "workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "approved_settings_change_key" ON "rental_approved_settings_changes"("workspaceId", "actorId", "changeKey");

-- CreateIndex
CREATE UNIQUE INDEX "approved_settings_change_binding" ON "rental_approved_settings_changes"("tenantId", "workspaceId", "id", "changeHash");

-- CreateIndex
CREATE INDEX "rental_approved_settings_operations_change_binding_idx" ON "rental_approved_settings_operations"("tenantId", "workspaceId", "changeId", "changeHash");

-- CreateIndex
CREATE UNIQUE INDEX "approved_settings_operation_key" ON "rental_approved_settings_operations"("workspaceId", "operationKey");

-- CreateIndex
CREATE UNIQUE INDEX "approved_settings_change_once" ON "rental_approved_settings_operations"("workspaceId", "changeId");

-- CreateIndex
CREATE INDEX "rental_pricing_plans_tenant_status_effective_idx" ON "rental_pricing_plans"("tenantId", "status", "effectiveFrom", "effectiveTo");

-- CreateIndex
CREATE UNIQUE INDEX "rental_pricing_plans_tenant_code_version_key" ON "rental_pricing_plans"("workspaceId", "code", "version");

-- CreateIndex
CREATE INDEX "rental_price_versions_workspaceId_effectiveFrom_idx" ON "rental_price_versions"("workspaceId", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "rental_price_versions_workspaceId_sequence_key" ON "rental_price_versions"("workspaceId", "sequence");

-- CreateIndex
CREATE INDEX "rental_price_adjustment_plans_planId_status_scheduledAt_idx" ON "rental_price_adjustment_plans"("planId", "status", "scheduledAt");

-- CreateIndex
CREATE UNIQUE INDEX "rental_price_adjustment_plans_workspaceId_code_key" ON "rental_price_adjustment_plans"("workspaceId", "code");

-- CreateIndex
CREATE INDEX "rental_discount_plans_tenant_status_priority_idx" ON "rental_discount_plans"("tenantId", "status", "priority");

-- CreateIndex
CREATE INDEX "rental_discount_plans_group_idx" ON "rental_discount_plans"("workspaceId", "exclusiveGroup");

-- CreateIndex
CREATE UNIQUE INDEX "rental_discount_plans_tenant_code_version_key" ON "rental_discount_plans"("workspaceId", "code", "version");

-- CreateIndex
CREATE INDEX "rental_service_capacities_scope_idx" ON "rental_service_capacities"("tenantId", "workspaceId", "serviceId", "windowStart");

-- CreateIndex
CREATE UNIQUE INDEX "rental_service_capacities_window_key" ON "rental_service_capacities"("workspaceId", "serviceId", "locationId", "windowStart", "windowEnd");

-- CreateIndex
CREATE UNIQUE INDEX "rental_service_capacities_scope_id_key" ON "rental_service_capacities"("tenantId", "workspaceId", "id");

-- CreateIndex
CREATE INDEX "rental_service_reservations_order_idx" ON "rental_service_reservations"("tenantId", "orderId", "status");

-- CreateIndex
CREATE INDEX "rental_service_reservations_capacity_idx" ON "rental_service_reservations"("capacityId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "rental_service_reservations_idempotency_key" ON "rental_service_reservations"("tenantId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "rental_value_added_services_tenant_status_type_idx" ON "rental_value_added_services"("tenantId", "status", "serviceType");

-- CreateIndex
CREATE INDEX "rental_value_added_services_selection_idx" ON "rental_value_added_services"("workspaceId", "status", "selectionMode");

-- CreateIndex
CREATE UNIQUE INDEX "rental_value_added_services_tenant_code_version_key" ON "rental_value_added_services"("workspaceId", "code", "version");

-- CreateIndex
CREATE UNIQUE INDEX "rental_value_added_services_scope_id_key" ON "rental_value_added_services"("tenantId", "workspaceId", "id");

-- CreateIndex
CREATE INDEX "rental_value_added_service_versions_scope_idx" ON "rental_value_added_service_versions"("tenantId", "workspaceId", "serviceId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "rental_value_added_service_versions_service_version_key" ON "rental_value_added_service_versions"("serviceId", "serviceVersion");

-- CreateIndex
CREATE INDEX "rental_rule_version_audits_scope_idx" ON "rental_rule_version_audits"("tenantId", "workspaceId", "at");

-- CreateIndex
CREATE INDEX "rental_rule_version_audits_version_idx" ON "rental_rule_version_audits"("ruleVersionId", "at");

-- CreateIndex
CREATE INDEX "rental_rule_versions_tenant_status_published_idx" ON "rental_rule_versions"("tenantId", "status", "publishedAt");

-- CreateIndex
CREATE INDEX "rental_rule_versions_effective_idx" ON "rental_rule_versions"("workspaceId", "status", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "rental_rule_versions_tenant_version_key" ON "rental_rule_versions"("workspaceId", "version");

-- CreateIndex
CREATE INDEX "rental_business_calendars_ws_year_status_idx" ON "rental_business_calendars"("workspaceId", "year", "status");

-- CreateIndex
CREATE INDEX "rental_business_calendars_tenantId_status_idx" ON "rental_business_calendars"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "rental_business_calendars_ws_year_version_key" ON "rental_business_calendars"("workspaceId", "year", "version");

-- CreateIndex
CREATE INDEX "rental_calendar_override_audits_workspaceId_year_version_idx" ON "rental_calendar_override_audits"("workspaceId", "year", "version");

-- CreateIndex
CREATE INDEX "rental_calendar_override_audits_workspaceId_year_date_idx" ON "rental_calendar_override_audits"("workspaceId", "year", "date");

-- CreateIndex
CREATE INDEX "rental_calendar_override_audits_tenantId_year_idx" ON "rental_calendar_override_audits"("tenantId", "year");

-- CreateIndex
CREATE INDEX "rental_notification_templates_tenant_status_event_idx" ON "rental_notification_templates"("tenantId", "status", "eventCode");

-- CreateIndex
CREATE UNIQUE INDEX "rental_notification_templates_tenant_event_channel_ver_key" ON "rental_notification_templates"("workspaceId", "eventCode", "channel", "version");

-- CreateIndex
CREATE INDEX "rental_quotes_tenant_expires_consumed_idx" ON "rental_quotes"("tenantId", "expiresAt", "consumedAt");

-- CreateIndex
CREATE INDEX "rental_quotes_consumedOrderId_idx" ON "rental_quotes"("consumedOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "rental_quotes_tenant_quote_no_key" ON "rental_quotes"("workspaceId", "quoteNo");

-- CreateIndex
CREATE UNIQUE INDEX "rental_quotes_original_operation_key" ON "rental_quotes"("tenantId", "workspaceId", "originalOperationKey");

-- CreateIndex
CREATE INDEX "rental_customer_coupons_tenant_customer_status_idx" ON "rental_customer_coupons"("tenantId", "customerId", "status");

-- CreateIndex
CREATE INDEX "rental_customer_coupons_tenant_template_customer_idx" ON "rental_customer_coupons"("tenantId", "templateId", "customerId");

-- CreateIndex
CREATE INDEX "rental_customer_coupons_lockedOrderId_idx" ON "rental_customer_coupons"("lockedOrderId");

-- CreateIndex
CREATE INDEX "rental_customer_coupons_redeemedOrderId_idx" ON "rental_customer_coupons"("redeemedOrderId");

-- CreateIndex
CREATE INDEX "rental_customer_coupons_template_status_idx" ON "rental_customer_coupons"("tenantId", "templateId", "status");

-- CreateIndex
CREATE INDEX "rental_reward_ledger_tenant_customer_created_idx" ON "rental_reward_ledger_entries"("tenantId", "customerId", "createdAt");

-- CreateIndex
CREATE INDEX "rental_reward_ledger_tenant_trigger_status_idx" ON "rental_reward_ledger_entries"("tenantId", "triggerType", "status");

-- CreateIndex
CREATE UNIQUE INDEX "rental_reward_ledger_tenant_idempotency_key" ON "rental_reward_ledger_entries"("workspaceId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "rental_benefit_accounts_tenant_customer_idx" ON "rental_benefit_accounts"("tenantId", "customerId");

-- CreateIndex
CREATE INDEX "rental_referrals_tenant_referrer_idx" ON "rental_referrals"("tenantId", "referrerCustomerId");

-- CreateIndex
CREATE UNIQUE INDEX "rental_referrals_tenant_invitee_key" ON "rental_referrals"("workspaceId", "inviteeCustomerId");

-- CreateIndex
CREATE INDEX "rental_notification_logs_tenant_event_created_idx" ON "rental_notification_logs"("tenantId", "eventCode", "createdAt");

-- CreateIndex
CREATE INDEX "rental_notification_logs_tenant_status_created_idx" ON "rental_notification_logs"("tenantId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "rental_notification_logs_templateId_idx" ON "rental_notification_logs"("templateId");

-- CreateIndex
CREATE INDEX "rental_notification_logs_ws_retry_idx" ON "rental_notification_logs"("tenantId", "workspaceId", "status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "rental_notification_logs_sms_rate_idx" ON "rental_notification_logs"("tenantId", "workspaceId", "channel", "recipientFingerprint", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "rental_notification_logs_scope_id_key" ON "rental_notification_logs"("tenantId", "workspaceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "rental_notification_logs_ws_idempotency_key" ON "rental_notification_logs"("workspaceId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "rental_notification_rate_bucket_scope_idx" ON "rental_notification_rate_buckets"("tenantId", "workspaceId", "bucketStart");

-- CreateIndex
CREATE UNIQUE INDEX "rental_notification_rate_bucket_key" ON "rental_notification_rate_buckets"("tenantId", "workspaceId", "scopeKey", "bucketStart");

-- CreateIndex
CREATE INDEX "rental_idempotency_tenant_order_action_idx" ON "rental_order_idempotency_records"("tenantId", "orderId", "action");

-- CreateIndex
CREATE UNIQUE INDEX "rental_idempotency_tenant_action_key" ON "rental_order_idempotency_records"("workspaceId", "action", "idempotencyKey");

-- AddForeignKey
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_currentWorkspaceId_fkey" FOREIGN KEY ("currentWorkspaceId") REFERENCES "business_workspaces"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OperationLog" ADD CONSTRAINT "OperationLog_rentalOrderId_fkey" FOREIGN KEY ("rentalOrderId") REFERENCES "rental_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OperationLog" ADD CONSTRAINT "OperationLog_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_workspaces" ADD CONSTRAINT "business_workspaces_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_workspaces" ADD CONSTRAINT "business_workspaces_categoryCode_fkey" FOREIGN KEY ("categoryCode") REFERENCES "rental_category_definitions"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_workspaces" ADD CONSTRAINT "business_workspaces_categoryCode_categoryVersionId_fkey" FOREIGN KEY ("categoryCode", "categoryVersionId") REFERENCES "rental_category_versions"("categoryCode", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_tenantId_userId_fkey" FOREIGN KEY ("tenantId", "userId") REFERENCES "User"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_tenantId_roleId_fkey" FOREIGN KEY ("tenantId", "roleId") REFERENCES "Role"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_core_state_snapshots" ADD CONSTRAINT "rental_core_state_snapshots_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_core_state_snapshots" ADD CONSTRAINT "rental_core_state_snapshots_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_business_state_snapshots" ADD CONSTRAINT "rental_business_state_snapshots_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_business_state_snapshots" ADD CONSTRAINT "rental_business_state_snapshots_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_profiles" ADD CONSTRAINT "customer_profiles_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_approved_profile_changes" ADD CONSTRAINT "customer_profile_change_customer_fk" FOREIGN KEY ("tenantId", "customerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "customer_approved_profile_changes" ADD CONSTRAINT "customer_profile_change_workspace_fk" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "customer_approved_profile_operations" ADD CONSTRAINT "customer_profile_operation_change_fk" FOREIGN KEY ("tenantId", "workspaceId", "customerId", "changeId", "changeHash") REFERENCES "customer_approved_profile_changes"("tenantId", "workspaceId", "customerId", "id", "changeHash") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "customer_identity_verifications" ADD CONSTRAINT "customer_identity_verifications_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_identity_verifications" ADD CONSTRAINT "customer_identity_verifications_tenantId_customerId_fkey" FOREIGN KEY ("tenantId", "customerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_memberships" ADD CONSTRAINT "customer_memberships_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_memberships" ADD CONSTRAINT "customer_memberships_tenantId_customerId_fkey" FOREIGN KEY ("tenantId", "customerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_accounts" ADD CONSTRAINT "customer_accounts_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_accounts" ADD CONSTRAINT "customer_accounts_tenantId_customerId_fkey" FOREIGN KEY ("tenantId", "customerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_channel_profiles" ADD CONSTRAINT "client_channel_profiles_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_channel_workspaces" ADD CONSTRAINT "client_channel_workspaces_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_channel_workspaces" ADD CONSTRAINT "client_channel_workspaces_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "client_channel_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_channel_workspaces" ADD CONSTRAINT "client_channel_workspaces_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "website_channel_profiles" ADD CONSTRAINT "website_channel_profiles_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "website_assets" ADD CONSTRAINT "website_assets_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mini_program_channels" ADD CONSTRAINT "mini_program_channels_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_wechat_identities" ADD CONSTRAINT "client_wechat_identities_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_wechat_identities" ADD CONSTRAINT "client_wechat_identities_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "mini_program_channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_wechat_identities" ADD CONSTRAINT "client_wechat_identities_tenantId_customerId_fkey" FOREIGN KEY ("tenantId", "customerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_delivery_addresses" ADD CONSTRAINT "customer_delivery_addresses_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_delivery_addresses" ADD CONSTRAINT "customer_delivery_addresses_tenantId_customerId_fkey" FOREIGN KEY ("tenantId", "customerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_order_delivery_snapshots" ADD CONSTRAINT "client_order_delivery_snapshots_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_order_delivery_snapshots" ADD CONSTRAINT "client_order_delivery_snapshots_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_order_delivery_snapshots" ADD CONSTRAINT "client_order_delivery_snapshots_tenantId_customerId_fkey" FOREIGN KEY ("tenantId", "customerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_registration_challenges" ADD CONSTRAINT "client_registration_challenges_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_registration_challenges" ADD CONSTRAINT "client_registration_challenges_tenantId_sourceWorkspaceId_fkey" FOREIGN KEY ("tenantId", "sourceWorkspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_auth_sessions" ADD CONSTRAINT "client_auth_sessions_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_auth_sessions" ADD CONSTRAINT "client_auth_sessions_tenantId_customerId_fkey" FOREIGN KEY ("tenantId", "customerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_auth_sessions" ADD CONSTRAINT "client_auth_sessions_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_auth_sessions" ADD CONSTRAINT "client_auth_sessions_tenantId_wechatIdentityId_fkey" FOREIGN KEY ("tenantId", "wechatIdentityId") REFERENCES "client_wechat_identities"("tenantId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_corporate_profiles" ADD CONSTRAINT "customer_corporate_profiles_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_corporate_profiles" ADD CONSTRAINT "customer_corporate_profiles_tenantId_customerId_fkey" FOREIGN KEY ("tenantId", "customerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_corporate_invoice_profiles" ADD CONSTRAINT "customer_corporate_invoice_profiles_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_corporate_invoice_profiles" ADD CONSTRAINT "customer_corporate_invoice_profiles_tenantId_customerId_fkey" FOREIGN KEY ("tenantId", "customerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_corporate_contracts" ADD CONSTRAINT "customer_corporate_contracts_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_corporate_contracts" ADD CONSTRAINT "customer_corporate_contracts_tenantId_customerId_fkey" FOREIGN KEY ("tenantId", "customerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_corporate_credits" ADD CONSTRAINT "customer_corporate_credits_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_corporate_credits" ADD CONSTRAINT "customer_corporate_credits_tenantId_customerId_fkey" FOREIGN KEY ("tenantId", "customerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_corporate_credit_ledger" ADD CONSTRAINT "customer_corporate_credit_ledger_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_corporate_credit_ledger" ADD CONSTRAINT "customer_corporate_credit_ledger_tenantId_customerId_fkey" FOREIGN KEY ("tenantId", "customerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_contacts" ADD CONSTRAINT "customer_contacts_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_contacts" ADD CONSTRAINT "customer_contacts_tenantId_customerId_fkey" FOREIGN KEY ("tenantId", "customerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_authorized_agents" ADD CONSTRAINT "customer_authorized_agents_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_authorized_agents" ADD CONSTRAINT "customer_authorized_agents_tenantId_customerId_fkey" FOREIGN KEY ("tenantId", "customerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_status_history" ADD CONSTRAINT "customer_status_history_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_status_history" ADD CONSTRAINT "customer_status_history_tenantId_customerId_fkey" FOREIGN KEY ("tenantId", "customerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_risk_records" ADD CONSTRAINT "customer_risk_records_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_risk_records" ADD CONSTRAINT "customer_risk_records_tenantId_customerId_fkey" FOREIGN KEY ("tenantId", "customerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_qualification_refs" ADD CONSTRAINT "customer_qualification_refs_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_qualification_refs" ADD CONSTRAINT "customer_qualification_refs_tenantId_customerId_fkey" FOREIGN KEY ("tenantId", "customerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_qualification_refs" ADD CONSTRAINT "customer_qualification_refs_currentRevisionId_fkey" FOREIGN KEY ("currentRevisionId") REFERENCES "customer_qualification_revisions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_membership_registration_settings" ADD CONSTRAINT "customer_membership_registration_settings_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_membership_reviews" ADD CONSTRAINT "customer_membership_reviews_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_membership_reviews" ADD CONSTRAINT "customer_membership_reviews_tenantId_sourceWorkspaceId_fkey" FOREIGN KEY ("tenantId", "sourceWorkspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_membership_reviews" ADD CONSTRAINT "customer_membership_reviews_tenantId_customerId_fkey" FOREIGN KEY ("tenantId", "customerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_qualification_revisions" ADD CONSTRAINT "customer_qualification_revisions_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_qualification_revisions" ADD CONSTRAINT "customer_qualification_revisions_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_qualification_revisions" ADD CONSTRAINT "customer_qualification_revisions_tenantId_customerId_fkey" FOREIGN KEY ("tenantId", "customerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_qualification_revisions" ADD CONSTRAINT "customer_qualification_revisions_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "customer_membership_reviews"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_membership_qualification_types" ADD CONSTRAINT "customer_membership_qualification_types_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_membership_qualification_types" ADD CONSTRAINT "customer_membership_qualification_types_tenantId_workspace_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_corporate_memberships" ADD CONSTRAINT "customer_corporate_memberships_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_corporate_memberships" ADD CONSTRAINT "customer_corporate_memberships_tenantId_corporateCustomerI_fkey" FOREIGN KEY ("tenantId", "corporateCustomerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_corporate_memberships" ADD CONSTRAINT "customer_corporate_memberships_tenantId_personalCustomerId_fkey" FOREIGN KEY ("tenantId", "personalCustomerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_corporate_status_recipients" ADD CONSTRAINT "corporate_status_recipient_tenant_fk" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "enterprise_corporate_status_recipients" ADD CONSTRAINT "corporate_status_recipient_company_fk" FOREIGN KEY ("tenantId", "corporateCustomerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "enterprise_corporate_status_recipients" ADD CONSTRAINT "corporate_status_recipient_person_fk" FOREIGN KEY ("tenantId", "recipientCustomerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "enterprise_corporate_status_recipients" ADD CONSTRAINT "corporate_status_recipient_history_fk" FOREIGN KEY ("tenantId", "historyId", "corporateCustomerId") REFERENCES "customer_status_history"("tenantId", "id", "customerId") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "enterprise_corporate_status_recipients" ADD CONSTRAINT "corporate_status_recipient_relation_fk" FOREIGN KEY ("tenantId", "corporateCustomerId", "membershipId", "recipientCustomerId") REFERENCES "customer_corporate_memberships"("tenantId", "corporateCustomerId", "id", "personalCustomerId") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "enterprise_portal_tenant_settings" ADD CONSTRAINT "enterprise_portal_tenant_settings_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_corporate_portals" ADD CONSTRAINT "enterprise_corporate_portals_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_corporate_portals" ADD CONSTRAINT "enterprise_corporate_portals_tenantId_corporateCustomerId_fkey" FOREIGN KEY ("tenantId", "corporateCustomerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_portal_grants" ADD CONSTRAINT "enterprise_portal_grants_tenantId_corporateCustomerId_fkey" FOREIGN KEY ("tenantId", "corporateCustomerId") REFERENCES "enterprise_corporate_portals"("tenantId", "corporateCustomerId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_portal_grants" ADD CONSTRAINT "enterprise_portal_grants_tenantId_corporateCustomerId_memb_fkey" FOREIGN KEY ("tenantId", "corporateCustomerId", "membershipId") REFERENCES "customer_corporate_memberships"("tenantId", "corporateCustomerId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_workflow_requests" ADD CONSTRAINT "enterprise_workflow_requests_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_workflow_requests" ADD CONSTRAINT "enterprise_workflow_requests_tenantId_applicantCustomerId_fkey" FOREIGN KEY ("tenantId", "applicantCustomerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_workflow_requests" ADD CONSTRAINT "enterprise_workflow_requests_tenantId_corporateCustomerId_fkey" FOREIGN KEY ("tenantId", "corporateCustomerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_invite_policies" ADD CONSTRAINT "enterprise_invite_policies_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_invites" ADD CONSTRAINT "enterprise_invites_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_invites" ADD CONSTRAINT "enterprise_invites_tenantId_corporateCustomerId_fkey" FOREIGN KEY ("tenantId", "corporateCustomerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_scope_policies" ADD CONSTRAINT "enterprise_scope_tenant_fk" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_scope_policies" ADD CONSTRAINT "enterprise_scope_company_fk" FOREIGN KEY ("tenantId", "corporateCustomerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_booking_approvals" ADD CONSTRAINT "enterprise_approval_tenant_fk" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_booking_approvals" ADD CONSTRAINT "enterprise_approval_company_fk" FOREIGN KEY ("tenantId", "corporateCustomerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_booking_approvals" ADD CONSTRAINT "enterprise_approval_applicant_fk" FOREIGN KEY ("tenantId", "applicantCustomerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_booking_approvals" ADD CONSTRAINT "enterprise_approval_workspace_fk" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_extension_approvals" ADD CONSTRAINT "enterprise_extension_tenant_fk" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_extension_approvals" ADD CONSTRAINT "enterprise_extension_company_fk" FOREIGN KEY ("tenantId", "corporateCustomerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_extension_approvals" ADD CONSTRAINT "enterprise_extension_applicant_fk" FOREIGN KEY ("tenantId", "applicantCustomerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_extension_approvals" ADD CONSTRAINT "enterprise_extension_workspace_fk" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_extension_approvals" ADD CONSTRAINT "enterprise_extension_order_fk" FOREIGN KEY ("tenantId", "workspaceId", "orderId") REFERENCES "rental_orders"("tenantId", "workspaceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_rental_handoff_requests" ADD CONSTRAINT "enterprise_rental_handoff_requests_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_rental_handoff_requests" ADD CONSTRAINT "enterprise_rental_handoff_requests_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_rental_handoff_requests" ADD CONSTRAINT "enterprise_rental_handoff_requests_tenantId_workspaceId_or_fkey" FOREIGN KEY ("tenantId", "workspaceId", "orderId") REFERENCES "rental_orders"("tenantId", "workspaceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enterprise_portal_operations" ADD CONSTRAINT "enterprise_portal_operations_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_membership_plans" ADD CONSTRAINT "customer_membership_plans_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_membership_plan_versions" ADD CONSTRAINT "customer_membership_plan_versions_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_membership_plan_versions" ADD CONSTRAINT "customer_membership_plan_versions_tenantId_planId_fkey" FOREIGN KEY ("tenantId", "planId") REFERENCES "customer_membership_plans"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_membership_plan_assignments" ADD CONSTRAINT "customer_membership_plan_assignments_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_membership_plan_assignments" ADD CONSTRAINT "customer_membership_plan_assignments_tenantId_customerId_fkey" FOREIGN KEY ("tenantId", "customerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_membership_plan_assignments" ADD CONSTRAINT "customer_membership_plan_assignments_tenantId_planId_fkey" FOREIGN KEY ("tenantId", "planId") REFERENCES "customer_membership_plans"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_membership_plan_assignments" ADD CONSTRAINT "customer_membership_plan_assignments_tenantId_planVersionI_fkey" FOREIGN KEY ("tenantId", "planVersionId") REFERENCES "customer_membership_plan_versions"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_merge_mappings" ADD CONSTRAINT "customer_merge_mappings_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_merge_mappings" ADD CONSTRAINT "customer_merge_mappings_tenantId_sourceCustomerId_fkey" FOREIGN KEY ("tenantId", "sourceCustomerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_merge_mappings" ADD CONSTRAINT "customer_merge_mappings_tenantId_targetCustomerId_fkey" FOREIGN KEY ("tenantId", "targetCustomerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_sensitive_access_audits" ADD CONSTRAINT "customer_sensitive_access_audits_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_sensitive_access_audits" ADD CONSTRAINT "customer_sensitive_access_audits_tenantId_customerId_fkey" FOREIGN KEY ("tenantId", "customerId") REFERENCES "customer_profiles"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentPrintJob" ADD CONSTRAINT "DocumentPrintJob_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TBoxDevice" ADD CONSTRAINT "TBoxDevice_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_category_definitions" ADD CONSTRAINT "rental_category_definitions_code_recommendedVersionId_fkey" FOREIGN KEY ("code", "recommendedVersionId") REFERENCES "rental_category_versions"("categoryCode", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_category_versions" ADD CONSTRAINT "rental_category_versions_categoryCode_fkey" FOREIGN KEY ("categoryCode") REFERENCES "rental_category_definitions"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_category_version_policies" ADD CONSTRAINT "rental_category_version_policies_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "rental_category_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_category_governance_audits" ADD CONSTRAINT "rental_category_governance_audits_categoryCode_fkey" FOREIGN KEY ("categoryCode") REFERENCES "rental_category_definitions"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_category_adoption_audits" ADD CONSTRAINT "rental_category_adoption_audits_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_category_adoption_preparations" ADD CONSTRAINT "rental_category_adoption_preparations_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_category_adoption_preparations" ADD CONSTRAINT "rental_category_adoption_preparations_targetVersionId_fkey" FOREIGN KEY ("targetVersionId") REFERENCES "rental_category_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_category_preparation_batches" ADD CONSTRAINT "rental_category_preparation_batches_tenantId_workspaceId_p_fkey" FOREIGN KEY ("tenantId", "workspaceId", "preparationId") REFERENCES "rental_category_adoption_preparations"("tenantId", "workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_rental_profiles" ADD CONSTRAINT "tenant_rental_profiles_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_rental_profiles" ADD CONSTRAINT "tenant_rental_profiles_categoryCode_fkey" FOREIGN KEY ("categoryCode") REFERENCES "rental_category_definitions"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workspace_capability_instances" ADD CONSTRAINT "workspace_capability_instances_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workspace_capability_instances" ADD CONSTRAINT "workspace_capability_instances_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workspace_capability_audits" ADD CONSTRAINT "workspace_capability_audits_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workspace_capability_audits" ADD CONSTRAINT "workspace_capability_audits_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "capability_hook_audits" ADD CONSTRAINT "capability_hook_audits_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "capability_hook_audits" ADD CONSTRAINT "capability_hook_audits_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_coupon_templates" ADD CONSTRAINT "rental_coupon_templates_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_coupon_templates" ADD CONSTRAINT "rental_coupon_templates_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_fulfillment_locations" ADD CONSTRAINT "rental_fulfillment_locations_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_fulfillment_locations" ADD CONSTRAINT "rental_fulfillment_locations_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_fulfillment_locations" ADD CONSTRAINT "rental_fulfillment_locations_tenantId_organizationId_fkey" FOREIGN KEY ("tenantId", "organizationId") REFERENCES "OrganizationUnit"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_fulfillment_locations" ADD CONSTRAINT "rental_fulfillment_locations_operatorId_fkey" FOREIGN KEY ("operatorId") REFERENCES "rental_fulfillment_operators"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_item_groups" ADD CONSTRAINT "rental_item_groups_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_item_groups" ADD CONSTRAINT "rental_item_groups_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_item_groups" ADD CONSTRAINT "rental_item_groups_categoryCode_fkey" FOREIGN KEY ("categoryCode") REFERENCES "rental_category_definitions"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_pricing_groups" ADD CONSTRAINT "rental_pricing_groups_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_pricing_groups" ADD CONSTRAINT "rental_pricing_groups_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_pricing_groups" ADD CONSTRAINT "rental_pricing_groups_categoryCode_fkey" FOREIGN KEY ("categoryCode") REFERENCES "rental_category_definitions"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_pricing_group_members" ADD CONSTRAINT "rental_pricing_group_members_pricingGroupId_fkey" FOREIGN KEY ("pricingGroupId") REFERENCES "rental_pricing_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_pricing_group_members" ADD CONSTRAINT "rental_pricing_group_members_itemGroupId_fkey" FOREIGN KEY ("itemGroupId") REFERENCES "rental_item_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_bundle_components" ADD CONSTRAINT "rental_bundle_components_bundleItemGroupId_fkey" FOREIGN KEY ("bundleItemGroupId") REFERENCES "rental_item_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_bundle_components" ADD CONSTRAINT "rental_bundle_components_componentItemGroupId_fkey" FOREIGN KEY ("componentItemGroupId") REFERENCES "rental_item_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_assets" ADD CONSTRAINT "rental_assets_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_assets" ADD CONSTRAINT "rental_assets_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_assets" ADD CONSTRAINT "rental_assets_itemGroupId_fkey" FOREIGN KEY ("itemGroupId") REFERENCES "rental_item_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_assets" ADD CONSTRAINT "rental_assets_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "rental_fulfillment_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_asset_status_history" ADD CONSTRAINT "rental_asset_status_history_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_asset_status_history" ADD CONSTRAINT "rental_asset_status_history_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_asset_status_history" ADD CONSTRAINT "rental_asset_status_history_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "rental_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_attribute_unique_values" ADD CONSTRAINT "rental_attribute_unique_values_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_attribute_unique_values" ADD CONSTRAINT "rental_attribute_unique_values_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_stock_balances" ADD CONSTRAINT "rental_stock_balances_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_stock_balances" ADD CONSTRAINT "rental_stock_balances_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_stock_balances" ADD CONSTRAINT "rental_stock_balances_itemGroupId_fkey" FOREIGN KEY ("itemGroupId") REFERENCES "rental_item_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_stock_balances" ADD CONSTRAINT "rental_stock_balances_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "rental_fulfillment_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_stock_ledger_entries" ADD CONSTRAINT "rental_stock_ledger_entries_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_stock_ledger_entries" ADD CONSTRAINT "rental_stock_ledger_entries_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_stock_ledger_entries" ADD CONSTRAINT "rental_stock_ledger_entries_itemGroupId_fkey" FOREIGN KEY ("itemGroupId") REFERENCES "rental_item_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_stock_ledger_entries" ADD CONSTRAINT "rental_stock_ledger_entries_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "rental_fulfillment_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_stock_dispositions" ADD CONSTRAINT "rental_stock_dispositions_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_stock_dispositions" ADD CONSTRAINT "rental_stock_dispositions_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_stock_dispositions" ADD CONSTRAINT "rental_stock_dispositions_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "rental_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_stock_dispositions" ADD CONSTRAINT "rental_stock_dispositions_inspectionId_fkey" FOREIGN KEY ("inspectionId") REFERENCES "rental_inspection_records"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_work_orders" ADD CONSTRAINT "rental_work_orders_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_work_orders" ADD CONSTRAINT "rental_work_orders_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_work_orders" ADD CONSTRAINT "rental_work_orders_dispositionId_fkey" FOREIGN KEY ("dispositionId") REFERENCES "rental_stock_dispositions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_work_orders" ADD CONSTRAINT "rental_work_orders_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "rental_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_orders" ADD CONSTRAINT "rental_orders_categoryCode_categoryVersionId_fkey" FOREIGN KEY ("categoryCode", "categoryVersionId") REFERENCES "rental_category_versions"("categoryCode", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_orders" ADD CONSTRAINT "rental_orders_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_orders" ADD CONSTRAINT "rental_orders_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_orders" ADD CONSTRAINT "rental_orders_categoryCode_fkey" FOREIGN KEY ("categoryCode") REFERENCES "rental_category_definitions"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_orders" ADD CONSTRAINT "rental_orders_fulfillmentLocationId_fkey" FOREIGN KEY ("fulfillmentLocationId") REFERENCES "rental_fulfillment_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_order_document_snapshots" ADD CONSTRAINT "rental_order_document_snapshots_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_order_document_snapshots" ADD CONSTRAINT "rental_order_document_snapshots_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_order_document_snapshots" ADD CONSTRAINT "rental_order_document_snapshots_tenant_ws_order_fkey" FOREIGN KEY ("tenantId", "workspaceId", "orderId") REFERENCES "rental_orders"("tenantId", "workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_funding_events" ADD CONSTRAINT "rental_funding_events_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_funding_events" ADD CONSTRAINT "rental_funding_events_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_funding_events" ADD CONSTRAINT "rental_funding_events_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "rental_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_carrier_shipment_events" ADD CONSTRAINT "rental_carrier_shipment_events_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_carrier_shipment_events" ADD CONSTRAINT "rental_carrier_shipment_events_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_carrier_shipment_events" ADD CONSTRAINT "rental_carrier_shipment_events_tenant_ws_order_fkey" FOREIGN KEY ("tenantId", "workspaceId", "orderId") REFERENCES "rental_orders"("tenantId", "workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_offline_payment_registrations" ADD CONSTRAINT "rental_offline_payment_registrations_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_offline_payment_registrations" ADD CONSTRAINT "rental_offline_payment_registrations_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_offline_payment_registrations" ADD CONSTRAINT "rental_offline_payment_registrations_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "rental_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_payment_intents" ADD CONSTRAINT "rental_payment_intents_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_payment_intents" ADD CONSTRAINT "rental_payment_intents_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_payment_intents" ADD CONSTRAINT "rental_payment_intents_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "rental_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_payment_refunds" ADD CONSTRAINT "rental_payment_refunds_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_payment_refunds" ADD CONSTRAINT "rental_payment_refunds_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_payment_refunds" ADD CONSTRAINT "rental_payment_refunds_tenantId_workspaceId_orderId_fkey" FOREIGN KEY ("tenantId", "workspaceId", "orderId") REFERENCES "rental_orders"("tenantId", "workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_payment_refunds" ADD CONSTRAINT "rental_payment_refunds_paymentIntentId_fkey" FOREIGN KEY ("paymentIntentId") REFERENCES "rental_payment_intents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_webhook_events" ADD CONSTRAINT "payment_webhook_events_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_reconciliation_batches" ADD CONSTRAINT "payment_reconciliation_batches_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_reconciliation_batches" ADD CONSTRAINT "payment_reconciliation_batches_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_reconciliation_lines" ADD CONSTRAINT "payment_reconciliation_lines_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "payment_reconciliation_batches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_order_extensions" ADD CONSTRAINT "rental_order_extensions_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_order_extensions" ADD CONSTRAINT "rental_order_extensions_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_order_extensions" ADD CONSTRAINT "rental_order_extensions_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "rental_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_order_changes" ADD CONSTRAINT "rental_order_changes_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_order_changes" ADD CONSTRAINT "rental_order_changes_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_order_changes" ADD CONSTRAINT "rental_order_changes_tenantId_workspaceId_orderId_fkey" FOREIGN KEY ("tenantId", "workspaceId", "orderId") REFERENCES "rental_orders"("tenantId", "workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_order_lines" ADD CONSTRAINT "rental_order_lines_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "rental_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_order_lines" ADD CONSTRAINT "rental_order_lines_itemGroupId_fkey" FOREIGN KEY ("itemGroupId") REFERENCES "rental_item_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_order_lines" ADD CONSTRAINT "rental_order_lines_pricingGroupId_fkey" FOREIGN KEY ("pricingGroupId") REFERENCES "rental_pricing_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_reservations" ADD CONSTRAINT "rental_reservations_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_reservations" ADD CONSTRAINT "rental_reservations_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_reservations" ADD CONSTRAINT "rental_reservations_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "rental_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_reservations" ADD CONSTRAINT "rental_reservations_orderLineId_fkey" FOREIGN KEY ("orderLineId") REFERENCES "rental_order_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_reservations" ADD CONSTRAINT "rental_reservations_itemGroupId_fkey" FOREIGN KEY ("itemGroupId") REFERENCES "rental_item_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_reservations" ADD CONSTRAINT "rental_reservations_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "rental_fulfillment_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_allocations" ADD CONSTRAINT "rental_allocations_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "rental_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_allocations" ADD CONSTRAINT "rental_allocations_orderLineId_fkey" FOREIGN KEY ("orderLineId") REFERENCES "rental_order_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_allocations" ADD CONSTRAINT "rental_allocations_itemGroupId_fkey" FOREIGN KEY ("itemGroupId") REFERENCES "rental_item_groups"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_allocations" ADD CONSTRAINT "rental_allocations_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "rental_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_inspection_templates" ADD CONSTRAINT "rental_inspection_templates_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_inspection_templates" ADD CONSTRAINT "rental_inspection_templates_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_inspection_templates" ADD CONSTRAINT "rental_inspection_templates_categoryCode_fkey" FOREIGN KEY ("categoryCode") REFERENCES "rental_category_definitions"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_inspection_records" ADD CONSTRAINT "rental_inspection_records_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_inspection_records" ADD CONSTRAINT "rental_inspection_records_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_inspection_records" ADD CONSTRAINT "rental_inspection_records_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "rental_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_inspection_records" ADD CONSTRAINT "rental_inspection_records_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "rental_inspection_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_fulfillment_operators" ADD CONSTRAINT "rental_fulfillment_operators_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_fulfillment_operators" ADD CONSTRAINT "rental_fulfillment_operators_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_tenant_business_settings" ADD CONSTRAINT "rental_tenant_business_settings_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_tenant_business_settings" ADD CONSTRAINT "rental_tenant_business_settings_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_tenant_business_settings" ADD CONSTRAINT "rental_tenant_business_settings_categoryCode_fkey" FOREIGN KEY ("categoryCode") REFERENCES "rental_category_definitions"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_approved_settings_changes" ADD CONSTRAINT "rental_approved_settings_changes_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "rental_approved_settings_operations" ADD CONSTRAINT "approved_settings_operation_change_fk" FOREIGN KEY ("tenantId", "workspaceId", "changeId", "changeHash") REFERENCES "rental_approved_settings_changes"("tenantId", "workspaceId", "id", "changeHash") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "rental_pricing_plans" ADD CONSTRAINT "rental_pricing_plans_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_pricing_plans" ADD CONSTRAINT "rental_pricing_plans_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_pricing_plans" ADD CONSTRAINT "rental_pricing_plans_categoryCode_fkey" FOREIGN KEY ("categoryCode") REFERENCES "rental_category_definitions"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_price_versions" ADD CONSTRAINT "rental_price_versions_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_price_versions" ADD CONSTRAINT "rental_price_versions_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_price_adjustment_plans" ADD CONSTRAINT "rental_price_adjustment_plans_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_price_adjustment_plans" ADD CONSTRAINT "rental_price_adjustment_plans_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_price_adjustment_plans" ADD CONSTRAINT "rental_price_adjustment_plans_planId_fkey" FOREIGN KEY ("planId") REFERENCES "rental_pricing_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_discount_plans" ADD CONSTRAINT "rental_discount_plans_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_discount_plans" ADD CONSTRAINT "rental_discount_plans_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_discount_plans" ADD CONSTRAINT "rental_discount_plans_categoryCode_fkey" FOREIGN KEY ("categoryCode") REFERENCES "rental_category_definitions"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_service_capacities" ADD CONSTRAINT "rental_service_capacities_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_service_capacities" ADD CONSTRAINT "rental_service_capacities_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_service_capacities" ADD CONSTRAINT "rental_service_capacities_tenantId_workspaceId_serviceId_fkey" FOREIGN KEY ("tenantId", "workspaceId", "serviceId") REFERENCES "rental_value_added_services"("tenantId", "workspaceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_service_capacities" ADD CONSTRAINT "rental_service_capacities_tenantId_workspaceId_locationId_fkey" FOREIGN KEY ("tenantId", "workspaceId", "locationId") REFERENCES "rental_fulfillment_locations"("tenantId", "workspaceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_service_reservations" ADD CONSTRAINT "rental_service_reservations_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_service_reservations" ADD CONSTRAINT "rental_service_reservations_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_service_reservations" ADD CONSTRAINT "rental_service_reservations_tenantId_workspaceId_capacityI_fkey" FOREIGN KEY ("tenantId", "workspaceId", "capacityId") REFERENCES "rental_service_capacities"("tenantId", "workspaceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_service_reservations" ADD CONSTRAINT "rental_service_reservations_tenantId_workspaceId_serviceId_fkey" FOREIGN KEY ("tenantId", "workspaceId", "serviceId") REFERENCES "rental_value_added_services"("tenantId", "workspaceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_service_reservations" ADD CONSTRAINT "rental_service_reservations_tenantId_workspaceId_orderId_fkey" FOREIGN KEY ("tenantId", "workspaceId", "orderId") REFERENCES "rental_orders"("tenantId", "workspaceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_value_added_services" ADD CONSTRAINT "rental_value_added_services_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_value_added_services" ADD CONSTRAINT "rental_value_added_services_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_value_added_services" ADD CONSTRAINT "rental_value_added_services_categoryCode_fkey" FOREIGN KEY ("categoryCode") REFERENCES "rental_category_definitions"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_value_added_service_versions" ADD CONSTRAINT "rental_value_added_service_versions_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_value_added_service_versions" ADD CONSTRAINT "rental_value_added_service_versions_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_value_added_service_versions" ADD CONSTRAINT "rental_value_added_service_versions_tenantId_workspaceId_s_fkey" FOREIGN KEY ("tenantId", "workspaceId", "serviceId") REFERENCES "rental_value_added_services"("tenantId", "workspaceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_rule_version_audits" ADD CONSTRAINT "rental_rule_version_audits_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_rule_version_audits" ADD CONSTRAINT "rental_rule_version_audits_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_rule_version_audits" ADD CONSTRAINT "rental_rule_version_audits_ruleVersionId_fkey" FOREIGN KEY ("ruleVersionId") REFERENCES "rental_rule_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_rule_versions" ADD CONSTRAINT "rental_rule_versions_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_rule_versions" ADD CONSTRAINT "rental_rule_versions_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_rule_versions" ADD CONSTRAINT "rental_rule_versions_categoryCode_fkey" FOREIGN KEY ("categoryCode") REFERENCES "rental_category_definitions"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_business_calendars" ADD CONSTRAINT "rental_business_calendars_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_business_calendars" ADD CONSTRAINT "rental_business_calendars_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_calendar_override_audits" ADD CONSTRAINT "rental_calendar_override_audits_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_calendar_override_audits" ADD CONSTRAINT "rental_calendar_override_audits_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_notification_templates" ADD CONSTRAINT "rental_notification_templates_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_notification_templates" ADD CONSTRAINT "rental_notification_templates_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_quotes" ADD CONSTRAINT "rental_quotes_categoryCode_categoryVersionId_fkey" FOREIGN KEY ("categoryCode", "categoryVersionId") REFERENCES "rental_category_versions"("categoryCode", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_quotes" ADD CONSTRAINT "rental_quotes_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_quotes" ADD CONSTRAINT "rental_quotes_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_quotes" ADD CONSTRAINT "rental_quotes_categoryCode_fkey" FOREIGN KEY ("categoryCode") REFERENCES "rental_category_definitions"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_customer_coupons" ADD CONSTRAINT "rental_customer_coupons_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_customer_coupons" ADD CONSTRAINT "rental_customer_coupons_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_customer_coupons" ADD CONSTRAINT "rental_customer_coupons_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "rental_coupon_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_reward_ledger_entries" ADD CONSTRAINT "rental_reward_ledger_entries_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_reward_ledger_entries" ADD CONSTRAINT "rental_reward_ledger_entries_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_benefit_accounts" ADD CONSTRAINT "rental_benefit_accounts_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_benefit_accounts" ADD CONSTRAINT "rental_benefit_accounts_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_referrals" ADD CONSTRAINT "rental_referrals_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_referrals" ADD CONSTRAINT "rental_referrals_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_notification_logs" ADD CONSTRAINT "rental_notification_logs_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_notification_logs" ADD CONSTRAINT "rental_notification_logs_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_notification_logs" ADD CONSTRAINT "rental_notification_logs_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "rental_notification_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_notification_rate_buckets" ADD CONSTRAINT "rental_notification_rate_buckets_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_notification_rate_buckets" ADD CONSTRAINT "rental_notification_rate_buckets_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_order_idempotency_records" ADD CONSTRAINT "rental_order_idempotency_records_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_order_idempotency_records" ADD CONSTRAINT "rental_order_idempotency_records_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rental_order_idempotency_records" ADD CONSTRAINT "rental_order_idempotency_records_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "rental_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Initial CHECK constraints (7)
ALTER TABLE "rental_approved_settings_changes" ADD CONSTRAINT "approved_settings_change_revision_positive" CHECK ("baseRevision" >= 1);
ALTER TABLE "rental_approved_settings_operations" ADD CONSTRAINT "approved_settings_result_revision" CHECK ("baseRevision" >= 1 AND "resultRevision" = "baseRevision" + 1);
ALTER TABLE "rental_inspection_records" ADD CONSTRAINT "rental_inspection_revision_check" CHECK ("revision" BETWEEN 1 AND 2147483647);
ALTER TABLE "tenant_rental_profiles" ADD CONSTRAINT "tenant_profile_config_revision_check" CHECK ("configurationRevision" BETWEEN 1 AND 2147483647);
ALTER TABLE "rental_core_state_snapshots" ADD CONSTRAINT "core_snapshot_config_revision_check" CHECK ("configurationRevision" BETWEEN 1 AND 2147483647);
ALTER TABLE "customer_approved_profile_changes" ADD CONSTRAINT "customer_profile_change_revision_positive" CHECK ("baseRevision" >= 1);
ALTER TABLE "customer_approved_profile_operations" ADD CONSTRAINT "customer_profile_operation_revision" CHECK ("baseRevision" >= 1 AND "resultRevision" = "baseRevision" + 1);

-- Incremental raw-SQL Rental tables & indexes
-- From 20261125010000_rental_exchange_workflow
CREATE TABLE "enterprise_exchange_approvals" (
  "tenantId" VARCHAR(191) NOT NULL,
  "id" VARCHAR(191) NOT NULL,
  "corporateCustomerId" VARCHAR(191) NOT NULL,
  "applicantCustomerId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "orderId" VARCHAR(191) NOT NULL,
  "expectedOrderUpdatedAt" VARCHAR(40) NOT NULL,
  "requestFingerprint" CHAR(64) NOT NULL,
  "previewFingerprint" CHAR(64) NOT NULL,
  "request" JSONB NOT NULL,
  "preview" JSONB NOT NULL,
  "basis" JSONB NOT NULL,
  "state" VARCHAR(20) NOT NULL DEFAULT 'pending',
  "revision" INTEGER NOT NULL DEFAULT 1,
  "reason" VARCHAR(500) NOT NULL,
  "decisionReason" VARCHAR(500) NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "approvedBy" VARCHAR(191) NULL,
  "reviewerMembershipId" VARCHAR(191) NULL,
  "reviewerMembershipUpdatedAt" TIMESTAMP(3) NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "employeeConfirmationOperationKey" VARCHAR(128) NULL,
  "employeeConfirmedAt" TIMESTAMP(3) NULL,
  "employeeConfirmationFingerprint" CHAR(64) NULL,
  CONSTRAINT "enterprise_exchange_approvals_pkey" PRIMARY KEY ("tenantId","id"),
  CONSTRAINT "enterprise_exchange_order_fk" FOREIGN KEY ("tenantId","workspaceId","orderId") REFERENCES "rental_orders" ("tenantId","workspaceId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "enterprise_exchange_tenant_fk" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "enterprise_exchange_company_fk" FOREIGN KEY ("tenantId","corporateCustomerId") REFERENCES "customer_profiles" ("tenantId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "enterprise_exchange_applicant_fk" FOREIGN KEY ("tenantId","applicantCustomerId") REFERENCES "customer_profiles" ("tenantId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "enterprise_exchange_workspace_fk" FOREIGN KEY ("tenantId","workspaceId") REFERENCES "business_workspaces" ("tenantId","id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE INDEX "enterprise_exchange_applicant" ON "enterprise_exchange_approvals"("tenantId","applicantCustomerId","workspaceId","state");

CREATE INDEX "enterprise_exchange_company" ON "enterprise_exchange_approvals"("tenantId","corporateCustomerId","workspaceId","state");

CREATE TABLE "rental_exchange_inspection_preparations" (
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "id" VARCHAR(191) NOT NULL,
  "orderId" VARCHAR(191) NOT NULL,
  "actorUserId" VARCHAR(191) NOT NULL,
  "operationKey" VARCHAR(128) NOT NULL,
  "requestHash" CHAR(64) NOT NULL,
  "payloadHash" CHAR(64) NOT NULL,
  "payload" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "rental_exchange_inspection_preparations_pkey" PRIMARY KEY ("tenantId","workspaceId","id"),
  CONSTRAINT "rental_exchange_preparation_order_fk" FOREIGN KEY ("tenantId","workspaceId","orderId") REFERENCES "rental_orders" ("tenantId","workspaceId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_exchange_preparation_workspace_fk" FOREIGN KEY ("tenantId","workspaceId") REFERENCES "business_workspaces" ("tenantId","id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE UNIQUE INDEX "rental_exchange_preparation_original_key" ON "rental_exchange_inspection_preparations"("tenantId","workspaceId","actorUserId","operationKey");

CREATE INDEX "rental_exchange_preparation_order" ON "rental_exchange_inspection_preparations"("tenantId","workspaceId","orderId");

CREATE TABLE "rental_exchange_inspection_media" (
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "actorUserId" VARCHAR(191) NOT NULL,
  "orderId" VARCHAR(191) NOT NULL,
  "operationKey" VARCHAR(128) NOT NULL,
  "id" VARCHAR(191) NOT NULL,
  "requestHash" CHAR(64) NOT NULL,
  "binding" JSONB NOT NULL,
  "bindingHash" CHAR(64) NOT NULL,
  "completion" JSONB NULL,
  "completionHash" CHAR(64) NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completionClaimId" CHAR(36) NULL,
  "completionClaimedAt" TIMESTAMP(3) NULL,
  CONSTRAINT "rental_exchange_inspection_media_pkey" PRIMARY KEY ("tenantId","workspaceId","id"),
  CONSTRAINT "rental_exchange_media_order_fk" FOREIGN KEY ("tenantId","workspaceId","orderId") REFERENCES "rental_orders" ("tenantId","workspaceId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_exchange_media_workspace_fk" FOREIGN KEY ("tenantId","workspaceId") REFERENCES "business_workspaces" ("tenantId","id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE UNIQUE INDEX "rental_exchange_media_original_key" ON "rental_exchange_inspection_media"("tenantId","workspaceId","actorUserId","operationKey");

CREATE INDEX "rental_exchange_media_order" ON "rental_exchange_inspection_media"("tenantId","workspaceId","orderId");

CREATE TABLE "rental_exchange_inspection_media_uses" (
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "sourceId" VARCHAR(191) NOT NULL,
  "preparationId" VARCHAR(191) NOT NULL,
  "evidenceHash" CHAR(64) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "rental_exchange_inspection_media_uses_pkey" PRIMARY KEY ("tenantId","workspaceId","sourceId"),
  CONSTRAINT "rental_exchange_media_use_source_fk" FOREIGN KEY ("tenantId","workspaceId","sourceId")
    REFERENCES "rental_exchange_inspection_media" ("tenantId","workspaceId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_exchange_media_use_preparation_fk" FOREIGN KEY ("tenantId","workspaceId","preparationId")
    REFERENCES "rental_exchange_inspection_preparations" ("tenantId","workspaceId","id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE INDEX "rental_exchange_media_use_preparation" ON "rental_exchange_inspection_media_uses"("tenantId","workspaceId","preparationId");

CREATE TABLE "rental_exchange_inspection_consents" (
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "id" VARCHAR(191) NOT NULL,
  "orderId" VARCHAR(191) NOT NULL,
  "customerId" VARCHAR(191) NOT NULL,
  "preparationId" VARCHAR(191) NOT NULL,
  "operationKey" VARCHAR(128) NOT NULL,
  "requestHash" CHAR(64) NOT NULL,
  "payloadHash" CHAR(64) NOT NULL,
  "payload" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "rental_exchange_inspection_consents_pkey" PRIMARY KEY ("tenantId","workspaceId","id"),
  CONSTRAINT "rental_exchange_consent_preparation_fk" FOREIGN KEY ("tenantId","workspaceId","preparationId")
    REFERENCES "rental_exchange_inspection_preparations" ("tenantId","workspaceId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_exchange_consent_order_fk" FOREIGN KEY ("tenantId","workspaceId","orderId")
    REFERENCES "rental_orders" ("tenantId","workspaceId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_exchange_consent_customer_fk" FOREIGN KEY ("tenantId","customerId")
    REFERENCES "customer_profiles" ("tenantId","id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE UNIQUE INDEX "rental_exchange_consent_original_key" ON "rental_exchange_inspection_consents"("tenantId","workspaceId","customerId","operationKey");

CREATE UNIQUE INDEX "rental_exchange_consent_preparation" ON "rental_exchange_inspection_consents"("tenantId","workspaceId","preparationId","customerId");

CREATE TABLE "rental_approved_exchange_executions" (
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "approvalId" VARCHAR(191) NOT NULL,
  "orderId" VARCHAR(191) NOT NULL,
  "changeId" VARCHAR(191) NOT NULL,
  "actorUserId" VARCHAR(191) NOT NULL,
  "operationKey" VARCHAR(128) NOT NULL,
  "preparationId" VARCHAR(191) NOT NULL,
  "consentId" VARCHAR(191) NOT NULL,
  "requestHash" CHAR(64) NOT NULL,
  "approvalHash" CHAR(64) NOT NULL,
  "request" JSONB NOT NULL,
  "payloadHash" CHAR(64) NOT NULL,
  "payload" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "rental_approved_exchange_executions_pkey" PRIMARY KEY ("tenantId","workspaceId","approvalId"),
  CONSTRAINT "rental_approved_exchange_order_fk" FOREIGN KEY ("tenantId","workspaceId","orderId")
    REFERENCES "rental_orders" ("tenantId","workspaceId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_approved_exchange_preparation_fk" FOREIGN KEY ("tenantId","workspaceId","preparationId")
    REFERENCES "rental_exchange_inspection_preparations" ("tenantId","workspaceId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_approved_exchange_consent_fk" FOREIGN KEY ("tenantId","workspaceId","consentId")
    REFERENCES "rental_exchange_inspection_consents" ("tenantId","workspaceId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_approved_exchange_approval_fk" FOREIGN KEY ("tenantId","approvalId")
    REFERENCES "enterprise_exchange_approvals" ("tenantId","id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE UNIQUE INDEX "rental_approved_exchange_original_key" ON "rental_approved_exchange_executions"("tenantId","workspaceId","actorUserId","operationKey");

CREATE UNIQUE INDEX "rental_approved_exchange_change" ON "rental_approved_exchange_executions"("tenantId","workspaceId","changeId");

CREATE UNIQUE INDEX "rental_approved_exchange_preparation" ON "rental_approved_exchange_executions"("tenantId","workspaceId","preparationId");

CREATE UNIQUE INDEX "rental_approved_exchange_consent" ON "rental_approved_exchange_executions"("tenantId","workspaceId","consentId");

-- From 20261128010000_rental_marketing_rules
CREATE TABLE "rental_marketing_plans" (
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "id" VARCHAR(191) NOT NULL,
  "categoryCode" VARCHAR(64) NOT NULL,
  "code" VARCHAR(191) NOT NULL,
  "status" VARCHAR(20) NOT NULL DEFAULT 'draft',
  "revision" INTEGER NOT NULL,
  "draft" JSONB NULL,
  "publishedVersion" VARCHAR(191) NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "rental_marketing_plans_pkey" PRIMARY KEY ("tenantId","workspaceId","id"),
  CONSTRAINT "rental_marketing_workspace_fk" FOREIGN KEY ("tenantId","workspaceId") REFERENCES "business_workspaces" ("tenantId","id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE UNIQUE INDEX "rental_marketing_plan_code" ON "rental_marketing_plans"("tenantId","workspaceId","code");

CREATE INDEX "rental_marketing_plan_status" ON "rental_marketing_plans"("tenantId","workspaceId","status");

CREATE TABLE "rental_marketing_plan_versions" (
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "planId" VARCHAR(191) NOT NULL,
  "version" VARCHAR(191) NOT NULL,
  "snapshot" JSONB NOT NULL,
  "publishedBy" VARCHAR(191) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "rental_marketing_plan_versions_pkey" PRIMARY KEY ("tenantId","workspaceId","planId","version"),
  CONSTRAINT "rental_marketing_version_plan_fk" FOREIGN KEY ("tenantId","workspaceId","planId") REFERENCES "rental_marketing_plans" ("tenantId","workspaceId","id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE TABLE "rental_marketing_plan_events" (
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "id" VARCHAR(191) NOT NULL,
  "planId" VARCHAR(191) NOT NULL,
  "revision" INTEGER NOT NULL,
  "action" VARCHAR(20) NOT NULL,
  "publishedVersion" VARCHAR(191) NULL,
  "actorUserId" VARCHAR(191) NOT NULL,
  "reason" VARCHAR(500) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "rental_marketing_plan_events_pkey" PRIMARY KEY ("tenantId","workspaceId","id"),
  CONSTRAINT "rental_marketing_event_plan_fk" FOREIGN KEY ("tenantId","workspaceId","planId") REFERENCES "rental_marketing_plans" ("tenantId","workspaceId","id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE UNIQUE INDEX "rental_marketing_event_revision" ON "rental_marketing_plan_events"("tenantId","workspaceId","planId","revision");

-- From 20261128020000_rental_marketing_pricing_policy
CREATE TABLE "rental_marketing_pricing_policies" (
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "policy" VARCHAR(32) NOT NULL,
  "revision" INTEGER NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "updatedBy" VARCHAR(191) NOT NULL,
  CONSTRAINT "rental_marketing_pricing_policies_pkey" PRIMARY KEY ("tenantId","workspaceId"),
  CONSTRAINT "rental_marketing_policy_workspace_fk" FOREIGN KEY ("tenantId","workspaceId") REFERENCES "business_workspaces" ("tenantId","id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE TABLE "rental_marketing_pricing_policy_events" (
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "revision" INTEGER NOT NULL,
  "previousPolicy" VARCHAR(32) NOT NULL,
  "policy" VARCHAR(32) NOT NULL,
  "operationId" VARCHAR(128) NOT NULL,
  "actorUserId" VARCHAR(191) NOT NULL,
  "reason" VARCHAR(500) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "rental_marketing_pricing_policy_events_pkey" PRIMARY KEY ("tenantId","workspaceId","revision"),
  CONSTRAINT "rental_marketing_policy_event_fk" FOREIGN KEY ("tenantId","workspaceId") REFERENCES "rental_marketing_pricing_policies" ("tenantId","workspaceId") ON DELETE RESTRICT ON UPDATE RESTRICT
);

-- From 20261128030000_rental_asset_controls
CREATE TABLE "rental_asset_control_types" (
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "code" VARCHAR(191) NOT NULL,
  "revision" INTEGER NOT NULL,
  "body" JSONB NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "rental_asset_control_types_pkey" PRIMARY KEY ("workspaceId", "code"),
  CONSTRAINT "rental_asset_control_types_workspace_fkey" FOREIGN KEY ("workspaceId") REFERENCES "business_workspaces" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_asset_control_types_revision_check" CHECK ("revision" >= 1)
);

CREATE TABLE "rental_asset_controls" (
  "id" VARCHAR(191) NOT NULL,
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "assetId" VARCHAR(191) NOT NULL,
  "status" VARCHAR(32) NOT NULL,
  "startAt" TIMESTAMP(3) NOT NULL,
  "endedAt" TIMESTAMP(3) NULL,
  "blocksRental" BOOLEAN NOT NULL,
  "workOrderId" VARCHAR(191) NULL,
  "revision" INTEGER NOT NULL,
  "body" JSONB NOT NULL,
  "conflicts" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "rental_asset_controls_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "rental_asset_controls_workspace_fkey" FOREIGN KEY ("workspaceId") REFERENCES "business_workspaces" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_asset_controls_asset_fkey" FOREIGN KEY ("assetId") REFERENCES "rental_assets" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_asset_controls_revision_check" CHECK ("revision" >= 1),
  CONSTRAINT "rental_asset_controls_status_check" CHECK ("status" IN ('active','cancelled','released'))
);

CREATE UNIQUE INDEX "rental_asset_controls_work_order_key" ON "rental_asset_controls"("workOrderId");

CREATE INDEX "rental_asset_controls_scope_asset_status_idx" ON "rental_asset_controls"("tenantId", "workspaceId", "assetId", "status", "startAt");

CREATE TABLE "rental_asset_control_events" (
  "id" VARCHAR(191) NOT NULL,
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "objectId" VARCHAR(255) NOT NULL,
  "revision" INTEGER NOT NULL,
  "body" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "rental_asset_control_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "rental_asset_control_events_workspace_fkey" FOREIGN KEY ("workspaceId") REFERENCES "business_workspaces" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE UNIQUE INDEX "rental_asset_control_events_revision_key" ON "rental_asset_control_events"("workspaceId", "objectId", "revision");

-- From 20261129010000_rental_asset_transfers
CREATE TABLE "rental_asset_transfers" (
  "id" VARCHAR(191) NOT NULL,
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "assetId" VARCHAR(191) NOT NULL,
  "activeAssetId" VARCHAR(191) NULL,
  "status" VARCHAR(32) NOT NULL,
  "revision" INTEGER NOT NULL,
  "dispatchedAt" TIMESTAMP(3) NOT NULL,
  "endedAt" TIMESTAMP(3) NULL,
  "body" JSONB NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "rental_asset_transfers_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "rental_asset_transfers_workspace_fkey" FOREIGN KEY ("workspaceId") REFERENCES "business_workspaces" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_asset_transfers_asset_fkey" FOREIGN KEY ("assetId") REFERENCES "rental_assets" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_asset_transfers_active_fkey" FOREIGN KEY ("activeAssetId") REFERENCES "rental_assets" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_asset_transfers_revision_check" CHECK ("revision" >= 1),
  CONSTRAINT "rental_asset_transfers_status_check" CHECK ("status" IN ('in_transit','received','returned')),
  CONSTRAINT "rental_asset_transfers_active_check" CHECK (("status"='in_transit' AND "activeAssetId" IS NOT NULL AND "activeAssetId"="assetId" AND "endedAt" IS NULL)
    OR ("status" IN ('received','returned') AND "activeAssetId" IS NULL AND "endedAt" IS NOT NULL AND "endedAt">="dispatchedAt"))
);

CREATE UNIQUE INDEX "rental_asset_transfers_active_key" ON "rental_asset_transfers"("activeAssetId");

CREATE INDEX "rental_asset_transfers_scope_asset_idx" ON "rental_asset_transfers"("tenantId", "workspaceId", "assetId", "status");

CREATE TABLE "rental_asset_transfer_events" (
  "id" VARCHAR(191) NOT NULL,
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "transferId" VARCHAR(191) NOT NULL,
  "revision" INTEGER NOT NULL,
  "body" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "rental_asset_transfer_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "rental_asset_transfer_events_workspace_fkey" FOREIGN KEY ("workspaceId") REFERENCES "business_workspaces" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_asset_transfer_events_transfer_fkey" FOREIGN KEY ("transferId") REFERENCES "rental_asset_transfers" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE UNIQUE INDEX "rental_asset_transfer_events_revision_key" ON "rental_asset_transfer_events"("transferId", "revision");

-- From 20261129020000_rental_asset_operating_profiles
CREATE TABLE "rental_asset_operating_profiles" (
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "assetId" VARCHAR(191) NOT NULL,
  "revision" INTEGER NOT NULL,
  "body" JSONB NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "rental_asset_operating_profiles_pkey" PRIMARY KEY ("assetId"),
  CONSTRAINT "rental_asset_profile_workspace_fk" FOREIGN KEY ("workspaceId") REFERENCES "business_workspaces" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_asset_profile_asset_fk" FOREIGN KEY ("assetId") REFERENCES "rental_assets" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_asset_profile_revision_ck" CHECK ("revision" >= 1)
);

CREATE INDEX "rental_asset_profile_scope_idx" ON "rental_asset_operating_profiles"("tenantId", "workspaceId");

CREATE TABLE "rental_asset_operating_profile_events" (
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "assetId" VARCHAR(191) NOT NULL,
  "revision" INTEGER NOT NULL,
  "body" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "rental_asset_operating_profile_events_pkey" PRIMARY KEY ("assetId", "revision"),
  CONSTRAINT "rental_asset_profile_event_workspace_fk" FOREIGN KEY ("workspaceId") REFERENCES "business_workspaces" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_asset_profile_event_asset_fk" FOREIGN KEY ("assetId") REFERENCES "rental_asset_operating_profiles" ("assetId") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_asset_profile_event_revision_ck" CHECK ("revision" >= 1)
);

CREATE INDEX "rental_asset_profile_event_scope_idx" ON "rental_asset_operating_profile_events"("tenantId", "workspaceId");

-- From 20261129030000_rental_asset_acquisitions
CREATE TABLE "rental_asset_acquisitions" (
  "id" VARCHAR(191) NOT NULL,
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "revision" INTEGER NOT NULL,
  "status" VARCHAR(24) NOT NULL,
  "createdBy" VARCHAR(191) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "rental_asset_acquisitions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "rental_acquisition_workspace_fk" FOREIGN KEY ("tenantId","workspaceId") REFERENCES "business_workspaces" ("tenantId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_acquisition_revision_ck" CHECK ("revision" >= 1),
  CONSTRAINT "rental_acquisition_status_ck" CHECK ("status" IN ('draft','pending_review','confirmed','cancelled'))
);

CREATE UNIQUE INDEX "rental_acquisition_scope_key" ON "rental_asset_acquisitions"("tenantId","workspaceId","id");

CREATE INDEX "rental_acquisition_list_idx" ON "rental_asset_acquisitions"("tenantId","workspaceId","createdAt","id");

CREATE TABLE "rental_asset_acquisition_lines" (
  "acquisitionId" VARCHAR(191) NOT NULL,
  "lineId" VARCHAR(191) NOT NULL,
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "itemGroupId" VARCHAR(191) NOT NULL,
  "locationId" VARCHAR(191) NOT NULL,
  CONSTRAINT "rental_asset_acquisition_lines_pkey" PRIMARY KEY ("acquisitionId","lineId"),
  CONSTRAINT "rental_acquisition_line_document_fk" FOREIGN KEY ("tenantId","workspaceId","acquisitionId") REFERENCES "rental_asset_acquisitions" ("tenantId","workspaceId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_acquisition_line_group_fk" FOREIGN KEY ("itemGroupId") REFERENCES "rental_item_groups" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_acquisition_line_location_fk" FOREIGN KEY ("locationId") REFERENCES "rental_fulfillment_locations" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE INDEX "rental_acquisition_line_scope_idx" ON "rental_asset_acquisition_lines"("tenantId","workspaceId","locationId");

CREATE TABLE "rental_asset_acquisition_claims" (
  "id" VARCHAR(191) NOT NULL,
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "acquisitionId" VARCHAR(191) NOT NULL,
  "lineId" VARCHAR(191) NOT NULL,
  "sourceType" VARCHAR(24) NOT NULL,
  "sourceId" VARCHAR(191) NOT NULL,
  "quantity" INTEGER NOT NULL,
  "status" VARCHAR(16) NOT NULL,
  CONSTRAINT "rental_asset_acquisition_claims_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "rental_acquisition_claim_document_fk" FOREIGN KEY ("tenantId","workspaceId","acquisitionId") REFERENCES "rental_asset_acquisitions" ("tenantId","workspaceId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_acquisition_claim_quantity_ck" CHECK ("quantity" > 0),
  CONSTRAINT "rental_acquisition_claim_status_ck" CHECK ("status" IN ('active','voided')),
  CONSTRAINT "rental_acquisition_claim_type_ck" CHECK ("sourceType" IN ('asset_onboarding','stock_receive'))
);

CREATE INDEX "rental_acquisition_claim_source_idx" ON "rental_asset_acquisition_claims"("tenantId","workspaceId","sourceType","sourceId","status");

CREATE INDEX "rental_acquisition_claim_document_idx" ON "rental_asset_acquisition_claims"("tenantId","workspaceId","acquisitionId");

CREATE TABLE "rental_asset_acquisition_events" (
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "acquisitionId" VARCHAR(191) NOT NULL,
  "revision" INTEGER NOT NULL,
  "body" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "rental_asset_acquisition_events_pkey" PRIMARY KEY ("acquisitionId","revision"),
  CONSTRAINT "rental_acquisition_event_document_fk" FOREIGN KEY ("tenantId","workspaceId","acquisitionId") REFERENCES "rental_asset_acquisitions" ("tenantId","workspaceId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_acquisition_event_revision_ck" CHECK ("revision" >= 1)
);

-- From 20261201010000_rental_operating_lots
CREATE TABLE "rental_operating_lot_roots" (
  "id" VARCHAR(191) NOT NULL,
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "acquisitionId" VARCHAR(191) NOT NULL,
  "claimId" VARCHAR(191) NOT NULL,
  "quantity" INTEGER NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "rental_operating_lot_roots_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "rental_lot_root_document_fk" FOREIGN KEY ("tenantId","workspaceId","acquisitionId") REFERENCES "rental_asset_acquisitions" ("tenantId","workspaceId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_lot_root_claim_fk" FOREIGN KEY ("claimId") REFERENCES "rental_asset_acquisition_claims" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_lot_root_quantity_ck" CHECK ("quantity" > 0 AND "quantity" <= 10000000)
);

CREATE UNIQUE INDEX "rental_lot_root_scope_key" ON "rental_operating_lot_roots"("tenantId","workspaceId","id");

CREATE INDEX "rental_lot_root_claim_idx" ON "rental_operating_lot_roots"("tenantId","workspaceId","acquisitionId","claimId");

CREATE TABLE "rental_operating_lots" (
  "id" VARCHAR(191) NOT NULL,
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "itemGroupId" VARCHAR(191) NOT NULL,
  "locationId" VARCHAR(191) NOT NULL,
  "revision" INTEGER NOT NULL,
  "quantity" INTEGER NOT NULL,
  "effectiveFrom" TIMESTAMP(3) NOT NULL,
  "effectiveTo" TIMESTAMP(3) NULL,
  "createdBy" VARCHAR(191) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "rental_operating_lots_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "rental_lot_workspace_fk" FOREIGN KEY ("tenantId","workspaceId") REFERENCES "business_workspaces" ("tenantId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_lot_group_fk" FOREIGN KEY ("itemGroupId") REFERENCES "rental_item_groups" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_lot_location_fk" FOREIGN KEY ("locationId") REFERENCES "rental_fulfillment_locations" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_lot_revision_ck" CHECK ("revision" IN (1,2)),
  CONSTRAINT "rental_lot_quantity_ck" CHECK ("quantity" > 0 AND "quantity" <= 10000000),
  CONSTRAINT "rental_lot_interval_ck" CHECK ("effectiveTo" IS NULL OR "effectiveTo" >= "effectiveFrom")
);

CREATE UNIQUE INDEX "rental_lot_scope_key" ON "rental_operating_lots"("tenantId","workspaceId","id");

CREATE INDEX "rental_lot_location_list_idx" ON "rental_operating_lots"("tenantId","workspaceId","locationId","id");

CREATE INDEX "rental_lot_creator_list_idx" ON "rental_operating_lots"("tenantId","workspaceId","createdBy","id");

CREATE TABLE "rental_operating_lot_portions" (
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "lotId" VARCHAR(191) NOT NULL,
  "rootId" VARCHAR(191) NOT NULL,
  "quantity" INTEGER NOT NULL,
  CONSTRAINT "rental_operating_lot_portions_pkey" PRIMARY KEY ("lotId","rootId"),
  CONSTRAINT "rental_lot_portion_lot_fk" FOREIGN KEY ("tenantId","workspaceId","lotId") REFERENCES "rental_operating_lots" ("tenantId","workspaceId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_lot_portion_root_fk" FOREIGN KEY ("tenantId","workspaceId","rootId") REFERENCES "rental_operating_lot_roots" ("tenantId","workspaceId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_lot_portion_quantity_ck" CHECK ("quantity" > 0 AND "quantity" <= 10000000)
);

CREATE INDEX "rental_lot_portion_root_idx" ON "rental_operating_lot_portions"("tenantId","workspaceId","rootId");

CREATE TABLE "rental_operating_lot_events" (
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "lotId" VARCHAR(191) NOT NULL,
  "revision" INTEGER NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "rental_operating_lot_events_pkey" PRIMARY KEY ("lotId","revision"),
  CONSTRAINT "rental_lot_event_lot_fk" FOREIGN KEY ("tenantId","workspaceId","lotId") REFERENCES "rental_operating_lots" ("tenantId","workspaceId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_lot_event_revision_ck" CHECK ("revision" IN (1,2))
);

-- From 20261201020000_rental_fixed_compositions
CREATE TABLE "rental_fixed_compositions" (
  "id" VARCHAR(191) NOT NULL,
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "revision" INTEGER NOT NULL,
  "status" VARCHAR(16) NOT NULL,
  "createdBy" VARCHAR(191) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "rental_fixed_compositions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "rental_composition_workspace_fk" FOREIGN KEY ("tenantId","workspaceId") REFERENCES "business_workspaces" ("tenantId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_composition_revision_ck" CHECK ("revision" BETWEEN 1 AND 200),
  CONSTRAINT "rental_composition_status_ck" CHECK ("status" IN ('active','closed'))
);

CREATE UNIQUE INDEX "rental_composition_scope_key" ON "rental_fixed_compositions"("tenantId","workspaceId","id");

CREATE INDEX "rental_composition_creator_idx" ON "rental_fixed_compositions"("tenantId","workspaceId","createdBy","id");

CREATE TABLE "rental_fixed_composition_members" (
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "compositionId" VARCHAR(191) NOT NULL,
  "revision" INTEGER NOT NULL,
  "kind" VARCHAR(8) NOT NULL,
  "memberId" VARCHAR(191) NOT NULL,
  "locationId" VARCHAR(191) NOT NULL,
  "quantity" INTEGER NOT NULL,
  "effectiveFrom" TIMESTAMP(3) NOT NULL,
  "effectiveTo" TIMESTAMP(3) NULL,
  CONSTRAINT "rental_fixed_composition_members_pkey" PRIMARY KEY ("compositionId","revision","kind","memberId"),
  CONSTRAINT "rental_composition_member_document_fk" FOREIGN KEY ("tenantId","workspaceId","compositionId") REFERENCES "rental_fixed_compositions" ("tenantId","workspaceId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_composition_member_kind_ck" CHECK ("kind" IN ('asset','lot')),
  CONSTRAINT "rental_composition_member_revision_ck" CHECK ("revision" BETWEEN 1 AND 199),
  CONSTRAINT "rental_composition_member_quantity_ck" CHECK ("quantity" > 0 AND "quantity" <= 10000000 AND ("kind" <> 'asset' OR "quantity" = 1)),
  CONSTRAINT "rental_composition_member_interval_ck" CHECK ("effectiveTo" IS NULL OR "effectiveTo" >= "effectiveFrom")
);

CREATE INDEX "rental_composition_member_scope_idx" ON "rental_fixed_composition_members"("tenantId","workspaceId","kind","memberId","effectiveTo");

CREATE INDEX "rental_composition_member_document_idx" ON "rental_fixed_composition_members"("tenantId","workspaceId","compositionId");

CREATE TABLE "rental_fixed_composition_events" (
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "compositionId" VARCHAR(191) NOT NULL,
  "revision" INTEGER NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "rental_fixed_composition_events_pkey" PRIMARY KEY ("compositionId","revision"),
  CONSTRAINT "rental_composition_event_document_fk" FOREIGN KEY ("tenantId","workspaceId","compositionId") REFERENCES "rental_fixed_compositions" ("tenantId","workspaceId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rental_composition_event_revision_ck" CHECK ("revision" BETWEEN 1 AND 200)
);

-- From 20261202010000_rental_receipt_costs
CREATE TABLE "rental_receipt_costs" (
  "id" VARCHAR(191) NOT NULL,
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "acquisitionId" VARCHAR(191) NOT NULL,
  "revision" INTEGER NOT NULL,
  "status" VARCHAR(16) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "rental_receipt_costs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "receipt_cost_claim_fk" FOREIGN KEY ("id") REFERENCES "rental_asset_acquisition_claims" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "receipt_cost_document_fk" FOREIGN KEY ("tenantId","workspaceId","acquisitionId") REFERENCES "rental_asset_acquisitions" ("tenantId","workspaceId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "receipt_cost_revision_ck" CHECK ("revision" > 0),
  CONSTRAINT "receipt_cost_status_ck" CHECK ("status" IN ('draft','pending_review','confirmed'))
);

CREATE UNIQUE INDEX "receipt_cost_scope_key" ON "rental_receipt_costs"("tenantId","workspaceId","id");

CREATE INDEX "receipt_cost_document_idx" ON "rental_receipt_costs"("tenantId","workspaceId","acquisitionId");

CREATE TABLE "rental_receipt_cost_events" (
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "id" VARCHAR(191) NOT NULL,
  "revision" INTEGER NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "rental_receipt_cost_events_pkey" PRIMARY KEY ("id","revision"),
  CONSTRAINT "receipt_cost_event_record_fk" FOREIGN KEY ("tenantId","workspaceId","id") REFERENCES "rental_receipt_costs" ("tenantId","workspaceId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "receipt_cost_event_revision_ck" CHECK ("revision" > 0)
);

-- From 20261202020000_rental_work_order_costs
CREATE TABLE "rental_work_order_costs" (
  "id" VARCHAR(191) NOT NULL,
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "revision" INTEGER NOT NULL,
  "status" VARCHAR(16) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "rental_work_order_costs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "work_cost_order_fk" FOREIGN KEY ("id") REFERENCES "rental_work_orders" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "work_cost_revision_ck" CHECK ("revision" > 0),
  CONSTRAINT "work_cost_status_ck" CHECK ("status" IN ('draft','pending_review','confirmed'))
);

CREATE UNIQUE INDEX "work_cost_scope_key" ON "rental_work_order_costs"("tenantId","workspaceId","id");

CREATE TABLE "rental_work_order_cost_events" (
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "id" VARCHAR(191) NOT NULL,
  "revision" INTEGER NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "rental_work_order_cost_events_pkey" PRIMARY KEY ("id","revision"),
  CONSTRAINT "work_cost_event_record_fk" FOREIGN KEY ("tenantId","workspaceId","id") REFERENCES "rental_work_order_costs" ("tenantId","workspaceId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "work_cost_event_revision_ck" CHECK ("revision" > 0)
);

CREATE TABLE "rental_work_order_cost_sources" (
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "sourceHash" CHAR(64) NOT NULL,
  "workOrderId" VARCHAR(191) NOT NULL,
  CONSTRAINT "rental_work_order_cost_sources_pkey" PRIMARY KEY ("tenantId","workspaceId","sourceHash"),
  CONSTRAINT "work_cost_source_record_fk" FOREIGN KEY ("tenantId","workspaceId","workOrderId")
    REFERENCES "rental_work_order_costs" ("tenantId","workspaceId","id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

-- From 20261203010000_rental_confirmed_rent
CREATE TABLE "rental_confirmed_rent" (
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "orderId" VARCHAR(191) NOT NULL,
  "quoteLine" INTEGER NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "rental_confirmed_rent_pkey" PRIMARY KEY ("tenantId","workspaceId","orderId","quoteLine"),
  CONSTRAINT "confirmed_rent_order_fk" FOREIGN KEY ("tenantId","workspaceId","orderId")
    REFERENCES "rental_orders" ("tenantId","workspaceId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "confirmed_rent_quote_line_ck" CHECK ("quoteLine" BETWEEN 1 AND 200)
);

-- From 20261203020000_rental_rent_cash_reconciliation
CREATE TABLE "rental_rent_cash_reconciliation" (
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "orderId" VARCHAR(191) NOT NULL,
  "sequence" INTEGER NOT NULL,
  "entryId" CHAR(36) NOT NULL,
  "quoteLine" INTEGER NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "rental_rent_cash_reconciliation_pkey" PRIMARY KEY ("tenantId","workspaceId","orderId","sequence"),
  CONSTRAINT "rent_cash_confirmed_line_fk" FOREIGN KEY ("tenantId","workspaceId","orderId","quoteLine")
    REFERENCES "rental_confirmed_rent" ("tenantId","workspaceId","orderId","quoteLine") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "rent_cash_entry_sequence_ck" CHECK ("sequence" BETWEEN 1 AND 400)
);

CREATE UNIQUE INDEX "rent_cash_entry_scope_key" ON "rental_rent_cash_reconciliation"("tenantId","workspaceId","orderId","entryId");

-- From 20261203030000_rental_exchange_rent_attributions
CREATE UNIQUE INDEX "exchange_rent_scope_ref_uq" ON "rental_order_changes"("tenantId","workspaceId","orderId","id");

CREATE TABLE "rental_exchange_rent_attributions" (
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "orderId" VARCHAR(191) NOT NULL,
  "exchangeId" VARCHAR(191) NOT NULL,
  "quoteLine" INTEGER NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "rental_exchange_rent_attributions_pkey" PRIMARY KEY ("tenantId","workspaceId","orderId","exchangeId"),
  CONSTRAINT "exchange_rent_base_fk" FOREIGN KEY ("tenantId","workspaceId","orderId","quoteLine")
    REFERENCES "rental_confirmed_rent" ("tenantId","workspaceId","orderId","quoteLine") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "exchange_rent_change_fk" FOREIGN KEY ("tenantId","workspaceId","orderId","exchangeId")
    REFERENCES "rental_order_changes" ("tenantId","workspaceId","orderId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "exchange_rent_line_ck" CHECK ("quoteLine" BETWEEN 1 AND 200)
);

CREATE INDEX "exchange_rent_base_ix" ON "rental_exchange_rent_attributions"("tenantId","workspaceId","orderId","quoteLine");

-- From 20261203040000_rental_extension_rent_attributions
CREATE UNIQUE INDEX "extension_rent_scope_ref_uq" ON "rental_order_extensions"("tenantId","workspaceId","orderId","id");

CREATE TABLE "rental_extension_rent_attributions" (
  "tenantId" VARCHAR(191) NOT NULL,
  "workspaceId" VARCHAR(191) NOT NULL,
  "orderId" VARCHAR(191) NOT NULL,
  "extensionId" VARCHAR(191) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "rental_extension_rent_attributions_pkey" PRIMARY KEY ("tenantId","workspaceId","orderId","extensionId"),
  CONSTRAINT "extension_rent_order_fk" FOREIGN KEY ("tenantId","workspaceId","orderId")
    REFERENCES "rental_orders" ("tenantId","workspaceId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "extension_rent_source_fk" FOREIGN KEY ("tenantId","workspaceId","orderId","extensionId")
    REFERENCES "rental_order_extensions" ("tenantId","workspaceId","orderId","id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

-- PG-17 Requirement #16: Explicit B-Tree indexes covering all Foreign Key child columns
CREATE INDEX "business_workspaces_categoryCode_categoryVersionId_fk_idx" ON "business_workspaces"("categoryCode", "categoryVersionId");
CREATE INDEX "workspace_members_tenantId_workspaceId_fk_idx" ON "workspace_members"("tenantId", "workspaceId");
CREATE INDEX "customer_approved_profile_operations_b091b4f167_fk_idx" ON "customer_approved_profile_operations"("tenantId", "workspaceId", "customerId", "changeId", "changeHash");
CREATE INDEX "client_channel_workspaces_profileId_fk_idx" ON "client_channel_workspaces"("profileId");
CREATE INDEX "client_wechat_identities_channelId_fk_idx" ON "client_wechat_identities"("channelId");
CREATE INDEX "client_order_delivery_snapshots_tenantId_workspaceId_fk_idx" ON "client_order_delivery_snapshots"("tenantId", "workspaceId");
CREATE INDEX "client_auth_sessions_tenantId_wechatIdentityId_fk_idx" ON "client_auth_sessions"("tenantId", "wechatIdentityId");
CREATE INDEX "enterprise_corporate_status_recipients_e3ef247d8d_fk_idx" ON "enterprise_corporate_status_recipients"("tenantId", "corporateCustomerId");
CREATE INDEX "enterprise_corporate_status_recipients_ed910d2bd5_fk_idx" ON "enterprise_corporate_status_recipients"("tenantId", "historyId", "corporateCustomerId");
CREATE INDEX "enterprise_corporate_status_recipients_52f17faf83_fk_idx" ON "enterprise_corporate_status_recipients"("tenantId", "corporateCustomerId", "membershipId", "recipientCustomerId");
CREATE INDEX "enterprise_booking_approvals_bfcaad979e_fk_idx" ON "enterprise_booking_approvals"("tenantId", "applicantCustomerId");
CREATE INDEX "enterprise_booking_approvals_tenantId_workspaceId_fk_idx" ON "enterprise_booking_approvals"("tenantId", "workspaceId");
CREATE INDEX "enterprise_extension_approvals_376794b81b_fk_idx" ON "enterprise_extension_approvals"("tenantId", "workspaceId", "orderId");
CREATE INDEX "enterprise_rental_handoff_requests_477926b906_fk_idx" ON "enterprise_rental_handoff_requests"("tenantId", "workspaceId", "orderId");
CREATE INDEX "customer_membership_plan_versions_tenantId_planId_fk_idx" ON "customer_membership_plan_versions"("tenantId", "planId");
CREATE INDEX "customer_membership_plan_assignments_tenantId_planId_fk_idx" ON "customer_membership_plan_assignments"("tenantId", "planId");
CREATE INDEX "customer_membership_plan_assignments_0c84da671e_fk_idx" ON "customer_membership_plan_assignments"("tenantId", "planVersionId");
CREATE INDEX "rental_category_definitions_code_recommendedVersionId_fk_idx" ON "rental_category_definitions"("code", "recommendedVersionId");
CREATE INDEX "rental_category_adoption_preparations_targetVersionId_fk_idx" ON "rental_category_adoption_preparations"("targetVersionId");
CREATE INDEX "rental_category_preparation_batches_1db6df06bb_fk_idx" ON "rental_category_preparation_batches"("tenantId", "workspaceId", "preparationId");
CREATE INDEX "workspace_capability_instances_tenantId_workspaceId_fk_idx" ON "workspace_capability_instances"("tenantId", "workspaceId");
CREATE INDEX "workspace_capability_audits_tenantId_workspaceId_fk_idx" ON "workspace_capability_audits"("tenantId", "workspaceId");
CREATE INDEX "capability_hook_audits_tenantId_workspaceId_fk_idx" ON "capability_hook_audits"("tenantId", "workspaceId");
CREATE INDEX "rental_coupon_templates_tenantId_workspaceId_fk_idx" ON "rental_coupon_templates"("tenantId", "workspaceId");
CREATE INDEX "rental_fulfillment_locations_tenantId_organizationId_fk_idx" ON "rental_fulfillment_locations"("tenantId", "organizationId");
CREATE INDEX "rental_item_groups_tenantId_workspaceId_fk_idx" ON "rental_item_groups"("tenantId", "workspaceId");
CREATE INDEX "rental_item_groups_categoryCode_fk_idx" ON "rental_item_groups"("categoryCode");
CREATE INDEX "rental_pricing_groups_categoryCode_fk_idx" ON "rental_pricing_groups"("categoryCode");
CREATE INDEX "rental_assets_tenantId_workspaceId_fk_idx" ON "rental_assets"("tenantId", "workspaceId");
CREATE INDEX "rental_assets_itemGroupId_fk_idx" ON "rental_assets"("itemGroupId");
CREATE INDEX "rental_assets_locationId_fk_idx" ON "rental_assets"("locationId");
CREATE INDEX "rental_asset_status_history_assetId_fk_idx" ON "rental_asset_status_history"("assetId");
CREATE INDEX "rental_stock_balances_tenantId_workspaceId_fk_idx" ON "rental_stock_balances"("tenantId", "workspaceId");
CREATE INDEX "rental_stock_balances_itemGroupId_fk_idx" ON "rental_stock_balances"("itemGroupId");
CREATE INDEX "rental_stock_balances_locationId_fk_idx" ON "rental_stock_balances"("locationId");
CREATE INDEX "rental_stock_ledger_entries_itemGroupId_fk_idx" ON "rental_stock_ledger_entries"("itemGroupId");
CREATE INDEX "rental_stock_ledger_entries_locationId_fk_idx" ON "rental_stock_ledger_entries"("locationId");
CREATE INDEX "rental_stock_dispositions_inspectionId_fk_idx" ON "rental_stock_dispositions"("inspectionId");
CREATE INDEX "rental_work_orders_dispositionId_fk_idx" ON "rental_work_orders"("dispositionId");
CREATE INDEX "rental_orders_categoryCode_categoryVersionId_fk_idx" ON "rental_orders"("categoryCode", "categoryVersionId");
CREATE INDEX "rental_orders_fulfillmentLocationId_fk_idx" ON "rental_orders"("fulfillmentLocationId");
CREATE INDEX "rental_payment_intents_orderId_fk_idx" ON "rental_payment_intents"("orderId");
CREATE INDEX "rental_order_lines_itemGroupId_fk_idx" ON "rental_order_lines"("itemGroupId");
CREATE INDEX "rental_reservations_tenantId_workspaceId_fk_idx" ON "rental_reservations"("tenantId", "workspaceId");
CREATE INDEX "rental_reservations_orderLineId_fk_idx" ON "rental_reservations"("orderLineId");
CREATE INDEX "rental_reservations_itemGroupId_fk_idx" ON "rental_reservations"("itemGroupId");
CREATE INDEX "rental_reservations_locationId_fk_idx" ON "rental_reservations"("locationId");
CREATE INDEX "rental_allocations_orderLineId_fk_idx" ON "rental_allocations"("orderLineId");
CREATE INDEX "rental_inspection_templates_tenantId_workspaceId_fk_idx" ON "rental_inspection_templates"("tenantId", "workspaceId");
CREATE INDEX "rental_inspection_templates_categoryCode_fk_idx" ON "rental_inspection_templates"("categoryCode");
CREATE INDEX "rental_inspection_records_orderId_fk_idx" ON "rental_inspection_records"("orderId");
CREATE INDEX "rental_inspection_records_templateId_fk_idx" ON "rental_inspection_records"("templateId");
CREATE INDEX "rental_fulfillment_operators_tenantId_workspaceId_fk_idx" ON "rental_fulfillment_operators"("tenantId", "workspaceId");
CREATE INDEX "rental_tenant_business_settings_categoryCode_fk_idx" ON "rental_tenant_business_settings"("categoryCode");
CREATE INDEX "rental_pricing_plans_tenantId_workspaceId_fk_idx" ON "rental_pricing_plans"("tenantId", "workspaceId");
CREATE INDEX "rental_pricing_plans_categoryCode_fk_idx" ON "rental_pricing_plans"("categoryCode");
CREATE INDEX "rental_price_versions_tenantId_fk_idx" ON "rental_price_versions"("tenantId");
CREATE INDEX "rental_price_versions_tenantId_workspaceId_fk_idx" ON "rental_price_versions"("tenantId", "workspaceId");
CREATE INDEX "rental_price_adjustment_plans_tenantId_fk_idx" ON "rental_price_adjustment_plans"("tenantId");
CREATE INDEX "rental_price_adjustment_plans_tenantId_workspaceId_fk_idx" ON "rental_price_adjustment_plans"("tenantId", "workspaceId");
CREATE INDEX "rental_discount_plans_tenantId_workspaceId_fk_idx" ON "rental_discount_plans"("tenantId", "workspaceId");
CREATE INDEX "rental_discount_plans_categoryCode_fk_idx" ON "rental_discount_plans"("categoryCode");
CREATE INDEX "rental_service_capacities_cf89c151c2_fk_idx" ON "rental_service_capacities"("tenantId", "workspaceId", "locationId");
CREATE INDEX "rental_service_reservations_tenantId_workspaceId_fk_idx" ON "rental_service_reservations"("tenantId", "workspaceId");
CREATE INDEX "rental_service_reservations_5cffbf4a40_fk_idx" ON "rental_service_reservations"("tenantId", "workspaceId", "capacityId");
CREATE INDEX "rental_service_reservations_e388d2b5a7_fk_idx" ON "rental_service_reservations"("tenantId", "workspaceId", "serviceId");
CREATE INDEX "rental_service_reservations_tenantId_workspaceId_orderId_fk_idx" ON "rental_service_reservations"("tenantId", "workspaceId", "orderId");
CREATE INDEX "rental_value_added_services_categoryCode_fk_idx" ON "rental_value_added_services"("categoryCode");
CREATE INDEX "rental_rule_versions_tenantId_workspaceId_fk_idx" ON "rental_rule_versions"("tenantId", "workspaceId");
CREATE INDEX "rental_rule_versions_categoryCode_fk_idx" ON "rental_rule_versions"("categoryCode");
CREATE INDEX "rental_business_calendars_tenantId_workspaceId_fk_idx" ON "rental_business_calendars"("tenantId", "workspaceId");
CREATE INDEX "rental_calendar_override_audits_tenantId_workspaceId_fk_idx" ON "rental_calendar_override_audits"("tenantId", "workspaceId");
CREATE INDEX "rental_notification_templates_tenantId_workspaceId_fk_idx" ON "rental_notification_templates"("tenantId", "workspaceId");
CREATE INDEX "rental_quotes_categoryCode_categoryVersionId_fk_idx" ON "rental_quotes"("categoryCode", "categoryVersionId");
CREATE INDEX "rental_customer_coupons_tenantId_workspaceId_fk_idx" ON "rental_customer_coupons"("tenantId", "workspaceId");
CREATE INDEX "rental_customer_coupons_templateId_fk_idx" ON "rental_customer_coupons"("templateId");
CREATE INDEX "rental_reward_ledger_entries_tenantId_workspaceId_fk_idx" ON "rental_reward_ledger_entries"("tenantId", "workspaceId");
CREATE INDEX "rental_benefit_accounts_tenantId_workspaceId_fk_idx" ON "rental_benefit_accounts"("tenantId", "workspaceId");
CREATE INDEX "rental_referrals_tenantId_workspaceId_fk_idx" ON "rental_referrals"("tenantId", "workspaceId");
CREATE INDEX "rental_order_idempotency_records_tenantId_workspaceId_fk_idx" ON "rental_order_idempotency_records"("tenantId", "workspaceId");
CREATE INDEX "rental_order_idempotency_records_orderId_fk_idx" ON "rental_order_idempotency_records"("orderId");
CREATE INDEX "enterprise_exchange_approvals_0e389ec486_fk_idx" ON "enterprise_exchange_approvals"("tenantId", "workspaceId", "orderId");
CREATE INDEX "rental_exchange_inspection_consents_be114c1f8b_fk_idx" ON "rental_exchange_inspection_consents"("tenantId", "workspaceId", "orderId");
CREATE INDEX "rental_exchange_inspection_consents_tenantId_customerId_fk_idx" ON "rental_exchange_inspection_consents"("tenantId", "customerId");
CREATE INDEX "rental_approved_exchange_executions_dbc04f0fff_fk_idx" ON "rental_approved_exchange_executions"("tenantId", "workspaceId", "orderId");
CREATE INDEX "rental_approved_exchange_executions_tenantId_approvalId_fk_idx" ON "rental_approved_exchange_executions"("tenantId", "approvalId");
CREATE INDEX "rental_asset_controls_workspaceId_fk_idx" ON "rental_asset_controls"("workspaceId");
CREATE INDEX "rental_asset_controls_assetId_fk_idx" ON "rental_asset_controls"("assetId");
CREATE INDEX "rental_asset_transfers_workspaceId_fk_idx" ON "rental_asset_transfers"("workspaceId");
CREATE INDEX "rental_asset_transfers_assetId_fk_idx" ON "rental_asset_transfers"("assetId");
CREATE INDEX "rental_asset_transfer_events_workspaceId_fk_idx" ON "rental_asset_transfer_events"("workspaceId");
CREATE INDEX "rental_asset_operating_profiles_workspaceId_fk_idx" ON "rental_asset_operating_profiles"("workspaceId");
CREATE INDEX "rental_asset_operating_profile_events_workspaceId_fk_idx" ON "rental_asset_operating_profile_events"("workspaceId");
CREATE INDEX "rental_asset_acquisition_lines_98b592cdaf_fk_idx" ON "rental_asset_acquisition_lines"("tenantId", "workspaceId", "acquisitionId");
CREATE INDEX "rental_asset_acquisition_lines_itemGroupId_fk_idx" ON "rental_asset_acquisition_lines"("itemGroupId");
CREATE INDEX "rental_asset_acquisition_lines_locationId_fk_idx" ON "rental_asset_acquisition_lines"("locationId");
CREATE INDEX "rental_asset_acquisition_events_e75762a354_fk_idx" ON "rental_asset_acquisition_events"("tenantId", "workspaceId", "acquisitionId");
CREATE INDEX "rental_operating_lot_roots_claimId_fk_idx" ON "rental_operating_lot_roots"("claimId");
CREATE INDEX "rental_operating_lots_itemGroupId_fk_idx" ON "rental_operating_lots"("itemGroupId");
CREATE INDEX "rental_operating_lots_locationId_fk_idx" ON "rental_operating_lots"("locationId");
CREATE INDEX "rental_operating_lot_portions_tenantId_workspaceId_lotId_fk_idx" ON "rental_operating_lot_portions"("tenantId", "workspaceId", "lotId");
CREATE INDEX "rental_operating_lot_events_tenantId_workspaceId_lotId_fk_idx" ON "rental_operating_lot_events"("tenantId", "workspaceId", "lotId");
CREATE INDEX "rental_fixed_composition_events_16c0cb77f6_fk_idx" ON "rental_fixed_composition_events"("tenantId", "workspaceId", "compositionId");
CREATE INDEX "rental_receipt_cost_events_tenantId_workspaceId_id_fk_idx" ON "rental_receipt_cost_events"("tenantId", "workspaceId", "id");
CREATE INDEX "rental_work_order_cost_events_tenantId_workspaceId_id_fk_idx" ON "rental_work_order_cost_events"("tenantId", "workspaceId", "id");
CREATE INDEX "rental_work_order_cost_sources_ba793f09f9_fk_idx" ON "rental_work_order_cost_sources"("tenantId", "workspaceId", "workOrderId");
CREATE INDEX "rental_rent_cash_reconciliation_75434c32b8_fk_idx" ON "rental_rent_cash_reconciliation"("tenantId", "workspaceId", "orderId", "quoteLine");
