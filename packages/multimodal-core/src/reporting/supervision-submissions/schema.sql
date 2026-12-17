-- 监管说明期限后继草稿；原事项/事件和operations不复制，正式序号由中心分配。
CREATE TABLE `multimodal_supervision_request_terms` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `case_id` VARCHAR(36) NOT NULL,
  `operation_id` VARCHAR(36) NOT NULL, `due_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`case_id`), UNIQUE KEY `multimodal_supervision_terms_operation` (`tenant_id`,`operation_id`),
  KEY `multimodal_supervision_terms_due` (`tenant_id`,`enterprise_id`,`due_at`),
  CONSTRAINT `multimodal_supervision_terms_case` FOREIGN KEY (`tenant_id`,`enterprise_id`,`case_id`)
    REFERENCES `multimodal_supervision_cases` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
