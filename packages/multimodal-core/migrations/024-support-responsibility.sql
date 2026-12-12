-- 接手确认前保留原责任；待接手范围只用于获权候选查询，完整依据沿原工单版本。
ALTER TABLE `multimodal_support_cases`
  ADD COLUMN `pending_enterprise_id` VARCHAR(36) NULL,
  ADD COLUMN `pending_assignee_user_id` VARCHAR(191) NULL,
  ADD KEY `support_pending_enterprise` (`tenant_id`,`pending_enterprise_id`,`updated_at`),
  ADD KEY `support_pending_assignee` (`tenant_id`,`pending_assignee_user_id`,`updated_at`),
  ADD CONSTRAINT `support_pending_enterprise_owner` FOREIGN KEY (`tenant_id`,`pending_enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;
