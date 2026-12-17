-- 组织核定是独立的业务证据。企业原行与本记录在同一写事务更新，既有操作快照保持不变。
CREATE TABLE multimodal_enterprise_organization_records (
  tenant_id VARCHAR(191) NOT NULL,
  operation_id VARCHAR(36) NOT NULL,
  enterprise_id VARCHAR(36) NOT NULL,
  revision BIGINT UNSIGNED NOT NULL,
  body JSON NOT NULL,
  PRIMARY KEY (tenant_id,operation_id),
  UNIQUE KEY mm_org_revision (tenant_id,enterprise_id,revision),
  CONSTRAINT mm_org_enterprise FOREIGN KEY (tenant_id,enterprise_id)
    REFERENCES multimodal_enterprises (tenant_id,id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT mm_org_operation FOREIGN KEY (tenant_id,operation_id)
    REFERENCES multimodal_operation_index (tenant_id,operation_id) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
