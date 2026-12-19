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

-- CreateIndex
CREATE INDEX "ai_desktop_business_operations_created_idx" ON "ai_desktop_business_policy_operations"("tenantId", "workspaceId", "createdAt");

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
CREATE INDEX "ai_quote_selection_active" ON "ai_task_quote_selections"("scopeId", "taskId", "runId", "supersededAt");

-- CreateIndex
CREATE UNIQUE INDEX "ai_quote_selection_key" ON "ai_task_quote_selections"("scopeId", "audience", "ownerKind", "ownerId", "selectionKey");

-- CreateIndex
CREATE UNIQUE INDEX "ai_quote_selection_revision" ON "ai_task_quote_selections"("scopeId", "taskId", "runId", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "ai_approved_order_snapshots_action_kind" ON "ai_approved_order_snapshots"("scopeId", "taskId", "proposalId", "proposalRevision", "actionId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "ai_reprepares_operation_key" ON "ai_approval_reprepares"("scopeId", "operationKey");

-- CreateIndex
CREATE UNIQUE INDEX "ai_reprepares_original_key" ON "ai_approval_reprepares"("scopeId", "originalTaskId", "originalProposalId", "originalRevision");

-- CreateIndex
CREATE UNIQUE INDEX "ai_reprepares_replacement_key" ON "ai_approval_reprepares"("scopeId", "replacementTaskId", "replacementActionId");

-- Foreign-key leading indexes
CREATE INDEX "ai_booking_draft_material_idx" ON "ai_client_booking_drafts" USING BTREE ("materialRef", "tenantId", "workspaceId", "channel", "principalKind", "principalHash");
CREATE INDEX "ai_booking_operation_draft_idx" ON "ai_client_booking_draft_operations" USING BTREE ("draftId", "tenantId", "workspaceId", "channel", "principalKind", "principalHash");
CREATE INDEX "ai_booking_handoff_draft_idx" ON "ai_client_booking_handoffs" USING BTREE ("draftId", "tenantId", "workspaceId", "channel", "principalKind", "principalHash");
CREATE INDEX "ai_failure_outbox_notification_idx" ON "ai_business_failure_outbox" USING BTREE ("tenantId", "workspaceId", "notificationId");
CREATE INDEX "ai_failure_outbox_refund_idx" ON "ai_business_failure_outbox" USING BTREE ("tenantId", "workspaceId", "refundId");
CREATE INDEX "ai_failure_outbox_inspection_idx_9e95ab9e" ON "ai_business_failure_outbox" USING BTREE ("tenantId", "workspaceId", "inspectionId", "orderId");
CREATE INDEX "ai_failure_outbox_location_idx" ON "ai_business_failure_outbox" USING BTREE ("tenantId", "workspaceId", "locationId");
CREATE INDEX "ai_failure_outbox_config_profile_idx" ON "ai_business_failure_outbox" USING BTREE ("configurationProfileTenantId");
CREATE INDEX "ai_failure_outbox_config_snapshot_idx" ON "ai_business_failure_outbox" USING BTREE ("tenantId", "configurationSnapshotWorkspaceId");
CREATE INDEX "ai_failure_outbox_config_settings_idx" ON "ai_business_failure_outbox" USING BTREE ("tenantId", "configurationSettingsWorkspaceId");
CREATE INDEX "ai_inspection_operations_draft_idx" ON "ai_inspection_operations" USING BTREE ("draftId", "tenantId", "workspaceId");
CREATE INDEX "ai_inspection_evidence_attachment_idx" ON "ai_inspection_evidence_bindings" USING BTREE ("attachmentId");
CREATE INDEX "ai_task_quote_selections_scopeId_originalRequestId_idx" ON "ai_task_quote_selections" USING BTREE ("scopeId", "originalRequestId");
CREATE INDEX "ai_approved_order_snapshots_action_idx" ON "ai_approved_order_snapshots" USING BTREE ("scopeId", "taskId", "proposalId", "proposalRevision", "actionId", "actionFingerprint");
CREATE INDEX "ai_reprepares_original_version_idx" ON "ai_approval_reprepares" USING BTREE ("scopeId", "originalTaskId", "originalProposalId", "originalRevision", "originalPayloadHash");
CREATE INDEX "ai_reprepares_original_action_idx" ON "ai_approval_reprepares" USING BTREE ("scopeId", "originalTaskId", "originalProposalId", "originalRevision", "originalActionId", "originalFingerprint");
CREATE INDEX "ai_reprepares_replacement_run_idx" ON "ai_approval_reprepares" USING BTREE ("scopeId", "replacementTaskId", "replacementRunId");
CREATE INDEX "ai_reprepares_replacement_step_idx" ON "ai_approval_reprepares" USING BTREE ("scopeId", "replacementTaskId", "replacementActionId", "replacementFingerprint");
CREATE INDEX "ai_reprepares_replacement_version_idx" ON "ai_approval_reprepares" USING BTREE ("scopeId", "replacementTaskId", "replacementProposalId", "replacementRevision", "replacementPayloadHash");

-- AddForeignKey
ALTER TABLE "ai_client_scene_materials" ADD CONSTRAINT "ai_client_materials_workspace_fk" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_client_task_policies" ADD CONSTRAINT "ai_client_task_policy_workspace_fk" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_automation_subjects" ADD CONSTRAINT "ai_automation_subject_workspace_fk" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_automation_inputs" ADD CONSTRAINT "ai_automation_input_event_fk" FOREIGN KEY ("tenantId", "workspaceId", "eventId") REFERENCES "ai_business_failure_outbox"("tenantId", "workspaceId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_knowledge_policy_management_authorities" ADD CONSTRAINT "ai_kp_authority_workspace_fk" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_scopes" ADD CONSTRAINT "ai_scopes_tenantId_workspaceId_fkey" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_client_booking_drafts" ADD CONSTRAINT "ai_booking_draft_material_fk" FOREIGN KEY ("materialRef", "tenantId", "workspaceId", "channel", "principalKind", "principalHash") REFERENCES "ai_client_scene_materials"("id", "tenantId", "workspaceId", "channel", "principalKind", "principalHash") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_client_booking_draft_operations" ADD CONSTRAINT "ai_booking_operation_draft_fk" FOREIGN KEY ("draftId", "tenantId", "workspaceId", "channel", "principalKind", "principalHash") REFERENCES "ai_client_booking_drafts"("id", "tenantId", "workspaceId", "channel", "principalKind", "principalHash") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_client_booking_handoffs" ADD CONSTRAINT "ai_booking_handoff_draft_fk" FOREIGN KEY ("draftId", "tenantId", "workspaceId", "channel", "principalKind", "principalHash") REFERENCES "ai_client_booking_drafts"("id", "tenantId", "workspaceId", "channel", "principalKind", "principalHash") ON DELETE RESTRICT ON UPDATE RESTRICT;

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
ALTER TABLE "ai_inspection_drafts" ADD CONSTRAINT "ai_inspection_drafts_workspace_fk" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_inspection_operations" ADD CONSTRAINT "ai_inspection_operations_draft_fk" FOREIGN KEY ("draftId", "tenantId", "workspaceId") REFERENCES "ai_inspection_drafts"("id", "tenantId", "workspaceId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_inspection_evidence_bindings" ADD CONSTRAINT "ai_inspection_evidence_workspace_fk" FOREIGN KEY ("tenantId", "workspaceId") REFERENCES "business_workspaces"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_inspection_evidence_bindings" ADD CONSTRAINT "ai_inspection_evidence_attachment_fk" FOREIGN KEY ("attachmentId") REFERENCES "FileAsset"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_quote_selections" ADD CONSTRAINT "ai_task_quote_selections_scopeId_originalRequestId_fkey" FOREIGN KEY ("scopeId", "originalRequestId") REFERENCES "ai_task_original_requests"("scopeId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_task_quote_selections" ADD CONSTRAINT "ai_task_quote_selections_scopeId_taskId_runId_fkey" FOREIGN KEY ("scopeId", "taskId", "runId") REFERENCES "ai_runs"("scopeId", "taskId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ai_approved_order_snapshots" ADD CONSTRAINT "ai_approved_order_snapshots_action_fkey" FOREIGN KEY ("scopeId", "taskId", "proposalId", "proposalRevision", "actionId", "actionFingerprint") REFERENCES "ai_proposal_actions"("scopeId", "taskId", "proposalId", "proposalRevision", "actionId", "requestFingerprint") ON DELETE RESTRICT ON UPDATE RESTRICT;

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

-- Active CHECK constraints (19)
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
ALTER TABLE "ai_business_failure_outbox" ADD CONSTRAINT "ai_failure_outbox_state_check" CHECK ("status" IN ('pending', 'claimed', 'retry_scheduled', 'ready', 'expired', 'dead_letter', 'closed'));
ALTER TABLE "ai_business_failure_outbox" ADD CONSTRAINT "ai_failure_outbox_bounds_check" CHECK ("resourceRevision" > 0 AND "attempts" <= 3 AND "expiresAt" > "occurredAt");
ALTER TABLE "ai_business_failure_outbox" ADD CONSTRAINT "ai_failure_outbox_lease_check" CHECK (("status" = 'claimed' AND "leaseOwner" IS NOT NULL AND "leaseUntil" IS NOT NULL) OR ("status" <> 'claimed' AND "leaseOwner" IS NULL AND "leaseUntil" IS NULL));
ALTER TABLE "ai_business_failure_outbox" ADD CONSTRAINT "ai_failure_outbox_resource_check" CHECK (COALESCE(( ( "fulfillmentOrderId" IS NULL AND "configurationKind" IS NULL AND "configurationId" IS NULL AND "configurationProfileTenantId" IS NULL AND "configurationSnapshotWorkspaceId" IS NULL AND "configurationSettingsWorkspaceId" IS NULL AND "sectionCode" IS NULL AND "dueAt" IS NULL AND "locationId" IS NULL AND "sourceHash" IS NULL AND "sourcePolicyId" IS NULL AND "sourcePolicyRevision" IS NULL AND ( ("eventType" = 'notification.failed' AND "notificationId" IS NOT NULL AND "refundId" IS NULL AND "inspectionId" IS NULL AND "exceptionId" IS NULL AND "failureCode" = 'delivery_failed') OR ("eventType" = 'refund.failed' AND "refundId" IS NOT NULL AND "notificationId" IS NULL AND "inspectionId" IS NULL AND "exceptionId" IS NULL AND "orderId" IS NOT NULL AND "failureCode" = 'provider_failed') OR ("eventType" = 'inspection.return_exception' AND "inspectionId" IS NOT NULL AND "exceptionId" IS NOT NULL AND CHAR_LENGTH("exceptionId") > 0 AND "notificationId" IS NULL AND "refundId" IS NULL AND "orderId" IS NOT NULL AND "failureCode" = 'review_pending') ) ) OR ( "eventType" = 'fulfillment.resource_shortage' AND "failureCode" = 'resource_shortage' AND "notificationId" IS NULL AND "refundId" IS NULL AND "inspectionId" IS NULL AND "exceptionId" IS NULL AND "fulfillmentOrderId" IS NOT NULL AND "orderId" IS NOT NULL AND "orderId" = "fulfillmentOrderId" AND "dueAt" IS NOT NULL AND "dueAt" > "occurredAt" AND "locationId" IS NOT NULL AND "sourceHash" IS NOT NULL AND "sourceHash" ~ '^[a-f0-9]{64}$' AND "sourcePolicyId" IS NOT NULL AND CHAR_LENGTH("sourcePolicyId") > 0 AND "sourcePolicyRevision" IS NOT NULL AND "sourcePolicyRevision" BETWEEN 1 AND 2147483647 AND "configurationKind" IS NULL AND "configurationId" IS NULL AND "configurationProfileTenantId" IS NULL AND "configurationSnapshotWorkspaceId" IS NULL AND "configurationSettingsWorkspaceId" IS NULL AND "sectionCode" IS NULL ) OR ( "eventType" = 'opening.missing_configuration' AND "failureCode" = 'missing_configuration' AND "notificationId" IS NULL AND "refundId" IS NULL AND "inspectionId" IS NULL AND "exceptionId" IS NULL AND "orderId" IS NULL AND "fulfillmentOrderId" IS NULL AND "dueAt" IS NULL AND "locationId" IS NULL AND "sourcePolicyId" IS NULL AND "sourcePolicyRevision" IS NULL AND "configurationKind" IS NOT NULL AND "configurationId" IS NOT NULL AND CHAR_LENGTH("configurationId") > 0 AND "sourceHash" IS NOT NULL AND "sourceHash" ~ '^[a-f0-9]{64}$' AND "sectionCode" IS NOT NULL AND "sectionCode" IN ( 'workspace_profile', 'accounts_roles', 'fulfillment_network', 'business_rule', 'business_calendar', 'item_groups', 'pricing_groups_rates', 'price_version', 'membership_base' ) AND ( ("configurationKind" = 'tenant_profile' AND "configurationProfileTenantId" IS NOT NULL AND "configurationProfileTenantId" = "tenantId" AND "configurationId" = "configurationProfileTenantId" AND "configurationSnapshotWorkspaceId" IS NULL AND "configurationSettingsWorkspaceId" IS NULL) OR ("configurationKind" = 'core_snapshot' AND "configurationSnapshotWorkspaceId" IS NOT NULL AND "configurationSnapshotWorkspaceId" = "workspaceId" AND "configurationId" = "configurationSnapshotWorkspaceId" AND "configurationProfileTenantId" IS NULL AND "configurationSettingsWorkspaceId" IS NULL) OR ("configurationKind" = 'business_settings' AND "configurationSettingsWorkspaceId" IS NOT NULL AND "configurationSettingsWorkspaceId" = "workspaceId" AND "configurationId" = "configurationSettingsWorkspaceId" AND "configurationProfileTenantId" IS NULL AND "configurationSnapshotWorkspaceId" IS NULL) ) ) ), FALSE) = TRUE);
