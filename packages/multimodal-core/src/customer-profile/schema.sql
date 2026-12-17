-- 仅领域迁移草案；中心统一分配正式序号。不得由本文件自动执行。
CREATE TABLE multimodal_address_books (
  tenant_id VARCHAR(191) NOT NULL, id CHAR(64) NOT NULL, revision BIGINT UNSIGNED NOT NULL, body JSON NOT NULL,
  PRIMARY KEY (tenant_id,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE multimodal_addresses (
  tenant_id VARCHAR(191) NOT NULL, book_id CHAR(64) NOT NULL, id CHAR(36) NOT NULL,
  purpose VARCHAR(20) NOT NULL, state VARCHAR(20) NOT NULL, revision BIGINT UNSIGNED NOT NULL, updated_at DATETIME(3) NOT NULL, body JSON NOT NULL,
  PRIMARY KEY (tenant_id,book_id,id), KEY address_list (tenant_id,book_id,purpose,state,updated_at),
  CONSTRAINT multimodal_address_owner FOREIGN KEY (tenant_id,book_id) REFERENCES multimodal_address_books (tenant_id,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE multimodal_address_versions (
  tenant_id VARCHAR(191) NOT NULL, book_id CHAR(64) NOT NULL, id CHAR(36) NOT NULL, revision BIGINT UNSIGNED NOT NULL, body JSON NOT NULL,
  PRIMARY KEY (tenant_id,book_id,id,revision),
  CONSTRAINT multimodal_address_version_owner FOREIGN KEY (tenant_id,book_id,id) REFERENCES multimodal_addresses (tenant_id,book_id,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
-- 扩唯一原操作账，不另建操作/身份/验证表。中心同时扩原结果读取联合与审计分派。
ALTER TABLE multimodal_operations ADD COLUMN customer_profile_result JSON NULL;
