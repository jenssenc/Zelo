-- 将已有检查约束改写为 MySQL 与公共结构解释器一致的显式表达式。
-- 仅等价重写布尔 COALESCE、空值安全相等和德摩根表达式；不回填业务数据、不放宽原约束。
ALTER TABLE `multimodal_operations`
  DROP CHECK `multimodal_plans_receipt_scope`,
  ADD CONSTRAINT `multimodal_plans_receipt_scope` CHECK (`plans_result` IS NULL OR (
    `enterprise_id` IS NOT NULL AND `result` IS NOT NULL AND JSON_TYPE(`result`)='OBJECT'
    AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`plans_result`,'$.operationId'))=`operation_id`,FALSE))
    AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`plans_result`,'$.tenantId'))=`tenant_id`,FALSE))
    AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`plans_result`,'$.enterpriseId'))=`enterprise_id`,FALSE))
  ));

ALTER TABLE `multimodal_operations`
  DROP CHECK `multimodal_waybill_receipt_scope`,
  ADD CONSTRAINT `multimodal_waybill_receipt_scope` CHECK (`waybill_result` IS NULL OR (
    `enterprise_id` IS NOT NULL AND `result` IS NOT NULL AND JSON_TYPE(`result`)='OBJECT'
    AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`waybill_result`,'$.operationId'))=`operation_id`,FALSE))
    AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`waybill_result`,'$.tenantId'))=`tenant_id`,FALSE))
    AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`waybill_result`,'$.enterpriseId'))=`enterprise_id`,FALSE))
  ));

ALTER TABLE `multimodal_operations`
  DROP CHECK `multimodal_handover_receipt_scope`,
  ADD CONSTRAINT `multimodal_handover_receipt_scope` CHECK (`handover_result` IS NULL OR (
    `enterprise_id` IS NOT NULL AND `result` IS NOT NULL AND JSON_TYPE(`result`)='OBJECT'
    AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`handover_result`,'$.operationId'))=`operation_id`,FALSE))
    AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`handover_result`,'$.tenantId'))=`tenant_id`,FALSE))
    AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`handover_result`,'$.enterpriseId'))=`enterprise_id`,FALSE))
  ));

ALTER TABLE `multimodal_operations`
  DROP CHECK `multimodal_container_receipt_scope`,
  ADD CONSTRAINT `multimodal_container_receipt_scope` CHECK (`container_result` IS NULL OR (
    `enterprise_id` IS NOT NULL AND `result` IS NOT NULL AND JSON_TYPE(`result`)='OBJECT'
    AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`container_result`,'$.operationId'))=`operation_id`,FALSE))
    AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`container_result`,'$.tenantId'))=`tenant_id`,FALSE))
    AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`container_result`,'$.enterpriseId'))=`enterprise_id`,FALSE))
  ));

ALTER TABLE `multimodal_operations`
  DROP CHECK `multimodal_profile_receipt_scope`,
  ADD CONSTRAINT `multimodal_profile_receipt_scope` CHECK (`customer_profile_result` IS NULL OR (
    `member_result` IS NULL AND `party_result` IS NULL AND `qualification_result` IS NULL AND `account_result` IS NULL AND `customer_member_result` IS NULL AND `transport_result` IS NULL AND `billing_result` IS NULL AND `resource_safety_result` IS NULL AND `communications_result` IS NULL AND `benefits_result` IS NULL AND `orders_result` IS NULL AND `plans_result` IS NULL AND `waybill_result` IS NULL AND `settlement_result` IS NULL AND `invoice_result` IS NULL AND `reporting_result` IS NULL AND `handover_result` IS NULL AND `container_result` IS NULL
    AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`customer_profile_result`,'$.operationId'))=`operation_id`,FALSE))
    AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`customer_profile_result`,'$.tenantId'))=`tenant_id`,FALSE))
    AND (
      (`enterprise_id` IS NULL AND `result` IS NULL
        AND (0 <> COALESCE(JSON_TYPE(JSON_EXTRACT(`customer_profile_result`,'$.enterpriseId'))='NULL',FALSE))
        AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`customer_profile_result`,'$.profile.actorAudience'))='client',FALSE))
        AND (((0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`customer_profile_result`,'$.profile.kind'))='address',FALSE))
          AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`customer_profile_result`,'$.profile.book.kind'))='personal',FALSE)))
          OR ((0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`customer_profile_result`,'$.profile.kind'))='account',FALSE))
            AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`customer_profile_result`,'$.profile.id'))=`actor_id`,FALSE))
            AND (0 <> COALESCE(JSON_TYPE(JSON_EXTRACT(`customer_profile_result`,'$.profile.book'))='NULL',FALSE)))))
      OR (`enterprise_id` IS NOT NULL AND `result` IS NOT NULL AND JSON_TYPE(`result`)='OBJECT'
        AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`customer_profile_result`,'$.enterpriseId'))=`enterprise_id`,FALSE))
        AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`customer_profile_result`,'$.profile.kind'))='address',FALSE))
        AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`customer_profile_result`,'$.profile.book.kind'))='customer',FALSE))
        AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`customer_profile_result`,'$.profile.book.enterpriseId'))=`enterprise_id`,FALSE))
        AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`customer_profile_result`,'$.profile.actorAudience')) IN ('client','operator'),FALSE)))
    )
  ));

ALTER TABLE `multimodal_operations`
  DROP CHECK `multimodal_portal_receipt_scope`,
  ADD CONSTRAINT `multimodal_portal_receipt_scope` CHECK (`portal_result` IS NULL OR (
    `member_result` IS NULL AND `party_result` IS NULL AND `qualification_result` IS NULL AND `account_result` IS NULL AND `customer_member_result` IS NULL AND `transport_result` IS NULL AND `billing_result` IS NULL AND `resource_safety_result` IS NULL AND `communications_result` IS NULL AND `benefits_result` IS NULL AND `orders_result` IS NULL AND `plans_result` IS NULL AND `waybill_result` IS NULL AND `settlement_result` IS NULL AND `invoice_result` IS NULL AND `reporting_result` IS NULL AND `handover_result` IS NULL AND `container_result` IS NULL AND `customer_profile_result` IS NULL
    AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`portal_result`,'$.operationId'))=`operation_id`,FALSE))
    AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`portal_result`,'$.tenantId'))=`tenant_id`,FALSE))
    AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`portal_result`,'$.domain'))='portal',FALSE))
    AND ((`enterprise_id` IS NULL AND `result` IS NULL AND (0 <> COALESCE(JSON_TYPE(JSON_EXTRACT(`portal_result`,'$.enterpriseId'))='NULL',FALSE)))
      OR (`enterprise_id` IS NOT NULL AND `result` IS NOT NULL AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`portal_result`,'$.enterpriseId'))=`enterprise_id`,FALSE))))
  ));

ALTER TABLE `multimodal_operations`
  DROP CHECK `multimodal_operation_result_presence`,
  ADD CONSTRAINT `multimodal_operation_result_presence` CHECK (((
    (`enterprise_id` IS NOT NULL AND `result` IS NOT NULL AND JSON_TYPE(`result`)='OBJECT') OR
    (`enterprise_id` IS NULL AND `result` IS NULL AND (
      (`transport_result` IS NOT NULL AND `resource_safety_result` IS NULL AND `orders_result` IS NULL AND `communications_result` IS NULL
        AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`transport_result`,'$.operationId'))=`operation_id`,FALSE))
        AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`transport_result`,'$.record.tenantId'))=`tenant_id`,FALSE))
        AND (0 <> COALESCE(JSON_TYPE(JSON_EXTRACT(`transport_result`,'$.record.enterpriseId'))='NULL',FALSE))
        AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`transport_result`,'$.record.kind')) IN ('node','reference_route'),FALSE))) OR
      (`resource_safety_result` IS NOT NULL AND `transport_result` IS NULL AND `orders_result` IS NULL AND `communications_result` IS NULL
        AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`resource_safety_result`,'$.operationId'))=`operation_id`,FALSE))
        AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`resource_safety_result`,'$.safety.tenantId'))=`tenant_id`,FALSE))
        AND (0 <> COALESCE(JSON_TYPE(JSON_EXTRACT(`resource_safety_result`,'$.safety.enterpriseId'))='NULL',FALSE))
        AND (0 <> COALESCE(JSON_TYPE(JSON_EXTRACT(`resource_safety_result`,'$.safety.data'))='OBJECT',FALSE))) OR
      (`communications_result` IS NOT NULL AND `transport_result` IS NULL AND `resource_safety_result` IS NULL AND `orders_result` IS NULL
        AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`communications_result`,'$.operationId'))=`operation_id`,FALSE))
        AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`communications_result`,'$.tenantId'))=`tenant_id`,FALSE))
        AND (0 <> COALESCE(JSON_TYPE(JSON_EXTRACT(`communications_result`,'$.enterpriseId'))='NULL',FALSE))
        AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`communications_result`,'$.communications.kind')) IN ('support','messages','subscription','notification','report_subscription','news_subscription','support_reply_draft'),FALSE))) OR
      (`orders_result` IS NOT NULL AND `transport_result` IS NULL AND `resource_safety_result` IS NULL AND `communications_result` IS NULL
        AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`orders_result`,'$.operationId'))=`operation_id`,FALSE))
        AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`orders_result`,'$.tenantId'))=`tenant_id`,FALSE))
        AND (0 <> COALESCE(JSON_TYPE(JSON_EXTRACT(`orders_result`,'$.enterpriseId'))='NULL',FALSE))
        AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`orders_result`,'$.records[0].kind')) IN ('demand','share','template'),FALSE)))
    ))
  ) OR (`enterprise_id` IS NULL AND `result` IS NULL AND `customer_profile_result` IS NOT NULL)) OR (`enterprise_id` IS NULL AND `result` IS NULL AND `portal_result` IS NOT NULL));

ALTER TABLE `multimodal_transport_records`
  DROP CHECK `multimodal_transport_live_identity`,
  ADD CONSTRAINT `multimodal_transport_live_identity` CHECK (
    (`state`='deleted' AND `live_identifier` IS NULL) OR (`state`<>'deleted' AND ((`live_identifier` IS NULL AND `identifier` IS NULL) OR (`live_identifier` IS NOT NULL AND `identifier` IS NOT NULL AND `live_identifier` = `identifier`)))
  );

ALTER TABLE `multimodal_safety_records`
  DROP CHECK `multimodal_safety_live_identity`,
  ADD CONSTRAINT `multimodal_safety_live_identity` CHECK (
    (`state`='deleted' AND `live_identifier` IS NULL) OR (`state`<>'deleted' AND ((`live_identifier` IS NULL AND `identifier` IS NULL) OR (`live_identifier` IS NOT NULL AND `identifier` IS NOT NULL AND `live_identifier` = `identifier`))));

ALTER TABLE `multimodal_order_records`
  DROP CHECK `multimodal_order_acceptance_presence`,
  ADD CONSTRAINT `multimodal_order_acceptance_presence` CHECK (
    (`accepted_share_id` IS NULL AND (`kind`<>'order' OR `state`<>'customer_confirmed')) OR
    (`accepted_share_id` IS NOT NULL AND `kind`='order' AND `share_id` IS NOT NULL AND `share_id`=`accepted_share_id` AND `state` IN ('customer_confirmed','cancelled')));
