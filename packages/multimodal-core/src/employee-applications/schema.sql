-- 前进迁移候选。每次办理只追加一条版本，该版本也是原操作收据。不存密码、验证码或邀请令牌。
CREATE TABLE multimodal_staff_requests (
  tenant_id VARCHAR(191) NOT NULL, enterprise_id VARCHAR(36) NOT NULL, id VARCHAR(36) NOT NULL,
  revision BIGINT UNSIGNED NOT NULL, operation_id VARCHAR(36) NOT NULL,
  state VARCHAR(24) NOT NULL, updated_at DATETIME(3) NOT NULL, body JSON NOT NULL,
  PRIMARY KEY (tenant_id,id,revision),
  UNIQUE KEY mm_staff_operation (tenant_id,operation_id),
  KEY mm_staff_enterprise (tenant_id,enterprise_id,state,updated_at,id),
  KEY mm_staff_pending (tenant_id,state,updated_at,id),
  CONSTRAINT mm_staff_enterprise_ref FOREIGN KEY (tenant_id,enterprise_id)
    REFERENCES multimodal_enterprises (tenant_id,id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT mm_staff_operation_ref FOREIGN KEY (tenant_id,operation_id)
    REFERENCES multimodal_operation_index (tenant_id,operation_id) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
