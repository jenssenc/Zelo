ALTER TABLE "core_example_records_items" ADD COLUMN "category" VARCHAR(20) NOT NULL DEFAULT 'general', ADD COLUMN "visibility" VARCHAR(16) NOT NULL DEFAULT 'private';

CREATE TABLE "core_example_records_bc_locks" (
  "tenant_id" VARCHAR(64) NOT NULL,
  "object_type" VARCHAR(48) NOT NULL,
  PRIMARY KEY ("tenant_id", "object_type")
);

CREATE TABLE "core_example_records_bc" (
  "tenant_id" VARCHAR(64) NOT NULL,
  "object_type" VARCHAR(48) NOT NULL,
  "kind" VARCHAR(16) NOT NULL,
  "id" VARCHAR(64) NOT NULL,
  "owner_id" VARCHAR(64) NOT NULL,
  "revision" INTEGER NOT NULL,
  "body" JSONB NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  PRIMARY KEY ("tenant_id", "object_type", "kind", "id")
);

CREATE INDEX "owner_lookup" ON "core_example_records_bc" ("tenant_id", "object_type", "kind", "owner_id", "id");

CREATE TABLE "core_example_records_bc_history" (
  "tenant_id" VARCHAR(64) NOT NULL,
  "object_type" VARCHAR(48) NOT NULL,
  "kind" VARCHAR(16) NOT NULL,
  "id" VARCHAR(64) NOT NULL,
  "owner_id" VARCHAR(64) NOT NULL,
  "revision" INTEGER NOT NULL,
  "body" JSONB NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "actor_id" VARCHAR(64) NOT NULL,
  PRIMARY KEY ("tenant_id", "object_type", "kind", "id", "revision")
);
