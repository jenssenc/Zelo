-- 逆向执行前进草稿，依赖原028及逆向计划结构；由PM正式编号，不重写正向运单、迁移或原操作账。
ALTER TABLE `multimodal_waybill_records`
  DROP CHECK `multimodal_waybill_origin`,
  ADD CONSTRAINT `multimodal_waybill_origin` CHECK (
    (`kind`='waybill' AND `order_id` IS NOT NULL AND `plan_id` IS NOT NULL AND (
      (`commission_id` IS NOT NULL AND ((`project_id` IS NULL AND `execution_basis` IS NULL)
        OR (`project_id` IS NOT NULL AND `execution_basis` IS NOT NULL AND `execution_basis`='commission')))
      OR (`commission_id` IS NULL AND `project_id` IS NOT NULL AND `execution_basis` IS NOT NULL AND `execution_basis`='direct_contract' AND `operator_enterprise_id`=`enterprise_id`)
      OR (`commission_id` IS NULL AND `execution_basis` IS NOT NULL AND `execution_basis`='reverse' AND `operator_enterprise_id`=`enterprise_id`)
    )) OR (`kind`<>'waybill' AND `order_id` IS NULL AND `plan_id` IS NULL AND `commission_id` IS NULL AND `project_id` IS NULL AND `execution_basis` IS NULL)
  );
