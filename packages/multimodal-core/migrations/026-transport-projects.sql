-- 026-transport-projects：项目与合同共用原业务账的前进迁移，保留旧行和不可变版本。
CREATE TABLE `multimodal_transport_projects` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `demand_id` VARCHAR(36) NOT NULL, `source_share_id` VARCHAR(36) NOT NULL,
  `requester_user_id` VARCHAR(191) NOT NULL, `mode` VARCHAR(20) NOT NULL, `configuration_revision` BIGINT UNSIGNED NOT NULL,
  `mode_locked_at` DATETIME(3) NULL, `state` VARCHAR(32) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`), UNIQUE KEY `multimodal_project_source` (`tenant_id`,`source_share_id`),
  KEY `multimodal_project_customer` (`tenant_id`,`requester_user_id`,`state`),
  CONSTRAINT `multimodal_project_demand_fk` FOREIGN KEY (`tenant_id`,`demand_id`) REFERENCES `multimodal_order_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_project_source_fk` FOREIGN KEY (`tenant_id`,`source_share_id`) REFERENCES `multimodal_order_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_project_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740990 AND `configuration_revision` BETWEEN 1 AND 9007199254740990),
  CONSTRAINT `multimodal_project_mode` CHECK (`mode` IN ('SINGLE_LEAD','MULTI_DIRECT'))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_transport_project_versions` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`,`revision`),
  CONSTRAINT `multimodal_project_history_fk` FOREIGN KEY (`tenant_id`,`id`) REFERENCES `multimodal_transport_projects` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
