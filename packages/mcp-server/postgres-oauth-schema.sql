-- Storage contract for prisma-oauth-store.ts; NOT an installer or an applied migration.
-- Integrate through the original API's reviewed incremental migration before use.
-- Original accounts, registration, consent, grant and audit remain in their owners'
-- tables and must be locked/revalidated in the same Serializable transaction.
-- Never store plaintext credentials. Do not delete used digests or revoked families
-- while their replay/receipt obligations remain; no cleanup is implemented here.

CREATE TYPE "McpOAuthTargetKind" AS ENUM ('platform', 'workspace');
CREATE TYPE "McpOAuthReviewState" AS ENUM ('pending', 'approved', 'denied');

CREATE TABLE "mcp_oauth_families" (
  "id" VARCHAR(200) NOT NULL,
  "recordJson" JSONB NOT NULL,
  "revoked" BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY ("id"),
  CONSTRAINT "mcp_oauth_family_revoked" CHECK ("revoked" IN (FALSE, TRUE))
);

CREATE TABLE "mcp_oauth_codes" (
  "digest" VARCHAR(64) NOT NULL,
  "authorizationId" VARCHAR(200) NOT NULL,
  "recordJson" JSONB NOT NULL,
  "consumedFamilyId" VARCHAR(200) NULL,
  PRIMARY KEY ("digest"),
  CONSTRAINT "mcp_oauth_code_authorization" UNIQUE ("authorizationId"),
  CONSTRAINT "mcp_oauth_code_family" UNIQUE ("consumedFamilyId"),
  CONSTRAINT "mcp_oauth_code_family_fk" FOREIGN KEY ("consumedFamilyId")
    REFERENCES "mcp_oauth_families" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE TABLE "mcp_oauth_access" (
  "digest" VARCHAR(64) NOT NULL,
  "familyId" VARCHAR(200) NOT NULL,
  "recordJson" JSONB NOT NULL,
  PRIMARY KEY ("digest"),
  CONSTRAINT "mcp_oauth_access_family_fk" FOREIGN KEY ("familyId")
    REFERENCES "mcp_oauth_families" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE INDEX "mcp_oauth_access_family" ON "mcp_oauth_access" ("familyId");

CREATE TABLE "mcp_oauth_refresh" (
  "digest" VARCHAR(64) NOT NULL,
  "familyId" VARCHAR(200) NOT NULL,
  "recordJson" JSONB NOT NULL,
  "used" BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY ("digest"),
  CONSTRAINT "mcp_oauth_refresh_family_fk" FOREIGN KEY ("familyId")
    REFERENCES "mcp_oauth_families" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mcp_oauth_refresh_used" CHECK ("used" IN (FALSE, TRUE))
);

CREATE INDEX "mcp_oauth_refresh_family" ON "mcp_oauth_refresh" ("familyId");

-- Current public-client AS projection, NOT the full application/tenant/grant policy.
-- Original management authority and audit must participate in the same transaction.
CREATE TABLE "mcp_oauth_public_clients" (
  "clientId" VARCHAR(200) NOT NULL,
  "revision" INTEGER NOT NULL,
  "recordJson" JSONB NOT NULL,
  PRIMARY KEY ("clientId"),
  CONSTRAINT "mcp_oauth_public_client_revision" CHECK ("revision" BETWEEN 1 AND 2147483647),
  CONSTRAINT "mcp_oauth_public_clients_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE TABLE "mcp_oauth_public_client_operations" (
  "operationKey" VARCHAR(128) NOT NULL,
  "actorId" VARCHAR(200) NOT NULL,
  "clientId" VARCHAR(200) NOT NULL,
  "payloadHash" VARCHAR(64) NOT NULL,
  "resultJson" JSONB NOT NULL,
  PRIMARY KEY ("operationKey"),
  CONSTRAINT "mcp_oauth_public_client_operation_fk" FOREIGN KEY ("clientId")
    REFERENCES "mcp_oauth_public_clients" ("clientId") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE INDEX "mcp_oauth_public_client_operation_owner" ON "mcp_oauth_public_client_operations" ("actorId", "clientId");

-- Current grant/admission storage contract; NOT authoring, seeding or applied DDL.
-- Only original trusted policy/consent writers may populate these records, with
-- their own CAS/audit and human decision. No role tree or business approval is stored.
CREATE TABLE "mcp_oauth_platform_admissions" (
  "resource" VARCHAR(2048) NOT NULL,
  "revision" INTEGER NOT NULL,
  "recordJson" JSONB NOT NULL,
  PRIMARY KEY ("resource"),
  CONSTRAINT "mcp_oauth_platform_admission_revision" CHECK ("revision" BETWEEN 1 AND 2147483647),
  CONSTRAINT "mcp_oauth_platform_admissions_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE TABLE "mcp_oauth_workspace_admissions" (
  "resource" VARCHAR(2048) NOT NULL,
  "tenantId" VARCHAR(36) NOT NULL,
  "workspaceId" VARCHAR(36) NOT NULL,
  "revision" INTEGER NOT NULL,
  "recordJson" JSONB NOT NULL,
  PRIMARY KEY ("resource", "tenantId", "workspaceId"),
  CONSTRAINT "mcp_oauth_workspace_admission_revision" CHECK ("revision" BETWEEN 1 AND 2147483647),
  CONSTRAINT "mcp_oauth_workspace_admission_resource" FOREIGN KEY ("resource")
    REFERENCES "mcp_oauth_platform_admissions" ("resource") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mcp_oauth_workspace_admissions_revision_nonnegative" CHECK ("revision" >= 0)
);

-- Principal IDs are immutable for a grant; another subject/user/space needs
-- another original human grant, not an in-place remapping of an old credential.
CREATE TABLE "mcp_oauth_grants" (
  "id" VARCHAR(200) NOT NULL,
  "subject" VARCHAR(200) NOT NULL,
  "userId" VARCHAR(36) NOT NULL,
  "clientId" VARCHAR(200) NOT NULL,
  "resource" VARCHAR(2048) NOT NULL,
  "tenantId" VARCHAR(36) NOT NULL,
  "workspaceId" VARCHAR(36) NOT NULL,
  "recordJson" JSONB NOT NULL,
  PRIMARY KEY ("id"),
  CONSTRAINT "mcp_oauth_grant_client" FOREIGN KEY ("clientId")
    REFERENCES "mcp_oauth_public_clients" ("clientId") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mcp_oauth_grant_workspace" FOREIGN KEY ("resource", "tenantId", "workspaceId")
    REFERENCES "mcp_oauth_workspace_admissions" ("resource", "tenantId", "workspaceId") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE INDEX "mcp_oauth_grant_owner" ON "mcp_oauth_grants" ("clientId", "tenantId", "workspaceId");

-- Admission management original-operation receipts; not grant authoring or approval.
CREATE TABLE "mcp_oauth_admission_operations" (
  "operationKey" VARCHAR(128) NOT NULL,
  "actorId" VARCHAR(36) NOT NULL,
  "targetKind" "McpOAuthTargetKind" NOT NULL,
  "resource" VARCHAR(2048) NOT NULL,
  "tenantId" VARCHAR(36) NULL,
  "workspaceId" VARCHAR(36) NULL,
  "payloadHash" VARCHAR(64) NOT NULL,
  "resultJson" JSONB NOT NULL,
  PRIMARY KEY ("operationKey"),
  CONSTRAINT "mcp_oauth_admission_operation_kind" CHECK (
    ("targetKind" = 'platform' AND "tenantId" IS NULL AND "workspaceId" IS NULL) OR
    ("targetKind" = 'workspace' AND "tenantId" IS NOT NULL AND "workspaceId" IS NOT NULL)),
  CONSTRAINT "mcp_oauth_admission_operation_resource" FOREIGN KEY ("resource")
    REFERENCES "mcp_oauth_platform_admissions" ("resource") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mcp_oauth_admission_operation_workspace" FOREIGN KEY ("resource", "tenantId", "workspaceId")
    REFERENCES "mcp_oauth_workspace_admissions" ("resource", "tenantId", "workspaceId") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE INDEX "mcp_oauth_admission_operation_owner" ON "mcp_oauth_admission_operations" ("actorId", "targetKind");

-- Completed original Web consent -> immutable grant association. NOT a consent page
-- or an applied migration. Original human decision/session fences and grant/code
-- audits must share the same transaction. No plaintext state, code or token stored.
CREATE TABLE "mcp_oauth_grant_authorizations" (
  "authorizationId" VARCHAR(200) NOT NULL,
  "authorizationRevision" INTEGER NOT NULL,
  "grantId" VARCHAR(200) NOT NULL,
  "consentHash" VARCHAR(64) NOT NULL,
  "contextHash" VARCHAR(64) NOT NULL,
  PRIMARY KEY ("authorizationId"),
  CONSTRAINT "mcp_oauth_grant_authorization_grant" UNIQUE ("grantId"),
  CONSTRAINT "mcp_oauth_grant_authorization_revision" CHECK ("authorizationRevision" BETWEEN 1 AND 2147483647),
  CONSTRAINT "mcp_oauth_grant_authorization_fk" FOREIGN KEY ("grantId")
    REFERENCES "mcp_oauth_grants" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mcp_oauth_grant_authorizations_authorizationRevision_non_7d855a" CHECK ("authorizationRevision" >= 0)
);

-- Trusted Web consent preparation and nonce CAS; NOT an applied migration or UI.
-- The authorization key is fixed to the exact original OAuth request. Original
-- session/user/space and review evidence are immutable; nonce plaintext never stored.
CREATE TABLE "mcp_oauth_browser_consents" (
  "id" VARCHAR(64) NOT NULL,
  "browserSessionId" VARCHAR(36) NOT NULL,
  "userId" VARCHAR(36) NOT NULL,
  "tenantId" VARCHAR(36) NOT NULL,
  "workspaceId" VARCHAR(36) NOT NULL,
  "nonceHash" VARCHAR(64) NOT NULL,
  "revision" INTEGER NOT NULL,
  "state" "McpOAuthReviewState" NOT NULL,
  "decidedAt" BIGINT NULL,
  "recordJson" JSONB NOT NULL,
  PRIMARY KEY ("id"),
  CONSTRAINT "mcp_oauth_browser_consent_state" CHECK (
    ("state" = 'pending' AND "revision" = 1 AND "decidedAt" IS NULL) OR
    ("state" IN ('approved', 'denied') AND "revision" = 2 AND "decidedAt" IS NOT NULL AND "decidedAt" > 0)),
  CONSTRAINT "mcp_oauth_browser_consents_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "mcp_oauth_browser_consents_decidedAt_nonnegative" CHECK ("decidedAt" >= 0)
);

CREATE INDEX "mcp_oauth_browser_consent_owner" ON "mcp_oauth_browser_consents" ("userId", "tenantId", "workspaceId");

-- Original current consent review policy and issuer subject metadata only.
-- Trusted management writers own approval/provenance/CAS/audit; no seeding here.
-- These tables do not create accounts/roles, run MFA or revoke existing grants.
CREATE TABLE "mcp_oauth_consent_reviews" (
  "resource" VARCHAR(2048) NOT NULL,
  "revision" INTEGER NOT NULL,
  "recordJson" JSONB NOT NULL,
  PRIMARY KEY ("resource"),
  CONSTRAINT "mcp_oauth_consent_review_revision" CHECK ("revision" BETWEEN 1 AND 2147483647),
  CONSTRAINT "mcp_oauth_consent_reviews_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE TABLE "mcp_oauth_workspace_reviews" (
  "resource" VARCHAR(2048) NOT NULL,
  "tenantId" VARCHAR(36) NOT NULL,
  "workspaceId" VARCHAR(36) NOT NULL,
  "revision" INTEGER NOT NULL,
  "recordJson" JSONB NOT NULL,
  PRIMARY KEY ("resource", "tenantId", "workspaceId"),
  CONSTRAINT "mcp_oauth_workspace_review_revision" CHECK ("revision" BETWEEN 1 AND 2147483647),
  CONSTRAINT "mcp_oauth_workspace_review_resource" FOREIGN KEY ("resource")
    REFERENCES "mcp_oauth_consent_reviews" ("resource") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mcp_oauth_workspace_reviews_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE TABLE "mcp_oauth_subject_bindings" (
  "resource" VARCHAR(2048) NOT NULL,
  "userId" VARCHAR(36) NOT NULL,
  "tenantId" VARCHAR(36) NOT NULL,
  "subject" VARCHAR(200) NOT NULL,
  "revision" INTEGER NOT NULL,
  "recordJson" JSONB NOT NULL,
  PRIMARY KEY ("resource", "userId", "tenantId"),
  CONSTRAINT "mcp_oauth_subject_binding_unique" UNIQUE ("resource", "subject"),
  CONSTRAINT "mcp_oauth_subject_binding_revision" CHECK ("revision" BETWEEN 1 AND 2147483647),
  CONSTRAINT "mcp_oauth_subject_bindings_revision_nonnegative" CHECK ("revision" >= 0)
);

-- Original platform review drafts and current approved pointers only.
-- Nonce plaintext is never stored; old decisions remain immutable audit evidence.
CREATE TABLE "mcp_oauth_public_client_review_drafts" (
  "operationKey" VARCHAR(128) NOT NULL,
  "clientId" VARCHAR(200) NOT NULL,
  "actorId" VARCHAR(36) NOT NULL,
  "tenantId" VARCHAR(36) NOT NULL,
  "browserSessionId" VARCHAR(36) NOT NULL,
  "reviewRevision" INTEGER NOT NULL,
  "nonceHash" VARCHAR(64) NOT NULL,
  "decisionRevision" INTEGER NOT NULL,
  "state" "McpOAuthReviewState" NOT NULL,
  "decidedAt" BIGINT NULL,
  "recordJson" JSONB NOT NULL,
  PRIMARY KEY ("operationKey"),
  CONSTRAINT "mcp_oauth_client_review_association" UNIQUE ("clientId", "operationKey"),
  CONSTRAINT "mcp_oauth_client_review_revision" CHECK ("reviewRevision" BETWEEN 1 AND 2147483647),
  CONSTRAINT "mcp_oauth_client_review_decision" CHECK (
    ("state" = 'pending' AND "decisionRevision" = 1 AND "decidedAt" IS NULL)
    OR ("state" IN ('approved', 'denied') AND "decisionRevision" = 2 AND "decidedAt" IS NOT NULL AND "decidedAt" > 0)
  ),
  CONSTRAINT "mcp_oauth_public_client_review_drafts_reviewRevision_non_50364c" CHECK ("reviewRevision" >= 0),
  CONSTRAINT "mcp_oauth_public_client_review_drafts_decisionRevision_n_ad52c5" CHECK ("decisionRevision" >= 0),
  CONSTRAINT "mcp_oauth_public_client_review_drafts_decidedAt_nonnegative" CHECK ("decidedAt" >= 0)
);

CREATE INDEX "mcp_oauth_client_review_owner" ON "mcp_oauth_public_client_review_drafts" ("actorId", "tenantId");

CREATE TABLE "mcp_oauth_public_client_reviews" (
  "clientId" VARCHAR(200) NOT NULL,
  "revision" INTEGER NOT NULL,
  "reference" VARCHAR(128) NOT NULL,
  PRIMARY KEY ("clientId"),
  CONSTRAINT "mcp_oauth_client_review_reference" UNIQUE ("reference"),
  CONSTRAINT "mcp_oauth_client_review_pointer_revision" CHECK ("revision" BETWEEN 1 AND 2147483647),
  CONSTRAINT "mcp_oauth_client_review_pointer" FOREIGN KEY ("clientId", "reference")
    REFERENCES "mcp_oauth_public_client_review_drafts" ("clientId", "operationKey") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mcp_oauth_public_client_reviews_revision_nonnegative" CHECK ("revision" >= 0)
);

-- Immutable original subject management receipts; never delete/rebind subjects.
CREATE TABLE "mcp_oauth_subject_operations" (
  "operationKey" VARCHAR(128) NOT NULL,
  "actorId" VARCHAR(36) NOT NULL,
  "workspaceId" VARCHAR(36) NOT NULL,
  "resource" VARCHAR(2048) NOT NULL,
  "userId" VARCHAR(36) NOT NULL,
  "tenantId" VARCHAR(36) NOT NULL,
  "payloadHash" VARCHAR(64) NOT NULL,
  "resultJson" JSONB NOT NULL,
  PRIMARY KEY ("operationKey"),
  CONSTRAINT "mcp_oauth_subject_operation_binding" FOREIGN KEY ("resource", "userId", "tenantId")
    REFERENCES "mcp_oauth_subject_bindings" ("resource", "userId", "tenantId") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE INDEX "mcp_oauth_subject_operation_owner" ON "mcp_oauth_subject_operations" ("actorId", "tenantId");

-- Original approved notice projection saves, not review approval or MFA records.
CREATE TABLE "mcp_oauth_consent_policy_operations" (
  "operationKey" VARCHAR(128) NOT NULL,
  "actorId" VARCHAR(36) NOT NULL,
  "targetKind" "McpOAuthTargetKind" NOT NULL,
  "resource" VARCHAR(2048) NOT NULL,
  "tenantId" VARCHAR(36) NULL,
  "workspaceId" VARCHAR(36) NULL,
  "payloadHash" VARCHAR(64) NOT NULL,
  "resultJson" JSONB NOT NULL,
  PRIMARY KEY ("operationKey"),
  CONSTRAINT "mcp_oauth_consent_policy_scope" CHECK (
    ("targetKind" = 'platform' AND "tenantId" IS NULL AND "workspaceId" IS NULL)
    OR ("targetKind" = 'workspace' AND "tenantId" IS NOT NULL AND "workspaceId" IS NOT NULL)
  ),
  CONSTRAINT "mcp_oauth_consent_policy_platform" FOREIGN KEY ("resource")
    REFERENCES "mcp_oauth_consent_reviews" ("resource") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mcp_oauth_consent_policy_workspace" FOREIGN KEY ("resource", "tenantId", "workspaceId")
    REFERENCES "mcp_oauth_workspace_reviews" ("resource", "tenantId", "workspaceId") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE INDEX "mcp_oauth_consent_policy_owner" ON "mcp_oauth_consent_policy_operations" ("actorId");

-- Original notice reviews precede projection creation. scopeKey hashes fixed
-- resource + canonical target; a pointer can only name its own original draft.
CREATE TABLE "mcp_oauth_notice_review_drafts" (
  "operationKey" VARCHAR(128) NOT NULL,
  "scopeKey" VARCHAR(64) NOT NULL,
  "actorId" VARCHAR(36) NOT NULL,
  "actorTenantId" VARCHAR(36) NOT NULL,
  "actorWorkspaceId" VARCHAR(36) NULL,
  "browserSessionId" VARCHAR(36) NOT NULL,
  "reviewRevision" INTEGER NOT NULL,
  "nonceHash" VARCHAR(64) NOT NULL,
  "decisionRevision" INTEGER NOT NULL,
  "state" "McpOAuthReviewState" NOT NULL,
  "decidedAt" BIGINT NULL,
  "recordJson" JSONB NOT NULL,
  PRIMARY KEY ("operationKey"),
  CONSTRAINT "mcp_oauth_notice_review_association" UNIQUE ("scopeKey", "operationKey"),
  CONSTRAINT "mcp_oauth_notice_review_revision" CHECK ("reviewRevision" BETWEEN 1 AND 2147483647),
  CONSTRAINT "mcp_oauth_notice_review_decision" CHECK (
    ("state" = 'pending' AND "decisionRevision" = 1 AND "decidedAt" IS NULL)
    OR ("state" IN ('approved', 'denied') AND "decisionRevision" = 2 AND "decidedAt" IS NOT NULL AND "decidedAt" > 0)
  ),
  CONSTRAINT "mcp_oauth_notice_review_drafts_reviewRevision_nonnegative" CHECK ("reviewRevision" >= 0),
  CONSTRAINT "mcp_oauth_notice_review_drafts_decisionRevision_nonnegative" CHECK ("decisionRevision" >= 0),
  CONSTRAINT "mcp_oauth_notice_review_drafts_decidedAt_nonnegative" CHECK ("decidedAt" >= 0)
);

CREATE INDEX "mcp_oauth_notice_review_owner" ON "mcp_oauth_notice_review_drafts" ("actorId", "actorTenantId", "actorWorkspaceId");

CREATE TABLE "mcp_oauth_notice_reviews" (
  "scopeKey" VARCHAR(64) NOT NULL,
  "revision" INTEGER NOT NULL,
  "reference" VARCHAR(128) NOT NULL,
  PRIMARY KEY ("scopeKey"),
  CONSTRAINT "mcp_oauth_notice_review_reference" UNIQUE ("reference"),
  CONSTRAINT "mcp_oauth_notice_review_pointer_revision" CHECK ("revision" BETWEEN 1 AND 2147483647),
  CONSTRAINT "mcp_oauth_notice_review_pointer" FOREIGN KEY ("scopeKey", "reference")
    REFERENCES "mcp_oauth_notice_review_drafts" ("scopeKey", "operationKey") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mcp_oauth_notice_reviews_revision_nonnegative" CHECK ("revision" >= 0)
);

-- Original revoke-only grant operations. No token/subject or erasure receipt.
CREATE TABLE "mcp_oauth_grant_operations" (
  "operationKey" VARCHAR(128) NOT NULL,
  "actorId" VARCHAR(36) NOT NULL,
  "grantId" VARCHAR(200) NOT NULL,
  "resource" VARCHAR(2048) NOT NULL,
  "tenantId" VARCHAR(36) NOT NULL,
  "workspaceId" VARCHAR(36) NOT NULL,
  "payloadHash" VARCHAR(64) NOT NULL,
  "resultJson" JSONB NOT NULL,
  PRIMARY KEY ("operationKey"),
  CONSTRAINT "mcp_oauth_grant_operation_grant" FOREIGN KEY ("grantId")
    REFERENCES "mcp_oauth_grants" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE INDEX "mcp_oauth_grant_operation_owner" ON "mcp_oauth_grant_operations" ("actorId", "tenantId", "workspaceId");

-- Exact original Web-owner page; no tenant-wide enumeration or mutable usage sort.
CREATE INDEX "mcp_oauth_grant_self_list"
  ON "mcp_oauth_grants" ("resource", "userId", "tenantId", "workspaceId", "id");

-- Last server-completed business read only, NOT a goal/call/financial ledger.
-- No client-selected clock, token, subject, input, output, count or delivery proof.
CREATE TABLE "mcp_oauth_grant_last_use" (
  "grantId" VARCHAR(200) NOT NULL,
  "resource" VARCHAR(2048) NOT NULL,
  "userId" VARCHAR(36) NOT NULL,
  "tenantId" VARCHAR(36) NOT NULL,
  "workspaceId" VARCHAR(36) NOT NULL,
  "clientId" VARCHAR(200) NOT NULL,
  "grantRevision" INTEGER NOT NULL,
  "observedAtMs" BIGINT NOT NULL,
  PRIMARY KEY ("grantId"),
  CONSTRAINT "mcp_oauth_grant_use_revision" CHECK ("grantRevision" BETWEEN 1 AND 2147483647),
  CONSTRAINT "mcp_oauth_grant_use_clock" CHECK ("observedAtMs" BETWEEN 1 AND 9007199254740991),
  CONSTRAINT "mcp_oauth_grant_use_grant" FOREIGN KEY ("grantId")
    REFERENCES "mcp_oauth_grants" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mcp_oauth_grant_last_use_grantRevision_nonnegative" CHECK ("grantRevision" >= 0),
  CONSTRAINT "mcp_oauth_grant_last_use_observedAtMs_nonnegative" CHECK ("observedAtMs" >= 0)
);

CREATE INDEX "mcp_oauth_public_client_operation_fk_idx" ON "mcp_oauth_public_client_operations" ("clientId");

CREATE INDEX "mcp_oauth_grant_workspace_idx" ON "mcp_oauth_grants" ("resource", "tenantId", "workspaceId");

CREATE INDEX "mcp_oauth_admission_operation_resource_idx" ON "mcp_oauth_admission_operations" ("resource");

CREATE INDEX "mcp_oauth_admission_operation_workspace_idx" ON "mcp_oauth_admission_operations" ("resource", "tenantId", "workspaceId");

CREATE INDEX "mcp_oauth_client_review_pointer_idx" ON "mcp_oauth_public_client_reviews" ("clientId", "reference");

CREATE INDEX "mcp_oauth_subject_operation_binding_idx" ON "mcp_oauth_subject_operations" ("resource", "userId", "tenantId");

CREATE INDEX "mcp_oauth_consent_policy_platform_idx" ON "mcp_oauth_consent_policy_operations" ("resource");

CREATE INDEX "mcp_oauth_consent_policy_workspace_idx" ON "mcp_oauth_consent_policy_operations" ("resource", "tenantId", "workspaceId");

CREATE INDEX "mcp_oauth_notice_review_pointer_idx" ON "mcp_oauth_notice_reviews" ("scopeKey", "reference");

CREATE INDEX "mcp_oauth_grant_operation_grant_idx" ON "mcp_oauth_grant_operations" ("grantId");
