-- CreateEnum
CREATE TYPE "AiProviderProfileRole" AS ENUM ('default', 'reasoning', 'vision', 'embedding');

-- CreateEnum
CREATE TYPE "AiTaskExecutionResource" AS ENUM ('steps', 'calls', 'active_ms', 'output_bytes');

-- CreateEnum
CREATE TYPE "AiTaskExecutionChargeStatus" AS ENUM ('reserved', 'recorded', 'unknown');

-- CreateEnum
CREATE TYPE "AiClientTaskDispatchState" AS ENUM ('UNKNOWN');

-- CreateEnum
CREATE TYPE "AiTaskInputRequestStatus" AS ENUM ('pending', 'consumed');

-- CreateEnum
CREATE TYPE "AiScopeKind" AS ENUM ('platform', 'tenant', 'workspace');

-- CreateEnum
CREATE TYPE "AiAudience" AS ENUM ('operator', 'staff', 'client', 'automation');

-- CreateEnum
CREATE TYPE "AiActorKind" AS ENUM ('saas_admin', 'user', 'customer', 'automation');

-- CreateEnum
CREATE TYPE "AiTaskStatus" AS ENUM ('queued', 'running', 'waiting_input', 'waiting_confirmation', 'waiting_external', 'cancel_requested', 'succeeded', 'partially_succeeded', 'failed', 'cancelled');

-- CreateEnum
CREATE TYPE "AiStepStatus" AS ENUM ('pending', 'running', 'succeeded', 'failed', 'unknown', 'cancelled');

-- CreateEnum
CREATE TYPE "AiStepEffect" AS ENUM ('none', 'possible', 'committed');

-- CreateEnum
CREATE TYPE "AiProposalStatus" AS ENUM ('pending_confirmation', 'confirmed', 'superseded', 'cancelled', 'expired');

-- CreateEnum
CREATE TYPE "AiApprovalDecision" AS ENUM ('approved', 'rejected');

-- CreateEnum
CREATE TYPE "AiApprovalConsumptionStatus" AS ENUM ('reserved', 'committed', 'unknown', 'failed_no_effect');

-- CreateEnum
CREATE TYPE "AiTaskOriginalRequestStatus" AS ENUM ('stored', 'revoked');

-- CreateEnum
CREATE TYPE "AiApprovedOrderSnapshotKind" AS ENUM ('input', 'preview');

-- CreateTable
CREATE TABLE "ai_desktop_business_policies" (
    "tenantId" VARCHAR(36) NOT NULL,
    "workspaceId" VARCHAR(36) NOT NULL,
    "revision" INTEGER NOT NULL,
    "policyJson" JSONB NOT NULL,
    "updatedBy" VARCHAR(36) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_desktop_business_policies_pkey" PRIMARY KEY ("tenantId","workspaceId")
);

-- CreateTable
CREATE TABLE "ai_desktop_business_policy_operations" (
    "tenantId" VARCHAR(36) NOT NULL,
    "workspaceId" VARCHAR(36) NOT NULL,
    "operationKey" VARCHAR(128) NOT NULL,
    "actorId" VARCHAR(36) NOT NULL,
    "payloadHash" CHAR(64) NOT NULL,
    "resultJson" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_desktop_business_policy_operations_pkey" PRIMARY KEY ("tenantId","workspaceId","operationKey")
);

-- CreateTable
CREATE TABLE "ai_tenant_model_configurations" (
    "tenantId" VARCHAR(191) NOT NULL,
    "mode" VARCHAR(32) NOT NULL DEFAULT 'platform_managed',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "serviceEnabled" BOOLEAN,
    "settings" JSONB,
    "credentialsEncrypted" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_tenant_model_configurations_pkey" PRIMARY KEY ("tenantId")
);

-- CreateTable
CREATE TABLE "ai_model_configuration_operations" (
    "id" VARCHAR(36) NOT NULL,
    "scopeId" VARCHAR(36) NOT NULL,
    "scopeKind" "AiScopeKind" NOT NULL,
    "targetId" VARCHAR(191) NOT NULL,
    "operationKey" VARCHAR(128) NOT NULL,
    "actorId" VARCHAR(191) NOT NULL,
    "workspaceId" VARCHAR(191),
    "expectedRevision" INTEGER NOT NULL,
    "resultRevision" INTEGER NOT NULL,
    "commandHash" CHAR(64) NOT NULL,
    "result" JSONB NOT NULL,
    "resultHash" CHAR(64) NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_model_configuration_operations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_provider_profiles" (
    "id" VARCHAR(36) NOT NULL,
    "scopeId" VARCHAR(36) NOT NULL,
    "scopeKind" "AiScopeKind" NOT NULL,
    "profileKey" VARCHAR(64) NOT NULL,
    "role" "AiProviderProfileRole" NOT NULL DEFAULT 'default',
    "serviceMode" VARCHAR(32) NOT NULL DEFAULT 'tenant_managed',
    "protocol" VARCHAR(64) NOT NULL,
    "provider" VARCHAR(128) NOT NULL,
    "model" VARCHAR(256) NOT NULL,
    "credentialRef" VARCHAR(191) NOT NULL,
    "configRevision" INTEGER NOT NULL DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "allowedCapabilities" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "disabledAt" TIMESTAMP(3),

    CONSTRAINT "ai_provider_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_text_capability_receipts" (
    "id" VARCHAR(36) NOT NULL,
    "scopeId" VARCHAR(36) NOT NULL,
    "profileId" VARCHAR(36) NOT NULL,
    "operationId" VARCHAR(128) NOT NULL,
    "descriptor" JSONB NOT NULL,
    "descriptorHash" CHAR(64) NOT NULL,
    "observation" JSONB,
    "observationHash" CHAR(64),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_text_capability_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_platform_model_connections" (
    "profileId" VARCHAR(36) NOT NULL,
    "configRevision" INTEGER NOT NULL,
    "baseUrl" VARCHAR(2048) NOT NULL,
    "maxOutputTokens" INTEGER NOT NULL,
    "credentialsEncrypted" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_platform_model_connections_pkey" PRIMARY KEY ("profileId")
);

-- CreateTable
CREATE TABLE "ai_provider_capability_evidence" (
    "id" VARCHAR(36) NOT NULL,
    "profileId" VARCHAR(36) NOT NULL,
    "scopeId" VARCHAR(36) NOT NULL,
    "scopeKind" "AiScopeKind" NOT NULL,
    "capability" VARCHAR(64) NOT NULL,
    "status" VARCHAR(32) NOT NULL,
    "source" VARCHAR(32) NOT NULL,
    "observedRevision" INTEGER NOT NULL,
    "evidenceHash" VARCHAR(128) NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "details" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_provider_capability_evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_invocation_admissions" (
    "id" VARCHAR(36) NOT NULL,
    "scopeKind" "AiScopeKind" NOT NULL DEFAULT 'workspace',
    "platformDedupKey" VARCHAR(191),
    "tenantId" VARCHAR(191),
    "workspaceId" VARCHAR(191),
    "actorId" VARCHAR(191) NOT NULL,
    "callId" VARCHAR(128) NOT NULL,
    "requestHash" VARCHAR(128) NOT NULL,
    "profileId" VARCHAR(36),
    "status" VARCHAR(32) NOT NULL,
    "dispatchId" VARCHAR(128),
    "unknownReason" VARCHAR(128),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "admittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "ai_invocation_admissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_usage_reservations" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "workspaceId" VARCHAR(191) NOT NULL,
    "callId" VARCHAR(128) NOT NULL,
    "idempotencyKey" VARCHAR(128) NOT NULL,
    "status" VARCHAR(32) NOT NULL,
    "reservedUnits" INTEGER NOT NULL,
    "actualInput" INTEGER,
    "actualOutput" INTEGER,
    "unknownReason" VARCHAR(128),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "settledAt" TIMESTAMP(3),

    CONSTRAINT "ai_usage_reservations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_usage_ledger_entries" (
    "id" VARCHAR(36) NOT NULL,
    "reservationId" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "eventKey" VARCHAR(128) NOT NULL,
    "kind" VARCHAR(32) NOT NULL,
    "inputUnits" INTEGER NOT NULL DEFAULT 0,
    "outputUnits" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_usage_ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_gateway_invocations" (
    "id" VARCHAR(36) NOT NULL,
    "scopeId" VARCHAR(36) NOT NULL,
    "taskId" VARCHAR(36) NOT NULL,
    "runId" VARCHAR(36) NOT NULL,
    "stepId" VARCHAR(36) NOT NULL,
    "actionId" VARCHAR(191) NOT NULL,
    "stepFingerprint" CHAR(64) NOT NULL,
    "actorId" VARCHAR(191) NOT NULL,
    "callId" VARCHAR(128) NOT NULL,
    "sceneCode" VARCHAR(128) NOT NULL,
    "mode" VARCHAR(8) NOT NULL,
    "intentHash" CHAR(64) NOT NULL,
    "registrationHash" CHAR(64) NOT NULL,
    "configuration" JSONB NOT NULL,
    "configurationHash" CHAR(64) NOT NULL,
    "priceVersion" VARCHAR(64) NOT NULL,
    "maxOutputTokens" INTEGER NOT NULL,
    "leaseOwnerId" VARCHAR(191) NOT NULL,
    "fencingToken" DECIMAL(20,0) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_gateway_invocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_gateway_tool_call_bindings" (
    "scopeId" VARCHAR(36) NOT NULL,
    "taskId" VARCHAR(36) NOT NULL,
    "invocationId" VARCHAR(36) NOT NULL,
    "callIndex" SMALLINT NOT NULL,
    "runId" VARCHAR(36) NOT NULL,
    "stepId" VARCHAR(36) NOT NULL,
    "actionId" VARCHAR(191) NOT NULL,
    "stepFingerprint" CHAR(64) NOT NULL,
    "actorId" VARCHAR(191) NOT NULL,
    "configurationHash" CHAR(64) NOT NULL,
    "inputHash" CHAR(64) NOT NULL,
    "bindingHash" CHAR(64) NOT NULL,
    "encryptedPayload" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_gateway_tool_call_bindings_pkey" PRIMARY KEY ("scopeId","taskId","invocationId","callIndex")
);

-- CreateTable
CREATE TABLE "ai_gateway_accounting_receipts" (
    "id" VARCHAR(36) NOT NULL,
    "scopeId" VARCHAR(36) NOT NULL,
    "scopeKind" "AiScopeKind" NOT NULL,
    "taskId" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191),
    "workspaceId" VARCHAR(191),
    "invocationId" VARCHAR(36) NOT NULL,
    "reservationId" VARCHAR(36) NOT NULL,
    "admissionId" VARCHAR(36) NOT NULL,
    "dispatchToken" VARCHAR(128) NOT NULL,
    "requestHash" VARCHAR(128) NOT NULL,
    "state" VARCHAR(16) NOT NULL DEFAULT 'reserved',
    "inputTokens" BIGINT,
    "outputTokens" BIGINT,
    "usageDetails" JSONB,
    "usageHash" CHAR(64),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_gateway_accounting_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_task_execution_budgets" (
    "scopeId" VARCHAR(36) NOT NULL,
    "taskId" VARCHAR(36) NOT NULL,
    "policyVersion" VARCHAR(64) NOT NULL,
    "policyFingerprint" CHAR(64) NOT NULL,
    "maxSteps" BIGINT NOT NULL,
    "maxCalls" BIGINT NOT NULL,
    "maxActiveMs" BIGINT NOT NULL,
    "maxOutputBytes" BIGINT NOT NULL,
    "reservedSteps" BIGINT NOT NULL DEFAULT 0,
    "consumedSteps" BIGINT NOT NULL DEFAULT 0,
    "reservedCalls" BIGINT NOT NULL DEFAULT 0,
    "consumedCalls" BIGINT NOT NULL DEFAULT 0,
    "reservedActiveMs" BIGINT NOT NULL DEFAULT 0,
    "consumedActiveMs" BIGINT NOT NULL DEFAULT 0,
    "reservedOutputBytes" BIGINT NOT NULL DEFAULT 0,
    "consumedOutputBytes" BIGINT NOT NULL DEFAULT 0,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_task_execution_budgets_pkey" PRIMARY KEY ("scopeId","taskId")
);

-- CreateTable
CREATE TABLE "ai_task_execution_charges" (
    "scopeId" VARCHAR(36) NOT NULL,
    "taskId" VARCHAR(36) NOT NULL,
    "chargeId" VARCHAR(36) NOT NULL,
    "runId" VARCHAR(36) NOT NULL,
    "stepId" VARCHAR(36),
    "actionId" VARCHAR(191),
    "stepFingerprint" CHAR(64),
    "gatewayInvocationId" VARCHAR(36),
    "leaseOwnerId" VARCHAR(191) NOT NULL,
    "fencingToken" DECIMAL(20,0) NOT NULL,
    "requestFingerprint" CHAR(64) NOT NULL,
    "resource" "AiTaskExecutionResource" NOT NULL,
    "amount" BIGINT NOT NULL,
    "actualAmount" BIGINT,
    "status" "AiTaskExecutionChargeStatus" NOT NULL DEFAULT 'reserved',
    "outcomeFingerprint" CHAR(64),
    "evidenceRef" VARCHAR(191),
    "unknownReason" VARCHAR(128),
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_task_execution_charges_pkey" PRIMARY KEY ("scopeId","taskId","chargeId")
);

-- CreateTable
CREATE TABLE "ai_task_run_preparations" (
    "scopeId" VARCHAR(36) NOT NULL,
    "taskId" VARCHAR(36) NOT NULL,
    "id" VARCHAR(36) NOT NULL,
    "runId" VARCHAR(36) NOT NULL,
    "definition" JSONB NOT NULL,
    "definitionHash" CHAR(64) NOT NULL,
    "authorityHash" CHAR(64) NOT NULL,
    "policyVersion" VARCHAR(64) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "leaseOwnerId" VARCHAR(191) NOT NULL,
    "fencingToken" DECIMAL(20,0) NOT NULL,
    "runRevision" INTEGER NOT NULL,
    "chargeId" VARCHAR(36),
    "requestFingerprint" CHAR(64),
    "startedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),
    "activeMs" BIGINT,
    "prepared" BOOLEAN NOT NULL DEFAULT false,
    "planHash" CHAR(64),
    "measurementHash" CHAR(64),

    CONSTRAINT "ai_task_run_preparations_pkey" PRIMARY KEY ("scopeId","taskId","id")
);

-- CreateTable
CREATE TABLE "ai_task_run_overheads" (
    "scopeId" VARCHAR(36) NOT NULL,
    "taskId" VARCHAR(36) NOT NULL,
    "id" VARCHAR(36) NOT NULL,
    "runId" VARCHAR(36) NOT NULL,
    "segment" VARCHAR(191) NOT NULL,
    "originHash" CHAR(64) NOT NULL,
    "policyHash" CHAR(64) NOT NULL,
    "leaseOwnerId" VARCHAR(191) NOT NULL,
    "fencingToken" DECIMAL(20,0) NOT NULL,
    "runRevision" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),
    "chargeId" VARCHAR(36),
    "requestFingerprint" CHAR(64),
    "activeMs" BIGINT,
    "measurementHash" CHAR(64),

    CONSTRAINT "ai_task_run_overheads_pkey" PRIMARY KEY ("scopeId","taskId","id")
);

-- CreateTable
CREATE TABLE "ai_task_run_plans" (
    "scopeId" VARCHAR(36) NOT NULL,
    "taskId" VARCHAR(36) NOT NULL,
    "runId" VARCHAR(36) NOT NULL,
    "planHash" CHAR(64) NOT NULL,
    "authorityHash" CHAR(64) NOT NULL,
    "policyVersion" VARCHAR(64) NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_task_run_plans_pkey" PRIMARY KEY ("scopeId","taskId","runId")
);

-- CreateTable
CREATE TABLE "ai_task_plan_policies" (
    "scopeId" VARCHAR(36) NOT NULL,
    "sceneCode" VARCHAR(64) NOT NULL,
    "sceneVersion" VARCHAR(64) NOT NULL,
    "revision" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "allowedTools" JSONB NOT NULL,
    "limits" JSONB NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_task_plan_policies_pkey" PRIMARY KEY ("scopeId","sceneCode","sceneVersion")
);

-- CreateTable
CREATE TABLE "ai_task_action_inputs" (
    "scopeId" VARCHAR(36) NOT NULL,
    "taskId" VARCHAR(36) NOT NULL,
    "runId" VARCHAR(36) NOT NULL,
    "id" VARCHAR(36) NOT NULL,
    "registrationRef" VARCHAR(191) NOT NULL,
    "toolCode" VARCHAR(64) NOT NULL,
    "toolVersion" VARCHAR(64) NOT NULL,
    "payload" JSONB NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "policyRevision" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_task_action_inputs_pkey" PRIMARY KEY ("scopeId","taskId","runId","registrationRef")
);

-- CreateTable
CREATE TABLE "ai_task_action_policies" (
    "scopeId" VARCHAR(36) NOT NULL,
    "taskId" VARCHAR(36) NOT NULL,
    "operation" VARCHAR(64) NOT NULL,
    "revision" INTEGER NOT NULL,
    "requiredPermissions" JSONB NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_task_action_policies_pkey" PRIMARY KEY ("scopeId","taskId","operation")
);

-- CreateTable
CREATE TABLE "ai_client_scene_materials" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "workspaceId" VARCHAR(191) NOT NULL,
    "channel" VARCHAR(32) NOT NULL,
    "principalKind" VARCHAR(16) NOT NULL,
    "principalHash" CHAR(64) NOT NULL,
    "bindingHash" CHAR(64) NOT NULL,
    "publicationHash" CHAR(64) NOT NULL,
    "operationKey" VARCHAR(191) NOT NULL,
    "inputHash" CHAR(64) NOT NULL,
    "materialHash" CHAR(64) NOT NULL,
    "command" JSONB NOT NULL,
    "material" JSONB NOT NULL,
    "publication" JSONB NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "erasedAt" TIMESTAMP(3),

    CONSTRAINT "ai_client_scene_materials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_client_task_policies" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "workspaceId" VARCHAR(191) NOT NULL,
    "channel" VARCHAR(32) NOT NULL,
    "customerType" VARCHAR(16) NOT NULL,
    "sceneCode" VARCHAR(128) NOT NULL,
    "sceneVersion" VARCHAR(64) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "allowCreate" BOOLEAN NOT NULL DEFAULT false,
    "allowRead" BOOLEAN NOT NULL DEFAULT false,
    "allowExecute" BOOLEAN NOT NULL DEFAULT false,
    "allowRequestInput" BOOLEAN NOT NULL DEFAULT false,
    "allowSubmitInput" BOOLEAN NOT NULL DEFAULT false,
    "allowResumeInput" BOOLEAN NOT NULL DEFAULT false,
    "allowCancel" BOOLEAN NOT NULL DEFAULT false,
    "revision" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_client_task_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_client_task_inputs" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "workspaceId" VARCHAR(191) NOT NULL,
    "channel" VARCHAR(32) NOT NULL,
    "principalKind" VARCHAR(16) NOT NULL,
    "principalHash" CHAR(64) NOT NULL,
    "creationKey" VARCHAR(128) NOT NULL,
    "materialRef" VARCHAR(36) NOT NULL,
    "materialInputHash" CHAR(64) NOT NULL,
    "materialHash" CHAR(64) NOT NULL,
    "materialRevision" INTEGER NOT NULL,
    "bindingHash" CHAR(64) NOT NULL,
    "policyId" VARCHAR(36) NOT NULL,
    "policyRevision" INTEGER NOT NULL,
    "policyHash" CHAR(64) NOT NULL,
    "sceneCode" VARCHAR(128) NOT NULL,
    "sceneVersion" VARCHAR(64) NOT NULL,
    "inputHash" CHAR(64) NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "dispatchState" "AiClientTaskDispatchState" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_client_task_inputs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_client_booking_drafts" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "workspaceId" VARCHAR(191) NOT NULL,
    "channel" VARCHAR(32) NOT NULL,
    "principalKind" VARCHAR(16) NOT NULL,
    "principalHash" CHAR(64) NOT NULL,
    "materialRef" VARCHAR(36) NOT NULL,
    "inputHash" CHAR(64) NOT NULL,
    "bindingHash" CHAR(64) NOT NULL,
    "policyHash" CHAR(64) NOT NULL,
    "state" VARCHAR(32) NOT NULL,
    "revision" INTEGER NOT NULL,
    "selectionRevision" INTEGER NOT NULL,
    "selectedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "invalidReason" VARCHAR(191),

    CONSTRAINT "ai_client_booking_drafts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_client_booking_draft_operations" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "workspaceId" VARCHAR(191) NOT NULL,
    "channel" VARCHAR(32) NOT NULL,
    "principalKind" VARCHAR(16) NOT NULL,
    "principalHash" CHAR(64) NOT NULL,
    "operationKey" VARCHAR(191) NOT NULL,
    "inputHash" CHAR(64) NOT NULL,
    "draftId" VARCHAR(36) NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "resultRevision" INTEGER NOT NULL,
    "handoffRef" VARCHAR(36),
    "createdAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_client_booking_draft_operations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_client_booking_handoffs" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "workspaceId" VARCHAR(191) NOT NULL,
    "channel" VARCHAR(32) NOT NULL,
    "principalKind" VARCHAR(16) NOT NULL,
    "principalHash" CHAR(64) NOT NULL,
    "draftId" VARCHAR(36) NOT NULL,
    "inputHash" CHAR(64) NOT NULL,
    "selectionRevision" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_client_booking_handoffs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_automation_subjects" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "workspaceId" VARCHAR(191) NOT NULL,
    "authorizationRevision" INTEGER NOT NULL DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "enabledBy" VARCHAR(191),
    "enabledAudience" VARCHAR(16),
    "enabledAt" TIMESTAMP(3),
    "permissions" JSONB NOT NULL,
    "locationScope" JSONB NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_automation_subjects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_automation_policies" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "workspaceId" VARCHAR(191) NOT NULL,
    "subjectId" VARCHAR(36) NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "mode" VARCHAR(24) NOT NULL DEFAULT 'disabled',
    "enabledBy" VARCHAR(191),
    "enabledAudience" VARCHAR(16),
    "enabledAt" TIMESTAMP(3),
    "sceneCode" VARCHAR(64) NOT NULL,
    "sceneVersion" VARCHAR(64) NOT NULL,
    "allowedEventTypes" JSONB NOT NULL,
    "maxTasksPerDay" INTEGER NOT NULL DEFAULT 0,
    "cooldownSeconds" INTEGER NOT NULL DEFAULT 60,
    "counterDay" TIMESTAMP(3),
    "preparedCount" INTEGER NOT NULL DEFAULT 0,
    "lastPreparedAt" TIMESTAMP(3),
    "validFrom" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_automation_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_automation_inputs" (
    "id" VARCHAR(36) NOT NULL,
    "inputRevision" INTEGER NOT NULL DEFAULT 1,
    "tenantId" VARCHAR(191) NOT NULL,
    "workspaceId" VARCHAR(191) NOT NULL,
    "scopeId" VARCHAR(36) NOT NULL,
    "subjectId" VARCHAR(36) NOT NULL,
    "authorizationRevision" INTEGER NOT NULL,
    "policyId" VARCHAR(36) NOT NULL,
    "policyRevision" INTEGER NOT NULL,
    "eventId" VARCHAR(36) NOT NULL,
    "resourceRevision" INTEGER NOT NULL,
    "deduplicationKey" CHAR(64) NOT NULL,
    "sceneCode" VARCHAR(64) NOT NULL,
    "sceneVersion" VARCHAR(64) NOT NULL,
    "creationKey" CHAR(64) NOT NULL,
    "payload" JSONB NOT NULL,
    "inputHash" CHAR(64) NOT NULL,
    "authorityHash" CHAR(64) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "status" VARCHAR(24) NOT NULL DEFAULT 'prepared',
    "reviewRevision" INTEGER NOT NULL DEFAULT 1,
    "reviewStatus" VARCHAR(16) NOT NULL DEFAULT 'open',
    "closeReason" VARCHAR(24),
    "feedbackCode" VARCHAR(24),
    "reviewedAt" TIMESTAMP(3),
    "taskId" VARCHAR(36),
    "runId" VARCHAR(36),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_automation_inputs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_automation_management_grants" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "workspaceId" VARCHAR(191) NOT NULL,
    "scopeId" VARCHAR(36) NOT NULL,
    "actorKind" VARCHAR(16) NOT NULL DEFAULT 'user',
    "actorId" VARCHAR(191) NOT NULL,
    "audience" VARCHAR(16) NOT NULL,
    "action" VARCHAR(16) NOT NULL,
    "resourceHash" CHAR(64) NOT NULL,
    "requiredPermissions" JSONB NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_automation_management_grants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_automation_policy_preparations" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "workspaceId" VARCHAR(191) NOT NULL,
    "scopeId" VARCHAR(36) NOT NULL,
    "actorKind" VARCHAR(16) NOT NULL,
    "actorId" VARCHAR(191) NOT NULL,
    "audience" VARCHAR(16) NOT NULL,
    "operationKey" VARCHAR(128) NOT NULL,
    "subjectId" VARCHAR(36) NOT NULL,
    "policyId" VARCHAR(36) NOT NULL,
    "expectedSubjectRevision" INTEGER,
    "expectedPolicyRevision" INTEGER,
    "commandJson" JSONB NOT NULL,
    "changeHash" CHAR(64) NOT NULL,
    "sourceHash" CHAR(64) NOT NULL,
    "commitResourceHash" CHAR(64) NOT NULL,
    "prepareGrantId" VARCHAR(36) NOT NULL,
    "prepareGrantRevision" INTEGER NOT NULL,
    "authorizationHash" CHAR(64) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_automation_policy_preparations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_automation_policy_management_operations" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "workspaceId" VARCHAR(191) NOT NULL,
    "scopeId" VARCHAR(36) NOT NULL,
    "actorKind" VARCHAR(16) NOT NULL,
    "actorId" VARCHAR(191) NOT NULL,
    "audience" VARCHAR(16) NOT NULL,
    "operationKey" VARCHAR(128) NOT NULL,
    "preparationId" VARCHAR(36) NOT NULL,
    "subjectId" VARCHAR(36) NOT NULL,
    "policyId" VARCHAR(36) NOT NULL,
    "changeHash" CHAR(64) NOT NULL,
    "result" JSONB NOT NULL,
    "resultHash" CHAR(64) NOT NULL,
    "grantId" VARCHAR(36) NOT NULL,
    "grantRevision" INTEGER NOT NULL,
    "authorizationHash" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_automation_policy_management_operations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_automation_review_grants" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "workspaceId" VARCHAR(191) NOT NULL,
    "scopeId" VARCHAR(36) NOT NULL,
    "inputId" VARCHAR(36) NOT NULL,
    "eventId" VARCHAR(36) NOT NULL,
    "actorKind" VARCHAR(16) NOT NULL DEFAULT 'user',
    "actorId" VARCHAR(191) NOT NULL,
    "audience" VARCHAR(16) NOT NULL,
    "action" VARCHAR(16) NOT NULL,
    "expectedRevision" INTEGER NOT NULL,
    "resourceHash" CHAR(64) NOT NULL,
    "requiredPermissions" JSONB NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_automation_review_grants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_automation_review_operations" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "workspaceId" VARCHAR(191) NOT NULL,
    "scopeId" VARCHAR(36) NOT NULL,
    "inputId" VARCHAR(36) NOT NULL,
    "eventId" VARCHAR(36) NOT NULL,
    "taskId" VARCHAR(36),
    "runId" VARCHAR(36),
    "actorKind" VARCHAR(16) NOT NULL,
    "actorId" VARCHAR(191) NOT NULL,
    "audience" VARCHAR(16) NOT NULL,
    "action" VARCHAR(16) NOT NULL,
    "operationKey" VARCHAR(128) NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "expectedRevision" INTEGER NOT NULL,
    "resultRevision" INTEGER NOT NULL,
    "eventFenceBefore" INTEGER NOT NULL,
    "eventFenceAfter" INTEGER NOT NULL,
    "resultStatus" VARCHAR(16) NOT NULL,
    "inputStatusAtCommit" VARCHAR(24) NOT NULL,
    "closeReason" VARCHAR(24),
    "feedbackCode" VARCHAR(24),
    "grantId" VARCHAR(36) NOT NULL,
    "grantRevision" INTEGER NOT NULL,
    "authorizationHash" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_automation_review_operations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_business_failure_outbox" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "workspaceId" VARCHAR(191) NOT NULL,
    "eventType" VARCHAR(32) NOT NULL,
    "notificationId" VARCHAR(191),
    "refundId" VARCHAR(191),
    "inspectionId" VARCHAR(191),
    "exceptionId" VARCHAR(191),
    "fulfillmentOrderId" VARCHAR(191),
    "configurationKind" VARCHAR(24),
    "configurationId" VARCHAR(191),
    "configurationProfileTenantId" VARCHAR(191),
    "configurationSnapshotWorkspaceId" VARCHAR(191),
    "configurationSettingsWorkspaceId" VARCHAR(191),
    "sectionCode" VARCHAR(64),
    "dueAt" TIMESTAMP(3),
    "locationId" VARCHAR(191),
    "sourceHash" CHAR(64),
    "sourcePolicyId" VARCHAR(191),
    "sourcePolicyRevision" INTEGER,
    "resourceRevision" INTEGER NOT NULL,
    "orderId" VARCHAR(191),
    "failureCode" VARCHAR(32) NOT NULL,
    "traceId" VARCHAR(191) NOT NULL,
    "causationId" VARCHAR(191) NOT NULL,
    "deduplicationKey" CHAR(64) NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "status" VARCHAR(24) NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "fence" INTEGER NOT NULL DEFAULT 0,
    "leaseOwner" VARCHAR(128),
    "leaseUntil" TIMESTAMP(3),
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastErrorCode" VARCHAR(32),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_business_failure_outbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_knowledge_action_policies" (
    "tenantId" VARCHAR(128) NOT NULL,
    "workspaceId" VARCHAR(128) NOT NULL,
    "actorKind" VARCHAR(32) NOT NULL,
    "actorId" VARCHAR(128) NOT NULL,
    "audience" VARCHAR(32) NOT NULL,
    "domain" VARCHAR(16) NOT NULL,
    "action" VARCHAR(32) NOT NULL,
    "resourceKey" CHAR(64) NOT NULL,
    "revision" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "requiredPermissions" JSONB NOT NULL,
    "resource" JSONB NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_knowledge_action_policies_pkey" PRIMARY KEY ("tenantId","workspaceId","actorKind","actorId","audience","domain","action","resourceKey")
);

-- CreateTable
CREATE TABLE "ai_knowledge_policy_management_authorities" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(128) NOT NULL,
    "workspaceId" VARCHAR(128) NOT NULL,
    "managerId" VARCHAR(128) NOT NULL,
    "revision" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "basisRef" VARCHAR(128) NOT NULL,
    "basisVersion" VARCHAR(64) NOT NULL,
    "targetActorId" VARCHAR(128) NOT NULL,
    "targetAudience" VARCHAR(32) NOT NULL,
    "domain" VARCHAR(16) NOT NULL,
    "action" VARCHAR(32) NOT NULL,
    "resourceKey" CHAR(64) NOT NULL,
    "resource" JSONB NOT NULL,
    "preparationTarget" JSONB,
    "requiredPermissions" JSONB NOT NULL,
    "allowedPermissions" JSONB NOT NULL,
    "allowedOperations" JSONB NOT NULL,
    "maxPolicySeconds" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_knowledge_policy_management_authorities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_knowledge_policy_preparation_targets" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(128) NOT NULL,
    "workspaceId" VARCHAR(128) NOT NULL,
    "managerId" VARCHAR(128) NOT NULL,
    "targetActorId" VARCHAR(128) NOT NULL,
    "targetAudience" VARCHAR(32) NOT NULL,
    "operationKey" VARCHAR(128) NOT NULL,
    "documentId" VARCHAR(128) NOT NULL,
    "specJson" JSONB NOT NULL,
    "specHash" CHAR(64) NOT NULL,
    "authorityId" VARCHAR(36) NOT NULL,
    "authorityRevision" INTEGER NOT NULL,
    "authorizationHash" CHAR(64) NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "status" VARCHAR(16) NOT NULL DEFAULT 'prepared',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "uploadSessionId" VARCHAR(191),
    "attachmentId" VARCHAR(191),
    "bindingHash" CHAR(64),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "boundAt" TIMESTAMP(3),

    CONSTRAINT "ai_knowledge_policy_preparation_targets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_knowledge_policy_preparations" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(128) NOT NULL,
    "workspaceId" VARCHAR(128) NOT NULL,
    "actorId" VARCHAR(128) NOT NULL,
    "audience" VARCHAR(32) NOT NULL,
    "operationKey" VARCHAR(128) NOT NULL,
    "policyKeyHash" CHAR(64) NOT NULL,
    "expectedRevision" INTEGER NOT NULL,
    "commandJson" JSONB NOT NULL,
    "beforeJson" JSONB NOT NULL,
    "commitSlot" CHAR(64),
    "changeHash" CHAR(64) NOT NULL,
    "sourceHash" CHAR(64) NOT NULL,
    "authorityId" VARCHAR(36) NOT NULL,
    "authorityRevision" INTEGER NOT NULL,
    "authorizationHash" CHAR(64) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_knowledge_policy_preparations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_knowledge_policy_management_operations" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(128) NOT NULL,
    "workspaceId" VARCHAR(128) NOT NULL,
    "actorId" VARCHAR(128) NOT NULL,
    "audience" VARCHAR(32) NOT NULL,
    "operationKey" VARCHAR(128) NOT NULL,
    "preparationId" VARCHAR(36) NOT NULL,
    "policyKeyHash" CHAR(64) NOT NULL,
    "resultRevision" INTEGER NOT NULL,
    "changeHash" CHAR(64) NOT NULL,
    "resultJson" JSONB NOT NULL,
    "resultHash" CHAR(64) NOT NULL,
    "authorityRevision" INTEGER NOT NULL,
    "authorizationHash" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_knowledge_policy_management_operations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_task_result_artifacts" (
    "scopeId" VARCHAR(36) NOT NULL,
    "taskId" VARCHAR(36) NOT NULL,
    "id" VARCHAR(36) NOT NULL,
    "runId" VARCHAR(36) NOT NULL,
    "stepId" VARCHAR(36) NOT NULL,
    "actionId" VARCHAR(191) NOT NULL,
    "stepFingerprint" CHAR(64) NOT NULL,
    "leaseOwnerId" VARCHAR(191) NOT NULL,
    "fencingToken" DECIMAL(20,0) NOT NULL,
    "outcome" "AiStepStatus" NOT NULL,
    "errorCode" VARCHAR(128),
    "payload" JSONB NOT NULL,
    "contentHash" CHAR(64) NOT NULL,
    "outputBytes" BIGINT NOT NULL,
    "activeMs" BIGINT NOT NULL,
    "completeMeasurement" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_task_result_artifacts_pkey" PRIMARY KEY ("scopeId","taskId","id")
);

-- CreateTable
CREATE TABLE "ai_task_execution_phase_starts" (
    "scopeId" VARCHAR(36) NOT NULL,
    "taskId" VARCHAR(36) NOT NULL,
    "id" VARCHAR(36) NOT NULL,
    "runId" VARCHAR(36) NOT NULL,
    "stepId" VARCHAR(36) NOT NULL,
    "originalArtifactId" VARCHAR(36) NOT NULL,
    "inputRef" VARCHAR(36) NOT NULL,
    "stepsChargeId" VARCHAR(36) NOT NULL,
    "activeMsChargeId" VARCHAR(36) NOT NULL,
    "outputBytesChargeId" VARCHAR(36) NOT NULL,
    "actionId" VARCHAR(191) NOT NULL,
    "leaseOwnerId" VARCHAR(191) NOT NULL,
    "stepFingerprint" CHAR(64) NOT NULL,
    "planHash" CHAR(64) NOT NULL,
    "fencingToken" DECIMAL(20,0) NOT NULL,
    "runRevision" INTEGER NOT NULL,
    "stepRevision" INTEGER NOT NULL,
    "sequence" INTEGER NOT NULL,
    "previousReceiptId" VARCHAR(36),
    "decisionRef" VARCHAR(36),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_task_execution_phase_starts_pkey" PRIMARY KEY ("scopeId","taskId","id")
);

-- CreateTable
CREATE TABLE "ai_task_execution_phase_receipts" (
    "scopeId" VARCHAR(36) NOT NULL,
    "taskId" VARCHAR(36) NOT NULL,
    "id" VARCHAR(36) NOT NULL,
    "runId" VARCHAR(36) NOT NULL,
    "stepId" VARCHAR(36) NOT NULL,
    "phaseId" VARCHAR(36) NOT NULL,
    "kind" VARCHAR(32) NOT NULL,
    "errorCode" VARCHAR(128),
    "payload" JSONB NOT NULL,
    "contentHash" CHAR(64) NOT NULL,
    "activeMs" BIGINT NOT NULL,
    "outputBytes" BIGINT NOT NULL,
    "proposalId" VARCHAR(36),
    "proposalRevision" INTEGER,
    "reviewedPayloadHash" CHAR(64),
    "decisionRef" VARCHAR(36),
    "businessResultRef" VARCHAR(191),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_task_execution_phase_receipts_pkey" PRIMARY KEY ("scopeId","taskId","id")
);

-- CreateTable
CREATE TABLE "ai_task_input_requests" (
    "scopeId" VARCHAR(36) NOT NULL,
    "taskId" VARCHAR(36) NOT NULL,
    "id" VARCHAR(36) NOT NULL,
    "runId" VARCHAR(36) NOT NULL,
    "stepId" VARCHAR(36) NOT NULL,
    "planHash" CHAR(64) NOT NULL,
    "planRevision" INTEGER NOT NULL,
    "inputRef" VARCHAR(191) NOT NULL,
    "inputHash" CHAR(64) NOT NULL,
    "contractCode" VARCHAR(64) NOT NULL,
    "contractVersion" VARCHAR(64) NOT NULL,
    "contractHash" CHAR(64) NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "allowedFields" JSONB NOT NULL,
    "basisResultRef" VARCHAR(36) NOT NULL,
    "createdBy" VARCHAR(191) NOT NULL,
    "leaseOwnerId" VARCHAR(191) NOT NULL,
    "fencingToken" DECIMAL(20,0) NOT NULL,
    "waitingTaskRevision" INTEGER NOT NULL,
    "status" "AiTaskInputRequestStatus" NOT NULL DEFAULT 'pending',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_task_input_requests_pkey" PRIMARY KEY ("scopeId","taskId","id")
);

-- CreateTable
CREATE TABLE "ai_task_input_receipts" (
    "scopeId" VARCHAR(36) NOT NULL,
    "taskId" VARCHAR(36) NOT NULL,
    "id" VARCHAR(36) NOT NULL,
    "requestId" VARCHAR(36) NOT NULL,
    "planHash" CHAR(64) NOT NULL,
    "submissionKey" VARCHAR(191) NOT NULL,
    "answerHash" CHAR(64) NOT NULL,
    "answers" JSONB NOT NULL,
    "actorKind" "AiActorKind" NOT NULL,
    "actorId" VARCHAR(191) NOT NULL,
    "audience" "AiAudience" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "consumedAt" TIMESTAMP(3),
    "consumedTaskRevision" INTEGER,

    CONSTRAINT "ai_task_input_receipts_pkey" PRIMARY KEY ("scopeId","taskId","id")
);

-- CreateTable
CREATE TABLE "ai_budget_policies" (
    "id" VARCHAR(36) NOT NULL,
    "scopeId" VARCHAR(36) NOT NULL,
    "scopeKind" "AiScopeKind" NOT NULL,
    "sceneCode" VARCHAR(128) NOT NULL,
    "configRevision" INTEGER NOT NULL DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "allowedModels" JSONB NOT NULL,
    "allowedScenes" JSONB NOT NULL,
    "settingsJson" JSONB NOT NULL,
    "unitKind" VARCHAR(16) NOT NULL,
    "tokenLimit" BIGINT,
    "callLimit" INTEGER,
    "moneyLimit" DECIMAL(24,6),
    "moneyCurrency" CHAR(3),
    "maxConcurrent" INTEGER NOT NULL DEFAULT 0,
    "maxCallsPerRun" INTEGER NOT NULL DEFAULT 0,
    "priceVersion" VARCHAR(64),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_budget_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_budget_reservations" (
    "billingMode" VARCHAR(24) NOT NULL DEFAULT 'legacy_unknown',
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191),
    "workspaceId" VARCHAR(191),
    "scopeId" VARCHAR(36) NOT NULL,
    "scopeKind" "AiScopeKind" NOT NULL,
    "sceneCode" VARCHAR(128) NOT NULL,
    "actorId" VARCHAR(191) NOT NULL,
    "requestId" VARCHAR(191) NOT NULL,
    "runId" VARCHAR(191) NOT NULL,
    "stepId" VARCHAR(191) NOT NULL,
    "actionId" VARCHAR(191) NOT NULL,
    "callId" VARCHAR(128) NOT NULL,
    "idempotencyKey" VARCHAR(128) NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "configurationHash" CHAR(64),
    "configRevision" INTEGER NOT NULL,
    "priceVersion" VARCHAR(64),
    "unitKind" VARCHAR(16) NOT NULL,
    "reservedTokens" BIGINT,
    "reservedCalls" INTEGER,
    "reservedMoney" DECIMAL(24,6),
    "moneyCurrency" CHAR(3),
    "actualTokens" BIGINT,
    "actualCalls" INTEGER,
    "actualMoney" DECIMAL(24,6),
    "status" VARCHAR(32) NOT NULL,
    "dispatchState" VARCHAR(32) NOT NULL,
    "unknownReason" VARCHAR(128),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "settledAt" TIMESTAMP(3),

    CONSTRAINT "ai_budget_reservations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_tenant_ai_allowances" (
    "tenantId" TEXT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "grantedAmount" DECIMAL(24,6) NOT NULL DEFAULT 0,
    "allocationsJson" JSONB NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_tenant_ai_allowances_pkey" PRIMARY KEY ("tenantId","currency")
);

-- CreateTable
CREATE TABLE "ai_tenant_ai_credit_requests" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" TEXT NOT NULL,
    "requestedBy" VARCHAR(191) NOT NULL,
    "operationKey" VARCHAR(128) NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "requestedAmount" DECIMAL(24,6) NOT NULL,
    "state" VARCHAR(16) NOT NULL DEFAULT 'pending',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "grantedAmount" DECIMAL(24,6),
    "decidedBy" VARCHAR(191),
    "decisionOperationKey" VARCHAR(128),
    "decisionHash" CHAR(64),
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_tenant_ai_credit_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_budget_ledger_entries" (
    "id" VARCHAR(36) NOT NULL,
    "reservationId" VARCHAR(36) NOT NULL,
    "scopeId" VARCHAR(36) NOT NULL,
    "scopeKind" "AiScopeKind" NOT NULL,
    "tenantId" VARCHAR(191),
    "eventKey" VARCHAR(128) NOT NULL,
    "kind" VARCHAR(32) NOT NULL,
    "inputTokens" BIGINT,
    "outputTokens" BIGINT,
    "calls" INTEGER,
    "moneyAmount" DECIMAL(24,6),
    "moneyCurrency" CHAR(3),
    "evidenceHash" CHAR(64),
    "reason" VARCHAR(128),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_budget_ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_budget_allocations" (
    "reservationId" VARCHAR(36) NOT NULL,
    "policyId" VARCHAR(36) NOT NULL,
    "policyRevision" INTEGER NOT NULL,

    CONSTRAINT "ai_budget_allocations_pkey" PRIMARY KEY ("reservationId","policyId")
);

-- CreateTable
CREATE TABLE "ai_inspection_drafts" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "workspaceId" VARCHAR(191) NOT NULL,
    "ownerId" VARCHAR(191) NOT NULL,
    "audience" VARCHAR(16) NOT NULL,
    "orderId" VARCHAR(191) NOT NULL,
    "allocationId" VARCHAR(191) NOT NULL,
    "assetId" VARCHAR(191) NOT NULL,
    "stage" VARCHAR(16) NOT NULL,
    "templateId" VARCHAR(191) NOT NULL,
    "templateVersion" VARCHAR(128) NOT NULL,
    "bindingFingerprint" CHAR(64) NOT NULL,
    "evidenceFingerprint" CHAR(64) NOT NULL,
    "inputFingerprint" CHAR(64),
    "revision" INTEGER NOT NULL DEFAULT 1,
    "status" VARCHAR(32) NOT NULL,
    "state" JSONB NOT NULL,
    "submissionActionId" VARCHAR(128),
    "inspectionId" VARCHAR(191),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_inspection_drafts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_inspection_operations" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "workspaceId" VARCHAR(191) NOT NULL,
    "ownerId" VARCHAR(191) NOT NULL,
    "audience" VARCHAR(16) NOT NULL,
    "operationId" VARCHAR(128) NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "draftId" VARCHAR(36) NOT NULL,
    "expectedRevision" INTEGER NOT NULL,
    "resultRevision" INTEGER NOT NULL,
    "result" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_inspection_operations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_inspection_evidence_bindings" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "workspaceId" VARCHAR(191) NOT NULL,
    "ownerId" VARCHAR(191) NOT NULL,
    "audience" VARCHAR(16) NOT NULL,
    "orderId" VARCHAR(191) NOT NULL,
    "allocationId" VARCHAR(191) NOT NULL,
    "assetId" VARCHAR(191) NOT NULL,
    "stage" VARCHAR(16) NOT NULL,
    "templateId" VARCHAR(191) NOT NULL,
    "templateVersion" VARCHAR(128) NOT NULL,
    "bindingFingerprint" CHAR(64) NOT NULL,
    "attachmentId" VARCHAR(191) NOT NULL,
    "attachmentRevision" INTEGER NOT NULL,
    "uploadSessionId" VARCHAR(191) NOT NULL,
    "storageFingerprint" CHAR(64) NOT NULL,
    "contentHash" CHAR(64),
    "mediaType" VARCHAR(64),
    "sizeBytes" INTEGER,
    "width" INTEGER,
    "height" INTEGER,
    "durationMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_inspection_evidence_bindings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_knowledge_documents" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "workspaceId" VARCHAR(191) NOT NULL,
    "title" VARCHAR(256) NOT NULL,
    "status" VARCHAR(32) NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "withdrawnAt" TIMESTAMP(3),
    "state" JSONB,

    CONSTRAINT "ai_knowledge_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_knowledge_versions" (
    "id" VARCHAR(36) NOT NULL,
    "documentId" VARCHAR(36) NOT NULL,
    "version" INTEGER NOT NULL,
    "status" VARCHAR(32) NOT NULL,
    "contentHash" VARCHAR(128) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_knowledge_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_knowledge_chunks" (
    "id" VARCHAR(36) NOT NULL,
    "versionId" VARCHAR(36) NOT NULL,
    "chunkIndex" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "tokenCount" INTEGER NOT NULL,
    "state" JSONB,

    CONSTRAINT "ai_knowledge_chunks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_knowledge_operations" (
    "id" VARCHAR(36) NOT NULL,
    "documentId" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "workspaceId" VARCHAR(191) NOT NULL,
    "operationId" VARCHAR(128) NOT NULL,
    "fingerprint" VARCHAR(128) NOT NULL,
    "failure" VARCHAR(32),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_knowledge_operations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_knowledge_acl" (
    "id" VARCHAR(36) NOT NULL,
    "documentId" VARCHAR(36) NOT NULL,
    "subjectType" VARCHAR(32) NOT NULL,
    "subjectId" VARCHAR(191) NOT NULL,
    "permission" VARCHAR(32) NOT NULL,

    CONSTRAINT "ai_knowledge_acl_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_knowledge_index_generations" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "workspaceId" VARCHAR(191) NOT NULL,
    "generation" INTEGER NOT NULL,
    "status" VARCHAR(32) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_knowledge_index_generations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_structured_memories" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "workspaceId" VARCHAR(191) NOT NULL,
    "subjectType" VARCHAR(32) NOT NULL,
    "subjectId" VARCHAR(191) NOT NULL,
    "scopeRevision" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "ownerKind" VARCHAR(32) NOT NULL,
    "ownerId" VARCHAR(191) NOT NULL,
    "aclRevision" INTEGER NOT NULL DEFAULT 1,
    "content" JSONB NOT NULL,
    "contentHash" VARCHAR(128) NOT NULL,
    "status" VARCHAR(32) NOT NULL,
    "confirmationRecordId" VARCHAR(36),
    "deletedAt" TIMESTAMP(3),
    "state" JSONB,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_structured_memories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_memory_operations" (
    "id" VARCHAR(36) NOT NULL,
    "memoryId" VARCHAR(191) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "workspaceId" VARCHAR(191) NOT NULL,
    "operationId" VARCHAR(128) NOT NULL,
    "fingerprint" VARCHAR(128) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_memory_operations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_human_confirmations" (
    "id" VARCHAR(36) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "workspaceId" VARCHAR(191) NOT NULL,
    "subjectId" VARCHAR(191) NOT NULL,
    "idempotencyKey" VARCHAR(128) NOT NULL,
    "proposalHash" VARCHAR(128) NOT NULL,
    "proposalRevision" INTEGER NOT NULL,
    "status" VARCHAR(32) NOT NULL,
    "confirmedBy" VARCHAR(191),
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "state" JSONB,

    CONSTRAINT "ai_human_confirmations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_conversations" (
    "id" VARCHAR(36) NOT NULL,
    "scopeId" VARCHAR(36) NOT NULL,
    "ownerId" VARCHAR(191) NOT NULL,
    "capabilityCode" VARCHAR(64) NOT NULL,
    "revision" INTEGER NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "activeTurnId" VARCHAR(36),
    "createdAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "ai_conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_conversation_turns" (
    "id" VARCHAR(36) NOT NULL,
    "scopeId" VARCHAR(36) NOT NULL,
    "ownerId" VARCHAR(191) NOT NULL,
    "conversationId" VARCHAR(36) NOT NULL,
    "admissionKey" VARCHAR(128) NOT NULL,
    "admissionRevision" INTEGER NOT NULL,
    "inputHash" CHAR(64) NOT NULL,
    "originalRequestId" VARCHAR(36) NOT NULL,
    "originalRequestKey" VARCHAR(128) NOT NULL,
    "capabilityCode" VARCHAR(64) NOT NULL,
    "capabilityVersion" VARCHAR(64) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_conversation_turns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_conversation_operations" (
    "scopeId" VARCHAR(36) NOT NULL,
    "ownerId" VARCHAR(191) NOT NULL,
    "operationKey" VARCHAR(128) NOT NULL,
    "conversationId" VARCHAR(36) NOT NULL,
    "operation" VARCHAR(16) NOT NULL,
    "inputHash" CHAR(64) NOT NULL,
    "revision" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_conversation_operations_pkey" PRIMARY KEY ("scopeId","ownerId","operationKey")
);

-- CreateTable
CREATE TABLE "ai_task_original_requests" (
    "id" VARCHAR(36) NOT NULL,
    "scopeId" VARCHAR(36) NOT NULL,
    "audience" "AiAudience" NOT NULL,
    "ownerKind" "AiActorKind" NOT NULL,
    "ownerId" VARCHAR(191) NOT NULL,
    "contractVersion" VARCHAR(64) NOT NULL,
    "sceneCode" VARCHAR(64) NOT NULL,
    "sceneVersion" VARCHAR(64) NOT NULL,
    "requestKey" VARCHAR(128) NOT NULL,
    "revision" INTEGER NOT NULL,
    "payload" JSONB NOT NULL,
    "contentHash" CHAR(64) NOT NULL,
    "authorizationBindingHash" CHAR(64) NOT NULL,
    "policyRevision" INTEGER NOT NULL,
    "policyHash" CHAR(64) NOT NULL,
    "previousRequestId" VARCHAR(36),
    "creationClosedAt" TIMESTAMP(3),
    "creationCloseKey" VARCHAR(128),
    "status" "AiTaskOriginalRequestStatus" NOT NULL DEFAULT 'stored',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "erasedAt" TIMESTAMP(3),

    CONSTRAINT "ai_task_original_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_task_quote_selections" (
    "id" VARCHAR(36) NOT NULL,
    "scopeId" VARCHAR(36) NOT NULL,
    "taskId" VARCHAR(36) NOT NULL,
    "runId" VARCHAR(36) NOT NULL,
    "originalRequestId" VARCHAR(36) NOT NULL,
    "originalInputHash" CHAR(64) NOT NULL,
    "audience" "AiAudience" NOT NULL,
    "ownerKind" "AiActorKind" NOT NULL,
    "ownerId" VARCHAR(191) NOT NULL,
    "contractVersion" VARCHAR(64) NOT NULL,
    "selectionKey" VARCHAR(128) NOT NULL,
    "revision" INTEGER NOT NULL,
    "quoteId" VARCHAR(191) NOT NULL,
    "quoteHash" CHAR(64) NOT NULL,
    "quoteBasis" JSONB NOT NULL,
    "payload" JSONB NOT NULL,
    "inputHash" CHAR(64) NOT NULL,
    "selectionFingerprint" CHAR(64) NOT NULL,
    "authorizationBindingHash" CHAR(64) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "supersededAt" TIMESTAMP(3),

    CONSTRAINT "ai_task_quote_selections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_scopes" (
    "id" VARCHAR(36) NOT NULL,
    "kind" "AiScopeKind" NOT NULL,
    "scopeKey" VARCHAR(512) NOT NULL,
    "tenantId" TEXT,
    "workspaceId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_scopes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_legacy_b02_scopes" (
    "id" VARCHAR(36) NOT NULL,
    "kind" "AiScopeKind" NOT NULL,
    "scopeKey" VARCHAR(512) NOT NULL,
    "tenantId" VARCHAR(191),
    "workspaceId" VARCHAR(191),
    "createdAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "sourceSqlSha256" CHAR(64) NOT NULL,

    CONSTRAINT "ai_legacy_b02_scopes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_tasks" (
    "id" VARCHAR(36) NOT NULL,
    "scopeId" VARCHAR(36) NOT NULL,
    "scopeKind" "AiScopeKind" NOT NULL,
    "audience" "AiAudience" NOT NULL,
    "ownerKind" "AiActorKind" NOT NULL,
    "ownerId" VARCHAR(191) NOT NULL,
    "policyId" VARCHAR(191),
    "policyRevision" INTEGER,
    "policyExpiresAt" TIMESTAMP(3),
    "contractVersion" VARCHAR(64) NOT NULL,
    "sceneCode" VARCHAR(128) NOT NULL,
    "sceneVersion" VARCHAR(64) NOT NULL,
    "traceId" VARCHAR(191) NOT NULL,
    "status" "AiTaskStatus" NOT NULL DEFAULT 'queued',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "eventCursor" BIGINT NOT NULL DEFAULT 0,
    "inputRef" VARCHAR(191),
    "inputRevision" INTEGER,
    "inputHash" CHAR(64),
    "creationKey" VARCHAR(128),
    "creationFingerprint" CHAR(64),
    "resultRef" VARCHAR(191),
    "cancelRequestedAt" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_runs" (
    "id" VARCHAR(36) NOT NULL,
    "scopeId" VARCHAR(36) NOT NULL,
    "taskId" VARCHAR(36) NOT NULL,
    "actorKind" "AiActorKind" NOT NULL,
    "actorId" VARCHAR(191) NOT NULL,
    "authorizedAt" TIMESTAMP(3) NOT NULL,
    "sequence" INTEGER NOT NULL,
    "status" "AiTaskStatus" NOT NULL DEFAULT 'queued',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "fencingToken" DECIMAL(20,0) NOT NULL DEFAULT 0,
    "leaseOwnerId" VARCHAR(191),
    "leaseExpiresAt" TIMESTAMP(3),
    "gatewayRouteRef" VARCHAR(191),
    "promptVersion" VARCHAR(191),
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "inputReceiptId" VARCHAR(36),
    "resourceOriginRunId" VARCHAR(36),

    CONSTRAINT "ai_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_steps" (
    "id" VARCHAR(36) NOT NULL,
    "scopeId" VARCHAR(36) NOT NULL,
    "taskId" VARCHAR(36) NOT NULL,
    "runId" VARCHAR(36) NOT NULL,
    "sequence" INTEGER NOT NULL,
    "actionId" VARCHAR(191) NOT NULL,
    "requestFingerprint" CHAR(64) NOT NULL,
    "toolCode" VARCHAR(191) NOT NULL,
    "toolVersion" VARCHAR(191) NOT NULL,
    "status" "AiStepStatus" NOT NULL DEFAULT 'pending',
    "effect" "AiStepEffect" NOT NULL DEFAULT 'none',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "inputRef" VARCHAR(191),
    "resultRef" VARCHAR(191),
    "errorCode" VARCHAR(64),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_steps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_proposals" (
    "id" VARCHAR(36) NOT NULL,
    "scopeId" VARCHAR(36) NOT NULL,
    "taskId" VARCHAR(36) NOT NULL,
    "stateRevision" INTEGER NOT NULL DEFAULT 1,
    "currentRevision" INTEGER,
    "status" "AiProposalStatus" NOT NULL DEFAULT 'pending_confirmation',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_proposals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_proposal_versions" (
    "scopeId" VARCHAR(36) NOT NULL,
    "taskId" VARCHAR(36) NOT NULL,
    "proposalId" VARCHAR(36) NOT NULL,
    "revision" INTEGER NOT NULL,
    "payloadHash" CHAR(64) NOT NULL,
    "payload" JSONB NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_proposal_versions_pkey" PRIMARY KEY ("scopeId","proposalId","revision")
);

-- CreateTable
CREATE TABLE "ai_proposal_actions" (
    "scopeId" VARCHAR(36) NOT NULL,
    "taskId" VARCHAR(36) NOT NULL,
    "proposalId" VARCHAR(36) NOT NULL,
    "proposalRevision" INTEGER NOT NULL,
    "actionId" VARCHAR(191) NOT NULL,
    "sequence" INTEGER NOT NULL,
    "requestFingerprint" CHAR(64) NOT NULL,

    CONSTRAINT "ai_proposal_actions_pkey" PRIMARY KEY ("scopeId","proposalId","proposalRevision","actionId")
);

-- CreateTable
CREATE TABLE "ai_approved_order_snapshots" (
    "scopeId" VARCHAR(36) NOT NULL,
    "taskId" VARCHAR(36) NOT NULL,
    "proposalId" VARCHAR(36) NOT NULL,
    "proposalRevision" INTEGER NOT NULL,
    "actionId" VARCHAR(191) NOT NULL,
    "actionFingerprint" CHAR(64) NOT NULL,
    "kind" "AiApprovedOrderSnapshotKind" NOT NULL,
    "recordId" VARCHAR(191) NOT NULL,
    "revision" INTEGER NOT NULL,
    "contentHash" CHAR(64) NOT NULL,
    "payload" JSONB NOT NULL,
    "actorKind" "AiActorKind" NOT NULL,
    "actorId" VARCHAR(191) NOT NULL,
    "audience" "AiAudience" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_approved_order_snapshots_pkey" PRIMARY KEY ("scopeId","recordId","revision")
);

-- CreateTable
CREATE TABLE "ai_approvals" (
    "id" VARCHAR(36) NOT NULL,
    "scopeId" VARCHAR(36) NOT NULL,
    "taskId" VARCHAR(36) NOT NULL,
    "proposalId" VARCHAR(36) NOT NULL,
    "proposalRevision" INTEGER NOT NULL,
    "payloadHash" CHAR(64) NOT NULL,
    "audience" "AiAudience" NOT NULL,
    "actorKind" "AiActorKind" NOT NULL,
    "actorId" VARCHAR(191) NOT NULL,
    "decision" "AiApprovalDecision" NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_approvals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_approval_consumptions" (
    "scopeId" VARCHAR(36) NOT NULL,
    "taskId" VARCHAR(36) NOT NULL,
    "actionId" VARCHAR(191) NOT NULL,
    "approvalId" VARCHAR(36) NOT NULL,
    "proposalId" VARCHAR(36) NOT NULL,
    "proposalRevision" INTEGER NOT NULL,
    "actionFingerprint" CHAR(64) NOT NULL,
    "businessIdempotencyKey" VARCHAR(191) NOT NULL,
    "status" "AiApprovalConsumptionStatus" NOT NULL DEFAULT 'reserved',
    "resultRef" VARCHAR(191),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_approval_consumptions_pkey" PRIMARY KEY ("scopeId","taskId","actionId")
);

-- CreateTable
CREATE TABLE "ai_approval_reprepares" (
    "id" VARCHAR(36) NOT NULL,
    "scopeId" VARCHAR(36) NOT NULL,
    "operationKey" VARCHAR(191) NOT NULL,
    "commandHash" CHAR(64) NOT NULL,
    "actorId" VARCHAR(191) NOT NULL,
    "audience" "AiAudience" NOT NULL,
    "originalTaskId" VARCHAR(36) NOT NULL,
    "originalProposalId" VARCHAR(36) NOT NULL,
    "originalRevision" INTEGER NOT NULL,
    "originalPayloadHash" CHAR(64) NOT NULL,
    "originalActionId" VARCHAR(191) NOT NULL,
    "originalFingerprint" CHAR(64) NOT NULL,
    "replacementTaskId" VARCHAR(36) NOT NULL,
    "replacementRunId" VARCHAR(36) NOT NULL,
    "replacementActionId" VARCHAR(191) NOT NULL,
    "replacementFingerprint" CHAR(64) NOT NULL,
    "replacementInputRef" VARCHAR(36) NOT NULL,
    "originalInputRef" VARCHAR(191) NOT NULL,
    "quoteSelectionRef" VARCHAR(36) NOT NULL,
    "planHash" CHAR(64) NOT NULL,
    "proofHash" CHAR(64) NOT NULL,
    "replacementProposalId" VARCHAR(36) NOT NULL,
    "replacementRevision" INTEGER NOT NULL,
    "replacementPayloadHash" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_approval_reprepares_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_task_events" (
    "cursor" BIGINT NOT NULL,
    "scopeId" VARCHAR(36) NOT NULL,
    "taskId" VARCHAR(36) NOT NULL,
    "taskRevision" INTEGER NOT NULL,
    "type" VARCHAR(32) NOT NULL,
    "payload" JSONB NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_task_events_pkey" PRIMARY KEY ("scopeId","taskId","cursor")
);

-- CreateTable
CREATE TABLE "ai_gateway_price_records" (
    "id" CHAR(64) NOT NULL,
    "scopeId" VARCHAR(36) NOT NULL,
    "configurationHash" CHAR(64) NOT NULL,
    "priceVersion" VARCHAR(64) NOT NULL,
    "sourceReference" VARCHAR(191) NOT NULL,
    "payloadHash" CHAR(64) NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_gateway_price_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_gateway_input_bound_records" (
    "id" CHAR(64) NOT NULL,
    "scopeId" VARCHAR(36) NOT NULL,
    "invocationId" VARCHAR(36) NOT NULL,
    "priceRecordId" CHAR(64) NOT NULL,
    "payloadHash" CHAR(64) NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_gateway_input_bound_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_data_erasures" (
    "id" CHAR(64) NOT NULL,
    "tenantId" VARCHAR(191) NOT NULL,
    "workspaceId" VARCHAR(191) NOT NULL,
    "kind" VARCHAR(24) NOT NULL,
    "resourceId" VARCHAR(191) NOT NULL,
    "policyVersion" VARCHAR(64) NOT NULL,
    "targetHash" CHAR(64) NOT NULL,
    "state" VARCHAR(24) NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "erasedAt" TIMESTAMP(3),

    CONSTRAINT "ai_data_erasures_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ai_desktop_business_operations_created_idx" ON "ai_desktop_business_policy_operations"("tenantId", "workspaceId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ai_model_config_operation_original_key" ON "ai_model_configuration_operations"("scopeId", "scopeKind", "targetId", "operationKey");

-- CreateIndex
CREATE UNIQUE INDEX "ai_model_config_operation_revision_key" ON "ai_model_configuration_operations"("scopeId", "scopeKind", "targetId", "resultRevision");

-- CreateIndex
CREATE INDEX "ai_provider_profiles_route_idx" ON "ai_provider_profiles"("scopeKind", "serviceMode", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "ai_provider_profiles_scope_key" ON "ai_provider_profiles"("scopeId", "scopeKind", "profileKey");

-- CreateIndex
CREATE UNIQUE INDEX "ai_provider_profiles_scope_role" ON "ai_provider_profiles"("scopeId", "scopeKind", "role");

-- CreateIndex
CREATE INDEX "ai_text_capability_profile_idx" ON "ai_text_capability_receipts"("profileId");

-- CreateIndex
CREATE UNIQUE INDEX "ai_text_capability_scope_operation_key" ON "ai_text_capability_receipts"("scopeId", "operationId");

-- CreateIndex
CREATE INDEX "ai_provider_capability_evidence_route_idx" ON "ai_provider_capability_evidence"("scopeId", "scopeKind", "capability", "observedRevision");

-- CreateIndex
CREATE UNIQUE INDEX "ai_provider_capability_evidence_profile_capability_key" ON "ai_provider_capability_evidence"("profileId", "capability");

-- CreateIndex
CREATE UNIQUE INDEX "ai_invocation_admission_platform_dedup_key" ON "ai_invocation_admissions"("platformDedupKey");

-- CreateIndex
CREATE INDEX "ai_invocation_admission_scope_status_idx" ON "ai_invocation_admissions"("tenantId", "workspaceId", "status");

-- CreateIndex
CREATE INDEX "ai_invocation_admission_expiry_idx" ON "ai_invocation_admissions"("status", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "ai_invocation_admission_scope_id" ON "ai_invocation_admissions"("tenantId", "workspaceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_invocation_admission_tenant_call_key" ON "ai_invocation_admissions"("tenantId", "callId");

-- CreateIndex
CREATE INDEX "ai_usage_reservation_scope_status_idx" ON "ai_usage_reservations"("tenantId", "workspaceId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ai_usage_reservation_tenant_key" ON "ai_usage_reservations"("tenantId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "ai_usage_reservation_tenant_call_key" ON "ai_usage_reservations"("tenantId", "callId");

-- CreateIndex
CREATE INDEX "ai_usage_ledger_tenant_created_idx" ON "ai_usage_ledger_entries"("tenantId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ai_usage_ledger_reservation_event_key" ON "ai_usage_ledger_entries"("reservationId", "eventKey");

-- CreateIndex
CREATE INDEX "ai_gateway_invocations_task_run_idx" ON "ai_gateway_invocations"("scopeId", "taskId", "runId");

-- CreateIndex
CREATE INDEX "ai_gateway_invocations_created_idx" ON "ai_gateway_invocations"("scopeId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_gateway_invocations_scope_task_id" ON "ai_gateway_invocations"("scopeId", "taskId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_gateway_invocations_scope_call_key" ON "ai_gateway_invocations"("scopeId", "callId");

-- CreateIndex
CREATE UNIQUE INDEX "ai_gateway_invocations_scope_step_key" ON "ai_gateway_invocations"("scopeId", "stepId");

-- CreateIndex
CREATE INDEX "ai_gateway_tool_calls_step_idx" ON "ai_gateway_tool_call_bindings"("scopeId", "taskId", "runId", "stepId");

-- CreateIndex
CREATE UNIQUE INDEX "ai_gateway_accounting_receipts_invocationId_key" ON "ai_gateway_accounting_receipts"("invocationId");

-- CreateIndex
CREATE UNIQUE INDEX "ai_gateway_accounting_receipts_reservationId_key" ON "ai_gateway_accounting_receipts"("reservationId");

-- CreateIndex
CREATE UNIQUE INDEX "ai_gateway_accounting_receipts_admissionId_key" ON "ai_gateway_accounting_receipts"("admissionId");

-- CreateIndex
CREATE INDEX "ai_gateway_accounting_scope_state_idx" ON "ai_gateway_accounting_receipts"("scopeId", "state");

-- CreateIndex
CREATE INDEX "ai_task_execution_charges_status_idx" ON "ai_task_execution_charges"("scopeId", "taskId", "status");

-- CreateIndex
CREATE INDEX "ai_task_execution_charges_run_idx" ON "ai_task_execution_charges"("scopeId", "taskId", "runId");

-- CreateIndex
CREATE INDEX "ai_task_run_preparations_run_idx" ON "ai_task_run_preparations"("scopeId", "taskId", "runId");

-- CreateIndex
CREATE UNIQUE INDEX "ai_task_run_preparations_generation_key" ON "ai_task_run_preparations"("scopeId", "taskId", "runId", "fencingToken");

-- CreateIndex
CREATE INDEX "ai_task_run_overheads_run_idx" ON "ai_task_run_overheads"("scopeId", "taskId", "runId");

-- CreateIndex
CREATE UNIQUE INDEX "ai_task_run_plans_hash_key" ON "ai_task_run_plans"("scopeId", "taskId", "runId", "planHash");

-- CreateIndex
CREATE INDEX "ai_task_plan_policies_expiry_idx" ON "ai_task_plan_policies"("scopeId", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "ai_task_action_inputs_id_key" ON "ai_task_action_inputs"("scopeId", "taskId", "id");

-- CreateIndex
CREATE INDEX "ai_task_action_policies_expiry_idx" ON "ai_task_action_policies"("scopeId", "expiresAt");

-- CreateIndex
CREATE INDEX "ai_client_materials_scope_expiry" ON "ai_client_scene_materials"("tenantId", "workspaceId", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "ai_client_materials_operation_key" ON "ai_client_scene_materials"("tenantId", "workspaceId", "channel", "principalHash", "operationKey");

-- CreateIndex
CREATE UNIQUE INDEX "ai_client_materials_input_binding" ON "ai_client_scene_materials"("id", "tenantId", "workspaceId", "channel", "principalKind", "principalHash");

-- CreateIndex
CREATE UNIQUE INDEX "ai_client_task_policy_scope_scene" ON "ai_client_task_policies"("tenantId", "workspaceId", "channel", "customerType", "sceneCode", "sceneVersion");

-- CreateIndex
CREATE UNIQUE INDEX "ai_client_task_policy_binding" ON "ai_client_task_policies"("id", "tenantId", "workspaceId", "channel", "customerType", "sceneCode", "sceneVersion");

-- CreateIndex
CREATE UNIQUE INDEX "ai_client_task_input_creation" ON "ai_client_task_inputs"("tenantId", "workspaceId", "channel", "principalHash", "creationKey");

-- CreateIndex
CREATE UNIQUE INDEX "ai_booking_draft_material_key" ON "ai_client_booking_drafts"("materialRef");

-- CreateIndex
CREATE INDEX "ai_booking_draft_expiry" ON "ai_client_booking_drafts"("tenantId", "workspaceId", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "ai_booking_draft_binding" ON "ai_client_booking_drafts"("id", "tenantId", "workspaceId", "channel", "principalKind", "principalHash");

-- CreateIndex
CREATE UNIQUE INDEX "ai_booking_operation_key" ON "ai_client_booking_draft_operations"("tenantId", "workspaceId", "channel", "principalHash", "operationKey");

-- CreateIndex
CREATE UNIQUE INDEX "ai_booking_handoff_draft_key" ON "ai_client_booking_handoffs"("draftId");

-- CreateIndex
CREATE INDEX "ai_booking_handoff_expiry" ON "ai_client_booking_handoffs"("tenantId", "workspaceId", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "ai_automation_subject_scope_key" ON "ai_automation_subjects"("tenantId", "workspaceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_automation_policy_scope_key" ON "ai_automation_policies"("tenantId", "workspaceId", "subjectId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_automation_input_creation_key" ON "ai_automation_inputs"("creationKey");

-- CreateIndex
CREATE INDEX "ai_automation_input_status_idx" ON "ai_automation_inputs"("tenantId", "workspaceId", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ai_automation_input_review_target_key" ON "ai_automation_inputs"("tenantId", "workspaceId", "scopeId", "id", "eventId");

-- CreateIndex
CREATE UNIQUE INDEX "ai_automation_input_event_policy_key" ON "ai_automation_inputs"("tenantId", "workspaceId", "policyId", "policyRevision", "eventId");

-- CreateIndex
CREATE UNIQUE INDEX "ai_auto_management_grant_id_key" ON "ai_automation_management_grants"("scopeId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_auto_management_grant_resource_key" ON "ai_automation_management_grants"("scopeId", "actorId", "audience", "action", "resourceHash");

-- CreateIndex
CREATE UNIQUE INDEX "ai_auto_preparation_id_key" ON "ai_automation_policy_preparations"("scopeId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_auto_preparation_operation_key" ON "ai_automation_policy_preparations"("scopeId", "actorId", "audience", "operationKey");

-- CreateIndex
CREATE UNIQUE INDEX "ai_auto_management_operation_prep_key" ON "ai_automation_policy_management_operations"("scopeId", "preparationId");

-- CreateIndex
CREATE UNIQUE INDEX "ai_auto_management_operation_key" ON "ai_automation_policy_management_operations"("scopeId", "actorId", "audience", "operationKey");

-- CreateIndex
CREATE UNIQUE INDEX "ai_automation_review_grant_scope_key" ON "ai_automation_review_grants"("scopeId", "inputId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_automation_review_grant_action_key" ON "ai_automation_review_grants"("scopeId", "actorId", "audience", "inputId", "action", "expectedRevision");

-- CreateIndex
CREATE UNIQUE INDEX "ai_automation_review_operation_key" ON "ai_automation_review_operations"("scopeId", "actorId", "audience", "operationKey");

-- CreateIndex
CREATE UNIQUE INDEX "ai_automation_review_operation_revision_key" ON "ai_automation_review_operations"("scopeId", "inputId", "resultRevision");

-- CreateIndex
CREATE INDEX "ai_failure_outbox_due_idx" ON "ai_business_failure_outbox"("tenantId", "workspaceId", "status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "ai_failure_outbox_inspection_idx" ON "ai_business_failure_outbox"("tenantId", "workspaceId", "inspectionId", "exceptionId");

-- CreateIndex
CREATE INDEX "ai_failure_outbox_fulfillment_idx" ON "ai_business_failure_outbox"("tenantId", "workspaceId", "fulfillmentOrderId");

-- CreateIndex
CREATE INDEX "ai_failure_outbox_config_idx" ON "ai_business_failure_outbox"("tenantId", "workspaceId", "configurationKind", "configurationId", "sectionCode");

-- CreateIndex
CREATE UNIQUE INDEX "ai_failure_outbox_scope_id_key" ON "ai_business_failure_outbox"("tenantId", "workspaceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_failure_outbox_dedup_key" ON "ai_business_failure_outbox"("tenantId", "workspaceId", "deduplicationKey");

-- CreateIndex
CREATE UNIQUE INDEX "ai_kp_authority_scope_key" ON "ai_knowledge_policy_management_authorities"("tenantId", "workspaceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_kp_target_document_key" ON "ai_knowledge_policy_preparation_targets"("documentId");

-- CreateIndex
CREATE UNIQUE INDEX "ai_kp_target_session_key" ON "ai_knowledge_policy_preparation_targets"("uploadSessionId");

-- CreateIndex
CREATE UNIQUE INDEX "ai_kp_target_attachment_key" ON "ai_knowledge_policy_preparation_targets"("attachmentId");

-- CreateIndex
CREATE UNIQUE INDEX "ai_kp_target_operation_key" ON "ai_knowledge_policy_preparation_targets"("tenantId", "workspaceId", "managerId", "operationKey");

-- CreateIndex
CREATE UNIQUE INDEX "ai_kp_preparation_commit_slot_key" ON "ai_knowledge_policy_preparations"("commitSlot");

-- CreateIndex
CREATE UNIQUE INDEX "ai_kp_preparation_scope_key" ON "ai_knowledge_policy_preparations"("tenantId", "workspaceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_kp_preparation_operation_key" ON "ai_knowledge_policy_preparations"("tenantId", "workspaceId", "actorId", "audience", "operationKey");

-- CreateIndex
CREATE UNIQUE INDEX "ai_kp_operation_preparation_key" ON "ai_knowledge_policy_management_operations"("tenantId", "workspaceId", "preparationId");

-- CreateIndex
CREATE UNIQUE INDEX "ai_kp_operation_original_key" ON "ai_knowledge_policy_management_operations"("tenantId", "workspaceId", "actorId", "audience", "operationKey");

-- CreateIndex
CREATE UNIQUE INDEX "ai_kp_operation_policy_revision_key" ON "ai_knowledge_policy_management_operations"("policyKeyHash", "resultRevision");

-- CreateIndex
CREATE UNIQUE INDEX "ai_task_result_artifacts_input_basis_key" ON "ai_task_result_artifacts"("scopeId", "taskId", "runId", "stepId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_result_artifact_step_generation_key" ON "ai_task_result_artifacts"("scopeId", "taskId", "runId", "stepId", "fencingToken");

-- CreateIndex
CREATE UNIQUE INDEX "ai_exec_phase_start_identity_key" ON "ai_task_execution_phase_starts"("scopeId", "taskId", "runId", "stepId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_exec_phase_start_sequence_key" ON "ai_task_execution_phase_starts"("scopeId", "taskId", "stepId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "ai_exec_phase_start_previous_key" ON "ai_task_execution_phase_starts"("scopeId", "taskId", "previousReceiptId");

-- CreateIndex
CREATE UNIQUE INDEX "ai_exec_phase_receipt_phase_key" ON "ai_task_execution_phase_receipts"("scopeId", "taskId", "phaseId");

-- CreateIndex
CREATE UNIQUE INDEX "ai_exec_phase_receipt_identity_key" ON "ai_task_execution_phase_receipts"("scopeId", "taskId", "runId", "stepId", "id");

-- CreateIndex
CREATE INDEX "ai_task_input_requests_pending_idx" ON "ai_task_input_requests"("scopeId", "taskId", "status", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "ai_task_input_requests_plan_key" ON "ai_task_input_requests"("scopeId", "taskId", "id", "planHash");

-- CreateIndex
CREATE UNIQUE INDEX "ai_task_input_requests_pause_key" ON "ai_task_input_requests"("scopeId", "taskId", "runId", "stepId", "planHash");

-- CreateIndex
CREATE UNIQUE INDEX "ai_task_input_receipts_request_key" ON "ai_task_input_receipts"("scopeId", "taskId", "requestId");

-- CreateIndex
CREATE UNIQUE INDEX "ai_task_input_receipts_request_plan_key" ON "ai_task_input_receipts"("scopeId", "taskId", "requestId", "planHash");

-- CreateIndex
CREATE UNIQUE INDEX "ai_task_input_receipts_submission_key" ON "ai_task_input_receipts"("scopeId", "taskId", "submissionKey");

-- CreateIndex
CREATE INDEX "ai_budget_policy_route_idx" ON "ai_budget_policies"("scopeKind", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "ai_budget_policy_scope_scene_key" ON "ai_budget_policies"("scopeId", "scopeKind", "sceneCode");

-- CreateIndex
CREATE INDEX "ai_budget_reservation_policy_status_idx" ON "ai_budget_reservations"("scopeId", "scopeKind", "sceneCode", "status");

-- CreateIndex
CREATE INDEX "ai_budget_reservation_scope_status_idx" ON "ai_budget_reservations"("tenantId", "workspaceId", "status");

-- CreateIndex
CREATE INDEX "ai_budget_reservation_credit_idx" ON "ai_budget_reservations"("tenantId", "unitKind", "moneyCurrency", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ai_budget_reservation_scope_id" ON "ai_budget_reservations"("scopeId", "scopeKind", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_budget_reservation_scope_key" ON "ai_budget_reservations"("scopeId", "scopeKind", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "ai_budget_reservation_call_key" ON "ai_budget_reservations"("scopeId", "scopeKind", "callId");

-- CreateIndex
CREATE INDEX "ai_credit_request_tenant_state_idx" ON "ai_tenant_ai_credit_requests"("tenantId", "state", "createdAt");

-- CreateIndex
CREATE INDEX "ai_credit_request_pending_idx" ON "ai_tenant_ai_credit_requests"("state", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ai_credit_request_operation_key" ON "ai_tenant_ai_credit_requests"("tenantId", "requestedBy", "operationKey");

-- CreateIndex
CREATE UNIQUE INDEX "ai_credit_decision_operation_key" ON "ai_tenant_ai_credit_requests"("decidedBy", "decisionOperationKey");

-- CreateIndex
CREATE INDEX "ai_budget_ledger_scope_created_idx" ON "ai_budget_ledger_entries"("scopeId", "scopeKind", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ai_budget_ledger_reservation_event_key" ON "ai_budget_ledger_entries"("reservationId", "eventKey");

-- CreateIndex
CREATE INDEX "ai_budget_allocation_policy_idx" ON "ai_budget_allocations"("policyId");

-- CreateIndex
CREATE INDEX "ai_inspection_draft_list_idx" ON "ai_inspection_drafts"("tenantId", "workspaceId", "ownerId", "audience", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_inspection_draft_scope_key" ON "ai_inspection_drafts"("id", "tenantId", "workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "ai_inspection_draft_action_key" ON "ai_inspection_drafts"("tenantId", "workspaceId", "submissionActionId");

-- CreateIndex
CREATE INDEX "ai_inspection_operation_draft_idx" ON "ai_inspection_operations"("draftId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ai_inspection_operation_scope_key" ON "ai_inspection_operations"("tenantId", "workspaceId", "operationId");

-- CreateIndex
CREATE INDEX "ai_inspection_evidence_target_idx" ON "ai_inspection_evidence_bindings"("tenantId", "workspaceId", "orderId", "allocationId");

-- CreateIndex
CREATE UNIQUE INDEX "ai_inspection_evidence_revision_key" ON "ai_inspection_evidence_bindings"("tenantId", "workspaceId", "attachmentId", "attachmentRevision");

-- CreateIndex
CREATE INDEX "ai_knowledge_documents_scope_status_idx" ON "ai_knowledge_documents"("tenantId", "workspaceId", "status");

-- CreateIndex
CREATE INDEX "ai_knowledge_versions_document_status_idx" ON "ai_knowledge_versions"("documentId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ai_knowledge_versions_document_version_key" ON "ai_knowledge_versions"("documentId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "ai_knowledge_chunks_version_index_key" ON "ai_knowledge_chunks"("versionId", "chunkIndex");

-- CreateIndex
CREATE INDEX "ai_knowledge_operations_document_idx" ON "ai_knowledge_operations"("documentId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ai_knowledge_operations_scope_key" ON "ai_knowledge_operations"("tenantId", "workspaceId", "documentId", "operationId");

-- CreateIndex
CREATE UNIQUE INDEX "ai_knowledge_acl_document_subject_key" ON "ai_knowledge_acl"("documentId", "subjectType", "subjectId");

-- CreateIndex
CREATE INDEX "ai_knowledge_index_scope_status_idx" ON "ai_knowledge_index_generations"("tenantId", "workspaceId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ai_knowledge_index_scope_generation_key" ON "ai_knowledge_index_generations"("tenantId", "workspaceId", "generation");

-- CreateIndex
CREATE INDEX "ai_memory_subject_scope_idx" ON "ai_structured_memories"("tenantId", "workspaceId", "subjectType", "subjectId", "status");

-- CreateIndex
CREATE INDEX "ai_memory_operations_memory_idx" ON "ai_memory_operations"("memoryId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ai_memory_operations_scope_key" ON "ai_memory_operations"("tenantId", "workspaceId", "memoryId", "operationId");

-- CreateIndex
CREATE INDEX "ai_human_confirmation_subject_idx" ON "ai_human_confirmations"("tenantId", "workspaceId", "subjectId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ai_human_confirmation_tenant_key" ON "ai_human_confirmations"("tenantId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "ai_conversations_owner_page" ON "ai_conversations"("scopeId", "ownerId", "status", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_conversations_owner_key" ON "ai_conversations"("scopeId", "ownerId", "id");

-- CreateIndex
CREATE INDEX "ai_conversation_turn_page" ON "ai_conversation_turns"("scopeId", "ownerId", "conversationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_conversation_turn_admission" ON "ai_conversation_turns"("scopeId", "ownerId", "conversationId", "admissionKey");

-- CreateIndex
CREATE UNIQUE INDEX "ai_conversation_turn_original" ON "ai_conversation_turns"("scopeId", "originalRequestId");

-- CreateIndex
CREATE INDEX "ai_original_requests_owner" ON "ai_task_original_requests"("scopeId", "audience", "ownerKind", "ownerId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ai_original_requests_scope_id" ON "ai_task_original_requests"("scopeId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_original_requests_request_key" ON "ai_task_original_requests"("scopeId", "audience", "ownerKind", "ownerId", "requestKey");

-- CreateIndex
CREATE INDEX "ai_quote_selection_active" ON "ai_task_quote_selections"("scopeId", "taskId", "runId", "supersededAt");

-- CreateIndex
CREATE UNIQUE INDEX "ai_quote_selection_key" ON "ai_task_quote_selections"("scopeId", "audience", "ownerKind", "ownerId", "selectionKey");

-- CreateIndex
CREATE UNIQUE INDEX "ai_quote_selection_revision" ON "ai_task_quote_selections"("scopeId", "taskId", "runId", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "ai_scopes_key" ON "ai_scopes"("scopeKey");

-- CreateIndex
CREATE INDEX "ai_scopes_tenant_workspace" ON "ai_scopes"("tenantId", "workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "ai_scopes_id_workspace_key" ON "ai_scopes"("id", "tenantId", "workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "ai_scopes_id_kind" ON "ai_scopes"("id", "kind");

-- CreateIndex
CREATE INDEX "ai_legacy_b02_scopes_owner" ON "ai_legacy_b02_scopes"("tenantId", "workspaceId");

-- CreateIndex
CREATE INDEX "ai_tasks_trace" ON "ai_tasks"("traceId");

-- CreateIndex
CREATE INDEX "ai_tasks_owner" ON "ai_tasks"("scopeId", "audience", "ownerKind", "ownerId", "createdAt");

-- CreateIndex
CREATE INDEX "ai_tasks_status" ON "ai_tasks"("scopeId", "status", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ai_tasks_scope_id" ON "ai_tasks"("scopeId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_tasks_scope_actor_kind" ON "ai_tasks"("scopeId", "id", "ownerKind");

-- CreateIndex
CREATE UNIQUE INDEX "ai_tasks_creation_key" ON "ai_tasks"("scopeId", "audience", "ownerKind", "ownerId", "creationKey");

-- CreateIndex
CREATE INDEX "ai_runs_resource_origin_idx" ON "ai_runs"("scopeId", "taskId", "resourceOriginRunId");

-- CreateIndex
CREATE INDEX "ai_runs_recovery" ON "ai_runs"("status", "leaseExpiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "ai_runs_input_receipt_key" ON "ai_runs"("scopeId", "taskId", "inputReceiptId");

-- CreateIndex
CREATE UNIQUE INDEX "ai_runs_scope_task_id" ON "ai_runs"("scopeId", "taskId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_runs_sequence" ON "ai_runs"("scopeId", "taskId", "sequence");

-- CreateIndex
CREATE INDEX "ai_steps_task_status" ON "ai_steps"("scopeId", "taskId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ai_steps_scope_task_id" ON "ai_steps"("scopeId", "taskId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_steps_action" ON "ai_steps"("scopeId", "taskId", "actionId");

-- CreateIndex
CREATE UNIQUE INDEX "ai_steps_action_fingerprint" ON "ai_steps"("scopeId", "taskId", "actionId", "requestFingerprint");

-- CreateIndex
CREATE UNIQUE INDEX "ai_steps_sequence" ON "ai_steps"("scopeId", "runId", "sequence");

-- CreateIndex
CREATE INDEX "ai_proposals_task_status" ON "ai_proposals"("scopeId", "taskId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ai_proposals_scope_task_id" ON "ai_proposals"("scopeId", "taskId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_proposal_versions_scope_task" ON "ai_proposal_versions"("scopeId", "taskId", "proposalId", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "ai_proposal_versions_hash" ON "ai_proposal_versions"("scopeId", "taskId", "proposalId", "revision", "payloadHash");

-- CreateIndex
CREATE UNIQUE INDEX "ai_proposal_actions_binding" ON "ai_proposal_actions"("scopeId", "taskId", "proposalId", "proposalRevision", "actionId", "requestFingerprint");

-- CreateIndex
CREATE UNIQUE INDEX "ai_proposal_actions_sequence" ON "ai_proposal_actions"("scopeId", "proposalId", "proposalRevision", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "ai_approved_order_snapshots_action_kind" ON "ai_approved_order_snapshots"("scopeId", "taskId", "proposalId", "proposalRevision", "actionId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "ai_approvals_scope_task_id" ON "ai_approvals"("scopeId", "taskId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_approvals_binding" ON "ai_approvals"("scopeId", "taskId", "id", "proposalId", "proposalRevision");

-- CreateIndex
CREATE UNIQUE INDEX "ai_approvals_actor_decision" ON "ai_approvals"("scopeId", "proposalId", "proposalRevision", "actorKind", "actorId");

-- CreateIndex
CREATE INDEX "ai_consumptions_business_key" ON "ai_approval_consumptions"("scopeId", "businessIdempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "ai_reprepares_operation_key" ON "ai_approval_reprepares"("scopeId", "operationKey");

-- CreateIndex
CREATE UNIQUE INDEX "ai_reprepares_original_key" ON "ai_approval_reprepares"("scopeId", "originalTaskId", "originalProposalId", "originalRevision");

-- CreateIndex
CREATE UNIQUE INDEX "ai_reprepares_replacement_key" ON "ai_approval_reprepares"("scopeId", "replacementTaskId", "replacementActionId");

-- CreateIndex
CREATE UNIQUE INDEX "ai_gateway_price_records_scope_id" ON "ai_gateway_price_records"("scopeId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_gateway_price_records_version" ON "ai_gateway_price_records"("scopeId", "configurationHash", "priceVersion");

-- CreateIndex
CREATE UNIQUE INDEX "ai_gateway_price_records_source" ON "ai_gateway_price_records"("scopeId", "sourceReference");

-- CreateIndex
CREATE UNIQUE INDEX "ai_gateway_input_bounds_invocation" ON "ai_gateway_input_bound_records"("scopeId", "invocationId");

-- CreateIndex
CREATE INDEX "ai_data_erasure_scope_created_idx" ON "ai_data_erasures"("tenantId", "workspaceId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "ai_data_erasure_scope_state_idx" ON "ai_data_erasures"("tenantId", "workspaceId", "state");

-- Foreign-key leading indexes
CREATE INDEX "ai_gateway_invocations_scopeId_taskId_actionId_stepFingerp_idx" ON "ai_gateway_invocations" USING BTREE ("scopeId", "taskId", "actionId", "stepFingerprint");
CREATE INDEX "ai_gateway_accounting_receipts_scopeId_taskId_invocationId_idx" ON "ai_gateway_accounting_receipts" USING BTREE ("scopeId", "taskId", "invocationId");
CREATE INDEX "ai_gateway_accounting_receipts_scopeId_scopeKind_reservati_idx" ON "ai_gateway_accounting_receipts" USING BTREE ("scopeId", "scopeKind", "reservationId");
CREATE INDEX "ai_gateway_accounting_receipts_tenantId_workspaceId_admiss_idx" ON "ai_gateway_accounting_receipts" USING BTREE ("tenantId", "workspaceId", "admissionId");
CREATE INDEX "ai_task_execution_charges_scopeId_taskId_stepId_idx" ON "ai_task_execution_charges" USING BTREE ("scopeId", "taskId", "stepId");
CREATE INDEX "ai_task_execution_charges_scopeId_taskId_gatewayInvocation_idx" ON "ai_task_execution_charges" USING BTREE ("scopeId", "taskId", "gatewayInvocationId");
CREATE INDEX "ai_task_run_preparations_scopeId_taskId_chargeId_idx" ON "ai_task_run_preparations" USING BTREE ("scopeId", "taskId", "chargeId");
CREATE INDEX "ai_task_run_overheads_scopeId_taskId_chargeId_idx" ON "ai_task_run_overheads" USING BTREE ("scopeId", "taskId", "chargeId");
CREATE INDEX "ai_client_task_input_material_idx" ON "ai_client_task_inputs" USING BTREE ("materialRef", "tenantId", "workspaceId", "channel", "principalKind", "principalHash");
CREATE INDEX "ai_client_task_input_policy_idx" ON "ai_client_task_inputs" USING BTREE ("policyId", "tenantId", "workspaceId", "channel", "principalKind", "sceneCode", "sceneVersion");
CREATE INDEX "ai_booking_draft_material_idx" ON "ai_client_booking_drafts" USING BTREE ("materialRef", "tenantId", "workspaceId", "channel", "principalKind", "principalHash");
CREATE INDEX "ai_booking_operation_draft_idx" ON "ai_client_booking_draft_operations" USING BTREE ("draftId", "tenantId", "workspaceId", "channel", "principalKind", "principalHash");
CREATE INDEX "ai_booking_handoff_draft_idx" ON "ai_client_booking_handoffs" USING BTREE ("draftId", "tenantId", "workspaceId", "channel", "principalKind", "principalHash");
CREATE INDEX "ai_automation_input_policy_idx" ON "ai_automation_inputs" USING BTREE ("tenantId", "workspaceId", "subjectId", "policyId");
CREATE INDEX "ai_automation_input_event_idx" ON "ai_automation_inputs" USING BTREE ("tenantId", "workspaceId", "eventId");
CREATE INDEX "ai_automation_input_scope_idx" ON "ai_automation_inputs" USING BTREE ("scopeId", "tenantId", "workspaceId");
CREATE INDEX "ai_automation_input_run_idx" ON "ai_automation_inputs" USING BTREE ("scopeId", "taskId", "runId");
CREATE INDEX "ai_auto_management_grant_scope_idx" ON "ai_automation_management_grants" USING BTREE ("scopeId", "tenantId", "workspaceId");
CREATE INDEX "ai_auto_preparation_scope_idx" ON "ai_automation_policy_preparations" USING BTREE ("scopeId", "tenantId", "workspaceId");
CREATE INDEX "ai_auto_preparation_grant_idx" ON "ai_automation_policy_preparations" USING BTREE ("scopeId", "prepareGrantId");
CREATE INDEX "ai_auto_management_operation_scope_idx" ON "ai_automation_policy_management_operations" USING BTREE ("scopeId", "tenantId", "workspaceId");
CREATE INDEX "ai_auto_management_operation_grant_idx" ON "ai_automation_policy_management_operations" USING BTREE ("scopeId", "grantId");
CREATE INDEX "ai_auto_management_operation_policy_idx" ON "ai_automation_policy_management_operations" USING BTREE ("tenantId", "workspaceId", "subjectId", "policyId");
CREATE INDEX "ai_automation_review_grant_input_idx" ON "ai_automation_review_grants" USING BTREE ("tenantId", "workspaceId", "scopeId", "inputId", "eventId");
CREATE INDEX "ai_automation_review_operation_input_idx" ON "ai_automation_review_operations" USING BTREE ("tenantId", "workspaceId", "scopeId", "inputId", "eventId");
CREATE INDEX "ai_automation_review_operation_grant_idx" ON "ai_automation_review_operations" USING BTREE ("scopeId", "inputId", "grantId");
CREATE INDEX "ai_automation_review_operation_run_idx" ON "ai_automation_review_operations" USING BTREE ("scopeId", "taskId", "runId");
CREATE INDEX "ai_failure_outbox_notification_idx" ON "ai_business_failure_outbox" USING BTREE ("tenantId", "workspaceId", "notificationId");
CREATE INDEX "ai_failure_outbox_refund_idx" ON "ai_business_failure_outbox" USING BTREE ("tenantId", "workspaceId", "refundId");
CREATE INDEX "ai_failure_outbox_inspection_idx_9e95ab9e" ON "ai_business_failure_outbox" USING BTREE ("tenantId", "workspaceId", "inspectionId", "orderId");
CREATE INDEX "ai_failure_outbox_location_idx" ON "ai_business_failure_outbox" USING BTREE ("tenantId", "workspaceId", "locationId");
CREATE INDEX "ai_failure_outbox_config_profile_idx" ON "ai_business_failure_outbox" USING BTREE ("configurationProfileTenantId");
CREATE INDEX "ai_failure_outbox_config_snapshot_idx" ON "ai_business_failure_outbox" USING BTREE ("tenantId", "configurationSnapshotWorkspaceId");
CREATE INDEX "ai_failure_outbox_config_settings_idx" ON "ai_business_failure_outbox" USING BTREE ("tenantId", "configurationSettingsWorkspaceId");
CREATE INDEX "ai_kp_target_authority_idx" ON "ai_knowledge_policy_preparation_targets" USING BTREE ("tenantId", "workspaceId", "authorityId");
CREATE INDEX "ai_kp_preparation_authority_idx" ON "ai_knowledge_policy_preparations" USING BTREE ("tenantId", "workspaceId", "authorityId");
CREATE INDEX "ai_task_result_artifacts_step_idx" ON "ai_task_result_artifacts" USING BTREE ("scopeId", "taskId", "stepId");
CREATE INDEX "ai_exec_phase_start_artifact_idx" ON "ai_task_execution_phase_starts" USING BTREE ("scopeId", "taskId", "runId", "stepId", "originalArtifactId");
CREATE INDEX "ai_exec_phase_start_input_idx" ON "ai_task_execution_phase_starts" USING BTREE ("scopeId", "taskId", "inputRef");
CREATE INDEX "ai_exec_phase_start_plan_idx" ON "ai_task_execution_phase_starts" USING BTREE ("scopeId", "taskId", "runId", "planHash");
CREATE INDEX "ai_exec_phase_start_steps_charge_idx" ON "ai_task_execution_phase_starts" USING BTREE ("scopeId", "taskId", "stepsChargeId");
CREATE INDEX "ai_exec_phase_start_active_charge_idx" ON "ai_task_execution_phase_starts" USING BTREE ("scopeId", "taskId", "activeMsChargeId");
CREATE INDEX "ai_exec_phase_start_output_charge_idx" ON "ai_task_execution_phase_starts" USING BTREE ("scopeId", "taskId", "outputBytesChargeId");
CREATE INDEX "ai_exec_phase_start_previous_idx" ON "ai_task_execution_phase_starts" USING BTREE ("scopeId", "taskId", "runId", "stepId", "previousReceiptId");
CREATE INDEX "ai_exec_phase_start_decision_idx" ON "ai_task_execution_phase_starts" USING BTREE ("scopeId", "taskId", "decisionRef");
CREATE INDEX "ai_exec_phase_receipt_start_idx" ON "ai_task_execution_phase_receipts" USING BTREE ("scopeId", "taskId", "runId", "stepId", "phaseId");
CREATE INDEX "ai_exec_phase_receipt_proposal_idx" ON "ai_task_execution_phase_receipts" USING BTREE ("scopeId", "taskId", "proposalId", "proposalRevision", "reviewedPayloadHash");
CREATE INDEX "ai_exec_phase_receipt_decision_idx" ON "ai_task_execution_phase_receipts" USING BTREE ("scopeId", "taskId", "decisionRef", "proposalId", "proposalRevision");
CREATE INDEX "ai_task_input_requests_plan_idx" ON "ai_task_input_requests" USING BTREE ("scopeId", "taskId", "runId", "planHash");
CREATE INDEX "ai_task_input_requests_basis_idx" ON "ai_task_input_requests" USING BTREE ("scopeId", "taskId", "runId", "stepId", "basisResultRef");
CREATE INDEX "ai_inspection_operations_draft_idx" ON "ai_inspection_operations" USING BTREE ("draftId", "tenantId", "workspaceId");
CREATE INDEX "ai_inspection_evidence_attachment_idx" ON "ai_inspection_evidence_bindings" USING BTREE ("attachmentId");
CREATE INDEX "ai_conversation_operations_scopeId_ownerId_conversationId_idx" ON "ai_conversation_operations" USING BTREE ("scopeId", "ownerId", "conversationId");
CREATE INDEX "ai_task_original_requests_scopeId_previousRequestId_idx" ON "ai_task_original_requests" USING BTREE ("scopeId", "previousRequestId");
CREATE INDEX "ai_task_quote_selections_scopeId_originalRequestId_idx" ON "ai_task_quote_selections" USING BTREE ("scopeId", "originalRequestId");
CREATE INDEX "ai_tasks_scopeId_scopeKind_idx" ON "ai_tasks" USING BTREE ("scopeId", "scopeKind");
CREATE INDEX "ai_runs_scopeId_taskId_actorKind_idx" ON "ai_runs" USING BTREE ("scopeId", "taskId", "actorKind");
CREATE INDEX "ai_steps_scopeId_taskId_runId_idx" ON "ai_steps" USING BTREE ("scopeId", "taskId", "runId");
CREATE INDEX "ai_proposals_scopeId_taskId_id_currentRevision_idx" ON "ai_proposals" USING BTREE ("scopeId", "taskId", "id", "currentRevision");
CREATE INDEX "ai_proposal_actions_scopeId_taskId_actionId_requestFingerp_idx" ON "ai_proposal_actions" USING BTREE ("scopeId", "taskId", "actionId", "requestFingerprint");
CREATE INDEX "ai_approved_order_snapshots_action_idx" ON "ai_approved_order_snapshots" USING BTREE ("scopeId", "taskId", "proposalId", "proposalRevision", "actionId", "actionFingerprint");
CREATE INDEX "ai_approvals_scopeId_taskId_proposalId_proposalRevision_pa_idx" ON "ai_approvals" USING BTREE ("scopeId", "taskId", "proposalId", "proposalRevision", "payloadHash");
CREATE INDEX "ai_approval_consumptions_scopeId_taskId_approvalId_proposa_idx" ON "ai_approval_consumptions" USING BTREE ("scopeId", "taskId", "approvalId", "proposalId", "proposalRevision");
CREATE INDEX "ai_approval_consumptions_scopeId_taskId_proposalId_proposa_idx" ON "ai_approval_consumptions" USING BTREE ("scopeId", "taskId", "proposalId", "proposalRevision", "actionId", "actionFingerprint");
CREATE INDEX "ai_reprepares_original_version_idx" ON "ai_approval_reprepares" USING BTREE ("scopeId", "originalTaskId", "originalProposalId", "originalRevision", "originalPayloadHash");
CREATE INDEX "ai_reprepares_original_action_idx" ON "ai_approval_reprepares" USING BTREE ("scopeId", "originalTaskId", "originalProposalId", "originalRevision", "originalActionId", "originalFingerprint");
CREATE INDEX "ai_reprepares_replacement_run_idx" ON "ai_approval_reprepares" USING BTREE ("scopeId", "replacementTaskId", "replacementRunId");
CREATE INDEX "ai_reprepares_replacement_step_idx" ON "ai_approval_reprepares" USING BTREE ("scopeId", "replacementTaskId", "replacementActionId", "replacementFingerprint");
CREATE INDEX "ai_reprepares_replacement_version_idx" ON "ai_approval_reprepares" USING BTREE ("scopeId", "replacementTaskId", "replacementProposalId", "replacementRevision", "replacementPayloadHash");
CREATE INDEX "ai_gateway_input_bound_records_scopeId_priceRecordId_idx" ON "ai_gateway_input_bound_records" USING BTREE ("scopeId", "priceRecordId");

-- AddForeignKey
ALTER TABLE "ai_tenant_model_configurations" ADD CONSTRAINT "ai_tenant_model_configurations_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_model_configuration_operations" ADD CONSTRAINT "ai_model_configuration_operations_scopeId_scopeKind_fkey" FOREIGN KEY ("scopeId", "scopeKind") REFERENCES "ai_scopes"("id", "kind") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_provider_profiles" ADD CONSTRAINT "ai_provider_profiles_scopeId_scopeKind_fkey" FOREIGN KEY ("scopeId", "scopeKind") REFERENCES "ai_scopes"("id", "kind") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_text_capability_receipts" ADD CONSTRAINT "ai_text_capability_profile_fk" FOREIGN KEY ("profileId") REFERENCES "ai_provider_profiles"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_platform_model_connections" ADD CONSTRAINT "ai_platform_model_connections_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "ai_provider_profiles"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_provider_capability_evidence" ADD CONSTRAINT "ai_provider_capability_evidence_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "ai_provider_profiles"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_gateway_invocations" ADD CONSTRAINT "ai_gateway_invocations_scopeId_taskId_actionId_stepFingerp_fkey" FOREIGN KEY ("scopeId", "taskId", "actionId", "stepFingerprint") REFERENCES "ai_steps"("scopeId", "taskId", "actionId", "requestFingerprint") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_gateway_invocations" ADD CONSTRAINT "ai_gateway_invocations_scopeId_taskId_runId_fkey" FOREIGN KEY ("scopeId", "taskId", "runId") REFERENCES "ai_runs"("scopeId", "taskId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_gateway_tool_call_bindings" ADD CONSTRAINT "ai_gateway_tool_calls_invocation_fkey" FOREIGN KEY ("scopeId", "taskId", "invocationId") REFERENCES "ai_gateway_invocations"("scopeId", "taskId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_gateway_accounting_receipts" ADD CONSTRAINT "ai_gateway_accounting_receipts_scopeId_taskId_invocationId_fkey" FOREIGN KEY ("scopeId", "taskId", "invocationId") REFERENCES "ai_gateway_invocations"("scopeId", "taskId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_gateway_accounting_receipts" ADD CONSTRAINT "ai_gateway_accounting_receipts_scopeId_scopeKind_reservati_fkey" FOREIGN KEY ("scopeId", "scopeKind", "reservationId") REFERENCES "ai_budget_reservations"("scopeId", "scopeKind", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_gateway_accounting_receipts" ADD CONSTRAINT "ai_gateway_accounting_receipts_tenantId_workspaceId_admiss_fkey" FOREIGN KEY ("tenantId", "workspaceId", "admissionId") REFERENCES "ai_invocation_admissions"("tenantId", "workspaceId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_execution_budgets" ADD CONSTRAINT "ai_task_execution_budgets_scopeId_taskId_fkey" FOREIGN KEY ("scopeId", "taskId") REFERENCES "ai_tasks"("scopeId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_execution_charges" ADD CONSTRAINT "ai_task_execution_charges_scopeId_taskId_fkey" FOREIGN KEY ("scopeId", "taskId") REFERENCES "ai_task_execution_budgets"("scopeId", "taskId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_execution_charges" ADD CONSTRAINT "ai_task_execution_charges_scopeId_taskId_runId_fkey" FOREIGN KEY ("scopeId", "taskId", "runId") REFERENCES "ai_runs"("scopeId", "taskId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_execution_charges" ADD CONSTRAINT "ai_task_execution_charges_scopeId_taskId_stepId_fkey" FOREIGN KEY ("scopeId", "taskId", "stepId") REFERENCES "ai_steps"("scopeId", "taskId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_execution_charges" ADD CONSTRAINT "ai_task_execution_charges_scopeId_taskId_gatewayInvocation_fkey" FOREIGN KEY ("scopeId", "taskId", "gatewayInvocationId") REFERENCES "ai_gateway_invocations"("scopeId", "taskId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_run_preparations" ADD CONSTRAINT "ai_task_run_preparations_scopeId_taskId_runId_fkey" FOREIGN KEY ("scopeId", "taskId", "runId") REFERENCES "ai_runs"("scopeId", "taskId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_run_preparations" ADD CONSTRAINT "ai_task_run_preparations_scopeId_taskId_chargeId_fkey" FOREIGN KEY ("scopeId", "taskId", "chargeId") REFERENCES "ai_task_execution_charges"("scopeId", "taskId", "chargeId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_run_overheads" ADD CONSTRAINT "ai_task_run_overheads_scopeId_taskId_runId_fkey" FOREIGN KEY ("scopeId", "taskId", "runId") REFERENCES "ai_runs"("scopeId", "taskId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_run_overheads" ADD CONSTRAINT "ai_task_run_overheads_scopeId_taskId_chargeId_fkey" FOREIGN KEY ("scopeId", "taskId", "chargeId") REFERENCES "ai_task_execution_charges"("scopeId", "taskId", "chargeId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_run_plans" ADD CONSTRAINT "ai_task_run_plans_run_fkey" FOREIGN KEY ("scopeId", "taskId", "runId") REFERENCES "ai_runs"("scopeId", "taskId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_plan_policies" ADD CONSTRAINT "ai_task_plan_policies_scope_fkey" FOREIGN KEY ("scopeId") REFERENCES "ai_scopes"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_action_inputs" ADD CONSTRAINT "ai_task_action_inputs_run_fkey" FOREIGN KEY ("scopeId", "taskId", "runId") REFERENCES "ai_runs"("scopeId", "taskId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_action_policies" ADD CONSTRAINT "ai_task_action_policies_task_fkey" FOREIGN KEY ("scopeId", "taskId") REFERENCES "ai_tasks"("scopeId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_client_scene_materials" ADD CONSTRAINT "ai_client_materials_workspace_fk" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_client_task_policies" ADD CONSTRAINT "ai_client_task_policy_workspace_fk" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_client_task_inputs" ADD CONSTRAINT "ai_client_task_input_material_fk" FOREIGN KEY ("materialRef", "tenantId", "workspaceId", "channel", "principalKind", "principalHash") REFERENCES "ai_client_scene_materials"("id", "tenantId", "workspaceId", "channel", "principalKind", "principalHash") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_client_task_inputs" ADD CONSTRAINT "ai_client_task_input_policy_fk" FOREIGN KEY ("policyId", "tenantId", "workspaceId", "channel", "principalKind", "sceneCode", "sceneVersion") REFERENCES "ai_client_task_policies"("id", "tenantId", "workspaceId", "channel", "customerType", "sceneCode", "sceneVersion") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_client_booking_drafts" ADD CONSTRAINT "ai_booking_draft_material_fk" FOREIGN KEY ("materialRef", "tenantId", "workspaceId", "channel", "principalKind", "principalHash") REFERENCES "ai_client_scene_materials"("id", "tenantId", "workspaceId", "channel", "principalKind", "principalHash") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_client_booking_draft_operations" ADD CONSTRAINT "ai_booking_operation_draft_fk" FOREIGN KEY ("draftId", "tenantId", "workspaceId", "channel", "principalKind", "principalHash") REFERENCES "ai_client_booking_drafts"("id", "tenantId", "workspaceId", "channel", "principalKind", "principalHash") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_client_booking_handoffs" ADD CONSTRAINT "ai_booking_handoff_draft_fk" FOREIGN KEY ("draftId", "tenantId", "workspaceId", "channel", "principalKind", "principalHash") REFERENCES "ai_client_booking_drafts"("id", "tenantId", "workspaceId", "channel", "principalKind", "principalHash") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_automation_subjects" ADD CONSTRAINT "ai_automation_subject_workspace_fk" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_automation_policies" ADD CONSTRAINT "ai_automation_policy_subject_fk" FOREIGN KEY ("tenantId", "workspaceId", "subjectId") REFERENCES "ai_automation_subjects"("tenantId", "workspaceId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_automation_inputs" ADD CONSTRAINT "ai_automation_input_policy_fk" FOREIGN KEY ("tenantId", "workspaceId", "subjectId", "policyId") REFERENCES "ai_automation_policies"("tenantId", "workspaceId", "subjectId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_automation_inputs" ADD CONSTRAINT "ai_automation_input_event_fk" FOREIGN KEY ("tenantId", "workspaceId", "eventId") REFERENCES "ai_business_failure_outbox"("tenantId", "workspaceId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_automation_inputs" ADD CONSTRAINT "ai_automation_input_scope_fk" FOREIGN KEY ("scopeId", "tenantId", "workspaceId") REFERENCES "ai_scopes"("id", "tenantId", "workspaceId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_automation_inputs" ADD CONSTRAINT "ai_automation_input_task_fk" FOREIGN KEY ("scopeId", "taskId") REFERENCES "ai_tasks"("scopeId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_automation_inputs" ADD CONSTRAINT "ai_automation_input_run_fk" FOREIGN KEY ("scopeId", "taskId", "runId") REFERENCES "ai_runs"("scopeId", "taskId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_automation_management_grants" ADD CONSTRAINT "ai_auto_management_grant_scope_fk" FOREIGN KEY ("scopeId", "tenantId", "workspaceId") REFERENCES "ai_scopes"("id", "tenantId", "workspaceId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_automation_policy_preparations" ADD CONSTRAINT "ai_auto_preparation_scope_fk" FOREIGN KEY ("scopeId", "tenantId", "workspaceId") REFERENCES "ai_scopes"("id", "tenantId", "workspaceId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_automation_policy_preparations" ADD CONSTRAINT "ai_auto_preparation_grant_fk" FOREIGN KEY ("scopeId", "prepareGrantId") REFERENCES "ai_automation_management_grants"("scopeId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_automation_policy_management_operations" ADD CONSTRAINT "ai_auto_management_operation_scope_fk" FOREIGN KEY ("scopeId", "tenantId", "workspaceId") REFERENCES "ai_scopes"("id", "tenantId", "workspaceId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_automation_policy_management_operations" ADD CONSTRAINT "ai_auto_management_operation_prep_fk" FOREIGN KEY ("scopeId", "preparationId") REFERENCES "ai_automation_policy_preparations"("scopeId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_automation_policy_management_operations" ADD CONSTRAINT "ai_auto_management_operation_grant_fk" FOREIGN KEY ("scopeId", "grantId") REFERENCES "ai_automation_management_grants"("scopeId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_automation_policy_management_operations" ADD CONSTRAINT "ai_auto_management_operation_subject_fk" FOREIGN KEY ("tenantId", "workspaceId", "subjectId") REFERENCES "ai_automation_subjects"("tenantId", "workspaceId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_automation_policy_management_operations" ADD CONSTRAINT "ai_auto_management_operation_policy_fk" FOREIGN KEY ("tenantId", "workspaceId", "subjectId", "policyId") REFERENCES "ai_automation_policies"("tenantId", "workspaceId", "subjectId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_automation_review_grants" ADD CONSTRAINT "ai_automation_review_grant_input_fk" FOREIGN KEY ("tenantId", "workspaceId", "scopeId", "inputId", "eventId") REFERENCES "ai_automation_inputs"("tenantId", "workspaceId", "scopeId", "id", "eventId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_automation_review_operations" ADD CONSTRAINT "ai_automation_review_operation_input_fk" FOREIGN KEY ("tenantId", "workspaceId", "scopeId", "inputId", "eventId") REFERENCES "ai_automation_inputs"("tenantId", "workspaceId", "scopeId", "id", "eventId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_automation_review_operations" ADD CONSTRAINT "ai_automation_review_operation_grant_fk" FOREIGN KEY ("scopeId", "inputId", "grantId") REFERENCES "ai_automation_review_grants"("scopeId", "inputId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_automation_review_operations" ADD CONSTRAINT "ai_automation_review_operation_task_fk" FOREIGN KEY ("scopeId", "taskId") REFERENCES "ai_tasks"("scopeId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_automation_review_operations" ADD CONSTRAINT "ai_automation_review_operation_run_fk" FOREIGN KEY ("scopeId", "taskId", "runId") REFERENCES "ai_runs"("scopeId", "taskId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_business_failure_outbox" ADD CONSTRAINT "ai_failure_outbox_workspace_fk" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_business_failure_outbox" ADD CONSTRAINT "ai_failure_outbox_notification_fk" FOREIGN KEY ("tenantId", "workspaceId", "notificationId") REFERENCES "rental_notification_logs"("tenantId", "workspaceId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_business_failure_outbox" ADD CONSTRAINT "ai_failure_outbox_refund_fk" FOREIGN KEY ("tenantId", "workspaceId", "refundId") REFERENCES "rental_payment_refunds"("tenantId", "workspaceId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_business_failure_outbox" ADD CONSTRAINT "ai_failure_outbox_inspection_fk" FOREIGN KEY ("tenantId", "workspaceId", "inspectionId", "orderId") REFERENCES "rental_inspection_records"("tenantId", "workspaceId", "id", "orderId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_business_failure_outbox" ADD CONSTRAINT "ai_failure_outbox_fulfillment_fk" FOREIGN KEY ("tenantId", "workspaceId", "fulfillmentOrderId") REFERENCES "rental_orders"("tenantId", "workspaceId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_business_failure_outbox" ADD CONSTRAINT "ai_failure_outbox_location_fk" FOREIGN KEY ("tenantId", "workspaceId", "locationId") REFERENCES "rental_fulfillment_locations"("tenantId", "workspaceId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_business_failure_outbox" ADD CONSTRAINT "ai_failure_outbox_config_profile_fk" FOREIGN KEY ("configurationProfileTenantId") REFERENCES "tenant_rental_profiles"("tenantId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_business_failure_outbox" ADD CONSTRAINT "ai_failure_outbox_config_snapshot_fk" FOREIGN KEY ("tenantId", "configurationSnapshotWorkspaceId") REFERENCES "rental_core_state_snapshots"("tenantId", "workspaceId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_business_failure_outbox" ADD CONSTRAINT "ai_failure_outbox_config_settings_fk" FOREIGN KEY ("tenantId", "configurationSettingsWorkspaceId") REFERENCES "rental_tenant_business_settings"("tenantId", "workspaceId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_knowledge_policy_management_authorities" ADD CONSTRAINT "ai_kp_authority_workspace_fk" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_knowledge_policy_preparation_targets" ADD CONSTRAINT "ai_kp_target_authority_fk" FOREIGN KEY ("tenantId", "workspaceId", "authorityId") REFERENCES "ai_knowledge_policy_management_authorities"("tenantId", "workspaceId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_knowledge_policy_preparations" ADD CONSTRAINT "ai_kp_preparation_authority_fk" FOREIGN KEY ("tenantId", "workspaceId", "authorityId") REFERENCES "ai_knowledge_policy_management_authorities"("tenantId", "workspaceId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_knowledge_policy_management_operations" ADD CONSTRAINT "ai_kp_operation_preparation_fk" FOREIGN KEY ("tenantId", "workspaceId", "preparationId") REFERENCES "ai_knowledge_policy_preparations"("tenantId", "workspaceId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_result_artifacts" ADD CONSTRAINT "ai_task_result_artifacts_step_fkey" FOREIGN KEY ("scopeId", "taskId", "stepId") REFERENCES "ai_steps"("scopeId", "taskId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_execution_phase_starts" ADD CONSTRAINT "ai_exec_phase_start_run_fk" FOREIGN KEY ("scopeId", "taskId", "runId") REFERENCES "ai_runs"("scopeId", "taskId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_execution_phase_starts" ADD CONSTRAINT "ai_exec_phase_start_step_fk" FOREIGN KEY ("scopeId", "taskId", "stepId") REFERENCES "ai_steps"("scopeId", "taskId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_execution_phase_starts" ADD CONSTRAINT "ai_exec_phase_start_artifact_fk" FOREIGN KEY ("scopeId", "taskId", "runId", "stepId", "originalArtifactId") REFERENCES "ai_task_result_artifacts"("scopeId", "taskId", "runId", "stepId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_execution_phase_starts" ADD CONSTRAINT "ai_exec_phase_start_input_fk" FOREIGN KEY ("scopeId", "taskId", "inputRef") REFERENCES "ai_task_action_inputs"("scopeId", "taskId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_execution_phase_starts" ADD CONSTRAINT "ai_exec_phase_start_plan_fk" FOREIGN KEY ("scopeId", "taskId", "runId", "planHash") REFERENCES "ai_task_run_plans"("scopeId", "taskId", "runId", "planHash") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_execution_phase_starts" ADD CONSTRAINT "ai_exec_phase_start_steps_charge_fk" FOREIGN KEY ("scopeId", "taskId", "stepsChargeId") REFERENCES "ai_task_execution_charges"("scopeId", "taskId", "chargeId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_execution_phase_starts" ADD CONSTRAINT "ai_exec_phase_start_active_charge_fk" FOREIGN KEY ("scopeId", "taskId", "activeMsChargeId") REFERENCES "ai_task_execution_charges"("scopeId", "taskId", "chargeId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_execution_phase_starts" ADD CONSTRAINT "ai_exec_phase_start_output_charge_fk" FOREIGN KEY ("scopeId", "taskId", "outputBytesChargeId") REFERENCES "ai_task_execution_charges"("scopeId", "taskId", "chargeId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_execution_phase_starts" ADD CONSTRAINT "ai_exec_phase_start_previous_fk" FOREIGN KEY ("scopeId", "taskId", "runId", "stepId", "previousReceiptId") REFERENCES "ai_task_execution_phase_receipts"("scopeId", "taskId", "runId", "stepId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_execution_phase_starts" ADD CONSTRAINT "ai_exec_phase_start_decision_fk" FOREIGN KEY ("scopeId", "taskId", "decisionRef") REFERENCES "ai_approvals"("scopeId", "taskId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_execution_phase_receipts" ADD CONSTRAINT "ai_exec_phase_receipt_start_fk" FOREIGN KEY ("scopeId", "taskId", "runId", "stepId", "phaseId") REFERENCES "ai_task_execution_phase_starts"("scopeId", "taskId", "runId", "stepId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_execution_phase_receipts" ADD CONSTRAINT "ai_exec_phase_receipt_proposal_fk" FOREIGN KEY ("scopeId", "taskId", "proposalId", "proposalRevision", "reviewedPayloadHash") REFERENCES "ai_proposal_versions"("scopeId", "taskId", "proposalId", "revision", "payloadHash") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_execution_phase_receipts" ADD CONSTRAINT "ai_exec_phase_receipt_decision_fk" FOREIGN KEY ("scopeId", "taskId", "decisionRef", "proposalId", "proposalRevision") REFERENCES "ai_approvals"("scopeId", "taskId", "id", "proposalId", "proposalRevision") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_input_requests" ADD CONSTRAINT "ai_task_input_requests_plan_fkey" FOREIGN KEY ("scopeId", "taskId", "runId", "planHash") REFERENCES "ai_task_run_plans"("scopeId", "taskId", "runId", "planHash") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_input_requests" ADD CONSTRAINT "ai_task_input_requests_basis_fkey" FOREIGN KEY ("scopeId", "taskId", "runId", "stepId", "basisResultRef") REFERENCES "ai_task_result_artifacts"("scopeId", "taskId", "runId", "stepId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_input_receipts" ADD CONSTRAINT "ai_task_input_receipts_request_fkey" FOREIGN KEY ("scopeId", "taskId", "requestId", "planHash") REFERENCES "ai_task_input_requests"("scopeId", "taskId", "id", "planHash") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_budget_policies" ADD CONSTRAINT "ai_budget_policies_scopeId_scopeKind_fkey" FOREIGN KEY ("scopeId", "scopeKind") REFERENCES "ai_scopes"("id", "kind") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_tenant_ai_allowances" ADD CONSTRAINT "ai_tenant_ai_allowances_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_tenant_ai_credit_requests" ADD CONSTRAINT "ai_tenant_ai_credit_requests_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_budget_ledger_entries" ADD CONSTRAINT "ai_budget_ledger_entries_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "ai_budget_reservations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_budget_allocations" ADD CONSTRAINT "ai_budget_allocations_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "ai_budget_reservations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_budget_allocations" ADD CONSTRAINT "ai_budget_allocations_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "ai_budget_policies"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_inspection_drafts" ADD CONSTRAINT "ai_inspection_drafts_workspace_fk" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_inspection_operations" ADD CONSTRAINT "ai_inspection_operations_draft_fk" FOREIGN KEY ("draftId", "tenantId", "workspaceId") REFERENCES "ai_inspection_drafts"("id", "tenantId", "workspaceId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_inspection_evidence_bindings" ADD CONSTRAINT "ai_inspection_evidence_workspace_fk" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_inspection_evidence_bindings" ADD CONSTRAINT "ai_inspection_evidence_attachment_fk" FOREIGN KEY ("attachmentId") REFERENCES "FileAsset"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_knowledge_versions" ADD CONSTRAINT "ai_knowledge_versions_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "ai_knowledge_documents"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_knowledge_chunks" ADD CONSTRAINT "ai_knowledge_chunks_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "ai_knowledge_versions"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_knowledge_operations" ADD CONSTRAINT "ai_knowledge_operations_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "ai_knowledge_documents"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_knowledge_acl" ADD CONSTRAINT "ai_knowledge_acl_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "ai_knowledge_documents"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_conversations" ADD CONSTRAINT "ai_conversations_scopeId_fkey" FOREIGN KEY ("scopeId") REFERENCES "ai_scopes"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_conversation_turns" ADD CONSTRAINT "ai_conversation_turns_scopeId_ownerId_conversationId_fkey" FOREIGN KEY ("scopeId", "ownerId", "conversationId") REFERENCES "ai_conversations"("scopeId", "ownerId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_conversation_turns" ADD CONSTRAINT "ai_conversation_turns_scopeId_originalRequestId_fkey" FOREIGN KEY ("scopeId", "originalRequestId") REFERENCES "ai_task_original_requests"("scopeId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_conversation_operations" ADD CONSTRAINT "ai_conversation_operations_scopeId_ownerId_conversationId_fkey" FOREIGN KEY ("scopeId", "ownerId", "conversationId") REFERENCES "ai_conversations"("scopeId", "ownerId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_original_requests" ADD CONSTRAINT "ai_task_original_requests_scopeId_fkey" FOREIGN KEY ("scopeId") REFERENCES "ai_scopes"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_original_requests" ADD CONSTRAINT "ai_task_original_requests_scopeId_previousRequestId_fkey" FOREIGN KEY ("scopeId", "previousRequestId") REFERENCES "ai_task_original_requests"("scopeId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_quote_selections" ADD CONSTRAINT "ai_task_quote_selections_scopeId_originalRequestId_fkey" FOREIGN KEY ("scopeId", "originalRequestId") REFERENCES "ai_task_original_requests"("scopeId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_quote_selections" ADD CONSTRAINT "ai_task_quote_selections_scopeId_taskId_runId_fkey" FOREIGN KEY ("scopeId", "taskId", "runId") REFERENCES "ai_runs"("scopeId", "taskId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_scopes" ADD CONSTRAINT "ai_scopes_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_scopes" ADD CONSTRAINT "ai_scopes_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_tasks" ADD CONSTRAINT "ai_tasks_scopeId_scopeKind_fkey" FOREIGN KEY ("scopeId", "scopeKind") REFERENCES "ai_scopes"("id", "kind") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_runs" ADD CONSTRAINT "ai_runs_scopeId_taskId_actorKind_fkey" FOREIGN KEY ("scopeId", "taskId", "actorKind") REFERENCES "ai_tasks"("scopeId", "id", "ownerKind") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_runs" ADD CONSTRAINT "ai_runs_input_receipt_fkey" FOREIGN KEY ("scopeId", "taskId", "inputReceiptId") REFERENCES "ai_task_input_receipts"("scopeId", "taskId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_runs" ADD CONSTRAINT "ai_runs_resource_origin_fkey" FOREIGN KEY ("scopeId", "taskId", "resourceOriginRunId") REFERENCES "ai_runs"("scopeId", "taskId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_steps" ADD CONSTRAINT "ai_steps_scopeId_taskId_fkey" FOREIGN KEY ("scopeId", "taskId") REFERENCES "ai_tasks"("scopeId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_steps" ADD CONSTRAINT "ai_steps_scopeId_taskId_runId_fkey" FOREIGN KEY ("scopeId", "taskId", "runId") REFERENCES "ai_runs"("scopeId", "taskId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_proposals" ADD CONSTRAINT "ai_proposals_scopeId_taskId_fkey" FOREIGN KEY ("scopeId", "taskId") REFERENCES "ai_tasks"("scopeId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_proposals" ADD CONSTRAINT "ai_proposals_scopeId_taskId_id_currentRevision_fkey" FOREIGN KEY ("scopeId", "taskId", "id", "currentRevision") REFERENCES "ai_proposal_versions"("scopeId", "taskId", "proposalId", "revision") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_proposal_versions" ADD CONSTRAINT "ai_proposal_versions_scopeId_taskId_proposalId_fkey" FOREIGN KEY ("scopeId", "taskId", "proposalId") REFERENCES "ai_proposals"("scopeId", "taskId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_proposal_actions" ADD CONSTRAINT "ai_proposal_actions_scopeId_taskId_proposalId_proposalRevi_fkey" FOREIGN KEY ("scopeId", "taskId", "proposalId", "proposalRevision") REFERENCES "ai_proposal_versions"("scopeId", "taskId", "proposalId", "revision") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_proposal_actions" ADD CONSTRAINT "ai_proposal_actions_scopeId_taskId_actionId_requestFingerp_fkey" FOREIGN KEY ("scopeId", "taskId", "actionId", "requestFingerprint") REFERENCES "ai_steps"("scopeId", "taskId", "actionId", "requestFingerprint") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_approved_order_snapshots" ADD CONSTRAINT "ai_approved_order_snapshots_action_fkey" FOREIGN KEY ("scopeId", "taskId", "proposalId", "proposalRevision", "actionId", "actionFingerprint") REFERENCES "ai_proposal_actions"("scopeId", "taskId", "proposalId", "proposalRevision", "actionId", "requestFingerprint") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_approvals" ADD CONSTRAINT "ai_approvals_scopeId_taskId_proposalId_proposalRevision_pa_fkey" FOREIGN KEY ("scopeId", "taskId", "proposalId", "proposalRevision", "payloadHash") REFERENCES "ai_proposal_versions"("scopeId", "taskId", "proposalId", "revision", "payloadHash") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_approval_consumptions" ADD CONSTRAINT "ai_approval_consumptions_scopeId_taskId_approvalId_proposa_fkey" FOREIGN KEY ("scopeId", "taskId", "approvalId", "proposalId", "proposalRevision") REFERENCES "ai_approvals"("scopeId", "taskId", "id", "proposalId", "proposalRevision") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_approval_consumptions" ADD CONSTRAINT "ai_approval_consumptions_scopeId_taskId_proposalId_proposa_fkey" FOREIGN KEY ("scopeId", "taskId", "proposalId", "proposalRevision", "actionId", "actionFingerprint") REFERENCES "ai_proposal_actions"("scopeId", "taskId", "proposalId", "proposalRevision", "actionId", "requestFingerprint") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_approval_reprepares" ADD CONSTRAINT "ai_reprepares_original_version_fk" FOREIGN KEY ("scopeId", "originalTaskId", "originalProposalId", "originalRevision", "originalPayloadHash") REFERENCES "ai_proposal_versions"("scopeId", "taskId", "proposalId", "revision", "payloadHash") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_approval_reprepares" ADD CONSTRAINT "ai_reprepares_original_action_fk" FOREIGN KEY ("scopeId", "originalTaskId", "originalProposalId", "originalRevision", "originalActionId", "originalFingerprint") REFERENCES "ai_proposal_actions"("scopeId", "taskId", "proposalId", "proposalRevision", "actionId", "requestFingerprint") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_approval_reprepares" ADD CONSTRAINT "ai_reprepares_replacement_run_fk" FOREIGN KEY ("scopeId", "replacementTaskId", "replacementRunId") REFERENCES "ai_runs"("scopeId", "taskId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_approval_reprepares" ADD CONSTRAINT "ai_reprepares_replacement_step_fk" FOREIGN KEY ("scopeId", "replacementTaskId", "replacementActionId", "replacementFingerprint") REFERENCES "ai_steps"("scopeId", "taskId", "actionId", "requestFingerprint") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_approval_reprepares" ADD CONSTRAINT "ai_reprepares_replacement_version_fk" FOREIGN KEY ("scopeId", "replacementTaskId", "replacementProposalId", "replacementRevision", "replacementPayloadHash") REFERENCES "ai_proposal_versions"("scopeId", "taskId", "proposalId", "revision", "payloadHash") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_events" ADD CONSTRAINT "ai_task_events_scopeId_taskId_fkey" FOREIGN KEY ("scopeId", "taskId") REFERENCES "ai_tasks"("scopeId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_gateway_input_bound_records" ADD CONSTRAINT "ai_gateway_input_bound_records_scopeId_priceRecordId_fkey" FOREIGN KEY ("scopeId", "priceRecordId") REFERENCES "ai_gateway_price_records"("scopeId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Active CHECK constraints (77)
ALTER TABLE "ai_scopes" ADD CONSTRAINT "ai_scopes_shape" CHECK (("kind" = 'platform' AND "tenantId" IS NULL AND "workspaceId" IS NULL AND "scopeKey" = 'platform') OR ("kind" = 'tenant' AND "tenantId" IS NOT NULL AND CHAR_LENGTH("tenantId") > 0 AND "workspaceId" IS NULL AND "scopeKey" = ('tenant:' || CHAR_LENGTH("tenantId")::text || ':' || "tenantId")) OR ("kind" = 'workspace' AND "tenantId" IS NOT NULL AND CHAR_LENGTH("tenantId") > 0 AND "workspaceId" IS NOT NULL AND CHAR_LENGTH("workspaceId") > 0 AND "scopeKey" = ('workspace:' || CHAR_LENGTH("tenantId")::text || ':' || "tenantId" || ':' || CHAR_LENGTH("workspaceId")::text || ':' || "workspaceId")));
ALTER TABLE "ai_tasks" ADD CONSTRAINT "ai_tasks_actor_scope" CHECK (("ownerKind" = 'saas_admin' AND "audience" = 'operator' AND "scopeKind" = 'platform') OR ("ownerKind" = 'user' AND "audience" IN ('operator', 'staff') AND "scopeKind" IN ('tenant', 'workspace')) OR ("ownerKind" = 'customer' AND "audience" = 'client' AND "scopeKind" IN ('tenant', 'workspace')) OR ("ownerKind" = 'automation' AND "audience" = 'automation' AND "scopeKind" IN ('tenant', 'workspace')));
ALTER TABLE "ai_tasks" ADD CONSTRAINT "ai_tasks_policy" CHECK (("ownerKind" = 'automation' AND "policyId" IS NOT NULL AND CHAR_LENGTH("policyId") > 0 AND "policyRevision" IS NOT NULL AND "policyRevision" > 0 AND "policyExpiresAt" IS NOT NULL) OR ("ownerKind" <> 'automation' AND "policyId" IS NULL AND "policyRevision" IS NULL AND "policyExpiresAt" IS NULL));
ALTER TABLE "ai_tasks" ADD CONSTRAINT "ai_tasks_revision_owner" CHECK ("revision" > 0 AND CHAR_LENGTH("ownerId") > 0);
ALTER TABLE "ai_tasks" ADD CONSTRAINT "ai_tasks_cancel_marker" CHECK ("status" <> 'cancel_requested' OR "cancelRequestedAt" IS NOT NULL);
ALTER TABLE "ai_runs" ADD CONSTRAINT "ai_runs_revision_sequence" CHECK ("revision" > 0 AND "sequence" > 0 AND CHAR_LENGTH("actorId") > 0);
ALTER TABLE "ai_runs" ADD CONSTRAINT "ai_runs_lease" CHECK ("fencingToken" >= 0 AND ( ("leaseOwnerId" IS NULL AND "leaseExpiresAt" IS NULL) OR ("leaseOwnerId" IS NOT NULL AND CHAR_LENGTH("leaseOwnerId") > 0 AND "leaseExpiresAt" IS NOT NULL AND "fencingToken" > 0) ));
ALTER TABLE "ai_steps" ADD CONSTRAINT "ai_steps_revision_sequence" CHECK ("revision" > 0 AND "sequence" > 0);
ALTER TABLE "ai_steps" ADD CONSTRAINT "ai_steps_outcome" CHECK (("status" IN ('pending', 'cancelled') AND "effect" = 'none' AND "errorCode" IS NULL) OR ("status" = 'running' AND "effect" IN ('none', 'possible') AND "errorCode" IS NULL) OR ("status" = 'failed' AND "effect" = 'none' AND "errorCode" IS NOT NULL AND CHAR_LENGTH("errorCode") > 0 AND "errorCode" <> 'AI_RESULT_UNKNOWN') OR ("status" = 'succeeded' AND "effect" IN ('none', 'committed') AND "errorCode" IS NULL AND ("effect" = 'none' OR ("resultRef" IS NOT NULL AND CHAR_LENGTH("resultRef") > 0))) OR ("status" = 'unknown' AND "effect" = 'possible' AND "errorCode" IS NOT NULL AND "errorCode" = 'AI_RESULT_UNKNOWN'));
ALTER TABLE "ai_proposals" ADD CONSTRAINT "ai_proposals_current" CHECK ("stateRevision" > 0 AND ("currentRevision" IS NULL OR "currentRevision" > 0) AND ("status" <> 'confirmed' OR "currentRevision" IS NOT NULL));
ALTER TABLE "ai_proposal_versions" ADD CONSTRAINT "ai_proposal_versions_revision" CHECK ("revision" > 0);
ALTER TABLE "ai_proposal_versions" ADD CONSTRAINT "ai_proposal_versions_payload_identity" CHECK (("payload" -> 'proposalId') IS NOT NULL AND jsonb_typeof("payload" -> 'proposalId') = 'string' AND ("payload" ->> 'proposalId') = "proposalId" AND ("payload" -> 'taskId') IS NOT NULL AND jsonb_typeof("payload" -> 'taskId') = 'string' AND ("payload" ->> 'taskId') = "taskId" AND ("payload" -> 'revision') IS NOT NULL AND jsonb_typeof("payload" -> 'revision') = 'number' AND ("payload" ->> 'revision') = ("revision")::text);
ALTER TABLE "ai_proposal_actions" ADD CONSTRAINT "ai_proposal_actions_sequence" CHECK ("proposalRevision" > 0 AND "sequence" > 0);
ALTER TABLE "ai_approvals" ADD CONSTRAINT "ai_approvals_human" CHECK (("actorKind" = 'saas_admin' AND "audience" = 'operator') OR ("actorKind" = 'user' AND "audience" IN ('operator', 'staff')) OR ("actorKind" = 'customer' AND "audience" = 'client'));
ALTER TABLE "ai_approvals" ADD CONSTRAINT "ai_approvals_expiry" CHECK ("proposalRevision" > 0 AND CHAR_LENGTH("actorId") > 0 AND "expiresAt" > "issuedAt");
ALTER TABLE "ai_approval_consumptions" ADD CONSTRAINT "ai_consumptions_result" CHECK ("proposalRevision" > 0 AND CHAR_LENGTH("businessIdempotencyKey") > 0 AND ("status" <> 'committed' OR ("resultRef" IS NOT NULL AND CHAR_LENGTH("resultRef") > 0)));
ALTER TABLE "ai_task_events" ADD CONSTRAINT "ai_task_events_revision" CHECK ("taskRevision" > 0 AND "cursor" > 0);
ALTER TABLE "ai_tasks" ADD CONSTRAINT "ai_tasks_creation_evidence" CHECK (("creationKey" IS NULL AND "creationFingerprint" IS NULL AND "inputRevision" IS NULL AND "inputHash" IS NULL) OR ("creationKey" IS NOT NULL AND CHAR_LENGTH("creationKey") > 0 AND "creationFingerprint" IS NOT NULL AND CHAR_LENGTH("creationFingerprint") = 64 AND "inputRef" IS NOT NULL AND CHAR_LENGTH("inputRef") > 0 AND "inputRevision" IS NOT NULL AND "inputRevision" > 0 AND "inputHash" IS NOT NULL AND CHAR_LENGTH("inputHash") = 64));
ALTER TABLE "ai_task_original_requests" ADD CONSTRAINT "ai_original_requests_revision_check" CHECK ("revision" > 0 AND "policyRevision" > 0);
ALTER TABLE "ai_task_original_requests" ADD CONSTRAINT "ai_original_requests_owner_check" CHECK ("ownerKind" = 'user' AND "audience" IN ('operator','staff'));
ALTER TABLE "ai_task_original_requests" ADD CONSTRAINT "ai_original_requests_expiry_check" CHECK ("expiresAt" > "createdAt");
ALTER TABLE "ai_task_original_requests" ADD CONSTRAINT "ai_original_requests_parent_check" CHECK (("previousRequestId" IS NULL AND "revision" = 1) OR ("previousRequestId" IS NOT NULL AND "previousRequestId" <> "id" AND "revision" > 1));
ALTER TABLE "ai_task_original_requests" ADD CONSTRAINT "ai_original_requests_hash_check" CHECK ("contentHash" ~ '^[a-f0-9]{64}$' AND "authorizationBindingHash" ~ '^[a-f0-9]{64}$' AND "policyHash" ~ '^[a-f0-9]{64}$');
ALTER TABLE "ai_inspection_drafts" ADD CONSTRAINT "ai_inspection_drafts_revision_check" CHECK ("revision" BETWEEN 1 AND 1000);
ALTER TABLE "ai_inspection_drafts" ADD CONSTRAINT "ai_inspection_drafts_stage_check" CHECK ("stage" IN ('pickup', 'return'));
ALTER TABLE "ai_inspection_drafts" ADD CONSTRAINT "ai_inspection_drafts_audience_check" CHECK ("audience" IN ('operator', 'staff'));
ALTER TABLE "ai_inspection_drafts" ADD CONSTRAINT "ai_inspection_drafts_status_check" CHECK ("status" IN ('draft_saved', 'prepared', 'submission_unknown', 'submitted'));
ALTER TABLE "ai_inspection_drafts" ADD CONSTRAINT "ai_inspection_drafts_state_size_check" CHECK (OCTET_LENGTH(CAST("state" AS TEXT)) <= 262144);
ALTER TABLE "ai_inspection_operations" ADD CONSTRAINT "ai_inspection_operations_revision_check" CHECK ("resultRevision" = "expectedRevision" + 1 AND "resultRevision" <= 1000);
ALTER TABLE "ai_inspection_evidence_bindings" ADD CONSTRAINT "ai_inspection_evidence_revision_check" CHECK ("attachmentRevision" > 0);
ALTER TABLE "ai_inspection_evidence_bindings" ADD CONSTRAINT "ai_inspection_evidence_stage_check" CHECK ("stage" IN ('pickup', 'return'));
ALTER TABLE "ai_inspection_evidence_bindings" ADD CONSTRAINT "ai_inspection_evidence_audience_check" CHECK ("audience" IN ('operator', 'staff'));
ALTER TABLE "ai_task_quote_selections" ADD CONSTRAINT "ai_quote_selection_revision_check" CHECK ("revision" > 0);
ALTER TABLE "ai_task_quote_selections" ADD CONSTRAINT "ai_quote_selection_owner_check" CHECK ("ownerKind" = 'user' AND "audience" IN ('operator','staff'));
ALTER TABLE "ai_task_quote_selections" ADD CONSTRAINT "ai_quote_selection_expiry_check" CHECK ("expiresAt" > "createdAt");
ALTER TABLE "ai_approval_reprepares" ADD CONSTRAINT "ai_reprepares_distinct_task_check" CHECK ("originalTaskId" <> "replacementTaskId");
ALTER TABLE "ai_approval_reprepares" ADD CONSTRAINT "ai_reprepares_human_check" CHECK ("audience" IN ('operator', 'staff'));
ALTER TABLE "ai_approval_reprepares" ADD CONSTRAINT "ai_reprepares_revision_check" CHECK ("originalRevision" > 0 AND "replacementRevision" > 0);
ALTER TABLE "ai_task_execution_phase_starts" ADD CONSTRAINT "ai_exec_phase_start_versions_check" CHECK ("fencingToken" > 0 AND "runRevision" BETWEEN 1 AND 2147483647 AND "stepRevision" BETWEEN 1 AND 2147483647);
ALTER TABLE "ai_task_execution_phase_starts" ADD CONSTRAINT "ai_exec_phase_start_sequence_check" CHECK (("sequence" = 1 AND "previousReceiptId" IS NULL AND "decisionRef" IS NULL) OR ("sequence" = 2 AND "previousReceiptId" IS NOT NULL AND "decisionRef" IS NOT NULL));
ALTER TABLE "ai_task_execution_phase_starts" ADD CONSTRAINT "ai_exec_phase_start_charges_check" CHECK ("stepsChargeId" <> "activeMsChargeId" AND "stepsChargeId" <> "outputBytesChargeId" AND "activeMsChargeId" <> "outputBytesChargeId");
ALTER TABLE "ai_task_execution_phase_starts" ADD CONSTRAINT "ai_exec_phase_start_hash_check" CHECK ("stepFingerprint" ~ '^[a-f0-9]{64}$' AND "planHash" ~ '^[a-f0-9]{64}$');
ALTER TABLE "ai_task_execution_phase_receipts" ADD CONSTRAINT "ai_exec_phase_receipt_kind_check" CHECK ("kind" IN ('confirmation', 'succeeded', 'failed', 'unknown'));
ALTER TABLE "ai_task_execution_phase_receipts" ADD CONSTRAINT "ai_exec_phase_receipt_hash_check" CHECK ("contentHash" ~ '^[a-f0-9]{64}$');
ALTER TABLE "ai_task_execution_phase_receipts" ADD CONSTRAINT "ai_exec_phase_receipt_proposal_check" CHECK (("proposalId" IS NULL AND "proposalRevision" IS NULL AND "reviewedPayloadHash" IS NULL) OR ("proposalId" IS NOT NULL AND "proposalRevision" IS NOT NULL AND "reviewedPayloadHash" IS NOT NULL AND "proposalRevision" BETWEEN 1 AND 2147483647 AND "reviewedPayloadHash" ~ '^[a-f0-9]{64}$'));
ALTER TABLE "ai_task_execution_phase_receipts" ADD CONSTRAINT "ai_exec_phase_receipt_decision_check" CHECK ("decisionRef" IS NULL OR "proposalId" IS NOT NULL);
ALTER TABLE "ai_task_execution_phase_receipts" ADD CONSTRAINT "ai_exec_phase_receipt_wait_check" CHECK ("kind" <> 'confirmation' OR ("proposalId" IS NOT NULL AND "decisionRef" IS NULL AND "businessResultRef" IS NULL AND "errorCode" IS NULL));
ALTER TABLE "ai_task_execution_phase_receipts" ADD CONSTRAINT "ai_exec_phase_receipt_success_check" CHECK ("kind" <> 'succeeded' OR ("businessResultRef" IS NOT NULL AND "errorCode" IS NULL));
ALTER TABLE "ai_task_execution_phase_receipts" ADD CONSTRAINT "ai_exec_phase_receipt_failure_check" CHECK ("kind" <> 'failed' OR ("errorCode" IS NOT NULL AND "businessResultRef" IS NULL));
ALTER TABLE "ai_business_failure_outbox" ADD CONSTRAINT "ai_failure_outbox_state_check" CHECK ("status" IN ('pending', 'claimed', 'retry_scheduled', 'ready', 'expired', 'dead_letter', 'closed'));
ALTER TABLE "ai_business_failure_outbox" ADD CONSTRAINT "ai_failure_outbox_bounds_check" CHECK ("resourceRevision" > 0 AND "attempts" <= 3 AND "expiresAt" > "occurredAt");
ALTER TABLE "ai_business_failure_outbox" ADD CONSTRAINT "ai_failure_outbox_lease_check" CHECK (("status" = 'claimed' AND "leaseOwner" IS NOT NULL AND "leaseUntil" IS NOT NULL) OR ("status" <> 'claimed' AND "leaseOwner" IS NULL AND "leaseUntil" IS NULL));
ALTER TABLE "ai_automation_subjects" ADD CONSTRAINT "ai_automation_subject_revision_check" CHECK ("authorizationRevision" > 0);
ALTER TABLE "ai_automation_policies" ADD CONSTRAINT "ai_automation_policy_mode_check" CHECK ("mode" IN ('disabled', 'shadow', 'manual_confirmation'));
ALTER TABLE "ai_automation_policies" ADD CONSTRAINT "ai_automation_policy_limits_check" CHECK ("revision" > 0 AND "maxTasksPerDay" <= 10000 AND "cooldownSeconds" BETWEEN 1 AND 86400 AND "expiresAt" > "validFrom");
ALTER TABLE "ai_automation_inputs" ADD CONSTRAINT "ai_automation_input_revision_check" CHECK ("inputRevision" = 1 AND "authorizationRevision" > 0 AND "policyRevision" > 0 AND "resourceRevision" > 0);
ALTER TABLE "ai_automation_inputs" ADD CONSTRAINT "ai_automation_input_state_check" CHECK (("status" IN ('prepared', 'creation_unknown') AND "taskId" IS NULL AND "runId" IS NULL) OR ("status" = 'linked' AND "taskId" IS NOT NULL AND "runId" IS NOT NULL));
ALTER TABLE "ai_automation_inputs" ADD CONSTRAINT "ai_automation_input_review_state_check" CHECK ("reviewRevision" > 0 AND (("reviewStatus" = 'open' AND "closeReason" IS NULL) OR ("reviewStatus" = 'closed' AND "closeReason" IS NOT NULL AND "closeReason" IN ('resolved', 'dismissed', 'duplicate', 'not_applicable'))));
ALTER TABLE "ai_automation_inputs" ADD CONSTRAINT "ai_automation_input_feedback_check" CHECK ("feedbackCode" IS NULL OR "feedbackCode" IN ('helpful', 'not_helpful', 'incorrect', 'not_applicable'));
ALTER TABLE "ai_automation_review_grants" ADD CONSTRAINT "ai_automation_review_grant_shape_check" CHECK ("actorKind" = 'user' AND "audience" IN ('operator', 'staff') AND "action" IN ('close', 'feedback') AND "expectedRevision" > 0 AND "revision" > 0);
ALTER TABLE "ai_automation_review_operations" ADD CONSTRAINT "ai_automation_review_operation_shape_check" CHECK ("actorKind" = 'user' AND "audience" IN ('operator', 'staff') AND "action" IN ('close', 'feedback') AND "expectedRevision" > 0 AND "resultRevision" = "expectedRevision" + 1 AND "grantRevision" > 0 AND "eventFenceAfter" >= "eventFenceBefore");
ALTER TABLE "ai_automation_review_operations" ADD CONSTRAINT "ai_automation_review_operation_task_check" CHECK (("taskId" IS NULL AND "runId" IS NULL) OR ("taskId" IS NOT NULL AND "runId" IS NOT NULL));
ALTER TABLE "ai_automation_review_operations" ADD CONSTRAINT "ai_automation_review_operation_result_check" CHECK ("resultStatus" IN ('open', 'closed') AND "inputStatusAtCommit" IN ('prepared', 'creation_unknown', 'linked') AND ("action" <> 'close' OR ("resultStatus" = 'closed' AND "closeReason" IS NOT NULL AND "closeReason" IN ('resolved', 'dismissed', 'duplicate', 'not_applicable'))) AND ("action" <> 'feedback' OR ("feedbackCode" IS NOT NULL AND "feedbackCode" IN ('helpful', 'not_helpful', 'incorrect', 'not_applicable'))));
ALTER TABLE "ai_automation_subjects" ADD CONSTRAINT "ai_auto_subject_enable_audit_check" CHECK (("enabledBy" IS NULL AND "enabledAudience" IS NULL AND "enabledAt" IS NULL) OR ("enabledBy" IS NOT NULL AND "enabledAudience" IS NOT NULL AND "enabledAudience" = 'operator' AND "enabledAt" IS NOT NULL));
ALTER TABLE "ai_automation_policies" ADD CONSTRAINT "ai_auto_policy_enable_audit_check" CHECK (("enabledBy" IS NULL AND "enabledAudience" IS NULL AND "enabledAt" IS NULL) OR ("enabledBy" IS NOT NULL AND "enabledAudience" IS NOT NULL AND "enabledAudience" = 'operator' AND "enabledAt" IS NOT NULL));
ALTER TABLE "ai_automation_management_grants" ADD CONSTRAINT "ai_auto_management_grant_shape_check" CHECK ("actorKind" = 'user' AND "audience" = 'operator' AND "action" IN ('prepare', 'commit') AND "revision" > 0);
ALTER TABLE "ai_automation_policy_preparations" ADD CONSTRAINT "ai_auto_preparation_shape_check" CHECK ("actorKind" = 'user' AND "audience" = 'operator' AND "prepareGrantRevision" > 0 AND ("expectedSubjectRevision" IS NULL OR "expectedSubjectRevision" > 0) AND ("expectedPolicyRevision" IS NULL OR "expectedPolicyRevision" > 0));
ALTER TABLE "ai_automation_policy_management_operations" ADD CONSTRAINT "ai_auto_management_operation_shape_check" CHECK ("actorKind" = 'user' AND "audience" = 'operator' AND "grantRevision" > 0);
ALTER TABLE "ai_task_events" ADD CONSTRAINT "ai_task_events_type" CHECK ("type" IN ( 'task.transition', 'step.registered', 'step.changed', 'task.output_ready', 'task.input_refreshed', 'access.revoked' ));
ALTER TABLE "ai_gateway_tool_call_bindings" ADD CONSTRAINT "ai_gateway_tool_calls_index_check" CHECK ("callIndex" BETWEEN 0 AND 7);
ALTER TABLE "ai_task_run_preparations" ADD CONSTRAINT "ai_run_preparation_charge_pair_check" CHECK (("chargeId" IS NULL AND "requestFingerprint" IS NULL) OR ("chargeId" IS NOT NULL AND "requestFingerprint" IS NOT NULL));
ALTER TABLE "ai_task_run_preparations" ADD CONSTRAINT "ai_run_preparation_receipt_check" CHECK (("completedAt" IS NULL AND "activeMs" IS NULL AND "measurementHash" IS NULL AND "prepared" = false AND "planHash" IS NULL) OR ("completedAt" IS NOT NULL AND "activeMs" IS NOT NULL AND "measurementHash" IS NOT NULL AND "chargeId" IS NOT NULL AND "requestFingerprint" IS NOT NULL AND "completedAt" >= "startedAt" AND (("prepared" = false AND "planHash" IS NULL) OR ("prepared" = true AND "planHash" IS NOT NULL))));
ALTER TABLE "ai_task_run_preparations" ADD CONSTRAINT "ai_run_preparation_bounds_check" CHECK ("fencingToken" >= 1 AND "fencingToken" <= 9223372036854775807 AND "runRevision" >= 1 AND ("activeMs" IS NULL OR "activeMs" <= 86400000));
ALTER TABLE "ai_task_run_overheads" ADD CONSTRAINT "ai_run_overheads_generation_positive" CHECK ("fencingToken" > 0 AND "runRevision" > 0);
ALTER TABLE "ai_task_run_overheads" ADD CONSTRAINT "ai_run_overheads_original_charge" CHECK (("chargeId" IS NULL AND "requestFingerprint" IS NULL) OR ("chargeId" IS NOT NULL AND "id" = "chargeId" AND "requestFingerprint" IS NOT NULL));
ALTER TABLE "ai_task_run_overheads" ADD CONSTRAINT "ai_run_overheads_complete_measurement" CHECK (("completedAt" IS NULL AND "activeMs" IS NULL AND "measurementHash" IS NULL) OR ("completedAt" IS NOT NULL AND "activeMs" IS NOT NULL AND "measurementHash" IS NOT NULL AND "chargeId" IS NOT NULL AND "completedAt" >= "startedAt"));
ALTER TABLE "ai_business_failure_outbox" ADD CONSTRAINT "ai_failure_outbox_resource_check" CHECK (COALESCE(( ( "fulfillmentOrderId" IS NULL AND "configurationKind" IS NULL AND "configurationId" IS NULL AND "configurationProfileTenantId" IS NULL AND "configurationSnapshotWorkspaceId" IS NULL AND "configurationSettingsWorkspaceId" IS NULL AND "sectionCode" IS NULL AND "dueAt" IS NULL AND "locationId" IS NULL AND "sourceHash" IS NULL AND "sourcePolicyId" IS NULL AND "sourcePolicyRevision" IS NULL AND ( ("eventType" = 'notification.failed' AND "notificationId" IS NOT NULL AND "refundId" IS NULL AND "inspectionId" IS NULL AND "exceptionId" IS NULL AND "failureCode" = 'delivery_failed') OR ("eventType" = 'refund.failed' AND "refundId" IS NOT NULL AND "notificationId" IS NULL AND "inspectionId" IS NULL AND "exceptionId" IS NULL AND "orderId" IS NOT NULL AND "failureCode" = 'provider_failed') OR ("eventType" = 'inspection.return_exception' AND "inspectionId" IS NOT NULL AND "exceptionId" IS NOT NULL AND CHAR_LENGTH("exceptionId") > 0 AND "notificationId" IS NULL AND "refundId" IS NULL AND "orderId" IS NOT NULL AND "failureCode" = 'review_pending') ) ) OR ( "eventType" = 'fulfillment.resource_shortage' AND "failureCode" = 'resource_shortage' AND "notificationId" IS NULL AND "refundId" IS NULL AND "inspectionId" IS NULL AND "exceptionId" IS NULL AND "fulfillmentOrderId" IS NOT NULL AND "orderId" IS NOT NULL AND "orderId" = "fulfillmentOrderId" AND "dueAt" IS NOT NULL AND "dueAt" > "occurredAt" AND "locationId" IS NOT NULL AND "sourceHash" IS NOT NULL AND "sourceHash" ~ '^[a-f0-9]{64}$' AND "sourcePolicyId" IS NOT NULL AND CHAR_LENGTH("sourcePolicyId") > 0 AND "sourcePolicyRevision" IS NOT NULL AND "sourcePolicyRevision" BETWEEN 1 AND 2147483647 AND "configurationKind" IS NULL AND "configurationId" IS NULL AND "configurationProfileTenantId" IS NULL AND "configurationSnapshotWorkspaceId" IS NULL AND "configurationSettingsWorkspaceId" IS NULL AND "sectionCode" IS NULL ) OR ( "eventType" = 'opening.missing_configuration' AND "failureCode" = 'missing_configuration' AND "notificationId" IS NULL AND "refundId" IS NULL AND "inspectionId" IS NULL AND "exceptionId" IS NULL AND "orderId" IS NULL AND "fulfillmentOrderId" IS NULL AND "dueAt" IS NULL AND "locationId" IS NULL AND "sourcePolicyId" IS NULL AND "sourcePolicyRevision" IS NULL AND "configurationKind" IS NOT NULL AND "configurationId" IS NOT NULL AND CHAR_LENGTH("configurationId") > 0 AND "sourceHash" IS NOT NULL AND "sourceHash" ~ '^[a-f0-9]{64}$' AND "sectionCode" IS NOT NULL AND "sectionCode" IN ( 'workspace_profile', 'accounts_roles', 'fulfillment_network', 'business_rule', 'business_calendar', 'item_groups', 'pricing_groups_rates', 'price_version', 'membership_base' ) AND ( ("configurationKind" = 'tenant_profile' AND "configurationProfileTenantId" IS NOT NULL AND "configurationProfileTenantId" = "tenantId" AND "configurationId" = "configurationProfileTenantId" AND "configurationSnapshotWorkspaceId" IS NULL AND "configurationSettingsWorkspaceId" IS NULL) OR ("configurationKind" = 'core_snapshot' AND "configurationSnapshotWorkspaceId" IS NOT NULL AND "configurationSnapshotWorkspaceId" = "workspaceId" AND "configurationId" = "configurationSnapshotWorkspaceId" AND "configurationProfileTenantId" IS NULL AND "configurationSettingsWorkspaceId" IS NULL) OR ("configurationKind" = 'business_settings' AND "configurationSettingsWorkspaceId" IS NOT NULL AND "configurationSettingsWorkspaceId" = "workspaceId" AND "configurationId" = "configurationSettingsWorkspaceId" AND "configurationProfileTenantId" IS NULL AND "configurationSnapshotWorkspaceId" IS NULL) ) ) ), FALSE) = TRUE);
