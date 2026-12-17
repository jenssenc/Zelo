-- 逆向受托执行前进草稿；依赖原041，正式编号、实施与回退由PM核定。保留原自营及正向检查。
ALTER TABLE `multimodal_waybill_records`
  DROP CHECK `multimodal_waybill_origin`,
  ADD CONSTRAINT `multimodal_waybill_origin` CHECK (
    (`kind`='waybill' AND `order_id` IS NOT NULL AND `plan_id` IS NOT NULL AND (
      (`commission_id` IS NOT NULL AND ((`project_id` IS NULL AND `execution_basis` IS NULL)
        OR (`project_id` IS NOT NULL AND `execution_basis` IS NOT NULL AND `execution_basis`='commission')))
      OR (`commission_id` IS NULL AND `project_id` IS NOT NULL AND `execution_basis` IS NOT NULL AND `execution_basis`='direct_contract' AND `operator_enterprise_id`=`enterprise_id`)
      OR (`commission_id` IS NULL AND `execution_basis` IS NOT NULL AND `execution_basis`='reverse' AND `operator_enterprise_id`=`enterprise_id`)
      OR (`commission_id` IS NOT NULL AND `project_id` IS NOT NULL AND `execution_basis` IS NOT NULL AND `execution_basis`='reverse' AND `operator_enterprise_id`<>`enterprise_id`)
    )) OR (`kind`<>'waybill' AND `order_id` IS NULL AND `plan_id` IS NULL AND `commission_id` IS NULL AND `project_id` IS NULL AND `execution_basis` IS NULL)
  );
