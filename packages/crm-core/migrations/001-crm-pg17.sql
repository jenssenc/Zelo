-- CRM PostgreSQL 17 初始基线：由 ef1ca69935c900fb6fda6a5ebfb4231b47623a5e 的 56 份迁移完整结构生成。
-- 原件及原迁移账保留在固定 Git 提交；此 PG 链只部署到新库，后续只追加。

CREATE TABLE "crm_pipeline_versions" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "version" BIGINT NOT NULL,
  "definition" JSONB NOT NULL,
  CONSTRAINT "crm_pipeline_versions_pkey" PRIMARY KEY ("tenant_id", "version"),
  CONSTRAINT "crm_pipeline_version_valid" CHECK ("version" BETWEEN 1 AND 9007199254740991),
  CONSTRAINT "crm_pipeline_versions_version_nonnegative" CHECK ("version" >= 0)
);


CREATE TABLE "crm_settings" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "time_zone" VARCHAR(80) NOT NULL,
  "default_currency" TEXT NOT NULL,
  "default_source_id" VARCHAR(36) NOT NULL,
  "sources" JSONB NOT NULL,
  "revision" BIGINT NOT NULL,
  "pipeline_version" BIGINT NOT NULL,
  "created_by" VARCHAR(200) NOT NULL,
  "updated_by" VARCHAR(200) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "crm_settings_pkey" PRIMARY KEY ("tenant_id"),
  CONSTRAINT "crm_settings_revision_valid" CHECK ("revision" BETWEEN 1 AND 9007199254740991),
  CONSTRAINT "crm_settings_pipeline_valid" CHECK ("pipeline_version" BETWEEN 1 AND 9007199254740991),
  CONSTRAINT "crm_settings_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "crm_settings_pipeline_version_nonnegative" CHECK ("pipeline_version" >= 0)
);

CREATE INDEX "crm_settings_pipeline" ON "crm_settings" ("tenant_id", "pipeline_version");

CREATE TABLE "crm_setting_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(200) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "result" JSONB NOT NULL,
  CONSTRAINT "crm_setting_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id")
);


CREATE TABLE "crm_parties" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "kind" VARCHAR(20) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_parties_pkey" PRIMARY KEY ("tenant_id", "id")
);


CREATE TABLE "crm_customers" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "party_id" VARCHAR(36) NOT NULL,
  "owner_id" VARCHAR(200) NOT NULL,
  "kind" VARCHAR(20) NOT NULL,
  "name" VARCHAR(160) NOT NULL,
  "lifecycle" VARCHAR(20) NOT NULL,
  "archived" BOOLEAN NOT NULL,
  "revision" BIGINT NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_customers_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_customers_revision_valid" CHECK ("revision" BETWEEN 1 AND 9007199254740991),
  CONSTRAINT "crm_customers_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE UNIQUE INDEX "crm_customer_party_unique" ON "crm_customers" ("tenant_id", "party_id");
CREATE INDEX "crm_customer_owner" ON "crm_customers" ("tenant_id", "owner_id", "archived", "id");

CREATE TABLE "crm_customer_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(200) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "result" JSONB NOT NULL,
  CONSTRAINT "crm_customer_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id")
);


CREATE TABLE "crm_activities" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "collaboration_id" VARCHAR(128) NOT NULL,
  "source_event_id" VARCHAR(128) NOT NULL,
  "revision" BIGINT NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_activities_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_activity_revision_valid" CHECK ("revision" BETWEEN 1 AND 9007199254740991),
  CONSTRAINT "crm_activities_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE UNIQUE INDEX "crm_activity_collaboration_unique" ON "crm_activities" ("tenant_id", "collaboration_id");
CREATE INDEX "crm_activity_customer" ON "crm_activities" ("tenant_id", "customer_id", "id");

CREATE TABLE "crm_followup_tasks" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "activity_id" VARCHAR(36) NOT NULL,
  "collaboration_id" VARCHAR(128) NOT NULL,
  "assignee_id" VARCHAR(200) NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "due_at" TIMESTAMP(3) NOT NULL,
  "revision" BIGINT NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_followup_tasks_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_task_revision_valid" CHECK ("revision" BETWEEN 1 AND 9007199254740991),
  CONSTRAINT "crm_followup_tasks_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE UNIQUE INDEX "crm_task_collaboration_unique" ON "crm_followup_tasks" ("tenant_id", "collaboration_id");
CREATE INDEX "crm_task_customer" ON "crm_followup_tasks" ("tenant_id", "customer_id", "id");
CREATE INDEX "crm_task_assignee" ON "crm_followup_tasks" ("tenant_id", "assignee_id", "state", "due_at");
CREATE INDEX "crm_task_activity_fk_idx" ON "crm_followup_tasks" ("tenant_id", "activity_id");

CREATE TABLE "crm_timeline_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(200) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "result" JSONB NOT NULL,
  CONSTRAINT "crm_timeline_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id")
);


CREATE TABLE "crm_contact_relations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "person_id" VARCHAR(36) NOT NULL,
  "active" BOOLEAN NOT NULL,
  "revision" BIGINT NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_contact_relations_pkey" PRIMARY KEY ("tenant_id", "customer_id", "id"),
  CONSTRAINT "crm_contact_revision_valid" CHECK ("revision" BETWEEN 1 AND 9007199254740991),
  CONSTRAINT "crm_contact_relations_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE INDEX "crm_contact_customer_status" ON "crm_contact_relations" ("tenant_id", "customer_id", "active", "id");
CREATE INDEX "crm_contact_customer_person" ON "crm_contact_relations" ("tenant_id", "customer_id", "person_id", "active");
CREATE INDEX "crm_contact_person" ON "crm_contact_relations" ("tenant_id", "person_id");

CREATE TABLE "crm_contact_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "contact_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(200) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "result" JSONB NOT NULL,
  CONSTRAINT "crm_contact_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id")
);

CREATE INDEX "crm_contact_operation_relation" ON "crm_contact_operations" ("tenant_id", "customer_id", "contact_id");

CREATE TABLE "crm_contact_points" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "contact_id" VARCHAR(36),
  "relation_key" VARCHAR(44) NOT NULL,
  "kind" VARCHAR(20) NOT NULL,
  "normalized" VARCHAR(254) NOT NULL,
  "destination_key" TEXT NOT NULL,
  "active" BOOLEAN NOT NULL,
  "revision" BIGINT NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_contact_points_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_contact_point_revision_valid" CHECK ("revision" BETWEEN 1 AND 9007199254740991),
  CONSTRAINT "crm_contact_points_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE UNIQUE INDEX "crm_contact_point_per_relation" ON "crm_contact_points" ("tenant_id", "customer_id", "relation_key", "kind", "normalized");
CREATE INDEX "crm_contact_point_list" ON "crm_contact_points" ("tenant_id", "customer_id", "relation_key", "active", "id");
CREATE INDEX "crm_contact_point_relation" ON "crm_contact_points" ("tenant_id", "customer_id", "contact_id");
CREATE INDEX "crm_contact_point_destination" ON "crm_contact_points" ("tenant_id", "destination_key", "id");

CREATE TABLE "crm_contact_preference_events" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "point_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "channel" VARCHAR(20) NOT NULL,
  "purpose" VARCHAR(32) NOT NULL,
  "decision" VARCHAR(20) NOT NULL,
  "evidence_scope" VARCHAR(20) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_contact_preference_events_pkey" PRIMARY KEY ("tenant_id", "point_id", "revision"),
  CONSTRAINT "crm_contact_preference_events_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE INDEX "crm_contact_preference_find" ON "crm_contact_preference_events" ("tenant_id", "point_id", "channel", "purpose", "decision", "evidence_scope");

CREATE TABLE "crm_contact_point_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "point_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(200) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "result" JSONB NOT NULL,
  CONSTRAINT "crm_contact_point_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id")
);

CREATE INDEX "crm_contact_point_operation_target" ON "crm_contact_point_operations" ("tenant_id", "point_id");

CREATE TABLE "crm_attachment_bindings" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "file_asset_id" VARCHAR(37) NOT NULL,
  "object_type" VARCHAR(20) NOT NULL,
  "object_id" VARCHAR(36) NOT NULL,
  "content_hash" TEXT NOT NULL,
  "attached_at" VARCHAR(24) NOT NULL,
  "detached_at" VARCHAR(24),
  CONSTRAINT "crm_attachment_bindings_pkey" PRIMARY KEY ("tenant_id", "file_asset_id")
);

CREATE INDEX "crm_attachment_by_object" ON "crm_attachment_bindings" ("tenant_id", "object_type", "object_id", "detached_at", "file_asset_id");

CREATE TABLE "crm_attachment_detach_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "file_asset_id" VARCHAR(37) NOT NULL,
  "actor_id" VARCHAR(200) NOT NULL,
  CONSTRAINT "crm_attachment_detach_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id")
);

CREATE INDEX "crm_attachment_detach_asset" ON "crm_attachment_detach_operations" ("tenant_id", "file_asset_id");

CREATE TABLE "crm_customer_shares" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "member_id" VARCHAR(200) NOT NULL,
  "owner_id" VARCHAR(200) NOT NULL,
  "assignment_revision" BIGINT NOT NULL,
  "enabled" BOOLEAN NOT NULL,
  "revision" BIGINT NOT NULL,
  CONSTRAINT "crm_customer_shares_pkey" PRIMARY KEY ("tenant_id", "customer_id", "member_id"),
  CONSTRAINT "crm_customer_share_revision_valid" CHECK ("revision" BETWEEN 1 AND 9007199254740991),
  CONSTRAINT "crm_customer_shares_assignment_revision_nonnegative" CHECK ("assignment_revision" >= 0),
  CONSTRAINT "crm_customer_shares_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE INDEX "crm_customer_share_for_member" ON "crm_customer_shares" ("tenant_id", "member_id", "enabled", "customer_id");

CREATE TABLE "crm_customer_share_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "member_id" VARCHAR(200) NOT NULL,
  "actor_id" VARCHAR(200) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "result" JSONB NOT NULL,
  CONSTRAINT "crm_customer_share_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id")
);

CREATE INDEX "crm_customer_share_operation_subject" ON "crm_customer_share_operations" ("tenant_id", "customer_id", "member_id");

CREATE TABLE "crm_pipeline_publications" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "version" BIGINT NOT NULL,
  "operator_id" VARCHAR(200) NOT NULL,
  "published_at" TIMESTAMP(3) NOT NULL,
  "reason" VARCHAR(240) NOT NULL,
  CONSTRAINT "crm_pipeline_publications_pkey" PRIMARY KEY ("tenant_id", "version"),
  CONSTRAINT "crm_pipeline_publications_version_nonnegative" CHECK ("version" >= 0)
);


CREATE TABLE "crm_opportunities" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "owner_id" VARCHAR(200) NOT NULL,
  "pipeline_version" BIGINT NOT NULL,
  "revision" BIGINT NOT NULL,
  "value" JSONB NOT NULL,
  "migration_preview_fingerprint" TEXT,
  CONSTRAINT "crm_opportunities_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_opportunity_revision_valid" CHECK ("revision" BETWEEN 1 AND 9007199254740991),
  CONSTRAINT "crm_opportunities_pipeline_version_nonnegative" CHECK ("pipeline_version" >= 0),
  CONSTRAINT "crm_opportunities_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE INDEX "crm_opportunity_customer" ON "crm_opportunities" ("tenant_id", "customer_id", "owner_id", "id");
CREATE INDEX "crm_opportunity_pipeline" ON "crm_opportunities" ("tenant_id", "pipeline_version");
CREATE INDEX "crm_opportunity_owner_version" ON "crm_opportunities" ("tenant_id", "owner_id", "pipeline_version", "id");

CREATE TABLE "crm_opportunity_stage_events" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "opportunity_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_opportunity_stage_events_pkey" PRIMARY KEY ("tenant_id", "opportunity_id", "revision"),
  CONSTRAINT "crm_opportunity_stage_events_revision_nonnegative" CHECK ("revision" >= 0)
);


CREATE TABLE "crm_opportunity_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "opportunity_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(200) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "result" JSONB NOT NULL,
  CONSTRAINT "crm_opportunity_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id")
);

CREATE INDEX "crm_opportunity_operation_target" ON "crm_opportunity_operations" ("tenant_id", "opportunity_id");

CREATE TABLE "crm_opportunity_close_results" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "opportunity_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_opportunity_close_results_pkey" PRIMARY KEY ("tenant_id", "opportunity_id", "id"),
  CONSTRAINT "crm_opportunity_close_results_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE UNIQUE INDEX "crm_opportunity_closed_revision" ON "crm_opportunity_close_results" ("tenant_id", "opportunity_id", "revision");

CREATE TABLE "crm_opportunity_stakeholders" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "opportunity_id" VARCHAR(36) NOT NULL,
  "relation_key" VARCHAR(44) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_opportunity_stakeholders_pkey" PRIMARY KEY ("tenant_id", "opportunity_id", "relation_key")
);


CREATE TABLE "crm_opportunity_close_files" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "opportunity_id" VARCHAR(36) NOT NULL,
  "close_id" VARCHAR(36) NOT NULL,
  "file_asset_id" VARCHAR(37) NOT NULL,
  "content_hash" TEXT NOT NULL,
  CONSTRAINT "crm_opportunity_close_files_pkey" PRIMARY KEY ("tenant_id", "opportunity_id", "close_id", "file_asset_id")
);

CREATE INDEX "crm_close_file_asset" ON "crm_opportunity_close_files" ("tenant_id", "file_asset_id");

CREATE TABLE "crm_opportunity_tasks" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "opportunity_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_opportunity_tasks_pkey" PRIMARY KEY ("tenant_id", "opportunity_id", "id"),
  CONSTRAINT "crm_opportunity_tasks_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE INDEX "crm_opp_task_state" ON "crm_opportunity_tasks" ("tenant_id", "opportunity_id", "state", "id");

CREATE TABLE "crm_opportunity_close_tasks" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "opportunity_id" VARCHAR(36) NOT NULL,
  "close_id" VARCHAR(36) NOT NULL,
  "task_id" VARCHAR(36) NOT NULL,
  "decision" JSONB NOT NULL,
  CONSTRAINT "crm_opportunity_close_tasks_pkey" PRIMARY KEY ("tenant_id", "opportunity_id", "close_id", "task_id")
);

CREATE INDEX "crm_opp_close_task_target" ON "crm_opportunity_close_tasks" ("tenant_id", "opportunity_id", "task_id");

CREATE TABLE "crm_manual_activities" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "object_type" VARCHAR(20) NOT NULL,
  "object_id" VARCHAR(36) NOT NULL,
  "occurred_at" TIMESTAMP(3) NOT NULL,
  "revoked" BOOLEAN NOT NULL,
  "revision" BIGINT NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_manual_activities_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_manual_activities_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE INDEX "crm_manual_activity_scope" ON "crm_manual_activities" ("tenant_id", "object_type", "object_id", "occurred_at", "id");

CREATE TABLE "crm_manual_activity_versions" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "activity_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_manual_activity_versions_pkey" PRIMARY KEY ("tenant_id", "activity_id", "revision"),
  CONSTRAINT "crm_manual_activity_versions_revision_nonnegative" CHECK ("revision" >= 0)
);


CREATE TABLE "crm_manual_activity_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "activity_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(200) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "result" JSONB NOT NULL,
  CONSTRAINT "crm_manual_activity_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id")
);

CREATE INDEX "crm_manual_activity_op_target" ON "crm_manual_activity_operations" ("tenant_id", "activity_id");

CREATE TABLE "crm_customer_tasks" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "assignee_id" VARCHAR(200) NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "due_at" TIMESTAMP(3) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_customer_tasks_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_customer_tasks_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE INDEX "crm_customer_task_scope" ON "crm_customer_tasks" ("tenant_id", "customer_id", "assignee_id", "due_at", "id");
CREATE INDEX "crm_customer_task_due" ON "crm_customer_tasks" ("tenant_id", "assignee_id", "state", "due_at", "id");
CREATE INDEX "crm_customer_task_pending" ON "crm_customer_tasks" ("tenant_id", "customer_id", "state");

CREATE TABLE "crm_customer_task_versions" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "task_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_customer_task_versions_pkey" PRIMARY KEY ("tenant_id", "task_id", "revision"),
  CONSTRAINT "crm_customer_task_versions_revision_nonnegative" CHECK ("revision" >= 0)
);


CREATE TABLE "crm_customer_task_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "task_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(200) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "result" JSONB NOT NULL,
  CONSTRAINT "crm_customer_task_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id")
);

CREATE INDEX "crm_customer_task_operation_target" ON "crm_customer_task_operations" ("tenant_id", "task_id");

CREATE TABLE "crm_task_reminders" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "task_kind" VARCHAR(20) NOT NULL,
  "parent_id" VARCHAR(36) NOT NULL,
  "task_id" VARCHAR(36) NOT NULL,
  "schedule_revision" BIGINT NOT NULL,
  "recipient_id" VARCHAR(200) NOT NULL,
  "scheduled_at" TIMESTAMP(3) NOT NULL,
  "generated_at" TIMESTAMP(3) NOT NULL,
  "generated_by" VARCHAR(36) NOT NULL,
  "read_at" TIMESTAMP(3),
  CONSTRAINT "crm_task_reminders_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_task_reminders_schedule_revision_nonnegative" CHECK ("schedule_revision" >= 0)
);

CREATE UNIQUE INDEX "crm_task_reminder_schedule" ON "crm_task_reminders" ("tenant_id", "task_kind", "parent_id", "task_id", "schedule_revision", "recipient_id");
CREATE INDEX "crm_task_reminder_inbox" ON "crm_task_reminders" ("tenant_id", "recipient_id", "generated_at", "id");

CREATE TABLE "crm_opportunity_customer_access" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "opportunity_id" VARCHAR(36) NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "customer_owner_id" VARCHAR(200) NOT NULL,
  "opportunity_owner_id" VARCHAR(200) NOT NULL,
  "assignment_revision" BIGINT NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "granted_at" TIMESTAMP(3) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_opportunity_customer_access_pkey" PRIMARY KEY ("tenant_id", "opportunity_id"),
  CONSTRAINT "crm_opportunity_customer_access_assignment_revision_nonnegative" CHECK ("assignment_revision" >= 0)
);

CREATE INDEX "crm_opportunity_customer_access_owner" ON "crm_opportunity_customer_access" ("tenant_id", "customer_id", "opportunity_owner_id");

CREATE TABLE "crm_customer_handoff_previews" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(200) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  CONSTRAINT "crm_customer_handoff_previews_pkey" PRIMARY KEY ("tenant_id", "customer_id", "actor_id")
);


CREATE TABLE "crm_customer_handoff_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(200) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "result" JSONB NOT NULL,
  "changes" JSONB NOT NULL,
  CONSTRAINT "crm_customer_handoff_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id")
);

CREATE INDEX "crm_customer_handoff_history" ON "crm_customer_handoff_operations" ("tenant_id", "customer_id", "operation_id");

CREATE TABLE "crm_leads" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "owner_id" VARCHAR(200),
  "state" VARCHAR(16) NOT NULL,
  "archived" BOOLEAN NOT NULL DEFAULT FALSE,
  "revision" BIGINT NOT NULL,
  "name" VARCHAR(160) NOT NULL,
  "kind" VARCHAR(16) NOT NULL,
  "source_id" VARCHAR(36) NOT NULL,
  "demand" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "value" JSONB NOT NULL,
  "history_owner_id" VARCHAR(200),
  CONSTRAINT "crm_leads_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_leads_state" CHECK ("state" IN ('new', 'following', 'invalid', 'converted')),
  CONSTRAINT "crm_leads_kind" CHECK ("kind" IN ('unknown', 'organization', 'person')),
  CONSTRAINT "crm_leads_following_owner" CHECK ("state" <> 'following' OR "owner_id" IS NOT NULL),
  CONSTRAINT "crm_leads_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE INDEX "crm_leads_owner_state" ON "crm_leads" ("tenant_id", "owner_id", "archived", "state", "id");
CREATE INDEX "crm_leads_source" ON "crm_leads" ("tenant_id", "source_id", "id");
CREATE INDEX "crm_lead_history_owner" ON "crm_leads" ("tenant_id", "history_owner_id", "state", "archived", "id");

CREATE TABLE "crm_lead_versions" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "lead_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_lead_versions_pkey" PRIMARY KEY ("tenant_id", "lead_id", "revision"),
  CONSTRAINT "crm_lead_versions_revision_nonnegative" CHECK ("revision" >= 0)
);


CREATE TABLE "crm_lead_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "lead_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(200) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "result" JSONB NOT NULL,
  CONSTRAINT "crm_lead_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id")
);

CREATE INDEX "crm_lead_operation_actor" ON "crm_lead_operations" ("tenant_id", "actor_id", "operation_id");
CREATE INDEX "crm_lead_operation_lead_fk_idx" ON "crm_lead_operations" ("tenant_id", "lead_id");

CREATE TABLE "crm_lead_contact_points" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "lead_id" VARCHAR(36) NOT NULL,
  "kind" VARCHAR(20) NOT NULL,
  "normalized" VARCHAR(254) NOT NULL,
  "destination_key" TEXT NOT NULL,
  "active" BOOLEAN NOT NULL,
  "revision" BIGINT NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_lead_contact_points_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_lead_point_revision_valid" CHECK ("revision" BETWEEN 1 AND 9007199254740991),
  CONSTRAINT "crm_lead_contact_points_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE UNIQUE INDEX "crm_lead_point_identity" ON "crm_lead_contact_points" ("tenant_id", "lead_id", "kind", "normalized");
CREATE INDEX "crm_lead_point_list" ON "crm_lead_contact_points" ("tenant_id", "lead_id", "active", "id");
CREATE INDEX "crm_lead_point_destination" ON "crm_lead_contact_points" ("tenant_id", "destination_key", "id");

CREATE TABLE "crm_lead_contact_preference_events" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "point_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "channel" VARCHAR(20) NOT NULL,
  "purpose" VARCHAR(32) NOT NULL,
  "decision" VARCHAR(20) NOT NULL,
  "evidence_scope" VARCHAR(20) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_lead_contact_preference_events_pkey" PRIMARY KEY ("tenant_id", "point_id", "revision"),
  CONSTRAINT "crm_lead_contact_preference_events_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE INDEX "crm_lead_preference_find" ON "crm_lead_contact_preference_events" ("tenant_id", "point_id", "channel", "purpose", "decision", "evidence_scope");

CREATE TABLE "crm_lead_contact_point_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "lead_id" VARCHAR(36) NOT NULL,
  "point_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(200) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "result" JSONB NOT NULL,
  CONSTRAINT "crm_lead_contact_point_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id")
);

CREATE INDEX "crm_lead_point_operation_actor" ON "crm_lead_contact_point_operations" ("tenant_id", "actor_id", "operation_id");
CREATE INDEX "crm_lead_point_operation_point_fk_idx" ON "crm_lead_contact_point_operations" ("tenant_id", "point_id");
CREATE INDEX "crm_lead_point_operation_lead_fk_idx" ON "crm_lead_contact_point_operations" ("tenant_id", "lead_id");

CREATE TABLE "crm_lead_conversion_previews" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "lead_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(200) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "consumed" BOOLEAN NOT NULL DEFAULT FALSE,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_lead_conversion_previews_pkey" PRIMARY KEY ("tenant_id", "id")
);

CREATE INDEX "crm_lead_conversion_preview_lead" ON "crm_lead_conversion_previews" ("tenant_id", "lead_id", "id");
CREATE INDEX "crm_lead_conversion_preview_expiry" ON "crm_lead_conversion_previews" ("tenant_id", "consumed", "expires_at");

CREATE TABLE "crm_lead_conversions" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "lead_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(200) NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_lead_conversions_pkey" PRIMARY KEY ("tenant_id", "id")
);

CREATE UNIQUE INDEX "crm_lead_conversion_once" ON "crm_lead_conversions" ("tenant_id", "lead_id");
CREATE UNIQUE INDEX "crm_lead_conversion_operation" ON "crm_lead_conversions" ("tenant_id", "operation_id");
CREATE INDEX "crm_lead_conversion_customer" ON "crm_lead_conversions" ("tenant_id", "customer_id", "id");

CREATE TABLE "crm_lead_tasks" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "lead_id" VARCHAR(36) NOT NULL,
  "assignee_id" VARCHAR(200) NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "due_at" TIMESTAMP(3) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_lead_tasks_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_lead_tasks_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE INDEX "crm_lead_task_scope" ON "crm_lead_tasks" ("tenant_id", "lead_id", "assignee_id", "due_at", "id");
CREATE INDEX "crm_lead_task_due" ON "crm_lead_tasks" ("tenant_id", "assignee_id", "state", "due_at", "id");
CREATE INDEX "crm_lead_task_pending" ON "crm_lead_tasks" ("tenant_id", "lead_id", "state");

CREATE TABLE "crm_lead_task_versions" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "task_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_lead_task_versions_pkey" PRIMARY KEY ("tenant_id", "task_id", "revision"),
  CONSTRAINT "crm_lead_task_versions_revision_nonnegative" CHECK ("revision" >= 0)
);


CREATE TABLE "crm_lead_task_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "task_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(200) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "result" JSONB NOT NULL,
  CONSTRAINT "crm_lead_task_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id")
);

CREATE INDEX "crm_lead_task_operation_target" ON "crm_lead_task_operations" ("tenant_id", "task_id");

CREATE TABLE "crm_lead_record_handoffs" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "conversion_id" VARCHAR(36) NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "lead_id" VARCHAR(36) NOT NULL,
  "record_type" VARCHAR(16) NOT NULL,
  "record_id" VARCHAR(37) NOT NULL,
  "source_type" VARCHAR(20) NOT NULL,
  "source_id" VARCHAR(36) NOT NULL,
  "source_revision" BIGINT,
  "content_hash" TEXT NOT NULL,
  "transferred_at" TIMESTAMP(3) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_lead_record_handoffs_pkey" PRIMARY KEY ("tenant_id", "conversion_id", "record_type", "record_id"),
  CONSTRAINT "crm_lead_record_kind" CHECK ("record_type" IN ('activity', 'attachment')),
  CONSTRAINT "crm_lead_record_source" CHECK ("source_type" IN ('lead', 'activity')),
  CONSTRAINT "crm_lead_record_handoffs_source_revision_nonnegative" CHECK ("source_revision" >= 0)
);

CREATE UNIQUE INDEX "crm_lead_record_once" ON "crm_lead_record_handoffs" ("tenant_id", "lead_id", "record_type", "record_id");
CREATE INDEX "crm_lead_record_customer" ON "crm_lead_record_handoffs" ("tenant_id", "customer_id", "record_type", "record_id");

CREATE TABLE "crm_import_batches" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "owner_id" VARCHAR(200) NOT NULL,
  "revision" BIGINT NOT NULL,
  "state" VARCHAR(16) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_import_batches_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_import_revision" CHECK ("revision" >= 1 AND "revision" <= 9007199254740991),
  CONSTRAINT "crm_import_state" CHECK ("state" IN ('draft', 'validated', 'running', 'completed', 'partial', 'stopped', 'reconciling')),
  CONSTRAINT "crm_import_batches_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE INDEX "crm_import_owner" ON "crm_import_batches" ("tenant_id", "owner_id", "id");

CREATE TABLE "crm_import_sources" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "batch_id" VARCHAR(36) NOT NULL,
  "file_asset_id" VARCHAR(37) NOT NULL,
  "content_hash" TEXT NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_import_sources_pkey" PRIMARY KEY ("tenant_id", "batch_id", "file_asset_id")
);


CREATE TABLE "crm_import_previews" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "batch_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "file_asset_id" VARCHAR(37) NOT NULL,
  "content_hash" TEXT NOT NULL,
  "row_count" BIGINT NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_import_previews_pkey" PRIMARY KEY ("tenant_id", "batch_id", "id"),
  CONSTRAINT "crm_import_preview_rows" CHECK ("row_count" >= 1 AND "row_count" <= 500),
  CONSTRAINT "crm_import_previews_row_count_nonnegative" CHECK ("row_count" >= 0)
);

CREATE INDEX "crm_import_preview_source_fk_idx" ON "crm_import_previews" ("tenant_id", "batch_id", "file_asset_id");

CREATE TABLE "crm_import_rows" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "batch_id" VARCHAR(36) NOT NULL,
  "preview_id" VARCHAR(36) NOT NULL,
  "row_number" BIGINT NOT NULL,
  "row_key" VARCHAR(80),
  "operation_id" VARCHAR(36) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "record_type" VARCHAR(16) NOT NULL,
  "state" VARCHAR(24) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_import_rows_pkey" PRIMARY KEY ("tenant_id", "batch_id", "preview_id", "row_number"),
  CONSTRAINT "crm_import_row_number" CHECK ("row_number" >= 1 AND "row_number" <= 500),
  CONSTRAINT "crm_import_row_state" CHECK ("state" IN ('pending', 'processing', 'committed', 'rejected', 'dependency_unmet', 'unknown', 'cancelled')),
  CONSTRAINT "crm_import_row_type" CHECK ("record_type" IN ('lead', 'customer', 'contact', 'invalid')),
  CONSTRAINT "crm_import_rows_row_number_nonnegative" CHECK ("row_number" >= 0)
);

CREATE INDEX "crm_import_row_key" ON "crm_import_rows" ("tenant_id", "batch_id", "preview_id", "row_key");

CREATE TABLE "crm_import_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "batch_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(200) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_import_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id")
);

CREATE INDEX "crm_import_operation_batch_fk_idx" ON "crm_import_operations" ("tenant_id", "batch_id");

CREATE TABLE "crm_import_executions" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "batch_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "preview_id" VARCHAR(36) NOT NULL,
  "owner_id" VARCHAR(200) NOT NULL,
  "revision" BIGINT NOT NULL,
  "state" VARCHAR(16) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_import_executions_pkey" PRIMARY KEY ("tenant_id", "batch_id", "id"),
  CONSTRAINT "crm_import_execution_revision" CHECK ("revision" >= 1 AND "revision" <= 9007199254740991),
  CONSTRAINT "crm_import_execution_state" CHECK ("state" IN ('active', 'stopped', 'complete')),
  CONSTRAINT "crm_import_executions_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE UNIQUE INDEX "crm_import_execution_preview" ON "crm_import_executions" ("tenant_id", "batch_id", "preview_id");
CREATE INDEX "crm_import_execution_scan" ON "crm_import_executions" ("state", "tenant_id", "batch_id", "id");

CREATE TABLE "crm_import_execution_rows" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "batch_id" VARCHAR(36) NOT NULL,
  "execution_id" VARCHAR(36) NOT NULL,
  "row_number" BIGINT NOT NULL,
  "revision" BIGINT NOT NULL,
  "state" VARCHAR(24) NOT NULL,
  "claim_id" VARCHAR(36),
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_import_execution_rows_pkey" PRIMARY KEY ("tenant_id", "batch_id", "execution_id", "row_number"),
  CONSTRAINT "crm_import_execution_row_revision" CHECK ("revision" >= 1 AND "revision" <= 9007199254740991),
  CONSTRAINT "crm_import_execution_row_state" CHECK ("state" IN ('pending', 'processing', 'committed', 'rejected', 'dependency_unmet', 'unknown', 'cancelled')),
  CONSTRAINT "crm_import_execution_rows_row_number_nonnegative" CHECK ("row_number" >= 0),
  CONSTRAINT "crm_import_execution_rows_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE INDEX "crm_import_execution_pending" ON "crm_import_execution_rows" ("tenant_id", "batch_id", "execution_id", "state", "row_number");

CREATE TABLE "crm_import_execution_controls" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "batch_id" VARCHAR(36) NOT NULL,
  "execution_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_import_execution_controls_pkey" PRIMARY KEY ("tenant_id", "operation_id"),
  CONSTRAINT "crm_import_execution_controls_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE INDEX "crm_import_execution_control_parent_fk_idx" ON "crm_import_execution_controls" ("tenant_id", "batch_id", "execution_id");

CREATE TABLE "crm_import_row_attempts" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "batch_id" VARCHAR(36) NOT NULL,
  "execution_id" VARCHAR(36) NOT NULL,
  "row_number" BIGINT NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "state" VARCHAR(24) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_import_row_attempts_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_import_attempt_state" CHECK ("state" IN ('claimed', 'committed', 'not_committed')),
  CONSTRAINT "crm_import_row_attempts_row_number_nonnegative" CHECK ("row_number" >= 0)
);

CREATE INDEX "crm_import_attempt_row_fk_idx" ON "crm_import_row_attempts" ("tenant_id", "batch_id", "execution_id", "row_number");

CREATE TABLE "crm_import_row_revisions" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "batch_id" VARCHAR(36) NOT NULL,
  "preview_id" VARCHAR(36) NOT NULL,
  "row_number" BIGINT NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "parent_id" VARCHAR(36),
  "root_operation_id" VARCHAR(36) NOT NULL,
  "domain_operation_id" VARCHAR(36) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_import_row_revisions_pkey" PRIMARY KEY ("tenant_id", "batch_id", "preview_id", "row_number", "id"),
  CONSTRAINT "crm_import_row_revision_valid" CHECK ("revision" >= 1 AND "revision" <= 9007199254740991),
  CONSTRAINT "crm_import_row_revisions_row_number_nonnegative" CHECK ("row_number" >= 0),
  CONSTRAINT "crm_import_row_revisions_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE UNIQUE INDEX "crm_import_row_revision_number" ON "crm_import_row_revisions" ("tenant_id", "batch_id", "preview_id", "row_number", "revision");
CREATE UNIQUE INDEX "crm_import_row_revision_operation" ON "crm_import_row_revisions" ("tenant_id", "domain_operation_id");
CREATE UNIQUE INDEX "crm_import_row_revision_command" ON "crm_import_row_revisions" ("tenant_id", "id");
CREATE INDEX "crm_import_row_revision_parent_fk_idx" ON "crm_import_row_revisions" ("tenant_id", "batch_id", "preview_id", "row_number", "parent_id");

CREATE TABLE "crm_export_jobs" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "owner_id" VARCHAR(191) NOT NULL,
  "revision" BIGINT NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_export_jobs_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_export_revision" CHECK ("revision" >= 1 AND "revision" <= 9007199254740991),
  CONSTRAINT "crm_export_state_valid" CHECK ("state" IN ('prepared', 'generating', 'unknown', 'ready', 'cancelled')),
  CONSTRAINT "crm_export_jobs_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE INDEX "crm_export_owner" ON "crm_export_jobs" ("tenant_id", "owner_id", "id");
CREATE INDEX "crm_export_state" ON "crm_export_jobs" ("tenant_id", "state", "expires_at");

CREATE TABLE "crm_export_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "job_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(191) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_export_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id")
);

CREATE INDEX "crm_export_operation_job_fk_idx" ON "crm_export_operations" ("tenant_id", "job_id");

CREATE TABLE "crm_customer_merge_previews" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "source_id" VARCHAR(36) NOT NULL,
  "target_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(200) NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_customer_merge_previews_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_merge_preview_distinct" CHECK ("source_id" <> "target_id")
);

CREATE INDEX "crm_merge_preview_actor" ON "crm_customer_merge_previews" ("tenant_id", "actor_id", "id");
CREATE INDEX "crm_merge_preview_expiry" ON "crm_customer_merge_previews" ("tenant_id", "expires_at", "id");
CREATE INDEX "crm_merge_preview_source_fk_idx" ON "crm_customer_merge_previews" ("tenant_id", "source_id");
CREATE INDEX "crm_merge_preview_target_fk_idx" ON "crm_customer_merge_previews" ("tenant_id", "target_id");

CREATE TABLE "crm_customer_merge_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "preview_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(200) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_customer_merge_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id")
);

CREATE INDEX "crm_merge_operation_preview_fk_idx" ON "crm_customer_merge_operations" ("tenant_id", "preview_id");

CREATE TABLE "crm_customer_merge_results" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "preview_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(200) NOT NULL,
  "source_id" VARCHAR(36) NOT NULL,
  "target_id" VARCHAR(36) NOT NULL,
  "source_party_id" VARCHAR(36) NOT NULL,
  "target_party_id" VARCHAR(36) NOT NULL,
  "source_revision" BIGINT NOT NULL,
  "target_revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_customer_merge_results_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_merge_result_distinct" CHECK ("source_id" <> "target_id" AND "source_party_id" <> "target_party_id"),
  CONSTRAINT "crm_customer_merge_results_source_revision_nonnegative" CHECK ("source_revision" >= 0),
  CONSTRAINT "crm_customer_merge_results_target_revision_nonnegative" CHECK ("target_revision" >= 0)
);

CREATE UNIQUE INDEX "crm_merge_original_operation" ON "crm_customer_merge_results" ("tenant_id", "operation_id");
CREATE UNIQUE INDEX "crm_merge_original_preview" ON "crm_customer_merge_results" ("tenant_id", "preview_id");
CREATE UNIQUE INDEX "crm_merge_original_customer" ON "crm_customer_merge_results" ("tenant_id", "source_id");
CREATE UNIQUE INDEX "crm_merge_original_party" ON "crm_customer_merge_results" ("tenant_id", "source_party_id");
CREATE INDEX "crm_merge_target" ON "crm_customer_merge_results" ("tenant_id", "target_id", "source_id");
CREATE INDEX "crm_merge_result_target_party_fk_idx" ON "crm_customer_merge_results" ("tenant_id", "target_party_id");

CREATE TABLE "crm_customer_merge_point_mappings" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "source_point_id" VARCHAR(36) NOT NULL,
  "target_point_id" VARCHAR(36) NOT NULL,
  "merge_id" VARCHAR(36) NOT NULL,
  CONSTRAINT "crm_customer_merge_point_mappings_pkey" PRIMARY KEY ("tenant_id", "source_point_id"),
  CONSTRAINT "crm_merge_point_distinct" CHECK ("source_point_id" <> "target_point_id")
);

CREATE INDEX "crm_merge_point_result_fk_idx" ON "crm_customer_merge_point_mappings" ("tenant_id", "merge_id");
CREATE INDEX "crm_merge_point_target_fk_idx" ON "crm_customer_merge_point_mappings" ("tenant_id", "target_point_id");

CREATE TABLE "crm_customer_archive_events" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_customer_archive_events_pkey" PRIMARY KEY ("tenant_id", "customer_id", "revision"),
  CONSTRAINT "crm_customer_archive_revision" CHECK ("revision" >= 1 AND "revision" <= 9007199254740991),
  CONSTRAINT "crm_customer_archive_events_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE UNIQUE INDEX "crm_customer_archive_operation" ON "crm_customer_archive_events" ("tenant_id", "operation_id");

CREATE TABLE "crm_first_followup_rules" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "owner_id" VARCHAR(191) NOT NULL,
  "rule_id" VARCHAR(41) NOT NULL,
  "revision" BIGINT NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_first_followup_rules_pkey" PRIMARY KEY ("tenant_id", "owner_id"),
  CONSTRAINT "crm_first_followup_rule_revision" CHECK ("revision" >= 1 AND "revision" <= 9007199254740991),
  CONSTRAINT "crm_first_followup_rules_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE UNIQUE INDEX "crm_first_followup_rule_id" ON "crm_first_followup_rules" ("tenant_id", "rule_id");

CREATE TABLE "crm_automation_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(191) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "result" JSONB NOT NULL,
  CONSTRAINT "crm_automation_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id")
);

CREATE INDEX "crm_automation_actor_operations" ON "crm_automation_operations" ("tenant_id", "actor_id");

CREATE TABLE "crm_first_followup_effects" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "owner_id" VARCHAR(191) NOT NULL,
  "event_id" VARCHAR(128) NOT NULL,
  "action_key" VARCHAR(191) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "state" VARCHAR(24) NOT NULL,
  "task_id" VARCHAR(36),
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_first_followup_effects_pkey" PRIMARY KEY ("tenant_id", "customer_id"),
  CONSTRAINT "crm_first_followup_effect_state" CHECK ("state" IN ('task_created','existing_task','existing_activity')),
  CONSTRAINT "crm_first_followup_effect_task" CHECK (("state" = 'task_created' AND "task_id" IS NOT NULL) OR ("state" <> 'task_created' AND "task_id" IS NULL))
);

CREATE UNIQUE INDEX "crm_first_followup_effect_id" ON "crm_first_followup_effects" ("tenant_id", "id");
CREATE UNIQUE INDEX "crm_first_followup_action_key" ON "crm_first_followup_effects" ("tenant_id", "action_key");
CREATE UNIQUE INDEX "crm_first_followup_operation" ON "crm_first_followup_effects" ("tenant_id", "operation_id");
CREATE INDEX "crm_first_followup_task_fk_idx" ON "crm_first_followup_effects" ("tenant_id", "task_id");

CREATE TABLE "crm_automation_execution_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(191) NOT NULL,
  "execution_id" VARCHAR(41) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "result" JSONB NOT NULL,
  CONSTRAINT "crm_automation_execution_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id")
);

CREATE INDEX "crm_automation_execution_actor" ON "crm_automation_execution_operations" ("tenant_id", "actor_id", "operation_id");
CREATE INDEX "crm_automation_execution_receipts" ON "crm_automation_execution_operations" ("tenant_id", "execution_id");

CREATE TABLE "crm_outreach_intents" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "customer_id" VARCHAR(36),
  "contact_id" VARCHAR(36),
  "point_id" VARCHAR(36),
  "owner_id" VARCHAR(191) NOT NULL,
  "source_key" VARCHAR(64) NOT NULL,
  "content_hash" TEXT NOT NULL,
  "state" VARCHAR(24) NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "value" JSONB NOT NULL,
  "lead_id" VARCHAR(36),
  "lead_point_id" VARCHAR(36),
  CONSTRAINT "crm_outreach_intents_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_outreach_revision_valid" CHECK ("revision" BETWEEN 1 AND 9007199254740991),
  CONSTRAINT "crm_outreach_target_valid" CHECK (
    ("customer_id" IS NOT NULL AND "point_id" IS NOT NULL AND "lead_id" IS NULL AND "lead_point_id" IS NULL)
    OR ("customer_id" IS NULL AND "contact_id" IS NULL AND "point_id" IS NULL AND "lead_id" IS NOT NULL AND "lead_point_id" IS NOT NULL)
  ),
  CONSTRAINT "crm_outreach_intents_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE UNIQUE INDEX "crm_outreach_original_source" ON "crm_outreach_intents" ("tenant_id", "source_key");
CREATE INDEX "crm_outreach_relation_list" ON "crm_outreach_intents" ("tenant_id", "customer_id", "owner_id", "contact_id", "created_at", "id");
CREATE INDEX "crm_outreach_pending" ON "crm_outreach_intents" ("tenant_id", "customer_id", "state", "id");
CREATE INDEX "crm_outreach_lead_list" ON "crm_outreach_intents" ("tenant_id", "lead_id", "owner_id", "created_at", "id");
CREATE INDEX "crm_outreach_lead_pending" ON "crm_outreach_intents" ("tenant_id", "lead_id", "state", "id");
CREATE INDEX "crm_outreach_point_fk_idx" ON "crm_outreach_intents" ("tenant_id", "point_id");
CREATE INDEX "crm_outreach_lead_point_fk_idx" ON "crm_outreach_intents" ("tenant_id", "lead_point_id");

CREATE TABLE "crm_outreach_versions" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "intent_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "actor_id" VARCHAR(191) NOT NULL,
  "at" TIMESTAMP(3) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_outreach_versions_pkey" PRIMARY KEY ("tenant_id", "intent_id", "revision"),
  CONSTRAINT "crm_outreach_versions_revision_nonnegative" CHECK ("revision" >= 0)
);


CREATE TABLE "crm_outreach_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "intent_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(191) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "result" JSONB NOT NULL,
  CONSTRAINT "crm_outreach_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id")
);

CREATE INDEX "crm_outreach_receipt_actor" ON "crm_outreach_operations" ("tenant_id", "actor_id", "operation_id");
CREATE INDEX "crm_outreach_receipt_intent" ON "crm_outreach_operations" ("tenant_id", "intent_id");

CREATE TABLE "crm_outreach_controls" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_outreach_controls_pkey" PRIMARY KEY ("tenant_id"),
  CONSTRAINT "crm_outreach_controls_revision_valid" CHECK ("revision" BETWEEN 1 AND 9007199254740991),
  CONSTRAINT "crm_outreach_controls_revision_nonnegative" CHECK ("revision" >= 0)
);


CREATE TABLE "crm_outreach_control_versions" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "actor_id" VARCHAR(191) NOT NULL,
  "at" TIMESTAMP(3) NOT NULL,
  "reason" VARCHAR(240) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_outreach_control_versions_pkey" PRIMARY KEY ("tenant_id", "revision"),
  CONSTRAINT "crm_outreach_control_versions_revision_nonnegative" CHECK ("revision" >= 0)
);


CREATE TABLE "crm_outreach_control_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(191) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "result" JSONB NOT NULL,
  CONSTRAINT "crm_outreach_control_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id")
);


CREATE TABLE "crm_outreach_deliveries" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "intent_id" VARCHAR(36) NOT NULL,
  "customer_id" VARCHAR(36),
  "contact_id" VARCHAR(36),
  "owner_id" VARCHAR(191) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "dispatch_key" TEXT NOT NULL,
  "destination_key" TEXT NOT NULL,
  "purpose" VARCHAR(32) NOT NULL,
  "content_hash" TEXT NOT NULL,
  "state" VARCHAR(24) NOT NULL,
  "fenced_at" TIMESTAMP(3) NOT NULL,
  "value" JSONB NOT NULL,
  "lead_id" VARCHAR(36),
  CONSTRAINT "crm_outreach_deliveries_pkey" PRIMARY KEY ("tenant_id", "intent_id"),
  CONSTRAINT "crm_outreach_delivery_state_valid" CHECK ("state" IN ('dispatch_fenced','accepted','not_accepted','unknown')),
  CONSTRAINT "crm_outreach_delivery_target_valid" CHECK (
    ("customer_id" IS NOT NULL AND "lead_id" IS NULL)
    OR ("customer_id" IS NULL AND "contact_id" IS NULL AND "lead_id" IS NOT NULL)
  )
);

CREATE UNIQUE INDEX "crm_outreach_single_dispatch" ON "crm_outreach_deliveries" ("tenant_id", "dispatch_key");
CREATE UNIQUE INDEX "crm_outreach_dispatch_operation" ON "crm_outreach_deliveries" ("tenant_id", "operation_id");
CREATE INDEX "crm_outreach_contact_frequency" ON "crm_outreach_deliveries" ("tenant_id", "destination_key", "purpose", "fenced_at");
CREATE INDEX "crm_outreach_tenant_frequency" ON "crm_outreach_deliveries" ("tenant_id", "fenced_at", "state");
CREATE INDEX "crm_outreach_lead_delivery" ON "crm_outreach_deliveries" ("tenant_id", "lead_id", "owner_id", "fenced_at", "intent_id");

CREATE TABLE "crm_outreach_delivery_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "intent_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(191) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "reason" VARCHAR(240) NOT NULL,
  "result" JSONB NOT NULL,
  CONSTRAINT "crm_outreach_delivery_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id")
);

CREATE INDEX "crm_outreach_delivery_operation_fk_idx" ON "crm_outreach_delivery_operations" ("tenant_id", "intent_id");

CREATE TABLE "crm_outreach_templates" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "customer_id" VARCHAR(36),
  "contact_id" VARCHAR(36),
  "point_id" VARCHAR(36),
  "owner_id" VARCHAR(191) NOT NULL,
  "state" VARCHAR(24) NOT NULL,
  "revision" BIGINT NOT NULL,
  "definition_hash" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "value" JSONB NOT NULL,
  "lead_id" VARCHAR(36),
  "lead_point_id" VARCHAR(36),
  CONSTRAINT "crm_outreach_templates_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_outreach_template_revision_valid" CHECK ("revision" BETWEEN 1 AND 9007199254740991),
  CONSTRAINT "crm_outreach_template_expiry_valid" CHECK ("expires_at" > "created_at"),
  CONSTRAINT "crm_outreach_template_primary_valid" CHECK (
    ("customer_id" IS NOT NULL AND "point_id" IS NOT NULL AND "lead_id" IS NULL AND "lead_point_id" IS NULL)
    OR ("customer_id" IS NULL AND "contact_id" IS NULL AND "point_id" IS NULL AND "lead_id" IS NOT NULL AND "lead_point_id" IS NOT NULL)
  ),
  CONSTRAINT "crm_outreach_templates_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE INDEX "crm_outreach_template_relation" ON "crm_outreach_templates" ("tenant_id", "customer_id", "owner_id", "contact_id", "created_at", "id");
CREATE INDEX "crm_outreach_template_lead" ON "crm_outreach_templates" ("tenant_id", "lead_id", "owner_id", "created_at", "id");
CREATE INDEX "crm_outreach_template_point_fk_idx" ON "crm_outreach_templates" ("tenant_id", "point_id");
CREATE INDEX "crm_outreach_template_lead_point_fk_idx" ON "crm_outreach_templates" ("tenant_id", "lead_id", "lead_point_id");

CREATE TABLE "crm_outreach_template_versions" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "authorization_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "actor_id" VARCHAR(191) NOT NULL,
  "at" TIMESTAMP(3) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_outreach_template_versions_pkey" PRIMARY KEY ("tenant_id", "authorization_id", "revision"),
  CONSTRAINT "crm_outreach_template_versions_revision_nonnegative" CHECK ("revision" >= 0)
);


CREATE TABLE "crm_outreach_template_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "authorization_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(191) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "result" JSONB NOT NULL,
  CONSTRAINT "crm_outreach_template_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id")
);

CREATE INDEX "crm_outreach_template_receipt_actor" ON "crm_outreach_template_operations" ("tenant_id", "actor_id", "operation_id");
CREATE INDEX "crm_outreach_template_operation_fk_idx" ON "crm_outreach_template_operations" ("tenant_id", "authorization_id");

CREATE TABLE "crm_outreach_template_uses" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "authorization_id" VARCHAR(36) NOT NULL,
  "source_key" TEXT NOT NULL,
  "intent_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "published_revision" BIGINT NOT NULL,
  "definition_hash" TEXT NOT NULL,
  "at" TIMESTAMP(3) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_outreach_template_uses_pkey" PRIMARY KEY ("tenant_id", "authorization_id", "source_key"),
  CONSTRAINT "crm_outreach_template_uses_published_revision_nonnegative" CHECK ("published_revision" >= 0)
);

CREATE UNIQUE INDEX "crm_outreach_template_use_intent" ON "crm_outreach_template_uses" ("tenant_id", "intent_id");
CREATE UNIQUE INDEX "crm_outreach_template_use_operation" ON "crm_outreach_template_uses" ("tenant_id", "operation_id");

CREATE TABLE "crm_outreach_runs" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "customer_id" VARCHAR(36),
  "contact_id" VARCHAR(36),
  "authorization_id" VARCHAR(36) NOT NULL,
  "owner_id" VARCHAR(191) NOT NULL,
  "revision" BIGINT NOT NULL,
  "state" VARCHAR(24) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "next_at" TIMESTAMP(3),
  "expires_at" TIMESTAMP(3) NOT NULL,
  "lease_token" VARCHAR(36),
  "lease_until" TIMESTAMP(3),
  "value" JSONB NOT NULL,
  "production_key" VARCHAR(64),
  "lead_id" VARCHAR(36),
  CONSTRAINT "crm_outreach_runs_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_outreach_run_revision_valid" CHECK ("revision" BETWEEN 1 AND 9007199254740991),
  CONSTRAINT "crm_outreach_run_lease_valid" CHECK (("lease_token" IS NULL) = ("lease_until" IS NULL)),
  CONSTRAINT "crm_outreach_run_primary_valid" CHECK (
    ("customer_id" IS NOT NULL AND "lead_id" IS NULL)
    OR ("customer_id" IS NULL AND "contact_id" IS NULL AND "lead_id" IS NOT NULL)
  ),
  CONSTRAINT "crm_outreach_runs_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE INDEX "crm_outreach_run_due" ON "crm_outreach_runs" ("state", "next_at", "lease_until", "tenant_id", "id");
CREATE INDEX "crm_outreach_run_relation" ON "crm_outreach_runs" ("tenant_id", "customer_id", "owner_id", "contact_id", "created_at", "id");
CREATE INDEX "crm_outreach_run_authorization" ON "crm_outreach_runs" ("tenant_id", "authorization_id", "state");
CREATE UNIQUE INDEX "crm_outreach_run_production" ON "crm_outreach_runs" ("tenant_id", "production_key");
CREATE INDEX "crm_outreach_run_lead" ON "crm_outreach_runs" ("tenant_id", "lead_id", "owner_id", "created_at", "id");

CREATE TABLE "crm_outreach_run_steps" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "run_id" VARCHAR(36) NOT NULL,
  "sequence" BIGINT NOT NULL,
  "intent_id" VARCHAR(36) NOT NULL,
  "prepare_operation_id" VARCHAR(36) NOT NULL,
  "dispatch_operation_id" VARCHAR(36) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_outreach_run_steps_pkey" PRIMARY KEY ("tenant_id", "run_id", "sequence"),
  CONSTRAINT "crm_outreach_run_sequence_valid" CHECK ("sequence" BETWEEN 1 AND 20),
  CONSTRAINT "crm_outreach_run_steps_sequence_nonnegative" CHECK ("sequence" >= 0)
);

CREATE UNIQUE INDEX "crm_outreach_run_intent" ON "crm_outreach_run_steps" ("tenant_id", "intent_id");
CREATE UNIQUE INDEX "crm_outreach_run_prepare" ON "crm_outreach_run_steps" ("tenant_id", "prepare_operation_id");
CREATE UNIQUE INDEX "crm_outreach_run_dispatch" ON "crm_outreach_run_steps" ("tenant_id", "dispatch_operation_id");

CREATE TABLE "crm_outreach_run_versions" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "run_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "actor_id" VARCHAR(191) NOT NULL,
  "executor" VARCHAR(24) NOT NULL,
  "at" TIMESTAMP(3) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_outreach_run_versions_pkey" PRIMARY KEY ("tenant_id", "run_id", "revision"),
  CONSTRAINT "crm_outreach_run_versions_revision_nonnegative" CHECK ("revision" >= 0)
);


CREATE TABLE "crm_outreach_run_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "run_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(191) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "reason" VARCHAR(240) NOT NULL,
  "result" JSONB NOT NULL,
  CONSTRAINT "crm_outreach_run_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id")
);

CREATE INDEX "crm_outreach_run_operation_fk_idx" ON "crm_outreach_run_operations" ("tenant_id", "run_id");

CREATE TABLE "crm_outreach_rule_requests" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "rule_id" VARCHAR(191) NOT NULL,
  "owner_id" VARCHAR(191) NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "contact_id" VARCHAR(36),
  "authorization_id" VARCHAR(36) NOT NULL,
  "production_key" VARCHAR(64) NOT NULL,
  "revision" INT NOT NULL,
  "enabled" BOOLEAN NOT NULL,
  "published_version" INT NOT NULL,
  "published_hash" VARCHAR(64) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_outreach_rule_requests_pkey" PRIMARY KEY ("tenant_id", "rule_id")
);

CREATE UNIQUE INDEX "crm_outreach_rule_production" ON "crm_outreach_rule_requests" ("tenant_id", "production_key");
CREATE INDEX "crm_outreach_rule_owner" ON "crm_outreach_rule_requests" ("tenant_id", "owner_id", "customer_id", "created_at", "rule_id");
CREATE INDEX "crm_outreach_rule_customer_idx" ON "crm_outreach_rule_requests" ("tenant_id", "customer_id");
CREATE INDEX "crm_outreach_rule_authorization_idx" ON "crm_outreach_rule_requests" ("tenant_id", "authorization_id");

CREATE TABLE "crm_outreach_rule_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "rule_id" VARCHAR(191) NOT NULL,
  "actor_id" VARCHAR(191) NOT NULL,
  "fingerprint" VARCHAR(64) NOT NULL,
  "result" JSONB NOT NULL,
  CONSTRAINT "crm_outreach_rule_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id")
);

CREATE INDEX "crm_outreach_rule_operation_idx" ON "crm_outreach_rule_operations" ("tenant_id", "rule_id");

CREATE TABLE "crm_outreach_feedback" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "intent_id" VARCHAR(36) NOT NULL,
  "customer_id" VARCHAR(36),
  "contact_id" VARCHAR(36),
  "point_id" VARCHAR(36),
  "owner_id" VARCHAR(191) NOT NULL,
  "service_id" VARCHAR(36) NOT NULL,
  "source_key" TEXT NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "kind" VARCHAR(24) NOT NULL,
  "purpose" VARCHAR(24) NOT NULL,
  "occurred_at" TIMESTAMP(3) NOT NULL,
  "recorded_at" TIMESTAMP(3) NOT NULL,
  "value" JSONB NOT NULL,
  "lead_id" VARCHAR(36),
  "lead_point_id" VARCHAR(36),
  CONSTRAINT "crm_outreach_feedback_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_outreach_feedback_target" CHECK (
    ("customer_id" IS NOT NULL AND "point_id" IS NOT NULL AND "lead_id" IS NULL AND "lead_point_id" IS NULL)
    OR ("customer_id" IS NULL AND "contact_id" IS NULL AND "point_id" IS NULL AND "lead_id" IS NOT NULL AND "lead_point_id" IS NOT NULL)
  )
);

CREATE UNIQUE INDEX "crm_outreach_feedback_source" ON "crm_outreach_feedback" ("tenant_id", "source_key");
CREATE INDEX "crm_outreach_feedback_relation" ON "crm_outreach_feedback" ("tenant_id", "customer_id", "owner_id", "contact_id", "recorded_at", "id");
CREATE INDEX "crm_outreach_feedback_stop" ON "crm_outreach_feedback" ("tenant_id", "customer_id", "contact_id", "purpose", "kind", "recorded_at");
CREATE INDEX "crm_outreach_feedback_intent" ON "crm_outreach_feedback" ("tenant_id", "intent_id", "recorded_at", "id");
CREATE INDEX "crm_outreach_feedback_lead" ON "crm_outreach_feedback" ("tenant_id", "lead_id", "owner_id", "recorded_at", "id");
CREATE INDEX "crm_outreach_feedback_lead_stop" ON "crm_outreach_feedback" ("tenant_id", "lead_id", "purpose", "kind", "recorded_at");
CREATE INDEX "crm_outreach_feedback_point_fk_idx" ON "crm_outreach_feedback" ("tenant_id", "point_id");
CREATE INDEX "crm_outreach_feedback_lead_point_fk_idx" ON "crm_outreach_feedback" ("tenant_id", "lead_point_id");

CREATE TABLE "crm_outreach_feedback_pending" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "customer_id" VARCHAR(36),
  "contact_id" VARCHAR(36),
  "owner_id" VARCHAR(191) NOT NULL,
  "service_id" VARCHAR(36) NOT NULL,
  "source_key" TEXT NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "destination_key" TEXT NOT NULL,
  "kind" VARCHAR(24) NOT NULL,
  "state" VARCHAR(16) NOT NULL,
  "revision" INT NOT NULL,
  "recorded_at" TIMESTAMP(3) NOT NULL,
  "linked_feedback_id" VARCHAR(36),
  "value" JSONB NOT NULL,
  "lead_id" VARCHAR(36),
  CONSTRAINT "crm_outreach_feedback_pending_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_feedback_pending_target" CHECK (
    ("customer_id" IS NOT NULL AND "lead_id" IS NULL)
    OR ("customer_id" IS NULL AND "contact_id" IS NULL AND "lead_id" IS NOT NULL)
  )
);

CREATE UNIQUE INDEX "crm_feedback_pending_source" ON "crm_outreach_feedback_pending" ("tenant_id", "source_key");
CREATE INDEX "crm_feedback_pending_relation" ON "crm_outreach_feedback_pending" ("tenant_id", "customer_id", "owner_id", "contact_id", "recorded_at", "id");
CREATE INDEX "crm_feedback_pending_hold" ON "crm_outreach_feedback_pending" ("tenant_id", "customer_id", "contact_id", "destination_key", "state", "kind");
CREATE INDEX "crm_feedback_pending_result" ON "crm_outreach_feedback_pending" ("tenant_id", "linked_feedback_id");
CREATE INDEX "crm_feedback_pending_lead" ON "crm_outreach_feedback_pending" ("tenant_id", "lead_id", "owner_id", "recorded_at", "id");
CREATE INDEX "crm_feedback_pending_lead_hold" ON "crm_outreach_feedback_pending" ("tenant_id", "lead_id", "destination_key", "state", "kind");

CREATE TABLE "crm_acquisition_plans" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "owner_id" VARCHAR(200) NOT NULL,
  "revision" BIGINT NOT NULL,
  "state" VARCHAR(24) NOT NULL,
  "published_version" BIGINT,
  "candidate_count" INT NOT NULL,
  "report_count" INT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_acquisition_plans_pkey" PRIMARY KEY ("tenant_id", "id")
);

CREATE INDEX "crm_acquisition_plan_owner" ON "crm_acquisition_plans" ("tenant_id", "owner_id", "state", "created_at", "id");

CREATE TABLE "crm_acquisition_publications" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "plan_id" VARCHAR(36) NOT NULL,
  "version" BIGINT NOT NULL,
  "definition_hash" TEXT NOT NULL,
  "delegation_hash" TEXT NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_acquisition_publications_pkey" PRIMARY KEY ("tenant_id", "plan_id", "version")
);


CREATE TABLE "crm_acquisition_candidates" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "plan_id" VARCHAR(36) NOT NULL,
  "owner_id" VARCHAR(200) NOT NULL,
  "published_version" BIGINT NOT NULL,
  "revision" BIGINT NOT NULL,
  "state" VARCHAR(24) NOT NULL,
  "service_id" VARCHAR(36) NOT NULL,
  "external_key" TEXT NOT NULL,
  "report_count" INT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_acquisition_candidates_pkey" PRIMARY KEY ("tenant_id", "id")
);

CREATE UNIQUE INDEX "crm_acquisition_source_external" ON "crm_acquisition_candidates" ("tenant_id", "external_key");
CREATE INDEX "crm_acquisition_candidate_owner" ON "crm_acquisition_candidates" ("tenant_id", "plan_id", "owner_id", "state", "created_at", "id");
CREATE INDEX "crm_acquisition_candidate_publication_idx" ON "crm_acquisition_candidates" ("tenant_id", "plan_id", "published_version");

CREATE TABLE "crm_acquisition_reports" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "plan_id" VARCHAR(36) NOT NULL,
  "owner_id" VARCHAR(200) NOT NULL,
  "candidate_id" VARCHAR(36),
  "service_id" VARCHAR(36) NOT NULL,
  "event_key" TEXT NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "recorded_at" TIMESTAMP(3) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_acquisition_reports_pkey" PRIMARY KEY ("tenant_id", "id")
);

CREATE UNIQUE INDEX "crm_acquisition_source_event" ON "crm_acquisition_reports" ("tenant_id", "event_key");
CREATE INDEX "crm_acquisition_candidate_reports" ON "crm_acquisition_reports" ("tenant_id", "plan_id", "candidate_id", "owner_id", "recorded_at", "id");
CREATE INDEX "crm_acquisition_report_candidate_idx" ON "crm_acquisition_reports" ("tenant_id", "candidate_id");

CREATE TABLE "crm_acquisition_versions" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "target_kind" VARCHAR(24) NOT NULL,
  "target_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "actor_id" VARCHAR(200),
  "action" VARCHAR(40) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_acquisition_versions_pkey" PRIMARY KEY ("tenant_id", "target_kind", "target_id", "revision")
);


CREATE TABLE "crm_acquisition_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "plan_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(200) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "result" JSONB NOT NULL,
  CONSTRAINT "crm_acquisition_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id")
);

CREATE INDEX "crm_acquisition_operation_plan_idx" ON "crm_acquisition_operations" ("tenant_id", "plan_id");

CREATE TABLE "crm_acquisition_admissions" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "candidate_id" VARCHAR(36) NOT NULL,
  "plan_id" VARCHAR(36) NOT NULL,
  "owner_id" VARCHAR(200) NOT NULL,
  "revision" BIGINT NOT NULL,
  "candidate_revision" BIGINT NOT NULL,
  "state" VARCHAR(24) NOT NULL,
  "intent_hash" TEXT NOT NULL,
  "lead_id" VARCHAR(36),
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_acquisition_admissions_pkey" PRIMARY KEY ("tenant_id", "candidate_id")
);

CREATE UNIQUE INDEX "crm_acquisition_admitted_lead" ON "crm_acquisition_admissions" ("tenant_id", "lead_id");
CREATE INDEX "crm_acquisition_assignment_owner" ON "crm_acquisition_admissions" ("tenant_id", "owner_id", "state", "updated_at", "candidate_id");
CREATE INDEX "crm_acquisition_admission_plan" ON "crm_acquisition_admissions" ("tenant_id", "plan_id", "state");

CREATE TABLE "crm_acquisition_discoveries" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "plan_id" VARCHAR(36) NOT NULL,
  "owner_id" VARCHAR(200) NOT NULL,
  "revision" BIGINT NOT NULL,
  "state" VARCHAR(24) NOT NULL,
  "active_plan_id" VARCHAR(36),
  "next_at" TIMESTAMP(3),
  "pending_query_id" VARCHAR(36),
  "lease_token" VARCHAR(36),
  "lease_until" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_acquisition_discoveries_pkey" PRIMARY KEY ("tenant_id", "id")
);

CREATE UNIQUE INDEX "crm_acquisition_discovery_active" ON "crm_acquisition_discoveries" ("tenant_id", "active_plan_id");
CREATE INDEX "crm_acquisition_discovery_due" ON "crm_acquisition_discoveries" ("state", "next_at", "lease_until", "id");
CREATE INDEX "crm_acquisition_discovery_owner" ON "crm_acquisition_discoveries" ("tenant_id", "plan_id", "owner_id", "created_at", "id");

CREATE TABLE "crm_acquisition_discovery_queries" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "run_id" VARCHAR(36) NOT NULL,
  "plan_id" VARCHAR(36) NOT NULL,
  "owner_id" VARCHAR(200) NOT NULL,
  "sequence" INT NOT NULL,
  "cycle" INT NOT NULL,
  "revision" BIGINT NOT NULL,
  "cursor_hash" TEXT NOT NULL,
  "request_hash" TEXT NOT NULL,
  "state" VARCHAR(24) NOT NULL,
  "issued_at" TIMESTAMP(3) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_acquisition_discovery_queries_pkey" PRIMARY KEY ("tenant_id", "id")
);

CREATE UNIQUE INDEX "crm_acquisition_discovery_sequence" ON "crm_acquisition_discovery_queries" ("tenant_id", "run_id", "sequence");
CREATE UNIQUE INDEX "crm_acquisition_discovery_cursor" ON "crm_acquisition_discovery_queries" ("tenant_id", "run_id", "cycle", "cursor_hash");
CREATE INDEX "crm_acquisition_discovery_plan_queries" ON "crm_acquisition_discovery_queries" ("tenant_id", "plan_id", "id");

CREATE TABLE "crm_customer_segments" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "owner_id" VARCHAR(191) NOT NULL,
  "revision" BIGINT NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_customer_segments_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_segment_revision_valid" CHECK ("revision" BETWEEN 1 AND 9007199254740991),
  CONSTRAINT "crm_customer_segments_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE INDEX "crm_segment_owner" ON "crm_customer_segments" ("tenant_id", "owner_id", "created_at", "id");

CREATE TABLE "crm_customer_segment_versions" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "segment_id" VARCHAR(36) NOT NULL,
  "version" BIGINT NOT NULL,
  "rule_id" VARCHAR(191) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_customer_segment_versions_pkey" PRIMARY KEY ("tenant_id", "segment_id", "version"),
  CONSTRAINT "crm_customer_segment_versions_version_nonnegative" CHECK ("version" >= 0)
);

CREATE UNIQUE INDEX "crm_segment_rule" ON "crm_customer_segment_versions" ("tenant_id", "rule_id", "version");

CREATE TABLE "crm_customer_segment_evaluations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "segment_id" VARCHAR(36) NOT NULL,
  "version" BIGINT NOT NULL,
  "owner_id" VARCHAR(191) NOT NULL,
  "action_key" VARCHAR(191) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_customer_segment_evaluations_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_customer_segment_evaluations_version_nonnegative" CHECK ("version" >= 0)
);

CREATE UNIQUE INDEX "crm_segment_evaluation_action" ON "crm_customer_segment_evaluations" ("tenant_id", "action_key");
CREATE INDEX "crm_segment_evaluation_version_fk_idx" ON "crm_customer_segment_evaluations" ("tenant_id", "segment_id", "version");

CREATE TABLE "crm_customer_segment_members" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "segment_id" VARCHAR(36) NOT NULL,
  "version" BIGINT NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "evaluation_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_customer_segment_members_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_segment_member_revision_valid" CHECK ("revision" BETWEEN 1 AND 9007199254740991),
  CONSTRAINT "crm_customer_segment_members_version_nonnegative" CHECK ("version" >= 0),
  CONSTRAINT "crm_customer_segment_members_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE UNIQUE INDEX "crm_segment_member_once" ON "crm_customer_segment_members" ("tenant_id", "segment_id", "version", "customer_id");
CREATE INDEX "crm_segment_member_customer_fk_idx" ON "crm_customer_segment_members" ("tenant_id", "customer_id");
CREATE INDEX "crm_segment_member_evaluation_fk_idx" ON "crm_customer_segment_members" ("tenant_id", "evaluation_id");

CREATE TABLE "crm_customer_segment_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "segment_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(191) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "result" JSONB NOT NULL,
  CONSTRAINT "crm_customer_segment_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id")
);

CREATE INDEX "crm_segment_operation_parent_fk_idx" ON "crm_customer_segment_operations" ("tenant_id", "segment_id");

CREATE TABLE "crm_maintenance_recipes" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "owner_id" VARCHAR(191) NOT NULL,
  "revision" BIGINT NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_maintenance_recipes_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_maintenance_recipes_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE INDEX "crm_maintenance_owner" ON "crm_maintenance_recipes" ("tenant_id", "owner_id", "created_at", "id");

CREATE TABLE "crm_maintenance_recipe_versions" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "recipe_id" VARCHAR(36) NOT NULL,
  "version" BIGINT NOT NULL,
  "rule_id" VARCHAR(191) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_maintenance_recipe_versions_pkey" PRIMARY KEY ("tenant_id", "recipe_id", "version"),
  CONSTRAINT "crm_maintenance_recipe_versions_version_nonnegative" CHECK ("version" >= 0)
);

CREATE UNIQUE INDEX "crm_maintenance_rule_version" ON "crm_maintenance_recipe_versions" ("tenant_id", "rule_id", "version");

CREATE TABLE "crm_maintenance_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "recipe_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(191) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "result" JSONB NOT NULL,
  CONSTRAINT "crm_maintenance_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id")
);

CREATE INDEX "crm_maintenance_operation_parent_fk_idx" ON "crm_maintenance_operations" ("tenant_id", "recipe_id");

CREATE TABLE "crm_maintenance_evaluations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "recipe_id" VARCHAR(36) NOT NULL,
  "version" BIGINT NOT NULL,
  "owner_id" VARCHAR(191) NOT NULL,
  "action_key" VARCHAR(191) NOT NULL,
  "execution_id" VARCHAR(191) NOT NULL,
  "event_id" VARCHAR(128),
  "fingerprint" TEXT NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_maintenance_evaluations_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_maintenance_evaluations_version_nonnegative" CHECK ("version" >= 0)
);

CREATE UNIQUE INDEX "crm_maintenance_evaluation_action" ON "crm_maintenance_evaluations" ("tenant_id", "action_key");
CREATE INDEX "crm_maintenance_evaluation_execution" ON "crm_maintenance_evaluations" ("tenant_id", "execution_id");
CREATE INDEX "crm_maintenance_evaluation_event" ON "crm_maintenance_evaluations" ("tenant_id", "event_id");
CREATE INDEX "crm_maintenance_evaluation_version_fk_idx" ON "crm_maintenance_evaluations" ("tenant_id", "recipe_id", "version");

CREATE TABLE "crm_maintenance_triggers" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "recipe_id" VARCHAR(36) NOT NULL,
  "version" BIGINT NOT NULL,
  "owner_id" VARCHAR(191) NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "basis_hash" TEXT NOT NULL,
  "revision" BIGINT NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "entered_at" TIMESTAMP(3) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_maintenance_triggers_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_maintenance_triggers_version_nonnegative" CHECK ("version" >= 0),
  CONSTRAINT "crm_maintenance_triggers_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE UNIQUE INDEX "crm_maintenance_trigger_basis" ON "crm_maintenance_triggers" ("tenant_id", "recipe_id", "version", "customer_id", "basis_hash");
CREATE INDEX "crm_maintenance_trigger_customer" ON "crm_maintenance_triggers" ("tenant_id", "customer_id", "owner_id", "state");

CREATE TABLE "crm_maintenance_due_dates" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "owner_id" VARCHAR(191) NOT NULL,
  "revision" BIGINT NOT NULL,
  "revoked" BOOLEAN NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_maintenance_due_dates_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_maintenance_due_dates_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE INDEX "crm_maintenance_date_customer" ON "crm_maintenance_due_dates" ("tenant_id", "customer_id", "owner_id", "expires_at", "id");

CREATE TABLE "crm_maintenance_due_date_versions" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "due_date_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_maintenance_due_date_versions_pkey" PRIMARY KEY ("tenant_id", "due_date_id", "revision"),
  CONSTRAINT "crm_maintenance_due_date_versions_revision_nonnegative" CHECK ("revision" >= 0)
);


CREATE TABLE "crm_maintenance_due_date_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "due_date_id" VARCHAR(36) NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(191) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "result" JSONB NOT NULL,
  CONSTRAINT "crm_maintenance_due_date_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id")
);

CREATE INDEX "crm_maintenance_date_operation_fk_idx" ON "crm_maintenance_due_date_operations" ("tenant_id", "due_date_id");
CREATE INDEX "crm_maintenance_date_operation_customer_fk_idx" ON "crm_maintenance_due_date_operations" ("tenant_id", "customer_id");

CREATE TABLE "crm_maintenance_effects" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "trigger_id" VARCHAR(36) NOT NULL,
  "recipe_id" VARCHAR(36) NOT NULL,
  "version" BIGINT NOT NULL,
  "owner_id" VARCHAR(191) NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "evaluation_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "kind" VARCHAR(20) NOT NULL,
  "state" VARCHAR(30) NOT NULL,
  "task_id" VARCHAR(36),
  "run_id" VARCHAR(36),
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_maintenance_effects_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_maintenance_effect_kind_check" CHECK ("kind" IN ('task','outreach')),
  CONSTRAINT "crm_maintenance_effect_result_check" CHECK (
    ("state"='task_created' AND "kind"='task' AND "task_id" IS NOT NULL AND "run_id" IS NULL)
    OR ("state"='outreach_scheduled' AND "kind"='outreach' AND "task_id" IS NULL AND "run_id" IS NOT NULL)
    OR ("state"='suppressed' AND "task_id" IS NULL AND "run_id" IS NULL)
  ),
  CONSTRAINT "crm_maintenance_effects_version_nonnegative" CHECK ("version" >= 0)
);

CREATE UNIQUE INDEX "crm_maintenance_effect_trigger" ON "crm_maintenance_effects" ("tenant_id", "trigger_id");
CREATE UNIQUE INDEX "crm_maintenance_effect_operation" ON "crm_maintenance_effects" ("tenant_id", "operation_id");
CREATE INDEX "crm_maintenance_effect_customer" ON "crm_maintenance_effects" ("tenant_id", "customer_id", "owner_id");
CREATE INDEX "crm_maintenance_effect_evaluation_fk_idx" ON "crm_maintenance_effects" ("tenant_id", "evaluation_id");
CREATE INDEX "crm_maintenance_effect_task_fk_idx" ON "crm_maintenance_effects" ("tenant_id", "task_id");
CREATE INDEX "crm_maintenance_effect_run_fk_idx" ON "crm_maintenance_effects" ("tenant_id", "run_id");

CREATE TABLE "crm_maintenance_takeovers" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "recipe_id" VARCHAR(36) NOT NULL,
  "owner_id" VARCHAR(191) NOT NULL,
  "revision" BIGINT NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_maintenance_takeovers_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_maintenance_takeover_state_check" CHECK (("state"='held' AND "revision"=1) OR ("state"='resumed' AND "revision"=2)),
  CONSTRAINT "crm_maintenance_takeovers_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE INDEX "crm_maintenance_takeover_recipe" ON "crm_maintenance_takeovers" ("tenant_id", "recipe_id", "owner_id", "state");

CREATE TABLE "crm_maintenance_takeover_versions" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "takeover_id" VARCHAR(36) NOT NULL,
  "recipe_id" VARCHAR(36) NOT NULL,
  "owner_id" VARCHAR(191) NOT NULL,
  "revision" BIGINT NOT NULL,
  "recorded_at" TIMESTAMP(3) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_maintenance_takeover_versions_pkey" PRIMARY KEY ("tenant_id", "takeover_id", "revision"),
  CONSTRAINT "crm_maintenance_takeover_versions_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE INDEX "crm_maintenance_takeover_history" ON "crm_maintenance_takeover_versions" ("tenant_id", "recipe_id", "owner_id", "recorded_at", "takeover_id", "revision");

CREATE TABLE "crm_maintenance_resume_previews" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "recipe_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "owner_id" VARCHAR(191) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_maintenance_resume_previews_pkey" PRIMARY KEY ("tenant_id", "recipe_id")
);

CREATE UNIQUE INDEX "crm_maintenance_resume_preview_id" ON "crm_maintenance_resume_previews" ("tenant_id", "id");

CREATE TABLE "crm_agent_goals" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "owner_id" VARCHAR(191) NOT NULL,
  "revision" BIGINT NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_agent_goals_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "crm_agent_goal_state_check" CHECK ("revision">0 AND "state" IN ('draft','archived')),
  CONSTRAINT "crm_agent_goals_revision_nonnegative" CHECK ("revision" >= 0)
);

CREATE INDEX "crm_agent_goal_owner" ON "crm_agent_goals" ("tenant_id", "owner_id", "state", "created_at", "id");

CREATE TABLE "crm_agent_goal_versions" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "goal_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "action" VARCHAR(20) NOT NULL,
  "recorded_at" TIMESTAMP(3) NOT NULL,
  "plan_version" BIGINT,
  "value" JSONB NOT NULL,
  CONSTRAINT "crm_agent_goal_versions_pkey" PRIMARY KEY ("tenant_id", "goal_id", "revision"),
  CONSTRAINT "crm_agent_goal_action_check" CHECK ("revision">0 AND "action" IN ('created','updated','plan_saved','archived')),
  CONSTRAINT "crm_agent_goal_versions_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "crm_agent_goal_versions_plan_version_nonnegative" CHECK ("plan_version" >= 0)
);


CREATE TABLE "crm_agent_goal_operations" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "goal_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(191) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "result" JSONB NOT NULL,
  CONSTRAINT "crm_agent_goal_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id")
);

CREATE INDEX "crm_agent_goal_operation_owner" ON "crm_agent_goal_operations" ("tenant_id", "actor_id", "goal_id");
CREATE INDEX "crm_agent_goal_operation_fk_idx" ON "crm_agent_goal_operations" ("tenant_id", "goal_id");

CREATE TABLE "crm_agent_research_tasks" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "goal_id" VARCHAR(36) NOT NULL,
  "goal_revision" BIGINT NOT NULL,
  "plan_version" BIGINT NOT NULL,
  "owner_id" VARCHAR(191) NOT NULL,
  "creation_key" VARCHAR(128) NOT NULL,
  "input_ref" VARCHAR(191) NOT NULL,
  "input_hash" TEXT NOT NULL,
  "scope_id" VARCHAR(36) NOT NULL,
  "task_id" VARCHAR(36) NOT NULL,
  "run_id" VARCHAR(36) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "crm_agent_research_tasks_pkey" PRIMARY KEY ("tenant_id", "goal_id", "goal_revision"),
  CONSTRAINT "crm_agent_research_revision_check" CHECK ("goal_revision">0 AND "goal_revision"<=4294967295 AND "plan_version">0 AND "plan_version"<=4294967295),
  CONSTRAINT "crm_agent_research_tasks_goal_revision_nonnegative" CHECK ("goal_revision" >= 0),
  CONSTRAINT "crm_agent_research_tasks_plan_version_nonnegative" CHECK ("plan_version" >= 0)
);

CREATE UNIQUE INDEX "crm_agent_research_task_original" ON "crm_agent_research_tasks" ("tenant_id", "creation_key");
CREATE UNIQUE INDEX "crm_agent_research_task_id" ON "crm_agent_research_tasks" ("tenant_id", "task_id");

ALTER TABLE "crm_settings" ADD CONSTRAINT "crm_settings_pipeline_fk" FOREIGN KEY ("tenant_id", "pipeline_version") REFERENCES "crm_pipeline_versions" ("tenant_id", "version") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "crm_setting_operations" ADD CONSTRAINT "crm_setting_operations_settings_fk" FOREIGN KEY ("tenant_id") REFERENCES "crm_settings" ("tenant_id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "crm_parties" ADD CONSTRAINT "crm_parties_settings_fk" FOREIGN KEY ("tenant_id") REFERENCES "crm_settings" ("tenant_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
-- 引用列组包含既有主键；PG 要求该完整列组有精确唯一键，不增加原对象的唯一性限制。
CREATE UNIQUE INDEX "crm_lead_contact_points_parent_key" ON "crm_lead_contact_points" ("tenant_id", "lead_id", "id");

ALTER TABLE "crm_customers" ADD CONSTRAINT "crm_customers_party_fk" FOREIGN KEY ("tenant_id", "party_id") REFERENCES "crm_parties" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_customer_operations" ADD CONSTRAINT "crm_customer_operations_settings_fk" FOREIGN KEY ("tenant_id") REFERENCES "crm_settings" ("tenant_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_activities" ADD CONSTRAINT "crm_activity_customer_fk" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "crm_customers" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_followup_tasks" ADD CONSTRAINT "crm_task_customer_fk" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "crm_customers" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_followup_tasks" ADD CONSTRAINT "crm_task_activity_fk" FOREIGN KEY ("tenant_id", "activity_id") REFERENCES "crm_activities" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_timeline_operations" ADD CONSTRAINT "crm_timeline_operations_settings_fk" FOREIGN KEY ("tenant_id") REFERENCES "crm_settings" ("tenant_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_contact_relations" ADD CONSTRAINT "crm_contact_customer_fk" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "crm_customers" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_contact_relations" ADD CONSTRAINT "crm_contact_person_fk" FOREIGN KEY ("tenant_id", "person_id") REFERENCES "crm_parties" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_contact_operations" ADD CONSTRAINT "crm_contact_operation_relation_fk" FOREIGN KEY ("tenant_id", "customer_id", "contact_id") REFERENCES "crm_contact_relations" ("tenant_id", "customer_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_contact_points" ADD CONSTRAINT "crm_contact_point_customer_fk" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "crm_customers" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_contact_points" ADD CONSTRAINT "crm_contact_point_relation_fk" FOREIGN KEY ("tenant_id", "customer_id", "contact_id") REFERENCES "crm_contact_relations" ("tenant_id", "customer_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_contact_preference_events" ADD CONSTRAINT "crm_contact_preference_point_fk" FOREIGN KEY ("tenant_id", "point_id") REFERENCES "crm_contact_points" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_contact_point_operations" ADD CONSTRAINT "crm_contact_point_operation_fk" FOREIGN KEY ("tenant_id", "point_id") REFERENCES "crm_contact_points" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_attachment_bindings" ADD CONSTRAINT "crm_attachment_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "crm_settings" ("tenant_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_attachment_detach_operations" ADD CONSTRAINT "crm_attachment_detach_fk" FOREIGN KEY ("tenant_id", "file_asset_id") REFERENCES "crm_attachment_bindings" ("tenant_id", "file_asset_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_customer_shares" ADD CONSTRAINT "crm_customer_share_customer_fk" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "crm_customers" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_customer_share_operations" ADD CONSTRAINT "crm_customer_share_operation_fk" FOREIGN KEY ("tenant_id", "customer_id", "member_id") REFERENCES "crm_customer_shares" ("tenant_id", "customer_id", "member_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_pipeline_publications" ADD CONSTRAINT "crm_pipeline_publication_fk" FOREIGN KEY ("tenant_id", "version") REFERENCES "crm_pipeline_versions" ("tenant_id", "version") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_opportunities" ADD CONSTRAINT "crm_opportunity_customer_fk" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "crm_customers" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_opportunities" ADD CONSTRAINT "crm_opportunity_pipeline_fk" FOREIGN KEY ("tenant_id", "pipeline_version") REFERENCES "crm_pipeline_versions" ("tenant_id", "version") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_opportunity_stage_events" ADD CONSTRAINT "crm_opportunity_event_fk" FOREIGN KEY ("tenant_id", "opportunity_id") REFERENCES "crm_opportunities" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_opportunity_operations" ADD CONSTRAINT "crm_opportunity_operation_fk" FOREIGN KEY ("tenant_id", "opportunity_id") REFERENCES "crm_opportunities" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_opportunity_close_results" ADD CONSTRAINT "crm_opportunity_closed_fk" FOREIGN KEY ("tenant_id", "opportunity_id") REFERENCES "crm_opportunities" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_opportunity_stakeholders" ADD CONSTRAINT "crm_opportunity_stakeholder_fk" FOREIGN KEY ("tenant_id", "opportunity_id") REFERENCES "crm_opportunities" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_opportunity_close_files" ADD CONSTRAINT "crm_close_file_result_fk" FOREIGN KEY ("tenant_id", "opportunity_id", "close_id") REFERENCES "crm_opportunity_close_results" ("tenant_id", "opportunity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_opportunity_close_files" ADD CONSTRAINT "crm_close_file_binding_fk" FOREIGN KEY ("tenant_id", "file_asset_id") REFERENCES "crm_attachment_bindings" ("tenant_id", "file_asset_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_opportunity_tasks" ADD CONSTRAINT "crm_opp_task_opportunity_fk" FOREIGN KEY ("tenant_id", "opportunity_id") REFERENCES "crm_opportunities" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_opportunity_close_tasks" ADD CONSTRAINT "crm_opp_close_task_result_fk" FOREIGN KEY ("tenant_id", "opportunity_id", "close_id") REFERENCES "crm_opportunity_close_results" ("tenant_id", "opportunity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_opportunity_close_tasks" ADD CONSTRAINT "crm_opp_close_task_fk" FOREIGN KEY ("tenant_id", "opportunity_id", "task_id") REFERENCES "crm_opportunity_tasks" ("tenant_id", "opportunity_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_manual_activities" ADD CONSTRAINT "crm_manual_activity_scope_fk" FOREIGN KEY ("tenant_id") REFERENCES "crm_settings" ("tenant_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_manual_activity_versions" ADD CONSTRAINT "crm_manual_activity_version_fk" FOREIGN KEY ("tenant_id", "activity_id") REFERENCES "crm_manual_activities" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_manual_activity_operations" ADD CONSTRAINT "crm_manual_activity_op_fk" FOREIGN KEY ("tenant_id", "activity_id") REFERENCES "crm_manual_activities" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_customer_tasks" ADD CONSTRAINT "crm_customer_task_parent_fk" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "crm_customers" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_customer_task_versions" ADD CONSTRAINT "crm_customer_task_version_fk" FOREIGN KEY ("tenant_id", "task_id") REFERENCES "crm_customer_tasks" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_customer_task_operations" ADD CONSTRAINT "crm_customer_task_operation_fk" FOREIGN KEY ("tenant_id", "task_id") REFERENCES "crm_customer_tasks" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_task_reminders" ADD CONSTRAINT "crm_task_reminder_settings_fk" FOREIGN KEY ("tenant_id") REFERENCES "crm_settings" ("tenant_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_opportunity_customer_access" ADD CONSTRAINT "crm_opportunity_customer_access_opportunity_fk" FOREIGN KEY ("tenant_id", "opportunity_id") REFERENCES "crm_opportunities" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_customer_handoff_previews" ADD CONSTRAINT "crm_customer_handoff_preview_customer_fk" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "crm_customers" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_customer_handoff_operations" ADD CONSTRAINT "crm_customer_handoff_operation_customer_fk" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "crm_customers" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_lead_versions" ADD CONSTRAINT "crm_lead_version_lead_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "crm_leads" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_lead_operations" ADD CONSTRAINT "crm_lead_operation_lead_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "crm_leads" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_lead_contact_points" ADD CONSTRAINT "crm_lead_point_lead_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "crm_leads" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_lead_contact_preference_events" ADD CONSTRAINT "crm_lead_preference_point_fk" FOREIGN KEY ("tenant_id", "point_id") REFERENCES "crm_lead_contact_points" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_lead_contact_point_operations" ADD CONSTRAINT "crm_lead_point_operation_point_fk" FOREIGN KEY ("tenant_id", "point_id") REFERENCES "crm_lead_contact_points" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_lead_contact_point_operations" ADD CONSTRAINT "crm_lead_point_operation_lead_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "crm_leads" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_lead_conversion_previews" ADD CONSTRAINT "crm_lead_conversion_preview_lead_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "crm_leads" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_lead_conversions" ADD CONSTRAINT "crm_lead_conversion_lead_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "crm_leads" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_lead_conversions" ADD CONSTRAINT "crm_lead_conversion_customer_fk" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "crm_customers" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_lead_tasks" ADD CONSTRAINT "crm_lead_task_parent_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "crm_leads" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_lead_task_versions" ADD CONSTRAINT "crm_lead_task_version_fk" FOREIGN KEY ("tenant_id", "task_id") REFERENCES "crm_lead_tasks" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_lead_task_operations" ADD CONSTRAINT "crm_lead_task_operation_fk" FOREIGN KEY ("tenant_id", "task_id") REFERENCES "crm_lead_tasks" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_lead_record_handoffs" ADD CONSTRAINT "crm_lead_record_conversion_fk" FOREIGN KEY ("tenant_id", "conversion_id") REFERENCES "crm_lead_conversions" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_lead_record_handoffs" ADD CONSTRAINT "crm_lead_record_customer_fk" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "crm_customers" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_lead_record_handoffs" ADD CONSTRAINT "crm_lead_record_lead_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "crm_leads" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_import_batches" ADD CONSTRAINT "crm_import_settings_fk" FOREIGN KEY ("tenant_id") REFERENCES "crm_settings" ("tenant_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_import_sources" ADD CONSTRAINT "crm_import_source_batch_fk" FOREIGN KEY ("tenant_id", "batch_id") REFERENCES "crm_import_batches" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_import_previews" ADD CONSTRAINT "crm_import_preview_source_fk" FOREIGN KEY ("tenant_id", "batch_id", "file_asset_id") REFERENCES "crm_import_sources" ("tenant_id", "batch_id", "file_asset_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_import_rows" ADD CONSTRAINT "crm_import_row_preview_fk" FOREIGN KEY ("tenant_id", "batch_id", "preview_id") REFERENCES "crm_import_previews" ("tenant_id", "batch_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_import_operations" ADD CONSTRAINT "crm_import_operation_batch_fk" FOREIGN KEY ("tenant_id", "batch_id") REFERENCES "crm_import_batches" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_import_executions" ADD CONSTRAINT "crm_import_execution_preview_fk" FOREIGN KEY ("tenant_id", "batch_id", "preview_id") REFERENCES "crm_import_previews" ("tenant_id", "batch_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_import_execution_rows" ADD CONSTRAINT "crm_import_execution_row_parent_fk" FOREIGN KEY ("tenant_id", "batch_id", "execution_id") REFERENCES "crm_import_executions" ("tenant_id", "batch_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_import_execution_controls" ADD CONSTRAINT "crm_import_execution_control_parent_fk" FOREIGN KEY ("tenant_id", "batch_id", "execution_id") REFERENCES "crm_import_executions" ("tenant_id", "batch_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_import_row_attempts" ADD CONSTRAINT "crm_import_attempt_row_fk" FOREIGN KEY ("tenant_id", "batch_id", "execution_id", "row_number") REFERENCES "crm_import_execution_rows" ("tenant_id", "batch_id", "execution_id", "row_number") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_import_row_revisions" ADD CONSTRAINT "crm_import_row_revision_root_fk" FOREIGN KEY ("tenant_id", "batch_id", "preview_id", "row_number") REFERENCES "crm_import_rows" ("tenant_id", "batch_id", "preview_id", "row_number") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_import_row_revisions" ADD CONSTRAINT "crm_import_row_revision_parent_fk" FOREIGN KEY ("tenant_id", "batch_id", "preview_id", "row_number", "parent_id") REFERENCES "crm_import_row_revisions" ("tenant_id", "batch_id", "preview_id", "row_number", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_export_operations" ADD CONSTRAINT "crm_export_operation_job_fk" FOREIGN KEY ("tenant_id", "job_id") REFERENCES "crm_export_jobs" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_customer_merge_previews" ADD CONSTRAINT "crm_merge_preview_source_fk" FOREIGN KEY ("tenant_id", "source_id") REFERENCES "crm_customers" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_customer_merge_previews" ADD CONSTRAINT "crm_merge_preview_target_fk" FOREIGN KEY ("tenant_id", "target_id") REFERENCES "crm_customers" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_customer_merge_operations" ADD CONSTRAINT "crm_merge_operation_preview_fk" FOREIGN KEY ("tenant_id", "preview_id") REFERENCES "crm_customer_merge_previews" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_customer_merge_results" ADD CONSTRAINT "crm_merge_result_source_fk" FOREIGN KEY ("tenant_id", "source_id") REFERENCES "crm_customers" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_customer_merge_results" ADD CONSTRAINT "crm_merge_result_target_fk" FOREIGN KEY ("tenant_id", "target_id") REFERENCES "crm_customers" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_customer_merge_results" ADD CONSTRAINT "crm_merge_result_preview_fk" FOREIGN KEY ("tenant_id", "preview_id") REFERENCES "crm_customer_merge_previews" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_customer_merge_results" ADD CONSTRAINT "crm_merge_result_source_party_fk" FOREIGN KEY ("tenant_id", "source_party_id") REFERENCES "crm_parties" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_customer_merge_results" ADD CONSTRAINT "crm_merge_result_target_party_fk" FOREIGN KEY ("tenant_id", "target_party_id") REFERENCES "crm_parties" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_customer_merge_point_mappings" ADD CONSTRAINT "crm_merge_point_result_fk" FOREIGN KEY ("tenant_id", "merge_id") REFERENCES "crm_customer_merge_results" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_customer_merge_point_mappings" ADD CONSTRAINT "crm_merge_point_source_fk" FOREIGN KEY ("tenant_id", "source_point_id") REFERENCES "crm_contact_points" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_customer_merge_point_mappings" ADD CONSTRAINT "crm_merge_point_target_fk" FOREIGN KEY ("tenant_id", "target_point_id") REFERENCES "crm_contact_points" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_customer_archive_events" ADD CONSTRAINT "crm_customer_archive_customer_fk" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "crm_customers" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_first_followup_effects" ADD CONSTRAINT "crm_first_followup_customer_fk" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "crm_customers" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_first_followup_effects" ADD CONSTRAINT "crm_first_followup_task_fk" FOREIGN KEY ("tenant_id", "task_id") REFERENCES "crm_customer_tasks" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_intents" ADD CONSTRAINT "crm_outreach_customer_fk" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "crm_customers" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_intents" ADD CONSTRAINT "crm_outreach_point_fk" FOREIGN KEY ("tenant_id", "point_id") REFERENCES "crm_contact_points" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_intents" ADD CONSTRAINT "crm_outreach_lead_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "crm_leads" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_intents" ADD CONSTRAINT "crm_outreach_lead_point_fk" FOREIGN KEY ("tenant_id", "lead_point_id") REFERENCES "crm_lead_contact_points" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_versions" ADD CONSTRAINT "crm_outreach_version_fk" FOREIGN KEY ("tenant_id", "intent_id") REFERENCES "crm_outreach_intents" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_operations" ADD CONSTRAINT "crm_outreach_operation_fk" FOREIGN KEY ("tenant_id", "intent_id") REFERENCES "crm_outreach_intents" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_controls" ADD CONSTRAINT "crm_outreach_controls_settings_fk" FOREIGN KEY ("tenant_id") REFERENCES "crm_settings" ("tenant_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_control_versions" ADD CONSTRAINT "crm_outreach_control_version_fk" FOREIGN KEY ("tenant_id") REFERENCES "crm_outreach_controls" ("tenant_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_control_operations" ADD CONSTRAINT "crm_outreach_control_operation_fk" FOREIGN KEY ("tenant_id") REFERENCES "crm_outreach_controls" ("tenant_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_deliveries" ADD CONSTRAINT "crm_outreach_delivery_intent_fk" FOREIGN KEY ("tenant_id", "intent_id") REFERENCES "crm_outreach_intents" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_deliveries" ADD CONSTRAINT "crm_outreach_delivery_lead_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "crm_leads" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_delivery_operations" ADD CONSTRAINT "crm_outreach_delivery_operation_fk" FOREIGN KEY ("tenant_id", "intent_id") REFERENCES "crm_outreach_deliveries" ("tenant_id", "intent_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_templates" ADD CONSTRAINT "crm_outreach_template_customer_fk" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "crm_customers" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_templates" ADD CONSTRAINT "crm_outreach_template_point_fk" FOREIGN KEY ("tenant_id", "point_id") REFERENCES "crm_contact_points" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_templates" ADD CONSTRAINT "crm_outreach_template_lead_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "crm_leads" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_templates" ADD CONSTRAINT "crm_outreach_template_lead_point_fk" FOREIGN KEY ("tenant_id", "lead_id", "lead_point_id") REFERENCES "crm_lead_contact_points" ("tenant_id", "lead_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_template_versions" ADD CONSTRAINT "crm_outreach_template_version_fk" FOREIGN KEY ("tenant_id", "authorization_id") REFERENCES "crm_outreach_templates" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_template_operations" ADD CONSTRAINT "crm_outreach_template_operation_fk" FOREIGN KEY ("tenant_id", "authorization_id") REFERENCES "crm_outreach_templates" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_template_uses" ADD CONSTRAINT "crm_outreach_template_use_grant_fk" FOREIGN KEY ("tenant_id", "authorization_id") REFERENCES "crm_outreach_templates" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_template_uses" ADD CONSTRAINT "crm_outreach_template_use_intent_fk" FOREIGN KEY ("tenant_id", "intent_id") REFERENCES "crm_outreach_intents" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_runs" ADD CONSTRAINT "crm_outreach_run_template_fk" FOREIGN KEY ("tenant_id", "authorization_id") REFERENCES "crm_outreach_templates" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_runs" ADD CONSTRAINT "crm_outreach_run_lead_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "crm_leads" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_run_steps" ADD CONSTRAINT "crm_outreach_run_step_fk" FOREIGN KEY ("tenant_id", "run_id") REFERENCES "crm_outreach_runs" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_run_steps" ADD CONSTRAINT "crm_outreach_run_step_intent_fk" FOREIGN KEY ("tenant_id", "intent_id") REFERENCES "crm_outreach_intents" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_run_versions" ADD CONSTRAINT "crm_outreach_run_version_fk" FOREIGN KEY ("tenant_id", "run_id") REFERENCES "crm_outreach_runs" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_run_operations" ADD CONSTRAINT "crm_outreach_run_operation_fk" FOREIGN KEY ("tenant_id", "run_id") REFERENCES "crm_outreach_runs" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_rule_requests" ADD CONSTRAINT "crm_outreach_rule_customer" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "crm_customers" ("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "crm_outreach_rule_requests" ADD CONSTRAINT "crm_outreach_rule_authorization" FOREIGN KEY ("tenant_id", "authorization_id") REFERENCES "crm_outreach_templates" ("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "crm_outreach_rule_operations" ADD CONSTRAINT "crm_outreach_rule_operation" FOREIGN KEY ("tenant_id", "rule_id") REFERENCES "crm_outreach_rule_requests" ("tenant_id", "rule_id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "crm_outreach_feedback" ADD CONSTRAINT "crm_outreach_feedback_intent_fk" FOREIGN KEY ("tenant_id", "intent_id") REFERENCES "crm_outreach_intents" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_feedback" ADD CONSTRAINT "crm_outreach_feedback_point_fk" FOREIGN KEY ("tenant_id", "point_id") REFERENCES "crm_contact_points" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_feedback" ADD CONSTRAINT "crm_outreach_feedback_lead_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "crm_leads" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_feedback" ADD CONSTRAINT "crm_outreach_feedback_lead_point_fk" FOREIGN KEY ("tenant_id", "lead_point_id") REFERENCES "crm_lead_contact_points" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_feedback_pending" ADD CONSTRAINT "crm_feedback_pending_customer_fk" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "crm_customers" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_feedback_pending" ADD CONSTRAINT "crm_feedback_pending_result_fk" FOREIGN KEY ("tenant_id", "linked_feedback_id") REFERENCES "crm_outreach_feedback" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_outreach_feedback_pending" ADD CONSTRAINT "crm_feedback_pending_lead_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "crm_leads" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_acquisition_publications" ADD CONSTRAINT "crm_acquisition_publication_plan" FOREIGN KEY ("tenant_id", "plan_id") REFERENCES "crm_acquisition_plans" ("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "crm_acquisition_candidates" ADD CONSTRAINT "crm_acquisition_candidate_publication" FOREIGN KEY ("tenant_id", "plan_id", "published_version") REFERENCES "crm_acquisition_publications" ("tenant_id", "plan_id", "version") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "crm_acquisition_reports" ADD CONSTRAINT "crm_acquisition_report_plan" FOREIGN KEY ("tenant_id", "plan_id") REFERENCES "crm_acquisition_plans" ("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "crm_acquisition_reports" ADD CONSTRAINT "crm_acquisition_report_candidate" FOREIGN KEY ("tenant_id", "candidate_id") REFERENCES "crm_acquisition_candidates" ("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "crm_acquisition_operations" ADD CONSTRAINT "crm_acquisition_operation_plan" FOREIGN KEY ("tenant_id", "plan_id") REFERENCES "crm_acquisition_plans" ("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "crm_acquisition_admissions" ADD CONSTRAINT "crm_acquisition_admission_candidate" FOREIGN KEY ("tenant_id", "candidate_id") REFERENCES "crm_acquisition_candidates" ("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "crm_acquisition_admissions" ADD CONSTRAINT "crm_acquisition_admission_plan" FOREIGN KEY ("tenant_id", "plan_id") REFERENCES "crm_acquisition_plans" ("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "crm_acquisition_admissions" ADD CONSTRAINT "crm_acquisition_admission_lead" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "crm_leads" ("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "crm_acquisition_discoveries" ADD CONSTRAINT "crm_acquisition_discovery_plan" FOREIGN KEY ("tenant_id", "plan_id") REFERENCES "crm_acquisition_plans" ("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "crm_acquisition_discovery_queries" ADD CONSTRAINT "crm_acquisition_discovery_query_run" FOREIGN KEY ("tenant_id", "run_id") REFERENCES "crm_acquisition_discoveries" ("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "crm_acquisition_discovery_queries" ADD CONSTRAINT "crm_acquisition_discovery_query_plan" FOREIGN KEY ("tenant_id", "plan_id") REFERENCES "crm_acquisition_plans" ("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "crm_customer_segments" ADD CONSTRAINT "crm_segment_settings_fk" FOREIGN KEY ("tenant_id") REFERENCES "crm_settings" ("tenant_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_customer_segment_versions" ADD CONSTRAINT "crm_segment_version_parent_fk" FOREIGN KEY ("tenant_id", "segment_id") REFERENCES "crm_customer_segments" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_customer_segment_evaluations" ADD CONSTRAINT "crm_segment_evaluation_version_fk" FOREIGN KEY ("tenant_id", "segment_id", "version") REFERENCES "crm_customer_segment_versions" ("tenant_id", "segment_id", "version") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_customer_segment_members" ADD CONSTRAINT "crm_segment_member_version_fk" FOREIGN KEY ("tenant_id", "segment_id", "version") REFERENCES "crm_customer_segment_versions" ("tenant_id", "segment_id", "version") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_customer_segment_members" ADD CONSTRAINT "crm_segment_member_customer_fk" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "crm_customers" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_customer_segment_members" ADD CONSTRAINT "crm_segment_member_evaluation_fk" FOREIGN KEY ("tenant_id", "evaluation_id") REFERENCES "crm_customer_segment_evaluations" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_customer_segment_operations" ADD CONSTRAINT "crm_segment_operation_parent_fk" FOREIGN KEY ("tenant_id", "segment_id") REFERENCES "crm_customer_segments" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_maintenance_recipes" ADD CONSTRAINT "crm_maintenance_settings_fk" FOREIGN KEY ("tenant_id") REFERENCES "crm_settings" ("tenant_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_maintenance_recipe_versions" ADD CONSTRAINT "crm_maintenance_version_parent_fk" FOREIGN KEY ("tenant_id", "recipe_id") REFERENCES "crm_maintenance_recipes" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_maintenance_operations" ADD CONSTRAINT "crm_maintenance_operation_parent_fk" FOREIGN KEY ("tenant_id", "recipe_id") REFERENCES "crm_maintenance_recipes" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_maintenance_evaluations" ADD CONSTRAINT "crm_maintenance_evaluation_version_fk" FOREIGN KEY ("tenant_id", "recipe_id", "version") REFERENCES "crm_maintenance_recipe_versions" ("tenant_id", "recipe_id", "version") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_maintenance_triggers" ADD CONSTRAINT "crm_maintenance_trigger_version_fk" FOREIGN KEY ("tenant_id", "recipe_id", "version") REFERENCES "crm_maintenance_recipe_versions" ("tenant_id", "recipe_id", "version") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_maintenance_triggers" ADD CONSTRAINT "crm_maintenance_trigger_customer_fk" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "crm_customers" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_maintenance_due_dates" ADD CONSTRAINT "crm_maintenance_date_customer_fk" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "crm_customers" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_maintenance_due_date_versions" ADD CONSTRAINT "crm_maintenance_date_version_fk" FOREIGN KEY ("tenant_id", "due_date_id") REFERENCES "crm_maintenance_due_dates" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_maintenance_due_date_operations" ADD CONSTRAINT "crm_maintenance_date_operation_fk" FOREIGN KEY ("tenant_id", "due_date_id") REFERENCES "crm_maintenance_due_dates" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_maintenance_due_date_operations" ADD CONSTRAINT "crm_maintenance_date_operation_customer_fk" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "crm_customers" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_maintenance_effects" ADD CONSTRAINT "crm_maintenance_effect_trigger_fk" FOREIGN KEY ("tenant_id", "trigger_id") REFERENCES "crm_maintenance_triggers" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_maintenance_effects" ADD CONSTRAINT "crm_maintenance_effect_evaluation_fk" FOREIGN KEY ("tenant_id", "evaluation_id") REFERENCES "crm_maintenance_evaluations" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_maintenance_effects" ADD CONSTRAINT "crm_maintenance_effect_task_fk" FOREIGN KEY ("tenant_id", "task_id") REFERENCES "crm_customer_tasks" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_maintenance_effects" ADD CONSTRAINT "crm_maintenance_effect_run_fk" FOREIGN KEY ("tenant_id", "run_id") REFERENCES "crm_outreach_runs" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_maintenance_takeovers" ADD CONSTRAINT "crm_maintenance_takeover_recipe_fk" FOREIGN KEY ("tenant_id", "recipe_id") REFERENCES "crm_maintenance_recipes" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_maintenance_takeover_versions" ADD CONSTRAINT "crm_maintenance_takeover_history_fk" FOREIGN KEY ("tenant_id", "takeover_id") REFERENCES "crm_maintenance_takeovers" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_maintenance_takeover_versions" ADD CONSTRAINT "crm_maintenance_takeover_history_recipe_fk" FOREIGN KEY ("tenant_id", "recipe_id") REFERENCES "crm_maintenance_recipes" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_maintenance_resume_previews" ADD CONSTRAINT "crm_maintenance_resume_preview_recipe_fk" FOREIGN KEY ("tenant_id", "recipe_id") REFERENCES "crm_maintenance_recipes" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_agent_goals" ADD CONSTRAINT "crm_agent_goal_settings_fk" FOREIGN KEY ("tenant_id") REFERENCES "crm_settings" ("tenant_id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_agent_goal_versions" ADD CONSTRAINT "crm_agent_goal_version_fk" FOREIGN KEY ("tenant_id", "goal_id") REFERENCES "crm_agent_goals" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_agent_goal_operations" ADD CONSTRAINT "crm_agent_goal_operation_fk" FOREIGN KEY ("tenant_id", "goal_id") REFERENCES "crm_agent_goals" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "crm_agent_research_tasks" ADD CONSTRAINT "crm_agent_research_goal_version_fk" FOREIGN KEY ("tenant_id", "goal_id", "goal_revision") REFERENCES "crm_agent_goal_versions" ("tenant_id", "goal_id", "revision") ON DELETE RESTRICT ON UPDATE RESTRICT;
