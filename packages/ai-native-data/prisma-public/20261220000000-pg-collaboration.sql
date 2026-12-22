-- Additive PostgreSQL 17 collaboration metadata and frozen policy snapshot.
-- No Task outcomes, billing or business facts are rewritten.

CREATE TABLE "ai_collaborations" (
    "id" VARCHAR(36) NOT NULL,
    "scopeId" VARCHAR(36) NOT NULL,
    "scopeKind" "AiScopeKind" NOT NULL,
    "ownerId" VARCHAR(191) NOT NULL,
    "rootTaskId" VARCHAR(36) NOT NULL,
    "creationKey" VARCHAR(128) NOT NULL,
    "creationFingerprint" CHAR(64) NOT NULL,
    "templateId" VARCHAR(128) NOT NULL,
    "templateVersion" INTEGER NOT NULL,
    "mode" VARCHAR(16) NOT NULL,
    "confirmedInputHash" CHAR(64) NOT NULL,
    "policySnapshot" JSONB,
    "policyHash" CHAR(64),
    "policyRevision" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "planRevision" INTEGER NOT NULL DEFAULT 0,
    "activeGrantId" VARCHAR(36),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "cancelRequestedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_collaborations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ai_collaboration_plans" (
    "scopeId" VARCHAR(36) NOT NULL,
    "collaborationId" VARCHAR(36) NOT NULL,
    "revision" INTEGER NOT NULL,
    "mutationRevision" INTEGER NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "contentHash" CHAR(64) NOT NULL,
    "content" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_collaboration_plans_pkey" PRIMARY KEY ("scopeId", "collaborationId", "revision")
);

CREATE TABLE "ai_collaboration_plan_nodes" (
    "scopeId" VARCHAR(36) NOT NULL,
    "collaborationId" VARCHAR(36) NOT NULL,
    "planRevision" INTEGER NOT NULL,
    "nodeId" VARCHAR(64) NOT NULL,
    "taskKey" VARCHAR(128) NOT NULL,
    "dispatchKey" VARCHAR(128) NOT NULL,
    "inputRevision" INTEGER NOT NULL,
    "inputHash" CHAR(64) NOT NULL,

    CONSTRAINT "ai_collaboration_plan_nodes_pkey" PRIMARY KEY ("scopeId", "collaborationId", "planRevision", "nodeId")
);

CREATE TABLE "ai_collaboration_grants" (
    "id" VARCHAR(36) NOT NULL,
    "scopeId" VARCHAR(36) NOT NULL,
    "collaborationId" VARCHAR(36) NOT NULL,
    "actorId" VARCHAR(191) NOT NULL,
    "sourceSessionId" VARCHAR(191) NOT NULL,
    "sourceSessionWorkspaceId" VARCHAR(191),
    "operationKey" VARCHAR(128) NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "confirmedInputHash" CHAR(64) NOT NULL,
    "policyRevision" INTEGER NOT NULL,
    "actionPolicyRevision" INTEGER NOT NULL,
    "purpose" VARCHAR(64) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_collaboration_grants_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ai_collaboration_dispatches" (
    "scopeId" VARCHAR(36) NOT NULL,
    "collaborationId" VARCHAR(36) NOT NULL,
    "nodeId" VARCHAR(64) NOT NULL,
    "dispatchKey" VARCHAR(128) NOT NULL,
    "taskId" VARCHAR(36) NOT NULL,
    "planRevision" INTEGER NOT NULL,
    "inputRevision" INTEGER NOT NULL,
    "inputHash" CHAR(64) NOT NULL,
    "grantId" VARCHAR(36) NOT NULL,
    "fence" BIGINT NOT NULL DEFAULT 1,
    "holderId" VARCHAR(128) NOT NULL,
    "leaseExpiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_collaboration_dispatches_pkey" PRIMARY KEY ("scopeId", "collaborationId", "nodeId")
);

CREATE TABLE "ai_collaboration_policies" (
    "scopeId" VARCHAR(36) NOT NULL,
    "scopeKind" "AiScopeKind" NOT NULL,
    "templateId" VARCHAR(128) NOT NULL,
    "templateVersion" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "configuration" JSONB NOT NULL,
    "configurationHash" CHAR(64) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_collaboration_policies_pkey" PRIMARY KEY ("scopeId", "templateId", "templateVersion")
);

-- CreateIndex
CREATE UNIQUE INDEX "ai_collaboration_scope_id" ON "ai_collaborations"("scopeId", "id");
CREATE UNIQUE INDEX "ai_collaboration_root_task" ON "ai_collaborations"("scopeId", "rootTaskId");
CREATE UNIQUE INDEX "ai_collaboration_creation_key" ON "ai_collaborations"("scopeId", "ownerId", "creationKey");
CREATE INDEX "ai_collaboration_owner" ON "ai_collaborations"("scopeId", "ownerId", "createdAt");
CREATE INDEX "ai_collaborations_scope_kind_idx" ON "ai_collaborations"("scopeId", "scopeKind");

CREATE UNIQUE INDEX "ai_collaboration_plan_mutation" ON "ai_collaboration_plans"("scopeId", "collaborationId", "mutationRevision");

CREATE UNIQUE INDEX "ai_collaboration_grant_scope_id" ON "ai_collaboration_grants"("scopeId", "collaborationId", "id");
CREATE UNIQUE INDEX "ai_collaboration_grant_operation" ON "ai_collaboration_grants"("scopeId", "collaborationId", "operationKey");
CREATE INDEX "ai_collaboration_grant_session" ON "ai_collaboration_grants"("sourceSessionId", "revokedAt");

CREATE UNIQUE INDEX "ai_collaboration_dispatch_key" ON "ai_collaboration_dispatches"("scopeId", "dispatchKey");
CREATE UNIQUE INDEX "ai_collaboration_dispatch_task" ON "ai_collaboration_dispatches"("scopeId", "taskId");
CREATE INDEX "ai_collaboration_dispatch_grant_idx" ON "ai_collaboration_dispatches"("scopeId", "collaborationId", "grantId");

CREATE INDEX "ai_collaboration_policies_scope_kind_idx" ON "ai_collaboration_policies"("scopeId", "scopeKind");

-- AddForeignKey
ALTER TABLE "ai_collaborations" ADD CONSTRAINT "ai_collaborations_scope_fk" FOREIGN KEY ("scopeId", "scopeKind") REFERENCES "ai_scopes"("id", "kind") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "ai_collaborations" ADD CONSTRAINT "ai_collaborations_root_task_fk" FOREIGN KEY ("scopeId", "rootTaskId") REFERENCES "ai_tasks"("scopeId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "ai_collaboration_plans" ADD CONSTRAINT "ai_collaboration_plans_root_fk" FOREIGN KEY ("scopeId", "collaborationId") REFERENCES "ai_collaborations"("scopeId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "ai_collaboration_plan_nodes" ADD CONSTRAINT "ai_collaboration_node_plan_fk" FOREIGN KEY ("scopeId", "collaborationId", "planRevision") REFERENCES "ai_collaboration_plans"("scopeId", "collaborationId", "revision") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "ai_collaboration_grants" ADD CONSTRAINT "ai_collaboration_grants_root_fk" FOREIGN KEY ("scopeId", "collaborationId") REFERENCES "ai_collaborations"("scopeId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "ai_collaboration_dispatches" ADD CONSTRAINT "ai_collaboration_dispatches_root_fk" FOREIGN KEY ("scopeId", "collaborationId") REFERENCES "ai_collaborations"("scopeId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "ai_collaboration_dispatches" ADD CONSTRAINT "ai_collaboration_dispatches_task_fk" FOREIGN KEY ("scopeId", "taskId") REFERENCES "ai_tasks"("scopeId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "ai_collaboration_dispatches" ADD CONSTRAINT "ai_collaboration_dispatches_grant_fk" FOREIGN KEY ("scopeId", "collaborationId", "grantId") REFERENCES "ai_collaboration_grants"("scopeId", "collaborationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "ai_collaboration_policies" ADD CONSTRAINT "ai_collaboration_policies_scope_fk" FOREIGN KEY ("scopeId", "scopeKind") REFERENCES "ai_scopes"("id", "kind") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Active CHECK constraints
ALTER TABLE "ai_collaborations" ADD CONSTRAINT "ai_collaborations_positive_check" CHECK ("templateVersion" > 0 AND "policyRevision" > 0 AND "revision" > 0 AND "planRevision" >= 0);
ALTER TABLE "ai_collaboration_plans" ADD CONSTRAINT "ai_collaboration_plans_positive_check" CHECK ("revision" > 0 AND "mutationRevision" > 0);
ALTER TABLE "ai_collaboration_plan_nodes" ADD CONSTRAINT "ai_collaboration_nodes_positive_check" CHECK ("planRevision" > 0 AND "inputRevision" > 0);
ALTER TABLE "ai_collaboration_grants" ADD CONSTRAINT "ai_collaboration_grants_positive_check" CHECK ("policyRevision" > 0 AND "actionPolicyRevision" > 0);
ALTER TABLE "ai_collaboration_dispatches" ADD CONSTRAINT "ai_collaboration_dispatches_positive_check" CHECK ("planRevision" > 0 AND "inputRevision" > 0 AND "fence" > 0);
ALTER TABLE "ai_collaboration_policies" ADD CONSTRAINT "ai_collaboration_policies_positive_check" CHECK ("templateVersion" > 0 AND "revision" > 0);
