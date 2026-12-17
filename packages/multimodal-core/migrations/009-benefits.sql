-- 企业券、积分和建议奖励；参加原租户事务与唯一操作账，依赖001～008。
CREATE TABLE `multimodal_benefit_rules` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `code` VARCHAR(64) NOT NULL, `name` VARCHAR(160) NOT NULL, `kind` VARCHAR(20) NOT NULL, `version` BIGINT UNSIGNED NOT NULL,
  `state` VARCHAR(20) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), UNIQUE KEY `multimodal_benefit_rule_version` (`tenant_id`,`enterprise_id`,`code`,`version`),
  CONSTRAINT `multimodal_benefit_rule_enterprise` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_benefit_rule_kind` CHECK (`kind` IN ('coupon','points')),
  CONSTRAINT `multimodal_benefit_rule_state` CHECK (`state` IN ('draft','published','retired','deleted')),
  CONSTRAINT `multimodal_benefit_rule_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740991 AND `version` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_coupon_issues` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `rule_id` VARCHAR(36) NOT NULL, `rule_code` VARCHAR(64) NOT NULL, `customer_id` VARCHAR(36) NOT NULL, `recipient_id` VARCHAR(191) NULL,
  `state` VARCHAR(20) NOT NULL, `valid_until` DATETIME(3) NOT NULL, `budget_amount` DECIMAL(26,2) NOT NULL,
  `reservation_id` VARCHAR(36) NULL, `source` VARCHAR(20) NOT NULL, `source_id` VARCHAR(36) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), UNIQUE KEY `multimodal_coupon_source` (`tenant_id`,`enterprise_id`,`source`,`source_id`),
  KEY `multimodal_coupon_budget` (`tenant_id`,`enterprise_id`,`rule_code`,`state`,`valid_until`),
  KEY `multimodal_coupon_customer` (`tenant_id`,`enterprise_id`,`customer_id`,`recipient_id`),
  CONSTRAINT `multimodal_coupon_rule` FOREIGN KEY (`tenant_id`,`enterprise_id`,`rule_id`) REFERENCES `multimodal_benefit_rules` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_coupon_party` FOREIGN KEY (`tenant_id`,`enterprise_id`,`customer_id`) REFERENCES `multimodal_parties` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_coupon_state` CHECK (`state` IN ('available','reserved','consumed','expired','revoked')),
  CONSTRAINT `multimodal_coupon_budget_nonnegative` CHECK (`budget_amount` >= 0),
  CONSTRAINT `multimodal_coupon_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_benefit_reservations` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `quote_id` VARCHAR(36) NOT NULL, `customer_id` VARCHAR(36) NOT NULL, `state` VARCHAR(20) NOT NULL,
  `valid_until` DATETIME(3) NOT NULL, `order_id` VARCHAR(36) NULL, `revision` BIGINT UNSIGNED NOT NULL,
  `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), UNIQUE KEY `multimodal_benefit_quote` (`tenant_id`,`enterprise_id`,`quote_id`),
  CONSTRAINT `multimodal_benefit_reservation_party` FOREIGN KEY (`tenant_id`,`enterprise_id`,`customer_id`) REFERENCES `multimodal_parties` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_benefit_reservation_state` CHECK (`state` IN ('reserved','consumed','released')),
  CONSTRAINT `multimodal_benefit_reservation_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
ALTER TABLE `multimodal_coupon_issues` ADD CONSTRAINT `multimodal_coupon_reservation` FOREIGN KEY (`tenant_id`,`enterprise_id`,`reservation_id`) REFERENCES `multimodal_benefit_reservations` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;
CREATE TABLE `multimodal_benefit_returns` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `reservation_id` VARCHAR(36) NOT NULL, `order_id` VARCHAR(36) NOT NULL, `source_id` VARCHAR(36) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), UNIQUE KEY `multimodal_benefit_return_source` (`tenant_id`,`enterprise_id`,`reservation_id`,`source_id`),
  CONSTRAINT `multimodal_benefit_return_reservation` FOREIGN KEY (`tenant_id`,`enterprise_id`,`reservation_id`) REFERENCES `multimodal_benefit_reservations` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_benefit_return_revision` CHECK (`revision` = 1)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_points_grants` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `rule_id` VARCHAR(36) NOT NULL, `rule_code` VARCHAR(64) NOT NULL, `customer_id` VARCHAR(36) NOT NULL, `user_id` VARCHAR(191) NOT NULL,
  `suggestion_id` VARCHAR(36) NOT NULL, `granted` DECIMAL(18,0) NOT NULL, `state` VARCHAR(20) NOT NULL, `valid_until` DATETIME(3) NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), UNIQUE KEY `multimodal_points_suggestion` (`tenant_id`,`enterprise_id`,`suggestion_id`),
  KEY `multimodal_points_customer` (`tenant_id`,`enterprise_id`,`customer_id`,`user_id`),
  KEY `multimodal_points_rule_budget` (`tenant_id`,`enterprise_id`,`rule_code`),
  CONSTRAINT `multimodal_points_rule` FOREIGN KEY (`tenant_id`,`enterprise_id`,`rule_id`) REFERENCES `multimodal_benefit_rules` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_points_party` FOREIGN KEY (`tenant_id`,`enterprise_id`,`customer_id`) REFERENCES `multimodal_parties` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_points_granted_nonnegative` CHECK (`granted` >= 0),
  CONSTRAINT `multimodal_points_state` CHECK (`state` IN ('active','expired','revoked')),
  CONSTRAINT `multimodal_points_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_points_ledger` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `customer_id` VARCHAR(36) NOT NULL, `user_id` VARCHAR(191) NOT NULL, `grant_id` VARCHAR(36) NOT NULL,
  `operation_id` VARCHAR(36) NOT NULL, `kind` VARCHAR(20) NOT NULL, `created_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), UNIQUE KEY `multimodal_points_action` (`tenant_id`,`enterprise_id`,`grant_id`,`operation_id`,`kind`),
  KEY `multimodal_points_ledger_customer` (`tenant_id`,`enterprise_id`,`customer_id`,`user_id`,`created_at`),
  CONSTRAINT `multimodal_points_ledger_grant` FOREIGN KEY (`tenant_id`,`enterprise_id`,`grant_id`) REFERENCES `multimodal_points_grants` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_points_ledger_kind` CHECK (`kind` IN ('earn','exchange','expire','revoke'))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_suggestion_rewards` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `suggestion_id` VARCHAR(36) NOT NULL, `customer_id` VARCHAR(36) NOT NULL, `user_id` VARCHAR(191) NOT NULL, `rule_id` VARCHAR(36) NOT NULL,
  `kind` VARCHAR(20) NOT NULL, `state` VARCHAR(20) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL,
  `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), UNIQUE KEY `multimodal_suggestion_reward_action` (`tenant_id`,`enterprise_id`,`suggestion_id`,`kind`),
  CONSTRAINT `multimodal_suggestion_reward_rule` FOREIGN KEY (`tenant_id`,`enterprise_id`,`rule_id`) REFERENCES `multimodal_benefit_rules` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_suggestion_reward_party` FOREIGN KEY (`tenant_id`,`enterprise_id`,`customer_id`) REFERENCES `multimodal_parties` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_suggestion_reward_kind` CHECK (`kind` IN ('coupon','points')),
  CONSTRAINT `multimodal_suggestion_reward_state` CHECK (`state` IN ('awarded','revoked')),
  CONSTRAINT `multimodal_suggestion_reward_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
ALTER TABLE `multimodal_operations` ADD COLUMN `benefits_result` JSON NULL;

ALTER TABLE `multimodal_operations` ADD CONSTRAINT `multimodal_operation_benefits_enterprise` CHECK (`benefits_result` IS NULL OR (`enterprise_id` IS NOT NULL AND `result` IS NOT NULL));
