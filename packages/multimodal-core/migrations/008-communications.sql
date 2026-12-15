-- 持久客服、订阅及原事件收件关系。个人清空保留原事件引用和业务证据；不创建第二事件或操作账。
ALTER TABLE `multimodal_operations`
  ADD COLUMN `communications_result` JSON NULL,
  DROP CHECK `multimodal_operation_result_presence`,
  ADD CONSTRAINT `multimodal_operation_result_presence` CHECK (
    (`enterprise_id` IS NOT NULL AND `result` IS NOT NULL AND JSON_TYPE(`result`)='OBJECT') OR
    (`enterprise_id` IS NULL AND `result` IS NULL AND (
      (`transport_result` IS NOT NULL AND `resource_safety_result` IS NULL AND `communications_result` IS NULL
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`transport_result`,'$.operationId'))=`operation_id`,FALSE)
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`transport_result`,'$.record.tenantId'))=`tenant_id`,FALSE)
        AND COALESCE(JSON_TYPE(JSON_EXTRACT(`transport_result`,'$.record.enterpriseId'))='NULL',FALSE)
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`transport_result`,'$.record.kind')) IN ('node','reference_route'),FALSE)) OR
      (`resource_safety_result` IS NOT NULL AND `transport_result` IS NULL AND `communications_result` IS NULL
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`resource_safety_result`,'$.operationId'))=`operation_id`,FALSE)
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`resource_safety_result`,'$.safety.tenantId'))=`tenant_id`,FALSE)
        AND COALESCE(JSON_TYPE(JSON_EXTRACT(`resource_safety_result`,'$.safety.enterpriseId'))='NULL',FALSE)
        AND COALESCE(JSON_TYPE(JSON_EXTRACT(`resource_safety_result`,'$.safety.data'))='OBJECT',FALSE)) OR
      (`communications_result` IS NOT NULL AND `transport_result` IS NULL AND `resource_safety_result` IS NULL
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`communications_result`,'$.operationId'))=`operation_id`,FALSE)
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`communications_result`,'$.tenantId'))=`tenant_id`,FALSE)
        AND COALESCE(JSON_TYPE(JSON_EXTRACT(`communications_result`,'$.enterpriseId'))='NULL',FALSE)
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`communications_result`,'$.communications.kind')) IN ('support','messages','subscription'),FALSE))
    ))
  );

CREATE TABLE `multimodal_support_cases` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NULL,
  `requester_user_id` VARCHAR(191) NOT NULL, `requester_audience` VARCHAR(16) NOT NULL,
  `category` VARCHAR(20) NOT NULL, `state` VARCHAR(24) NOT NULL, `title` VARCHAR(160) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`),
  KEY `multimodal_support_requester` (`tenant_id`,`requester_user_id`,`requester_audience`,`updated_at`),
  KEY `multimodal_support_enterprise` (`tenant_id`,`enterprise_id`,`state`,`updated_at`),
  CONSTRAINT `multimodal_support_enterprise_fk` FOREIGN KEY (`tenant_id`,`enterprise_id`)
    REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_support_audience` CHECK (`requester_audience` IN ('operator','client')),
  CONSTRAINT `multimodal_support_category` CHECK (`category` IN ('consultation','complaint','suggestion')),
  CONSTRAINT `multimodal_support_state` CHECK (`state` IN ('open','processing','awaiting_customer','resolved','closed')),
  CONSTRAINT `multimodal_support_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740990)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `multimodal_support_versions` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL,
  `enterprise_id` VARCHAR(36) NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`,`revision`),
  CONSTRAINT `multimodal_support_version_fk` FOREIGN KEY (`tenant_id`,`id`)
    REFERENCES `multimodal_support_cases` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `multimodal_support_entries` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `case_id` VARCHAR(36) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`),
  UNIQUE KEY `multimodal_support_entry_revision` (`tenant_id`,`case_id`,`revision`),
  CONSTRAINT `multimodal_support_entry_fk` FOREIGN KEY (`tenant_id`,`case_id`,`revision`)
    REFERENCES `multimodal_support_versions` (`tenant_id`,`id`,`revision`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `multimodal_message_subscriptions` (
  `tenant_id` VARCHAR(191) NOT NULL, `user_id` VARCHAR(191) NOT NULL, `audience` VARCHAR(16) NOT NULL,
  `topic` VARCHAR(24) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`user_id`,`audience`,`topic`),
  CONSTRAINT `multimodal_subscription_audience` CHECK (`audience` IN ('operator','client')),
  CONSTRAINT `multimodal_subscription_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740990)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- 公共事件表使用其独立字符排序及生命周期；引用由原事件保留参加者保护，不改公共表或依赖级联删除。
CREATE TABLE `multimodal_message_recipients` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `event_id` VARCHAR(128) NOT NULL,
  `user_id` VARCHAR(191) NOT NULL, `audience` VARCHAR(16) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL,
  `received_at` DATETIME(3) NOT NULL, `read_at` DATETIME(3) NULL, `archived_at` DATETIME(3) NULL, `cleared_at` DATETIME(3) NULL,
  PRIMARY KEY (`tenant_id`,`id`),
  UNIQUE KEY `multimodal_message_delivery` (`tenant_id`,`event_id`,`user_id`,`audience`),
  KEY `multimodal_message_inbox` (`tenant_id`,`user_id`,`audience`,`received_at`,`id`),
  CONSTRAINT `multimodal_message_audience` CHECK (`audience` IN ('operator','client')),
  CONSTRAINT `multimodal_message_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740990)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
