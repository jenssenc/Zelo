-- 公共租户ID是最长191位的不透明标识；兼容修正运输表，不改已制备的004原文。
ALTER TABLE `multimodal_transport_references` DROP FOREIGN KEY `multimodal_transport_reference_source`;
ALTER TABLE `multimodal_transport_references` DROP FOREIGN KEY `multimodal_transport_reference_target`;
ALTER TABLE `multimodal_transport_versions` DROP FOREIGN KEY `multimodal_transport_version_record`;
ALTER TABLE `multimodal_transport_versions` DROP FOREIGN KEY `multimodal_transport_version_enterprise`;
ALTER TABLE `multimodal_transport_records` DROP FOREIGN KEY `multimodal_transport_enterprise_fk`;
ALTER TABLE `multimodal_transport_records` MODIFY COLUMN `tenant_id` VARCHAR(191) NOT NULL;
ALTER TABLE `multimodal_transport_versions` MODIFY COLUMN `tenant_id` VARCHAR(191) NOT NULL;
ALTER TABLE `multimodal_transport_references` MODIFY COLUMN `tenant_id` VARCHAR(191) NOT NULL;
ALTER TABLE `multimodal_transport_records` ADD CONSTRAINT `multimodal_transport_enterprise_fk` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE `multimodal_transport_versions` ADD CONSTRAINT `multimodal_transport_version_record` FOREIGN KEY (`tenant_id`,`id`) REFERENCES `multimodal_transport_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE `multimodal_transport_versions` ADD CONSTRAINT `multimodal_transport_version_enterprise` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE `multimodal_transport_references` ADD CONSTRAINT `multimodal_transport_reference_source` FOREIGN KEY (`tenant_id`,`source_id`,`source_revision`) REFERENCES `multimodal_transport_versions` (`tenant_id`,`id`,`revision`) ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE `multimodal_transport_references` ADD CONSTRAINT `multimodal_transport_reference_target` FOREIGN KEY (`tenant_id`,`target_id`,`target_revision`) REFERENCES `multimodal_transport_versions` (`tenant_id`,`id`,`revision`) ON DELETE RESTRICT ON UPDATE RESTRICT;
