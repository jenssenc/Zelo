-- 051：接回节点交接沿原交接对象、项目索引与数量账。保留所有旧分支，不改写原版本或收据。
ALTER TABLE `multimodal_handover_records`
  DROP CHECK `multimodal_handover_presence`,
  ADD CONSTRAINT `multimodal_handover_presence` CHECK ((`kind`='handover' AND `waybill_id` IS NOT NULL AND `receiver_enterprise_id` IS NOT NULL AND `position_id` IS NULL AND `stay_id` IS NOT NULL AND `station_id` IS NULL)
    OR (`kind`='pickup_handover' AND `receiver_enterprise_id` IS NOT NULL AND `waybill_id` IS NULL AND `position_id` IS NULL AND `stay_id` IS NULL AND `station_id` IS NULL)
    OR (`kind`='quality' AND `position_id` IS NOT NULL AND `waybill_id` IS NULL AND `receiver_enterprise_id` IS NULL AND `stay_id` IS NULL AND `station_id` IS NULL)
    OR (`kind`='station' AND `waybill_id` IS NULL AND `position_id` IS NULL AND `receiver_enterprise_id` IS NULL AND `stay_id` IS NULL AND `station_id` IS NULL)
    OR (`kind`='stay' AND `waybill_id` IS NOT NULL AND `position_id` IS NULL AND `receiver_enterprise_id` IS NULL AND `stay_id` IS NULL AND `station_id` IS NOT NULL)
    OR (`kind`='task' AND `waybill_id` IS NULL AND `position_id` IS NULL AND `receiver_enterprise_id` IS NULL AND `stay_id` IS NOT NULL AND `station_id` IS NOT NULL)),
  DROP CHECK `multimodal_handover_project_scope`,
  ADD CONSTRAINT `multimodal_handover_project_scope` CHECK ((`project_id` IS NULL AND `receiver_order_id` IS NULL)
    OR (`project_id` IS NOT NULL AND `receiver_order_id` IS NOT NULL AND `order_id` IS NOT NULL AND `kind` IN ('handover','stay','task','pickup_handover')));
