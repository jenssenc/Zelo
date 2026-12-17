-- 已由023-support-reply-drafts登记的两张存量表；本候选仅用于仓储结构核对，不执行或重复登记。
-- 正式答复、事件、收件及存量communications_result仍属原域；033+新增领域收据另由中心登记。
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
