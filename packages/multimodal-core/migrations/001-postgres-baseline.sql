-- 多式联运 Core PostgreSQL 17 初始基线。
-- 业务来源固定为 c1452a95f987e3eebc37f1a35a3ebbff4e88ee74；完整原迁移与子域 SQL 资产由该 Git 版本保留。
-- 仅用于空 PostgreSQL 数据库，不执行旧引擎数据重分类或业务回放。

CREATE TABLE "multimodal_tenant_locks" (
  "tenant_id" VARCHAR(191) NOT NULL,
  CONSTRAINT "multimodal_tenant_locks_pkey" PRIMARY KEY ("tenant_id")
);

CREATE TABLE "multimodal_enterprises" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "legal_name" VARCHAR(160) NOT NULL,
  "credit_code" TEXT NOT NULL,
  "contact_name" VARCHAR(80) NOT NULL,
  "contact_phone" VARCHAR(40) NOT NULL,
  "evidence" TEXT NOT NULL,
  "created_by" VARCHAR(191) NOT NULL,
  "organization_id" VARCHAR(191) NULL,
  "state" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "review_note" TEXT NULL,
  "reviewed_by" VARCHAR(191) NULL,
  "reviewed_at" TIMESTAMP(3) NULL,
  "administrator_id" VARCHAR(191) NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "multimodal_enterprises_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_enterprises_pkey" PRIMARY KEY ("tenant_id", "id"),
  CONSTRAINT "multimodal_enterprise_state" CHECK ("state" IN ('submitted','approved','rejected','active','suspended')),
  CONSTRAINT "multimodal_enterprise_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE "multimodal_enterprise_members" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "user_id" VARCHAR(191) NOT NULL,
  "role" VARCHAR(32) NOT NULL,
  "active" BOOLEAN NOT NULL,
  "evidence" TEXT NOT NULL,
  "revision" BIGINT NOT NULL DEFAULT 1,
  "updated_at" TIMESTAMP(3) NULL,
  CONSTRAINT "multimodal_enterprise_members_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_enterprise_members_pkey" PRIMARY KEY ("tenant_id", "enterprise_id", "user_id"),
  CONSTRAINT "multimodal_member_role" CHECK ("role" IN ('administrator','business','dispatch','operations','finance')),
  CONSTRAINT "multimodal_member_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE "multimodal_operations" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "actor_id" VARCHAR(191) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "enterprise_id" VARCHAR(36) NULL,
  "result" JSONB NULL,
  "member_result" JSONB NULL,
  "party_result" JSONB NULL,
  "qualification_result" JSONB NULL,
  "account_result" JSONB NULL,
  "customer_member_result" JSONB NULL,
  "transport_result" JSONB NULL,
  "billing_result" JSONB NULL,
  "resource_safety_result" JSONB NULL,
  "communications_result" JSONB NULL,
  "benefits_result" JSONB NULL,
  "orders_result" JSONB NULL,
  "plans_result" JSONB NULL,
  "waybill_result" JSONB NULL,
  "settlement_result" JSONB NULL,
  "invoice_result" JSONB NULL,
  "reporting_result" JSONB NULL,
  "handover_result" JSONB NULL,
  "container_result" JSONB NULL,
  "customer_profile_result" JSONB NULL,
  "portal_result" JSONB NULL,
  "payment_integration_result" JSONB NULL,
  "merchant_verification_result" JSONB NULL,
  "carrier_result" JSONB NULL,
  CONSTRAINT "multimodal_operations_pkey" PRIMARY KEY ("tenant_id", "operation_id"),
  CONSTRAINT "multimodal_operation_benefits_enterprise" CHECK ("benefits_result" IS NULL OR ("enterprise_id" IS NOT NULL AND "result" IS NOT NULL)),
  CONSTRAINT "multimodal_operation_settlement_enterprise" CHECK ("settlement_result" IS NULL OR ("enterprise_id" IS NOT NULL AND "result" IS NOT NULL)),
  CONSTRAINT "multimodal_operation_invoice_enterprise" CHECK ("invoice_result" IS NULL OR ("enterprise_id" IS NOT NULL AND "result" IS NOT NULL)),
  CONSTRAINT "multimodal_operation_reporting_enterprise" CHECK ("reporting_result" IS NULL OR ("enterprise_id" IS NOT NULL AND "result" IS NOT NULL)),
  CONSTRAINT "multimodal_plans_receipt_scope" CHECK ("plans_result" IS NULL OR (
    "enterprise_id" IS NOT NULL AND "result" IS NOT NULL AND jsonb_typeof("result")='object'
    AND (COALESCE(COALESCE(("plans_result" #>> '{operationId}'), jsonb_typeof(("plans_result" #> '{operationId}')))="operation_id",FALSE))
    AND (COALESCE(COALESCE(("plans_result" #>> '{tenantId}'), jsonb_typeof(("plans_result" #> '{tenantId}')))="tenant_id",FALSE))
    AND (COALESCE(COALESCE(("plans_result" #>> '{enterpriseId}'), jsonb_typeof(("plans_result" #> '{enterpriseId}')))="enterprise_id",FALSE))
  )),
  CONSTRAINT "multimodal_waybill_receipt_scope" CHECK ("waybill_result" IS NULL OR (
    "enterprise_id" IS NOT NULL AND "result" IS NOT NULL AND jsonb_typeof("result")='object'
    AND (COALESCE(COALESCE(("waybill_result" #>> '{operationId}'), jsonb_typeof(("waybill_result" #> '{operationId}')))="operation_id",FALSE))
    AND (COALESCE(COALESCE(("waybill_result" #>> '{tenantId}'), jsonb_typeof(("waybill_result" #> '{tenantId}')))="tenant_id",FALSE))
    AND (COALESCE(COALESCE(("waybill_result" #>> '{enterpriseId}'), jsonb_typeof(("waybill_result" #> '{enterpriseId}')))="enterprise_id",FALSE))
  )),
  CONSTRAINT "multimodal_handover_receipt_scope" CHECK ("handover_result" IS NULL OR (
    "enterprise_id" IS NOT NULL AND "result" IS NOT NULL AND jsonb_typeof("result")='object'
    AND (COALESCE(COALESCE(("handover_result" #>> '{operationId}'), jsonb_typeof(("handover_result" #> '{operationId}')))="operation_id",FALSE))
    AND (COALESCE(COALESCE(("handover_result" #>> '{tenantId}'), jsonb_typeof(("handover_result" #> '{tenantId}')))="tenant_id",FALSE))
    AND (COALESCE(COALESCE(("handover_result" #>> '{enterpriseId}'), jsonb_typeof(("handover_result" #> '{enterpriseId}')))="enterprise_id",FALSE))
  )),
  CONSTRAINT "multimodal_container_receipt_scope" CHECK ("container_result" IS NULL OR (
    "enterprise_id" IS NOT NULL AND "result" IS NOT NULL AND jsonb_typeof("result")='object'
    AND (COALESCE(COALESCE(("container_result" #>> '{operationId}'), jsonb_typeof(("container_result" #> '{operationId}')))="operation_id",FALSE))
    AND (COALESCE(COALESCE(("container_result" #>> '{tenantId}'), jsonb_typeof(("container_result" #> '{tenantId}')))="tenant_id",FALSE))
    AND (COALESCE(COALESCE(("container_result" #>> '{enterpriseId}'), jsonb_typeof(("container_result" #> '{enterpriseId}')))="enterprise_id",FALSE))
  )),
  CONSTRAINT "multimodal_profile_receipt_scope" CHECK ("customer_profile_result" IS NULL OR (
    "member_result" IS NULL AND "party_result" IS NULL AND "qualification_result" IS NULL AND "account_result" IS NULL AND "customer_member_result" IS NULL AND "transport_result" IS NULL AND "billing_result" IS NULL AND "resource_safety_result" IS NULL AND "communications_result" IS NULL AND "benefits_result" IS NULL AND "orders_result" IS NULL AND "plans_result" IS NULL AND "waybill_result" IS NULL AND "settlement_result" IS NULL AND "invoice_result" IS NULL AND "reporting_result" IS NULL AND "handover_result" IS NULL AND "container_result" IS NULL
    AND (COALESCE(COALESCE(("customer_profile_result" #>> '{operationId}'), jsonb_typeof(("customer_profile_result" #> '{operationId}')))="operation_id",FALSE))
    AND (COALESCE(COALESCE(("customer_profile_result" #>> '{tenantId}'), jsonb_typeof(("customer_profile_result" #> '{tenantId}')))="tenant_id",FALSE))
    AND (
      ("enterprise_id" IS NULL AND "result" IS NULL
        AND (COALESCE(jsonb_typeof(("customer_profile_result" #> '{enterpriseId}'))='null',FALSE))
        AND (COALESCE(COALESCE(("customer_profile_result" #>> '{profile,actorAudience}'), jsonb_typeof(("customer_profile_result" #> '{profile,actorAudience}')))='client',FALSE))
        AND (((COALESCE(COALESCE(("customer_profile_result" #>> '{profile,kind}'), jsonb_typeof(("customer_profile_result" #> '{profile,kind}')))='address',FALSE))
          AND (COALESCE(COALESCE(("customer_profile_result" #>> '{profile,book,kind}'), jsonb_typeof(("customer_profile_result" #> '{profile,book,kind}')))='personal',FALSE)))
          OR ((COALESCE(COALESCE(("customer_profile_result" #>> '{profile,kind}'), jsonb_typeof(("customer_profile_result" #> '{profile,kind}')))='account',FALSE))
            AND (COALESCE(COALESCE(("customer_profile_result" #>> '{profile,id}'), jsonb_typeof(("customer_profile_result" #> '{profile,id}')))="actor_id",FALSE))
            AND (COALESCE(jsonb_typeof(("customer_profile_result" #> '{profile,book}'))='null',FALSE)))))
      OR ("enterprise_id" IS NOT NULL AND "result" IS NOT NULL AND jsonb_typeof("result")='object'
        AND (COALESCE(COALESCE(("customer_profile_result" #>> '{enterpriseId}'), jsonb_typeof(("customer_profile_result" #> '{enterpriseId}')))="enterprise_id",FALSE))
        AND (COALESCE(COALESCE(("customer_profile_result" #>> '{profile,kind}'), jsonb_typeof(("customer_profile_result" #> '{profile,kind}')))='address',FALSE))
        AND (COALESCE(COALESCE(("customer_profile_result" #>> '{profile,book,kind}'), jsonb_typeof(("customer_profile_result" #> '{profile,book,kind}')))='customer',FALSE))
        AND (COALESCE(COALESCE(("customer_profile_result" #>> '{profile,book,enterpriseId}'), jsonb_typeof(("customer_profile_result" #> '{profile,book,enterpriseId}')))="enterprise_id",FALSE))
        AND (COALESCE(COALESCE(("customer_profile_result" #>> '{profile,actorAudience}'), jsonb_typeof(("customer_profile_result" #> '{profile,actorAudience}'))) IN ('client','operator'),FALSE)))
    )
  )),
  CONSTRAINT "multimodal_portal_receipt_scope" CHECK ("portal_result" IS NULL OR (
    "member_result" IS NULL AND "party_result" IS NULL AND "qualification_result" IS NULL AND "account_result" IS NULL AND "customer_member_result" IS NULL AND "transport_result" IS NULL AND "billing_result" IS NULL AND "resource_safety_result" IS NULL AND "communications_result" IS NULL AND "benefits_result" IS NULL AND "orders_result" IS NULL AND "plans_result" IS NULL AND "waybill_result" IS NULL AND "settlement_result" IS NULL AND "invoice_result" IS NULL AND "reporting_result" IS NULL AND "handover_result" IS NULL AND "container_result" IS NULL AND "customer_profile_result" IS NULL
    AND (COALESCE(COALESCE(("portal_result" #>> '{operationId}'), jsonb_typeof(("portal_result" #> '{operationId}')))="operation_id",FALSE))
    AND (COALESCE(COALESCE(("portal_result" #>> '{tenantId}'), jsonb_typeof(("portal_result" #> '{tenantId}')))="tenant_id",FALSE))
    AND (COALESCE(COALESCE(("portal_result" #>> '{domain}'), jsonb_typeof(("portal_result" #> '{domain}')))='portal',FALSE))
    AND (("enterprise_id" IS NULL AND "result" IS NULL AND (COALESCE(jsonb_typeof(("portal_result" #> '{enterpriseId}'))='null',FALSE)))
      OR ("enterprise_id" IS NOT NULL AND "result" IS NOT NULL AND (COALESCE(COALESCE(("portal_result" #>> '{enterpriseId}'), jsonb_typeof(("portal_result" #> '{enterpriseId}')))="enterprise_id",FALSE))))
  )),
  CONSTRAINT "multimodal_operation_result_presence" CHECK (((
    ("enterprise_id" IS NOT NULL AND "result" IS NOT NULL AND jsonb_typeof("result")='object') OR
    ("enterprise_id" IS NULL AND "result" IS NULL AND (
      ("transport_result" IS NOT NULL AND "resource_safety_result" IS NULL AND "orders_result" IS NULL AND "communications_result" IS NULL
        AND (COALESCE(COALESCE(("transport_result" #>> '{operationId}'), jsonb_typeof(("transport_result" #> '{operationId}')))="operation_id",FALSE))
        AND (COALESCE(COALESCE(("transport_result" #>> '{record,tenantId}'), jsonb_typeof(("transport_result" #> '{record,tenantId}')))="tenant_id",FALSE))
        AND (COALESCE(jsonb_typeof(("transport_result" #> '{record,enterpriseId}'))='null',FALSE))
        AND (COALESCE(COALESCE(("transport_result" #>> '{record,kind}'), jsonb_typeof(("transport_result" #> '{record,kind}'))) IN ('node','reference_route'),FALSE))) OR
      ("resource_safety_result" IS NOT NULL AND "transport_result" IS NULL AND "orders_result" IS NULL AND "communications_result" IS NULL
        AND (COALESCE(COALESCE(("resource_safety_result" #>> '{operationId}'), jsonb_typeof(("resource_safety_result" #> '{operationId}')))="operation_id",FALSE))
        AND (COALESCE(COALESCE(("resource_safety_result" #>> '{safety,tenantId}'), jsonb_typeof(("resource_safety_result" #> '{safety,tenantId}')))="tenant_id",FALSE))
        AND (COALESCE(jsonb_typeof(("resource_safety_result" #> '{safety,enterpriseId}'))='null',FALSE))
        AND (COALESCE(jsonb_typeof(("resource_safety_result" #> '{safety,data}'))='object',FALSE))) OR
      ("communications_result" IS NOT NULL AND "transport_result" IS NULL AND "resource_safety_result" IS NULL AND "orders_result" IS NULL
        AND (COALESCE(COALESCE(("communications_result" #>> '{operationId}'), jsonb_typeof(("communications_result" #> '{operationId}')))="operation_id",FALSE))
        AND (COALESCE(COALESCE(("communications_result" #>> '{tenantId}'), jsonb_typeof(("communications_result" #> '{tenantId}')))="tenant_id",FALSE))
        AND (COALESCE(jsonb_typeof(("communications_result" #> '{enterpriseId}'))='null',FALSE))
        AND (COALESCE(COALESCE(("communications_result" #>> '{communications,kind}'), jsonb_typeof(("communications_result" #> '{communications,kind}'))) IN ('support','messages','subscription','notification','report_subscription','news_subscription','support_reply_draft'),FALSE))) OR
      ("orders_result" IS NOT NULL AND "transport_result" IS NULL AND "resource_safety_result" IS NULL AND "communications_result" IS NULL
        AND (COALESCE(COALESCE(("orders_result" #>> '{operationId}'), jsonb_typeof(("orders_result" #> '{operationId}')))="operation_id",FALSE))
        AND (COALESCE(COALESCE(("orders_result" #>> '{tenantId}'), jsonb_typeof(("orders_result" #> '{tenantId}')))="tenant_id",FALSE))
        AND (COALESCE(jsonb_typeof(("orders_result" #> '{enterpriseId}'))='null',FALSE))
        AND (COALESCE(COALESCE(("orders_result" #>> '{records,0,kind}'), jsonb_typeof(("orders_result" #> '{records,0,kind}'))) IN ('demand','share','template'),FALSE)))
    ))
  ) OR ("enterprise_id" IS NULL AND "result" IS NULL AND "customer_profile_result" IS NOT NULL)) OR ("enterprise_id" IS NULL AND "result" IS NULL AND "portal_result" IS NOT NULL)),
  CONSTRAINT "multimodal_payment_integration_receipt_scope" CHECK ("payment_integration_result" IS NULL OR (
    "enterprise_id" IS NOT NULL AND "result" IS NOT NULL AND jsonb_typeof("result")='object'
    AND "member_result" IS NULL AND "party_result" IS NULL AND "qualification_result" IS NULL AND "account_result" IS NULL AND "customer_member_result" IS NULL AND "transport_result" IS NULL AND "billing_result" IS NULL AND "resource_safety_result" IS NULL AND "communications_result" IS NULL AND "benefits_result" IS NULL AND "orders_result" IS NULL AND "plans_result" IS NULL AND "waybill_result" IS NULL AND "settlement_result" IS NULL AND "invoice_result" IS NULL AND "reporting_result" IS NULL AND "handover_result" IS NULL AND "container_result" IS NULL AND "customer_profile_result" IS NULL AND "portal_result" IS NULL AND "merchant_verification_result" IS NULL
    AND (COALESCE(COALESCE(("payment_integration_result" #>> '{operationId}'), jsonb_typeof(("payment_integration_result" #> '{operationId}')))="operation_id",FALSE))
    AND (COALESCE(COALESCE(("payment_integration_result" #>> '{tenantId}'), jsonb_typeof(("payment_integration_result" #> '{tenantId}')))="tenant_id",FALSE))
    AND (COALESCE(COALESCE(("payment_integration_result" #>> '{enterpriseId}'), jsonb_typeof(("payment_integration_result" #> '{enterpriseId}')))="enterprise_id",FALSE))
    AND (COALESCE(COALESCE(("payment_integration_result" #>> '{actorId}'), jsonb_typeof(("payment_integration_result" #> '{actorId}')))="actor_id",FALSE))
    AND (COALESCE(COALESCE(("payment_integration_result" #>> '{fingerprint}'), jsonb_typeof(("payment_integration_result" #> '{fingerprint}')))="fingerprint",FALSE))
  )),
  CONSTRAINT "multimodal_merchant_verification_receipt_scope" CHECK ("merchant_verification_result" IS NULL OR (
    "enterprise_id" IS NOT NULL AND "result" IS NOT NULL AND jsonb_typeof("result")='object'
    AND "member_result" IS NULL AND "party_result" IS NULL AND "qualification_result" IS NULL AND "account_result" IS NULL AND "customer_member_result" IS NULL AND "transport_result" IS NULL AND "billing_result" IS NULL AND "resource_safety_result" IS NULL AND "communications_result" IS NULL AND "benefits_result" IS NULL AND "orders_result" IS NULL AND "plans_result" IS NULL AND "waybill_result" IS NULL AND "settlement_result" IS NULL AND "invoice_result" IS NULL AND "reporting_result" IS NULL AND "handover_result" IS NULL AND "container_result" IS NULL AND "customer_profile_result" IS NULL AND "portal_result" IS NULL AND "payment_integration_result" IS NULL
    AND (COALESCE(COALESCE(("merchant_verification_result" #>> '{operationId}'), jsonb_typeof(("merchant_verification_result" #> '{operationId}')))="operation_id",FALSE))
    AND (COALESCE(COALESCE(("merchant_verification_result" #>> '{tenantId}'), jsonb_typeof(("merchant_verification_result" #> '{tenantId}')))="tenant_id",FALSE))
    AND (COALESCE(COALESCE(("merchant_verification_result" #>> '{enterpriseId}'), jsonb_typeof(("merchant_verification_result" #> '{enterpriseId}')))="enterprise_id",FALSE))
    AND (COALESCE(COALESCE(("merchant_verification_result" #>> '{actorId}'), jsonb_typeof(("merchant_verification_result" #> '{actorId}')))="actor_id",FALSE))
    AND (COALESCE(COALESCE(("merchant_verification_result" #>> '{fingerprint}'), jsonb_typeof(("merchant_verification_result" #> '{fingerprint}')))="fingerprint",FALSE))
  ))
);

CREATE TABLE "multimodal_parties" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "kind" VARCHAR(20) NOT NULL,
  "legal_name" VARCHAR(160) NOT NULL,
  "registration_code" VARCHAR(18) NULL,
  "state" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_parties_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_parties_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_party_kind" CHECK ("kind" IN ('customer','carrier')),
  CONSTRAINT "multimodal_party_state" CHECK ("state" IN ('draft','active','inactive','deleted')),
  CONSTRAINT "multimodal_party_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE "multimodal_qualifications" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "party_id" VARCHAR(36) NULL,
  "state" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_qualifications_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_qualifications_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_qualification_state" CHECK ("state" IN ('draft','verified','revoked')),
  CONSTRAINT "multimodal_qualification_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE "multimodal_settlement_accounts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "party_id" VARCHAR(36) NULL,
  "state" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_settlement_accounts_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_settlement_accounts_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_account_state" CHECK ("state" IN ('draft','verified','disabled')),
  CONSTRAINT "multimodal_account_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE "multimodal_customer_members" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "party_id" VARCHAR(36) NOT NULL,
  "user_id" VARCHAR(191) NOT NULL,
  "revision" BIGINT NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_customer_members_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_customer_members_pkey" PRIMARY KEY ("tenant_id","enterprise_id","party_id","user_id"),
  CONSTRAINT "multimodal_customer_member_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE "multimodal_transport_records" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NULL,
  "kind" VARCHAR(24) NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "published_version" BIGINT NULL,
  "resource_type" VARCHAR(24) NULL,
  "registry" VARCHAR(80) NULL,
  "identifier" VARCHAR(120) NULL,
  "live_identifier" VARCHAR(120) NULL,
  CONSTRAINT "multimodal_transport_records_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_transport_records_published_version_nonnegative" CHECK ("published_version" >= 0),
  CONSTRAINT "multimodal_transport_records_pkey" PRIMARY KEY ("tenant_id","id"),
  CONSTRAINT "multimodal_transport_owner" CHECK (
    ("kind" IN ('node','reference_route') AND "enterprise_id" IS NULL) OR
    ("kind" IN ('service_route','resource','schedule') AND "enterprise_id" IS NOT NULL)
  ),
  CONSTRAINT "multimodal_transport_state" CHECK ("state" IN ('draft','in_review','published','withdrawn','deleted')),
  CONSTRAINT "multimodal_transport_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740990),
  CONSTRAINT "multimodal_transport_publication" CHECK ("published_version" IS NULL OR "published_version" BETWEEN 1 AND "revision"),
  CONSTRAINT "multimodal_transport_identity_presence" CHECK (
    ("kind"='resource' AND "resource_type" IS NOT NULL AND "registry" IS NOT NULL AND "identifier" IS NOT NULL) OR
    ("kind"<>'resource' AND "resource_type" IS NULL AND "registry" IS NULL AND "identifier" IS NULL)
  ),
  CONSTRAINT "multimodal_transport_live_identity" CHECK (
    ("state"='deleted' AND "live_identifier" IS NULL) OR ("state"<>'deleted' AND (("live_identifier" IS NULL AND "identifier" IS NULL) OR ("live_identifier" IS NOT NULL AND "identifier" IS NOT NULL AND "live_identifier" = "identifier")))
  )
);

CREATE TABLE "multimodal_transport_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "enterprise_id" VARCHAR(36) NULL,
  "kind" VARCHAR(24) NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "title" VARCHAR(160) NOT NULL,
  "modes" JSONB NOT NULL,
  "region" VARCHAR(160) NULL,
  "from_node_id" VARCHAR(36) NULL,
  "to_node_id" VARCHAR(36) NULL,
  "starts_at" TIMESTAMP(3) NULL,
  "ends_at" TIMESTAMP(3) NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_transport_versions_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_transport_versions_pkey" PRIMARY KEY ("tenant_id","id","revision"),
  CONSTRAINT "multimodal_transport_version_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740990)
);

CREATE TABLE "multimodal_transport_references" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "source_id" VARCHAR(36) NOT NULL,
  "source_revision" BIGINT NOT NULL,
  "target_id" VARCHAR(36) NOT NULL,
  "target_revision" BIGINT NOT NULL,
  CONSTRAINT "multimodal_transport_references_source_revision_nonnegative" CHECK ("source_revision" >= 0),
  CONSTRAINT "multimodal_transport_references_target_revision_nonnegative" CHECK ("target_revision" >= 0),
  CONSTRAINT "multimodal_transport_references_pkey" PRIMARY KEY ("tenant_id","source_id","source_revision","target_id","target_revision")
);

CREATE TABLE "multimodal_charge_definitions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "code" VARCHAR(64) NOT NULL,
  "name" VARCHAR(160) NOT NULL,
  "category" VARCHAR(32) NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_charge_definitions_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_charge_definitions_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_charge_state" CHECK ("state" IN ('draft','active','inactive','deleted')),
  CONSTRAINT "multimodal_charge_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE "multimodal_tax_profiles" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "code" VARCHAR(64) NOT NULL,
  "name" VARCHAR(160) NOT NULL,
  "version" BIGINT NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_tax_profiles_version_nonnegative" CHECK ("version" >= 0),
  CONSTRAINT "multimodal_tax_profiles_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_tax_profiles_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_tax_state" CHECK ("state" IN ('draft','published','retired','deleted')),
  CONSTRAINT "multimodal_tax_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991),
  CONSTRAINT "multimodal_tax_version_range" CHECK ("version" BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE "multimodal_pricing_rules" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "code" VARCHAR(64) NOT NULL,
  "name" VARCHAR(160) NOT NULL,
  "version" BIGINT NOT NULL,
  "direction" VARCHAR(20) NOT NULL,
  "charge_definition_id" VARCHAR(36) NOT NULL,
  "tax_profile_id" VARCHAR(36) NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_pricing_rules_version_nonnegative" CHECK ("version" >= 0),
  CONSTRAINT "multimodal_pricing_rules_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_pricing_rules_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_pricing_direction" CHECK ("direction" IN ('sales','purchase')),
  CONSTRAINT "multimodal_pricing_state" CHECK ("state" IN ('draft','published','retired','deleted')),
  CONSTRAINT "multimodal_pricing_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991),
  CONSTRAINT "multimodal_pricing_version_range" CHECK ("version" BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE "multimodal_safety_records" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NULL,
  "kind" VARCHAR(24) NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "active_version" BIGINT NULL,
  "target_id" VARCHAR(36) NULL,
  "registry" VARCHAR(80) NULL,
  "identifier" VARCHAR(120) NULL,
  "live_identifier" VARCHAR(120) NULL,
  CONSTRAINT "multimodal_safety_records_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_safety_records_active_version_nonnegative" CHECK ("active_version" >= 0),
  CONSTRAINT "multimodal_safety_records_pkey" PRIMARY KEY ("tenant_id","id"),
  CONSTRAINT "multimodal_safety_kind" CHECK ("kind" IN ('standard','equipment','plan','inspection','maintenance','unavailability','driver_work','training','driver_policy')),
  CONSTRAINT "multimodal_safety_state" CHECK ("state" IN ('draft','active','recorded','in_progress','completed','reviewed','retired','released','deleted')),
  CONSTRAINT "multimodal_safety_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740990),
  CONSTRAINT "multimodal_safety_active_revision" CHECK ("active_version" IS NULL OR "active_version" BETWEEN 1 AND "revision"),
  CONSTRAINT "multimodal_safety_equipment_presence" CHECK (
    ("kind"='equipment' AND "registry" IS NOT NULL AND "identifier" IS NOT NULL) OR ("kind"<>'equipment' AND "registry" IS NULL AND "identifier" IS NULL)),
  CONSTRAINT "multimodal_safety_live_identity" CHECK (
    ("state"='deleted' AND "live_identifier" IS NULL) OR ("state"<>'deleted' AND (("live_identifier" IS NULL AND "identifier" IS NULL) OR ("live_identifier" IS NOT NULL AND "identifier" IS NOT NULL AND "live_identifier" = "identifier"))))
);

CREATE TABLE "multimodal_safety_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "enterprise_id" VARCHAR(36) NULL,
  "kind" VARCHAR(24) NOT NULL,
  "title" VARCHAR(160) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_safety_versions_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_safety_versions_pkey" PRIMARY KEY ("tenant_id","id","revision")
);

CREATE TABLE "multimodal_safety_references" (
  "id" VARCHAR(36) NOT NULL,
  "tenant_id" VARCHAR(191) NOT NULL,
  "source_id" VARCHAR(36) NOT NULL,
  "source_revision" BIGINT NOT NULL,
  "transport_id" VARCHAR(36) NULL,
  "transport_revision" BIGINT NULL,
  "safety_id" VARCHAR(36) NULL,
  "safety_revision" BIGINT NULL,
  CONSTRAINT "multimodal_safety_references_source_revision_nonnegative" CHECK ("source_revision" >= 0),
  CONSTRAINT "multimodal_safety_references_transport_revision_nonnegative" CHECK ("transport_revision" >= 0),
  CONSTRAINT "multimodal_safety_references_safety_revision_nonnegative" CHECK ("safety_revision" >= 0),
  CONSTRAINT "multimodal_safety_references_pkey" PRIMARY KEY ("tenant_id","id"),
  CONSTRAINT "multimodal_safety_ref_presence" CHECK (
    ("transport_id" IS NOT NULL AND "transport_revision" IS NOT NULL AND "safety_id" IS NULL AND "safety_revision" IS NULL) OR
    ("transport_id" IS NULL AND "transport_revision" IS NULL AND "safety_id" IS NOT NULL AND "safety_revision" IS NOT NULL))
);

CREATE TABLE "multimodal_support_cases" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NULL,
  "requester_user_id" VARCHAR(191) NOT NULL,
  "requester_audience" VARCHAR(16) NOT NULL,
  "category" VARCHAR(20) NOT NULL,
  "state" VARCHAR(24) NOT NULL,
  "title" VARCHAR(160) NOT NULL,
  "revision" BIGINT NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  "pending_enterprise_id" VARCHAR(36) NULL,
  "pending_assignee_user_id" VARCHAR(191) NULL,
  CONSTRAINT "multimodal_support_cases_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_support_cases_pkey" PRIMARY KEY ("tenant_id","id"),
  CONSTRAINT "multimodal_support_audience" CHECK ("requester_audience" IN ('operator','client')),
  CONSTRAINT "multimodal_support_category" CHECK ("category" IN ('consultation','complaint','suggestion')),
  CONSTRAINT "multimodal_support_state" CHECK ("state" IN ('open','processing','awaiting_customer','resolved','closed')),
  CONSTRAINT "multimodal_support_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740990)
);

CREATE TABLE "multimodal_support_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "enterprise_id" VARCHAR(36) NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_support_versions_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_support_versions_pkey" PRIMARY KEY ("tenant_id","id","revision")
);

CREATE TABLE "multimodal_support_entries" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "case_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_support_entries_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_support_entries_pkey" PRIMARY KEY ("tenant_id","id")
);

CREATE TABLE "multimodal_message_subscriptions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "user_id" VARCHAR(191) NOT NULL,
  "audience" VARCHAR(16) NOT NULL,
  "topic" VARCHAR(24) NOT NULL,
  "revision" BIGINT NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_message_subscriptions_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_message_subscriptions_pkey" PRIMARY KEY ("tenant_id","user_id","audience","topic"),
  CONSTRAINT "multimodal_subscription_audience" CHECK ("audience" IN ('operator','client')),
  CONSTRAINT "multimodal_subscription_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740990)
);

CREATE TABLE "multimodal_message_recipients" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "event_id" VARCHAR(128) NOT NULL,
  "user_id" VARCHAR(191) NOT NULL,
  "audience" VARCHAR(16) NOT NULL,
  "revision" BIGINT NOT NULL,
  "received_at" TIMESTAMP(3) NOT NULL,
  "read_at" TIMESTAMP(3) NULL,
  "archived_at" TIMESTAMP(3) NULL,
  "cleared_at" TIMESTAMP(3) NULL,
  CONSTRAINT "multimodal_message_recipients_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_message_recipients_pkey" PRIMARY KEY ("tenant_id","id"),
  CONSTRAINT "multimodal_message_audience" CHECK ("audience" IN ('operator','client')),
  CONSTRAINT "multimodal_message_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740990)
);

CREATE TABLE "multimodal_benefit_rules" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "code" VARCHAR(64) NOT NULL,
  "name" VARCHAR(160) NOT NULL,
  "kind" VARCHAR(20) NOT NULL,
  "version" BIGINT NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_benefit_rules_version_nonnegative" CHECK ("version" >= 0),
  CONSTRAINT "multimodal_benefit_rules_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_benefit_rules_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_benefit_rule_kind" CHECK ("kind" IN ('coupon','points')),
  CONSTRAINT "multimodal_benefit_rule_state" CHECK ("state" IN ('draft','published','retired','deleted')),
  CONSTRAINT "multimodal_benefit_rule_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991 AND "version" BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE "multimodal_coupon_issues" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "rule_id" VARCHAR(36) NOT NULL,
  "rule_code" VARCHAR(64) NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "recipient_id" VARCHAR(191) NULL,
  "state" VARCHAR(20) NOT NULL,
  "valid_until" TIMESTAMP(3) NOT NULL,
  "budget_amount" DECIMAL(26,2) NOT NULL,
  "reservation_id" VARCHAR(36) NULL,
  "source" VARCHAR(20) NOT NULL,
  "source_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_coupon_issues_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_coupon_issues_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_coupon_state" CHECK ("state" IN ('available','reserved','consumed','expired','revoked')),
  CONSTRAINT "multimodal_coupon_budget_nonnegative" CHECK ("budget_amount" >= 0),
  CONSTRAINT "multimodal_coupon_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE "multimodal_benefit_reservations" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "quote_id" VARCHAR(36) NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "valid_until" TIMESTAMP(3) NOT NULL,
  "order_id" VARCHAR(36) NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_benefit_reservations_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_benefit_reservations_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_benefit_reservation_state" CHECK ("state" IN ('reserved','consumed','released')),
  CONSTRAINT "multimodal_benefit_reservation_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE "multimodal_benefit_returns" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "reservation_id" VARCHAR(36) NOT NULL,
  "order_id" VARCHAR(36) NOT NULL,
  "source_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_benefit_returns_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_benefit_returns_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_benefit_return_revision" CHECK ("revision" = 1)
);

CREATE TABLE "multimodal_points_grants" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "rule_id" VARCHAR(36) NOT NULL,
  "rule_code" VARCHAR(64) NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "user_id" VARCHAR(191) NOT NULL,
  "suggestion_id" VARCHAR(36) NOT NULL,
  "granted" DECIMAL(18,0) NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "valid_until" TIMESTAMP(3) NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_points_grants_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_points_grants_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_points_granted_nonnegative" CHECK ("granted" >= 0),
  CONSTRAINT "multimodal_points_state" CHECK ("state" IN ('active','expired','revoked')),
  CONSTRAINT "multimodal_points_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE "multimodal_points_ledger" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "user_id" VARCHAR(191) NOT NULL,
  "grant_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "kind" VARCHAR(20) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_points_ledger_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_points_ledger_kind" CHECK ("kind" IN ('earn','exchange','expire','revoke'))
);

CREATE TABLE "multimodal_suggestion_rewards" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "suggestion_id" VARCHAR(36) NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "user_id" VARCHAR(191) NOT NULL,
  "rule_id" VARCHAR(36) NOT NULL,
  "kind" VARCHAR(20) NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_suggestion_rewards_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_suggestion_rewards_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_suggestion_reward_kind" CHECK ("kind" IN ('coupon','points')),
  CONSTRAINT "multimodal_suggestion_reward_state" CHECK ("state" IN ('awarded','revoked')),
  CONSTRAINT "multimodal_suggestion_reward_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE "multimodal_order_records" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "kind" VARCHAR(20) NOT NULL,
  "enterprise_id" VARCHAR(36) NULL,
  "requester_user_id" VARCHAR(191) NOT NULL,
  "customer_id" VARCHAR(36) NULL,
  "demand_id" VARCHAR(36) NULL,
  "share_id" VARCHAR(36) NULL,
  "order_id" VARCHAR(36) NULL,
  "state" VARCHAR(32) NOT NULL,
  "revision" BIGINT NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "inquiry_key" VARCHAR(36) NULL,
  "received_share_id" VARCHAR(36) NULL,
  "accepted_share_id" VARCHAR(36) NULL,
  "quote_inquiry_id" VARCHAR(36) NULL,
  "quote_version" BIGINT NULL,
  "template_id" VARCHAR(36) NULL,
  "template_batch" BIGINT NULL,
  CONSTRAINT "multimodal_order_records_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_order_records_quote_version_nonnegative" CHECK ("quote_version" >= 0),
  CONSTRAINT "multimodal_order_records_template_batch_nonnegative" CHECK ("template_batch" >= 0),
  CONSTRAINT "multimodal_order_records_pkey" PRIMARY KEY ("tenant_id","id"),
  CONSTRAINT "multimodal_order_owner_presence" CHECK (
    ("kind" IN ('demand','share','template') AND "enterprise_id" IS NULL) OR ("kind" IN ('inquiry','quote','order','delivery') AND "enterprise_id" IS NOT NULL)),
  CONSTRAINT "multimodal_order_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740990),
  CONSTRAINT "multimodal_order_quote_presence" CHECK (("kind"='quote' AND "quote_inquiry_id" IS NOT NULL AND "quote_version" IS NOT NULL) OR ("kind"<>'quote' AND "quote_inquiry_id" IS NULL AND "quote_version" IS NULL)),
  CONSTRAINT "multimodal_order_inquiry_presence" CHECK (("kind"='inquiry' AND "inquiry_key" IS NOT NULL AND "share_id" IS NOT NULL AND "inquiry_key"="share_id") OR ("kind"<>'inquiry' AND "inquiry_key" IS NULL)),
  CONSTRAINT "multimodal_order_received_presence" CHECK (("kind"='order' AND "received_share_id" IS NOT NULL AND "share_id" IS NOT NULL AND "received_share_id"="share_id") OR ("kind"<>'order' AND "received_share_id" IS NULL)),
  CONSTRAINT "multimodal_order_batch_presence" CHECK (("template_id" IS NULL AND "template_batch" IS NULL) OR ("kind"='demand' AND "template_id" IS NOT NULL AND "template_batch" BETWEEN 1 AND 1000)),
  CONSTRAINT "multimodal_order_acceptance_presence" CHECK (
    ("accepted_share_id" IS NULL AND ("kind"<>'order' OR "state"<>'customer_confirmed')) OR
    ("accepted_share_id" IS NOT NULL AND "kind"='order' AND "share_id" IS NOT NULL AND "share_id"="accepted_share_id" AND "state" IN ('customer_confirmed','cancelled')))
);

CREATE TABLE "multimodal_order_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "kind" VARCHAR(20) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_order_versions_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_order_versions_pkey" PRIMARY KEY ("tenant_id","id","revision")
);

CREATE TABLE "multimodal_order_references" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "source_id" VARCHAR(36) NOT NULL,
  "source_revision" BIGINT NOT NULL,
  "target_id" VARCHAR(36) NOT NULL,
  "target_revision" BIGINT NOT NULL,
  CONSTRAINT "multimodal_order_references_source_revision_nonnegative" CHECK ("source_revision" >= 0),
  CONSTRAINT "multimodal_order_references_target_revision_nonnegative" CHECK ("target_revision" >= 0),
  CONSTRAINT "multimodal_order_references_pkey" PRIMARY KEY ("tenant_id","source_id","source_revision","target_id")
);

CREATE TABLE "multimodal_plan_records" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "kind" VARCHAR(20) NOT NULL,
  "enterprise_id" VARCHAR(36) NULL,
  "order_id" VARCHAR(36) NULL,
  "order_kind" VARCHAR(20) NULL,
  "supplier_enterprise_id" VARCHAR(36) NULL,
  "state" VARCHAR(32) NOT NULL,
  "revision" BIGINT NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "issued_at" TIMESTAMP(3) NULL,
  "plan_version" BIGINT NULL,
  "active_plan_order" VARCHAR(36) NULL,
  "draft_plan_order" VARCHAR(36) NULL,
  "commission_predecessor" VARCHAR(36) NULL,
  "receipt_source_key" VARCHAR(64) NULL,
  "project_id" VARCHAR(36) NULL,
  "active_plan_project" VARCHAR(36) NULL,
  "draft_plan_project" VARCHAR(36) NULL,
  "reverse_pickup_id" VARCHAR(36) NULL,
  "reverse_pickup_kind" VARCHAR(20) NULL,
  "reverse_plan_version" BIGINT NULL,
  "active_reverse_pickup" VARCHAR(36) NULL,
  "draft_reverse_pickup" VARCHAR(36) NULL,
  CONSTRAINT "multimodal_plan_records_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_plan_records_plan_version_nonnegative" CHECK ("plan_version" >= 0),
  CONSTRAINT "multimodal_plan_records_reverse_plan_version_nonnegative" CHECK ("reverse_plan_version" >= 0),
  CONSTRAINT "multimodal_plan_records_pkey" PRIMARY KEY ("tenant_id","id"),
  CONSTRAINT "multimodal_plan_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740990),
  CONSTRAINT "multimodal_plan_order_kind" CHECK ("order_kind"='order'),
  CONSTRAINT "multimodal_plan_version_presence" CHECK (("kind"='plan' AND "plan_version" IS NOT NULL) OR ("kind"<>'plan' AND "plan_version" IS NULL)),
  CONSTRAINT "multimodal_plan_supplier_kind" CHECK ("supplier_enterprise_id" IS NULL OR ("kind"='commission' AND "supplier_enterprise_id"<>"enterprise_id")),
  CONSTRAINT "multimodal_plan_business_scope" CHECK (
    ("project_id" IS NULL AND "enterprise_id" IS NOT NULL AND "order_id" IS NOT NULL AND "order_kind"='order' AND "active_plan_project" IS NULL AND "draft_plan_project" IS NULL)
    OR ("project_id" IS NOT NULL AND "enterprise_id" IS NULL AND "order_id" IS NULL AND "order_kind" IS NULL AND "supplier_enterprise_id" IS NULL AND "active_plan_order" IS NULL AND "draft_plan_order" IS NULL)
  ),
  CONSTRAINT "multimodal_plan_confirmed_presence" CHECK (
    ("kind"='plan' AND "state"='confirmed' AND (("project_id" IS NULL AND "active_plan_order" IS NOT NULL AND "active_plan_order"="order_id") OR ("project_id" IS NOT NULL AND "active_plan_project" IS NOT NULL AND "active_plan_project"="project_id")))
    OR (("kind"<>'plan' OR "state"<>'confirmed') AND "active_plan_order" IS NULL AND "active_plan_project" IS NULL)
  ),
  CONSTRAINT "multimodal_plan_draft_presence" CHECK (
    ("kind"='plan' AND "state"='draft' AND (("project_id" IS NULL AND "draft_plan_order" IS NOT NULL AND "draft_plan_order"="order_id") OR ("project_id" IS NOT NULL AND "draft_plan_project" IS NOT NULL AND "draft_plan_project"="project_id")))
    OR (("kind"<>'plan' OR "state"<>'draft') AND "draft_plan_order" IS NULL AND "draft_plan_project" IS NULL)
  ),
  CONSTRAINT "multimodal_reverse_plan_source" CHECK (
    ("kind"='reverse_plan' AND "project_id" IS NULL AND "enterprise_id" IS NOT NULL AND "order_id" IS NOT NULL
      AND "reverse_pickup_id" IS NOT NULL AND "reverse_pickup_kind" IS NOT NULL AND "reverse_pickup_kind"='disposition'
      AND "reverse_plan_version" IS NOT NULL AND "reverse_plan_version" BETWEEN 1 AND 9007199254740990)
    OR ("kind"<>'reverse_plan' AND "reverse_pickup_id" IS NULL AND "reverse_pickup_kind" IS NULL AND "reverse_plan_version" IS NULL)
  ),
  CONSTRAINT "multimodal_reverse_plan_active" CHECK (
    ("kind"='reverse_plan' AND "state"='confirmed' AND "active_reverse_pickup" IS NOT NULL AND "active_reverse_pickup"="reverse_pickup_id")
    OR (("kind"<>'reverse_plan' OR "state"<>'confirmed') AND "active_reverse_pickup" IS NULL)
  ),
  CONSTRAINT "multimodal_reverse_plan_draft" CHECK (
    ("kind"='reverse_plan' AND "state"='draft' AND "draft_reverse_pickup" IS NOT NULL AND "draft_reverse_pickup"="reverse_pickup_id")
    OR (("kind"<>'reverse_plan' OR "state"<>'draft') AND "draft_reverse_pickup" IS NULL)
  )
);

CREATE TABLE "multimodal_plan_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "kind" VARCHAR(20) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_plan_versions_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_plan_versions_pkey" PRIMARY KEY ("tenant_id","id","revision")
);

CREATE TABLE "multimodal_waybill_records" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "kind" VARCHAR(20) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "operator_enterprise_id" VARCHAR(36) NOT NULL,
  "state" VARCHAR(32) NOT NULL,
  "revision" BIGINT NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "order_id" VARCHAR(36) NULL,
  "order_number" VARCHAR(160) NULL,
  "plan_id" VARCHAR(36) NULL,
  "commission_id" VARCHAR(36) NULL,
  "trip_id" VARCHAR(36) NULL,
  "waybill_id" VARCHAR(36) NULL,
  "booking_id" VARCHAR(36) NULL,
  "requester_user_id" VARCHAR(191) NULL,
  "target_id" VARCHAR(36) NULL,
  "mode" VARCHAR(16) NULL,
  "live_number" VARCHAR(160) NULL,
  "document_number" VARCHAR(160) NULL,
  "document_identity" VARCHAR(64) NULL,
  "project_id" VARCHAR(36) NULL,
  "execution_basis" VARCHAR(20) NULL,
  CONSTRAINT "multimodal_waybill_records_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_waybill_records_pkey" PRIMARY KEY ("tenant_id","id"),
  CONSTRAINT "multimodal_waybill_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740990),
  CONSTRAINT "multimodal_capacity_presence" CHECK (("kind"='capacity' AND "target_id" IS NOT NULL AND ("trip_id" IS NOT NULL OR "booking_id" IS NOT NULL)) OR ("kind"<>'capacity' AND "target_id" IS NULL)),
  CONSTRAINT "multimodal_booking_identity" CHECK (("kind"='booking' AND "requester_user_id" IS NOT NULL) OR ("kind"<>'booking' AND "requester_user_id" IS NULL)),
  CONSTRAINT "multimodal_waybill_origin" CHECK (
    ("kind"='waybill' AND "order_id" IS NOT NULL AND "plan_id" IS NOT NULL AND (
      ("commission_id" IS NOT NULL AND (("project_id" IS NULL AND "execution_basis" IS NULL)
        OR ("project_id" IS NOT NULL AND "execution_basis" IS NOT NULL AND "execution_basis"='commission')))
      OR ("commission_id" IS NULL AND "project_id" IS NOT NULL AND "execution_basis" IS NOT NULL AND "execution_basis"='direct_contract' AND "operator_enterprise_id"="enterprise_id")
      OR ("commission_id" IS NULL AND "execution_basis" IS NOT NULL AND "execution_basis"='reverse' AND "operator_enterprise_id"="enterprise_id")
      OR ("commission_id" IS NOT NULL AND "execution_basis" IS NOT NULL AND "execution_basis"='reverse' AND "operator_enterprise_id"<>"enterprise_id")
    )) OR ("kind"<>'waybill' AND "order_id" IS NULL AND "plan_id" IS NULL AND "commission_id" IS NULL AND "project_id" IS NULL AND "execution_basis" IS NULL)
  )
);

CREATE TABLE "multimodal_waybill_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "kind" VARCHAR(20) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_waybill_versions_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_waybill_versions_pkey" PRIMARY KEY ("tenant_id","id","revision")
);

CREATE TABLE "multimodal_trade_links" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_trade_links_pkey" PRIMARY KEY ("tenant_id","id")
);

CREATE TABLE "multimodal_charges" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "trade_id" VARCHAR(36) NOT NULL,
  "confirmed_trade_id" VARCHAR(36) NULL,
  "business_kind" VARCHAR(20) NOT NULL,
  "business_id" VARCHAR(36) NOT NULL,
  "source_kind" VARCHAR(20) NOT NULL,
  "source_id" VARCHAR(36) NOT NULL,
  "source_line" VARCHAR(80) NOT NULL,
  "counterparty_id" VARCHAR(36) NOT NULL,
  "direction" VARCHAR(20) NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "due_at" TIMESTAMP(3) NOT NULL,
  "occurred_at" TIMESTAMP(3) NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_charges_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_charges_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_actual_charge_state" CHECK ("state" IN ('draft','confirmed','void')),
  CONSTRAINT "multimodal_actual_trade_confirmed" CHECK (("state" = 'confirmed' AND "confirmed_trade_id" IS NOT NULL AND "confirmed_trade_id" = "trade_id") OR ("state" <> 'confirmed' AND "confirmed_trade_id" IS NULL)),
  CONSTRAINT "multimodal_actual_charge_direction" CHECK ("direction" IN ('receivable','payable')),
  CONSTRAINT "multimodal_actual_charge_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE "multimodal_charge_adjustments" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "charge_id" VARCHAR(36) NOT NULL,
  "source_id" VARCHAR(36) NOT NULL,
  "kind" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_charge_adjustments_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_charge_adjustments_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_charge_adjustment_kind" CHECK ("kind" IN ('debit','credit')),
  CONSTRAINT "multimodal_charge_adjustment_append" CHECK ("revision" = 1)
);

CREATE TABLE "multimodal_revenue_recognitions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "charge_id" VARCHAR(36) NOT NULL,
  "performance_id" VARCHAR(36) NOT NULL,
  "original_id" VARCHAR(36) NULL,
  "kind" VARCHAR(20) NOT NULL,
  "recognized_at" TIMESTAMP(3) NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_revenue_recognitions_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_revenue_recognitions_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_revenue_kind" CHECK ("kind" IN ('recognize','reverse')),
  CONSTRAINT "multimodal_revenue_append" CHECK ("revision" = 1)
);

CREATE TABLE "multimodal_money_movements" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "counterparty_id" VARCHAR(36) NOT NULL,
  "business_kind" VARCHAR(20) NULL,
  "business_id" VARCHAR(36) NULL,
  "account_id" VARCHAR(36) NOT NULL,
  "kind" VARCHAR(20) NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "amount" DECIMAL(26,2) NOT NULL,
  "bank_reference" VARCHAR(191) NULL,
  "occurred_at" TIMESTAMP(3) NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_money_movements_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_money_movements_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_money_kind" CHECK ("kind" IN ('receipt','payment')),
  CONSTRAINT "multimodal_money_state" CHECK ("state" IN ('pending','unknown','confirmed','rejected')),
  CONSTRAINT "multimodal_money_positive" CHECK ("amount" > 0),
  CONSTRAINT "multimodal_money_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE "multimodal_refunds" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "movement_id" VARCHAR(36) NOT NULL,
  "account_id" VARCHAR(36) NOT NULL,
  "source_id" VARCHAR(36) NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "amount" DECIMAL(26,2) NOT NULL,
  "result_reference" VARCHAR(191) NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_refunds_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_refunds_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_refund_state" CHECK ("state" IN ('draft','reserved','unknown','succeeded','failed','cancelled')),
  CONSTRAINT "multimodal_refund_positive" CHECK ("amount" > 0),
  CONSTRAINT "multimodal_refund_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE "multimodal_settlement_allocations" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "movement_id" VARCHAR(36) NOT NULL,
  "charge_id" VARCHAR(36) NOT NULL,
  "original_id" VARCHAR(36) NULL,
  "refund_id" VARCHAR(36) NULL,
  "kind" VARCHAR(20) NOT NULL,
  "amount" DECIMAL(26,2) NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_settlement_allocations_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_settlement_allocations_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_allocation_kind" CHECK ("kind" IN ('allocate','correction','refund')),
  CONSTRAINT "multimodal_allocation_positive" CHECK ("amount" > 0),
  CONSTRAINT "multimodal_allocation_append" CHECK ("revision" = 1)
);

CREATE TABLE "multimodal_statements" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "counterparty_id" VARCHAR(36) NOT NULL,
  "direction" VARCHAR(20) NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "replaces_id" VARCHAR(36) NULL,
  "amount" DECIMAL(26,2) NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_statements_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_statements_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_statement_state" CHECK ("state" IN ('draft','pending','disputed','confirmed','superseded')),
  CONSTRAINT "multimodal_statement_direction" CHECK ("direction" IN ('receivable','payable')),
  CONSTRAINT "multimodal_statement_positive" CHECK ("amount" > 0),
  CONSTRAINT "multimodal_statement_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE "multimodal_statement_items" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "statement_id" VARCHAR(36) NOT NULL,
  "charge_id" VARCHAR(36) NOT NULL,
  "amount" DECIMAL(26,2) NOT NULL,
  CONSTRAINT "multimodal_statement_items_pkey" PRIMARY KEY ("tenant_id","enterprise_id","statement_id","charge_id"),
  CONSTRAINT "multimodal_statement_item_positive" CHECK ("amount" > 0)
);

CREATE TABLE "multimodal_cost_allocations" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "source_id" VARCHAR(36) NOT NULL,
  "replaces_id" VARCHAR(36) NULL,
  "category" VARCHAR(20) NOT NULL,
  "amount" DECIMAL(26,2) NOT NULL,
  "occurred_at" TIMESTAMP(3) NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_cost_allocations_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_cost_allocations_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_direct_cost_append" CHECK ("revision" = 1),
  CONSTRAINT "multimodal_direct_cost_amount" CHECK ("amount" > 0 OR ("amount" = 0 AND "replaces_id" IS NOT NULL))
);

CREATE TABLE "multimodal_cost_items" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "cost_id" VARCHAR(36) NOT NULL,
  "business_kind" VARCHAR(20) NOT NULL,
  "business_id" VARCHAR(36) NOT NULL,
  "amount" DECIMAL(26,2) NOT NULL,
  CONSTRAINT "multimodal_cost_items_pkey" PRIMARY KEY ("tenant_id","enterprise_id","cost_id","business_kind","business_id"),
  CONSTRAINT "multimodal_cost_item_nonnegative" CHECK ("amount" >= 0)
);

CREATE TABLE "multimodal_closeouts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "business_kind" VARCHAR(20) NOT NULL,
  "business_id" VARCHAR(36) NOT NULL,
  "version" BIGINT NOT NULL,
  "financial_state" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_closeouts_version_nonnegative" CHECK ("version" >= 0),
  CONSTRAINT "multimodal_closeouts_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_closeouts_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_closeout_state" CHECK ("financial_state" IN ('open','settled')),
  CONSTRAINT "multimodal_closeout_append" CHECK ("revision" = 1 AND "version" BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE "multimodal_reconciliation_drafts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "movement_id" VARCHAR(36) NOT NULL,
  "statement_id" VARCHAR(36) NULL,
  "counterparty_id" VARCHAR(36) NOT NULL,
  "direction" VARCHAR(20) NOT NULL,
  "replaces_id" VARCHAR(36) NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_reconciliation_drafts_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_reconciliation_drafts_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_reconciliation_append" CHECK ("revision" = 1),
  CONSTRAINT "multimodal_reconciliation_direction" CHECK ("direction" IN ('receivable','payable'))
);

CREATE TABLE "multimodal_reconciliation_candidates" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "draft_id" VARCHAR(36) NOT NULL,
  "charge_id" VARCHAR(36) NOT NULL,
  "business_kind" VARCHAR(20) NOT NULL,
  "business_id" VARCHAR(36) NOT NULL,
  CONSTRAINT "multimodal_reconciliation_candidates_pkey" PRIMARY KEY ("tenant_id","enterprise_id","draft_id","charge_id")
);

CREATE TABLE "multimodal_invoice_documents" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "identity_key" TEXT NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_invoice_documents_pkey" PRIMARY KEY ("tenant_id","id")
);

CREATE TABLE "multimodal_invoice_document_lines" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "document_id" VARCHAR(36) NOT NULL,
  "line_id" VARCHAR(80) NOT NULL,
  "colour" VARCHAR(10) NOT NULL,
  "original_document_id" VARCHAR(36) NULL,
  "original_line_id" VARCHAR(80) NULL,
  CONSTRAINT "multimodal_invoice_document_lines_pkey" PRIMARY KEY ("tenant_id","document_id","line_id")
);

CREATE TABLE "multimodal_invoice_requests" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "counterparty_id" VARCHAR(36) NOT NULL,
  "colour" VARCHAR(10) NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "external_operation_id" VARCHAR(36) NULL,
  "document_id" VARCHAR(36) NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_invoice_requests_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_invoice_requests_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_invoice_request_colour" CHECK ("colour" IN ('blue','red')),
  CONSTRAINT "multimodal_invoice_request_state" CHECK ("state" IN ('draft','submitted','returned','approved','issuing','unknown','completed','failed','withdrawn')),
  CONSTRAINT "multimodal_invoice_request_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE "multimodal_invoice_request_lines" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "request_id" VARCHAR(36) NOT NULL,
  "line_number" INTEGER NOT NULL,
  "charge_id" VARCHAR(36) NOT NULL,
  "original_allocation_id" VARCHAR(36) NULL,
  "original_document_id" VARCHAR(36) NULL,
  CONSTRAINT "multimodal_invoice_request_lines_pkey" PRIMARY KEY ("tenant_id","enterprise_id","request_id","line_number")
);

CREATE TABLE "multimodal_invoice_books" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "document_id" VARCHAR(36) NOT NULL,
  "counterparty_id" VARCHAR(36) NOT NULL,
  "direction" VARCHAR(20) NOT NULL,
  "request_id" VARCHAR(36) NULL,
  "state" VARCHAR(20) NOT NULL,
  "active_match_id" VARCHAR(36) NULL,
  "active_transcription_id" VARCHAR(36) NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_invoice_books_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_invoice_books_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_invoice_book_state" CHECK ("state" IN ('quarantined','matched','corrected','voided')),
  CONSTRAINT "multimodal_invoice_book_direction" CHECK ("direction" IN ('outgoing','incoming')),
  CONSTRAINT "multimodal_invoice_book_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE "multimodal_invoice_book_charges" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "book_id" VARCHAR(36) NOT NULL,
  "charge_id" VARCHAR(36) NOT NULL,
  CONSTRAINT "multimodal_invoice_book_charges_pkey" PRIMARY KEY ("tenant_id","enterprise_id","book_id","charge_id")
);

CREATE TABLE "multimodal_invoice_matches" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "book_id" VARCHAR(36) NOT NULL,
  "document_id" VARCHAR(36) NOT NULL,
  "replaces_match_id" VARCHAR(36) NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_invoice_matches_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_invoice_matches_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_invoice_match_append" CHECK ("revision" = 1)
);

CREATE TABLE "multimodal_invoice_allocations" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "book_id" VARCHAR(36) NOT NULL,
  "match_id" VARCHAR(36) NOT NULL,
  "document_id" VARCHAR(36) NOT NULL,
  "charge_id" VARCHAR(36) NOT NULL,
  "original_allocation_id" VARCHAR(36) NULL,
  "colour" VARCHAR(10) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_invoice_allocations_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_invoice_allocation_colour" CHECK ("colour" IN ('blue','red'))
);

CREATE TABLE "multimodal_invoice_events" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "book_id" VARCHAR(36) NOT NULL,
  "document_id" VARCHAR(36) NOT NULL,
  "kind" VARCHAR(30) NOT NULL,
  "outcome" VARCHAR(20) NOT NULL,
  "external_reference" VARCHAR(191) NOT NULL,
  "occurred_at" TIMESTAMP(3) NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_invoice_events_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_invoice_events_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_invoice_event_append" CHECK ("revision" = 1)
);

CREATE TABLE "multimodal_invoice_corrections" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "blue_book_id" VARCHAR(36) NOT NULL,
  "red_book_id" VARCHAR(36) NOT NULL,
  "blue_document_id" VARCHAR(36) NOT NULL,
  "red_document_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_invoice_corrections_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_invoice_corrections_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_invoice_correction_append" CHECK ("revision" = 1)
);

CREATE TABLE "multimodal_invoice_observations" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "document_id" VARCHAR(36) NOT NULL,
  "counterparty_id" VARCHAR(36) NOT NULL,
  "direction" VARCHAR(20) NOT NULL,
  "request_id" VARCHAR(36) NULL,
  "observation_key" TEXT NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_invoice_observations_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_invoice_observations_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_invoice_observation_state" CHECK ("state" IN ('pending','resolved')),
  CONSTRAINT "multimodal_invoice_observation_direction" CHECK ("direction" IN ('outgoing','incoming')),
  CONSTRAINT "multimodal_invoice_observation_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE "multimodal_invoice_observation_charges" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "observation_id" VARCHAR(36) NOT NULL,
  "charge_id" VARCHAR(36) NOT NULL,
  CONSTRAINT "multimodal_invoice_observation_charges_pkey" PRIMARY KEY ("tenant_id","enterprise_id","observation_id","charge_id")
);

CREATE TABLE "multimodal_invoice_transcriptions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "book_id" VARCHAR(36) NOT NULL,
  "document_id" VARCHAR(36) NOT NULL,
  "observation_id" VARCHAR(36) NOT NULL,
  "previous_id" VARCHAR(36) NULL,
  "version" BIGINT NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_invoice_transcriptions_version_nonnegative" CHECK ("version" >= 0),
  CONSTRAINT "multimodal_invoice_transcriptions_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_invoice_transcriptions_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_invoice_transcription_append" CHECK ("revision" = 1),
  CONSTRAINT "multimodal_invoice_transcription_version_range" CHECK ("version" BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE "multimodal_period_financials" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "from_at" TIMESTAMP(3) NOT NULL,
  "until_at" TIMESTAMP(3) NOT NULL,
  "replaces_id" VARCHAR(36) NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_period_financials_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_period_financials_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_period_state" CHECK ("state" IN ('draft','confirmed')),
  CONSTRAINT "multimodal_period_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE "multimodal_report_snapshots" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "kind" VARCHAR(20) NOT NULL,
  "cutoff_at" TIMESTAMP(3) NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_report_snapshots_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_report_snapshots_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_report_append" CHECK ("revision" = 1)
);

CREATE TABLE "multimodal_supervision_notes" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "reference_kind" VARCHAR(30) NOT NULL,
  "reference_id" VARCHAR(191) NOT NULL,
  "previous_id" VARCHAR(36) NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_supervision_notes_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_supervision_notes_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_supervision_append" CHECK ("revision" = 1)
);

CREATE TABLE "multimodal_supervision_cases" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "reference_kind" VARCHAR(30) NOT NULL,
  "reference_id" VARCHAR(191) NOT NULL,
  "state" VARCHAR(30) NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_supervision_cases_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_supervision_cases_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_supervision_case_state" CHECK ("state" IN ('awaiting_reply','awaiting_review','closed')),
  CONSTRAINT "multimodal_supervision_case_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE "multimodal_supervision_case_events" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "case_id" VARCHAR(36) NOT NULL,
  "case_revision" BIGINT NOT NULL,
  "kind" VARCHAR(30) NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_supervision_case_events_case_revision_nonnegative" CHECK ("case_revision" >= 0),
  CONSTRAINT "multimodal_supervision_case_events_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_supervision_case_events_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_supervision_event_kind" CHECK ("kind" IN ('requested','replied','supplement_requested','closed')),
  CONSTRAINT "multimodal_supervision_event_append" CHECK ("revision" = 1)
);

CREATE TABLE "multimodal_performance_policies" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "effective_at" TIMESTAMP(3) NOT NULL,
  "replaces_id" VARCHAR(36) NULL,
  "predecessor_key" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_performance_policies_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_performance_policies_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_performance_policy_chain_key" CHECK (("replaces_id" IS NULL AND "predecessor_key" = 'root') OR ("replaces_id" IS NOT NULL AND "predecessor_key" = "replaces_id")),
  CONSTRAINT "multimodal_performance_policy_append" CHECK ("revision" = 1)
);

CREATE TABLE "multimodal_performance_reviews" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "report_id" VARCHAR(36) NOT NULL,
  "subject_kind" VARCHAR(20) NOT NULL,
  "subject_id" VARCHAR(191) NOT NULL,
  "action" VARCHAR(20) NOT NULL,
  "replaces_id" VARCHAR(36) NULL,
  "decision_key" TEXT NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_performance_reviews_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_performance_reviews_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_performance_review_action" CHECK ("action" IN ('reward','improvement')),
  CONSTRAINT "multimodal_performance_review_append" CHECK ("revision" = 1)
);

CREATE TABLE "multimodal_handover_records" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "kind" VARCHAR(20) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "operator_enterprise_id" VARCHAR(36) NOT NULL,
  "receiver_enterprise_id" VARCHAR(36) NULL,
  "order_id" VARCHAR(36) NULL,
  "waybill_id" VARCHAR(36) NULL,
  "position_id" VARCHAR(36) NULL,
  "station_id" VARCHAR(36) NULL,
  "stay_id" VARCHAR(36) NULL,
  "state" VARCHAR(32) NOT NULL,
  "revision" BIGINT NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "project_id" VARCHAR(36) NULL,
  "receiver_order_id" VARCHAR(36) NULL,
  "direct_waybill_id" VARCHAR(36) NULL,
  "direct_waybill_revision" BIGINT NULL,
  CONSTRAINT "multimodal_handover_records_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_handover_records_direct_waybill_revision_nonnegative" CHECK ("direct_waybill_revision" >= 0),
  CONSTRAINT "multimodal_handover_records_pkey" PRIMARY KEY ("tenant_id","id"),
  CONSTRAINT "multimodal_handover_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740990),
  CONSTRAINT "multimodal_handover_order_presence" CHECK (("kind"='station' AND "order_id" IS NULL AND "enterprise_id"="operator_enterprise_id") OR ("kind"<>'station' AND "order_id" IS NOT NULL)),
  CONSTRAINT "multimodal_handover_project_scope" CHECK (("project_id" IS NULL AND "receiver_order_id" IS NULL)
    OR ("project_id" IS NOT NULL AND "receiver_order_id" IS NOT NULL AND "order_id" IS NOT NULL AND "kind" IN ('handover','stay','task','pickup_handover'))),
  CONSTRAINT "multimodal_handover_presence" CHECK (
    ("kind"='handover' AND "waybill_id" IS NOT NULL AND "receiver_enterprise_id" IS NOT NULL AND "position_id" IS NULL AND "station_id" IS NULL
      AND (("stay_id" IS NOT NULL AND "direct_waybill_id" IS NULL AND "direct_waybill_revision" IS NULL)
        OR ("stay_id" IS NULL AND "direct_waybill_id" IS NOT NULL AND "direct_waybill_id"<>"waybill_id"
          AND "direct_waybill_revision" IS NOT NULL AND "direct_waybill_revision">0 AND "project_id" IS NOT NULL AND "receiver_order_id" IS NOT NULL)))
    OR ("direct_waybill_id" IS NULL AND "direct_waybill_revision" IS NULL AND (
      ("kind"='pickup_handover' AND "receiver_enterprise_id" IS NOT NULL AND "waybill_id" IS NULL AND "position_id" IS NULL AND "stay_id" IS NULL AND "station_id" IS NULL)
      OR ("kind"='quality' AND "position_id" IS NOT NULL AND "waybill_id" IS NULL AND "receiver_enterprise_id" IS NULL AND "stay_id" IS NULL AND "station_id" IS NULL)
      OR ("kind"='station' AND "waybill_id" IS NULL AND "position_id" IS NULL AND "receiver_enterprise_id" IS NULL AND "stay_id" IS NULL AND "station_id" IS NULL)
      OR ("kind"='stay' AND "waybill_id" IS NOT NULL AND "position_id" IS NULL AND "receiver_enterprise_id" IS NULL AND "stay_id" IS NULL AND "station_id" IS NOT NULL)
      OR ("kind"='task' AND "waybill_id" IS NULL AND "position_id" IS NULL AND "receiver_enterprise_id" IS NULL AND "stay_id" IS NOT NULL AND "station_id" IS NOT NULL))))
);

CREATE TABLE "multimodal_handover_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "kind" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_handover_versions_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_handover_versions_pkey" PRIMARY KEY ("tenant_id","id","revision")
);

CREATE TABLE "multimodal_invoice_verified_bases" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "charge_id" VARCHAR(36) NOT NULL,
  "version" BIGINT NOT NULL,
  "replaces_id" VARCHAR(36) NULL,
  "revision" BIGINT NOT NULL,
  "source_fingerprint" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_invoice_verified_bases_version_nonnegative" CHECK ("version" >= 0),
  CONSTRAINT "multimodal_invoice_verified_bases_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_invoice_verified_bases_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id")
);

CREATE TABLE "multimodal_container_records" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "kind" VARCHAR(20) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "operator_enterprise_id" VARCHAR(36) NOT NULL,
  "receiver_enterprise_id" VARCHAR(36) NULL,
  "unpacking_enterprise_id" VARCHAR(36) NULL,
  "order_id" VARCHAR(36) NULL,
  "container_id" VARCHAR(36) NULL,
  "container_revision" BIGINT NULL,
  "target_kind" VARCHAR(20) NULL,
  "target_id" VARCHAR(36) NULL,
  "resource_id" VARCHAR(36) NULL,
  "trip_id" VARCHAR(36) NULL,
  "registry" VARCHAR(40) NULL,
  "identifier" VARCHAR(40) NULL,
  "provider_key" VARCHAR(160) NULL,
  "original_event_id" VARCHAR(160) NULL,
  "window_from" TIMESTAMP(3) NULL,
  "window_until" TIMESTAMP(3) NULL,
  "state" VARCHAR(32) NOT NULL,
  "revision" BIGINT NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "multimodal_container_records_container_revision_nonnegative" CHECK ("container_revision" >= 0),
  CONSTRAINT "multimodal_container_records_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_container_records_pkey" PRIMARY KEY ("tenant_id","id"),
  CONSTRAINT "multimodal_container_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740990),
  CONSTRAINT "multimodal_container_registry_presence" CHECK (("kind"='container' AND "registry" IS NOT NULL AND "identifier" IS NOT NULL AND "container_id" IS NULL)
    OR ("kind"<>'container' AND "registry" IS NULL AND "identifier" IS NULL)),
  CONSTRAINT "multimodal_container_order_presence" CHECK (("kind"='binding' AND "order_id" IS NOT NULL) OR ("kind"<>'binding' AND "order_id" IS NULL)),
  CONSTRAINT "multimodal_container_unpacking_presence" CHECK (("kind"='binding' AND "state"='unpacked' AND "unpacking_enterprise_id" IS NOT NULL) OR (("kind"<>'binding' OR "state"<>'unpacked') AND "unpacking_enterprise_id" IS NULL)),
  CONSTRAINT "multimodal_container_grant_presence" CHECK (("kind"='grant' AND "receiver_enterprise_id" IS NOT NULL) OR ("kind"<>'grant' AND "receiver_enterprise_id" IS NULL)),
  CONSTRAINT "multimodal_container_bound_presence" CHECK (("kind" IN ('grant','binding') AND "container_id" IS NOT NULL AND "container_revision" IS NOT NULL)
    OR ("kind"='seal' AND "container_id" IS NOT NULL AND "container_revision" IS NULL)
    OR ("kind" IN ('container','tracking') AND "container_revision" IS NULL)),
  CONSTRAINT "multimodal_container_window" CHECK (("kind" IN ('container','grant') AND "window_from" IS NOT NULL AND "window_until" IS NOT NULL AND "window_from"<"window_until")
    OR (NOT ("kind" IN ('container','grant')) AND "window_from" IS NULL AND "window_until" IS NULL)),
  CONSTRAINT "multimodal_tracking_presence" CHECK (("kind"='tracking' AND "target_id" IS NOT NULL AND "provider_key" IS NOT NULL AND "original_event_id" IS NOT NULL AND (
      ("target_kind"='container' AND "container_id"="target_id" AND "container_id" IS NOT NULL AND "resource_id" IS NULL AND "trip_id" IS NULL)
      OR ("target_kind"='resource' AND "resource_id"="target_id" AND "resource_id" IS NOT NULL AND "container_id" IS NULL AND "trip_id" IS NULL)
      OR ("target_kind"='trip' AND "trip_id"="target_id" AND "trip_id" IS NOT NULL AND "container_id" IS NULL AND "resource_id" IS NULL)))
    OR ("kind"<>'tracking' AND "target_kind" IS NULL AND "target_id" IS NULL AND "resource_id" IS NULL AND "trip_id" IS NULL AND "provider_key" IS NULL AND "original_event_id" IS NULL))
);

CREATE TABLE "multimodal_container_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "kind" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_container_versions_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_container_versions_pkey" PRIMARY KEY ("tenant_id","id","revision")
);

CREATE TABLE "multimodal_address_books" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" TEXT NOT NULL,
  "revision" BIGINT NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_address_books_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_address_books_pkey" PRIMARY KEY ("tenant_id","id")
);

CREATE TABLE "multimodal_addresses" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "book_id" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "purpose" VARCHAR(20) NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_addresses_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_addresses_pkey" PRIMARY KEY ("tenant_id","book_id","id")
);

CREATE TABLE "multimodal_address_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "book_id" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "revision" BIGINT NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_address_versions_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_address_versions_pkey" PRIMARY KEY ("tenant_id","book_id","id","revision")
);

CREATE TABLE "multimodal_portal_records" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" TEXT NOT NULL,
  "kind" VARCHAR(24) NOT NULL,
  "revision" BIGINT NOT NULL,
  "state" VARCHAR(32) NOT NULL,
  "published_revision" BIGINT NULL,
  "publication_floor_revision" BIGINT NOT NULL DEFAULT 0,
  "availability" VARCHAR(24) NULL,
  "preference_user" VARCHAR(191) NULL,
  CONSTRAINT "multimodal_portal_records_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_portal_records_published_revision_nonnegative" CHECK ("published_revision" >= 0),
  CONSTRAINT "multimodal_portal_records_publication_floor_revisi_5537c6c5e0c7" CHECK ("publication_floor_revision" >= 0),
  CONSTRAINT "multimodal_portal_records_pkey" PRIMARY KEY ("tenant_id","id")
);

CREATE TABLE "multimodal_portal_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" TEXT NOT NULL,
  "revision" BIGINT NOT NULL,
  "kind" VARCHAR(24) NOT NULL,
  "owner_id" VARCHAR(191) NOT NULL,
  "enterprise_id" TEXT NULL,
  "state" VARCHAR(32) NOT NULL,
  "title" VARCHAR(200) NOT NULL,
  "category_id" TEXT NULL,
  "content_kind" VARCHAR(32) NULL,
  "publish_at" TIMESTAMP(3) NULL,
  "expires_at" TIMESTAMP(3) NULL,
  "priority" INTEGER NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_portal_versions_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_portal_versions_pkey" PRIMARY KEY ("tenant_id","id","revision")
);

CREATE TABLE "multimodal_portal_reads" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "content_id" TEXT NOT NULL,
  "reader_key" VARCHAR(191) NOT NULL,
  "read_day" DATE NOT NULL,
  "read_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "multimodal_portal_reads_pkey" PRIMARY KEY ("tenant_id","content_id","reader_key","read_day")
);

CREATE TABLE "multimodal_notification_drafts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NULL,
  "state" VARCHAR(20) NOT NULL,
  "title" VARCHAR(160) NOT NULL,
  "revision" BIGINT NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_notification_drafts_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_notification_drafts_pkey" PRIMARY KEY ("tenant_id","id")
);

CREATE TABLE "multimodal_notification_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_notification_versions_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_notification_versions_pkey" PRIMARY KEY ("tenant_id","id","revision")
);

CREATE TABLE "multimodal_report_subscriptions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "user_id" VARCHAR(191) NOT NULL,
  "audience" VARCHAR(20) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_report_subscriptions_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_report_subscriptions_pkey" PRIMARY KEY ("tenant_id","id")
);

CREATE TABLE "multimodal_report_subscription_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_report_subscription_versions_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_report_subscription_versions_pkey" PRIMARY KEY ("tenant_id","id","revision")
);

CREATE TABLE "multimodal_payment_orders" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "project_id" VARCHAR(36) NULL,
  "payer_key" VARCHAR(191) NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_payment_orders_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_payment_orders_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_payment_order_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991),
  CONSTRAINT "multimodal_payment_order_state" CHECK ("state" IN ('prepared','pending','processing','succeeded','failed','closed','unknown'))
);

CREATE TABLE "multimodal_payment_items" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "owner_enterprise_id" VARCHAR(36) NOT NULL,
  "order_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "seller_enterprise_id" VARCHAR(36) NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "business_id" VARCHAR(36) NOT NULL,
  "receipt_movement_id" VARCHAR(36) NULL,
  CONSTRAINT "multimodal_payment_items_pkey" PRIMARY KEY ("tenant_id","owner_enterprise_id","order_id","id")
);

CREATE TABLE "multimodal_payment_debts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "owner_enterprise_id" VARCHAR(36) NOT NULL,
  "order_id" VARCHAR(36) NOT NULL,
  "item_id" VARCHAR(36) NOT NULL,
  "seller_enterprise_id" VARCHAR(36) NOT NULL,
  "business_id" VARCHAR(36) NOT NULL,
  "charge_key" VARCHAR(36) NOT NULL,
  CONSTRAINT "multimodal_payment_debts_pkey" PRIMARY KEY ("tenant_id","owner_enterprise_id","order_id","item_id","charge_key")
);

CREATE TABLE "multimodal_payment_observations" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "order_id" VARCHAR(36) NOT NULL,
  "source_key" TEXT NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_payment_observations_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_payment_observations_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_payment_observation_append" CHECK ("revision" = 1)
);

CREATE TABLE "multimodal_payment_allocation_plans" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "source_movement_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_payment_allocation_plans_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_payment_allocation_plans_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_payment_plan_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE "multimodal_payment_allocation_items" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "plan_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "payment_movement_id" VARCHAR(36) NULL,
  CONSTRAINT "multimodal_payment_allocation_items_pkey" PRIMARY KEY ("tenant_id","enterprise_id","plan_id","id")
);

CREATE TABLE "multimodal_payment_allocation_debts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "plan_id" VARCHAR(36) NOT NULL,
  "item_id" VARCHAR(36) NOT NULL,
  "charge_id" VARCHAR(36) NOT NULL,
  CONSTRAINT "multimodal_payment_allocation_debts_pkey" PRIMARY KEY ("tenant_id","enterprise_id","plan_id","item_id","charge_id")
);

CREATE TABLE "multimodal_payment_allocation_reversals" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "plan_id" VARCHAR(36) NOT NULL,
  "refund_id" VARCHAR(36) NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_payment_allocation_reversals_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_payment_allocation_reversals_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_payment_reversal_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE "multimodal_support_reply_drafts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "case_id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NULL,
  "revision" BIGINT NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_support_reply_drafts_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_support_reply_drafts_pkey" PRIMARY KEY ("tenant_id","id")
);

CREATE TABLE "multimodal_support_reply_draft_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "case_id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NULL,
  "revision" BIGINT NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_support_reply_draft_versions_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_support_reply_draft_versions_pkey" PRIMARY KEY ("tenant_id","id","revision")
);

CREATE TABLE "multimodal_operations_case_drafts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_operations_case_drafts_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_operations_case_drafts_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_operations_case_draft_state" CHECK ("state" IN ('draft','submitted')),
  CONSTRAINT "multimodal_operations_case_draft_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740990)
);

CREATE TABLE "multimodal_transport_projects" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "demand_id" VARCHAR(36) NOT NULL,
  "source_share_id" VARCHAR(36) NOT NULL,
  "requester_user_id" VARCHAR(191) NOT NULL,
  "mode" VARCHAR(20) NOT NULL,
  "configuration_revision" BIGINT NOT NULL,
  "mode_locked_at" TIMESTAMP(3) NULL,
  "state" VARCHAR(32) NOT NULL,
  "revision" BIGINT NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "multimodal_transport_projects_configuration_revisi_745170662845" CHECK ("configuration_revision" >= 0),
  CONSTRAINT "multimodal_transport_projects_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_transport_projects_pkey" PRIMARY KEY ("tenant_id","id"),
  CONSTRAINT "multimodal_project_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740990 AND "configuration_revision" BETWEEN 1 AND 9007199254740990),
  CONSTRAINT "multimodal_project_mode" CHECK ("mode" IN ('SINGLE_LEAD','MULTI_DIRECT'))
);

CREATE TABLE "multimodal_transport_project_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_transport_project_versions_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_transport_project_versions_pkey" PRIMARY KEY ("tenant_id","id","revision")
);

CREATE TABLE "multimodal_payment_merchant_owners" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "provider" VARCHAR(32) NOT NULL,
  "merchant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  CONSTRAINT "multimodal_payment_merchant_owners_pkey" PRIMARY KEY ("tenant_id","provider","merchant_id"),
  CONSTRAINT "multimodal_merchant_owner_provider" CHECK ("provider" IN ('alipay','wechat_pay','stripe'))
);

CREATE TABLE "multimodal_payment_merchant_bindings" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "provider" VARCHAR(32) NOT NULL,
  "merchant_id" VARCHAR(191) NOT NULL,
  "configuration_id" VARCHAR(191) NOT NULL,
  "revision" BIGINT NOT NULL,
  CONSTRAINT "multimodal_payment_merchant_bindings_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_payment_merchant_bindings_pkey" PRIMARY KEY ("tenant_id","id"),
  CONSTRAINT "multimodal_merchant_binding_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE "multimodal_payment_merchant_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_payment_merchant_versions_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_payment_merchant_versions_pkey" PRIMARY KEY ("tenant_id","id","revision"),
  CONSTRAINT "multimodal_merchant_version_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991),
  CONSTRAINT "multimodal_merchant_version_body" CHECK (jsonb_typeof("body")='object'
  AND (COALESCE(COALESCE(("body" #>> '{tenantId}'), jsonb_typeof(("body" #> '{tenantId}')))="tenant_id",FALSE))
  AND (COALESCE(COALESCE(("body" #>> '{id}'), jsonb_typeof(("body" #> '{id}')))="id",FALSE))
  AND (COALESCE(COALESCE(("body" #>> '{enterpriseId}'), jsonb_typeof(("body" #> '{enterpriseId}')))="enterprise_id",FALSE))
  AND (COALESCE(COALESCE(CAST(substring(COALESCE(("body" #>> '{revision}'), jsonb_typeof(("body" #> '{revision}'))), '^[[:space:]]*[+-]?(?:[0-9]+(?:[.][0-9]*)?|[.][0-9]+)(?:[eE][+-]?[0-9]+)?') AS NUMERIC), 0)="revision",FALSE))
)
);

CREATE TABLE "multimodal_payment_evidence" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "item_id" VARCHAR(36) NOT NULL,
  "source_key" TEXT NOT NULL,
  "received_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_payment_evidence_pkey" PRIMARY KEY ("tenant_id","id")
);

CREATE TABLE "multimodal_merchant_verifications" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "provider" VARCHAR(32) NOT NULL,
  "merchant_id" VARCHAR(191) NOT NULL,
  "revision" BIGINT NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  CONSTRAINT "multimodal_merchant_verifications_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_merchant_verifications_pkey" PRIMARY KEY ("tenant_id","id"),
  CONSTRAINT "multimodal_verification_provider" CHECK ("provider" IN ('alipay','wechat_pay','stripe')),
  CONSTRAINT "multimodal_verification_state" CHECK ("state" IN ('draft','verified','disabled')),
  CONSTRAINT "multimodal_verification_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE "multimodal_merchant_verification_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_merchant_verification_versions_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_merchant_verification_versions_pkey" PRIMARY KEY ("tenant_id","id","revision"),
  CONSTRAINT "multimodal_verification_version_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740991),
  CONSTRAINT "multimodal_verification_version_body" CHECK (jsonb_typeof("body")='object'
  AND (COALESCE(COALESCE(("body" #>> '{tenantId}'), jsonb_typeof(("body" #> '{tenantId}')))="tenant_id",FALSE))
  AND (COALESCE(COALESCE(("body" #>> '{id}'), jsonb_typeof(("body" #> '{id}')))="id",FALSE))
  AND (COALESCE(COALESCE(("body" #>> '{enterpriseId}'), jsonb_typeof(("body" #> '{enterpriseId}')))="enterprise_id",FALSE))
  AND (COALESCE(COALESCE(CAST(substring(COALESCE(("body" #>> '{revision}'), jsonb_typeof(("body" #> '{revision}'))), '^[[:space:]]*[+-]?(?:[0-9]+(?:[.][0-9]*)?|[.][0-9]+)(?:[eE][+-]?[0-9]+)?') AS NUMERIC), 0)="revision",FALSE))
)
);

CREATE TABLE "multimodal_carrier_connections" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "state" VARCHAR(24) NOT NULL,
  "governing_revision" BIGINT NULL,
  CONSTRAINT "multimodal_carrier_connections_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_carrier_connections_governing_revision_nonnegative" CHECK ("governing_revision" >= 0),
  CONSTRAINT "multimodal_carrier_connections_pkey" PRIMARY KEY ("tenant_id","id")
);

CREATE TABLE "multimodal_carrier_connection_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "state" VARCHAR(24) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_carrier_connection_versions_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_carrier_connection_versions_pkey" PRIMARY KEY ("tenant_id","id","revision")
);

CREATE TABLE "multimodal_carrier_mappings" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "connection_id" VARCHAR(36) NOT NULL,
  "mapping_version" BIGINT NOT NULL,
  "object_type" VARCHAR(128) NOT NULL,
  "external_id" VARCHAR(160) NOT NULL,
  "local_id" VARCHAR(191) NOT NULL,
  "revision" BIGINT NOT NULL,
  CONSTRAINT "multimodal_carrier_mappings_mapping_version_nonnegative" CHECK ("mapping_version" >= 0),
  CONSTRAINT "multimodal_carrier_mappings_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_carrier_mappings_pkey" PRIMARY KEY ("tenant_id","id")
);

CREATE TABLE "multimodal_carrier_mapping_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "connection_id" VARCHAR(36) NOT NULL,
  "mapping_version" BIGINT NOT NULL,
  "object_type" VARCHAR(128) NOT NULL,
  "external_id" VARCHAR(160) NOT NULL,
  "local_id" VARCHAR(191) NOT NULL,
  "revision" BIGINT NOT NULL,
  "state" VARCHAR(24) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_carrier_mapping_versions_mapping_version_nonnegative" CHECK ("mapping_version" >= 0),
  CONSTRAINT "multimodal_carrier_mapping_versions_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_carrier_mapping_versions_pkey" PRIMARY KEY ("tenant_id","id","revision")
);

CREATE TABLE "multimodal_carrier_inbox" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "connection_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "external_request_id" VARCHAR(160) NOT NULL,
  "event_id" VARCHAR(160) NULL,
  "object_type" VARCHAR(128) NOT NULL,
  "external_id" VARCHAR(160) NOT NULL,
  "source_sequence" BIGINT NULL,
  "disposition" VARCHAR(24) NOT NULL,
  "received_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_carrier_inbox_source_sequence_nonnegative" CHECK ("source_sequence" >= 0),
  CONSTRAINT "multimodal_carrier_inbox_pkey" PRIMARY KEY ("tenant_id","id")
);

CREATE TABLE "multimodal_carrier_outbox" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "connection_id" VARCHAR(36) NOT NULL,
  "event_id" VARCHAR(160) NOT NULL,
  "execution_id" VARCHAR(191) NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_carrier_outbox_pkey" PRIMARY KEY ("tenant_id","id")
);

CREATE TABLE "multimodal_carrier_command_requests" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "connection_id" VARCHAR(36) NOT NULL,
  "execution_id" VARCHAR(191) NOT NULL,
  "action_key" VARCHAR(191) NOT NULL,
  "event_id" VARCHAR(191) NULL,
  "prepared_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_carrier_command_requests_pkey" PRIMARY KEY ("tenant_id","operation_id")
);

CREATE TABLE "multimodal_carrier_event_requests" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "connection_id" VARCHAR(36) NOT NULL,
  "execution_id" VARCHAR(191) NOT NULL,
  "action_key" VARCHAR(191) NOT NULL,
  "event_id" VARCHAR(191) NOT NULL,
  "outbox_id" VARCHAR(36) NOT NULL,
  "prepared_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_carrier_event_requests_pkey" PRIMARY KEY ("tenant_id","operation_id")
);

CREATE TABLE "multimodal_carrier_result_heads" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "connection_id" VARCHAR(36) NOT NULL,
  "execution_id" VARCHAR(191) NOT NULL,
  "action_key" VARCHAR(191) NOT NULL,
  "outbox_id" VARCHAR(36) NULL,
  "revision" BIGINT NOT NULL,
  "binding" JSONB NOT NULL,
  CONSTRAINT "multimodal_carrier_result_heads_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_carrier_result_heads_pkey" PRIMARY KEY ("tenant_id","operation_id")
);

CREATE TABLE "multimodal_carrier_result_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "attempt" BIGINT NOT NULL,
  "fence" BIGINT NOT NULL,
  "recorded_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_carrier_result_versions_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_carrier_result_versions_attempt_nonnegative" CHECK ("attempt" >= 0),
  CONSTRAINT "multimodal_carrier_result_versions_fence_nonnegative" CHECK ("fence" >= 0),
  CONSTRAINT "multimodal_carrier_result_versions_pkey" PRIMARY KEY ("tenant_id","operation_id","revision")
);

CREATE TABLE "multimodal_refund_applications" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "customer_id" VARCHAR(36) NULL,
  "refund_id" VARCHAR(36) NOT NULL,
  "refund_revision" BIGINT NOT NULL,
  "draft_hash" TEXT NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "submitted_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_refund_applications_refund_revision_nonnegative" CHECK ("refund_revision" >= 0),
  CONSTRAINT "multimodal_refund_applications_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_refund_applications_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_refund_application_state" CHECK ("state" IN ('submitted','returned','withdrawn','handled')),
  CONSTRAINT "multimodal_refund_application_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740990 AND "refund_revision" BETWEEN 1 AND 9007199254740990)
);

CREATE TABLE "multimodal_refund_application_receipts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "application_id" VARCHAR(36) NOT NULL,
  "action" VARCHAR(20) NOT NULL,
  "application_revision" BIGINT NOT NULL,
  "schema_version" INTEGER NOT NULL,
  "recorded_at" TIMESTAMP(3) NOT NULL,
  "result_json" JSONB NOT NULL,
  CONSTRAINT "multimodal_refund_application_receipts_application_c339be56978a" CHECK ("application_revision" >= 0),
  CONSTRAINT "multimodal_refund_application_receipts_schema_vers_40c2f20fbbba" CHECK ("schema_version" >= 0),
  CONSTRAINT "multimodal_refund_application_receipts_pkey" PRIMARY KEY ("tenant_id","operation_id"),
  CONSTRAINT "multimodal_refund_application_receipt_action" CHECK ("action" IN ('submit','review','withdraw')),
  CONSTRAINT "multimodal_refund_application_receipt_version" CHECK ("schema_version"=1 AND "application_revision" BETWEEN 1 AND 9007199254740990)
);

CREATE TABLE "multimodal_invoice_red_tasks" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "business_kind" VARCHAR(20) NOT NULL,
  "business_id" VARCHAR(36) NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "source_fingerprint" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_invoice_red_tasks_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_invoice_red_tasks_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id")
);

CREATE TABLE "multimodal_invoice_red_task_events" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "task_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_invoice_red_task_events_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_invoice_red_task_events_pkey" PRIMARY KEY ("tenant_id","enterprise_id","task_id","revision")
);

CREATE TABLE "multimodal_prepaid_carryovers" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "customer_id" VARCHAR(36) NOT NULL,
  "movement_id" VARCHAR(36) NOT NULL,
  "business_kind" VARCHAR(20) NOT NULL,
  "business_id" VARCHAR(36) NOT NULL,
  "proposal_fingerprint" TEXT NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_prepaid_carryovers_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_prepaid_carryovers_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id")
);

CREATE TABLE "multimodal_prepaid_events" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "carryover_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "action" VARCHAR(20) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_prepaid_events_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_prepaid_events_pkey" PRIMARY KEY ("tenant_id","enterprise_id","carryover_id","revision")
);

CREATE TABLE "multimodal_prepaid_receipts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "carryover_id" VARCHAR(36) NOT NULL,
  "carryover_revision" BIGINT NOT NULL,
  "action" VARCHAR(20) NOT NULL,
  "audience" VARCHAR(12) NOT NULL,
  "schema_version" INTEGER NOT NULL,
  "recorded_at" TIMESTAMP(3) NOT NULL,
  "result_json" JSONB NOT NULL,
  CONSTRAINT "multimodal_prepaid_receipts_carryover_revision_nonnegative" CHECK ("carryover_revision" >= 0),
  CONSTRAINT "multimodal_prepaid_receipts_schema_version_nonnegative" CHECK ("schema_version" >= 0),
  CONSTRAINT "multimodal_prepaid_receipts_pkey" PRIMARY KEY ("tenant_id","operation_id")
);

CREATE TABLE "multimodal_sms_delivery_receipts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NULL,
  "actor_id" VARCHAR(191) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "target_id" VARCHAR(191) NOT NULL,
  "event_id" VARCHAR(191) NOT NULL,
  "action" VARCHAR(12) NOT NULL,
  "audience" VARCHAR(12) NOT NULL,
  "delivery_count" INTEGER NOT NULL,
  "deliveries_sha256" TEXT NOT NULL,
  "schema_version" INTEGER NOT NULL,
  "recorded_at" TIMESTAMP(3) NOT NULL,
  "result_json" JSONB NOT NULL,
  CONSTRAINT "multimodal_sms_delivery_receipts_delivery_count_nonnegative" CHECK ("delivery_count" >= 0),
  CONSTRAINT "multimodal_sms_delivery_receipts_schema_version_nonnegative" CHECK ("schema_version" >= 0),
  CONSTRAINT "multimodal_sms_delivery_receipts_pkey" PRIMARY KEY ("tenant_id","operation_id")
);

CREATE TABLE "multimodal_knowledge_bindings" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" TEXT NOT NULL,
  "category_id" TEXT NOT NULL,
  "content_id" TEXT NOT NULL,
  "document_id" VARCHAR(191) NOT NULL,
  "projection" VARCHAR(20) NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_knowledge_bindings_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_knowledge_bindings_pkey" PRIMARY KEY ("tenant_id","id")
);

CREATE TABLE "multimodal_knowledge_binding_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" TEXT NOT NULL,
  "category_id" TEXT NOT NULL,
  "content_id" TEXT NOT NULL,
  "document_id" VARCHAR(191) NOT NULL,
  "projection" VARCHAR(20) NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_knowledge_binding_versions_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_knowledge_binding_versions_pkey" PRIMARY KEY ("tenant_id","id","revision")
);

CREATE TABLE "multimodal_knowledge_binding_receipts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NULL,
  "actor_id" VARCHAR(191) NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "binding_id" VARCHAR(36) NOT NULL,
  "binding_revision" BIGINT NOT NULL,
  "action" VARCHAR(12) NOT NULL,
  "state" VARCHAR(12) NOT NULL,
  "audience" VARCHAR(12) NOT NULL,
  "schema_version" INTEGER NOT NULL,
  "recorded_at" TIMESTAMP(3) NOT NULL,
  "result_json" JSONB NOT NULL,
  CONSTRAINT "multimodal_knowledge_binding_receipts_binding_revi_be96d4c4ac4e" CHECK ("binding_revision" >= 0),
  CONSTRAINT "multimodal_knowledge_binding_receipts_schema_versi_b069684c4f78" CHECK ("schema_version" >= 0),
  CONSTRAINT "multimodal_knowledge_binding_receipts_pkey" PRIMARY KEY ("tenant_id","operation_id")
);

CREATE TABLE "multimodal_operation_index" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "storage_kind" VARCHAR(64) NOT NULL,
  "actor_id" VARCHAR(191) NOT NULL,
  "request_sha256" TEXT NOT NULL,
  "enterprise_id" VARCHAR(36) NULL,
  "enterprise_snapshot" JSONB NULL,
  CONSTRAINT "multimodal_operation_index_pkey" PRIMARY KEY ("tenant_id","operation_id"),
  CONSTRAINT "multimodal_operation_index_storage" CHECK (CHAR_LENGTH("storage_kind")>0),
  CONSTRAINT "multimodal_operation_index_enterprise" CHECK (
    ("enterprise_id" IS NULL AND "enterprise_snapshot" IS NULL) OR
    ("enterprise_id" IS NOT NULL AND "enterprise_snapshot" IS NOT NULL AND jsonb_typeof("enterprise_snapshot")='object'
      AND (COALESCE(COALESCE(("enterprise_snapshot" #>> '{id}'), jsonb_typeof(("enterprise_snapshot" #> '{id}')))="enterprise_id",FALSE))
      AND (COALESCE(COALESCE(("enterprise_snapshot" #>> '{tenantId}'), jsonb_typeof(("enterprise_snapshot" #> '{tenantId}')))="tenant_id",FALSE)))
  )
);

CREATE TABLE "multimodal_statement_reviews" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "statement_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_statement_reviews_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_statement_reviews_pkey" PRIMARY KEY ("tenant_id","enterprise_id","statement_id"),
  CONSTRAINT "multimodal_statement_review_state" CHECK ("state" IN ('disputed','answered','agreed','applied')),
  CONSTRAINT "multimodal_statement_review_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740990)
);

CREATE TABLE "multimodal_statement_review_items" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "statement_id" VARCHAR(36) NOT NULL,
  "charge_id" VARCHAR(36) NOT NULL,
  CONSTRAINT "multimodal_statement_review_items_pkey" PRIMARY KEY ("tenant_id","enterprise_id","statement_id","charge_id")
);

CREATE TABLE "multimodal_statement_review_events" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "statement_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "action" VARCHAR(20) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_statement_review_events_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_statement_review_events_pkey" PRIMARY KEY ("tenant_id","enterprise_id","statement_id","revision"),
  CONSTRAINT "multimodal_statement_review_event_action" CHECK ("action" IN ('decide','respond','apply')),
  CONSTRAINT "multimodal_statement_review_event_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740990)
);

CREATE TABLE "multimodal_statement_review_credits" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "adjustment_id" VARCHAR(36) NOT NULL,
  "statement_id" VARCHAR(36) NOT NULL,
  "charge_id" VARCHAR(36) NOT NULL,
  CONSTRAINT "multimodal_statement_review_credits_pkey" PRIMARY KEY ("tenant_id","enterprise_id","adjustment_id")
);

CREATE TABLE "multimodal_statement_review_receipts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "statement_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "action" VARCHAR(20) NOT NULL,
  "audience" VARCHAR(16) NOT NULL,
  "schema_version" INTEGER NOT NULL,
  "recorded_at" TIMESTAMP(3) NOT NULL,
  "result_json" JSONB NOT NULL,
  CONSTRAINT "multimodal_statement_review_receipts_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_statement_review_receipts_schema_version_nonnegative" CHECK ("schema_version" >= 0),
  CONSTRAINT "multimodal_statement_review_receipts_pkey" PRIMARY KEY ("tenant_id","operation_id"),
  CONSTRAINT "multimodal_statement_review_receipt_action" CHECK ("action" IN ('decide','respond','apply')),
  CONSTRAINT "multimodal_statement_review_receipt_audience" CHECK ("audience" IN ('operator','client')),
  CONSTRAINT "multimodal_statement_review_receipt_schema" CHECK ("schema_version" = 1)
);

CREATE TABLE "multimodal_exception_records" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "kind" VARCHAR(20) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "operator_enterprise_id" VARCHAR(36) NOT NULL,
  "order_id" VARCHAR(36) NOT NULL,
  "customer_user_id" VARCHAR(191) NOT NULL,
  "waybill_id" VARCHAR(36) NULL,
  "incident_id" VARCHAR(36) NULL,
  "policy_key" TEXT NULL,
  "claim_key" TEXT NULL,
  "state" VARCHAR(32) NOT NULL,
  "revision" BIGINT NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "multimodal_exception_records_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_exception_records_pkey" PRIMARY KEY ("tenant_id","id"),
  CONSTRAINT "multimodal_exception_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740990),
  CONSTRAINT "multimodal_exception_presence" CHECK (("kind"='delivery' AND "waybill_id" IS NOT NULL AND "incident_id" IS NULL)
    OR ("kind"='incident' AND "incident_id" IS NULL)
    OR ("kind"='incident_draft' AND "incident_id" IS NULL AND ("waybill_id" IS NOT NULL OR "enterprise_id"="operator_enterprise_id"))
    OR ("kind"='emergency_plan' AND "incident_id" IS NULL AND ("waybill_id" IS NOT NULL OR "enterprise_id"="operator_enterprise_id"))
    OR ("kind"='emergency' AND "incident_id" IS NOT NULL AND ("waybill_id" IS NOT NULL OR "enterprise_id"="operator_enterprise_id"))
    OR ("kind"='change_request' AND "incident_id" IS NULL AND ("waybill_id" IS NOT NULL OR "enterprise_id"="operator_enterprise_id"))
    OR ("kind" IN ('authority','policy') AND "waybill_id" IS NULL AND "incident_id" IS NULL AND "enterprise_id"="operator_enterprise_id")
    OR ("kind" IN ('disposition','claim') AND "waybill_id" IS NULL AND "incident_id" IS NOT NULL AND "enterprise_id"="operator_enterprise_id")),
  CONSTRAINT "multimodal_exception_policy_key" CHECK (("kind"='policy' AND (("state"='withdrawn' AND "policy_key" IS NULL) OR ("state"<>'withdrawn' AND "policy_key" IS NOT NULL)))
    OR ("kind"<>'policy' AND "policy_key" IS NULL)),
  CONSTRAINT "multimodal_exception_claim_key" CHECK (("kind"='claim' AND (("state" IN ('rejected','withdrawn') AND "claim_key" IS NULL) OR (NOT ("state" IN ('rejected','withdrawn')) AND "claim_key" IS NOT NULL)))
    OR ("kind"<>'claim' AND "claim_key" IS NULL))
);

CREATE TABLE "multimodal_exception_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "kind" VARCHAR(20) NOT NULL,
  "revision" BIGINT NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_exception_versions_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_exception_versions_pkey" PRIMARY KEY ("tenant_id","id","revision")
);

CREATE TABLE "multimodal_exception_receipts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "order_id" VARCHAR(36) NOT NULL,
  "action" VARCHAR(48) NOT NULL,
  "schema_version" INTEGER NOT NULL,
  "result_json" JSONB NOT NULL,
  CONSTRAINT "multimodal_exception_receipts_schema_version_nonnegative" CHECK ("schema_version" >= 0),
  CONSTRAINT "multimodal_exception_receipts_pkey" PRIMARY KEY ("tenant_id","operation_id"),
  CONSTRAINT "multimodal_exception_receipt_schema" CHECK ("schema_version"=1)
);

CREATE TABLE "multimodal_claim_accounting_bases" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "claim_id" VARCHAR(36) NOT NULL,
  "claim_revision" BIGINT NOT NULL,
  "version" BIGINT NOT NULL,
  "replaces_id" VARCHAR(36) NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "confirmed_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_claim_accounting_bases_claim_revision_nonnegative" CHECK ("claim_revision" >= 0),
  CONSTRAINT "multimodal_claim_accounting_bases_version_nonnegative" CHECK ("version" >= 0),
  CONSTRAINT "multimodal_claim_accounting_bases_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_claim_accounting_versions" CHECK ("version" BETWEEN 1 AND 9007199254740990 AND "claim_revision" BETWEEN 1 AND 9007199254740990)
);

CREATE TABLE "multimodal_claim_accounting_receipts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "claim_id" VARCHAR(36) NOT NULL,
  "record_id" VARCHAR(36) NOT NULL,
  "version" BIGINT NOT NULL,
  "schema_version" INTEGER NOT NULL,
  "recorded_at" TIMESTAMP(3) NOT NULL,
  "result_json" JSONB NOT NULL,
  CONSTRAINT "multimodal_claim_accounting_receipts_version_nonnegative" CHECK ("version" >= 0),
  CONSTRAINT "multimodal_claim_accounting_receipts_schema_version_nonnegative" CHECK ("schema_version" >= 0),
  CONSTRAINT "multimodal_claim_accounting_receipts_pkey" PRIMARY KEY ("tenant_id","operation_id"),
  CONSTRAINT "multimodal_claim_accounting_receipt_schema" CHECK ("schema_version"=1)
);

CREATE TABLE "multimodal_transport_event_drafts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "author_id" VARCHAR(191) NOT NULL,
  "trip_id" VARCHAR(36) NOT NULL,
  "waybill_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "state" VARCHAR(32) NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "multimodal_transport_event_drafts_pkey" PRIMARY KEY ("tenant_id","id"),
  CONSTRAINT "multimodal_event_draft_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740990),
  CONSTRAINT "multimodal_event_draft_state" CHECK ("state" IN ('draft','withdrawn','submitted'))
);

CREATE TABLE "multimodal_transport_event_draft_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_transport_event_draft_versions_pkey" PRIMARY KEY ("tenant_id","id","revision"),
  CONSTRAINT "multimodal_event_draft_version_revision" CHECK ("revision" BETWEEN 1 AND 9007199254740990)
);

CREATE TABLE "multimodal_transport_event_draft_receipts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "draft_id" VARCHAR(36) NOT NULL,
  "revision" BIGINT NOT NULL,
  "action" VARCHAR(32) NOT NULL,
  "schema_version" INTEGER NOT NULL,
  "result_json" JSONB NOT NULL,
  CONSTRAINT "multimodal_transport_event_draft_receipts_pkey" PRIMARY KEY ("tenant_id","operation_id"),
  CONSTRAINT "multimodal_event_draft_receipt_action" CHECK ("action" IN ('save','withdraw')),
  CONSTRAINT "multimodal_event_draft_receipt_schema" CHECK ("schema_version"=1)
);

CREATE TABLE "multimodal_carrier_scope_versions" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "connection_id" VARCHAR(36) NOT NULL,
  "target_version" BIGINT NOT NULL,
  "revision" BIGINT NOT NULL,
  "service_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "state" VARCHAR(12) NOT NULL,
  "body" JSONB NOT NULL,
  "body_sha256" TEXT NOT NULL,
  CONSTRAINT "multimodal_carrier_scope_versions_target_version_nonnegative" CHECK ("target_version" >= 0),
  CONSTRAINT "multimodal_carrier_scope_versions_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_carrier_scope_versions_pkey" PRIMARY KEY ("tenant_id","connection_id","target_version","revision"),
  CONSTRAINT "mm_carrier_scope_version_state" CHECK ("state" IN ('confirmed','revoked')),
  CONSTRAINT "mm_carrier_scope_version_numbers" CHECK ("target_version" >= 1 AND "revision" >= 1 AND "revision" <= 9007199254740991)
);

CREATE TABLE "multimodal_carrier_scope_current" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "connection_id" VARCHAR(36) NOT NULL,
  "target_version" BIGINT NOT NULL,
  "revision" BIGINT NOT NULL,
  CONSTRAINT "multimodal_carrier_scope_current_target_version_nonnegative" CHECK ("target_version" >= 0),
  CONSTRAINT "multimodal_carrier_scope_current_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_carrier_scope_current_pkey" PRIMARY KEY ("tenant_id","connection_id","target_version")
);

CREATE TABLE "multimodal_carrier_scope_operations" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "connection_id" VARCHAR(36) NOT NULL,
  "target_version" BIGINT NOT NULL,
  "revision" BIGINT NOT NULL,
  "body" JSONB NOT NULL,
  "body_sha256" TEXT NOT NULL,
  CONSTRAINT "multimodal_carrier_scope_operations_target_version_nonnegative" CHECK ("target_version" >= 0),
  CONSTRAINT "multimodal_carrier_scope_operations_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_carrier_scope_operations_pkey" PRIMARY KEY ("tenant_id","operation_id")
);

CREATE TABLE "multimodal_invoice_split_receipts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "parent_request_id" VARCHAR(36) NOT NULL,
  "parent_revision" BIGINT NOT NULL,
  "schema_version" BIGINT NOT NULL,
  "recorded_at" TIMESTAMP(3) NOT NULL,
  "result_json" JSONB NOT NULL,
  CONSTRAINT "multimodal_invoice_split_receipts_parent_revision_nonnegative" CHECK ("parent_revision" >= 0),
  CONSTRAINT "multimodal_invoice_split_receipts_schema_version_nonnegative" CHECK ("schema_version" >= 0),
  CONSTRAINT "multimodal_invoice_split_receipts_pkey" PRIMARY KEY ("tenant_id","operation_id"),
  CONSTRAINT "mm_invoice_split_revision" CHECK ("parent_revision" >= 1 AND "parent_revision" <= 9007199254740990 AND "schema_version" = 1)
);

CREATE TABLE "multimodal_invoice_split_links" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "parent_request_id" VARCHAR(36) NOT NULL,
  "child_request_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "ordinal" BIGINT NOT NULL,
  CONSTRAINT "multimodal_invoice_split_links_ordinal_nonnegative" CHECK ("ordinal" >= 0),
  CONSTRAINT "multimodal_invoice_split_links_pkey" PRIMARY KEY ("tenant_id","enterprise_id","child_request_id"),
  CONSTRAINT "mm_invoice_split_ordinal" CHECK ("ordinal" >= 1 AND "ordinal" <= 100)
);

CREATE TABLE "multimodal_direct_cost_bases" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "basis_id" VARCHAR(36) NOT NULL,
  "external_reference" VARCHAR(191) NOT NULL,
  "version" BIGINT NOT NULL,
  "replaces_id" VARCHAR(36) NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "confirmed_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_direct_cost_bases_version_nonnegative" CHECK ("version" >= 0),
  CONSTRAINT "multimodal_direct_cost_bases_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_direct_cost_basis_versions" CHECK ("version" BETWEEN 1 AND 9007199254740990)
);

CREATE TABLE "multimodal_direct_cost_basis_receipts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "basis_id" VARCHAR(36) NOT NULL,
  "record_id" VARCHAR(36) NOT NULL,
  "version" BIGINT NOT NULL,
  "schema_version" INTEGER NOT NULL,
  "recorded_at" TIMESTAMP(3) NOT NULL,
  "result_json" JSONB NOT NULL,
  CONSTRAINT "multimodal_direct_cost_basis_receipts_version_nonnegative" CHECK ("version" >= 0),
  CONSTRAINT "multimodal_direct_cost_basis_receipts_schema_versi_88a25667a2eb" CHECK ("schema_version" >= 0),
  CONSTRAINT "multimodal_direct_cost_basis_receipts_pkey" PRIMARY KEY ("tenant_id","operation_id"),
  CONSTRAINT "multimodal_direct_cost_basis_receipt_schema" CHECK ("schema_version"=1)
);

CREATE TABLE "multimodal_carrier_webhook_support_materials" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "creation_operation_id" VARCHAR(36) NOT NULL,
  "support_id" VARCHAR(36) NOT NULL,
  "initial_revision" BIGINT NOT NULL,
  "request_sha256" TEXT NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_carrier_webhook_support_materials_initi_bd8e8192e9f0" CHECK ("initial_revision" >= 0),
  CONSTRAINT "multimodal_carrier_webhook_support_materials_pkey" PRIMARY KEY ("tenant_id","creation_operation_id"),
  CONSTRAINT "multimodal_webhook_support_material_first" CHECK ("initial_revision"=1)
);

CREATE TABLE "multimodal_refund_followups" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "original_refund_id" VARCHAR(36) NOT NULL,
  "successor_refund_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "confirmed_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_refund_followups_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_refund_followup_distinct" CHECK ("original_refund_id"<>"successor_refund_id")
);

CREATE TABLE "multimodal_refund_followup_receipts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "record_id" VARCHAR(36) NOT NULL,
  "original_refund_id" VARCHAR(36) NOT NULL,
  "successor_refund_id" VARCHAR(36) NOT NULL,
  "schema_version" INTEGER NOT NULL,
  "recorded_at" TIMESTAMP(3) NOT NULL,
  "result_json" JSONB NOT NULL,
  CONSTRAINT "multimodal_refund_followup_receipts_schema_version_nonnegative" CHECK ("schema_version" >= 0),
  CONSTRAINT "multimodal_refund_followup_receipts_pkey" PRIMARY KEY ("tenant_id","operation_id"),
  CONSTRAINT "multimodal_refund_followup_receipt_schema" CHECK ("schema_version"=1)
);

CREATE TABLE "multimodal_procurement_receivable_bases" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "mapping_id" VARCHAR(36) NOT NULL,
  "commission_id" VARCHAR(36) NOT NULL,
  "line_id" VARCHAR(80) NOT NULL,
  "accepted_revision" BIGINT NOT NULL,
  "version" BIGINT NOT NULL,
  "replaces_id" VARCHAR(36) NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "confirmed_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_procurement_receivable_bases_accepted_r_e220663927bf" CHECK ("accepted_revision" >= 0),
  CONSTRAINT "multimodal_procurement_receivable_bases_version_nonnegative" CHECK ("version" >= 0),
  CONSTRAINT "multimodal_procurement_receivable_bases_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_procurement_receivable_versions" CHECK ("version" BETWEEN 1 AND 9007199254740990 AND "accepted_revision" BETWEEN 1 AND 9007199254740990)
);

CREATE TABLE "multimodal_procurement_receivable_receipts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "mapping_id" VARCHAR(36) NOT NULL,
  "record_id" VARCHAR(36) NOT NULL,
  "version" BIGINT NOT NULL,
  "schema_version" INTEGER NOT NULL,
  "recorded_at" TIMESTAMP(3) NOT NULL,
  "result_json" JSONB NOT NULL,
  CONSTRAINT "multimodal_procurement_receivable_receipts_version_nonnegative" CHECK ("version" >= 0),
  CONSTRAINT "multimodal_procurement_receivable_receipts_schema__b841d9ae0c1d" CHECK ("schema_version" >= 0),
  CONSTRAINT "multimodal_procurement_receivable_receipts_pkey" PRIMARY KEY ("tenant_id","operation_id"),
  CONSTRAINT "multimodal_procurement_receivable_receipt_schema" CHECK ("schema_version"=1)
);

CREATE TABLE "multimodal_refund_change_approvals" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "movement_id" VARCHAR(36) NOT NULL,
  "allocation_id" VARCHAR(36) NOT NULL,
  "charge_id" VARCHAR(36) NOT NULL,
  "decision_reference" VARCHAR(160) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "approved_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_refund_change_approvals_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id")
);

CREATE TABLE "multimodal_refund_change_approval_receipts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "record_id" VARCHAR(36) NOT NULL,
  "movement_id" VARCHAR(36) NOT NULL,
  "schema_version" INTEGER NOT NULL,
  "recorded_at" TIMESTAMP(3) NOT NULL,
  "result_json" JSONB NOT NULL,
  CONSTRAINT "multimodal_refund_change_approval_receipts_schema__e3dbf8510e25" CHECK ("schema_version" >= 0),
  CONSTRAINT "multimodal_refund_change_approval_receipts_pkey" PRIMARY KEY ("tenant_id","operation_id"),
  CONSTRAINT "multimodal_refund_approval_receipt_schema" CHECK ("schema_version"=1)
);

CREATE TABLE "multimodal_quote_negotiations" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "quote_id" VARCHAR(36) NOT NULL,
  "quote_revision" BIGINT NOT NULL,
  "customer_user_id" VARCHAR(191) NOT NULL,
  "revision" INTEGER NOT NULL,
  "requested_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_quote_negotiations_quote_revision_nonnegative" CHECK ("quote_revision" >= 0),
  CONSTRAINT "multimodal_quote_negotiations_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_quote_negotiations_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_negotiation_revision" CHECK ("revision" IN (1,2))
);

CREATE TABLE "multimodal_quote_negotiation_receipts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "negotiation_id" VARCHAR(36) NOT NULL,
  "revision" INTEGER NOT NULL,
  "recorded_at" TIMESTAMP(3) NOT NULL,
  "result_json" JSONB NOT NULL,
  CONSTRAINT "multimodal_quote_negotiation_receipts_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "multimodal_quote_negotiation_receipts_pkey" PRIMARY KEY ("tenant_id","operation_id"),
  CONSTRAINT "multimodal_negotiation_receipt_version" CHECK ("revision" IN (1,2))
);

CREATE TABLE "multimodal_revenue_stage_approvals" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "charge_id" VARCHAR(36) NOT NULL,
  "performance_id" VARCHAR(36) NOT NULL,
  "decision_reference" VARCHAR(160) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "approved_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "previous_approval_id" VARCHAR(36) NULL,
  CONSTRAINT "multimodal_revenue_stage_approvals_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id")
);

CREATE TABLE "multimodal_revenue_stage_approval_receipts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "record_id" VARCHAR(36) NOT NULL,
  "charge_id" VARCHAR(36) NOT NULL,
  "schema_version" INTEGER NOT NULL,
  "recorded_at" TIMESTAMP(3) NOT NULL,
  "result_json" JSONB NOT NULL,
  CONSTRAINT "multimodal_revenue_stage_approval_receipts_pkey" PRIMARY KEY ("tenant_id","operation_id")
);

CREATE TABLE "multimodal_plan_eta_observations" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "order_id" VARCHAR(36) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_plan_eta_observations_pkey" PRIMARY KEY ("tenant_id","id")
);

CREATE TABLE "multimodal_plan_eta_receipts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "eta_id" VARCHAR(36) NOT NULL,
  "revision" INTEGER NOT NULL,
  "schema_version" INTEGER NOT NULL,
  "result_json" JSONB NOT NULL,
  CONSTRAINT "multimodal_plan_eta_receipts_pkey" PRIMARY KEY ("tenant_id","operation_id"),
  CONSTRAINT "multimodal_plan_eta_receipt_revision" CHECK ("revision"=1 AND "schema_version"=1)
);

CREATE TABLE "multimodal_additional_charge_bases" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "id" VARCHAR(36) NOT NULL,
  "basis_id" VARCHAR(36) NOT NULL,
  "source_kind" VARCHAR(16) NOT NULL,
  "source_id" VARCHAR(36) NOT NULL,
  "source_line_id" VARCHAR(80) NOT NULL,
  "business_kind" VARCHAR(16) NOT NULL,
  "business_id" VARCHAR(36) NOT NULL,
  "version" BIGINT NOT NULL,
  "replaces_id" VARCHAR(36) NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "confirmed_at" TIMESTAMP(3) NOT NULL,
  "body" JSONB NOT NULL,
  CONSTRAINT "multimodal_additional_charge_bases_version_nonnegative" CHECK ("version" >= 0),
  CONSTRAINT "multimodal_additional_charge_bases_pkey" PRIMARY KEY ("tenant_id","enterprise_id","id"),
  CONSTRAINT "multimodal_additional_charge_versions" CHECK ("version" BETWEEN 1 AND 9007199254740990)
);

CREATE TABLE "multimodal_additional_charge_receipts" (
  "tenant_id" VARCHAR(191) NOT NULL,
  "enterprise_id" VARCHAR(36) NOT NULL,
  "operation_id" VARCHAR(36) NOT NULL,
  "basis_id" VARCHAR(36) NOT NULL,
  "record_id" VARCHAR(36) NOT NULL,
  "version" BIGINT NOT NULL,
  "schema_version" INTEGER NOT NULL,
  "recorded_at" TIMESTAMP(3) NOT NULL,
  "result_json" JSONB NOT NULL,
  CONSTRAINT "multimodal_additional_charge_receipts_version_nonnegative" CHECK ("version" >= 0),
  CONSTRAINT "multimodal_additional_charge_receipts_schema_versi_f20694ee32a3" CHECK ("schema_version" >= 0),
  CONSTRAINT "multimodal_additional_charge_receipts_pkey" PRIMARY KEY ("tenant_id","operation_id"),
  CONSTRAINT "multimodal_additional_charge_receipt_schema" CHECK ("schema_version"=1)
);

CREATE UNIQUE INDEX "multimodal_enterprise_credit" ON "multimodal_enterprises" ("tenant_id", "credit_code");

CREATE INDEX "multimodal_enterprise_creator" ON "multimodal_enterprises" ("tenant_id", "created_by", "created_at", "id");

CREATE INDEX "multimodal_operation_enterprise" ON "multimodal_operations" ("tenant_id", "enterprise_id");

CREATE INDEX "multimodal_party_search" ON "multimodal_parties" ("tenant_id","enterprise_id","kind","state");

CREATE INDEX "multimodal_qualification_subject" ON "multimodal_qualifications" ("tenant_id","enterprise_id","party_id");

CREATE INDEX "multimodal_account_subject" ON "multimodal_settlement_accounts" ("tenant_id","enterprise_id","party_id");

CREATE UNIQUE INDEX "multimodal_transport_identity" ON "multimodal_transport_records" ("tenant_id","resource_type","registry","live_identifier");

CREATE INDEX "multimodal_transport_enterprise" ON "multimodal_transport_records" ("tenant_id","enterprise_id","kind","state");

CREATE INDEX "multimodal_transport_version_page" ON "multimodal_transport_versions" ("tenant_id","kind","state","updated_at","id");

CREATE INDEX "multimodal_transport_version_time" ON "multimodal_transport_versions" ("tenant_id","kind","starts_at","ends_at");

CREATE INDEX "multimodal_transport_version_enterprise_idx" ON "multimodal_transport_versions" ("tenant_id","enterprise_id");

CREATE INDEX "multimodal_transport_target" ON "multimodal_transport_references" ("tenant_id","target_id","target_revision");

CREATE UNIQUE INDEX "multimodal_charge_code" ON "multimodal_charge_definitions" ("tenant_id","enterprise_id","code");

CREATE INDEX "multimodal_charge_search" ON "multimodal_charge_definitions" ("tenant_id","enterprise_id","state","category");

CREATE UNIQUE INDEX "multimodal_tax_version" ON "multimodal_tax_profiles" ("tenant_id","enterprise_id","code","version");

CREATE INDEX "multimodal_tax_search" ON "multimodal_tax_profiles" ("tenant_id","enterprise_id","state");

CREATE UNIQUE INDEX "multimodal_pricing_version" ON "multimodal_pricing_rules" ("tenant_id","enterprise_id","code","version");

CREATE INDEX "multimodal_pricing_search" ON "multimodal_pricing_rules" ("tenant_id","enterprise_id","direction","state");

CREATE INDEX "multimodal_pricing_charge_idx" ON "multimodal_pricing_rules" ("tenant_id","enterprise_id","charge_definition_id");

CREATE INDEX "multimodal_pricing_tax_idx" ON "multimodal_pricing_rules" ("tenant_id","enterprise_id","tax_profile_id");

CREATE UNIQUE INDEX "multimodal_safety_equipment_identity" ON "multimodal_safety_records" ("tenant_id","registry","live_identifier");

CREATE INDEX "multimodal_safety_owner" ON "multimodal_safety_records" ("tenant_id","enterprise_id","kind","state");

CREATE INDEX "multimodal_safety_target" ON "multimodal_safety_records" ("tenant_id","target_id","kind");

CREATE INDEX "multimodal_safety_version_owner_idx" ON "multimodal_safety_versions" ("tenant_id","enterprise_id");

CREATE UNIQUE INDEX "multimodal_safety_transport_ref" ON "multimodal_safety_references" ("tenant_id","source_id","source_revision","transport_id","transport_revision");

CREATE UNIQUE INDEX "multimodal_safety_self_ref" ON "multimodal_safety_references" ("tenant_id","source_id","source_revision","safety_id","safety_revision");

CREATE INDEX "multimodal_safety_transport_target" ON "multimodal_safety_references" ("tenant_id","transport_id","transport_revision");

CREATE INDEX "multimodal_safety_self_target" ON "multimodal_safety_references" ("tenant_id","safety_id","safety_revision");

CREATE INDEX "multimodal_support_requester" ON "multimodal_support_cases" ("tenant_id","requester_user_id","requester_audience","updated_at");

CREATE INDEX "multimodal_support_enterprise" ON "multimodal_support_cases" ("tenant_id","enterprise_id","state","updated_at");

CREATE INDEX "support_pending_enterprise" ON "multimodal_support_cases" ("tenant_id","pending_enterprise_id","updated_at");

CREATE INDEX "support_pending_assignee" ON "multimodal_support_cases" ("tenant_id","pending_assignee_user_id","updated_at");

CREATE UNIQUE INDEX "multimodal_support_entry_revision" ON "multimodal_support_entries" ("tenant_id","case_id","revision");

CREATE UNIQUE INDEX "multimodal_message_delivery" ON "multimodal_message_recipients" ("tenant_id","event_id","user_id","audience");

CREATE INDEX "multimodal_message_inbox" ON "multimodal_message_recipients" ("tenant_id","user_id","audience","received_at","id");

CREATE UNIQUE INDEX "multimodal_benefit_rule_version" ON "multimodal_benefit_rules" ("tenant_id","enterprise_id","code","version");

CREATE UNIQUE INDEX "multimodal_coupon_source" ON "multimodal_coupon_issues" ("tenant_id","enterprise_id","source","source_id");

CREATE INDEX "multimodal_coupon_budget" ON "multimodal_coupon_issues" ("tenant_id","enterprise_id","rule_code","state","valid_until");

CREATE INDEX "multimodal_coupon_customer" ON "multimodal_coupon_issues" ("tenant_id","enterprise_id","customer_id","recipient_id");

CREATE INDEX "multimodal_coupon_rule_idx" ON "multimodal_coupon_issues" ("tenant_id","enterprise_id","rule_id");

CREATE INDEX "multimodal_coupon_reservation_idx" ON "multimodal_coupon_issues" ("tenant_id","enterprise_id","reservation_id");

CREATE UNIQUE INDEX "multimodal_benefit_quote" ON "multimodal_benefit_reservations" ("tenant_id","enterprise_id","quote_id");

CREATE INDEX "multimodal_benefit_reservation_party_idx" ON "multimodal_benefit_reservations" ("tenant_id","enterprise_id","customer_id");

CREATE UNIQUE INDEX "multimodal_benefit_return_source" ON "multimodal_benefit_returns" ("tenant_id","enterprise_id","reservation_id","source_id");

CREATE UNIQUE INDEX "multimodal_points_suggestion" ON "multimodal_points_grants" ("tenant_id","enterprise_id","suggestion_id");

CREATE INDEX "multimodal_points_customer" ON "multimodal_points_grants" ("tenant_id","enterprise_id","customer_id","user_id");

CREATE INDEX "multimodal_points_rule_budget" ON "multimodal_points_grants" ("tenant_id","enterprise_id","rule_code");

CREATE INDEX "multimodal_points_rule_idx" ON "multimodal_points_grants" ("tenant_id","enterprise_id","rule_id");

CREATE UNIQUE INDEX "multimodal_points_action" ON "multimodal_points_ledger" ("tenant_id","enterprise_id","grant_id","operation_id","kind");

CREATE INDEX "multimodal_points_ledger_customer" ON "multimodal_points_ledger" ("tenant_id","enterprise_id","customer_id","user_id","created_at");

CREATE UNIQUE INDEX "multimodal_suggestion_reward_action" ON "multimodal_suggestion_rewards" ("tenant_id","enterprise_id","suggestion_id","kind");

CREATE INDEX "multimodal_suggestion_reward_rule_idx" ON "multimodal_suggestion_rewards" ("tenant_id","enterprise_id","rule_id");

CREATE INDEX "multimodal_suggestion_reward_party_idx" ON "multimodal_suggestion_rewards" ("tenant_id","enterprise_id","customer_id");

CREATE UNIQUE INDEX "multimodal_order_kind" ON "multimodal_order_records" ("tenant_id","id","kind");

CREATE UNIQUE INDEX "multimodal_inquiry_enterprise" ON "multimodal_order_records" ("tenant_id","enterprise_id","inquiry_key");

CREATE UNIQUE INDEX "multimodal_received_order" ON "multimodal_order_records" ("tenant_id","enterprise_id","received_share_id");

CREATE UNIQUE INDEX "multimodal_share_acceptance" ON "multimodal_order_records" ("tenant_id","accepted_share_id");

CREATE UNIQUE INDEX "multimodal_quote_version" ON "multimodal_order_records" ("tenant_id","quote_inquiry_id","quote_version");

CREATE UNIQUE INDEX "multimodal_recurring_batch" ON "multimodal_order_records" ("tenant_id","template_id","template_batch");

CREATE INDEX "multimodal_orders_customer" ON "multimodal_order_records" ("tenant_id","requester_user_id","kind","state");

CREATE INDEX "multimodal_orders_enterprise" ON "multimodal_order_records" ("tenant_id","enterprise_id","kind","state");

CREATE INDEX "multimodal_orders_demand" ON "multimodal_order_records" ("tenant_id","demand_id","kind");

CREATE INDEX "multimodal_orders_share" ON "multimodal_order_records" ("tenant_id","share_id","kind");

CREATE INDEX "multimodal_orders_delivery" ON "multimodal_order_records" ("tenant_id","order_id","kind");

CREATE INDEX "multimodal_order_customer_fk_idx" ON "multimodal_order_records" ("tenant_id","enterprise_id","customer_id");

CREATE INDEX "multimodal_order_version_record_fk_idx" ON "multimodal_order_versions" ("tenant_id","id","kind");

CREATE INDEX "multimodal_order_ref_target" ON "multimodal_order_references" ("tenant_id","target_id","target_revision");

CREATE UNIQUE INDEX "multimodal_plan_kind" ON "multimodal_plan_records" ("tenant_id","id","kind");

CREATE UNIQUE INDEX "multimodal_plan_version" ON "multimodal_plan_records" ("tenant_id","order_id","plan_version");

CREATE UNIQUE INDEX "multimodal_plan_confirmed" ON "multimodal_plan_records" ("tenant_id","active_plan_order");

CREATE UNIQUE INDEX "multimodal_plan_draft" ON "multimodal_plan_records" ("tenant_id","draft_plan_order");

CREATE UNIQUE INDEX "multimodal_commission_successor" ON "multimodal_plan_records" ("tenant_id","commission_predecessor");

CREATE UNIQUE INDEX "multimodal_cargo_receipt_source" ON "multimodal_plan_records" ("tenant_id","enterprise_id","receipt_source_key");

CREATE INDEX "multimodal_plan_enterprise" ON "multimodal_plan_records" ("tenant_id","enterprise_id","kind","state");

CREATE INDEX "multimodal_plan_order" ON "multimodal_plan_records" ("tenant_id","order_id","kind");

CREATE INDEX "multimodal_commission_supplier" ON "multimodal_plan_records" ("tenant_id","supplier_enterprise_id","kind","state");

CREATE UNIQUE INDEX "multimodal_project_plan_version" ON "multimodal_plan_records" ("tenant_id","project_id","plan_version");

CREATE UNIQUE INDEX "multimodal_project_plan_confirmed" ON "multimodal_plan_records" ("tenant_id","active_plan_project");

CREATE UNIQUE INDEX "multimodal_project_plan_draft" ON "multimodal_plan_records" ("tenant_id","draft_plan_project");

CREATE UNIQUE INDEX "multimodal_project_cargo_receipt" ON "multimodal_plan_records" ("tenant_id","project_id","receipt_source_key");

CREATE INDEX "multimodal_plan_project" ON "multimodal_plan_records" ("tenant_id","project_id","kind");

CREATE UNIQUE INDEX "multimodal_reverse_plan_version" ON "multimodal_plan_records" ("tenant_id","reverse_pickup_id","reverse_plan_version");

CREATE UNIQUE INDEX "multimodal_reverse_plan_confirmed" ON "multimodal_plan_records" ("tenant_id","active_reverse_pickup");

CREATE UNIQUE INDEX "multimodal_reverse_plan_pending" ON "multimodal_plan_records" ("tenant_id","draft_reverse_pickup");

CREATE INDEX "multimodal_plan_order_fk_idx" ON "multimodal_plan_records" ("tenant_id","order_id","order_kind");

CREATE INDEX "multimodal_reverse_plan_pickup_fk_idx" ON "multimodal_plan_records" ("tenant_id","reverse_pickup_id","reverse_pickup_kind");

CREATE INDEX "multimodal_plan_history_fk_idx" ON "multimodal_plan_versions" ("tenant_id","id","kind");

CREATE UNIQUE INDEX "multimodal_waybill_kind" ON "multimodal_waybill_records" ("tenant_id","id","kind");

CREATE UNIQUE INDEX "multimodal_waybill_number" ON "multimodal_waybill_records" ("tenant_id","operator_enterprise_id","kind","live_number");

CREATE UNIQUE INDEX "multimodal_carrier_document_unique" ON "multimodal_waybill_records" ("tenant_id","operator_enterprise_id","document_identity");

CREATE INDEX "multimodal_waybill_order" ON "multimodal_waybill_records" ("tenant_id","order_id","kind","state");

CREATE INDEX "multimodal_waybill_trip" ON "multimodal_waybill_records" ("tenant_id","trip_id","kind","state");

CREATE INDEX "multimodal_waybill_commission" ON "multimodal_waybill_records" ("tenant_id","commission_id","kind");

CREATE INDEX "multimodal_capacity_target" ON "multimodal_waybill_records" ("tenant_id","target_id","state");

CREATE INDEX "multimodal_waybill_operator" ON "multimodal_waybill_records" ("tenant_id","operator_enterprise_id","kind","state");

CREATE INDEX "multimodal_booking_requester" ON "multimodal_waybill_records" ("tenant_id","requester_user_id","kind","state");

CREATE INDEX "multimodal_booking_capacity" ON "multimodal_waybill_records" ("tenant_id","booking_id","kind","state");

CREATE INDEX "multimodal_carrier_number" ON "multimodal_waybill_records" ("tenant_id","document_number");

CREATE INDEX "multimodal_waybill_project" ON "multimodal_waybill_records" ("tenant_id","project_id","kind","state");

CREATE INDEX "multimodal_waybill_enterprise_fk_idx" ON "multimodal_waybill_records" ("tenant_id","enterprise_id");

CREATE INDEX "multimodal_waybill_plan_fk_idx" ON "multimodal_waybill_records" ("tenant_id","plan_id");

CREATE INDEX "multimodal_capacity_waybill_fk_idx" ON "multimodal_waybill_records" ("tenant_id","waybill_id");

CREATE INDEX "multimodal_waybill_history_fk_idx" ON "multimodal_waybill_versions" ("tenant_id","id","kind");

CREATE UNIQUE INDEX "multimodal_charge_source" ON "multimodal_charges" ("tenant_id","enterprise_id","source_kind","source_id","source_line");

CREATE UNIQUE INDEX "multimodal_charge_trade_book" ON "multimodal_charges" ("tenant_id","enterprise_id","trade_id");

CREATE INDEX "multimodal_charge_business" ON "multimodal_charges" ("tenant_id","enterprise_id","business_kind","business_id");

CREATE INDEX "multimodal_charge_counterparty" ON "multimodal_charges" ("tenant_id","enterprise_id","counterparty_id","direction","due_at");

CREATE INDEX "multimodal_charge_trade_idx" ON "multimodal_charges" ("tenant_id","confirmed_trade_id");

CREATE UNIQUE INDEX "multimodal_charge_adjustment_source" ON "multimodal_charge_adjustments" ("tenant_id","enterprise_id","charge_id","source_id");

CREATE INDEX "multimodal_revenue_charge" ON "multimodal_revenue_recognitions" ("tenant_id","enterprise_id","charge_id","performance_id");

CREATE INDEX "multimodal_revenue_period" ON "multimodal_revenue_recognitions" ("tenant_id","enterprise_id","recognized_at");

CREATE INDEX "multimodal_revenue_original_idx" ON "multimodal_revenue_recognitions" ("tenant_id","enterprise_id","original_id");

CREATE UNIQUE INDEX "multimodal_money_bank_reference" ON "multimodal_money_movements" ("tenant_id","enterprise_id","account_id","kind","bank_reference");

CREATE INDEX "multimodal_money_counterparty" ON "multimodal_money_movements" ("tenant_id","enterprise_id","counterparty_id","kind");

CREATE INDEX "multimodal_money_business" ON "multimodal_money_movements" ("tenant_id","enterprise_id","business_kind","business_id");

CREATE UNIQUE INDEX "multimodal_refund_result" ON "multimodal_refunds" ("tenant_id","enterprise_id","account_id","result_reference");

CREATE INDEX "multimodal_refund_movement" ON "multimodal_refunds" ("tenant_id","enterprise_id","movement_id","state");

CREATE INDEX "multimodal_refund_source" ON "multimodal_refunds" ("tenant_id","enterprise_id","source_id");

CREATE UNIQUE INDEX "multimodal_refund_allocation_once" ON "multimodal_settlement_allocations" ("tenant_id","enterprise_id","refund_id","original_id");

CREATE INDEX "multimodal_allocation_movement" ON "multimodal_settlement_allocations" ("tenant_id","enterprise_id","movement_id");

CREATE INDEX "multimodal_allocation_charge" ON "multimodal_settlement_allocations" ("tenant_id","enterprise_id","charge_id");

CREATE INDEX "multimodal_allocation_original_ref_idx" ON "multimodal_settlement_allocations" ("tenant_id","enterprise_id","original_id");

CREATE INDEX "multimodal_statement_party" ON "multimodal_statements" ("tenant_id","enterprise_id","counterparty_id","direction");

CREATE INDEX "multimodal_statement_replaces_idx" ON "multimodal_statements" ("tenant_id","enterprise_id","replaces_id");

CREATE INDEX "multimodal_statement_item_charge" ON "multimodal_statement_items" ("tenant_id","enterprise_id","charge_id");

CREATE UNIQUE INDEX "multimodal_direct_cost_source" ON "multimodal_cost_allocations" ("tenant_id","enterprise_id","source_id");

CREATE UNIQUE INDEX "multimodal_direct_cost_replacement" ON "multimodal_cost_allocations" ("tenant_id","enterprise_id","replaces_id");

CREATE INDEX "multimodal_cost_item_business" ON "multimodal_cost_items" ("tenant_id","enterprise_id","business_kind","business_id");

CREATE UNIQUE INDEX "multimodal_closeout_version" ON "multimodal_closeouts" ("tenant_id","enterprise_id","business_kind","business_id","version");

CREATE UNIQUE INDEX "multimodal_reconciliation_replacement" ON "multimodal_reconciliation_drafts" ("tenant_id","enterprise_id","replaces_id");

CREATE INDEX "multimodal_reconciliation_movement" ON "multimodal_reconciliation_drafts" ("tenant_id","enterprise_id","movement_id");

CREATE INDEX "multimodal_reconciliation_statement_ref_idx" ON "multimodal_reconciliation_drafts" ("tenant_id","enterprise_id","statement_id");

CREATE INDEX "multimodal_reconciliation_business" ON "multimodal_reconciliation_candidates" ("tenant_id","enterprise_id","business_id");

CREATE INDEX "multimodal_reconciliation_candidate_charge_idx" ON "multimodal_reconciliation_candidates" ("tenant_id","enterprise_id","charge_id");

CREATE UNIQUE INDEX "multimodal_invoice_identity" ON "multimodal_invoice_documents" ("tenant_id","identity_key");

CREATE INDEX "multimodal_invoice_original_document" ON "multimodal_invoice_document_lines" ("tenant_id","original_document_id","colour");

CREATE UNIQUE INDEX "multimodal_invoice_external_operation" ON "multimodal_invoice_requests" ("tenant_id","external_operation_id");

CREATE INDEX "multimodal_invoice_request_party" ON "multimodal_invoice_requests" ("tenant_id","enterprise_id","counterparty_id","state");

CREATE INDEX "multimodal_invoice_request_document_idx" ON "multimodal_invoice_requests" ("tenant_id","document_id");

CREATE INDEX "multimodal_invoice_request_charge" ON "multimodal_invoice_request_lines" ("tenant_id","enterprise_id","charge_id");

CREATE INDEX "multimodal_invoice_request_original" ON "multimodal_invoice_request_lines" ("tenant_id","enterprise_id","original_allocation_id");

CREATE INDEX "multimodal_invoice_request_raw_original" ON "multimodal_invoice_request_lines" ("tenant_id","enterprise_id","original_document_id");

CREATE INDEX "multimodal_invoice_request_raw_ref_idx" ON "multimodal_invoice_request_lines" ("tenant_id","original_document_id");

CREATE UNIQUE INDEX "multimodal_invoice_one_book" ON "multimodal_invoice_books" ("tenant_id","enterprise_id","document_id");

CREATE UNIQUE INDEX "multimodal_invoice_request_result" ON "multimodal_invoice_books" ("tenant_id","enterprise_id","request_id");

CREATE INDEX "multimodal_invoice_book_party" ON "multimodal_invoice_books" ("tenant_id","enterprise_id","counterparty_id","direction");

CREATE INDEX "multimodal_invoice_book_document_idx" ON "multimodal_invoice_books" ("tenant_id","document_id");

CREATE INDEX "multimodal_invoice_active_transcription_idx" ON "multimodal_invoice_books" ("tenant_id","enterprise_id","active_transcription_id");

CREATE INDEX "multimodal_invoice_active_match_idx" ON "multimodal_invoice_books" ("tenant_id","enterprise_id","active_match_id");

CREATE INDEX "multimodal_invoice_affected_charge" ON "multimodal_invoice_book_charges" ("tenant_id","enterprise_id","charge_id");

CREATE INDEX "multimodal_invoice_match_book" ON "multimodal_invoice_matches" ("tenant_id","enterprise_id","book_id");

CREATE INDEX "multimodal_invoice_match_original_idx" ON "multimodal_invoice_matches" ("tenant_id","enterprise_id","replaces_match_id");

CREATE INDEX "multimodal_invoice_allocation_charge" ON "multimodal_invoice_allocations" ("tenant_id","enterprise_id","charge_id");

CREATE INDEX "multimodal_invoice_allocation_original" ON "multimodal_invoice_allocations" ("tenant_id","enterprise_id","original_allocation_id");

CREATE INDEX "multimodal_invoice_allocation_match_idx" ON "multimodal_invoice_allocations" ("tenant_id","enterprise_id","match_id");

CREATE UNIQUE INDEX "multimodal_invoice_event_source" ON "multimodal_invoice_events" ("tenant_id","enterprise_id","book_id","kind","external_reference");

CREATE INDEX "multimodal_invoice_document_event" ON "multimodal_invoice_events" ("tenant_id","document_id","kind","outcome");

CREATE UNIQUE INDEX "multimodal_invoice_red_correction" ON "multimodal_invoice_corrections" ("tenant_id","enterprise_id","red_book_id");

CREATE INDEX "multimodal_invoice_blue_corrections" ON "multimodal_invoice_corrections" ("tenant_id","enterprise_id","blue_book_id");

CREATE INDEX "multimodal_invoice_correction_original_idx" ON "multimodal_invoice_corrections" ("tenant_id","blue_document_id");

CREATE INDEX "multimodal_invoice_correction_document_idx" ON "multimodal_invoice_corrections" ("tenant_id","red_document_id");

CREATE UNIQUE INDEX "multimodal_invoice_observation_key" ON "multimodal_invoice_observations" ("tenant_id","enterprise_id","observation_key");

CREATE INDEX "multimodal_invoice_observation_document" ON "multimodal_invoice_observations" ("tenant_id","enterprise_id","document_id");

CREATE INDEX "multimodal_invoice_observation_request" ON "multimodal_invoice_observations" ("tenant_id","enterprise_id","request_id");

CREATE INDEX "multimodal_invoice_observation_document_ref_idx" ON "multimodal_invoice_observations" ("tenant_id","document_id");

CREATE INDEX "multimodal_invoice_observation_party_idx" ON "multimodal_invoice_observations" ("tenant_id","enterprise_id","counterparty_id");

CREATE INDEX "multimodal_invoice_observation_charge" ON "multimodal_invoice_observation_charges" ("tenant_id","enterprise_id","charge_id");

CREATE UNIQUE INDEX "multimodal_invoice_transcription_version" ON "multimodal_invoice_transcriptions" ("tenant_id","enterprise_id","book_id","version");

CREATE UNIQUE INDEX "multimodal_invoice_transcription_observation" ON "multimodal_invoice_transcriptions" ("tenant_id","enterprise_id","observation_id");

CREATE INDEX "multimodal_invoice_transcription_document_idx" ON "multimodal_invoice_transcriptions" ("tenant_id","document_id");

CREATE INDEX "multimodal_invoice_transcription_previous_idx" ON "multimodal_invoice_transcriptions" ("tenant_id","enterprise_id","previous_id");

CREATE INDEX "multimodal_period_window" ON "multimodal_period_financials" ("tenant_id","enterprise_id","state","from_at","until_at");

CREATE INDEX "multimodal_period_replacement_idx" ON "multimodal_period_financials" ("tenant_id","enterprise_id","replaces_id");

CREATE INDEX "multimodal_report_cutoff" ON "multimodal_report_snapshots" ("tenant_id","enterprise_id","kind","cutoff_at");

CREATE INDEX "multimodal_supervision_source" ON "multimodal_supervision_notes" ("tenant_id","enterprise_id","reference_kind","reference_id");

CREATE INDEX "multimodal_supervision_original_idx" ON "multimodal_supervision_notes" ("tenant_id","enterprise_id","previous_id");

CREATE INDEX "multimodal_supervision_cases_state" ON "multimodal_supervision_cases" ("tenant_id","enterprise_id","state","created_at");

CREATE UNIQUE INDEX "multimodal_supervision_case_step" ON "multimodal_supervision_case_events" ("tenant_id","enterprise_id","case_id","case_revision");

CREATE UNIQUE INDEX "multimodal_performance_policy_chain" ON "multimodal_performance_policies" ("tenant_id","enterprise_id","predecessor_key");

CREATE INDEX "multimodal_performance_policy_original_idx" ON "multimodal_performance_policies" ("tenant_id","enterprise_id","replaces_id");

CREATE UNIQUE INDEX "multimodal_performance_review_once" ON "multimodal_performance_reviews" ("tenant_id","enterprise_id","decision_key");

CREATE INDEX "multimodal_performance_review_report_idx" ON "multimodal_performance_reviews" ("tenant_id","enterprise_id","report_id");

CREATE INDEX "multimodal_performance_review_original_idx" ON "multimodal_performance_reviews" ("tenant_id","enterprise_id","replaces_id");

CREATE UNIQUE INDEX "multimodal_handover_kind" ON "multimodal_handover_records" ("tenant_id","id","kind");

CREATE INDEX "multimodal_handover_order" ON "multimodal_handover_records" ("tenant_id","order_id","kind","state");

CREATE INDEX "multimodal_handover_sender" ON "multimodal_handover_records" ("tenant_id","operator_enterprise_id","kind","state");

CREATE INDEX "multimodal_handover_receiver" ON "multimodal_handover_records" ("tenant_id","receiver_enterprise_id","kind","state");

CREATE INDEX "multimodal_handover_waybill" ON "multimodal_handover_records" ("tenant_id","waybill_id","state");

CREATE INDEX "multimodal_quality_position" ON "multimodal_handover_records" ("tenant_id","position_id","state");

CREATE INDEX "multimodal_station_tasks" ON "multimodal_handover_records" ("tenant_id","station_id","kind","state");

CREATE INDEX "multimodal_handover_project" ON "multimodal_handover_records" ("tenant_id","project_id","kind","state");

CREATE INDEX "multimodal_handover_receiver_order" ON "multimodal_handover_records" ("tenant_id","receiver_order_id","kind","state");

CREATE INDEX "multimodal_handover_direct_target" ON "multimodal_handover_records" ("tenant_id", "direct_waybill_id", "direct_waybill_revision");

CREATE INDEX "multimodal_handover_owner_fk_idx" ON "multimodal_handover_records" ("tenant_id","enterprise_id");

CREATE INDEX "multimodal_stay_relation_fk_idx" ON "multimodal_handover_records" ("tenant_id","stay_id");

CREATE INDEX "multimodal_handover_history_fk_idx" ON "multimodal_handover_versions" ("tenant_id","id","kind");

CREATE UNIQUE INDEX "multimodal_invoice_verified_version" ON "multimodal_invoice_verified_bases" ("tenant_id","enterprise_id","charge_id","version");

CREATE INDEX "multimodal_invoice_verified_previous_idx" ON "multimodal_invoice_verified_bases" ("tenant_id","enterprise_id","replaces_id");

CREATE UNIQUE INDEX "multimodal_container_kind" ON "multimodal_container_records" ("tenant_id","id","kind");

CREATE UNIQUE INDEX "multimodal_container_identity" ON "multimodal_container_records" ("tenant_id","registry","identifier");

CREATE UNIQUE INDEX "multimodal_tracking_identity" ON "multimodal_container_records" ("tenant_id","target_kind","target_id","provider_key","original_event_id");

CREATE INDEX "multimodal_container_owner" ON "multimodal_container_records" ("tenant_id","enterprise_id","kind","state");

CREATE INDEX "multimodal_container_operator" ON "multimodal_container_records" ("tenant_id","operator_enterprise_id","kind","state");

CREATE INDEX "multimodal_container_grants" ON "multimodal_container_records" ("tenant_id","receiver_enterprise_id","kind","state");

CREATE INDEX "multimodal_container_unpacker" ON "multimodal_container_records" ("tenant_id","unpacking_enterprise_id","kind");

CREATE INDEX "multimodal_container_binding" ON "multimodal_container_records" ("tenant_id","container_id","kind","state");

CREATE INDEX "multimodal_container_order" ON "multimodal_container_records" ("tenant_id","order_id","kind");

CREATE INDEX "multimodal_tracking_resource_fk_idx" ON "multimodal_container_records" ("tenant_id","resource_id");

CREATE INDEX "multimodal_tracking_trip_fk_idx" ON "multimodal_container_records" ("tenant_id","trip_id");

CREATE INDEX "multimodal_container_history_fk_idx" ON "multimodal_container_versions" ("tenant_id","id","kind");

CREATE INDEX "address_list" ON "multimodal_addresses" ("tenant_id","book_id","purpose","state","updated_at");

CREATE UNIQUE INDEX "uq_portal_preference" ON "multimodal_portal_records" ("tenant_id","preference_user");

CREATE INDEX "ix_portal_kind" ON "multimodal_portal_records" ("tenant_id","kind","state");

CREATE INDEX "ix_portal_owner" ON "multimodal_portal_versions" ("tenant_id","kind","owner_id");

CREATE INDEX "ix_portal_category" ON "multimodal_portal_versions" ("tenant_id","category_id","content_kind");

CREATE INDEX "ix_portal_popular" ON "multimodal_portal_reads" ("tenant_id","content_id","read_at");

CREATE INDEX "notification_scope" ON "multimodal_notification_drafts" ("tenant_id","enterprise_id","state","updated_at");

CREATE INDEX "report_subscription_owner" ON "multimodal_report_subscriptions" ("tenant_id","user_id","audience","updated_at");

CREATE INDEX "multimodal_report_subscription_enterprise_idx" ON "multimodal_report_subscriptions" ("tenant_id","enterprise_id");

CREATE INDEX "multimodal_payment_project" ON "multimodal_payment_orders" ("tenant_id","project_id");

CREATE UNIQUE INDEX "multimodal_payment_item_receipt" ON "multimodal_payment_items" ("tenant_id","seller_enterprise_id","receipt_movement_id");

CREATE INDEX "multimodal_payment_item_seller" ON "multimodal_payment_items" ("tenant_id","seller_enterprise_id","id");

CREATE UNIQUE INDEX "multimodal_payment_item_identity" ON "multimodal_payment_items" ("tenant_id","id");

CREATE INDEX "multimodal_payment_item_customer_business" ON "multimodal_payment_items" ("tenant_id","seller_enterprise_id","customer_id","business_id");

CREATE INDEX "multimodal_payment_debt_scope" ON "multimodal_payment_debts" ("tenant_id","seller_enterprise_id","business_id","charge_key");

CREATE UNIQUE INDEX "multimodal_payment_observation_source" ON "multimodal_payment_observations" ("tenant_id","source_key");

CREATE INDEX "multimodal_payment_observation_order_idx" ON "multimodal_payment_observations" ("tenant_id","enterprise_id","order_id");

CREATE INDEX "multimodal_payment_plan_source" ON "multimodal_payment_allocation_plans" ("tenant_id","enterprise_id","source_movement_id");

CREATE UNIQUE INDEX "multimodal_payment_allocation_payout" ON "multimodal_payment_allocation_items" ("tenant_id","enterprise_id","payment_movement_id");

CREATE INDEX "multimodal_payment_allocation_charge" ON "multimodal_payment_allocation_debts" ("tenant_id","enterprise_id","charge_id");

CREATE UNIQUE INDEX "multimodal_payment_reversal_refund" ON "multimodal_payment_allocation_reversals" ("tenant_id","enterprise_id","refund_id");

CREATE INDEX "multimodal_payment_reversal_plan_idx" ON "multimodal_payment_allocation_reversals" ("tenant_id","enterprise_id","plan_id");

CREATE INDEX "support_reply_draft_case" ON "multimodal_support_reply_drafts" ("tenant_id","case_id","updated_at");

CREATE INDEX "multimodal_operations_case_draft_queue" ON "multimodal_operations_case_drafts" ("tenant_id","enterprise_id","state","updated_at");

CREATE UNIQUE INDEX "multimodal_project_source" ON "multimodal_transport_projects" ("tenant_id","source_share_id");

CREATE INDEX "multimodal_project_customer" ON "multimodal_transport_projects" ("tenant_id","requester_user_id","state");

CREATE INDEX "multimodal_project_demand_fk_idx" ON "multimodal_transport_projects" ("tenant_id","demand_id");

CREATE UNIQUE INDEX "multimodal_merchant_owner_enterprise" ON "multimodal_payment_merchant_owners" ("tenant_id","provider","merchant_id","enterprise_id");

CREATE INDEX "multimodal_merchant_owner_ref_idx" ON "multimodal_payment_merchant_owners" ("tenant_id","enterprise_id");

CREATE UNIQUE INDEX "multimodal_merchant_binding_identity" ON "multimodal_payment_merchant_bindings" ("tenant_id","id","enterprise_id");

CREATE INDEX "multimodal_enterprise_bindings" ON "multimodal_payment_merchant_bindings" ("tenant_id","enterprise_id","id");

CREATE INDEX "multimodal_config_bindings" ON "multimodal_payment_merchant_bindings" ("tenant_id","configuration_id","id");

CREATE INDEX "multimodal_merchant_binding_owner_idx" ON "multimodal_payment_merchant_bindings" ("tenant_id","provider","merchant_id","enterprise_id");

CREATE INDEX "multimodal_merchant_version_ref_idx" ON "multimodal_payment_merchant_versions" ("tenant_id","id","enterprise_id");

CREATE UNIQUE INDEX "multimodal_provider_event" ON "multimodal_payment_evidence" ("tenant_id","source_key");

CREATE INDEX "multimodal_item_evidence" ON "multimodal_payment_evidence" ("tenant_id","item_id","received_at","id");

CREATE INDEX "multimodal_payment_evidence_enterprise_idx" ON "multimodal_payment_evidence" ("tenant_id","enterprise_id");

CREATE UNIQUE INDEX "multimodal_verification_identity" ON "multimodal_merchant_verifications" ("tenant_id","id","enterprise_id");

CREATE INDEX "multimodal_enterprise_verifications" ON "multimodal_merchant_verifications" ("tenant_id","enterprise_id","id");

CREATE INDEX "multimodal_merchant_current" ON "multimodal_merchant_verifications" ("tenant_id","provider","merchant_id","state","id");

CREATE INDEX "multimodal_verification_version_ref_idx" ON "multimodal_merchant_verification_versions" ("tenant_id","id","enterprise_id");

CREATE INDEX "carrier_enterprise" ON "multimodal_carrier_connections" ("tenant_id","enterprise_id","state");

CREATE UNIQUE INDEX "carrier_external" ON "multimodal_carrier_mappings" ("tenant_id","connection_id","mapping_version","object_type","external_id");

CREATE UNIQUE INDEX "carrier_local" ON "multimodal_carrier_mappings" ("tenant_id","connection_id","mapping_version","object_type","local_id");

CREATE UNIQUE INDEX "carrier_operation" ON "multimodal_carrier_inbox" ("tenant_id","connection_id","operation_id");

CREATE UNIQUE INDEX "carrier_request" ON "multimodal_carrier_inbox" ("tenant_id","connection_id","external_request_id");

CREATE UNIQUE INDEX "carrier_event" ON "multimodal_carrier_inbox" ("tenant_id","connection_id","event_id");

CREATE INDEX "carrier_sequence" ON "multimodal_carrier_inbox" ("tenant_id","connection_id","object_type","external_id","disposition","source_sequence");

CREATE INDEX "multimodal_carrier_inbox_fk_2_idx" ON "multimodal_carrier_inbox" ("tenant_id","operation_id");

CREATE UNIQUE INDEX "carrier_outbound_event" ON "multimodal_carrier_outbox" ("tenant_id","connection_id","event_id");

CREATE INDEX "carrier_execution" ON "multimodal_carrier_outbox" ("tenant_id","execution_id");

CREATE UNIQUE INDEX "carrier_command_execution" ON "multimodal_carrier_command_requests" ("tenant_id","execution_id");

CREATE INDEX "carrier_command_window" ON "multimodal_carrier_command_requests" ("tenant_id","connection_id","prepared_at","operation_id");

CREATE INDEX "carrier_command_event" ON "multimodal_carrier_command_requests" ("tenant_id","event_id");

CREATE UNIQUE INDEX "carrier_event_request_execution" ON "multimodal_carrier_event_requests" ("tenant_id","execution_id");

CREATE UNIQUE INDEX "carrier_event_request_outbox" ON "multimodal_carrier_event_requests" ("tenant_id","outbox_id");

CREATE INDEX "carrier_event_request_event" ON "multimodal_carrier_event_requests" ("tenant_id","event_id");

CREATE INDEX "multimodal_carrier_event_requests_fk_1_idx" ON "multimodal_carrier_event_requests" ("tenant_id","connection_id");

CREATE UNIQUE INDEX "carrier_result_execution" ON "multimodal_carrier_result_heads" ("tenant_id","execution_id");

CREATE UNIQUE INDEX "carrier_result_outbox" ON "multimodal_carrier_result_heads" ("tenant_id","outbox_id");

CREATE INDEX "carrier_result_connection" ON "multimodal_carrier_result_heads" ("tenant_id","connection_id");

CREATE UNIQUE INDEX "multimodal_refund_application_draft" ON "multimodal_refund_applications" ("tenant_id","enterprise_id","refund_id","refund_revision");

CREATE INDEX "multimodal_refund_application_queue" ON "multimodal_refund_applications" ("tenant_id","enterprise_id","state","submitted_at");

CREATE INDEX "multimodal_refund_application_customer" ON "multimodal_refund_applications" ("tenant_id","enterprise_id","customer_id","submitted_at");

CREATE INDEX "multimodal_refund_application_receipt_history" ON "multimodal_refund_application_receipts" ("tenant_id","enterprise_id","application_id","application_revision");

CREATE INDEX "multimodal_red_task_queue" ON "multimodal_invoice_red_tasks" ("tenant_id","enterprise_id","state","created_at","id");

CREATE INDEX "multimodal_red_task_business" ON "multimodal_invoice_red_tasks" ("tenant_id","enterprise_id","business_kind","business_id","state");

CREATE INDEX "multimodal_red_task_operation" ON "multimodal_invoice_red_task_events" ("tenant_id","operation_id");

CREATE UNIQUE INDEX "multimodal_prepaid_proposal" ON "multimodal_prepaid_carryovers" ("tenant_id","enterprise_id","movement_id","proposal_fingerprint");

CREATE INDEX "multimodal_prepaid_business" ON "multimodal_prepaid_carryovers" ("tenant_id","enterprise_id","customer_id","business_kind","business_id","created_at");

CREATE UNIQUE INDEX "multimodal_prepaid_event_operation" ON "multimodal_prepaid_events" ("tenant_id","operation_id");

CREATE INDEX "multimodal_prepaid_receipt_carryover_idx" ON "multimodal_prepaid_receipts" ("tenant_id","enterprise_id","carryover_id");

CREATE INDEX "multimodal_sms_receipt_event" ON "multimodal_sms_delivery_receipts" ("tenant_id","event_id","recorded_at");

CREATE INDEX "mm_knowledge_category" ON "multimodal_knowledge_bindings" ("tenant_id","category_id","projection","state");

CREATE INDEX "mm_knowledge_content" ON "multimodal_knowledge_bindings" ("tenant_id","content_id");

CREATE INDEX "multimodal_knowledge_receipt_binding" ON "multimodal_knowledge_binding_receipts" ("tenant_id","binding_id","binding_revision");

CREATE INDEX "multimodal_statement_review_charge" ON "multimodal_statement_review_items" ("tenant_id","enterprise_id","charge_id");

CREATE UNIQUE INDEX "multimodal_statement_review_event_operation" ON "multimodal_statement_review_events" ("tenant_id","operation_id");

CREATE INDEX "multimodal_statement_review_credit_line_idx" ON "multimodal_statement_review_credits" ("tenant_id","enterprise_id","statement_id","charge_id");

CREATE INDEX "multimodal_statement_review_receipt_event_idx" ON "multimodal_statement_review_receipts" ("tenant_id","enterprise_id","statement_id","revision");

CREATE UNIQUE INDEX "multimodal_exception_kind" ON "multimodal_exception_records" ("tenant_id","id","kind");

CREATE UNIQUE INDEX "multimodal_exception_policy" ON "multimodal_exception_records" ("tenant_id","policy_key");

CREATE UNIQUE INDEX "multimodal_exception_claim" ON "multimodal_exception_records" ("tenant_id","claim_key");

CREATE INDEX "multimodal_exception_order" ON "multimodal_exception_records" ("tenant_id","order_id","kind","state");

CREATE INDEX "multimodal_exception_operator" ON "multimodal_exception_records" ("tenant_id","operator_enterprise_id","order_id","kind");

CREATE INDEX "multimodal_exception_owner_fk_idx" ON "multimodal_exception_records" ("tenant_id","enterprise_id");

CREATE INDEX "multimodal_exception_waybill_fk_idx" ON "multimodal_exception_records" ("tenant_id","waybill_id");

CREATE INDEX "multimodal_exception_source_fk_idx" ON "multimodal_exception_records" ("tenant_id","incident_id");

CREATE INDEX "multimodal_exception_history_fk_idx" ON "multimodal_exception_versions" ("tenant_id","id","kind");

CREATE INDEX "multimodal_exception_receipt_order" ON "multimodal_exception_receipts" ("tenant_id","enterprise_id","order_id");

CREATE INDEX "multimodal_exception_receipt_order_fk_idx" ON "multimodal_exception_receipts" ("tenant_id","order_id");

CREATE UNIQUE INDEX "multimodal_claim_accounting_version" ON "multimodal_claim_accounting_bases" ("tenant_id","enterprise_id","claim_id","version");

CREATE UNIQUE INDEX "multimodal_claim_accounting_scope" ON "multimodal_claim_accounting_bases" ("tenant_id","enterprise_id","claim_id","id");

CREATE UNIQUE INDEX "multimodal_claim_accounting_operation" ON "multimodal_claim_accounting_bases" ("tenant_id","operation_id");

CREATE INDEX "multimodal_claim_accounting_claim_idx" ON "multimodal_claim_accounting_bases" ("tenant_id","claim_id");

CREATE INDEX "multimodal_claim_accounting_previous_idx" ON "multimodal_claim_accounting_bases" ("tenant_id","enterprise_id","claim_id","replaces_id");

CREATE INDEX "multimodal_claim_accounting_receipt_record_idx" ON "multimodal_claim_accounting_receipts" ("tenant_id","enterprise_id","claim_id","record_id");

CREATE INDEX "multimodal_event_draft_owner_idx" ON "multimodal_transport_event_drafts" ("tenant_id","enterprise_id","author_id","updated_at");

CREATE INDEX "multimodal_event_draft_trip_fk_idx" ON "multimodal_transport_event_drafts" ("tenant_id","trip_id");

CREATE INDEX "multimodal_event_draft_waybill_fk_idx" ON "multimodal_transport_event_drafts" ("tenant_id","waybill_id");

CREATE INDEX "multimodal_event_draft_receipt_owner" ON "multimodal_transport_event_draft_receipts" ("tenant_id","enterprise_id","draft_id");

CREATE INDEX "multimodal_event_draft_receipt_version_idx" ON "multimodal_transport_event_draft_receipts" ("tenant_id","draft_id","revision");

CREATE UNIQUE INDEX "mm_carrier_scope_version_operation" ON "multimodal_carrier_scope_versions" ("tenant_id","operation_id");

CREATE INDEX "mm_carrier_scope_current_version_idx" ON "multimodal_carrier_scope_current" ("tenant_id","connection_id","target_version","revision");

CREATE UNIQUE INDEX "mm_carrier_scope_receipt_version" ON "multimodal_carrier_scope_operations" ("tenant_id","connection_id","target_version","revision");

CREATE UNIQUE INDEX "multimodal_invoice_split_parent" ON "multimodal_invoice_split_receipts" ("tenant_id","enterprise_id","parent_request_id");

CREATE UNIQUE INDEX "multimodal_invoice_split_enterprise" ON "multimodal_invoice_split_receipts" ("tenant_id","enterprise_id","operation_id");

CREATE UNIQUE INDEX "multimodal_invoice_split_ordinal" ON "multimodal_invoice_split_links" ("tenant_id","enterprise_id","operation_id","ordinal");

CREATE INDEX "multimodal_invoice_split_link_parent_idx" ON "multimodal_invoice_split_links" ("tenant_id","enterprise_id","parent_request_id");

CREATE UNIQUE INDEX "multimodal_direct_cost_basis_version" ON "multimodal_direct_cost_bases" ("tenant_id","enterprise_id","basis_id","version");

CREATE UNIQUE INDEX "multimodal_direct_cost_basis_reference_version" ON "multimodal_direct_cost_bases" ("tenant_id","enterprise_id","external_reference","version");

CREATE UNIQUE INDEX "multimodal_direct_cost_basis_scope" ON "multimodal_direct_cost_bases" ("tenant_id","enterprise_id","basis_id","id");

CREATE UNIQUE INDEX "multimodal_direct_cost_basis_operation" ON "multimodal_direct_cost_bases" ("tenant_id","operation_id");

CREATE INDEX "multimodal_direct_cost_basis_previous_idx" ON "multimodal_direct_cost_bases" ("tenant_id","enterprise_id","basis_id","replaces_id");

CREATE INDEX "multimodal_direct_cost_basis_receipt_record_idx" ON "multimodal_direct_cost_basis_receipts" ("tenant_id","enterprise_id","basis_id","record_id");

CREATE UNIQUE INDEX "multimodal_webhook_support_material_case" ON "multimodal_carrier_webhook_support_materials" ("tenant_id","support_id");

CREATE INDEX "multimodal_webhook_support_material_initial_idx" ON "multimodal_carrier_webhook_support_materials" ("tenant_id","support_id","initial_revision");

CREATE UNIQUE INDEX "multimodal_refund_followup_original" ON "multimodal_refund_followups" ("tenant_id","enterprise_id","original_refund_id");

CREATE UNIQUE INDEX "multimodal_refund_followup_successor" ON "multimodal_refund_followups" ("tenant_id","enterprise_id","successor_refund_id");

CREATE UNIQUE INDEX "multimodal_refund_followup_operation" ON "multimodal_refund_followups" ("tenant_id","operation_id");

CREATE INDEX "multimodal_refund_followup_receipt_record_idx" ON "multimodal_refund_followup_receipts" ("tenant_id","enterprise_id","record_id");

CREATE UNIQUE INDEX "multimodal_procurement_receivable_version" ON "multimodal_procurement_receivable_bases" ("tenant_id","enterprise_id","mapping_id","version");

CREATE UNIQUE INDEX "multimodal_procurement_receivable_line" ON "multimodal_procurement_receivable_bases" ("tenant_id","enterprise_id","commission_id","line_id","version");

CREATE UNIQUE INDEX "multimodal_procurement_receivable_scope" ON "multimodal_procurement_receivable_bases" ("tenant_id","enterprise_id","mapping_id","id");

CREATE UNIQUE INDEX "multimodal_procurement_receivable_operation" ON "multimodal_procurement_receivable_bases" ("tenant_id","operation_id");

CREATE INDEX "multimodal_procurement_receivable_commission_idx" ON "multimodal_procurement_receivable_bases" ("tenant_id","commission_id","accepted_revision");

CREATE INDEX "multimodal_procurement_receivable_previous_idx" ON "multimodal_procurement_receivable_bases" ("tenant_id","enterprise_id","mapping_id","replaces_id");

CREATE INDEX "multimodal_procurement_receivable_receipt_record_idx" ON "multimodal_procurement_receivable_receipts" ("tenant_id","enterprise_id","mapping_id","record_id");

CREATE UNIQUE INDEX "multimodal_refund_approval_reference" ON "multimodal_refund_change_approvals" ("tenant_id","enterprise_id","decision_reference");

CREATE UNIQUE INDEX "multimodal_refund_approval_operation" ON "multimodal_refund_change_approvals" ("tenant_id","operation_id");

CREATE INDEX "multimodal_refund_approval_movement" ON "multimodal_refund_change_approvals" ("tenant_id","enterprise_id","movement_id","approved_at","id");

CREATE INDEX "multimodal_refund_approval_allocation_ref_idx" ON "multimodal_refund_change_approvals" ("tenant_id","enterprise_id","allocation_id");

CREATE INDEX "multimodal_refund_approval_charge_ref_idx" ON "multimodal_refund_change_approvals" ("tenant_id","enterprise_id","charge_id");

CREATE INDEX "multimodal_refund_approval_receipt_record_idx" ON "multimodal_refund_change_approval_receipts" ("tenant_id","enterprise_id","record_id");

CREATE INDEX "multimodal_refund_approval_receipt_movement_idx" ON "multimodal_refund_change_approval_receipts" ("tenant_id","enterprise_id","movement_id");

CREATE INDEX "multimodal_negotiation_enterprise" ON "multimodal_quote_negotiations" ("tenant_id","enterprise_id","requested_at","id");

CREATE INDEX "multimodal_negotiation_customer" ON "multimodal_quote_negotiations" ("tenant_id","enterprise_id","quote_id","customer_user_id","requested_at","id");

CREATE INDEX "multimodal_negotiation_original_quote" ON "multimodal_quote_negotiations" ("tenant_id","quote_id","quote_revision");

CREATE UNIQUE INDEX "multimodal_negotiation_receipt_revision" ON "multimodal_quote_negotiation_receipts" ("tenant_id","enterprise_id","negotiation_id","revision");

CREATE UNIQUE INDEX "multimodal_revenue_stage_reference" ON "multimodal_revenue_stage_approvals" ("tenant_id","enterprise_id","decision_reference");

CREATE UNIQUE INDEX "multimodal_revenue_stage_operation" ON "multimodal_revenue_stage_approvals" ("tenant_id","operation_id");

CREATE INDEX "multimodal_revenue_stage_charge" ON "multimodal_revenue_stage_approvals" ("tenant_id","enterprise_id","charge_id","approved_at","id");

CREATE UNIQUE INDEX "multimodal_revenue_stage_source" ON "multimodal_revenue_stage_approvals" ("tenant_id","enterprise_id","charge_id","performance_id","revision");

CREATE UNIQUE INDEX "multimodal_revenue_stage_previous" ON "multimodal_revenue_stage_approvals" ("tenant_id","enterprise_id","previous_approval_id");

CREATE INDEX "multimodal_revenue_stage_receipt_record_idx" ON "multimodal_revenue_stage_approval_receipts" ("tenant_id","enterprise_id","record_id");

CREATE INDEX "multimodal_revenue_stage_receipt_charge_idx" ON "multimodal_revenue_stage_approval_receipts" ("tenant_id","enterprise_id","charge_id");

CREATE UNIQUE INDEX "multimodal_plan_eta_enterprise_record" ON "multimodal_plan_eta_observations" ("tenant_id","enterprise_id","id");

CREATE INDEX "multimodal_plan_eta_order" ON "multimodal_plan_eta_observations" ("tenant_id","enterprise_id","order_id","created_at","id");

CREATE INDEX "multimodal_plan_eta_history" ON "multimodal_plan_eta_observations" ("tenant_id","enterprise_id","created_at","id");

CREATE UNIQUE INDEX "multimodal_plan_eta_receipt_observation" ON "multimodal_plan_eta_receipts" ("tenant_id","eta_id");

CREATE INDEX "multimodal_plan_eta_receipt_record_idx" ON "multimodal_plan_eta_receipts" ("tenant_id","enterprise_id","eta_id");

CREATE UNIQUE INDEX "multimodal_additional_charge_version" ON "multimodal_additional_charge_bases" ("tenant_id","enterprise_id","basis_id","version");

CREATE UNIQUE INDEX "multimodal_additional_charge_source" ON "multimodal_additional_charge_bases" ("tenant_id","enterprise_id","source_kind","source_id","source_line_id","version");

CREATE UNIQUE INDEX "multimodal_additional_charge_scope" ON "multimodal_additional_charge_bases" ("tenant_id","enterprise_id","basis_id","id");

CREATE UNIQUE INDEX "multimodal_additional_charge_operation" ON "multimodal_additional_charge_bases" ("tenant_id","operation_id");

CREATE INDEX "multimodal_additional_charge_business" ON "multimodal_additional_charge_bases" ("tenant_id","enterprise_id","business_kind","business_id","basis_id","version");

CREATE INDEX "multimodal_additional_charge_previous_idx" ON "multimodal_additional_charge_bases" ("tenant_id","enterprise_id","basis_id","replaces_id");

CREATE INDEX "multimodal_additional_charge_receipt_record_idx" ON "multimodal_additional_charge_receipts" ("tenant_id","enterprise_id","basis_id","record_id");

ALTER TABLE "multimodal_enterprise_members" ADD CONSTRAINT "multimodal_member_enterprise" FOREIGN KEY ("tenant_id", "enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_operations" ADD CONSTRAINT "multimodal_operation_enterprise_fk" FOREIGN KEY ("tenant_id", "enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_operations" ADD CONSTRAINT "multimodal_operation_global_key" FOREIGN KEY ("tenant_id","operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id","operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_parties" ADD CONSTRAINT "multimodal_party_enterprise" FOREIGN KEY ("tenant_id","enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_qualifications" ADD CONSTRAINT "multimodal_qualification_enterprise" FOREIGN KEY ("tenant_id","enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_qualifications" ADD CONSTRAINT "multimodal_qualification_party" FOREIGN KEY ("tenant_id","enterprise_id","party_id") REFERENCES "multimodal_parties" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_settlement_accounts" ADD CONSTRAINT "multimodal_account_enterprise" FOREIGN KEY ("tenant_id","enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_settlement_accounts" ADD CONSTRAINT "multimodal_account_party" FOREIGN KEY ("tenant_id","enterprise_id","party_id") REFERENCES "multimodal_parties" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_customer_members" ADD CONSTRAINT "multimodal_customer_member_party" FOREIGN KEY ("tenant_id","enterprise_id","party_id") REFERENCES "multimodal_parties" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_transport_records" ADD CONSTRAINT "multimodal_transport_enterprise_fk" FOREIGN KEY ("tenant_id","enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_transport_versions" ADD CONSTRAINT "multimodal_transport_version_record" FOREIGN KEY ("tenant_id","id") REFERENCES "multimodal_transport_records" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_transport_versions" ADD CONSTRAINT "multimodal_transport_version_enterprise" FOREIGN KEY ("tenant_id","enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_transport_references" ADD CONSTRAINT "multimodal_transport_reference_source" FOREIGN KEY ("tenant_id","source_id","source_revision") REFERENCES "multimodal_transport_versions" ("tenant_id","id","revision") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_transport_references" ADD CONSTRAINT "multimodal_transport_reference_target" FOREIGN KEY ("tenant_id","target_id","target_revision") REFERENCES "multimodal_transport_versions" ("tenant_id","id","revision") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_charge_definitions" ADD CONSTRAINT "multimodal_charge_enterprise" FOREIGN KEY ("tenant_id","enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_tax_profiles" ADD CONSTRAINT "multimodal_tax_enterprise" FOREIGN KEY ("tenant_id","enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_pricing_rules" ADD CONSTRAINT "multimodal_pricing_charge" FOREIGN KEY ("tenant_id","enterprise_id","charge_definition_id") REFERENCES "multimodal_charge_definitions" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_pricing_rules" ADD CONSTRAINT "multimodal_pricing_tax" FOREIGN KEY ("tenant_id","enterprise_id","tax_profile_id") REFERENCES "multimodal_tax_profiles" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_safety_records" ADD CONSTRAINT "multimodal_safety_enterprise_fk" FOREIGN KEY ("tenant_id","enterprise_id")
    REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_safety_versions" ADD CONSTRAINT "multimodal_safety_version_record" FOREIGN KEY ("tenant_id","id")
    REFERENCES "multimodal_safety_records" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_safety_versions" ADD CONSTRAINT "multimodal_safety_version_owner" FOREIGN KEY ("tenant_id","enterprise_id")
    REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_safety_references" ADD CONSTRAINT "multimodal_safety_ref_source" FOREIGN KEY ("tenant_id","source_id","source_revision")
    REFERENCES "multimodal_safety_versions" ("tenant_id","id","revision") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_safety_references" ADD CONSTRAINT "multimodal_safety_ref_transport" FOREIGN KEY ("tenant_id","transport_id","transport_revision")
    REFERENCES "multimodal_transport_versions" ("tenant_id","id","revision") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_safety_references" ADD CONSTRAINT "multimodal_safety_ref_safety" FOREIGN KEY ("tenant_id","safety_id","safety_revision")
    REFERENCES "multimodal_safety_versions" ("tenant_id","id","revision") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_support_cases" ADD CONSTRAINT "multimodal_support_enterprise_fk" FOREIGN KEY ("tenant_id","enterprise_id")
    REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_support_cases" ADD CONSTRAINT "support_pending_enterprise_owner" FOREIGN KEY ("tenant_id","pending_enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_support_versions" ADD CONSTRAINT "multimodal_support_version_fk" FOREIGN KEY ("tenant_id","id")
    REFERENCES "multimodal_support_cases" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_support_entries" ADD CONSTRAINT "multimodal_support_entry_fk" FOREIGN KEY ("tenant_id","case_id","revision")
    REFERENCES "multimodal_support_versions" ("tenant_id","id","revision") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_benefit_rules" ADD CONSTRAINT "multimodal_benefit_rule_enterprise" FOREIGN KEY ("tenant_id","enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_coupon_issues" ADD CONSTRAINT "multimodal_coupon_rule" FOREIGN KEY ("tenant_id","enterprise_id","rule_id") REFERENCES "multimodal_benefit_rules" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_coupon_issues" ADD CONSTRAINT "multimodal_coupon_party" FOREIGN KEY ("tenant_id","enterprise_id","customer_id") REFERENCES "multimodal_parties" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_coupon_issues" ADD CONSTRAINT "multimodal_coupon_reservation" FOREIGN KEY ("tenant_id","enterprise_id","reservation_id") REFERENCES "multimodal_benefit_reservations" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_benefit_reservations" ADD CONSTRAINT "multimodal_benefit_reservation_party" FOREIGN KEY ("tenant_id","enterprise_id","customer_id") REFERENCES "multimodal_parties" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_benefit_returns" ADD CONSTRAINT "multimodal_benefit_return_reservation" FOREIGN KEY ("tenant_id","enterprise_id","reservation_id") REFERENCES "multimodal_benefit_reservations" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_points_grants" ADD CONSTRAINT "multimodal_points_rule" FOREIGN KEY ("tenant_id","enterprise_id","rule_id") REFERENCES "multimodal_benefit_rules" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_points_grants" ADD CONSTRAINT "multimodal_points_party" FOREIGN KEY ("tenant_id","enterprise_id","customer_id") REFERENCES "multimodal_parties" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_points_ledger" ADD CONSTRAINT "multimodal_points_ledger_grant" FOREIGN KEY ("tenant_id","enterprise_id","grant_id") REFERENCES "multimodal_points_grants" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_suggestion_rewards" ADD CONSTRAINT "multimodal_suggestion_reward_rule" FOREIGN KEY ("tenant_id","enterprise_id","rule_id") REFERENCES "multimodal_benefit_rules" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_suggestion_rewards" ADD CONSTRAINT "multimodal_suggestion_reward_party" FOREIGN KEY ("tenant_id","enterprise_id","customer_id") REFERENCES "multimodal_parties" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_order_records" ADD CONSTRAINT "multimodal_order_enterprise_fk" FOREIGN KEY ("tenant_id","enterprise_id")
    REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_order_records" ADD CONSTRAINT "multimodal_order_customer_fk" FOREIGN KEY ("tenant_id","enterprise_id","customer_id")
    REFERENCES "multimodal_parties" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_order_versions" ADD CONSTRAINT "multimodal_order_version_record_fk" FOREIGN KEY ("tenant_id","id","kind")
    REFERENCES "multimodal_order_records" ("tenant_id","id","kind") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_order_references" ADD CONSTRAINT "multimodal_order_ref_source_fk" FOREIGN KEY ("tenant_id","source_id","source_revision")
    REFERENCES "multimodal_order_versions" ("tenant_id","id","revision") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_order_references" ADD CONSTRAINT "multimodal_order_ref_target_fk" FOREIGN KEY ("tenant_id","target_id","target_revision")
    REFERENCES "multimodal_order_versions" ("tenant_id","id","revision") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_plan_records" ADD CONSTRAINT "multimodal_plan_enterprise_fk" FOREIGN KEY ("tenant_id","enterprise_id")
    REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_plan_records" ADD CONSTRAINT "multimodal_plan_supplier_fk" FOREIGN KEY ("tenant_id","supplier_enterprise_id")
    REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_plan_records" ADD CONSTRAINT "multimodal_plan_order_fk" FOREIGN KEY ("tenant_id","order_id","order_kind")
    REFERENCES "multimodal_order_records" ("tenant_id","id","kind") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_plan_records" ADD CONSTRAINT "multimodal_plan_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "multimodal_transport_projects" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_plan_records" ADD CONSTRAINT "multimodal_reverse_plan_pickup_fk" FOREIGN KEY ("tenant_id","reverse_pickup_id","reverse_pickup_kind")
    REFERENCES "multimodal_exception_records" ("tenant_id","id","kind") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_plan_versions" ADD CONSTRAINT "multimodal_plan_history_fk" FOREIGN KEY ("tenant_id","id","kind")
    REFERENCES "multimodal_plan_records" ("tenant_id","id","kind") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_waybill_records" ADD CONSTRAINT "multimodal_waybill_enterprise_fk" FOREIGN KEY ("tenant_id","enterprise_id")
    REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_waybill_records" ADD CONSTRAINT "multimodal_waybill_operator_fk" FOREIGN KEY ("tenant_id","operator_enterprise_id")
    REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_waybill_records" ADD CONSTRAINT "multimodal_waybill_order_fk" FOREIGN KEY ("tenant_id","order_id")
    REFERENCES "multimodal_order_records" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_waybill_records" ADD CONSTRAINT "multimodal_waybill_plan_fk" FOREIGN KEY ("tenant_id","plan_id")
    REFERENCES "multimodal_plan_records" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_waybill_records" ADD CONSTRAINT "multimodal_waybill_commission_fk" FOREIGN KEY ("tenant_id","commission_id")
    REFERENCES "multimodal_plan_records" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_waybill_records" ADD CONSTRAINT "multimodal_capacity_target_fk" FOREIGN KEY ("tenant_id","target_id")
    REFERENCES "multimodal_transport_records" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_waybill_records" ADD CONSTRAINT "multimodal_waybill_trip_fk" FOREIGN KEY ("tenant_id","trip_id")
    REFERENCES "multimodal_waybill_records" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_waybill_records" ADD CONSTRAINT "multimodal_capacity_waybill_fk" FOREIGN KEY ("tenant_id","waybill_id")
    REFERENCES "multimodal_waybill_records" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_waybill_records" ADD CONSTRAINT "multimodal_capacity_booking_fk" FOREIGN KEY ("tenant_id","booking_id")
    REFERENCES "multimodal_waybill_records" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_waybill_records" ADD CONSTRAINT "multimodal_waybill_project_fk" FOREIGN KEY ("tenant_id","project_id")
    REFERENCES "multimodal_transport_projects" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_waybill_versions" ADD CONSTRAINT "multimodal_waybill_history_fk" FOREIGN KEY ("tenant_id","id","kind")
    REFERENCES "multimodal_waybill_records" ("tenant_id","id","kind") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_charges" ADD CONSTRAINT "multimodal_charge_trade" FOREIGN KEY ("tenant_id","confirmed_trade_id") REFERENCES "multimodal_trade_links" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_charges" ADD CONSTRAINT "multimodal_charge_party" FOREIGN KEY ("tenant_id","enterprise_id","counterparty_id") REFERENCES "multimodal_parties" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_charge_adjustments" ADD CONSTRAINT "multimodal_adjustment_charge" FOREIGN KEY ("tenant_id","enterprise_id","charge_id") REFERENCES "multimodal_charges" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_revenue_recognitions" ADD CONSTRAINT "multimodal_revenue_charge_ref" FOREIGN KEY ("tenant_id","enterprise_id","charge_id") REFERENCES "multimodal_charges" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_revenue_recognitions" ADD CONSTRAINT "multimodal_revenue_original" FOREIGN KEY ("tenant_id","enterprise_id","original_id") REFERENCES "multimodal_revenue_recognitions" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_money_movements" ADD CONSTRAINT "multimodal_money_party" FOREIGN KEY ("tenant_id","enterprise_id","counterparty_id") REFERENCES "multimodal_parties" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_money_movements" ADD CONSTRAINT "multimodal_money_account" FOREIGN KEY ("tenant_id","enterprise_id","account_id") REFERENCES "multimodal_settlement_accounts" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_refunds" ADD CONSTRAINT "multimodal_refund_movement_ref" FOREIGN KEY ("tenant_id","enterprise_id","movement_id") REFERENCES "multimodal_money_movements" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_refunds" ADD CONSTRAINT "multimodal_refund_account" FOREIGN KEY ("tenant_id","enterprise_id","account_id") REFERENCES "multimodal_settlement_accounts" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_settlement_allocations" ADD CONSTRAINT "multimodal_allocation_movement_ref" FOREIGN KEY ("tenant_id","enterprise_id","movement_id") REFERENCES "multimodal_money_movements" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_settlement_allocations" ADD CONSTRAINT "multimodal_allocation_charge_ref" FOREIGN KEY ("tenant_id","enterprise_id","charge_id") REFERENCES "multimodal_charges" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_settlement_allocations" ADD CONSTRAINT "multimodal_allocation_original_ref" FOREIGN KEY ("tenant_id","enterprise_id","original_id") REFERENCES "multimodal_settlement_allocations" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_settlement_allocations" ADD CONSTRAINT "multimodal_allocation_refund_ref" FOREIGN KEY ("tenant_id","enterprise_id","refund_id") REFERENCES "multimodal_refunds" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_statements" ADD CONSTRAINT "multimodal_statement_party_ref" FOREIGN KEY ("tenant_id","enterprise_id","counterparty_id") REFERENCES "multimodal_parties" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_statements" ADD CONSTRAINT "multimodal_statement_replaces" FOREIGN KEY ("tenant_id","enterprise_id","replaces_id") REFERENCES "multimodal_statements" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_statement_items" ADD CONSTRAINT "multimodal_statement_item_statement" FOREIGN KEY ("tenant_id","enterprise_id","statement_id") REFERENCES "multimodal_statements" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_statement_items" ADD CONSTRAINT "multimodal_statement_item_charge_ref" FOREIGN KEY ("tenant_id","enterprise_id","charge_id") REFERENCES "multimodal_charges" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_cost_allocations" ADD CONSTRAINT "multimodal_direct_cost_original" FOREIGN KEY ("tenant_id","enterprise_id","replaces_id") REFERENCES "multimodal_cost_allocations" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_cost_allocations" ADD CONSTRAINT "multimodal_direct_cost_enterprise" FOREIGN KEY ("tenant_id","enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_cost_items" ADD CONSTRAINT "multimodal_cost_item_source" FOREIGN KEY ("tenant_id","enterprise_id","cost_id") REFERENCES "multimodal_cost_allocations" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_closeouts" ADD CONSTRAINT "multimodal_closeout_enterprise" FOREIGN KEY ("tenant_id","enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_reconciliation_drafts" ADD CONSTRAINT "multimodal_reconciliation_movement_ref" FOREIGN KEY ("tenant_id","enterprise_id","movement_id") REFERENCES "multimodal_money_movements" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_reconciliation_drafts" ADD CONSTRAINT "multimodal_reconciliation_statement_ref" FOREIGN KEY ("tenant_id","enterprise_id","statement_id") REFERENCES "multimodal_statements" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_reconciliation_drafts" ADD CONSTRAINT "multimodal_reconciliation_previous" FOREIGN KEY ("tenant_id","enterprise_id","replaces_id") REFERENCES "multimodal_reconciliation_drafts" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_reconciliation_candidates" ADD CONSTRAINT "multimodal_reconciliation_candidate_draft" FOREIGN KEY ("tenant_id","enterprise_id","draft_id") REFERENCES "multimodal_reconciliation_drafts" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_reconciliation_candidates" ADD CONSTRAINT "multimodal_reconciliation_candidate_charge" FOREIGN KEY ("tenant_id","enterprise_id","charge_id") REFERENCES "multimodal_charges" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_document_lines" ADD CONSTRAINT "multimodal_invoice_document_line_ref" FOREIGN KEY ("tenant_id","document_id") REFERENCES "multimodal_invoice_documents" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_requests" ADD CONSTRAINT "multimodal_invoice_request_party_ref" FOREIGN KEY ("tenant_id","enterprise_id","counterparty_id") REFERENCES "multimodal_parties" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_requests" ADD CONSTRAINT "multimodal_invoice_request_document" FOREIGN KEY ("tenant_id","document_id") REFERENCES "multimodal_invoice_documents" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_request_lines" ADD CONSTRAINT "multimodal_invoice_request_raw_ref" FOREIGN KEY ("tenant_id","original_document_id") REFERENCES "multimodal_invoice_documents" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_request_lines" ADD CONSTRAINT "multimodal_invoice_request_line_ref" FOREIGN KEY ("tenant_id","enterprise_id","request_id") REFERENCES "multimodal_invoice_requests" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_request_lines" ADD CONSTRAINT "multimodal_invoice_request_charge_ref" FOREIGN KEY ("tenant_id","enterprise_id","charge_id") REFERENCES "multimodal_charges" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_request_lines" ADD CONSTRAINT "multimodal_invoice_red_original" FOREIGN KEY ("tenant_id","enterprise_id","original_allocation_id") REFERENCES "multimodal_invoice_allocations" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_books" ADD CONSTRAINT "multimodal_invoice_book_document" FOREIGN KEY ("tenant_id","document_id") REFERENCES "multimodal_invoice_documents" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_books" ADD CONSTRAINT "multimodal_invoice_book_party_ref" FOREIGN KEY ("tenant_id","enterprise_id","counterparty_id") REFERENCES "multimodal_parties" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_books" ADD CONSTRAINT "multimodal_invoice_book_request" FOREIGN KEY ("tenant_id","enterprise_id","request_id") REFERENCES "multimodal_invoice_requests" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_books" ADD CONSTRAINT "multimodal_invoice_active_transcription" FOREIGN KEY ("tenant_id","enterprise_id","active_transcription_id") REFERENCES "multimodal_invoice_transcriptions" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_books" ADD CONSTRAINT "multimodal_invoice_active_match" FOREIGN KEY ("tenant_id","enterprise_id","active_match_id") REFERENCES "multimodal_invoice_matches" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_book_charges" ADD CONSTRAINT "multimodal_invoice_affected_book" FOREIGN KEY ("tenant_id","enterprise_id","book_id") REFERENCES "multimodal_invoice_books" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_book_charges" ADD CONSTRAINT "multimodal_invoice_affected_charge_ref" FOREIGN KEY ("tenant_id","enterprise_id","charge_id") REFERENCES "multimodal_charges" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_matches" ADD CONSTRAINT "multimodal_invoice_match_book_ref" FOREIGN KEY ("tenant_id","enterprise_id","book_id") REFERENCES "multimodal_invoice_books" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_matches" ADD CONSTRAINT "multimodal_invoice_match_original" FOREIGN KEY ("tenant_id","enterprise_id","replaces_match_id") REFERENCES "multimodal_invoice_matches" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_allocations" ADD CONSTRAINT "multimodal_invoice_allocation_match" FOREIGN KEY ("tenant_id","enterprise_id","match_id") REFERENCES "multimodal_invoice_matches" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_allocations" ADD CONSTRAINT "multimodal_invoice_allocation_charge_ref" FOREIGN KEY ("tenant_id","enterprise_id","charge_id") REFERENCES "multimodal_charges" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_allocations" ADD CONSTRAINT "multimodal_invoice_allocation_original_ref" FOREIGN KEY ("tenant_id","enterprise_id","original_allocation_id") REFERENCES "multimodal_invoice_allocations" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_events" ADD CONSTRAINT "multimodal_invoice_event_book" FOREIGN KEY ("tenant_id","enterprise_id","book_id") REFERENCES "multimodal_invoice_books" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_corrections" ADD CONSTRAINT "multimodal_invoice_correction_blue" FOREIGN KEY ("tenant_id","enterprise_id","blue_book_id") REFERENCES "multimodal_invoice_books" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_corrections" ADD CONSTRAINT "multimodal_invoice_correction_red" FOREIGN KEY ("tenant_id","enterprise_id","red_book_id") REFERENCES "multimodal_invoice_books" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_corrections" ADD CONSTRAINT "multimodal_invoice_correction_original" FOREIGN KEY ("tenant_id","blue_document_id") REFERENCES "multimodal_invoice_documents" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_corrections" ADD CONSTRAINT "multimodal_invoice_correction_document" FOREIGN KEY ("tenant_id","red_document_id") REFERENCES "multimodal_invoice_documents" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_observations" ADD CONSTRAINT "multimodal_invoice_observation_document_ref" FOREIGN KEY ("tenant_id","document_id") REFERENCES "multimodal_invoice_documents" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_observations" ADD CONSTRAINT "multimodal_invoice_observation_party" FOREIGN KEY ("tenant_id","enterprise_id","counterparty_id") REFERENCES "multimodal_parties" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_observations" ADD CONSTRAINT "multimodal_invoice_observation_request_ref" FOREIGN KEY ("tenant_id","enterprise_id","request_id") REFERENCES "multimodal_invoice_requests" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_observation_charges" ADD CONSTRAINT "multimodal_invoice_observation_ref" FOREIGN KEY ("tenant_id","enterprise_id","observation_id") REFERENCES "multimodal_invoice_observations" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_observation_charges" ADD CONSTRAINT "multimodal_invoice_observation_charge_ref" FOREIGN KEY ("tenant_id","enterprise_id","charge_id") REFERENCES "multimodal_charges" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_transcriptions" ADD CONSTRAINT "multimodal_invoice_transcription_book" FOREIGN KEY ("tenant_id","enterprise_id","book_id") REFERENCES "multimodal_invoice_books" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_transcriptions" ADD CONSTRAINT "multimodal_invoice_transcription_document" FOREIGN KEY ("tenant_id","document_id") REFERENCES "multimodal_invoice_documents" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_transcriptions" ADD CONSTRAINT "multimodal_invoice_transcription_source" FOREIGN KEY ("tenant_id","enterprise_id","observation_id") REFERENCES "multimodal_invoice_observations" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_transcriptions" ADD CONSTRAINT "multimodal_invoice_transcription_previous" FOREIGN KEY ("tenant_id","enterprise_id","previous_id") REFERENCES "multimodal_invoice_transcriptions" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_period_financials" ADD CONSTRAINT "multimodal_period_enterprise" FOREIGN KEY ("tenant_id","enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_period_financials" ADD CONSTRAINT "multimodal_period_replacement" FOREIGN KEY ("tenant_id","enterprise_id","replaces_id") REFERENCES "multimodal_period_financials" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_report_snapshots" ADD CONSTRAINT "multimodal_report_enterprise" FOREIGN KEY ("tenant_id","enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_supervision_notes" ADD CONSTRAINT "multimodal_supervision_enterprise" FOREIGN KEY ("tenant_id","enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_supervision_notes" ADD CONSTRAINT "multimodal_supervision_original" FOREIGN KEY ("tenant_id","enterprise_id","previous_id") REFERENCES "multimodal_supervision_notes" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_supervision_cases" ADD CONSTRAINT "multimodal_supervision_case_enterprise" FOREIGN KEY ("tenant_id","enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_supervision_case_events" ADD CONSTRAINT "multimodal_supervision_event_case" FOREIGN KEY ("tenant_id","enterprise_id","case_id") REFERENCES "multimodal_supervision_cases" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_performance_policies" ADD CONSTRAINT "multimodal_performance_policy_enterprise" FOREIGN KEY ("tenant_id","enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_performance_policies" ADD CONSTRAINT "multimodal_performance_policy_original" FOREIGN KEY ("tenant_id","enterprise_id","replaces_id") REFERENCES "multimodal_performance_policies" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_performance_reviews" ADD CONSTRAINT "multimodal_performance_review_report" FOREIGN KEY ("tenant_id","enterprise_id","report_id") REFERENCES "multimodal_report_snapshots" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_performance_reviews" ADD CONSTRAINT "multimodal_performance_review_original" FOREIGN KEY ("tenant_id","enterprise_id","replaces_id") REFERENCES "multimodal_performance_reviews" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_handover_records" ADD CONSTRAINT "multimodal_handover_owner_fk" FOREIGN KEY ("tenant_id","enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_handover_records" ADD CONSTRAINT "multimodal_handover_operator_fk" FOREIGN KEY ("tenant_id","operator_enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_handover_records" ADD CONSTRAINT "multimodal_handover_receiver_fk" FOREIGN KEY ("tenant_id","receiver_enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_handover_records" ADD CONSTRAINT "multimodal_handover_order_fk" FOREIGN KEY ("tenant_id","order_id") REFERENCES "multimodal_order_records" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_handover_records" ADD CONSTRAINT "multimodal_handover_waybill_fk" FOREIGN KEY ("tenant_id","waybill_id") REFERENCES "multimodal_waybill_records" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_handover_records" ADD CONSTRAINT "multimodal_quality_position_fk" FOREIGN KEY ("tenant_id","position_id") REFERENCES "multimodal_plan_records" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_handover_records" ADD CONSTRAINT "multimodal_station_relation_fk" FOREIGN KEY ("tenant_id","station_id") REFERENCES "multimodal_handover_records" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_handover_records" ADD CONSTRAINT "multimodal_stay_relation_fk" FOREIGN KEY ("tenant_id","stay_id") REFERENCES "multimodal_handover_records" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_handover_records" ADD CONSTRAINT "multimodal_handover_project_fk" FOREIGN KEY ("tenant_id","project_id")
    REFERENCES "multimodal_transport_projects" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_handover_records" ADD CONSTRAINT "multimodal_handover_receiver_order_fk" FOREIGN KEY ("tenant_id","receiver_order_id")
    REFERENCES "multimodal_order_records" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_handover_records" ADD CONSTRAINT "multimodal_handover_direct_waybill_version_fk" FOREIGN KEY ("tenant_id", "direct_waybill_id", "direct_waybill_revision")
    REFERENCES "multimodal_waybill_versions" ("tenant_id", "id", "revision") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_handover_versions" ADD CONSTRAINT "multimodal_handover_history_fk" FOREIGN KEY ("tenant_id","id","kind") REFERENCES "multimodal_handover_records" ("tenant_id","id","kind") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_verified_bases" ADD CONSTRAINT "multimodal_invoice_verified_charge" FOREIGN KEY ("tenant_id","enterprise_id","charge_id") REFERENCES "multimodal_charges" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_verified_bases" ADD CONSTRAINT "multimodal_invoice_verified_previous" FOREIGN KEY ("tenant_id","enterprise_id","replaces_id") REFERENCES "multimodal_invoice_verified_bases" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_container_records" ADD CONSTRAINT "multimodal_container_owner_fk" FOREIGN KEY ("tenant_id","enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_container_records" ADD CONSTRAINT "multimodal_container_operator_fk" FOREIGN KEY ("tenant_id","operator_enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_container_records" ADD CONSTRAINT "multimodal_container_receiver_fk" FOREIGN KEY ("tenant_id","receiver_enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_container_records" ADD CONSTRAINT "multimodal_container_unpacker_fk" FOREIGN KEY ("tenant_id","unpacking_enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_container_records" ADD CONSTRAINT "multimodal_container_order_fk" FOREIGN KEY ("tenant_id","order_id") REFERENCES "multimodal_order_records" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_container_records" ADD CONSTRAINT "multimodal_container_relation_fk" FOREIGN KEY ("tenant_id","container_id") REFERENCES "multimodal_container_records" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_container_records" ADD CONSTRAINT "multimodal_tracking_resource_fk" FOREIGN KEY ("tenant_id","resource_id") REFERENCES "multimodal_transport_records" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_container_records" ADD CONSTRAINT "multimodal_tracking_trip_fk" FOREIGN KEY ("tenant_id","trip_id") REFERENCES "multimodal_waybill_records" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_container_versions" ADD CONSTRAINT "multimodal_container_history_fk" FOREIGN KEY ("tenant_id","id","kind") REFERENCES "multimodal_container_records" ("tenant_id","id","kind") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_addresses" ADD CONSTRAINT "multimodal_address_owner" FOREIGN KEY ("tenant_id","book_id") REFERENCES "multimodal_address_books" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_address_versions" ADD CONSTRAINT "multimodal_address_version_owner" FOREIGN KEY ("tenant_id","book_id","id") REFERENCES "multimodal_addresses" ("tenant_id","book_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_portal_versions" ADD CONSTRAINT "fk_portal_version_record" FOREIGN KEY ("tenant_id","id") REFERENCES "multimodal_portal_records"("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_portal_reads" ADD CONSTRAINT "fk_portal_read_content" FOREIGN KEY ("tenant_id","content_id") REFERENCES "multimodal_portal_records"("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_notification_drafts" ADD CONSTRAINT "multimodal_notification_enterprise" FOREIGN KEY ("tenant_id","enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_notification_versions" ADD CONSTRAINT "multimodal_notification_version_owner" FOREIGN KEY ("tenant_id","id") REFERENCES "multimodal_notification_drafts" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_report_subscriptions" ADD CONSTRAINT "multimodal_report_subscription_enterprise" FOREIGN KEY ("tenant_id","enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_report_subscription_versions" ADD CONSTRAINT "multimodal_report_subscription_version_owner" FOREIGN KEY ("tenant_id","id") REFERENCES "multimodal_report_subscriptions" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_payment_items" ADD CONSTRAINT "multimodal_payment_item_order" FOREIGN KEY ("tenant_id","owner_enterprise_id","order_id") REFERENCES "multimodal_payment_orders" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_payment_items" ADD CONSTRAINT "multimodal_payment_item_receipt_ref" FOREIGN KEY ("tenant_id","seller_enterprise_id","receipt_movement_id") REFERENCES "multimodal_money_movements" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_payment_items" ADD CONSTRAINT "multimodal_payment_item_customer" FOREIGN KEY ("tenant_id","seller_enterprise_id","customer_id") REFERENCES "multimodal_parties" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_payment_debts" ADD CONSTRAINT "multimodal_payment_debt_item" FOREIGN KEY ("tenant_id","owner_enterprise_id","order_id","item_id") REFERENCES "multimodal_payment_items" ("tenant_id","owner_enterprise_id","order_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_payment_observations" ADD CONSTRAINT "multimodal_payment_observation_order" FOREIGN KEY ("tenant_id","enterprise_id","order_id") REFERENCES "multimodal_payment_orders" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_payment_allocation_plans" ADD CONSTRAINT "multimodal_payment_plan_movement" FOREIGN KEY ("tenant_id","enterprise_id","source_movement_id") REFERENCES "multimodal_money_movements" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_payment_allocation_items" ADD CONSTRAINT "multimodal_payment_allocation_plan" FOREIGN KEY ("tenant_id","enterprise_id","plan_id") REFERENCES "multimodal_payment_allocation_plans" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_payment_allocation_items" ADD CONSTRAINT "multimodal_payment_allocation_payout_ref" FOREIGN KEY ("tenant_id","enterprise_id","payment_movement_id") REFERENCES "multimodal_money_movements" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_payment_allocation_debts" ADD CONSTRAINT "multimodal_payment_allocation_debt_item" FOREIGN KEY ("tenant_id","enterprise_id","plan_id","item_id") REFERENCES "multimodal_payment_allocation_items" ("tenant_id","enterprise_id","plan_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_payment_allocation_debts" ADD CONSTRAINT "multimodal_payment_allocation_debt_charge" FOREIGN KEY ("tenant_id","enterprise_id","charge_id") REFERENCES "multimodal_charges" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_payment_allocation_reversals" ADD CONSTRAINT "multimodal_payment_reversal_plan" FOREIGN KEY ("tenant_id","enterprise_id","plan_id") REFERENCES "multimodal_payment_allocation_plans" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_payment_allocation_reversals" ADD CONSTRAINT "multimodal_payment_reversal_refund_ref" FOREIGN KEY ("tenant_id","enterprise_id","refund_id") REFERENCES "multimodal_refunds" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_support_reply_drafts" ADD CONSTRAINT "support_reply_draft_case_owner" FOREIGN KEY ("tenant_id","case_id") REFERENCES "multimodal_support_cases" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_support_reply_draft_versions" ADD CONSTRAINT "support_reply_draft_version_owner" FOREIGN KEY ("tenant_id","id") REFERENCES "multimodal_support_reply_drafts" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_operations_case_drafts" ADD CONSTRAINT "multimodal_operations_case_draft_enterprise" FOREIGN KEY ("tenant_id","enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_transport_projects" ADD CONSTRAINT "multimodal_project_demand_fk" FOREIGN KEY ("tenant_id","demand_id") REFERENCES "multimodal_order_records" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_transport_projects" ADD CONSTRAINT "multimodal_project_source_fk" FOREIGN KEY ("tenant_id","source_share_id") REFERENCES "multimodal_order_records" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_transport_project_versions" ADD CONSTRAINT "multimodal_project_history_fk" FOREIGN KEY ("tenant_id","id") REFERENCES "multimodal_transport_projects" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_payment_merchant_owners" ADD CONSTRAINT "multimodal_merchant_owner_ref" FOREIGN KEY ("tenant_id","enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_payment_merchant_bindings" ADD CONSTRAINT "multimodal_merchant_binding_owner" FOREIGN KEY ("tenant_id","provider","merchant_id","enterprise_id") REFERENCES "multimodal_payment_merchant_owners" ("tenant_id","provider","merchant_id","enterprise_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_payment_merchant_versions" ADD CONSTRAINT "multimodal_merchant_version_ref" FOREIGN KEY ("tenant_id","id","enterprise_id") REFERENCES "multimodal_payment_merchant_bindings" ("tenant_id","id","enterprise_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_payment_evidence" ADD CONSTRAINT "multimodal_payment_evidence_enterprise" FOREIGN KEY ("tenant_id","enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_payment_evidence" ADD CONSTRAINT "multimodal_payment_evidence_item" FOREIGN KEY ("tenant_id","item_id") REFERENCES "multimodal_payment_items" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_merchant_verifications" ADD CONSTRAINT "multimodal_verification_enterprise" FOREIGN KEY ("tenant_id","enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_merchant_verification_versions" ADD CONSTRAINT "multimodal_verification_version_ref" FOREIGN KEY ("tenant_id","id","enterprise_id") REFERENCES "multimodal_merchant_verifications" ("tenant_id","id","enterprise_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_carrier_connections" ADD CONSTRAINT "multimodal_carrier_connections_fk_1" FOREIGN KEY ("tenant_id","enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_carrier_connection_versions" ADD CONSTRAINT "multimodal_carrier_connection_versions_fk_1" FOREIGN KEY ("tenant_id","id") REFERENCES "multimodal_carrier_connections" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_carrier_mappings" ADD CONSTRAINT "multimodal_carrier_mappings_fk_1" FOREIGN KEY ("tenant_id","connection_id") REFERENCES "multimodal_carrier_connections" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_carrier_mapping_versions" ADD CONSTRAINT "multimodal_carrier_mapping_versions_fk_1" FOREIGN KEY ("tenant_id","id") REFERENCES "multimodal_carrier_mappings" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_carrier_inbox" ADD CONSTRAINT "multimodal_carrier_inbox_fk_1" FOREIGN KEY ("tenant_id","connection_id") REFERENCES "multimodal_carrier_connections" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_carrier_inbox" ADD CONSTRAINT "multimodal_carrier_inbox_fk_2" FOREIGN KEY ("tenant_id","operation_id") REFERENCES "multimodal_operations" ("tenant_id","operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_carrier_outbox" ADD CONSTRAINT "multimodal_carrier_outbox_fk_1" FOREIGN KEY ("tenant_id","connection_id") REFERENCES "multimodal_carrier_connections" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_carrier_command_requests" ADD CONSTRAINT "multimodal_carrier_command_requests_fk_1" FOREIGN KEY ("tenant_id","connection_id") REFERENCES "multimodal_carrier_connections" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_carrier_event_requests" ADD CONSTRAINT "multimodal_carrier_event_requests_fk_1" FOREIGN KEY ("tenant_id","connection_id") REFERENCES "multimodal_carrier_connections" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_carrier_event_requests" ADD CONSTRAINT "multimodal_carrier_event_requests_fk_2" FOREIGN KEY ("tenant_id","outbox_id") REFERENCES "multimodal_carrier_outbox" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_carrier_result_heads" ADD CONSTRAINT "multimodal_carrier_result_heads_fk_1" FOREIGN KEY ("tenant_id","connection_id") REFERENCES "multimodal_carrier_connections" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_carrier_result_heads" ADD CONSTRAINT "multimodal_carrier_result_heads_fk_2" FOREIGN KEY ("tenant_id","outbox_id") REFERENCES "multimodal_carrier_outbox" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_carrier_result_versions" ADD CONSTRAINT "multimodal_carrier_result_versions_fk_1" FOREIGN KEY ("tenant_id","operation_id") REFERENCES "multimodal_carrier_result_heads" ("tenant_id","operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_refund_applications" ADD CONSTRAINT "multimodal_refund_application_refund" FOREIGN KEY ("tenant_id","enterprise_id","refund_id") REFERENCES "multimodal_refunds" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_refund_applications" ADD CONSTRAINT "multimodal_refund_application_party" FOREIGN KEY ("tenant_id","enterprise_id","customer_id") REFERENCES "multimodal_parties" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_refund_application_receipts" ADD CONSTRAINT "multimodal_refund_application_receipt_operation" FOREIGN KEY ("tenant_id","operation_id") REFERENCES "multimodal_operations" ("tenant_id","operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_refund_application_receipts" ADD CONSTRAINT "multimodal_refund_application_receipt_application" FOREIGN KEY ("tenant_id","enterprise_id","application_id") REFERENCES "multimodal_refund_applications" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_red_task_events" ADD CONSTRAINT "multimodal_red_task_event_parent" FOREIGN KEY ("tenant_id","enterprise_id","task_id")
    REFERENCES "multimodal_invoice_red_tasks" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_prepaid_carryovers" ADD CONSTRAINT "multimodal_prepaid_movement" FOREIGN KEY ("tenant_id","enterprise_id","movement_id") REFERENCES "multimodal_money_movements" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_prepaid_carryovers" ADD CONSTRAINT "multimodal_prepaid_customer" FOREIGN KEY ("tenant_id","enterprise_id","customer_id") REFERENCES "multimodal_parties" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_prepaid_events" ADD CONSTRAINT "multimodal_prepaid_event_carryover" FOREIGN KEY ("tenant_id","enterprise_id","carryover_id") REFERENCES "multimodal_prepaid_carryovers" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_prepaid_receipts" ADD CONSTRAINT "multimodal_prepaid_receipt_operation" FOREIGN KEY ("tenant_id","operation_id") REFERENCES "multimodal_operations" ("tenant_id","operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_prepaid_receipts" ADD CONSTRAINT "multimodal_prepaid_receipt_carryover" FOREIGN KEY ("tenant_id","enterprise_id","carryover_id") REFERENCES "multimodal_prepaid_carryovers" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_sms_delivery_receipts" ADD CONSTRAINT "multimodal_sms_receipt_operation" FOREIGN KEY ("tenant_id","operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id","operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_knowledge_binding_receipts" ADD CONSTRAINT "multimodal_knowledge_receipt_operation" FOREIGN KEY ("tenant_id","operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id","operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_statement_reviews" ADD CONSTRAINT "multimodal_statement_review_original" FOREIGN KEY ("tenant_id","enterprise_id","statement_id")
    REFERENCES "multimodal_statements" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_statement_review_items" ADD CONSTRAINT "multimodal_statement_review_item_original" FOREIGN KEY ("tenant_id","enterprise_id","statement_id")
    REFERENCES "multimodal_statement_reviews" ("tenant_id","enterprise_id","statement_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_statement_review_items" ADD CONSTRAINT "multimodal_statement_review_item_charge" FOREIGN KEY ("tenant_id","enterprise_id","charge_id")
    REFERENCES "multimodal_charges" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_statement_review_events" ADD CONSTRAINT "multimodal_statement_review_event_original" FOREIGN KEY ("tenant_id","enterprise_id","statement_id")
    REFERENCES "multimodal_statement_reviews" ("tenant_id","enterprise_id","statement_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_statement_review_credits" ADD CONSTRAINT "multimodal_statement_review_credit_line" FOREIGN KEY ("tenant_id","enterprise_id","statement_id","charge_id")
    REFERENCES "multimodal_statement_review_items" ("tenant_id","enterprise_id","statement_id","charge_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_statement_review_credits" ADD CONSTRAINT "multimodal_statement_review_credit_original" FOREIGN KEY ("tenant_id","enterprise_id","adjustment_id")
    REFERENCES "multimodal_charge_adjustments" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_statement_review_receipts" ADD CONSTRAINT "multimodal_statement_review_receipt_operation" FOREIGN KEY ("tenant_id","operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id","operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_statement_review_receipts" ADD CONSTRAINT "multimodal_statement_review_receipt_event" FOREIGN KEY ("tenant_id","enterprise_id","statement_id","revision")
    REFERENCES "multimodal_statement_review_events" ("tenant_id","enterprise_id","statement_id","revision") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_exception_records" ADD CONSTRAINT "multimodal_exception_owner_fk" FOREIGN KEY ("tenant_id","enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_exception_records" ADD CONSTRAINT "multimodal_exception_operator_fk" FOREIGN KEY ("tenant_id","operator_enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_exception_records" ADD CONSTRAINT "multimodal_exception_order_fk" FOREIGN KEY ("tenant_id","order_id") REFERENCES "multimodal_order_records" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_exception_records" ADD CONSTRAINT "multimodal_exception_waybill_fk" FOREIGN KEY ("tenant_id","waybill_id") REFERENCES "multimodal_waybill_records" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_exception_records" ADD CONSTRAINT "multimodal_exception_source_fk" FOREIGN KEY ("tenant_id","incident_id") REFERENCES "multimodal_exception_records" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_exception_versions" ADD CONSTRAINT "multimodal_exception_history_fk" FOREIGN KEY ("tenant_id","id","kind") REFERENCES "multimodal_exception_records" ("tenant_id","id","kind") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_exception_receipts" ADD CONSTRAINT "multimodal_exception_receipt_operation_fk" FOREIGN KEY ("tenant_id","operation_id") REFERENCES "multimodal_operation_index" ("tenant_id","operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_exception_receipts" ADD CONSTRAINT "multimodal_exception_receipt_order_fk" FOREIGN KEY ("tenant_id","order_id") REFERENCES "multimodal_order_records" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_exception_receipts" ADD CONSTRAINT "multimodal_exception_receipt_enterprise_fk" FOREIGN KEY ("tenant_id","enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_claim_accounting_bases" ADD CONSTRAINT "multimodal_claim_accounting_enterprise" FOREIGN KEY ("tenant_id","enterprise_id")
    REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_claim_accounting_bases" ADD CONSTRAINT "multimodal_claim_accounting_claim" FOREIGN KEY ("tenant_id","claim_id")
    REFERENCES "multimodal_exception_records" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_claim_accounting_bases" ADD CONSTRAINT "multimodal_claim_accounting_previous" FOREIGN KEY ("tenant_id","enterprise_id","claim_id","replaces_id")
    REFERENCES "multimodal_claim_accounting_bases" ("tenant_id","enterprise_id","claim_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_claim_accounting_receipts" ADD CONSTRAINT "multimodal_claim_accounting_receipt_operation" FOREIGN KEY ("tenant_id","operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id","operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_claim_accounting_receipts" ADD CONSTRAINT "multimodal_claim_accounting_receipt_record" FOREIGN KEY ("tenant_id","enterprise_id","claim_id","record_id")
    REFERENCES "multimodal_claim_accounting_bases" ("tenant_id","enterprise_id","claim_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_transport_event_drafts" ADD CONSTRAINT "multimodal_event_draft_enterprise_fk" FOREIGN KEY ("tenant_id","enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_transport_event_drafts" ADD CONSTRAINT "multimodal_event_draft_trip_fk" FOREIGN KEY ("tenant_id","trip_id") REFERENCES "multimodal_waybill_records" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_transport_event_drafts" ADD CONSTRAINT "multimodal_event_draft_waybill_fk" FOREIGN KEY ("tenant_id","waybill_id") REFERENCES "multimodal_waybill_records" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_transport_event_draft_versions" ADD CONSTRAINT "multimodal_event_draft_version_fk" FOREIGN KEY ("tenant_id","id") REFERENCES "multimodal_transport_event_drafts" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_transport_event_draft_receipts" ADD CONSTRAINT "multimodal_event_draft_receipt_operation" FOREIGN KEY ("tenant_id","operation_id") REFERENCES "multimodal_operation_index" ("tenant_id","operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_transport_event_draft_receipts" ADD CONSTRAINT "multimodal_event_draft_receipt_version" FOREIGN KEY ("tenant_id","draft_id","revision") REFERENCES "multimodal_transport_event_draft_versions" ("tenant_id","id","revision") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_transport_event_draft_receipts" ADD CONSTRAINT "multimodal_event_draft_receipt_enterprise" FOREIGN KEY ("tenant_id","enterprise_id") REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_carrier_scope_versions" ADD CONSTRAINT "mm_carrier_scope_version_index" FOREIGN KEY ("tenant_id","operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id","operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_carrier_scope_current" ADD CONSTRAINT "mm_carrier_scope_current_version" FOREIGN KEY ("tenant_id","connection_id","target_version","revision")
    REFERENCES "multimodal_carrier_scope_versions" ("tenant_id","connection_id","target_version","revision") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_carrier_scope_operations" ADD CONSTRAINT "mm_carrier_scope_receipt_index" FOREIGN KEY ("tenant_id","operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id","operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_carrier_scope_operations" ADD CONSTRAINT "mm_carrier_scope_receipt_version" FOREIGN KEY ("tenant_id","connection_id","target_version","revision")
    REFERENCES "multimodal_carrier_scope_versions" ("tenant_id","connection_id","target_version","revision") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_split_receipts" ADD CONSTRAINT "multimodal_invoice_split_operation" FOREIGN KEY ("tenant_id","operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id","operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_split_receipts" ADD CONSTRAINT "multimodal_invoice_split_parent_request" FOREIGN KEY ("tenant_id","enterprise_id","parent_request_id")
    REFERENCES "multimodal_invoice_requests" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_split_links" ADD CONSTRAINT "multimodal_invoice_split_receipt_link" FOREIGN KEY ("tenant_id","enterprise_id","operation_id")
    REFERENCES "multimodal_invoice_split_receipts" ("tenant_id","enterprise_id","operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_split_links" ADD CONSTRAINT "multimodal_invoice_split_link_parent" FOREIGN KEY ("tenant_id","enterprise_id","parent_request_id")
    REFERENCES "multimodal_invoice_requests" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_invoice_split_links" ADD CONSTRAINT "multimodal_invoice_split_child_request" FOREIGN KEY ("tenant_id","enterprise_id","child_request_id")
    REFERENCES "multimodal_invoice_requests" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_direct_cost_bases" ADD CONSTRAINT "multimodal_direct_cost_basis_enterprise" FOREIGN KEY ("tenant_id","enterprise_id")
    REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_direct_cost_bases" ADD CONSTRAINT "multimodal_direct_cost_basis_previous" FOREIGN KEY ("tenant_id","enterprise_id","basis_id","replaces_id")
    REFERENCES "multimodal_direct_cost_bases" ("tenant_id","enterprise_id","basis_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_direct_cost_basis_receipts" ADD CONSTRAINT "multimodal_direct_cost_basis_receipt_operation" FOREIGN KEY ("tenant_id","operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id","operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_direct_cost_basis_receipts" ADD CONSTRAINT "multimodal_direct_cost_basis_receipt_record" FOREIGN KEY ("tenant_id","enterprise_id","basis_id","record_id")
    REFERENCES "multimodal_direct_cost_bases" ("tenant_id","enterprise_id","basis_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_carrier_webhook_support_materials" ADD CONSTRAINT "multimodal_webhook_support_material_operation" FOREIGN KEY ("tenant_id","creation_operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id","operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_carrier_webhook_support_materials" ADD CONSTRAINT "multimodal_webhook_support_material_initial" FOREIGN KEY ("tenant_id","support_id","initial_revision")
    REFERENCES "multimodal_support_versions" ("tenant_id","id","revision") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_refund_followups" ADD CONSTRAINT "multimodal_refund_followup_original_ref" FOREIGN KEY ("tenant_id","enterprise_id","original_refund_id")
    REFERENCES "multimodal_refunds" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_refund_followups" ADD CONSTRAINT "multimodal_refund_followup_successor_ref" FOREIGN KEY ("tenant_id","enterprise_id","successor_refund_id")
    REFERENCES "multimodal_refunds" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_refund_followup_receipts" ADD CONSTRAINT "multimodal_refund_followup_receipt_operation" FOREIGN KEY ("tenant_id","operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id","operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_refund_followup_receipts" ADD CONSTRAINT "multimodal_refund_followup_receipt_record" FOREIGN KEY ("tenant_id","enterprise_id","record_id")
    REFERENCES "multimodal_refund_followups" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_procurement_receivable_bases" ADD CONSTRAINT "multimodal_procurement_receivable_enterprise" FOREIGN KEY ("tenant_id","enterprise_id")
    REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_procurement_receivable_bases" ADD CONSTRAINT "multimodal_procurement_receivable_commission" FOREIGN KEY ("tenant_id","commission_id","accepted_revision")
    REFERENCES "multimodal_plan_versions" ("tenant_id","id","revision") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_procurement_receivable_bases" ADD CONSTRAINT "multimodal_procurement_receivable_previous" FOREIGN KEY ("tenant_id","enterprise_id","mapping_id","replaces_id")
    REFERENCES "multimodal_procurement_receivable_bases" ("tenant_id","enterprise_id","mapping_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_procurement_receivable_receipts" ADD CONSTRAINT "multimodal_procurement_receivable_receipt_operation" FOREIGN KEY ("tenant_id","operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id","operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_procurement_receivable_receipts" ADD CONSTRAINT "multimodal_procurement_receivable_receipt_record" FOREIGN KEY ("tenant_id","enterprise_id","mapping_id","record_id")
    REFERENCES "multimodal_procurement_receivable_bases" ("tenant_id","enterprise_id","mapping_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_refund_change_approvals" ADD CONSTRAINT "multimodal_refund_approval_movement_ref" FOREIGN KEY ("tenant_id","enterprise_id","movement_id")
    REFERENCES "multimodal_money_movements" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_refund_change_approvals" ADD CONSTRAINT "multimodal_refund_approval_allocation_ref" FOREIGN KEY ("tenant_id","enterprise_id","allocation_id")
    REFERENCES "multimodal_settlement_allocations" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_refund_change_approvals" ADD CONSTRAINT "multimodal_refund_approval_charge_ref" FOREIGN KEY ("tenant_id","enterprise_id","charge_id")
    REFERENCES "multimodal_charges" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_refund_change_approval_receipts" ADD CONSTRAINT "multimodal_refund_approval_receipt_operation" FOREIGN KEY ("tenant_id","operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id","operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_refund_change_approval_receipts" ADD CONSTRAINT "multimodal_refund_approval_receipt_record" FOREIGN KEY ("tenant_id","enterprise_id","record_id")
    REFERENCES "multimodal_refund_change_approvals" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_refund_change_approval_receipts" ADD CONSTRAINT "multimodal_refund_approval_receipt_movement" FOREIGN KEY ("tenant_id","enterprise_id","movement_id")
    REFERENCES "multimodal_money_movements" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_quote_negotiations" ADD CONSTRAINT "multimodal_negotiation_quote_fk" FOREIGN KEY ("tenant_id","quote_id","quote_revision")
    REFERENCES "multimodal_order_versions" ("tenant_id","id","revision") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_quote_negotiations" ADD CONSTRAINT "multimodal_negotiation_enterprise_fk" FOREIGN KEY ("tenant_id","enterprise_id")
    REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_quote_negotiation_receipts" ADD CONSTRAINT "multimodal_negotiation_receipt_operation" FOREIGN KEY ("tenant_id","operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id","operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_quote_negotiation_receipts" ADD CONSTRAINT "multimodal_negotiation_receipt_record" FOREIGN KEY ("tenant_id","enterprise_id","negotiation_id")
    REFERENCES "multimodal_quote_negotiations" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_revenue_stage_approvals" ADD CONSTRAINT "multimodal_revenue_stage_charge_ref" FOREIGN KEY ("tenant_id","enterprise_id","charge_id")
    REFERENCES "multimodal_charges" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_revenue_stage_approvals" ADD CONSTRAINT "multimodal_revenue_stage_previous_ref" FOREIGN KEY ("tenant_id","enterprise_id","previous_approval_id")
    REFERENCES "multimodal_revenue_stage_approvals" ("tenant_id","enterprise_id","id")
    ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_revenue_stage_approval_receipts" ADD CONSTRAINT "multimodal_revenue_stage_receipt_operation" FOREIGN KEY ("tenant_id","operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id","operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_revenue_stage_approval_receipts" ADD CONSTRAINT "multimodal_revenue_stage_receipt_record" FOREIGN KEY ("tenant_id","enterprise_id","record_id")
    REFERENCES "multimodal_revenue_stage_approvals" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_revenue_stage_approval_receipts" ADD CONSTRAINT "multimodal_revenue_stage_receipt_charge" FOREIGN KEY ("tenant_id","enterprise_id","charge_id")
    REFERENCES "multimodal_charges" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_plan_eta_observations" ADD CONSTRAINT "multimodal_plan_eta_enterprise_fk" FOREIGN KEY ("tenant_id","enterprise_id")
    REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_plan_eta_receipts" ADD CONSTRAINT "multimodal_plan_eta_receipt_operation" FOREIGN KEY ("tenant_id","operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id","operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_plan_eta_receipts" ADD CONSTRAINT "multimodal_plan_eta_receipt_record" FOREIGN KEY ("tenant_id","enterprise_id","eta_id")
    REFERENCES "multimodal_plan_eta_observations" ("tenant_id","enterprise_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_additional_charge_bases" ADD CONSTRAINT "multimodal_additional_charge_enterprise" FOREIGN KEY ("tenant_id","enterprise_id")
    REFERENCES "multimodal_enterprises" ("tenant_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_additional_charge_bases" ADD CONSTRAINT "multimodal_additional_charge_previous" FOREIGN KEY ("tenant_id","enterprise_id","basis_id","replaces_id")
    REFERENCES "multimodal_additional_charge_bases" ("tenant_id","enterprise_id","basis_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_additional_charge_receipts" ADD CONSTRAINT "multimodal_additional_charge_receipt_operation" FOREIGN KEY ("tenant_id","operation_id")
    REFERENCES "multimodal_operation_index" ("tenant_id","operation_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "multimodal_additional_charge_receipts" ADD CONSTRAINT "multimodal_additional_charge_receipt_record" FOREIGN KEY ("tenant_id","enterprise_id","basis_id","record_id")
    REFERENCES "multimodal_additional_charge_bases" ("tenant_id","enterprise_id","basis_id","id") ON DELETE RESTRICT ON UPDATE RESTRICT;
