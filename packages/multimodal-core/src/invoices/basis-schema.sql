-- 人工核实开票依据的独立后继结构，由中心分配迁移号；不修改已冻结票据结构或原操作账。
CREATE TABLE `multimodal_invoice_verified_bases` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL, `charge_id` VARCHAR(36) NOT NULL,
  `version` BIGINT UNSIGNED NOT NULL, `replaces_id` VARCHAR(36) NULL, `revision` BIGINT UNSIGNED NOT NULL,
  `source_fingerprint` CHAR(64) NOT NULL, `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), UNIQUE KEY `multimodal_invoice_verified_version` (`tenant_id`,`enterprise_id`,`charge_id`,`version`),
  CONSTRAINT `multimodal_invoice_verified_charge` FOREIGN KEY (`tenant_id`,`enterprise_id`,`charge_id`) REFERENCES `multimodal_charges` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_invoice_verified_previous` FOREIGN KEY (`tenant_id`,`enterprise_id`,`replaces_id`) REFERENCES `multimodal_invoice_verified_bases` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
