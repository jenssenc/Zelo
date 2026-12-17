-- 合并付款/受益分配后继草稿，由PM编号登记后才可进入正式迁移链；本文件不执行。
-- 共用原settlement_result；不增操作账、不更改013～018及原结果CHECK。
CREATE TABLE `multimodal_payment_orders` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `project_id` VARCHAR(36) NULL, `payer_key` VARCHAR(191) NOT NULL, `state` VARCHAR(20) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), KEY `multimodal_payment_project` (`tenant_id`,`project_id`),
  CONSTRAINT `multimodal_payment_order_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740991),
  CONSTRAINT `multimodal_payment_order_state` CHECK (`state` IN ('prepared','pending','processing','succeeded','failed','closed','unknown'))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_payment_items` (
  `tenant_id` VARCHAR(191) NOT NULL, `owner_enterprise_id` VARCHAR(36) NOT NULL, `order_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `seller_enterprise_id` VARCHAR(36) NOT NULL, `customer_id` VARCHAR(36) NOT NULL, `business_id` VARCHAR(36) NOT NULL, `receipt_movement_id` VARCHAR(36) NULL,
  PRIMARY KEY (`tenant_id`,`owner_enterprise_id`,`order_id`,`id`), UNIQUE KEY `multimodal_payment_item_receipt` (`tenant_id`,`seller_enterprise_id`,`receipt_movement_id`),
  KEY `multimodal_payment_item_seller` (`tenant_id`,`seller_enterprise_id`,`id`),
  UNIQUE KEY `multimodal_payment_item_identity` (`tenant_id`,`id`),
  KEY `multimodal_payment_item_customer_business` (`tenant_id`,`seller_enterprise_id`,`customer_id`,`business_id`),
  CONSTRAINT `multimodal_payment_item_order` FOREIGN KEY (`tenant_id`,`owner_enterprise_id`,`order_id`) REFERENCES `multimodal_payment_orders` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_payment_item_receipt_ref` FOREIGN KEY (`tenant_id`,`seller_enterprise_id`,`receipt_movement_id`) REFERENCES `multimodal_money_movements` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_payment_item_customer` FOREIGN KEY (`tenant_id`,`seller_enterprise_id`,`customer_id`) REFERENCES `multimodal_parties` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_payment_debts` (
  `tenant_id` VARCHAR(191) NOT NULL, `owner_enterprise_id` VARCHAR(36) NOT NULL, `order_id` VARCHAR(36) NOT NULL, `item_id` VARCHAR(36) NOT NULL,
  `seller_enterprise_id` VARCHAR(36) NOT NULL, `business_id` VARCHAR(36) NOT NULL, `charge_key` VARCHAR(36) NOT NULL,
  PRIMARY KEY (`tenant_id`,`owner_enterprise_id`,`order_id`,`item_id`,`charge_key`),
  KEY `multimodal_payment_debt_scope` (`tenant_id`,`seller_enterprise_id`,`business_id`,`charge_key`),
  CONSTRAINT `multimodal_payment_debt_item` FOREIGN KEY (`tenant_id`,`owner_enterprise_id`,`order_id`,`item_id`) REFERENCES `multimodal_payment_items` (`tenant_id`,`owner_enterprise_id`,`order_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_payment_observations` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL, `order_id` VARCHAR(36) NOT NULL, `source_key` CHAR(64) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), UNIQUE KEY `multimodal_payment_observation_source` (`tenant_id`,`source_key`),
  CONSTRAINT `multimodal_payment_observation_order` FOREIGN KEY (`tenant_id`,`enterprise_id`,`order_id`) REFERENCES `multimodal_payment_orders` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_payment_observation_append` CHECK (`revision` = 1)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_payment_allocation_plans` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL, `source_movement_id` VARCHAR(36) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), KEY `multimodal_payment_plan_source` (`tenant_id`,`enterprise_id`,`source_movement_id`),
  CONSTRAINT `multimodal_payment_plan_movement` FOREIGN KEY (`tenant_id`,`enterprise_id`,`source_movement_id`) REFERENCES `multimodal_money_movements` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_payment_plan_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_payment_allocation_items` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `plan_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL, `payment_movement_id` VARCHAR(36) NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`plan_id`,`id`), UNIQUE KEY `multimodal_payment_allocation_payout` (`tenant_id`,`enterprise_id`,`payment_movement_id`),
  CONSTRAINT `multimodal_payment_allocation_plan` FOREIGN KEY (`tenant_id`,`enterprise_id`,`plan_id`) REFERENCES `multimodal_payment_allocation_plans` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_payment_allocation_payout_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`payment_movement_id`) REFERENCES `multimodal_money_movements` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_payment_allocation_debts` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `plan_id` VARCHAR(36) NOT NULL, `item_id` VARCHAR(36) NOT NULL, `charge_id` VARCHAR(36) NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`plan_id`,`item_id`,`charge_id`), KEY `multimodal_payment_allocation_charge` (`tenant_id`,`enterprise_id`,`charge_id`),
  CONSTRAINT `multimodal_payment_allocation_debt_item` FOREIGN KEY (`tenant_id`,`enterprise_id`,`plan_id`,`item_id`) REFERENCES `multimodal_payment_allocation_items` (`tenant_id`,`enterprise_id`,`plan_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_payment_allocation_debt_charge` FOREIGN KEY (`tenant_id`,`enterprise_id`,`charge_id`) REFERENCES `multimodal_charges` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_payment_allocation_reversals` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL, `plan_id` VARCHAR(36) NOT NULL, `refund_id` VARCHAR(36) NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), UNIQUE KEY `multimodal_payment_reversal_refund` (`tenant_id`,`enterprise_id`,`refund_id`),
  CONSTRAINT `multimodal_payment_reversal_plan` FOREIGN KEY (`tenant_id`,`enterprise_id`,`plan_id`) REFERENCES `multimodal_payment_allocation_plans` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_payment_reversal_refund_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`refund_id`) REFERENCES `multimodal_refunds` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_payment_reversal_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
