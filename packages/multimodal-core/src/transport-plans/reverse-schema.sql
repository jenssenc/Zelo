-- 逆向计划前进草稿，依赖原合同/项目计划及MM09异常表；正式序号和执行由PM核收。
-- 新列只供reverse_plan。正向plan_version、当前订单/项目键及原位置/操作表保持原语义。
ALTER TABLE `multimodal_plan_records`
  ADD COLUMN `reverse_pickup_id` VARCHAR(36) NULL,
  ADD COLUMN `reverse_pickup_kind` VARCHAR(20) NULL,
  ADD COLUMN `reverse_plan_version` BIGINT UNSIGNED NULL,
  ADD COLUMN `active_reverse_pickup` VARCHAR(36) NULL,
  ADD COLUMN `draft_reverse_pickup` VARCHAR(36) NULL,
  ADD CONSTRAINT `multimodal_reverse_plan_source` CHECK (
    (`kind`='reverse_plan' AND `project_id` IS NULL AND `enterprise_id` IS NOT NULL AND `order_id` IS NOT NULL
      AND `reverse_pickup_id` IS NOT NULL AND `reverse_pickup_kind` IS NOT NULL AND `reverse_pickup_kind`='disposition'
      AND `reverse_plan_version` IS NOT NULL AND `reverse_plan_version` BETWEEN 1 AND 9007199254740990)
    OR (`kind`<>'reverse_plan' AND `reverse_pickup_id` IS NULL AND `reverse_pickup_kind` IS NULL AND `reverse_plan_version` IS NULL)
  ),
  ADD CONSTRAINT `multimodal_reverse_plan_active` CHECK (
    (`kind`='reverse_plan' AND `state`='confirmed' AND `active_reverse_pickup` IS NOT NULL AND `active_reverse_pickup`=`reverse_pickup_id`)
    OR ((`kind`<>'reverse_plan' OR `state`<>'confirmed') AND `active_reverse_pickup` IS NULL)
  ),
  ADD CONSTRAINT `multimodal_reverse_plan_draft` CHECK (
    (`kind`='reverse_plan' AND `state`='draft' AND `draft_reverse_pickup` IS NOT NULL AND `draft_reverse_pickup`=`reverse_pickup_id`)
    OR ((`kind`<>'reverse_plan' OR `state`<>'draft') AND `draft_reverse_pickup` IS NULL)
  ),
  ADD CONSTRAINT `multimodal_reverse_plan_pickup_fk` FOREIGN KEY (`tenant_id`,`reverse_pickup_id`,`reverse_pickup_kind`)
    REFERENCES `multimodal_exception_records` (`tenant_id`,`id`,`kind`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD UNIQUE KEY `multimodal_reverse_plan_version` (`tenant_id`,`reverse_pickup_id`,`reverse_plan_version`),
  ADD UNIQUE KEY `multimodal_reverse_plan_confirmed` (`tenant_id`,`active_reverse_pickup`),
  ADD UNIQUE KEY `multimodal_reverse_plan_pending` (`tenant_id`,`draft_reverse_pickup`);
