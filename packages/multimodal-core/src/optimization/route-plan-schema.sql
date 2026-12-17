-- 线路候选关联原计划与实际采用；依赖route-schema.sql，由PM定序，未执行。
CREATE TABLE `multimodal_route_plan_links` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL,
  `route_search_id` VARCHAR(36) NOT NULL, `plan_kind` VARCHAR(16) NOT NULL, `plan_id` VARCHAR(36) NOT NULL,
  `revision` BIGINT NOT NULL, `created_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`), UNIQUE KEY `multimodal_route_plan_once` (`tenant_id`,`plan_kind`,`plan_id`),
  KEY `multimodal_route_plan_search` (`tenant_id`,`enterprise_id`,`route_search_id`),
  CONSTRAINT `multimodal_route_plan_source_fk` FOREIGN KEY (`tenant_id`,`route_search_id`) REFERENCES `multimodal_route_search_observations` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_route_plan_versions` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `revision` BIGINT NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`,`revision`),
  CONSTRAINT `multimodal_route_plan_version_fk` FOREIGN KEY (`tenant_id`,`id`) REFERENCES `multimodal_route_plan_links` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
