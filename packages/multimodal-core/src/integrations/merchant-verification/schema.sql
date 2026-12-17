-- 草稿，非正式迁移，不执行。中心编号；依赖原 MM02、唯一 multimodal_operations 和支付商户 owners 表。
CREATE TABLE multimodal_merchant_verifications (
  tenant_id VARCHAR(191) NOT NULL, id CHAR(36) NOT NULL, enterprise_id CHAR(36) NOT NULL,
  provider VARCHAR(40) NOT NULL, merchant_id VARCHAR(191) NOT NULL, revision BIGINT NOT NULL, state VARCHAR(20) NOT NULL,
  PRIMARY KEY (tenant_id,id), KEY enterprise_verifications (tenant_id,enterprise_id,id),
  KEY merchant_current (tenant_id,provider,merchant_id,state,id)
) ENGINE=InnoDB;
CREATE TABLE multimodal_merchant_verification_versions (
  tenant_id VARCHAR(191) NOT NULL, id CHAR(36) NOT NULL, enterprise_id CHAR(36) NOT NULL, revision BIGINT NOT NULL,
  body JSON NOT NULL, PRIMARY KEY (tenant_id,id,revision)
) ENGINE=InnoDB;
-- 本模块不新增 operations 表。中心在唯一原账分配一个结果投影，沿 MerchantVerificationOriginalOperations 保存/解码并审计。
