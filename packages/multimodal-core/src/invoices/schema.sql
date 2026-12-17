-- 由PM统一迁入正式迁移；草稿不被运行入口读取。票据仍复用原操作账与企业事务。
CREATE TABLE `multimodal_invoice_documents` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `identity_key` CHAR(64) NOT NULL, `fingerprint` CHAR(64) NOT NULL,
  `created_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL, PRIMARY KEY (`tenant_id`,`id`), UNIQUE KEY `multimodal_invoice_identity` (`tenant_id`,`identity_key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_invoice_document_lines` (
  `tenant_id` VARCHAR(191) NOT NULL, `document_id` VARCHAR(36) NOT NULL, `line_id` VARCHAR(80) NOT NULL, `colour` VARCHAR(10) NOT NULL,
  `original_document_id` VARCHAR(36) NULL, `original_line_id` VARCHAR(80) NULL,
  PRIMARY KEY (`tenant_id`,`document_id`,`line_id`), KEY `multimodal_invoice_original_document` (`tenant_id`,`original_document_id`,`colour`),
  CONSTRAINT `multimodal_invoice_document_line_ref` FOREIGN KEY (`tenant_id`,`document_id`) REFERENCES `multimodal_invoice_documents` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_invoice_requests` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL, `counterparty_id` VARCHAR(36) NOT NULL,
  `colour` VARCHAR(10) NOT NULL, `state` VARCHAR(20) NOT NULL, `external_operation_id` VARCHAR(36) NULL, `document_id` VARCHAR(36) NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), UNIQUE KEY `multimodal_invoice_external_operation` (`tenant_id`,`external_operation_id`),
  KEY `multimodal_invoice_request_party` (`tenant_id`,`enterprise_id`,`counterparty_id`,`state`),
  CONSTRAINT `multimodal_invoice_request_party_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`counterparty_id`) REFERENCES `multimodal_parties` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_invoice_request_document` FOREIGN KEY (`tenant_id`,`document_id`) REFERENCES `multimodal_invoice_documents` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_invoice_request_colour` CHECK (`colour` IN ('blue','red')),
  CONSTRAINT `multimodal_invoice_request_state` CHECK (`state` IN ('draft','submitted','returned','approved','issuing','unknown','completed','failed','withdrawn')),
  CONSTRAINT `multimodal_invoice_request_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_invoice_request_lines` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `request_id` VARCHAR(36) NOT NULL, `line_number` INT NOT NULL,
  `charge_id` VARCHAR(36) NOT NULL, `original_allocation_id` VARCHAR(36) NULL, `original_document_id` VARCHAR(36) NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`request_id`,`line_number`), KEY `multimodal_invoice_request_charge` (`tenant_id`,`enterprise_id`,`charge_id`),
  KEY `multimodal_invoice_request_original` (`tenant_id`,`enterprise_id`,`original_allocation_id`),
  KEY `multimodal_invoice_request_raw_original` (`tenant_id`,`enterprise_id`,`original_document_id`),
  CONSTRAINT `multimodal_invoice_request_raw_ref` FOREIGN KEY (`tenant_id`,`original_document_id`) REFERENCES `multimodal_invoice_documents` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_invoice_request_line_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`request_id`) REFERENCES `multimodal_invoice_requests` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_invoice_request_charge_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`charge_id`) REFERENCES `multimodal_charges` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_invoice_books` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL, `document_id` VARCHAR(36) NOT NULL,
  `counterparty_id` VARCHAR(36) NOT NULL, `direction` VARCHAR(20) NOT NULL, `request_id` VARCHAR(36) NULL, `state` VARCHAR(20) NOT NULL, `active_match_id` VARCHAR(36) NULL,
  `active_transcription_id` VARCHAR(36) NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), UNIQUE KEY `multimodal_invoice_one_book` (`tenant_id`,`enterprise_id`,`document_id`),
  UNIQUE KEY `multimodal_invoice_request_result` (`tenant_id`,`enterprise_id`,`request_id`), KEY `multimodal_invoice_book_party` (`tenant_id`,`enterprise_id`,`counterparty_id`,`direction`),
  CONSTRAINT `multimodal_invoice_book_document` FOREIGN KEY (`tenant_id`,`document_id`) REFERENCES `multimodal_invoice_documents` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_invoice_book_party_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`counterparty_id`) REFERENCES `multimodal_parties` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_invoice_book_request` FOREIGN KEY (`tenant_id`,`enterprise_id`,`request_id`) REFERENCES `multimodal_invoice_requests` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_invoice_book_state` CHECK (`state` IN ('quarantined','matched','corrected','voided')),
  CONSTRAINT `multimodal_invoice_book_direction` CHECK (`direction` IN ('outgoing','incoming')),
  CONSTRAINT `multimodal_invoice_book_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_invoice_book_charges` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `book_id` VARCHAR(36) NOT NULL, `charge_id` VARCHAR(36) NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`book_id`,`charge_id`), KEY `multimodal_invoice_affected_charge` (`tenant_id`,`enterprise_id`,`charge_id`),
  CONSTRAINT `multimodal_invoice_affected_book` FOREIGN KEY (`tenant_id`,`enterprise_id`,`book_id`) REFERENCES `multimodal_invoice_books` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_invoice_affected_charge_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`charge_id`) REFERENCES `multimodal_charges` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_invoice_matches` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL, `book_id` VARCHAR(36) NOT NULL,
  `document_id` VARCHAR(36) NOT NULL, `replaces_match_id` VARCHAR(36) NULL, `revision` BIGINT UNSIGNED NOT NULL,
  `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), KEY `multimodal_invoice_match_book` (`tenant_id`,`enterprise_id`,`book_id`),
  CONSTRAINT `multimodal_invoice_match_book_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`book_id`) REFERENCES `multimodal_invoice_books` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_invoice_match_original` FOREIGN KEY (`tenant_id`,`enterprise_id`,`replaces_match_id`) REFERENCES `multimodal_invoice_matches` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_invoice_match_append` CHECK (`revision` = 1)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_invoice_allocations` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL, `book_id` VARCHAR(36) NOT NULL,
  `match_id` VARCHAR(36) NOT NULL, `document_id` VARCHAR(36) NOT NULL, `charge_id` VARCHAR(36) NOT NULL, `original_allocation_id` VARCHAR(36) NULL,
  `colour` VARCHAR(10) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), KEY `multimodal_invoice_allocation_charge` (`tenant_id`,`enterprise_id`,`charge_id`),
  KEY `multimodal_invoice_allocation_original` (`tenant_id`,`enterprise_id`,`original_allocation_id`),
  CONSTRAINT `multimodal_invoice_allocation_match` FOREIGN KEY (`tenant_id`,`enterprise_id`,`match_id`) REFERENCES `multimodal_invoice_matches` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_invoice_allocation_charge_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`charge_id`) REFERENCES `multimodal_charges` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_invoice_allocation_original_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`original_allocation_id`) REFERENCES `multimodal_invoice_allocations` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_invoice_allocation_colour` CHECK (`colour` IN ('blue','red'))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_invoice_events` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL, `book_id` VARCHAR(36) NOT NULL, `document_id` VARCHAR(36) NOT NULL,
  `kind` VARCHAR(30) NOT NULL, `outcome` VARCHAR(20) NOT NULL, `external_reference` VARCHAR(191) NOT NULL, `occurred_at` DATETIME(3) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL,
  `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), UNIQUE KEY `multimodal_invoice_event_source` (`tenant_id`,`enterprise_id`,`book_id`,`kind`,`external_reference`),
  KEY `multimodal_invoice_document_event` (`tenant_id`,`document_id`,`kind`,`outcome`),
  CONSTRAINT `multimodal_invoice_event_book` FOREIGN KEY (`tenant_id`,`enterprise_id`,`book_id`) REFERENCES `multimodal_invoice_books` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_invoice_event_append` CHECK (`revision` = 1)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_invoice_corrections` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `blue_book_id` VARCHAR(36) NOT NULL, `red_book_id` VARCHAR(36) NOT NULL, `blue_document_id` VARCHAR(36) NOT NULL, `red_document_id` VARCHAR(36) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), UNIQUE KEY `multimodal_invoice_red_correction` (`tenant_id`,`enterprise_id`,`red_book_id`),
  KEY `multimodal_invoice_blue_corrections` (`tenant_id`,`enterprise_id`,`blue_book_id`),
  CONSTRAINT `multimodal_invoice_correction_blue` FOREIGN KEY (`tenant_id`,`enterprise_id`,`blue_book_id`) REFERENCES `multimodal_invoice_books` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_invoice_correction_red` FOREIGN KEY (`tenant_id`,`enterprise_id`,`red_book_id`) REFERENCES `multimodal_invoice_books` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_invoice_correction_original` FOREIGN KEY (`tenant_id`,`blue_document_id`) REFERENCES `multimodal_invoice_documents` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_invoice_correction_document` FOREIGN KEY (`tenant_id`,`red_document_id`) REFERENCES `multimodal_invoice_documents` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_invoice_correction_append` CHECK (`revision` = 1)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_invoice_observations` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL, `document_id` VARCHAR(36) NOT NULL,
  `counterparty_id` VARCHAR(36) NOT NULL, `direction` VARCHAR(20) NOT NULL, `request_id` VARCHAR(36) NULL, `observation_key` CHAR(64) NOT NULL, `state` VARCHAR(20) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), UNIQUE KEY `multimodal_invoice_observation_key` (`tenant_id`,`enterprise_id`,`observation_key`),
  KEY `multimodal_invoice_observation_document` (`tenant_id`,`enterprise_id`,`document_id`), KEY `multimodal_invoice_observation_request` (`tenant_id`,`enterprise_id`,`request_id`),
  CONSTRAINT `multimodal_invoice_observation_document_ref` FOREIGN KEY (`tenant_id`,`document_id`) REFERENCES `multimodal_invoice_documents` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_invoice_observation_party` FOREIGN KEY (`tenant_id`,`enterprise_id`,`counterparty_id`) REFERENCES `multimodal_parties` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_invoice_observation_request_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`request_id`) REFERENCES `multimodal_invoice_requests` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_invoice_observation_state` CHECK (`state` IN ('pending','resolved')),
  CONSTRAINT `multimodal_invoice_observation_direction` CHECK (`direction` IN ('outgoing','incoming')),
  CONSTRAINT `multimodal_invoice_observation_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_invoice_observation_charges` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `observation_id` VARCHAR(36) NOT NULL, `charge_id` VARCHAR(36) NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`observation_id`,`charge_id`), KEY `multimodal_invoice_observation_charge` (`tenant_id`,`enterprise_id`,`charge_id`),
  CONSTRAINT `multimodal_invoice_observation_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`observation_id`) REFERENCES `multimodal_invoice_observations` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_invoice_observation_charge_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`charge_id`) REFERENCES `multimodal_charges` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_invoice_transcriptions` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL, `book_id` VARCHAR(36) NOT NULL,
  `document_id` VARCHAR(36) NOT NULL, `observation_id` VARCHAR(36) NOT NULL, `previous_id` VARCHAR(36) NULL, `version` BIGINT UNSIGNED NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), UNIQUE KEY `multimodal_invoice_transcription_version` (`tenant_id`,`enterprise_id`,`book_id`,`version`),
  UNIQUE KEY `multimodal_invoice_transcription_observation` (`tenant_id`,`enterprise_id`,`observation_id`),
  CONSTRAINT `multimodal_invoice_transcription_book` FOREIGN KEY (`tenant_id`,`enterprise_id`,`book_id`) REFERENCES `multimodal_invoice_books` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_invoice_transcription_document` FOREIGN KEY (`tenant_id`,`document_id`) REFERENCES `multimodal_invoice_documents` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_invoice_transcription_source` FOREIGN KEY (`tenant_id`,`enterprise_id`,`observation_id`) REFERENCES `multimodal_invoice_observations` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_invoice_transcription_previous` FOREIGN KEY (`tenant_id`,`enterprise_id`,`previous_id`) REFERENCES `multimodal_invoice_transcriptions` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_invoice_transcription_append` CHECK (`revision` = 1), CONSTRAINT `multimodal_invoice_transcription_version_range` CHECK (`version` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
ALTER TABLE `multimodal_invoice_books` ADD CONSTRAINT `multimodal_invoice_active_transcription` FOREIGN KEY (`tenant_id`,`enterprise_id`,`active_transcription_id`) REFERENCES `multimodal_invoice_transcriptions` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE `multimodal_invoice_books` ADD CONSTRAINT `multimodal_invoice_active_match` FOREIGN KEY (`tenant_id`,`enterprise_id`,`active_match_id`) REFERENCES `multimodal_invoice_matches` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE `multimodal_invoice_request_lines` ADD CONSTRAINT `multimodal_invoice_red_original` FOREIGN KEY (`tenant_id`,`enterprise_id`,`original_allocation_id`) REFERENCES `multimodal_invoice_allocations` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE `multimodal_operations` ADD COLUMN `invoice_result` JSON NULL;
ALTER TABLE `multimodal_operations` ADD CONSTRAINT `multimodal_operation_invoice_enterprise` CHECK (`invoice_result` IS NULL OR (`enterprise_id` IS NOT NULL AND `result` IS NOT NULL));
