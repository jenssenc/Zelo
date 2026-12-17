-- 仅保存本人的多式联运业务联系资料。登录与验证沿底座原账，操作沿原 customer_profile_result 收据。
CREATE TABLE multimodal_business_contacts (
  tenant_id VARCHAR(191) NOT NULL, user_id VARCHAR(191) NOT NULL, revision BIGINT UNSIGNED NOT NULL,
  operation_id VARCHAR(36) NOT NULL, body JSON NOT NULL,
  PRIMARY KEY (tenant_id,user_id,revision),
  UNIQUE KEY mm_contact_operation (tenant_id,operation_id),
  CONSTRAINT mm_contact_revision CHECK (revision>0),
  CONSTRAINT mm_contact_original FOREIGN KEY (tenant_id,operation_id)
    REFERENCES multimodal_operation_index (tenant_id,operation_id) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
