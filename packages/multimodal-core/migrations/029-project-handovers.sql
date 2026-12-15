-- 029-project-handovers：项目与合同共用原业务账的前进迁移，保留旧行和不可变版本。
ALTER TABLE `multimodal_handover_records`
  ADD COLUMN `project_id` VARCHAR(36) NULL,
  ADD COLUMN `receiver_order_id` VARCHAR(36) NULL,
  ADD KEY `multimodal_handover_project` (`tenant_id`,`project_id`,`kind`,`state`),
  ADD KEY `multimodal_handover_receiver_order` (`tenant_id`,`receiver_order_id`,`kind`,`state`),
  ADD CONSTRAINT `multimodal_handover_project_fk` FOREIGN KEY (`tenant_id`,`project_id`)
    REFERENCES `multimodal_transport_projects` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT `multimodal_handover_receiver_order_fk` FOREIGN KEY (`tenant_id`,`receiver_order_id`)
    REFERENCES `multimodal_order_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT `multimodal_handover_project_scope` CHECK ((`project_id` IS NULL AND `receiver_order_id` IS NULL)
    OR (`project_id` IS NOT NULL AND `receiver_order_id` IS NOT NULL AND `order_id` IS NOT NULL AND `kind` IN ('handover','stay','task')));
