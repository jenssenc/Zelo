-- 需求、询价、报价和合同的正式独立迁移；保留原公共操作分支、不可变历史和唯一份额成交。
ALTER TABLE `multimodal_operations`
  ADD COLUMN `orders_result` JSON NULL,
  DROP CHECK `multimodal_operation_result_presence`,
  ADD CONSTRAINT `multimodal_operation_result_presence` CHECK (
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
  );

CREATE TABLE `multimodal_order_records` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `kind` VARCHAR(20) NOT NULL,
  `enterprise_id` VARCHAR(36) NULL, `requester_user_id` VARCHAR(191) NOT NULL, `customer_id` VARCHAR(36) NULL,
  `demand_id` VARCHAR(36) NULL, `share_id` VARCHAR(36) NULL, `order_id` VARCHAR(36) NULL,
  `state` VARCHAR(32) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `updated_at` DATETIME(3) NOT NULL,
  `inquiry_key` VARCHAR(36) NULL, `received_share_id` VARCHAR(36) NULL, `accepted_share_id` VARCHAR(36) NULL,
  `quote_inquiry_id` VARCHAR(36) NULL, `quote_version` BIGINT UNSIGNED NULL, `template_id` VARCHAR(36) NULL, `template_batch` INT UNSIGNED NULL,
  PRIMARY KEY (`tenant_id`,`id`),
  UNIQUE KEY `multimodal_order_kind` (`tenant_id`,`id`,`kind`),
  UNIQUE KEY `multimodal_inquiry_enterprise` (`tenant_id`,`enterprise_id`,`inquiry_key`),
  UNIQUE KEY `multimodal_received_order` (`tenant_id`,`enterprise_id`,`received_share_id`),
  UNIQUE KEY `multimodal_share_acceptance` (`tenant_id`,`accepted_share_id`),
  UNIQUE KEY `multimodal_quote_version` (`tenant_id`,`quote_inquiry_id`,`quote_version`),
  UNIQUE KEY `multimodal_recurring_batch` (`tenant_id`,`template_id`,`template_batch`),
  KEY `multimodal_orders_customer` (`tenant_id`,`requester_user_id`,`kind`,`state`),
  KEY `multimodal_orders_enterprise` (`tenant_id`,`enterprise_id`,`kind`,`state`),
  KEY `multimodal_orders_demand` (`tenant_id`,`demand_id`,`kind`),
  KEY `multimodal_orders_share` (`tenant_id`,`share_id`,`kind`),
  KEY `multimodal_orders_delivery` (`tenant_id`,`order_id`,`kind`),
  CONSTRAINT `multimodal_order_enterprise_fk` FOREIGN KEY (`tenant_id`,`enterprise_id`)
    REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_order_customer_fk` FOREIGN KEY (`tenant_id`,`enterprise_id`,`customer_id`)
    REFERENCES `multimodal_parties` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_order_owner_presence` CHECK (
    (`kind` IN ('demand','share','template') AND `enterprise_id` IS NULL) OR (`kind` IN ('inquiry','quote','order','delivery') AND `enterprise_id` IS NOT NULL)),
  CONSTRAINT `multimodal_order_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740990),
  CONSTRAINT `multimodal_order_acceptance_presence` CHECK (
    (`accepted_share_id` IS NULL AND NOT (`kind`='order' AND `state`='customer_confirmed')) OR
    (`accepted_share_id` IS NOT NULL AND `kind`='order' AND `share_id` IS NOT NULL AND `share_id`=`accepted_share_id` AND `state` IN ('customer_confirmed','cancelled'))),
  CONSTRAINT `multimodal_order_quote_presence` CHECK ((`kind`='quote' AND `quote_inquiry_id` IS NOT NULL AND `quote_version` IS NOT NULL) OR (`kind`<>'quote' AND `quote_inquiry_id` IS NULL AND `quote_version` IS NULL)),
  CONSTRAINT `multimodal_order_inquiry_presence` CHECK ((`kind`='inquiry' AND `inquiry_key` IS NOT NULL AND `share_id` IS NOT NULL AND `inquiry_key`=`share_id`) OR (`kind`<>'inquiry' AND `inquiry_key` IS NULL)),
  CONSTRAINT `multimodal_order_received_presence` CHECK ((`kind`='order' AND `received_share_id` IS NOT NULL AND `share_id` IS NOT NULL AND `received_share_id`=`share_id`) OR (`kind`<>'order' AND `received_share_id` IS NULL)),
  CONSTRAINT `multimodal_order_batch_presence` CHECK ((`template_id` IS NULL AND `template_batch` IS NULL) OR (`kind`='demand' AND `template_id` IS NOT NULL AND `template_batch` BETWEEN 1 AND 1000))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `multimodal_order_versions` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `kind` VARCHAR(20) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`,`revision`),
  CONSTRAINT `multimodal_order_version_record_fk` FOREIGN KEY (`tenant_id`,`id`,`kind`)
    REFERENCES `multimodal_order_records` (`tenant_id`,`id`,`kind`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `multimodal_order_references` (
  `tenant_id` VARCHAR(191) NOT NULL, `source_id` VARCHAR(36) NOT NULL, `source_revision` BIGINT UNSIGNED NOT NULL,
  `target_id` VARCHAR(36) NOT NULL, `target_revision` BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (`tenant_id`,`source_id`,`source_revision`,`target_id`),
  KEY `multimodal_order_ref_target` (`tenant_id`,`target_id`,`target_revision`),
  CONSTRAINT `multimodal_order_ref_source_fk` FOREIGN KEY (`tenant_id`,`source_id`,`source_revision`)
    REFERENCES `multimodal_order_versions` (`tenant_id`,`id`,`revision`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_order_ref_target_fk` FOREIGN KEY (`tenant_id`,`target_id`,`target_revision`)
    REFERENCES `multimodal_order_versions` (`tenant_id`,`id`,`revision`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
