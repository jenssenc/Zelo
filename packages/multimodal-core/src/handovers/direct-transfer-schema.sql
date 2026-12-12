-- 直接过驳的原交接关系。由中心在 051 之后登记正式前进迁移，不改写既有行或原历史。
ALTER TABLE `multimodal_handover_records`
  ADD COLUMN `direct_waybill_id` VARCHAR(36) NULL,
  ADD COLUMN `direct_waybill_revision` BIGINT UNSIGNED NULL,
  ADD INDEX `multimodal_handover_direct_target` (`tenant_id`, `direct_waybill_id`, `direct_waybill_revision`),
  ADD CONSTRAINT `multimodal_handover_direct_waybill_version_fk`
    FOREIGN KEY (`tenant_id`, `direct_waybill_id`, `direct_waybill_revision`)
    REFERENCES `multimodal_waybill_versions` (`tenant_id`, `id`, `revision`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  DROP CHECK `multimodal_handover_presence`,
  ADD CONSTRAINT `multimodal_handover_presence` CHECK (
    (`kind`='handover' AND `waybill_id` IS NOT NULL AND `receiver_enterprise_id` IS NOT NULL AND `position_id` IS NULL AND `station_id` IS NULL
      AND ((`stay_id` IS NOT NULL AND `direct_waybill_id` IS NULL AND `direct_waybill_revision` IS NULL)
        OR (`stay_id` IS NULL AND `direct_waybill_id` IS NOT NULL AND `direct_waybill_id`<>`waybill_id`
          AND `direct_waybill_revision` IS NOT NULL AND `direct_waybill_revision`>0 AND `project_id` IS NOT NULL AND `receiver_order_id` IS NOT NULL)))
    OR (`direct_waybill_id` IS NULL AND `direct_waybill_revision` IS NULL AND (
      (`kind`='pickup_handover' AND `receiver_enterprise_id` IS NOT NULL AND `waybill_id` IS NULL AND `position_id` IS NULL AND `stay_id` IS NULL AND `station_id` IS NULL)
      OR (`kind`='quality' AND `position_id` IS NOT NULL AND `waybill_id` IS NULL AND `receiver_enterprise_id` IS NULL AND `stay_id` IS NULL AND `station_id` IS NULL)
      OR (`kind`='station' AND `waybill_id` IS NULL AND `position_id` IS NULL AND `receiver_enterprise_id` IS NULL AND `stay_id` IS NULL AND `station_id` IS NULL)
      OR (`kind`='stay' AND `waybill_id` IS NOT NULL AND `position_id` IS NULL AND `receiver_enterprise_id` IS NULL AND `stay_id` IS NULL AND `station_id` IS NOT NULL)
      OR (`kind`='task' AND `waybill_id` IS NULL AND `position_id` IS NULL AND `receiver_enterprise_id` IS NULL AND `stay_id` IS NOT NULL AND `station_id` IS NOT NULL))));
