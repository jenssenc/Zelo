-- MM17线路组合观察后继草稿；依赖schema.sql的唯一optimization_result列，由PM定序，未执行。
CREATE TABLE `multimodal_route_search_observations` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL,
  `order_id` VARCHAR(36) NOT NULL, `created_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`), KEY `multimodal_route_search_order` (`tenant_id`,`enterprise_id`,`order_id`,`created_at`),
  CONSTRAINT `multimodal_route_search_enterprise_fk` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
