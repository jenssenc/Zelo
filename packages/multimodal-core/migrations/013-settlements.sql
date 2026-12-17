-- 多式联运Settlement正式迁移；参加原操作账，结构追加后不回写历史迁移。
CREATE TABLE `multimodal_trade_links` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `fingerprint` CHAR(64) NOT NULL, `created_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_charges` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL, `trade_id` VARCHAR(36) NOT NULL, `confirmed_trade_id` VARCHAR(36) NULL,
  `business_kind` VARCHAR(20) NOT NULL, `business_id` VARCHAR(36) NOT NULL, `source_kind` VARCHAR(20) NOT NULL, `source_id` VARCHAR(36) NOT NULL, `source_line` VARCHAR(80) NOT NULL,
  `counterparty_id` VARCHAR(36) NOT NULL, `direction` VARCHAR(20) NOT NULL, `state` VARCHAR(20) NOT NULL, `due_at` DATETIME(3) NOT NULL, `occurred_at` DATETIME(3) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), UNIQUE KEY `multimodal_charge_source` (`tenant_id`,`enterprise_id`,`source_kind`,`source_id`,`source_line`),
  UNIQUE KEY `multimodal_charge_trade_book` (`tenant_id`,`enterprise_id`,`trade_id`), KEY `multimodal_charge_business` (`tenant_id`,`enterprise_id`,`business_kind`,`business_id`),
  KEY `multimodal_charge_counterparty` (`tenant_id`,`enterprise_id`,`counterparty_id`,`direction`,`due_at`),
  CONSTRAINT `multimodal_charge_trade` FOREIGN KEY (`tenant_id`,`confirmed_trade_id`) REFERENCES `multimodal_trade_links` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_charge_party` FOREIGN KEY (`tenant_id`,`enterprise_id`,`counterparty_id`) REFERENCES `multimodal_parties` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_actual_charge_state` CHECK (`state` IN ('draft','confirmed','void')),
  CONSTRAINT `multimodal_actual_trade_confirmed` CHECK ((`state` = 'confirmed' AND `confirmed_trade_id` IS NOT NULL AND `confirmed_trade_id` = `trade_id`) OR (`state` <> 'confirmed' AND `confirmed_trade_id` IS NULL)),
  CONSTRAINT `multimodal_actual_charge_direction` CHECK (`direction` IN ('receivable','payable')),
  CONSTRAINT `multimodal_actual_charge_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_charge_adjustments` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL, `charge_id` VARCHAR(36) NOT NULL,
  `source_id` VARCHAR(36) NOT NULL, `kind` VARCHAR(20) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL,
  `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), UNIQUE KEY `multimodal_charge_adjustment_source` (`tenant_id`,`enterprise_id`,`charge_id`,`source_id`),
  CONSTRAINT `multimodal_adjustment_charge` FOREIGN KEY (`tenant_id`,`enterprise_id`,`charge_id`) REFERENCES `multimodal_charges` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_charge_adjustment_kind` CHECK (`kind` IN ('debit','credit')),
  CONSTRAINT `multimodal_charge_adjustment_append` CHECK (`revision` = 1)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_revenue_recognitions` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL, `charge_id` VARCHAR(36) NOT NULL,
  `performance_id` VARCHAR(36) NOT NULL, `original_id` VARCHAR(36) NULL, `kind` VARCHAR(20) NOT NULL, `recognized_at` DATETIME(3) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), KEY `multimodal_revenue_charge` (`tenant_id`,`enterprise_id`,`charge_id`,`performance_id`),
  KEY `multimodal_revenue_period` (`tenant_id`,`enterprise_id`,`recognized_at`),
  CONSTRAINT `multimodal_revenue_charge_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`charge_id`) REFERENCES `multimodal_charges` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_revenue_original` FOREIGN KEY (`tenant_id`,`enterprise_id`,`original_id`) REFERENCES `multimodal_revenue_recognitions` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_revenue_kind` CHECK (`kind` IN ('recognize','reverse')),
  CONSTRAINT `multimodal_revenue_append` CHECK (`revision` = 1)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_money_movements` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `counterparty_id` VARCHAR(36) NOT NULL, `business_kind` VARCHAR(20) NULL, `business_id` VARCHAR(36) NULL, `account_id` VARCHAR(36) NOT NULL,
  `kind` VARCHAR(20) NOT NULL, `state` VARCHAR(20) NOT NULL, `amount` DECIMAL(26,2) NOT NULL, `bank_reference` VARCHAR(191) NULL, `occurred_at` DATETIME(3) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), UNIQUE KEY `multimodal_money_bank_reference` (`tenant_id`,`enterprise_id`,`account_id`,`kind`,`bank_reference`),
  KEY `multimodal_money_counterparty` (`tenant_id`,`enterprise_id`,`counterparty_id`,`kind`), KEY `multimodal_money_business` (`tenant_id`,`enterprise_id`,`business_kind`,`business_id`),
  CONSTRAINT `multimodal_money_party` FOREIGN KEY (`tenant_id`,`enterprise_id`,`counterparty_id`) REFERENCES `multimodal_parties` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_money_account` FOREIGN KEY (`tenant_id`,`enterprise_id`,`account_id`) REFERENCES `multimodal_settlement_accounts` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_money_kind` CHECK (`kind` IN ('receipt','payment')),
  CONSTRAINT `multimodal_money_state` CHECK (`state` IN ('pending','unknown','confirmed','rejected')),
  CONSTRAINT `multimodal_money_positive` CHECK (`amount` > 0),
  CONSTRAINT `multimodal_money_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_refunds` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL, `movement_id` VARCHAR(36) NOT NULL,
  `account_id` VARCHAR(36) NOT NULL, `source_id` VARCHAR(36) NOT NULL, `state` VARCHAR(20) NOT NULL, `amount` DECIMAL(26,2) NOT NULL,
  `result_reference` VARCHAR(191) NULL, `revision` BIGINT UNSIGNED NOT NULL, `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), UNIQUE KEY `multimodal_refund_result` (`tenant_id`,`enterprise_id`,`account_id`,`result_reference`),
  KEY `multimodal_refund_movement` (`tenant_id`,`enterprise_id`,`movement_id`,`state`), KEY `multimodal_refund_source` (`tenant_id`,`enterprise_id`,`source_id`),
  CONSTRAINT `multimodal_refund_movement_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`movement_id`) REFERENCES `multimodal_money_movements` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_refund_account` FOREIGN KEY (`tenant_id`,`enterprise_id`,`account_id`) REFERENCES `multimodal_settlement_accounts` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_refund_state` CHECK (`state` IN ('draft','reserved','unknown','succeeded','failed','cancelled')),
  CONSTRAINT `multimodal_refund_positive` CHECK (`amount` > 0),
  CONSTRAINT `multimodal_refund_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_settlement_allocations` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `movement_id` VARCHAR(36) NOT NULL, `charge_id` VARCHAR(36) NOT NULL, `original_id` VARCHAR(36) NULL, `refund_id` VARCHAR(36) NULL,
  `kind` VARCHAR(20) NOT NULL, `amount` DECIMAL(26,2) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL,
  `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), UNIQUE KEY `multimodal_refund_allocation_once` (`tenant_id`,`enterprise_id`,`refund_id`,`original_id`),
  KEY `multimodal_allocation_movement` (`tenant_id`,`enterprise_id`,`movement_id`), KEY `multimodal_allocation_charge` (`tenant_id`,`enterprise_id`,`charge_id`),
  CONSTRAINT `multimodal_allocation_movement_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`movement_id`) REFERENCES `multimodal_money_movements` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_allocation_charge_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`charge_id`) REFERENCES `multimodal_charges` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_allocation_original_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`original_id`) REFERENCES `multimodal_settlement_allocations` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_allocation_refund_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`refund_id`) REFERENCES `multimodal_refunds` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_allocation_kind` CHECK (`kind` IN ('allocate','correction','refund')),
  CONSTRAINT `multimodal_allocation_positive` CHECK (`amount` > 0),
  CONSTRAINT `multimodal_allocation_append` CHECK (`revision` = 1)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_statements` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `counterparty_id` VARCHAR(36) NOT NULL, `direction` VARCHAR(20) NOT NULL, `state` VARCHAR(20) NOT NULL, `replaces_id` VARCHAR(36) NULL,
  `amount` DECIMAL(26,2) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), KEY `multimodal_statement_party` (`tenant_id`,`enterprise_id`,`counterparty_id`,`direction`),
  CONSTRAINT `multimodal_statement_party_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`counterparty_id`) REFERENCES `multimodal_parties` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_statement_replaces` FOREIGN KEY (`tenant_id`,`enterprise_id`,`replaces_id`) REFERENCES `multimodal_statements` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_statement_state` CHECK (`state` IN ('draft','pending','disputed','confirmed','superseded')),
  CONSTRAINT `multimodal_statement_direction` CHECK (`direction` IN ('receivable','payable')),
  CONSTRAINT `multimodal_statement_positive` CHECK (`amount` > 0),
  CONSTRAINT `multimodal_statement_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_statement_items` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `statement_id` VARCHAR(36) NOT NULL, `charge_id` VARCHAR(36) NOT NULL, `amount` DECIMAL(26,2) NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`statement_id`,`charge_id`), KEY `multimodal_statement_item_charge` (`tenant_id`,`enterprise_id`,`charge_id`),
  CONSTRAINT `multimodal_statement_item_statement` FOREIGN KEY (`tenant_id`,`enterprise_id`,`statement_id`) REFERENCES `multimodal_statements` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_statement_item_charge_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`charge_id`) REFERENCES `multimodal_charges` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_statement_item_positive` CHECK (`amount` > 0)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_cost_allocations` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `source_id` VARCHAR(36) NOT NULL, `replaces_id` VARCHAR(36) NULL, `category` VARCHAR(20) NOT NULL, `amount` DECIMAL(26,2) NOT NULL, `occurred_at` DATETIME(3) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), UNIQUE KEY `multimodal_direct_cost_source` (`tenant_id`,`enterprise_id`,`source_id`),
  UNIQUE KEY `multimodal_direct_cost_replacement` (`tenant_id`,`enterprise_id`,`replaces_id`),
  CONSTRAINT `multimodal_direct_cost_original` FOREIGN KEY (`tenant_id`,`enterprise_id`,`replaces_id`) REFERENCES `multimodal_cost_allocations` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_direct_cost_enterprise` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_direct_cost_positive` CHECK (`amount` > 0),
  CONSTRAINT `multimodal_direct_cost_append` CHECK (`revision` = 1)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_cost_items` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `cost_id` VARCHAR(36) NOT NULL,
  `business_kind` VARCHAR(20) NOT NULL, `business_id` VARCHAR(36) NOT NULL, `amount` DECIMAL(26,2) NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`cost_id`,`business_kind`,`business_id`), KEY `multimodal_cost_item_business` (`tenant_id`,`enterprise_id`,`business_kind`,`business_id`),
  CONSTRAINT `multimodal_cost_item_source` FOREIGN KEY (`tenant_id`,`enterprise_id`,`cost_id`) REFERENCES `multimodal_cost_allocations` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_cost_item_nonnegative` CHECK (`amount` >= 0)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_closeouts` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `business_kind` VARCHAR(20) NOT NULL, `business_id` VARCHAR(36) NOT NULL, `version` BIGINT UNSIGNED NOT NULL, `financial_state` VARCHAR(20) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), UNIQUE KEY `multimodal_closeout_version` (`tenant_id`,`enterprise_id`,`business_kind`,`business_id`,`version`),
  CONSTRAINT `multimodal_closeout_enterprise` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_closeout_state` CHECK (`financial_state` IN ('open','settled')),
  CONSTRAINT `multimodal_closeout_append` CHECK (`revision` = 1 AND `version` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_reconciliation_drafts` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL, `movement_id` VARCHAR(36) NOT NULL,
  `statement_id` VARCHAR(36) NULL, `counterparty_id` VARCHAR(36) NOT NULL, `direction` VARCHAR(20) NOT NULL, `replaces_id` VARCHAR(36) NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), UNIQUE KEY `multimodal_reconciliation_replacement` (`tenant_id`,`enterprise_id`,`replaces_id`),
  KEY `multimodal_reconciliation_movement` (`tenant_id`,`enterprise_id`,`movement_id`),
  CONSTRAINT `multimodal_reconciliation_movement_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`movement_id`) REFERENCES `multimodal_money_movements` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_reconciliation_statement_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`statement_id`) REFERENCES `multimodal_statements` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_reconciliation_previous` FOREIGN KEY (`tenant_id`,`enterprise_id`,`replaces_id`) REFERENCES `multimodal_reconciliation_drafts` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_reconciliation_append` CHECK (`revision` = 1), CONSTRAINT `multimodal_reconciliation_direction` CHECK (`direction` IN ('receivable','payable'))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_reconciliation_candidates` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `draft_id` VARCHAR(36) NOT NULL, `charge_id` VARCHAR(36) NOT NULL,
  `business_kind` VARCHAR(20) NOT NULL, `business_id` VARCHAR(36) NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`draft_id`,`charge_id`), KEY `multimodal_reconciliation_business` (`tenant_id`,`enterprise_id`,`business_id`),
  CONSTRAINT `multimodal_reconciliation_candidate_draft` FOREIGN KEY (`tenant_id`,`enterprise_id`,`draft_id`) REFERENCES `multimodal_reconciliation_drafts` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_reconciliation_candidate_charge` FOREIGN KEY (`tenant_id`,`enterprise_id`,`charge_id`) REFERENCES `multimodal_charges` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
ALTER TABLE `multimodal_operations` ADD COLUMN `settlement_result` JSON NULL;
ALTER TABLE `multimodal_operations` ADD CONSTRAINT `multimodal_operation_settlement_enterprise` CHECK (`settlement_result` IS NULL OR (`enterprise_id` IS NOT NULL AND `result` IS NOT NULL));
