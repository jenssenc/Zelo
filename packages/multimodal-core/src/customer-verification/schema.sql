-- 一份客户档案一条不可变的审核版本链。本人身份、申请时成员修订及文件版本均留在原提交中。
CREATE TABLE multimodal_customer_verifications (
  tenant_id VARCHAR(191) NOT NULL, enterprise_id VARCHAR(36) NOT NULL, party_id VARCHAR(36) NOT NULL,
  revision BIGINT UNSIGNED NOT NULL, operation_id VARCHAR(36) NOT NULL,
  state VARCHAR(16) NOT NULL, body JSON NOT NULL,
  PRIMARY KEY (tenant_id,enterprise_id,party_id,revision),
  UNIQUE KEY mm_verification_operation (tenant_id,operation_id),
  KEY mm_verification_queue (tenant_id,state,enterprise_id,party_id,revision),
  CONSTRAINT mm_customer_verification_state CHECK (revision>0 AND state IN ('pending','returned','approved','rejected')),
  CONSTRAINT mm_customer_verification_party FOREIGN KEY (tenant_id,enterprise_id,party_id)
    REFERENCES multimodal_parties (tenant_id,enterprise_id,id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT mm_customer_verification_op FOREIGN KEY (tenant_id,operation_id)
    REFERENCES multimodal_operation_index (tenant_id,operation_id) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
