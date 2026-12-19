-- Optional platform-owned authority metadata. Apply only through an explicitly pinned forward migration.
CREATE TABLE "platform_execution_leases" (
  "leaseId" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "subjectId" TEXT NOT NULL,
  "principalKind" TEXT NOT NULL,
  "audience" TEXT NOT NULL,
  "coreId" TEXT NOT NULL,
  "operationId" TEXT NOT NULL,
  "itemKey" TEXT NOT NULL,
  "requestSha256" TEXT NOT NULL,
  "fencingToken" BIGINT NOT NULL,
  "request" JSONB NOT NULL,
  "lease" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'),
  "expiresAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "platform_execution_leases_pkey" PRIMARY KEY ("leaseId"),
  CONSTRAINT "platform_execution_leases_operation_key" UNIQUE ("tenantId", "subjectId", "principalKind", "audience", "coreId", "operationId", "itemKey"),
  CONSTRAINT "platform_execution_leases_fencing_key" UNIQUE ("tenantId", "coreId", "fencingToken"),
  CONSTRAINT "platform_execution_leases_fencing_check" CHECK ("fencingToken" > 0),
  CONSTRAINT "platform_execution_leases_request_check" CHECK (jsonb_typeof("request") = 'object'),
  CONSTRAINT "platform_execution_leases_lease_check" CHECK (jsonb_typeof("lease") = 'object'),
  CONSTRAINT "platform_execution_leases_size_check" CHECK (OCTET_LENGTH(CAST("request" AS TEXT)) <= 16384 AND OCTET_LENGTH(CAST("lease" AS TEXT)) <= 16384)
);
CREATE INDEX "platform_execution_leases_expires_idx" ON "platform_execution_leases" ("expiresAt");

CREATE TABLE "platform_authority_epochs" (
  "tenantId" TEXT NOT NULL,
  "subjectId" TEXT NOT NULL,
  "principalKind" TEXT NOT NULL,
  "audience" TEXT NOT NULL,
  "coreId" TEXT NOT NULL,
  "authorityRevision" TEXT NOT NULL,
  "authorityEpoch" BIGINT NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'),
  CONSTRAINT "platform_authority_epochs_pkey" PRIMARY KEY ("tenantId", "subjectId", "principalKind", "audience", "coreId"),
  CONSTRAINT "platform_authority_epochs_positive_check" CHECK ("authorityEpoch" > 0)
);

CREATE TABLE "platform_bridge_nonces" (
  "nodeId" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "platform_bridge_nonces_pkey" PRIMARY KEY ("nodeId", "requestId")
);
CREATE INDEX "platform_bridge_nonces_expires_idx" ON "platform_bridge_nonces" ("expiresAt");
