-- 整箱直转的前进迁移源。中心在 054 之后登记；下段准确运单版本外键保持原样。
ALTER TABLE `multimodal_handover_records`
  DROP CHECK `multimodal_handover_presence`,
  ADD CONSTRAINT `multimodal_handover_presence` CHECK (
    (`kind`='handover' AND `waybill_id` IS NOT NULL AND `receiver_enterprise_id` IS NOT NULL AND `position_id` IS NULL AND `station_id` IS NULL
      AND ((`stay_id` IS NOT NULL AND `direct_waybill_id` IS NULL AND `direct_waybill_revision` IS NULL)
        OR (`stay_id` IS NULL AND `direct_waybill_id` IS NOT NULL AND `direct_waybill_id`<>`waybill_id`
          AND `direct_waybill_revision` IS NOT NULL AND `direct_waybill_revision`>0
          AND ((`project_id` IS NOT NULL AND `receiver_order_id` IS NOT NULL)
            OR (`project_id` IS NULL AND `receiver_order_id` IS NULL AND `order_id` IS NOT NULL)))))
    OR (`direct_waybill_id` IS NULL AND `direct_waybill_revision` IS NULL AND (
      (`kind`='pickup_handover' AND `receiver_enterprise_id` IS NOT NULL AND `waybill_id` IS NULL AND `position_id` IS NULL AND `stay_id` IS NULL AND `station_id` IS NULL)
      OR (`kind`='quality' AND `position_id` IS NOT NULL AND `waybill_id` IS NULL AND `receiver_enterprise_id` IS NULL AND `stay_id` IS NULL AND `station_id` IS NULL)
      OR (`kind`='station' AND `waybill_id` IS NULL AND `position_id` IS NULL AND `receiver_enterprise_id` IS NULL AND `stay_id` IS NULL AND `station_id` IS NULL)
      OR (`kind`='stay' AND `waybill_id` IS NOT NULL AND `position_id` IS NULL AND `receiver_enterprise_id` IS NULL AND `stay_id` IS NULL AND `station_id` IS NOT NULL)
      OR (`kind`='task' AND `waybill_id` IS NULL AND `position_id` IS NULL AND `receiver_enterprise_id` IS NULL AND `stay_id` IS NOT NULL AND `station_id` IS NOT NULL))));
