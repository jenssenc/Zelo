-- 旧合同逆向受托执行前进草稿，依赖正式042。由PM定序、版本围栏及执行；不改旧迁移。
-- 原合同企业/订单索引、原正向与自营分支保留；只有真实接受委托的逆向外企分支不再强制项目ID。
ALTER TABLE `multimodal_waybill_records`
  DROP CHECK `multimodal_waybill_origin`,
  ADD CONSTRAINT `multimodal_waybill_origin` CHECK (
    (`kind`='waybill' AND `order_id` IS NOT NULL AND `plan_id` IS NOT NULL AND (
      (`commission_id` IS NOT NULL AND ((`project_id` IS NULL AND `execution_basis` IS NULL)
        OR (`project_id` IS NOT NULL AND `execution_basis` IS NOT NULL AND `execution_basis`='commission')))
      OR (`commission_id` IS NULL AND `project_id` IS NOT NULL AND `execution_basis` IS NOT NULL AND `execution_basis`='direct_contract' AND `operator_enterprise_id`=`enterprise_id`)
      OR (`commission_id` IS NULL AND `execution_basis` IS NOT NULL AND `execution_basis`='reverse' AND `operator_enterprise_id`=`enterprise_id`)
      OR (`commission_id` IS NOT NULL AND `execution_basis` IS NOT NULL AND `execution_basis`='reverse' AND `operator_enterprise_id`<>`enterprise_id`)
    )) OR (`kind`<>'waybill' AND `order_id` IS NULL AND `plan_id` IS NULL AND `commission_id` IS NULL AND `project_id` IS NULL AND `execution_basis` IS NULL)
  );
