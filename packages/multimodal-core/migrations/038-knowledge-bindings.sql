-- MM04发布版本到C06原文档/ACL版本的引用和独立脱敏收据；不保存知识正文或修改C06。
-- 同一Native保存绑定、原operations唯一号和独立收据；公共NULL索引仍沿030保存围栏，不改历史CHECK。
CREATE TABLE `multimodal_knowledge_bindings` (
  `tenant_id` VARCHAR(191) NOT NULL,
  `id` CHAR(36) NOT NULL,
  `category_id` CHAR(36) NOT NULL,
  `content_id` CHAR(36) NOT NULL,
  `document_id` VARCHAR(191) NOT NULL,
  `projection` VARCHAR(20) NOT NULL,
  `state` VARCHAR(20) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL,
  `updated_at` DATETIME(3) NOT NULL,
  `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`),
  KEY `mm_knowledge_category` (`tenant_id`,`category_id`,`projection`,`state`),
  KEY `mm_knowledge_content` (`tenant_id`,`content_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_knowledge_binding_versions` (
  `tenant_id` VARCHAR(191) NOT NULL,
  `id` CHAR(36) NOT NULL,
  `category_id` CHAR(36) NOT NULL,
  `content_id` CHAR(36) NOT NULL,
  `document_id` VARCHAR(191) NOT NULL,
  `projection` VARCHAR(20) NOT NULL,
  `state` VARCHAR(20) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL,
  `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`,`revision`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_knowledge_binding_receipts` (
  `tenant_id` VARCHAR(191) NOT NULL,
  `operation_id` VARCHAR(36) NOT NULL,
  `enterprise_id` VARCHAR(36) NULL,
  `actor_id` VARCHAR(191) NOT NULL,
  `fingerprint` CHAR(64) NOT NULL,
  `binding_id` VARCHAR(36) NOT NULL,
  `binding_revision` BIGINT UNSIGNED NOT NULL,
  `action` VARCHAR(12) NOT NULL,
  `state` VARCHAR(12) NOT NULL,
  `audience` VARCHAR(12) NOT NULL,
  `schema_version` SMALLINT UNSIGNED NOT NULL,
  `recorded_at` DATETIME(3) NOT NULL,
  `result_json` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`operation_id`),
  KEY `multimodal_knowledge_receipt_binding` (`tenant_id`,`binding_id`,`binding_revision`),
  CONSTRAINT `multimodal_knowledge_receipt_operation` FOREIGN KEY (`tenant_id`,`operation_id`) REFERENCES `multimodal_operations` (`tenant_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
