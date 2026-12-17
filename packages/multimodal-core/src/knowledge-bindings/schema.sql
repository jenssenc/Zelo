-- 领域引用草案，仅由中心分配正式迁移编号并核收后使用；本阶段不执行。
-- 不保存知识正文、索引、操作账或C06 ACL；原操作结果仍归multimodal_operations。
CREATE TABLE multimodal_knowledge_bindings (
  tenant_id VARCHAR(191) NOT NULL,
  id CHAR(36) NOT NULL,
  category_id CHAR(36) NOT NULL,
  content_id CHAR(36) NOT NULL,
  document_id VARCHAR(191) NOT NULL,
  projection VARCHAR(20) NOT NULL,
  state VARCHAR(20) NOT NULL,
  revision BIGINT UNSIGNED NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  body JSON NOT NULL,
  PRIMARY KEY (tenant_id,id),
  KEY mm_knowledge_category (tenant_id,category_id,projection,state),
  KEY mm_knowledge_content (tenant_id,content_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
CREATE TABLE multimodal_knowledge_binding_versions (
  tenant_id VARCHAR(191) NOT NULL,
  id CHAR(36) NOT NULL,
  category_id CHAR(36) NOT NULL,
  content_id CHAR(36) NOT NULL,
  document_id VARCHAR(191) NOT NULL,
  projection VARCHAR(20) NOT NULL,
  state VARCHAR(20) NOT NULL,
  revision BIGINT UNSIGNED NOT NULL,
  body JSON NOT NULL,
  PRIMARY KEY (tenant_id,id,revision)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
