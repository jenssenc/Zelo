-- 仅保存本人提出的关系申请及其一次终态。登录沿原客户账号，实际成员关系仍在原客户目录。
CREATE TABLE multimodal_customer_link_requests (
  tenant_id VARCHAR(191) NOT NULL, request_no CHAR(18) NOT NULL, revision TINYINT UNSIGNED NOT NULL,
  enterprise_id VARCHAR(36) NOT NULL, user_id VARCHAR(191) NOT NULL, operation_id VARCHAR(36) NOT NULL,
  state VARCHAR(12) NOT NULL, body JSON NOT NULL,
  PRIMARY KEY (tenant_id,request_no,revision),
  UNIQUE KEY mm_customer_link_operation (tenant_id,operation_id),
  KEY mm_customer_link_owner (tenant_id,user_id,request_no,revision),
  CONSTRAINT mm_customer_link_state CHECK ((revision=1 AND state='pending') OR (revision=2 AND state IN ('bound','withdrawn'))),
  CONSTRAINT mm_customer_link_operation_ref FOREIGN KEY (tenant_id,operation_id)
    REFERENCES multimodal_operation_index (tenant_id,operation_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT mm_customer_link_enterprise_ref FOREIGN KEY (tenant_id,enterprise_id)
    REFERENCES multimodal_enterprises (tenant_id,id) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
