-- 同原MM20工单创建事务绑定准确Webhook引用，不新增业务操作账或回填历史材料。
CREATE TABLE `multimodal_carrier_webhook_support_materials` (
  `tenant_id` VARCHAR(191) NOT NULL, `creation_operation_id` VARCHAR(36) NOT NULL,
  `support_id` VARCHAR(36) NOT NULL, `initial_revision` BIGINT UNSIGNED NOT NULL,
  `request_sha256` CHAR(64) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`creation_operation_id`),
  UNIQUE KEY `multimodal_webhook_support_material_case` (`tenant_id`,`support_id`),
  CONSTRAINT `multimodal_webhook_support_material_operation` FOREIGN KEY (`tenant_id`,`creation_operation_id`)
    REFERENCES `multimodal_operation_index` (`tenant_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_webhook_support_material_initial` FOREIGN KEY (`tenant_id`,`support_id`,`initial_revision`)
    REFERENCES `multimodal_support_versions` (`tenant_id`,`id`,`revision`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_webhook_support_material_first` CHECK (`initial_revision`=1)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
