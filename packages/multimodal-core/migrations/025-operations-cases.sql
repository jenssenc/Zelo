-- 运营未分派材料，提交只关联原MM20工单；不新建操作、任务或权限账。依赖001～024，沿原操作账和当前企业外键。
CREATE TABLE `multimodal_operations_case_drafts` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `state` VARCHAR(20) NOT NULL, `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), KEY `multimodal_operations_case_draft_queue` (`tenant_id`,`enterprise_id`,`state`,`updated_at`),
  CONSTRAINT `multimodal_operations_case_draft_enterprise` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_operations_case_draft_state` CHECK (`state` IN ('draft','submitted')),
  CONSTRAINT `multimodal_operations_case_draft_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740990)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
