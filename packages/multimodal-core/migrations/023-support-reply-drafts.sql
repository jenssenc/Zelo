-- 客服答复草稿及不可变版本；原客服动作、收据和事件同一事务。
-- 正式答复、事件、收件和操作仍属原 SupportCase / multimodal_operations.communications_result。
CREATE TABLE `multimodal_support_reply_drafts` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `case_id` VARCHAR(36) NOT NULL,
  `enterprise_id` VARCHAR(36) NULL, `revision` BIGINT UNSIGNED NOT NULL, `state` VARCHAR(20) NOT NULL,
  `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`), KEY `support_reply_draft_case` (`tenant_id`,`case_id`,`updated_at`),
  CONSTRAINT `support_reply_draft_case_owner` FOREIGN KEY (`tenant_id`,`case_id`) REFERENCES `multimodal_support_cases` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_support_reply_draft_versions` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `case_id` VARCHAR(36) NOT NULL,
  `enterprise_id` VARCHAR(36) NULL, `revision` BIGINT UNSIGNED NOT NULL, `state` VARCHAR(20) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`,`revision`),
  CONSTRAINT `support_reply_draft_version_owner` FOREIGN KEY (`tenant_id`,`id`) REFERENCES `multimodal_support_reply_drafts` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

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
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`communications_result`,'$.communications.kind')) IN ('support','messages','subscription','notification','report_subscription','news_subscription','support_reply_draft'),FALSE)) OR
      (`orders_result` IS NOT NULL AND `transport_result` IS NULL AND `resource_safety_result` IS NULL AND `communications_result` IS NULL
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`orders_result`,'$.operationId'))=`operation_id`,FALSE)
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`orders_result`,'$.tenantId'))=`tenant_id`,FALSE)
        AND COALESCE(JSON_TYPE(JSON_EXTRACT(`orders_result`,'$.enterpriseId'))='NULL',FALSE)
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`orders_result`,'$.records[0].kind')) IN ('demand','share','template'),FALSE))
    ))
  ) OR (`enterprise_id` IS NULL AND `result` IS NULL AND `customer_profile_result` IS NOT NULL)) OR (`enterprise_id` IS NULL AND `result` IS NULL AND `portal_result` IS NOT NULL));
