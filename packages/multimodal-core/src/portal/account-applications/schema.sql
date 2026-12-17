-- 官网申请与正式档案分开。修订只追加，站点受理号与审核原操作分别约束。
CREATE TABLE multimodal_portal_account_requests (
  tenant_id VARCHAR(191) NOT NULL, id VARCHAR(36) NOT NULL, revision BIGINT UNSIGNED NOT NULL,
  operation_id VARCHAR(36) NOT NULL, kind VARCHAR(16) NOT NULL, state VARCHAR(16) NOT NULL,
  source_sha256 CHAR(64) NOT NULL, updated_at DATETIME(3) NOT NULL, body JSON NOT NULL,
  applicant_id VARCHAR(191) NULL,
  PRIMARY KEY (tenant_id,id,revision),
  UNIQUE KEY mm_portal_application_operation (tenant_id,operation_id),
  KEY mm_portal_mine (tenant_id,applicant_id,id,revision),
  KEY mm_portal_application_queue (tenant_id,kind,state,updated_at,id),
  CONSTRAINT mm_portal_application_revision CHECK (revision>0)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- 仅记录经本人指定的申请与原客户建档收据的关系，不生成第二个操作或客户身份。
CREATE TABLE multimodal_customer_registrations (
  tenant_id VARCHAR(191) NOT NULL, application_id VARCHAR(36) NOT NULL, approval_revision BIGINT UNSIGNED NOT NULL,
  enterprise_id VARCHAR(36) NOT NULL, party_id VARCHAR(36) NOT NULL, operation_id VARCHAR(36) NOT NULL,
  PRIMARY KEY (tenant_id,application_id),
  UNIQUE KEY mm_registration_operation (tenant_id,operation_id),
  CONSTRAINT mm_registration_application FOREIGN KEY (tenant_id,application_id,approval_revision)
    REFERENCES multimodal_portal_account_requests (tenant_id,id,revision) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT mm_registration_party FOREIGN KEY (tenant_id,enterprise_id,party_id)
    REFERENCES multimodal_parties (tenant_id,enterprise_id,id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT mm_registration_operation_ref FOREIGN KEY (tenant_id,operation_id)
    REFERENCES multimodal_operation_index (tenant_id,operation_id) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
