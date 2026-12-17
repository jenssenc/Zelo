-- 058：阶段收入核准连续修订与前版约束；保留056首版正文与原收据。
ALTER TABLE `multimodal_revenue_stage_approvals`
  ADD COLUMN `revision` INT NOT NULL DEFAULT 1,
  ADD COLUMN `previous_approval_id` VARCHAR(36) NULL,
  DROP INDEX `multimodal_revenue_stage_source`,
  ADD UNIQUE KEY `multimodal_revenue_stage_source`
    (`tenant_id`,`enterprise_id`,`charge_id`,`performance_id`,`revision`),
  ADD UNIQUE KEY `multimodal_revenue_stage_previous`
    (`tenant_id`,`enterprise_id`,`previous_approval_id`),
  ADD CONSTRAINT `multimodal_revenue_stage_previous_ref`
    FOREIGN KEY (`tenant_id`,`enterprise_id`,`previous_approval_id`)
    REFERENCES `multimodal_revenue_stage_approvals` (`tenant_id`,`enterprise_id`,`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT;
