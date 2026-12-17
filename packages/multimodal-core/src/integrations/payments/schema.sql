-- 仅MM14企业商户及支付证据结构草稿；正式编号、迁移登记和执行由中心负责。
-- 不新增操作账、资金账、队列或作业状态；依赖原multimodal_operations和022付款账。
CREATE TABLE multimodal_payment_merchant_owners (
  tenant_id VARCHAR(191) NOT NULL, provider VARCHAR(32) NOT NULL, merchant_id VARCHAR(191) NOT NULL,
  enterprise_id CHAR(36) NOT NULL, PRIMARY KEY (tenant_id,provider,merchant_id)
) ENGINE=InnoDB;
CREATE TABLE multimodal_payment_merchant_bindings (
  tenant_id VARCHAR(191) NOT NULL, id CHAR(36) NOT NULL, enterprise_id CHAR(36) NOT NULL,
  provider VARCHAR(32) NOT NULL, merchant_id VARCHAR(191) NOT NULL, configuration_id VARCHAR(191) NOT NULL,
  revision BIGINT NOT NULL, PRIMARY KEY (tenant_id,id), KEY enterprise_bindings (tenant_id,enterprise_id,id), KEY config_bindings (tenant_id,configuration_id,id)
) ENGINE=InnoDB;
CREATE TABLE multimodal_payment_merchant_versions (
  tenant_id VARCHAR(191) NOT NULL, id CHAR(36) NOT NULL, enterprise_id CHAR(36) NOT NULL, revision BIGINT NOT NULL,
  body JSON NOT NULL, PRIMARY KEY (tenant_id,id,revision)
) ENGINE=InnoDB;
CREATE TABLE multimodal_payment_evidence (
  tenant_id VARCHAR(191) NOT NULL, id CHAR(36) NOT NULL, enterprise_id CHAR(36) NOT NULL, item_id CHAR(36) NOT NULL,
  source_key CHAR(64) NOT NULL, received_at DATETIME(3) NOT NULL, body JSON NOT NULL,
  PRIMARY KEY (tenant_id,id), UNIQUE KEY original_provider_event (tenant_id,source_key), KEY item_evidence (tenant_id,item_id,received_at,id)
) ENGINE=InnoDB;
ALTER TABLE multimodal_operations ADD COLUMN payment_integration_result JSON NULL;
