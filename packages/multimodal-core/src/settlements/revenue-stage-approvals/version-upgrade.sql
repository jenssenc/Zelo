-- 已应用056后的前进候选；正式编号与登记由中心核定，不直接执行。
-- 056首版JSON已含revision=1；只补存储索引，不重写正文、收据或历史收入依据。
-- 必须在停止旧版写入后执行，并与连续版本领域实现共同部署。
ALTER TABLE `multimodal_revenue_stage_approvals`
  ADD COLUMN `revision` INT NOT NULL DEFAULT 1 AFTER `performance_id`,
  ADD COLUMN `previous_approval_id` VARCHAR(36) NULL AFTER `revision`,
  DROP INDEX `multimodal_revenue_stage_source`,
  ADD UNIQUE KEY `multimodal_revenue_stage_source`
    (`tenant_id`,`enterprise_id`,`charge_id`,`performance_id`,`revision`),
  ADD UNIQUE KEY `multimodal_revenue_stage_previous`
    (`tenant_id`,`enterprise_id`,`previous_approval_id`),
  ADD CONSTRAINT `multimodal_revenue_stage_previous_ref`
    FOREIGN KEY (`tenant_id`,`enterprise_id`,`previous_approval_id`)
    REFERENCES `multimodal_revenue_stage_approvals` (`tenant_id`,`enterprise_id`,`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT;
