-- 供根收录的前进表源；实际拆箱使用原绑定及原容器收据，不改变原018或操作宽表。
CREATE TABLE `multimodal_delivered_unpacking` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `order_id` VARCHAR(36) NOT NULL,
  `delivery_id` VARCHAR(36) NOT NULL, `box_id` VARCHAR(36) NOT NULL, `worker_id` VARCHAR(36) NOT NULL,
  `live_box_id` VARCHAR(36) NULL, `authorized_at` DATETIME(3) NOT NULL,
  `state` VARCHAR(12) NOT NULL, `revision` INT NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`), UNIQUE KEY `multimodal_unpacked_live` (`tenant_id`,`live_box_id`),
  KEY `multimodal_unpacked_delivery` (`tenant_id`,`delivery_id`,`authorized_at`,`id`),
  KEY `multimodal_unpacked_worker` (`tenant_id`,`delivery_id`,`worker_id`,`authorized_at`,`id`),
  CONSTRAINT `multimodal_unpacked_order_fk` FOREIGN KEY (`tenant_id`,`order_id`)
    REFERENCES `multimodal_order_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_unpacked_delivery_fk` FOREIGN KEY (`tenant_id`,`delivery_id`)
    REFERENCES `multimodal_exception_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_unpacked_box_fk` FOREIGN KEY (`tenant_id`,`box_id`)
    REFERENCES `multimodal_container_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_unpacked_worker_fk` FOREIGN KEY (`tenant_id`,`worker_id`)
    REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_unpacked_state` CHECK ((`state`='authorized' AND `revision`=1 AND `live_box_id` IS NOT NULL AND `live_box_id`=`box_id`)
    OR (`state` IN ('revoked','unpacked') AND `revision`=2 AND `live_box_id` IS NULL))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `multimodal_delivered_unpacking_receipts` (
  `tenant_id` VARCHAR(191) NOT NULL, `operation_id` VARCHAR(36) NOT NULL, `authorization_id` VARCHAR(36) NOT NULL,
  `revision` INT NOT NULL, `schema_version` INT NOT NULL, `result_json` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`operation_id`), UNIQUE KEY `multimodal_unpacked_receipt_revision` (`tenant_id`,`authorization_id`,`revision`),
  CONSTRAINT `multimodal_unpacked_receipt_op_fk` FOREIGN KEY (`tenant_id`,`operation_id`)
    REFERENCES `multimodal_operation_index` (`tenant_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_unpacked_receipt_grant_fk` FOREIGN KEY (`tenant_id`,`authorization_id`)
    REFERENCES `multimodal_delivered_unpacking` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_unpacked_receipt_schema` CHECK (`revision` IN (1,2) AND `schema_version`=1)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
