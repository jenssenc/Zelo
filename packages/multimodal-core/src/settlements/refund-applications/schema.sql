-- 后继申请结构草稿；由中心分配正式序号后迁入，不覆盖原退款执行表或operations检查。
CREATE TABLE `multimodal_refund_applications` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `customer_id` VARCHAR(36) NULL, `refund_id` VARCHAR(36) NOT NULL, `refund_revision` BIGINT UNSIGNED NOT NULL, `draft_hash` CHAR(64) NOT NULL,
  `state` VARCHAR(20) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `submitted_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), UNIQUE KEY `multimodal_refund_application_draft` (`tenant_id`,`enterprise_id`,`refund_id`,`refund_revision`),
  KEY `multimodal_refund_application_queue` (`tenant_id`,`enterprise_id`,`state`,`submitted_at`),
  KEY `multimodal_refund_application_customer` (`tenant_id`,`enterprise_id`,`customer_id`,`submitted_at`),
  CONSTRAINT `multimodal_refund_application_refund` FOREIGN KEY (`tenant_id`,`enterprise_id`,`refund_id`) REFERENCES `multimodal_refunds` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_refund_application_party` FOREIGN KEY (`tenant_id`,`enterprise_id`,`customer_id`) REFERENCES `multimodal_parties` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_refund_application_state` CHECK (`state` IN ('submitted','returned','withdrawn','handled')),
  CONSTRAINT `multimodal_refund_application_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740990 AND `refund_revision` BETWEEN 1 AND 9007199254740990)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
