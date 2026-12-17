-- MM17预测及原预警处置后继草稿；依赖schema.sql的唯一optimization_result列，由PM定序，未执行。
CREATE TABLE `multimodal_capacity_forecasts` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL,
  `scope_key` VARCHAR(64) NOT NULL, `window_from` DATETIME(3) NOT NULL, `window_until` DATETIME(3) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`), KEY `multimodal_capacity_forecast_enterprise` (`tenant_id`,`enterprise_id`,`updated_at`),
  KEY `multimodal_capacity_forecast_scope` (`tenant_id`,`enterprise_id`,`scope_key`,`window_until`),
  CONSTRAINT `multimodal_capacity_forecast_enterprise_fk` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_capacity_forecast_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740990),
  CONSTRAINT `multimodal_capacity_forecast_window` CHECK (`window_until`>`window_from`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_capacity_forecast_versions` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`,`revision`),
  CONSTRAINT `multimodal_capacity_forecast_history_fk` FOREIGN KEY (`tenant_id`,`id`) REFERENCES `multimodal_capacity_forecasts` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
