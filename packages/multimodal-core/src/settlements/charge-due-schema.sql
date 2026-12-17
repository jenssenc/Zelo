-- 无编号前进候选：到期待核保存 NULL，已确认期限原值不回填；正式登记后再启用新写入。
ALTER TABLE `multimodal_charges` MODIFY COLUMN `due_at` DATETIME(3) NULL;

CREATE TABLE `multimodal_charge_due_versions` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `charge_id` VARCHAR(36) NOT NULL,
  `id` VARCHAR(36) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `previous_id` VARCHAR(36) NULL,
  `source_reference` VARCHAR(160) NOT NULL, `due_at` DATETIME(3) NOT NULL, `created_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`charge_id`,`id`),
  UNIQUE KEY `multimodal_charge_due_identity` (`tenant_id`,`enterprise_id`,`id`),
  UNIQUE KEY `multimodal_charge_due_revision` (`tenant_id`,`enterprise_id`,`charge_id`,`revision`),
  UNIQUE KEY `multimodal_charge_due_reference` (`tenant_id`,`enterprise_id`,`charge_id`,`source_reference`),
  UNIQUE KEY `multimodal_charge_due_successor` (`tenant_id`,`enterprise_id`,`charge_id`,`previous_id`),
  KEY `multimodal_charge_due_cutoff` (`tenant_id`,`enterprise_id`,`charge_id`,`created_at`,`revision`),
  CONSTRAINT `multimodal_charge_due_charge` FOREIGN KEY (`tenant_id`,`enterprise_id`,`charge_id`)
    REFERENCES `multimodal_charges` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_charge_due_previous` FOREIGN KEY (`tenant_id`,`enterprise_id`,`charge_id`,`previous_id`)
    REFERENCES `multimodal_charge_due_versions` (`tenant_id`,`enterprise_id`,`charge_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_charge_due_version` CHECK (`revision` BETWEEN 1 AND 9007199254740991 AND
    ((`revision` = 1 AND `previous_id` IS NULL) OR (`revision` > 1 AND `previous_id` IS NOT NULL AND `previous_id` <> `id`)))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
