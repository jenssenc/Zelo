-- 028-project-waybills：项目与合同共用原业务账的前进迁移，保留旧行和不可变版本。
ALTER TABLE `multimodal_waybill_records`
  ADD COLUMN `project_id` VARCHAR(36) NULL,
  ADD COLUMN `execution_basis` VARCHAR(20) NULL,
  ADD KEY `multimodal_waybill_project` (`tenant_id`,`project_id`,`kind`,`state`),
  ADD CONSTRAINT `multimodal_waybill_project_fk` FOREIGN KEY (`tenant_id`,`project_id`)
    REFERENCES `multimodal_transport_projects` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  DROP CHECK `multimodal_waybill_origin`,
  ADD CONSTRAINT `multimodal_waybill_origin` CHECK (
    (`kind`='waybill' AND `order_id` IS NOT NULL AND `plan_id` IS NOT NULL AND (
      (`commission_id` IS NOT NULL AND ((`project_id` IS NULL AND `execution_basis` IS NULL)
        OR (`project_id` IS NOT NULL AND `execution_basis` IS NOT NULL AND `execution_basis`='commission')))
      OR (`commission_id` IS NULL AND `project_id` IS NOT NULL AND `execution_basis` IS NOT NULL AND `execution_basis`='direct_contract' AND `operator_enterprise_id`=`enterprise_id`)
    )) OR (`kind`<>'waybill' AND `order_id` IS NULL AND `plan_id` IS NULL AND `commission_id` IS NULL AND `project_id` IS NULL AND `execution_basis` IS NULL)
  );
