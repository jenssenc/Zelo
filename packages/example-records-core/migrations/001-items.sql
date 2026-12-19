-- 只建本 Core 自有表；没有账号、角色、默认授权或业务 Seed。
CREATE TABLE "core_example_records_locks" (
  "tenant_id" VARCHAR(36) NOT NULL,
  PRIMARY KEY ("tenant_id")
);

CREATE TABLE "core_example_records_items" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "created_by" VARCHAR(36) NOT NULL,
  "title" VARCHAR(160) NOT NULL,
  "description" TEXT NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "core_example_records_state_valid" CHECK ("state" IN ('active', 'archived')),
  CONSTRAINT "core_example_records_revision_valid" CHECK ("revision" >= 1 AND "revision" <= 9007199254740991)
);

CREATE INDEX "core_example_records_owner" ON "core_example_records_items" ("tenant_id", "created_by", "created_at", "id");

CREATE TABLE "core_example_records_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(36) NOT NULL,
  "fingerprint" CHAR(64) NOT NULL,
  "item_id" VARCHAR(36) NOT NULL,
  "result" JSONB NOT NULL,
  PRIMARY KEY ("tenant_id", "operation_id"),
  CONSTRAINT "core_example_records_operation_item" FOREIGN KEY ("tenant_id", "item_id") REFERENCES "core_example_records_items" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE INDEX "core_example_records_operation" ON "core_example_records_operations" ("tenant_id", "item_id");
