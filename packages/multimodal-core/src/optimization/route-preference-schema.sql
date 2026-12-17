-- 企业线路排序默认配置后继草稿；由PM登记，未执行，不产生自动经营授权。
CREATE TABLE `multimodal_route_preferences` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `revision` BIGINT NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`),
  CONSTRAINT `multimodal_route_preference_enterprise_fk` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_route_preference_versions` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `revision` BIGINT NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`revision`),
  CONSTRAINT `multimodal_route_preference_version_fk` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_route_preferences` (`tenant_id`,`enterprise_id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
