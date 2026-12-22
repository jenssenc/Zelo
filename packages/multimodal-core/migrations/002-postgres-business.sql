-- PostgreSQL 17 · 原有业务按原号回读。时间点保留毫秒，新增收据与全域索引同事务写入。

-- 官网申请、建档、本人关系与企业任职

CREATE TABLE "multimodal_portal_account_requests" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "kind" VARCHAR(16) NOT NULL,
  "state" VARCHAR(16) NOT NULL,
  "source_sha256" CHAR(64) NOT NULL,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  "body" JSONB NOT NULL,
  "applicant_id" VARCHAR(191) NULL,
  CONSTRAINT "multimodal_portal_account_requests_pkey" PRIMARY KEY ("tenant_id", "id", "revision"),
  CONSTRAINT "mm_portal_application_revision" CHECK ("revision">0),
  CONSTRAINT "mm_portal_application_status" CHECK ("kind" IN ('individual','enterprise','carrier') AND "state" IN ('submitted','returned','rejected','approved','bound'))
);
CREATE UNIQUE INDEX "mm_portal_application_operation" ON "multimodal_portal_account_requests" ("tenant_id", "operation_id");
CREATE INDEX "mm_portal_mine" ON "multimodal_portal_account_requests" ("tenant_id", "applicant_id", "id", "revision");
CREATE INDEX "mm_portal_application_queue" ON "multimodal_portal_account_requests" ("tenant_id", "kind", "state", "updated_at", "id");

CREATE TABLE "multimodal_customer_registrations" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "application_id" VARCHAR(36) NOT NULL,
  "approval_revision" BIGINT NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "party_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  CONSTRAINT "multimodal_customer_registrations_pkey" PRIMARY KEY ("tenant_id", "application_id"),
  CONSTRAINT "mm_registration_application" FOREIGN KEY ("tenant_id", "application_id", "approval_revision")
    REFERENCES "multimodal_portal_account_requests" ("tenant_id", "id", "revision") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mm_registration_party" FOREIGN KEY ("tenant_id", "enterprise_id", "party_id")
    REFERENCES "multimodal_parties" ("tenant_id", "enterprise_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mm_registration_operation_ref" FOREIGN KEY ("tenant_id", "operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id", "operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_customer_registrations_approval_revision_ck" CHECK ("approval_revision" > 0)
);
CREATE UNIQUE INDEX "mm_registration_operation" ON "multimodal_customer_registrations" ("tenant_id", "operation_id");
CREATE INDEX "mm_registration_application_idx" ON "multimodal_customer_registrations" ("tenant_id", "application_id", "approval_revision");
CREATE INDEX "mm_registration_party_idx" ON "multimodal_customer_registrations" ("tenant_id", "enterprise_id", "party_id");

CREATE TABLE "multimodal_customer_link_requests" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "request_no" CHAR(18) NOT NULL,
  "revision" SMALLINT NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "user_id" VARCHAR(191) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "state" VARCHAR(12) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_customer_link_requests_pkey" PRIMARY KEY ("tenant_id", "request_no", "revision"),
  CONSTRAINT "mm_customer_link_operation_ref" FOREIGN KEY ("tenant_id", "operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id", "operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mm_customer_link_enterprise_ref" FOREIGN KEY ("tenant_id", "enterprise_id")
    REFERENCES "multimodal_enterprises" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mm_customer_link_state" CHECK (("revision"=1 AND "state"='pending')
    OR ("revision"=2 AND "state" IN ('bound','withdrawn')))
);
CREATE UNIQUE INDEX "mm_customer_link_operation" ON "multimodal_customer_link_requests" ("tenant_id", "operation_id");
CREATE INDEX "mm_customer_link_owner" ON "multimodal_customer_link_requests" ("tenant_id", "user_id", "request_no", "revision");
CREATE INDEX "mm_customer_link_enterprise_ref_idx" ON "multimodal_customer_link_requests" ("tenant_id", "enterprise_id");

CREATE TABLE "multimodal_business_contacts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "user_id" VARCHAR(191) NOT NULL,
  "revision" BIGINT NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_business_contacts_pkey" PRIMARY KEY ("tenant_id", "user_id", "revision"),
  CONSTRAINT "mm_contact_original" FOREIGN KEY ("tenant_id", "operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id", "operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mm_contact_revision" CHECK ("revision">0)
);
CREATE UNIQUE INDEX "mm_contact_operation" ON "multimodal_business_contacts" ("tenant_id", "operation_id");

CREATE TABLE "multimodal_transfer_references" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "user_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "party_id" VARCHAR(36) NOT NULL,
  "account_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_transfer_references_pkey" PRIMARY KEY ("tenant_id", "user_id", "enterprise_id", "party_id", "account_id", "revision"),
  CONSTRAINT "mm_transfer_reference_original" FOREIGN KEY ("tenant_id", "operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id", "operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mm_transfer_reference_party" FOREIGN KEY ("tenant_id", "enterprise_id", "party_id")
    REFERENCES "multimodal_parties" ("tenant_id", "enterprise_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mm_transfer_reference_revision" CHECK ("revision">0)
);
CREATE UNIQUE INDEX "mm_transfer_reference_operation" ON "multimodal_transfer_references" ("tenant_id", "operation_id");
CREATE INDEX "mm_transfer_reference_party_idx" ON "multimodal_transfer_references" ("tenant_id", "enterprise_id", "party_id");

CREATE TABLE "multimodal_customer_verifications" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "party_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "state" VARCHAR(16) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_customer_verifications_pkey" PRIMARY KEY ("tenant_id", "enterprise_id", "party_id", "revision"),
  CONSTRAINT "mm_customer_verification_party" FOREIGN KEY ("tenant_id", "enterprise_id", "party_id")
    REFERENCES "multimodal_parties" ("tenant_id", "enterprise_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mm_customer_verification_op" FOREIGN KEY ("tenant_id", "operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id", "operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mm_customer_verification_state" CHECK ("revision">0 AND "state" IN ('pending','returned','approved','rejected'))
);
CREATE UNIQUE INDEX "mm_verification_operation" ON "multimodal_customer_verifications" ("tenant_id", "operation_id");
CREATE INDEX "mm_verification_queue" ON "multimodal_customer_verifications" ("tenant_id", "state", "enterprise_id", "party_id", "revision");

CREATE TABLE "multimodal_staff_requests" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "state" VARCHAR(24) NOT NULL,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_staff_requests_pkey" PRIMARY KEY ("tenant_id", "id", "revision"),
  CONSTRAINT "mm_staff_enterprise_ref" FOREIGN KEY ("tenant_id", "enterprise_id")
    REFERENCES "multimodal_enterprises" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mm_staff_operation_ref" FOREIGN KEY ("tenant_id", "operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id", "operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_staff_requests_revision_ck" CHECK ("revision" > 0),
  CONSTRAINT "mm_staff_request_status" CHECK ("state" IN ('pending','returned','inviting','assigning','expired','bound','withdrawn','prepared'))
);
CREATE UNIQUE INDEX "mm_staff_operation" ON "multimodal_staff_requests" ("tenant_id", "operation_id");
CREATE INDEX "mm_staff_enterprise" ON "multimodal_staff_requests" ("tenant_id", "enterprise_id", "state", "updated_at", "id");
CREATE INDEX "mm_staff_pending" ON "multimodal_staff_requests" ("tenant_id", "state", "updated_at", "id");

CREATE TABLE "multimodal_enterprise_organization_records" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_enterprise_organization_records_pkey" PRIMARY KEY ("tenant_id", "operation_id"),
  CONSTRAINT "mm_org_enterprise" FOREIGN KEY ("tenant_id", "enterprise_id")
    REFERENCES "multimodal_enterprises" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mm_org_operation" FOREIGN KEY ("tenant_id", "operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id", "operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_enterprise_organization_records_revision_ck" CHECK ("revision" > 0)
);
CREATE UNIQUE INDEX "mm_org_revision" ON "multimodal_enterprise_organization_records" ("tenant_id", "enterprise_id", "revision");

-- 用箱、实退与交付后拆箱

ALTER TABLE "multimodal_handover_records"
  DROP CONSTRAINT "multimodal_handover_presence",
  ADD CONSTRAINT "multimodal_handover_presence" CHECK (
    ("kind"='handover' AND "waybill_id" IS NOT NULL AND "receiver_enterprise_id" IS NOT NULL AND "position_id" IS NULL AND "station_id" IS NULL
      AND (("stay_id" IS NOT NULL AND "direct_waybill_id" IS NULL AND "direct_waybill_revision" IS NULL)
        OR ("stay_id" IS NULL AND "direct_waybill_id" IS NOT NULL AND "direct_waybill_id"<>"waybill_id"
          AND "direct_waybill_revision" IS NOT NULL AND "direct_waybill_revision">0
          AND (("project_id" IS NOT NULL AND "receiver_order_id" IS NOT NULL)
            OR ("project_id" IS NULL AND "receiver_order_id" IS NULL AND "order_id" IS NOT NULL)))))
    OR ("direct_waybill_id" IS NULL AND "direct_waybill_revision" IS NULL AND (
      ("kind"='pickup_handover' AND "receiver_enterprise_id" IS NOT NULL AND "waybill_id" IS NULL AND "position_id" IS NULL AND "stay_id" IS NULL AND "station_id" IS NULL)
      OR ("kind"='quality' AND "position_id" IS NOT NULL AND "waybill_id" IS NULL AND "receiver_enterprise_id" IS NULL AND "stay_id" IS NULL AND "station_id" IS NULL)
      OR ("kind"='station' AND "waybill_id" IS NULL AND "position_id" IS NULL AND "receiver_enterprise_id" IS NULL AND "stay_id" IS NULL AND "station_id" IS NULL)
      OR ("kind"='stay' AND "waybill_id" IS NOT NULL AND "position_id" IS NULL AND "receiver_enterprise_id" IS NULL AND "stay_id" IS NULL AND "station_id" IS NOT NULL)
      OR ("kind"='task' AND "waybill_id" IS NULL AND "position_id" IS NULL AND "receiver_enterprise_id" IS NULL AND "stay_id" IS NOT NULL AND "station_id" IS NOT NULL))));

CREATE TABLE "multimodal_container_usage" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "container_id" VARCHAR(36) NOT NULL,
  "manager_id" VARCHAR(36) NOT NULL,
  "responsible_id" VARCHAR(36) NOT NULL,
  "destination_id" VARCHAR(36) NOT NULL,
  "active_container_id" VARCHAR(36) NULL,
  "state" VARCHAR(24) NOT NULL,
  "revision" BIGINT NOT NULL,
  "issued_at" TIMESTAMPTZ(3) NOT NULL,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  "returned_at" TIMESTAMPTZ(3) NULL,
  CONSTRAINT "multimodal_container_usage_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "multimodal_usage_box_fk" FOREIGN KEY ("tenant_id", "container_id")
    REFERENCES "multimodal_container_records" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_usage_manager_fk" FOREIGN KEY ("tenant_id", "manager_id")
    REFERENCES "multimodal_enterprises" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_usage_responsible_fk" FOREIGN KEY ("tenant_id", "responsible_id")
    REFERENCES "multimodal_enterprises" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_usage_destination_fk" FOREIGN KEY ("tenant_id", "destination_id")
    REFERENCES "multimodal_enterprises" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_usage_active_state" CHECK (("state"='returned' AND "active_container_id" IS NULL AND "returned_at" IS NOT NULL)
    OR ("state" IN ('in_use','awaiting_receipt','return_rejected') AND "active_container_id" IS NOT NULL AND "active_container_id"="container_id" AND "returned_at" IS NULL)),
  CONSTRAINT "multimodal_usage_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740990)
);
CREATE UNIQUE INDEX "multimodal_usage_active_box" ON "multimodal_container_usage" ("tenant_id", "active_container_id");
CREATE INDEX "multimodal_usage_managed" ON "multimodal_container_usage" ("tenant_id", "manager_id", "updated_at", "id");
CREATE INDEX "multimodal_usage_responsible" ON "multimodal_container_usage" ("tenant_id", "responsible_id", "updated_at", "id");
CREATE INDEX "multimodal_usage_destination" ON "multimodal_container_usage" ("tenant_id", "destination_id", "updated_at", "id");
CREATE INDEX "multimodal_usage_box" ON "multimodal_container_usage" ("tenant_id", "container_id", "state", "returned_at");
CREATE INDEX "multimodal_usage_at_packing" ON "multimodal_container_usage" ("tenant_id", "container_id", "issued_at", "returned_at");

CREATE TABLE "multimodal_container_usage_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_container_usage_versions_pkey" PRIMARY KEY ("tenant_id", "id", "revision"),
  CONSTRAINT "multimodal_usage_version_fk" FOREIGN KEY ("tenant_id", "id")
    REFERENCES "multimodal_container_usage" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_usage_version_num" CHECK ("revision" BETWEEN 1 AND 9007199254740990)
);

CREATE TABLE "multimodal_container_usage_receipts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "usage_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "schema_version" INTEGER NOT NULL,
  "result_json" JSONB NOT NULL,
  CONSTRAINT "multimodal_container_usage_receipts_pkey" PRIMARY KEY ("tenant_id", "operation_id"),
  CONSTRAINT "multimodal_usage_receipt_op_fk" FOREIGN KEY ("tenant_id", "operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id", "operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_usage_receipt_enterprise_fk" FOREIGN KEY ("tenant_id", "enterprise_id")
    REFERENCES "multimodal_enterprises" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_usage_receipt_version_fk" FOREIGN KEY ("tenant_id", "usage_id", "revision")
    REFERENCES "multimodal_container_usage_versions" ("tenant_id", "id", "revision") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_container_usage_receipts_revision_ck" CHECK ("revision" > 0),
  CONSTRAINT "multimodal_usage_receipt_schema" CHECK ("schema_version"=1)
);
CREATE UNIQUE INDEX "multimodal_usage_receipt_version" ON "multimodal_container_usage_receipts" ("tenant_id", "usage_id", "revision");
CREATE INDEX "multimodal_usage_receipt_enterprise_fk_idx" ON "multimodal_container_usage_receipts" ("tenant_id", "enterprise_id");

CREATE TABLE "multimodal_delivered_unpacking" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "order_id" VARCHAR(36) NOT NULL,
  "delivery_id" VARCHAR(36) NOT NULL,
  "box_id" VARCHAR(36) NOT NULL,
  "worker_id" VARCHAR(36) NOT NULL,
  "live_box_id" VARCHAR(36) NULL,
  "authorized_at" TIMESTAMPTZ(3) NOT NULL,
  "state" VARCHAR(12) NOT NULL,
  "revision" INTEGER NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_delivered_unpacking_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "multimodal_unpacked_order_fk" FOREIGN KEY ("tenant_id", "order_id")
    REFERENCES "multimodal_order_records" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_unpacked_delivery_fk" FOREIGN KEY ("tenant_id", "delivery_id")
    REFERENCES "multimodal_exception_records" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_unpacked_box_fk" FOREIGN KEY ("tenant_id", "box_id")
    REFERENCES "multimodal_container_records" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_unpacked_worker_fk" FOREIGN KEY ("tenant_id", "worker_id")
    REFERENCES "multimodal_enterprises" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_unpacked_state" CHECK (("state"='authorized' AND "revision"=1 AND "live_box_id" IS NOT NULL AND "live_box_id"="box_id")
    OR ("state" IN ('revoked','unpacked') AND "revision"=2 AND "live_box_id" IS NULL))
);
CREATE UNIQUE INDEX "multimodal_unpacked_live" ON "multimodal_delivered_unpacking" ("tenant_id", "live_box_id");
CREATE INDEX "multimodal_unpacked_delivery" ON "multimodal_delivered_unpacking" ("tenant_id", "delivery_id", "authorized_at", "id");
CREATE INDEX "multimodal_unpacked_worker" ON "multimodal_delivered_unpacking" ("tenant_id", "delivery_id", "worker_id", "authorized_at", "id");
CREATE INDEX "multimodal_unpacked_order_fk_idx" ON "multimodal_delivered_unpacking" ("tenant_id", "order_id");
CREATE INDEX "multimodal_unpacked_box_fk_idx" ON "multimodal_delivered_unpacking" ("tenant_id", "box_id");
CREATE INDEX "multimodal_unpacked_worker_fk_idx" ON "multimodal_delivered_unpacking" ("tenant_id", "worker_id");

CREATE TABLE "multimodal_delivered_unpacking_receipts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "authorization_id" VARCHAR(36) NOT NULL,
  "revision" INTEGER NOT NULL,
  "schema_version" INTEGER NOT NULL,
  "result_json" JSONB NOT NULL,
  CONSTRAINT "multimodal_delivered_unpacking_receipts_pkey" PRIMARY KEY ("tenant_id", "operation_id"),
  CONSTRAINT "multimodal_unpacked_receipt_op_fk" FOREIGN KEY ("tenant_id", "operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id", "operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_unpacked_receipt_grant_fk" FOREIGN KEY ("tenant_id", "authorization_id")
    REFERENCES "multimodal_delivered_unpacking" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_unpacked_receipt_schema" CHECK ("revision" IN (1,2) AND "schema_version"=1)
);
CREATE UNIQUE INDEX "multimodal_unpacked_receipt_revision" ON "multimodal_delivered_unpacking_receipts" ("tenant_id", "authorization_id", "revision");

-- 费用期限与采购成本期间

ALTER TABLE "multimodal_charges" ALTER COLUMN "due_at" DROP NOT NULL;

CREATE TABLE "multimodal_charge_due_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "charge_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "previous_id" VARCHAR(36) NULL,
  "source_reference" VARCHAR(160) NOT NULL,
  "due_at" TIMESTAMPTZ(3) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_charge_due_versions_pkey" PRIMARY KEY ("tenant_id", "enterprise_id", "charge_id", "id"),
  CONSTRAINT "multimodal_charge_due_charge" FOREIGN KEY ("tenant_id", "enterprise_id", "charge_id")
    REFERENCES "multimodal_charges" ("tenant_id", "enterprise_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_charge_due_previous" FOREIGN KEY ("tenant_id", "enterprise_id", "charge_id", "previous_id")
    REFERENCES "multimodal_charge_due_versions" ("tenant_id", "enterprise_id", "charge_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_charge_due_version" CHECK ("revision" BETWEEN 1 AND 9007199254740991 AND (("revision" = 1 AND "previous_id" IS NULL)
    OR ("revision" > 1 AND "previous_id" IS NOT NULL AND "previous_id" <> "id")))
);
CREATE UNIQUE INDEX "multimodal_charge_due_identity" ON "multimodal_charge_due_versions" ("tenant_id", "enterprise_id", "id");
CREATE UNIQUE INDEX "multimodal_charge_due_revision" ON "multimodal_charge_due_versions" ("tenant_id", "enterprise_id", "charge_id", "revision");
CREATE UNIQUE INDEX "multimodal_charge_due_reference" ON "multimodal_charge_due_versions" ("tenant_id", "enterprise_id", "charge_id", "source_reference");
CREATE UNIQUE INDEX "multimodal_charge_due_successor" ON "multimodal_charge_due_versions" ("tenant_id", "enterprise_id", "charge_id", "previous_id");
CREATE INDEX "multimodal_charge_due_cutoff" ON "multimodal_charge_due_versions" ("tenant_id", "enterprise_id", "charge_id", "created_at", "revision");

CREATE TABLE "multimodal_cost_period_approvals" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "charge_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "previous_id" VARCHAR(36) NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "decision_reference" VARCHAR(160) NOT NULL,
  "approved_at" TIMESTAMPTZ(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_cost_period_approvals_pkey" PRIMARY KEY ("tenant_id", "enterprise_id", "id"),
  CONSTRAINT "multimodal_cost_period_charge_record" UNIQUE ("tenant_id", "enterprise_id", "charge_id", "id"),
  CONSTRAINT "multimodal_cost_period_charge_ref" FOREIGN KEY ("tenant_id", "enterprise_id", "charge_id")
    REFERENCES "multimodal_charges" ("tenant_id", "enterprise_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_cost_period_previous_ref" FOREIGN KEY ("tenant_id", "enterprise_id", "charge_id", "previous_id")
    REFERENCES "multimodal_cost_period_approvals" ("tenant_id", "enterprise_id", "charge_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_cost_period_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991)
);
CREATE UNIQUE INDEX "multimodal_cost_period_charge_version" ON "multimodal_cost_period_approvals" ("tenant_id", "enterprise_id", "charge_id", "revision");
CREATE UNIQUE INDEX "multimodal_cost_period_previous" ON "multimodal_cost_period_approvals" ("tenant_id", "enterprise_id", "previous_id");
CREATE UNIQUE INDEX "multimodal_cost_period_reference" ON "multimodal_cost_period_approvals" ("tenant_id", "enterprise_id", "decision_reference");
CREATE UNIQUE INDEX "multimodal_cost_period_operation" ON "multimodal_cost_period_approvals" ("tenant_id", "operation_id");
CREATE INDEX "multimodal_cost_period_previous_ref_idx" ON "multimodal_cost_period_approvals" ("tenant_id", "enterprise_id", "charge_id", "previous_id");

CREATE TABLE "multimodal_cost_period_receipts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "record_id" VARCHAR(36) NOT NULL,
  "charge_id" VARCHAR(36) NOT NULL,
  "schema_version" SMALLINT NOT NULL,
  "recorded_at" TIMESTAMPTZ(3) NOT NULL,
  "result_json" JSONB NOT NULL,
  CONSTRAINT "multimodal_cost_period_receipts_pkey" PRIMARY KEY ("tenant_id", "operation_id"),
  CONSTRAINT "multimodal_cost_period_receipt_operation" FOREIGN KEY ("tenant_id", "operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id", "operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_cost_period_receipt_record" FOREIGN KEY ("tenant_id", "enterprise_id", "charge_id", "record_id")
    REFERENCES "multimodal_cost_period_approvals" ("tenant_id", "enterprise_id", "charge_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_cost_period_receipt_schema" CHECK ("schema_version"=1)
);
CREATE INDEX "multimodal_cost_period_receipt_record_idx" ON "multimodal_cost_period_receipts" ("tenant_id", "enterprise_id", "charge_id", "record_id");

-- 监管说明与交付评价

CREATE TABLE "multimodal_supervision_request_terms" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "case_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "due_at" TIMESTAMPTZ(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_supervision_request_terms_pkey" PRIMARY KEY ("tenant_id", "enterprise_id", "case_id"),
  CONSTRAINT "multimodal_supervision_terms_case" FOREIGN KEY ("tenant_id", "enterprise_id", "case_id")
    REFERENCES "multimodal_supervision_cases" ("tenant_id", "enterprise_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX "multimodal_supervision_terms_operation" ON "multimodal_supervision_request_terms" ("tenant_id", "operation_id");
CREATE INDEX "multimodal_supervision_terms_due" ON "multimodal_supervision_request_terms" ("tenant_id", "enterprise_id", "due_at");

CREATE TABLE "multimodal_customer_evaluations" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "user_id" VARCHAR(191) NOT NULL,
  "source_kind" VARCHAR(12) NOT NULL,
  "order_id" VARCHAR(36) NOT NULL,
  "order_revision" BIGINT NOT NULL,
  "delivery_id" VARCHAR(36) NOT NULL,
  "delivery_revision" BIGINT NOT NULL,
  "delivered_at" TIMESTAMPTZ(3) NOT NULL,
  "recorded_at" TIMESTAMPTZ(3) NOT NULL,
  "schema_version" SMALLINT NOT NULL,
  "body_json" JSONB NOT NULL,
  CONSTRAINT "multimodal_customer_evaluations_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "mm_evaluation_customer" FOREIGN KEY ("tenant_id", "enterprise_id", "customer_id")
    REFERENCES "multimodal_parties" ("tenant_id", "enterprise_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mm_evaluation_order" FOREIGN KEY ("tenant_id", "order_id", "order_revision")
    REFERENCES "multimodal_order_versions" ("tenant_id", "id", "revision") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_customer_evaluations_order_revision_ck" CHECK ("order_revision" > 0),
  CONSTRAINT "multimodal_customer_evaluations_delivery_revision_ck" CHECK ("delivery_revision" > 0),
  CONSTRAINT "multimodal_customer_evaluation_schema" CHECK ("schema_version"=1)
);
CREATE UNIQUE INDEX "multimodal_customer_evaluation_operation" ON "multimodal_customer_evaluations" ("tenant_id", "operation_id");
CREATE INDEX "multimodal_customer_evaluation_delivery" ON "multimodal_customer_evaluations" ("tenant_id", "user_id", "source_kind", "order_id", "delivery_id", "recorded_at", "id");
CREATE INDEX "mm_evaluation_customer_idx" ON "multimodal_customer_evaluations" ("tenant_id", "enterprise_id", "customer_id");
CREATE INDEX "mm_evaluation_order_idx" ON "multimodal_customer_evaluations" ("tenant_id", "order_id", "order_revision");

CREATE TABLE "multimodal_customer_evaluation_receipts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "evaluation_id" VARCHAR(36) NOT NULL,
  "user_id" VARCHAR(191) NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "audience" VARCHAR(12) NOT NULL,
  "action" VARCHAR(40) NOT NULL,
  "schema_version" SMALLINT NOT NULL,
  "recorded_at" TIMESTAMPTZ(3) NOT NULL,
  "result_json" JSONB NOT NULL,
  CONSTRAINT "multimodal_customer_evaluation_receipts_pkey" PRIMARY KEY ("tenant_id", "operation_id"),
  CONSTRAINT "multimodal_customer_evaluation_receipt_operation" FOREIGN KEY ("tenant_id", "operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id", "operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_customer_evaluation_receipt_body" FOREIGN KEY ("tenant_id", "evaluation_id")
    REFERENCES "multimodal_customer_evaluations" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_customer_evaluation_receipt_schema" CHECK ("schema_version"=1)
);
CREATE INDEX "multimodal_customer_evaluation_receipt_body_idx" ON "multimodal_customer_evaluation_receipts" ("tenant_id", "evaluation_id");

-- 调度方案、线路选择与运力预测

CREATE TABLE "multimodal_optimization_runs" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "waybill_id" VARCHAR(36) NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  "assignment_operation_id" VARCHAR(36) NULL,
  CONSTRAINT "multimodal_optimization_runs_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "multimodal_optimization_enterprise_fk" FOREIGN KEY ("tenant_id", "enterprise_id")
    REFERENCES "multimodal_enterprises" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_optimization_waybill_fk" FOREIGN KEY ("tenant_id", "waybill_id")
    REFERENCES "multimodal_waybill_records" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_optimization_assignment_fk" FOREIGN KEY ("tenant_id", "assignment_operation_id")
    REFERENCES "multimodal_operations" ("tenant_id", "operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_optimization_state" CHECK ("state" IN ('prepared','selected','adopted','discarded')),
  CONSTRAINT "multimodal_optimization_result" CHECK (("state"='adopted' AND "assignment_operation_id" IS NOT NULL)
    OR ("state"<>'adopted' AND "assignment_operation_id" IS NULL)),
  CONSTRAINT "multimodal_optimization_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740990)
);
CREATE INDEX "multimodal_optimization_enterprise" ON "multimodal_optimization_runs" ("tenant_id", "enterprise_id", "updated_at");
CREATE UNIQUE INDEX "multimodal_optimization_assignment" ON "multimodal_optimization_runs" ("tenant_id", "assignment_operation_id");
CREATE INDEX "multimodal_optimization_waybill_fk_idx" ON "multimodal_optimization_runs" ("tenant_id", "waybill_id");

CREATE TABLE "multimodal_optimization_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_optimization_versions_pkey" PRIMARY KEY ("tenant_id", "id", "revision"),
  CONSTRAINT "multimodal_optimization_history_fk" FOREIGN KEY ("tenant_id", "id")
    REFERENCES "multimodal_optimization_runs" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_optimization_versions_revision_ck" CHECK ("revision" > 0)
);

CREATE TABLE "multimodal_route_search_observations" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "order_id" VARCHAR(36) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_route_search_observations_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "multimodal_route_search_enterprise_fk" FOREIGN KEY ("tenant_id", "enterprise_id")
    REFERENCES "multimodal_enterprises" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mm_route_search_order" FOREIGN KEY ("tenant_id", "order_id")
    REFERENCES "multimodal_order_records" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE INDEX "multimodal_route_search_order" ON "multimodal_route_search_observations" ("tenant_id", "enterprise_id", "order_id", "created_at");
CREATE INDEX "mm_route_search_order_idx" ON "multimodal_route_search_observations" ("tenant_id", "order_id");

CREATE TABLE "multimodal_route_plan_links" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "route_search_id" VARCHAR(36) NOT NULL,
  "plan_kind" VARCHAR(16) NOT NULL,
  "plan_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "multimodal_route_plan_links_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "multimodal_route_plan_source_fk" FOREIGN KEY ("tenant_id", "route_search_id")
    REFERENCES "multimodal_route_search_observations" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mm_route_plan_enterprise" FOREIGN KEY ("tenant_id", "enterprise_id")
    REFERENCES "multimodal_enterprises" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_route_plan_links_revision_ck" CHECK ("revision" > 0)
);
CREATE UNIQUE INDEX "multimodal_route_plan_once" ON "multimodal_route_plan_links" ("tenant_id", "plan_kind", "plan_id");
CREATE INDEX "multimodal_route_plan_search" ON "multimodal_route_plan_links" ("tenant_id", "enterprise_id", "route_search_id");
CREATE INDEX "multimodal_route_plan_source_fk_idx" ON "multimodal_route_plan_links" ("tenant_id", "route_search_id");

CREATE TABLE "multimodal_route_plan_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_route_plan_versions_pkey" PRIMARY KEY ("tenant_id", "id", "revision"),
  CONSTRAINT "multimodal_route_plan_version_fk" FOREIGN KEY ("tenant_id", "id")
    REFERENCES "multimodal_route_plan_links" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_route_plan_versions_revision_ck" CHECK ("revision" > 0)
);

CREATE TABLE "multimodal_route_preferences" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  CONSTRAINT "multimodal_route_preferences_pkey" PRIMARY KEY ("tenant_id", "enterprise_id"),
  CONSTRAINT "multimodal_route_preference_enterprise_fk" FOREIGN KEY ("tenant_id", "enterprise_id")
    REFERENCES "multimodal_enterprises" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_route_preferences_revision_ck" CHECK ("revision" > 0)
);

CREATE TABLE "multimodal_route_preference_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_route_preference_versions_pkey" PRIMARY KEY ("tenant_id", "enterprise_id", "revision"),
  CONSTRAINT "multimodal_route_preference_version_fk" FOREIGN KEY ("tenant_id", "enterprise_id")
    REFERENCES "multimodal_route_preferences" ("tenant_id", "enterprise_id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_route_preference_versions_revision_ck" CHECK ("revision" > 0)
);

CREATE TABLE "multimodal_capacity_forecasts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "scope_key" VARCHAR(64) NOT NULL,
  "window_from" TIMESTAMPTZ(3) NOT NULL,
  "window_until" TIMESTAMPTZ(3) NOT NULL,
  "revision" BIGINT NOT NULL,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "multimodal_capacity_forecasts_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "multimodal_capacity_forecast_enterprise_fk" FOREIGN KEY ("tenant_id", "enterprise_id")
    REFERENCES "multimodal_enterprises" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_capacity_forecast_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740990),
  CONSTRAINT "multimodal_capacity_forecast_window" CHECK ("window_until">"window_from")
);
CREATE INDEX "multimodal_capacity_forecast_enterprise" ON "multimodal_capacity_forecasts" ("tenant_id", "enterprise_id", "updated_at");
CREATE INDEX "multimodal_capacity_forecast_scope" ON "multimodal_capacity_forecasts" ("tenant_id", "enterprise_id", "scope_key", "window_until");

CREATE TABLE "multimodal_capacity_forecast_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_capacity_forecast_versions_pkey" PRIMARY KEY ("tenant_id", "id", "revision"),
  CONSTRAINT "multimodal_capacity_forecast_history_fk" FOREIGN KEY ("tenant_id", "id")
    REFERENCES "multimodal_capacity_forecasts" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_capacity_forecast_versions_revision_ck" CHECK ("revision" > 0)
);

-- 企业预授权及人工接管

CREATE TABLE "multimodal_carrier_policies" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "state" VARCHAR(24) NOT NULL,
  "revision" BIGINT NOT NULL,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "multimodal_carrier_policies_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "multimodal_carrier_policy_enterprise_fk" FOREIGN KEY ("tenant_id", "enterprise_id")
    REFERENCES "multimodal_enterprises" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_carrier_policy_state" CHECK ("state" IN ('draft','pending_review','enabled','paused','expired','revoked')),
  CONSTRAINT "multimodal_carrier_policy_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740990)
);
CREATE INDEX "multimodal_carrier_policy_enterprise" ON "multimodal_carrier_policies" ("tenant_id", "enterprise_id", "state", "updated_at");

CREATE TABLE "multimodal_carrier_policy_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_carrier_policy_versions_pkey" PRIMARY KEY ("tenant_id", "id", "revision"),
  CONSTRAINT "multimodal_carrier_policy_history_fk" FOREIGN KEY ("tenant_id", "id")
    REFERENCES "multimodal_carrier_policies" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_carrier_policy_versions_revision_ck" CHECK ("revision" > 0)
);

CREATE TABLE "multimodal_carrier_policy_simulations" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "policy_id" VARCHAR(36) NOT NULL,
  "policy_revision" BIGINT NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_carrier_policy_simulations_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "multimodal_carrier_policy_simulation_fk" FOREIGN KEY ("tenant_id", "policy_id", "policy_revision")
    REFERENCES "multimodal_carrier_policy_versions" ("tenant_id", "id", "revision") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_carrier_policy_simulations_policy_revision_ck" CHECK ("policy_revision" > 0)
);
CREATE INDEX "multimodal_carrier_policy_simulation_fk_idx" ON "multimodal_carrier_policy_simulations" ("tenant_id", "policy_id", "policy_revision");

CREATE TABLE "multimodal_carrier_policy_usage" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "policy_id" VARCHAR(36) NOT NULL,
  "policy_revision" BIGINT NOT NULL,
  "intent_key" VARCHAR(160) NOT NULL,
  "business_key" VARCHAR(160) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "state" VARCHAR(24) NOT NULL,
  "revision" BIGINT NOT NULL,
  CONSTRAINT "multimodal_carrier_policy_usage_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "multimodal_carrier_policy_usage_fk" FOREIGN KEY ("tenant_id", "policy_id", "policy_revision")
    REFERENCES "multimodal_carrier_policy_versions" ("tenant_id", "id", "revision") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_carrier_policy_usage_enterprise_fk" FOREIGN KEY ("tenant_id", "enterprise_id")
    REFERENCES "multimodal_enterprises" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_carrier_policy_usage_policy_revision_ck" CHECK ("policy_revision" > 0),
  CONSTRAINT "multimodal_carrier_policy_usage_state" CHECK ("state" IN ('pending','unknown','recorded','not_submitted')),
  CONSTRAINT "multimodal_carrier_policy_usage_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740990)
);
CREATE UNIQUE INDEX "multimodal_carrier_policy_intent" ON "multimodal_carrier_policy_usage" ("tenant_id", "intent_key");
CREATE UNIQUE INDEX "multimodal_carrier_policy_operation" ON "multimodal_carrier_policy_usage" ("tenant_id", "operation_id");
CREATE INDEX "multimodal_carrier_policy_usage_scope" ON "multimodal_carrier_policy_usage" ("tenant_id", "policy_id", "policy_revision");
CREATE INDEX "multimodal_carrier_policy_business" ON "multimodal_carrier_policy_usage" ("tenant_id", "enterprise_id", "business_key");

CREATE TABLE "multimodal_carrier_policy_usage_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_carrier_policy_usage_versions_pkey" PRIMARY KEY ("tenant_id", "id", "revision"),
  CONSTRAINT "multimodal_carrier_policy_usage_history_fk" FOREIGN KEY ("tenant_id", "id")
    REFERENCES "multimodal_carrier_policy_usage" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_carrier_policy_usage_versions_revision_ck" CHECK ("revision" > 0)
);

CREATE TABLE "multimodal_carrier_policy_interventions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "intent_key" VARCHAR(160) NULL,
  "locator_hash" VARCHAR(64) NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "multimodal_carrier_policy_interventions_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "multimodal_policy_intervention_enterprise_fk" FOREIGN KEY ("tenant_id", "enterprise_id")
    REFERENCES "multimodal_enterprises" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_policy_intervention_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740990)
);
CREATE UNIQUE INDEX "multimodal_policy_intervention_operation" ON "multimodal_carrier_policy_interventions" ("tenant_id", "operation_id");
CREATE UNIQUE INDEX "multimodal_policy_intervention_intent" ON "multimodal_carrier_policy_interventions" ("tenant_id", "intent_key");
CREATE UNIQUE INDEX "multimodal_policy_intervention_locator" ON "multimodal_carrier_policy_interventions" ("tenant_id", "enterprise_id", "locator_hash");
CREATE INDEX "multimodal_policy_intervention_enterprise" ON "multimodal_carrier_policy_interventions" ("tenant_id", "enterprise_id", "created_at");

CREATE TABLE "multimodal_carrier_policy_intervention_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_carrier_policy_intervention_versions_pkey" PRIMARY KEY ("tenant_id", "id", "revision"),
  CONSTRAINT "multimodal_policy_intervention_history_fk" FOREIGN KEY ("tenant_id", "id")
    REFERENCES "multimodal_carrier_policy_interventions" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_carrier_policy_intervention_versions_revision_ck" CHECK ("revision" > 0)
);

CREATE TABLE "multimodal_carrier_policy_results" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "policy_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "schema_version" INTEGER NOT NULL,
  "result" JSONB NOT NULL,
  CONSTRAINT "multimodal_carrier_policy_results_pkey" PRIMARY KEY ("tenant_id", "operation_id"),
  CONSTRAINT "multimodal_carrier_policy_result_operation_fk" FOREIGN KEY ("tenant_id", "operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id", "operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_carrier_policy_result_version_fk" FOREIGN KEY ("tenant_id", "policy_id", "revision")
    REFERENCES "multimodal_carrier_policy_versions" ("tenant_id", "id", "revision") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_carrier_policy_result_enterprise_fk" FOREIGN KEY ("tenant_id", "enterprise_id")
    REFERENCES "multimodal_enterprises" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_carrier_policy_result_schema" CHECK ("schema_version" = 1 AND "revision" BETWEEN 1 AND 9007199254740990
    AND jsonb_typeof("result") = 'object'
    AND jsonb_typeof("result" -> 'revision') = 'number'
    AND ("result" -> 'state') IS NOT NULL AND ("result" -> 'action') IS NOT NULL AND ("result" -> 'simulationId') IS NOT NULL
    AND COALESCE(("result" ->> 'tenantId') = "tenant_id", FALSE)
    AND COALESCE(("result" ->> 'operationId') = "operation_id", FALSE)
    AND COALESCE(("result" ->> 'enterpriseId') = "enterprise_id", FALSE)
    AND COALESCE(("result" ->> 'policyId') = "policy_id", FALSE)
    AND COALESCE(("result" ->> 'revision') = "revision"::text, FALSE))
);
CREATE INDEX "multimodal_carrier_policy_result_version_fk_idx" ON "multimodal_carrier_policy_results" ("tenant_id", "policy_id", "revision");
CREATE INDEX "multimodal_carrier_policy_result_enterprise_fk_idx" ON "multimodal_carrier_policy_results" ("tenant_id", "enterprise_id");

CREATE TABLE "multimodal_carrier_policy_intervention_results" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "intervention_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "schema_version" INTEGER NOT NULL,
  "result" JSONB NOT NULL,
  CONSTRAINT "multimodal_carrier_policy_intervention_results_pkey" PRIMARY KEY ("tenant_id", "operation_id"),
  CONSTRAINT "multimodal_policy_intervention_result_operation_fk" FOREIGN KEY ("tenant_id", "operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id", "operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_policy_intervention_result_version_fk" FOREIGN KEY ("tenant_id", "intervention_id", "revision")
    REFERENCES "multimodal_carrier_policy_intervention_versions" ("tenant_id", "id", "revision") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_policy_intervention_result_enterprise_fk" FOREIGN KEY ("tenant_id", "enterprise_id")
    REFERENCES "multimodal_enterprises" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "multimodal_policy_intervention_result_schema" CHECK ("schema_version" = 1 AND "revision" BETWEEN 1 AND 9007199254740990
    AND jsonb_typeof("result") = 'object'
    AND jsonb_typeof("result" -> 'revision') = 'number'
    AND ("result" -> 'state') IS NOT NULL AND ("result" -> 'action') IS NOT NULL
    AND COALESCE(("result" ->> 'tenantId') = "tenant_id", FALSE)
    AND COALESCE(("result" ->> 'operationId') = "operation_id", FALSE)
    AND COALESCE(("result" ->> 'enterpriseId') = "enterprise_id", FALSE)
    AND COALESCE(("result" ->> 'interventionId') = "intervention_id", FALSE)
    AND COALESCE(("result" ->> 'revision') = "revision"::text, FALSE))
);
CREATE INDEX "multimodal_policy_intervention_result_version_fk_idx" ON "multimodal_carrier_policy_intervention_results" ("tenant_id", "intervention_id", "revision");
CREATE INDEX "multimodal_policy_intervention_result_enterprise_fk_idx" ON "multimodal_carrier_policy_intervention_results" ("tenant_id", "enterprise_id");

-- 原票据事件只追加一次，未知结果按原事件号核实，原外部引用唯一键继续保护初始事件。
CREATE TABLE "multimodal_invoice_event_resolutions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "original_id" VARCHAR(36) NOT NULL,
  "book_id" VARCHAR(36) NOT NULL,
  "document_id" VARCHAR(36) NOT NULL,
  "kind" VARCHAR(30) NOT NULL,
  "outcome" VARCHAR(20) NOT NULL,
  "external_reference" VARCHAR(191) NOT NULL,
  "occurred_at" TIMESTAMPTZ(3) NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "mm_invoice_resolution_pk" PRIMARY KEY ("tenant_id", "enterprise_id", "id"),
  CONSTRAINT "mm_invoice_resolution_source_fk" FOREIGN KEY ("tenant_id", "enterprise_id", "original_id")
    REFERENCES "multimodal_invoice_events" ("tenant_id", "enterprise_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mm_invoice_resolution_source" CHECK ("revision" = 1 AND "outcome" <> 'unknown' AND "id" <> "original_id")
);
CREATE UNIQUE INDEX "mm_invoice_resolution_once" ON "multimodal_invoice_event_resolutions" ("tenant_id", "enterprise_id", "original_id");
CREATE INDEX "mm_invoice_resolution_book" ON "multimodal_invoice_event_resolutions" ("tenant_id", "enterprise_id", "book_id");
CREATE INDEX "mm_invoice_resolution_document" ON "multimodal_invoice_event_resolutions" ("tenant_id", "document_id", "kind", "outcome");

-- 调度方案、线路与预测分用同一子域收据结构，操作索引保存办理人和企业快照。
CREATE TABLE "multimodal_optimization_receipts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "schema_version" SMALLINT NOT NULL,
  "result_json" JSONB NOT NULL,
  CONSTRAINT "mm_optimization_receipt_pk" PRIMARY KEY ("tenant_id", "operation_id"),
  CONSTRAINT "mm_optimization_receipt_operation_fk" FOREIGN KEY ("tenant_id", "operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id", "operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mm_optimization_receipt_enterprise_fk" FOREIGN KEY ("tenant_id", "enterprise_id")
    REFERENCES "multimodal_enterprises" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mm_optimization_receipt_scope" CHECK ("schema_version" = 1 AND jsonb_typeof("result_json") = 'object'
    AND COALESCE(("result_json" ->> 'tenantId') = "tenant_id", FALSE)
    AND COALESCE(("result_json" ->> 'operationId') = "operation_id", FALSE)
    AND COALESCE(("result_json" ->> 'enterpriseId') = "enterprise_id", FALSE))
);
CREATE INDEX "mm_optimization_receipt_enterprise" ON "multimodal_optimization_receipts" ("tenant_id", "enterprise_id");
