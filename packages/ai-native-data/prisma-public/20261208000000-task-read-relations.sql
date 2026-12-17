-- Current task-reading relations, authored only by a registered trusted producer.
-- No backfill from roles, prior approvals or task ownership; no execution authority.
CREATE TABLE `ai_task_read_relations` (
  `scope_id` VARCHAR(36) NOT NULL,
  `task_id` VARCHAR(36) NOT NULL,
  `subject_id` VARCHAR(191) NOT NULL,
  `audience` VARCHAR(16) NOT NULL,
  `relation` VARCHAR(16) NOT NULL,
  `state` VARCHAR(16) NOT NULL,
  `revision` INT UNSIGNED NOT NULL,
  `projections` JSON NOT NULL,
  `required_permissions` JSON NOT NULL,
  `expires_at` DATETIME(3) NOT NULL,
  `producer_id` VARCHAR(80) NOT NULL,
  `source_key` VARCHAR(191) NOT NULL,
  `source_revision` VARCHAR(191) NOT NULL,
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`scope_id`, `task_id`, `subject_id`, `audience`, `relation`),
  INDEX `ai_task_read_relations_subject_idx` (`scope_id`, `subject_id`, `audience`, `state`, `expires_at`, `task_id`),
  CONSTRAINT `ai_task_read_relations_task_fkey` FOREIGN KEY (`scope_id`, `task_id`)
    REFERENCES `ai_tasks` (`scopeId`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
