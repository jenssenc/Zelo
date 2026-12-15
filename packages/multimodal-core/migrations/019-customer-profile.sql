-- MM12 personal and customer address books; immutable ordered migration 019.
CREATE TABLE `multimodal_address_books` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` CHAR(64) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_addresses` (
  `tenant_id` VARCHAR(191) NOT NULL, `book_id` CHAR(64) NOT NULL, `id` CHAR(36) NOT NULL,
  `purpose` VARCHAR(20) NOT NULL, `state` VARCHAR(20) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`book_id`,`id`), KEY `address_list` (`tenant_id`,`book_id`,`purpose`,`state`,`updated_at`),
  CONSTRAINT `multimodal_address_owner` FOREIGN KEY (`tenant_id`,`book_id`) REFERENCES `multimodal_address_books` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_address_versions` (
  `tenant_id` VARCHAR(191) NOT NULL, `book_id` CHAR(64) NOT NULL, `id` CHAR(36) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`book_id`,`id`,`revision`),
  CONSTRAINT `multimodal_address_version_owner` FOREIGN KEY (`tenant_id`,`book_id`,`id`) REFERENCES `multimodal_addresses` (`tenant_id`,`book_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
-- 扩唯一原操作账，不另建操作/身份/验证表。中心同时扩原结果读取联合与审计分派。
ALTER TABLE `multimodal_operations` ADD COLUMN `customer_profile_result` JSON NULL;

ALTER TABLE `multimodal_operations`
  DROP CHECK `multimodal_operation_result_presence`,
  ADD CONSTRAINT `multimodal_operation_result_presence` CHECK ((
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
  ) OR (`enterprise_id` IS NULL AND `result` IS NULL AND `customer_profile_result` IS NOT NULL)),
  ADD CONSTRAINT `multimodal_profile_receipt_scope` CHECK (`customer_profile_result` IS NULL OR (
    `member_result` IS NULL AND `party_result` IS NULL AND `qualification_result` IS NULL AND `account_result` IS NULL AND `customer_member_result` IS NULL AND `transport_result` IS NULL AND `billing_result` IS NULL AND `resource_safety_result` IS NULL AND `communications_result` IS NULL AND `benefits_result` IS NULL AND `orders_result` IS NULL AND `plans_result` IS NULL AND `waybill_result` IS NULL AND `settlement_result` IS NULL AND `invoice_result` IS NULL AND `reporting_result` IS NULL AND `handover_result` IS NULL AND `container_result` IS NULL
    AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`customer_profile_result`,'$.operationId'))=`operation_id`,FALSE)
    AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`customer_profile_result`,'$.tenantId'))=`tenant_id`,FALSE)
    AND (
      (`enterprise_id` IS NULL AND `result` IS NULL
        AND COALESCE(JSON_TYPE(JSON_EXTRACT(`customer_profile_result`,'$.enterpriseId'))='NULL',FALSE)
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`customer_profile_result`,'$.profile.actorAudience'))='client',FALSE)
        AND ((COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`customer_profile_result`,'$.profile.kind'))='address',FALSE)
          AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`customer_profile_result`,'$.profile.book.kind'))='personal',FALSE))
          OR (COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`customer_profile_result`,'$.profile.kind'))='account',FALSE)
            AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`customer_profile_result`,'$.profile.id'))=`actor_id`,FALSE)
            AND COALESCE(JSON_TYPE(JSON_EXTRACT(`customer_profile_result`,'$.profile.book'))='NULL',FALSE))))
      OR (`enterprise_id` IS NOT NULL AND `result` IS NOT NULL AND JSON_TYPE(`result`)='OBJECT'
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`customer_profile_result`,'$.enterpriseId'))=`enterprise_id`,FALSE)
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`customer_profile_result`,'$.profile.kind'))='address',FALSE)
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`customer_profile_result`,'$.profile.book.kind'))='customer',FALSE)
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`customer_profile_result`,'$.profile.book.enterpriseId'))=`enterprise_id`,FALSE)
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`customer_profile_result`,'$.profile.actorAudience')) IN ('client','operator'),FALSE))
    )
  ));
