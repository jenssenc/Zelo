-- MM04仓储草稿，只供负责人纳入正式迁移序列；不独立执行。
CREATE TABLE multimodal_portal_records (
 tenant_id VARCHAR(191) NOT NULL, id CHAR(36) NOT NULL, kind VARCHAR(24) NOT NULL,
 revision BIGINT UNSIGNED NOT NULL, state VARCHAR(32) NOT NULL,
 published_revision BIGINT UNSIGNED NULL, publication_floor_revision BIGINT UNSIGNED NOT NULL DEFAULT 0, availability VARCHAR(24) NULL, preference_user VARCHAR(191) NULL,
 PRIMARY KEY (tenant_id,id), UNIQUE KEY uq_portal_preference (tenant_id,preference_user), KEY ix_portal_kind (tenant_id,kind,state)
) ENGINE=InnoDB;
CREATE TABLE multimodal_portal_versions (
 tenant_id VARCHAR(191) NOT NULL, id CHAR(36) NOT NULL, revision BIGINT UNSIGNED NOT NULL, kind VARCHAR(24) NOT NULL,
 owner_id VARCHAR(191) NOT NULL, enterprise_id CHAR(36) NULL, state VARCHAR(32) NOT NULL, title VARCHAR(200) NOT NULL,
 category_id CHAR(36) NULL, content_kind VARCHAR(32) NULL, publish_at DATETIME(3) NULL, expires_at DATETIME(3) NULL,
 priority INT NOT NULL, updated_at DATETIME(3) NOT NULL, body JSON NOT NULL,
 PRIMARY KEY (tenant_id,id,revision), KEY ix_portal_owner (tenant_id,kind,owner_id), KEY ix_portal_category (tenant_id,category_id,content_kind),
 CONSTRAINT fk_portal_version_record FOREIGN KEY (tenant_id,id) REFERENCES multimodal_portal_records(tenant_id,id)
) ENGINE=InnoDB;
CREATE TABLE multimodal_portal_reads (
 tenant_id VARCHAR(191) NOT NULL, content_id CHAR(36) NOT NULL, reader_key VARCHAR(191) NOT NULL,
 read_day DATE NOT NULL, read_at DATETIME(3) NOT NULL,
 PRIMARY KEY (tenant_id,content_id,reader_key,read_day), KEY ix_portal_popular (tenant_id,content_id,read_at),
 CONSTRAINT fk_portal_read_content FOREIGN KEY (tenant_id,content_id) REFERENCES multimodal_portal_records(tenant_id,id)
) ENGINE=InnoDB;
ALTER TABLE multimodal_operations ADD COLUMN portal_result JSON NULL;
