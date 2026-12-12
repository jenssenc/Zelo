-- 退款核准业务表候选。正式迁移、原号父表和独立审计收据按中心装配核定。
CREATE TABLE `multimodal_refund_change_approvals` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `movement_id` VARCHAR(36) NOT NULL, `allocation_id` VARCHAR(36) NOT NULL, `charge_id` VARCHAR(36) NOT NULL,
  `decision_reference` VARCHAR(160) NOT NULL, `operation_id` VARCHAR(36) NOT NULL, `approved_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`),
  UNIQUE KEY `multimodal_refund_approval_reference` (`tenant_id`,`enterprise_id`,`decision_reference`),
  UNIQUE KEY `multimodal_refund_approval_operation` (`tenant_id`,`operation_id`),
  KEY `multimodal_refund_approval_movement` (`tenant_id`,`enterprise_id`,`movement_id`,`approved_at`,`id`),
  CONSTRAINT `multimodal_refund_approval_movement_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`movement_id`)
    REFERENCES `multimodal_money_movements` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_refund_approval_allocation_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`allocation_id`)
    REFERENCES `multimodal_settlement_allocations` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_refund_approval_charge_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`charge_id`)
    REFERENCES `multimodal_charges` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
