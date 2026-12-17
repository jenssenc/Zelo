-- 项目计划/货物的前进草稿，依赖MM05项目表。由PM分配正式号；不修改旧行、旧迁移或建立第二货物账。
ALTER TABLE `multimodal_plan_records`
  MODIFY COLUMN `enterprise_id` VARCHAR(36) NULL,
  MODIFY COLUMN `order_id` VARCHAR(36) NULL,
  MODIFY COLUMN `order_kind` VARCHAR(20) NULL,
  ADD COLUMN `project_id` VARCHAR(36) NULL,
  ADD COLUMN `active_plan_project` VARCHAR(36) NULL,
  ADD COLUMN `draft_plan_project` VARCHAR(36) NULL,
  DROP CHECK `multimodal_plan_confirmed_presence`,
  DROP CHECK `multimodal_plan_draft_presence`,
  ADD CONSTRAINT `multimodal_plan_business_scope` CHECK (
    (`project_id` IS NULL AND `enterprise_id` IS NOT NULL AND `order_id` IS NOT NULL AND `order_kind`='order' AND `active_plan_project` IS NULL AND `draft_plan_project` IS NULL)
    OR (`project_id` IS NOT NULL AND `enterprise_id` IS NULL AND `order_id` IS NULL AND `order_kind` IS NULL AND `supplier_enterprise_id` IS NULL AND `active_plan_order` IS NULL AND `draft_plan_order` IS NULL)
  ),
  ADD CONSTRAINT `multimodal_plan_confirmed_presence` CHECK (
    (`kind`='plan' AND `state`='confirmed' AND ((`project_id` IS NULL AND `active_plan_order` IS NOT NULL AND `active_plan_order`=`order_id`) OR (`project_id` IS NOT NULL AND `active_plan_project` IS NOT NULL AND `active_plan_project`=`project_id`)))
    OR ((`kind`<>'plan' OR `state`<>'confirmed') AND `active_plan_order` IS NULL AND `active_plan_project` IS NULL)
  ),
  ADD CONSTRAINT `multimodal_plan_draft_presence` CHECK (
    (`kind`='plan' AND `state`='draft' AND ((`project_id` IS NULL AND `draft_plan_order` IS NOT NULL AND `draft_plan_order`=`order_id`) OR (`project_id` IS NOT NULL AND `draft_plan_project` IS NOT NULL AND `draft_plan_project`=`project_id`)))
    OR ((`kind`<>'plan' OR `state`<>'draft') AND `draft_plan_order` IS NULL AND `draft_plan_project` IS NULL)
  ),
  ADD CONSTRAINT `multimodal_plan_project_fk` FOREIGN KEY (`tenant_id`,`project_id`) REFERENCES `multimodal_transport_projects` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD UNIQUE KEY `multimodal_project_plan_version` (`tenant_id`,`project_id`,`plan_version`),
  ADD UNIQUE KEY `multimodal_project_plan_confirmed` (`tenant_id`,`active_plan_project`),
  ADD UNIQUE KEY `multimodal_project_plan_draft` (`tenant_id`,`draft_plan_project`),
  ADD UNIQUE KEY `multimodal_project_cargo_receipt` (`tenant_id`,`project_id`,`receipt_source_key`),
  ADD KEY `multimodal_plan_project` (`tenant_id`,`project_id`,`kind`);
