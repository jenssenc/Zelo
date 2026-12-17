-- 仅保存已核实的客户对公转账引用及脱敏尾号，不复制账号全号或支付授权凭据。
CREATE TABLE multimodal_transfer_references (
  tenant_id VARCHAR(191) NOT NULL, user_id VARCHAR(191) NOT NULL,
  enterprise_id VARCHAR(36) NOT NULL, party_id VARCHAR(36) NOT NULL, account_id VARCHAR(36) NOT NULL,
  revision BIGINT UNSIGNED NOT NULL, operation_id VARCHAR(36) NOT NULL, body JSON NOT NULL,
  PRIMARY KEY (tenant_id,user_id,enterprise_id,party_id,account_id,revision),
  UNIQUE KEY mm_transfer_reference_operation (tenant_id,operation_id),
  CONSTRAINT mm_transfer_reference_revision CHECK (revision>0),
  CONSTRAINT mm_transfer_reference_original FOREIGN KEY (tenant_id,operation_id)
    REFERENCES multimodal_operation_index (tenant_id,operation_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT mm_transfer_reference_party FOREIGN KEY (tenant_id,enterprise_id,party_id)
    REFERENCES multimodal_parties (tenant_id,enterprise_id,id) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
