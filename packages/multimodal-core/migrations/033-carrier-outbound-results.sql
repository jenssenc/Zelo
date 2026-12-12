-- 原出站请求和双方结果的独立持久记录；业务操作仍引用原领域收据，尝试/租约仍由AsyncJob管理。
-- 只新增固定关联表，不给multimodal_operations追加结果列。JSON在读写边界由同源Zod合同完整校验。
CREATE TABLE `multimodal_carrier_command_requests` (
  `tenant_id` VARCHAR(191) NOT NULL, `operation_id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL,
  `connection_id` VARCHAR(36) NOT NULL, `execution_id` VARCHAR(191) NOT NULL, `action_key` VARCHAR(191) NOT NULL,
  `event_id` VARCHAR(191) NULL, `prepared_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`operation_id`), UNIQUE KEY `carrier_command_execution` (`tenant_id`,`execution_id`),
  KEY `carrier_command_window` (`tenant_id`,`connection_id`,`prepared_at`,`operation_id`), KEY `carrier_command_event` (`tenant_id`,`event_id`),
  CONSTRAINT `multimodal_carrier_command_requests_fk_1` FOREIGN KEY (`tenant_id`,`connection_id`) REFERENCES `multimodal_carrier_connections` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_carrier_event_requests` (
  `tenant_id` VARCHAR(191) NOT NULL, `operation_id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL,
  `connection_id` VARCHAR(36) NOT NULL, `execution_id` VARCHAR(191) NOT NULL, `action_key` VARCHAR(191) NOT NULL,
  `event_id` VARCHAR(191) NOT NULL, `outbox_id` VARCHAR(36) NOT NULL, `prepared_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`operation_id`), UNIQUE KEY `carrier_event_request_execution` (`tenant_id`,`execution_id`),
  UNIQUE KEY `carrier_event_request_outbox` (`tenant_id`,`outbox_id`), KEY `carrier_event_request_event` (`tenant_id`,`event_id`),
  CONSTRAINT `multimodal_carrier_event_requests_fk_1` FOREIGN KEY (`tenant_id`,`connection_id`) REFERENCES `multimodal_carrier_connections` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_carrier_event_requests_fk_2` FOREIGN KEY (`tenant_id`,`outbox_id`) REFERENCES `multimodal_carrier_outbox` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_carrier_result_heads` (
  `tenant_id` VARCHAR(191) NOT NULL, `operation_id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL,
  `connection_id` VARCHAR(36) NOT NULL, `execution_id` VARCHAR(191) NOT NULL, `action_key` VARCHAR(191) NOT NULL,
  `outbox_id` VARCHAR(36) NULL, `revision` BIGINT UNSIGNED NOT NULL, `binding` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`operation_id`), UNIQUE KEY `carrier_result_execution` (`tenant_id`,`execution_id`),
  UNIQUE KEY `carrier_result_outbox` (`tenant_id`,`outbox_id`),
  KEY `carrier_result_connection` (`tenant_id`,`connection_id`),
  CONSTRAINT `multimodal_carrier_result_heads_fk_1` FOREIGN KEY (`tenant_id`,`connection_id`) REFERENCES `multimodal_carrier_connections` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_carrier_result_heads_fk_2` FOREIGN KEY (`tenant_id`,`outbox_id`) REFERENCES `multimodal_carrier_outbox` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_carrier_result_versions` (
  `tenant_id` VARCHAR(191) NOT NULL, `operation_id` VARCHAR(36) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL,
  `attempt` INT UNSIGNED NOT NULL, `fence` BIGINT UNSIGNED NOT NULL, `recorded_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`operation_id`,`revision`),
  CONSTRAINT `multimodal_carrier_result_versions_fk_1` FOREIGN KEY (`tenant_id`,`operation_id`) REFERENCES `multimodal_carrier_result_heads` (`tenant_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
