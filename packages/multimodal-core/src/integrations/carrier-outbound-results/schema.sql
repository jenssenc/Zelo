-- MM14正式迁移候选，仅供中心登记审查；本文件不作为可执行入口。
-- 唯一操作仍在multimodal_operations，尝试/状态仍在AsyncJob；这里只保存原准备请求及双方观察。
CREATE TABLE multimodal_carrier_command_requests (
  tenant_id VARCHAR(191) NOT NULL, operation_id VARCHAR(36) NOT NULL, enterprise_id VARCHAR(36) NOT NULL,
  connection_id VARCHAR(36) NOT NULL, execution_id VARCHAR(191) NOT NULL, action_key VARCHAR(191) NOT NULL,
  event_id VARCHAR(191) NULL, prepared_at DATETIME(3) NOT NULL, body JSON NOT NULL,
  PRIMARY KEY(tenant_id,operation_id), UNIQUE KEY carrier_command_execution(tenant_id,execution_id),
  KEY carrier_command_window(tenant_id,connection_id,prepared_at,operation_id), KEY carrier_command_event(tenant_id,event_id),
  FOREIGN KEY(tenant_id,connection_id) REFERENCES multimodal_carrier_connections(tenant_id,id) ON DELETE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE multimodal_carrier_event_requests (
  tenant_id VARCHAR(191) NOT NULL, operation_id VARCHAR(36) NOT NULL, enterprise_id VARCHAR(36) NOT NULL,
  connection_id VARCHAR(36) NOT NULL, execution_id VARCHAR(191) NOT NULL, action_key VARCHAR(191) NOT NULL,
  event_id VARCHAR(191) NOT NULL, outbox_id VARCHAR(36) NOT NULL, prepared_at DATETIME(3) NOT NULL, body JSON NOT NULL,
  PRIMARY KEY(tenant_id,operation_id), UNIQUE KEY carrier_event_request_execution(tenant_id,execution_id),
  UNIQUE KEY carrier_event_request_outbox(tenant_id,outbox_id), KEY carrier_event_request_event(tenant_id,event_id),
  FOREIGN KEY(tenant_id,connection_id) REFERENCES multimodal_carrier_connections(tenant_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(tenant_id,outbox_id) REFERENCES multimodal_carrier_outbox(tenant_id,id) ON DELETE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE multimodal_carrier_result_heads (
  tenant_id VARCHAR(191) NOT NULL, operation_id VARCHAR(36) NOT NULL, enterprise_id VARCHAR(36) NOT NULL,
  connection_id VARCHAR(36) NOT NULL, execution_id VARCHAR(191) NOT NULL, action_key VARCHAR(191) NOT NULL,
  outbox_id VARCHAR(36) NULL, revision BIGINT UNSIGNED NOT NULL, binding JSON NOT NULL,
  PRIMARY KEY(tenant_id,operation_id), UNIQUE KEY carrier_result_execution(tenant_id,execution_id),
  UNIQUE KEY carrier_result_outbox(tenant_id,outbox_id),
  KEY carrier_result_connection(tenant_id,connection_id),
  FOREIGN KEY(tenant_id,connection_id) REFERENCES multimodal_carrier_connections(tenant_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(tenant_id,outbox_id) REFERENCES multimodal_carrier_outbox(tenant_id,id) ON DELETE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE multimodal_carrier_result_versions (
  tenant_id VARCHAR(191) NOT NULL, operation_id VARCHAR(36) NOT NULL, revision BIGINT UNSIGNED NOT NULL,
  attempt INT UNSIGNED NOT NULL, fence BIGINT UNSIGNED NOT NULL, recorded_at DATETIME(3) NOT NULL, body JSON NOT NULL,
  PRIMARY KEY(tenant_id,operation_id,revision),
  FOREIGN KEY(tenant_id,operation_id) REFERENCES multimodal_carrier_result_heads(tenant_id,operation_id) ON DELETE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
