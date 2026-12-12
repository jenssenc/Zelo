-- 旧合同独立逆向受托执行的前进迁移，依赖042与完整044结构。
-- 仅允许原非项目逆向委托分支；保管、实收和领用仍由原服务核权，不移动货物或改写旧迁移。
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
