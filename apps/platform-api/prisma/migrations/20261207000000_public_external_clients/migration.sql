-- 追加外部客户身份；不转换内部/Rental客户、不授业务角色、不删除历史。
ALTER TABLE `User` ADD COLUMN `identityKind` VARCHAR(16) NOT NULL DEFAULT 'internal';
CREATE INDEX `users_identity_seats_idx` ON `User` (`tenantId`, `identityKind`, `isActive`);

CREATE TABLE `platform_client_policies` (
  `tenantId` VARCHAR(191) NOT NULL, `revision` INTEGER NOT NULL DEFAULT 1, `policy` JSON NOT NULL,
  `updatedBy` VARCHAR(191) NOT NULL, `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL, PRIMARY KEY (`tenantId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `platform_customer_accounts` (
  `userId` VARCHAR(191) NOT NULL, `tenantId` VARCHAR(191) NOT NULL, `phone` VARCHAR(32) NOT NULL,
  `state` VARCHAR(24) NOT NULL, `revision` INTEGER NOT NULL DEFAULT 1, `agreementVersion` VARCHAR(100) NOT NULL,
  `phoneVerifiedAt` DATETIME(3) NULL, `invitationHash` CHAR(64) NULL, `invitationExpiresAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `platform_clients_tenant_user_key` (`tenantId`, `userId`),
  UNIQUE INDEX `platform_clients_phone_key` (`tenantId`, `phone`),
  INDEX `platform_clients_list_idx` (`tenantId`, `state`, `createdAt`, `userId`), PRIMARY KEY (`userId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `platform_client_challenges` (
  `id` VARCHAR(36) NOT NULL, `tenantId` VARCHAR(191) NOT NULL, `requestKeyHash` CHAR(64) NOT NULL,
  `inputHash` CHAR(64) NOT NULL, `purpose` VARCHAR(32) NOT NULL, `phone` VARCHAR(32) NOT NULL,
  `subjectId` VARCHAR(191) NULL, `credentialVersion` INTEGER NULL, `bindingHash` CHAR(64) NOT NULL,
  `codeHash` CHAR(64) NOT NULL, `attempts` INTEGER NOT NULL DEFAULT 0, `delivery` VARCHAR(16) NOT NULL,
  `provider` VARCHAR(64) NULL, `externalRequestId` VARCHAR(191) NULL, `expiresAt` DATETIME(3) NOT NULL,
  `verifiedAt` DATETIME(3) NULL, `proofHash` CHAR(64) NULL, `proofExpiresAt` DATETIME(3) NULL,
  `consumedAt` DATETIME(3) NULL, `operationId` CHAR(64) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `platform_client_challenges_request_key` (`tenantId`, `requestKeyHash`),
  INDEX `platform_client_challenges_phone_idx` (`tenantId`, `phone`, `createdAt`),
  INDEX `platform_client_challenges_expiry_idx` (`expiresAt`), PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `platform_client_core_admissions` (
  `tenantId` VARCHAR(191) NOT NULL, `userId` VARCHAR(191) NOT NULL, `coreId` VARCHAR(128) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), PRIMARY KEY (`tenantId`, `userId`, `coreId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `platform_client_operations` (
  `id` CHAR(64) NOT NULL, `tenantId` VARCHAR(191) NOT NULL, `actorId` VARCHAR(191) NULL,
  `challengeId` VARCHAR(36) NULL, `kind` VARCHAR(32) NOT NULL, `inputHash` CHAR(64) NOT NULL, `receipt` JSON NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `platform_client_operations_owner_idx` (`tenantId`, `actorId`, `createdAt`), PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `platform_client_applications` (
  `id` VARCHAR(36) NOT NULL, `tenantId` VARCHAR(191) NOT NULL, `userId` VARCHAR(191) NOT NULL,
  `kind` VARCHAR(24) NOT NULL, `state` VARCHAR(16) NOT NULL, `reason` VARCHAR(1000) NOT NULL,
  `decisionReason` VARCHAR(1000) NULL,
  `revision` INTEGER NOT NULL DEFAULT 1, `handledBy` VARCHAR(191) NULL, `handledAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `updatedAt` DATETIME(3) NOT NULL,
  INDEX `platform_client_applications_pending_idx` (`tenantId`, `state`, `kind`, `createdAt`, `id`),
  INDEX `platform_client_applications_user_idx` (`tenantId`, `userId`, `kind`), PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `platform_public_action_grants` (
  `id` VARCHAR(36) NOT NULL, `tenantId` VARCHAR(191) NOT NULL, `tokenHash` CHAR(64) NOT NULL,
  `verifiedTokenHash` CHAR(64) NULL, `coreId` VARCHAR(128) NOT NULL, `purpose` VARCHAR(80) NOT NULL,
  `objectType` VARCHAR(80) NOT NULL, `objectId` VARCHAR(191) NOT NULL, `batchId` VARCHAR(191) NOT NULL,
  `version` VARCHAR(191) NOT NULL, `phone` VARCHAR(32) NOT NULL, `expiresAt` DATETIME(3) NOT NULL,
  `verifiedAt` DATETIME(3) NULL, `revokedAt` DATETIME(3) NULL, `consumedAt` DATETIME(3) NULL,
  `operationId` CHAR(64) NULL, `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `platform_public_grants_token_key` (`tokenHash`),
  UNIQUE INDEX `platform_public_grants_verified_token_key` (`verifiedTokenHash`),
  INDEX `platform_public_grants_object_idx` (`tenantId`, `coreId`, `objectId`),
  INDEX `platform_public_grants_expiry_idx` (`expiresAt`), PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `platform_client_policies` ADD CONSTRAINT `platform_client_policies_tenant_fkey`
  FOREIGN KEY (`tenantId`) REFERENCES `Tenant` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `platform_client_core_admissions` ADD CONSTRAINT `platform_client_core_admissions_tenant_fkey`
  FOREIGN KEY (`tenantId`) REFERENCES `Tenant` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `platform_customer_accounts` ADD CONSTRAINT `platform_clients_tenant_fkey`
  FOREIGN KEY (`tenantId`) REFERENCES `Tenant` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `platform_customer_accounts` ADD CONSTRAINT `platform_clients_user_fkey`
  FOREIGN KEY (`tenantId`, `userId`) REFERENCES `User` (`tenantId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `platform_client_challenges` ADD CONSTRAINT `platform_client_challenges_tenant_fkey`
  FOREIGN KEY (`tenantId`) REFERENCES `Tenant` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `platform_client_operations` ADD CONSTRAINT `platform_client_operations_tenant_fkey`
  FOREIGN KEY (`tenantId`) REFERENCES `Tenant` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `platform_client_applications` ADD CONSTRAINT `platform_client_applications_tenant_fkey`
  FOREIGN KEY (`tenantId`) REFERENCES `Tenant` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `platform_public_action_grants` ADD CONSTRAINT `platform_public_grants_tenant_fkey`
  FOREIGN KEY (`tenantId`) REFERENCES `Tenant` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
