-- 归属example-tickets Core。仅在选择该Core且完成部署授权后应用，公共无Core库不执行。
-- 同库身份和Core授权沿宿主读取；此处不新建用户、租户或默认授权。
CREATE TABLE "example_tickets_tenant_locks" (
  "tenant_id" VARCHAR(36) NOT NULL,
  PRIMARY KEY ("tenant_id")
);

CREATE TABLE "example_tickets" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "subject" VARCHAR(160) NOT NULL,
  "description" TEXT NOT NULL,
  "created_by" VARCHAR(36) NOT NULL,
  "assignee_id" VARCHAR(36),
  "state" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "example_tickets_state_valid" CHECK ("state" IN ('open', 'in_progress', 'closed')),
  CONSTRAINT "example_tickets_revision_valid" CHECK ("revision" >= 1 AND "revision" <= 9007199254740991)
);

CREATE INDEX "example_tickets_creator" ON "example_tickets" ("tenant_id", "created_by", "created_at", "id");
CREATE INDEX "example_tickets_assignee" ON "example_tickets" ("tenant_id", "assignee_id", "created_at", "id");
CREATE INDEX "example_tickets_state" ON "example_tickets" ("tenant_id", "state", "created_at", "id");

CREATE TABLE "example_ticket_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(36) NOT NULL,
  "fingerprint" CHAR(64) NOT NULL,
  "ticket_id" VARCHAR(36) NOT NULL,
  "result" JSONB NOT NULL,
  PRIMARY KEY ("tenant_id", "operation_id"),
  CONSTRAINT "example_ticket_operations_ticket" FOREIGN KEY ("tenant_id", "ticket_id") REFERENCES "example_tickets" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE INDEX "example_ticket_operations_object" ON "example_ticket_operations" ("tenant_id", "ticket_id");
