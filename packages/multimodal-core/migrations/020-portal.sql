-- 官网内容与合作的不可变版本；原操作账追加结果分支，既有迁移保持。
CREATE TABLE `multimodal_portal_records` (
 `tenant_id` VARCHAR(191) NOT NULL, `id` CHAR(36) NOT NULL, `kind` VARCHAR(24) NOT NULL,
 `revision` BIGINT UNSIGNED NOT NULL, `state` VARCHAR(32) NOT NULL,
 `published_revision` BIGINT UNSIGNED NULL, `publication_floor_revision` BIGINT UNSIGNED NOT NULL DEFAULT 0, `availability` VARCHAR(24) NULL, `preference_user` VARCHAR(191) NULL,
 PRIMARY KEY (`tenant_id`,`id`), UNIQUE KEY `uq_portal_preference` (`tenant_id`,`preference_user`), KEY `ix_portal_kind` (`tenant_id`,`kind`,`state`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_portal_versions` (
 `tenant_id` VARCHAR(191) NOT NULL, `id` CHAR(36) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `kind` VARCHAR(24) NOT NULL,
 `owner_id` VARCHAR(191) NOT NULL, `enterprise_id` CHAR(36) NULL, `state` VARCHAR(32) NOT NULL, `title` VARCHAR(200) NOT NULL,
 `category_id` CHAR(36) NULL, `content_kind` VARCHAR(32) NULL, `publish_at` DATETIME(3) NULL, `expires_at` DATETIME(3) NULL,
 `priority` INT NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
 PRIMARY KEY (`tenant_id`,`id`,`revision`), KEY `ix_portal_owner` (`tenant_id`,`kind`,`owner_id`), KEY `ix_portal_category` (`tenant_id`,`category_id`,`content_kind`),
 CONSTRAINT `fk_portal_version_record` FOREIGN KEY (`tenant_id`,`id`) REFERENCES `multimodal_portal_records`(`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_portal_reads` (
 `tenant_id` VARCHAR(191) NOT NULL, `content_id` CHAR(36) NOT NULL, `reader_key` VARCHAR(191) NOT NULL,
 `read_day` DATE NOT NULL, `read_at` DATETIME(3) NOT NULL,
 PRIMARY KEY (`tenant_id`,`content_id`,`reader_key`,`read_day`), KEY `ix_portal_popular` (`tenant_id`,`content_id`,`read_at`),
 CONSTRAINT `fk_portal_read_content` FOREIGN KEY (`tenant_id`,`content_id`) REFERENCES `multimodal_portal_records`(`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

ALTER TABLE `multimodal_operations` ADD COLUMN `portal_result` JSON NULL;
ALTER TABLE `multimodal_operations`
  DROP CHECK `multimodal_operation_result_presence`,
  ADD CONSTRAINT `multimodal_operation_result_presence` CHECK (((
    (`enterprise_id` IS NOT NULL AND `result` IS NOT NULL AND JSON_TYPE(`result`)='OBJECT') OR
    (`enterprise_id` IS NULL AND `result` IS NULL AND (
      (`transport_result` IS NOT NULL AND `resource_safety_result` IS NULL AND `orders_result` IS NULL AND `communications_result` IS NULL
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`transport_result`,'$.operationId'))=`operation_id`,FALSE)
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`transport_result`,'$.record.tenantId'))=`tenant_id`,FALSE)
        AND COALESCE(JSON_TYPE(JSON_EXTRACT(`transport_result`,'$.record.enterpriseId'))='NULL',FALSE)
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`transport_result`,'$.record.kind')) IN ('node','reference_route'),FALSE)) OR
      (`resource_safety_result` IS NOT NULL AND `transport_result` IS NULL AND `orders_result` IS NULL AND `communications_result` IS NULL
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`resource_safety_result`,'$.operationId'))=`operation_id`,FALSE)
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`resource_safety_result`,'$.safety.tenantId'))=`tenant_id`,FALSE)
        AND COALESCE(JSON_TYPE(JSON_EXTRACT(`resource_safety_result`,'$.safety.enterpriseId'))='NULL',FALSE)
        AND COALESCE(JSON_TYPE(JSON_EXTRACT(`resource_safety_result`,'$.safety.data'))='OBJECT',FALSE)) OR
      (`communications_result` IS NOT NULL AND `transport_result` IS NULL AND `resource_safety_result` IS NULL AND `orders_result` IS NULL
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`communications_result`,'$.operationId'))=`operation_id`,FALSE)
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`communications_result`,'$.tenantId'))=`tenant_id`,FALSE)
        AND COALESCE(JSON_TYPE(JSON_EXTRACT(`communications_result`,'$.enterpriseId'))='NULL',FALSE)
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`communications_result`,'$.communications.kind')) IN ('support','messages','subscription'),FALSE)) OR
      (`orders_result` IS NOT NULL AND `transport_result` IS NULL AND `resource_safety_result` IS NULL AND `communications_result` IS NULL
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`orders_result`,'$.operationId'))=`operation_id`,FALSE)
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`orders_result`,'$.tenantId'))=`tenant_id`,FALSE)
        AND COALESCE(JSON_TYPE(JSON_EXTRACT(`orders_result`,'$.enterpriseId'))='NULL',FALSE)
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`orders_result`,'$.records[0].kind')) IN ('demand','share','template'),FALSE))
    ))
  ) OR (`enterprise_id` IS NULL AND `result` IS NULL AND `customer_profile_result` IS NOT NULL)) OR (`enterprise_id` IS NULL AND `result` IS NULL AND `portal_result` IS NOT NULL)),
  ADD CONSTRAINT `multimodal_portal_receipt_scope` CHECK (`portal_result` IS NULL OR (
    `member_result` IS NULL AND `party_result` IS NULL AND `qualification_result` IS NULL AND `account_result` IS NULL AND `customer_member_result` IS NULL AND `transport_result` IS NULL AND `billing_result` IS NULL AND `resource_safety_result` IS NULL AND `communications_result` IS NULL AND `benefits_result` IS NULL AND `orders_result` IS NULL AND `plans_result` IS NULL AND `waybill_result` IS NULL AND `settlement_result` IS NULL AND `invoice_result` IS NULL AND `reporting_result` IS NULL AND `handover_result` IS NULL AND `container_result` IS NULL AND `customer_profile_result` IS NULL
    AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`portal_result`,'$.operationId'))=`operation_id`,FALSE)
    AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`portal_result`,'$.tenantId'))=`tenant_id`,FALSE)
    AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`portal_result`,'$.domain'))='portal',FALSE)
    AND ((`enterprise_id` IS NULL AND `result` IS NULL AND COALESCE(JSON_TYPE(JSON_EXTRACT(`portal_result`,'$.enterpriseId'))='NULL',FALSE))
      OR (`enterprise_id` IS NOT NULL AND `result` IS NOT NULL AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`portal_result`,'$.enterpriseId'))=`enterprise_id`,FALSE)))
  ));
