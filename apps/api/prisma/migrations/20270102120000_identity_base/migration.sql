-- CreateTable
CREATE TABLE `app_user` (
    `id` CHAR(36) NOT NULL,
    `email` VARCHAR(254) NOT NULL,
    `display_name` VARCHAR(100) NOT NULL,
    `password_hash` VARCHAR(255) NULL,
    `kind` ENUM('NORMAL', 'DEMO') NOT NULL DEFAULT 'NORMAL',
    `status` ENUM('ACTIVE', 'DISABLED') NOT NULL DEFAULT 'ACTIVE',
    `password_changed_at` DATETIME(3) NULL,
    `version` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `app_user_email_key`(`email`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `auth_session` (
    `id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `environment` VARCHAR(32) NOT NULL,
    `last_tenant_id` CHAR(36) NULL,
    `user_agent` VARCHAR(255) NULL,
    `idle_expires_at` DATETIME(3) NOT NULL,
    `absolute_expires_at` DATETIME(3) NOT NULL,
    `last_refreshed_at` DATETIME(3) NOT NULL,
    `revoked_at` DATETIME(3) NULL,
    `revoke_reason` VARCHAR(32) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `auth_session_user_id_revoked_at_created_at_idx`(`user_id`, `revoked_at`, `created_at`),
    INDEX `auth_session_last_tenant_id_idx`(`last_tenant_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `auth_refresh_token` (
    `session_id` CHAR(36) NOT NULL,
    `id` CHAR(36) NOT NULL,
    `token_hash` CHAR(64) NOT NULL,
    `rotated_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `auth_refresh_token_token_hash_key`(`token_hash`),
    PRIMARY KEY (`session_id`, `id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `password_reset_token` (
    `id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `active_user_id` CHAR(36) NULL,
    `token_hash` CHAR(64) NOT NULL,
    `issued_by` CHAR(36) NULL,
    `issued_tenant_id` CHAR(36) NULL,
    `expires_at` DATETIME(3) NOT NULL,
    `used_at` DATETIME(3) NULL,
    `revoked_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `password_reset_token_active_user_id_key`(`active_user_id`),
    UNIQUE INDEX `password_reset_token_token_hash_key`(`token_hash`),
    INDEX `password_reset_token_user_id_idx`(`user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `platform_admin` (
    `id` CHAR(36) NOT NULL,
    `email` VARCHAR(254) NOT NULL,
    `password_hash` VARCHAR(255) NOT NULL,
    `status` ENUM('ACTIVE', 'DISABLED') NOT NULL DEFAULT 'ACTIVE',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `platform_admin_email_key`(`email`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `platform_session` (
    `id` CHAR(36) NOT NULL,
    `admin_id` CHAR(36) NOT NULL,
    `environment` VARCHAR(32) NOT NULL,
    `user_agent` VARCHAR(255) NULL,
    `idle_expires_at` DATETIME(3) NOT NULL,
    `absolute_expires_at` DATETIME(3) NOT NULL,
    `last_refreshed_at` DATETIME(3) NOT NULL,
    `revoked_at` DATETIME(3) NULL,
    `revoke_reason` VARCHAR(32) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `platform_session_admin_id_revoked_at_created_at_idx`(`admin_id`, `revoked_at`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `platform_refresh_token` (
    `session_id` CHAR(36) NOT NULL,
    `id` CHAR(36) NOT NULL,
    `token_hash` CHAR(64) NOT NULL,
    `rotated_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `platform_refresh_token_token_hash_key`(`token_hash`),
    PRIMARY KEY (`session_id`, `id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `tenant` (
    `id` CHAR(36) NOT NULL,
    `code` VARCHAR(64) NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `type` ENUM('NORMAL', 'DEMO', 'TEST') NOT NULL DEFAULT 'NORMAL',
    `status` ENUM('ACTIVE', 'SUSPENDED') NOT NULL DEFAULT 'ACTIVE',
    `session_idle_minutes` INTEGER NULL,
    `password_min_length` INTEGER NULL,
    `version` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` CHAR(36) NULL,
    `updated_at` DATETIME(3) NOT NULL,
    `updated_by` CHAR(36) NULL,

    UNIQUE INDEX `tenant_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `membership` (
    `tenant_id` CHAR(36) NOT NULL,
    `id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `status` ENUM('ACTIVE', 'DISABLED') NOT NULL DEFAULT 'ACTIVE',
    `version` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` CHAR(36) NULL,
    `updated_at` DATETIME(3) NOT NULL,
    `updated_by` CHAR(36) NULL,

    INDEX `membership_user_id_idx`(`user_id`),
    UNIQUE INDEX `membership_tenant_id_user_id_key`(`tenant_id`, `user_id`),
    PRIMARY KEY (`tenant_id`, `id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `company` (
    `tenant_id` CHAR(36) NOT NULL,
    `id` CHAR(36) NOT NULL,
    `code` VARCHAR(64) NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `status` ENUM('ACTIVE', 'DISABLED') NOT NULL DEFAULT 'ACTIVE',
    `version` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` CHAR(36) NULL,
    `updated_at` DATETIME(3) NOT NULL,
    `updated_by` CHAR(36) NULL,

    UNIQUE INDEX `company_tenant_id_code_key`(`tenant_id`, `code`),
    PRIMARY KEY (`tenant_id`, `id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `role` (
    `tenant_id` CHAR(36) NOT NULL,
    `id` CHAR(36) NOT NULL,
    `code` VARCHAR(64) NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `template` VARCHAR(32) NULL,
    `version` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` CHAR(36) NULL,
    `updated_at` DATETIME(3) NOT NULL,
    `updated_by` CHAR(36) NULL,

    UNIQUE INDEX `role_tenant_id_code_key`(`tenant_id`, `code`),
    PRIMARY KEY (`tenant_id`, `id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `role_permission` (
    `tenant_id` CHAR(36) NOT NULL,
    `role_id` CHAR(36) NOT NULL,
    `permission_code` VARCHAR(64) NOT NULL,

    PRIMARY KEY (`tenant_id`, `role_id`, `permission_code`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `role_assignment` (
    `tenant_id` CHAR(36) NOT NULL,
    `id` CHAR(36) NOT NULL,
    `membership_id` CHAR(36) NOT NULL,
    `role_id` CHAR(36) NOT NULL,
    `scope_type` ENUM('TENANT', 'COMPANY') NOT NULL,
    `company_id` CHAR(36) NULL,
    `scope_key` VARCHAR(44) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` CHAR(36) NULL,

    INDEX `role_assignment_tenant_id_role_id_idx`(`tenant_id`, `role_id`),
    INDEX `role_assignment_tenant_id_company_id_idx`(`tenant_id`, `company_id`),
    UNIQUE INDEX `role_assignment_tenant_id_membership_id_role_id_scope_key_key`(`tenant_id`, `membership_id`, `role_id`, `scope_key`),
    PRIMARY KEY (`tenant_id`, `id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `user_invitation` (
    `tenant_id` CHAR(36) NOT NULL,
    `id` CHAR(36) NOT NULL,
    `email` VARCHAR(254) NOT NULL,
    `pending_email` VARCHAR(254) NULL,
    `token_hash` CHAR(64) NOT NULL,
    `grants` JSON NOT NULL,
    `status` ENUM('PENDING', 'ACCEPTED', 'REVOKED') NOT NULL DEFAULT 'PENDING',
    `expires_at` DATETIME(3) NOT NULL,
    `invited_by` CHAR(36) NULL,
    `invited_by_platform_admin_id` CHAR(36) NULL,
    `accepted_user_id` CHAR(36) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `user_invitation_token_hash_key`(`token_hash`),
    INDEX `user_invitation_tenant_id_invited_by_idx`(`tenant_id`, `invited_by`),
    INDEX `user_invitation_invited_by_platform_admin_id_idx`(`invited_by_platform_admin_id`),
    INDEX `user_invitation_accepted_user_id_idx`(`accepted_user_id`),
    UNIQUE INDEX `user_invitation_tenant_id_pending_email_key`(`tenant_id`, `pending_email`),
    PRIMARY KEY (`tenant_id`, `id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `auth_event` (
    `id` CHAR(36) NOT NULL,
    `occurred_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `type` VARCHAR(48) NOT NULL,
    `user_id` CHAR(36) NULL,
    `tenant_id` CHAR(36) NULL,
    `session_id` CHAR(36) NULL,
    `environment` VARCHAR(32) NOT NULL,
    `trace_id` CHAR(36) NULL,
    `detail` JSON NULL,

    INDEX `auth_event_user_id_occurred_at_idx`(`user_id`, `occurred_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `audit_log` (
    `tenant_id` CHAR(36) NOT NULL,
    `id` CHAR(36) NOT NULL,
    `company_id` CHAR(36) NULL,
    `actor_id` CHAR(36) NULL,
    `action` VARCHAR(64) NOT NULL,
    `target_type` VARCHAR(32) NOT NULL,
    `target_id` CHAR(36) NOT NULL,
    `changes` JSON NULL,
    `reason` VARCHAR(500) NULL,
    `trace_id` CHAR(36) NULL,
    `occurred_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `audit_log_tenant_id_occurred_at_id_idx`(`tenant_id`, `occurred_at`, `id`),
    INDEX `audit_log_tenant_id_company_id_idx`(`tenant_id`, `company_id`),
    PRIMARY KEY (`tenant_id`, `id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `idempotency_record` (
    `tenant_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `idempotency_key` CHAR(36) NOT NULL,
    `request_hash` CHAR(64) NOT NULL,
    `resource_id` CHAR(36) NULL,
    `status_code` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`tenant_id`, `user_id`, `idempotency_key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `platform_idempotency_record` (
    `platform_admin_id` CHAR(36) NOT NULL,
    `idempotency_key` CHAR(36) NOT NULL,
    `request_hash` CHAR(64) NOT NULL,
    `resource_id` CHAR(36) NULL,
    `status_code` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`platform_admin_id`, `idempotency_key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- AddForeignKey
ALTER TABLE `auth_session` ADD CONSTRAINT `auth_session_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `app_user`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `auth_session` ADD CONSTRAINT `auth_session_last_tenant_id_fkey` FOREIGN KEY (`last_tenant_id`) REFERENCES `tenant`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `auth_refresh_token` ADD CONSTRAINT `auth_refresh_token_session_id_fkey` FOREIGN KEY (`session_id`) REFERENCES `auth_session`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `password_reset_token` ADD CONSTRAINT `password_reset_token_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `app_user`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `platform_session` ADD CONSTRAINT `platform_session_admin_id_fkey` FOREIGN KEY (`admin_id`) REFERENCES `platform_admin`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `platform_refresh_token` ADD CONSTRAINT `platform_refresh_token_session_id_fkey` FOREIGN KEY (`session_id`) REFERENCES `platform_session`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `membership` ADD CONSTRAINT `membership_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenant`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `membership` ADD CONSTRAINT `membership_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `app_user`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `company` ADD CONSTRAINT `company_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenant`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `role` ADD CONSTRAINT `role_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenant`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `role_permission` ADD CONSTRAINT `role_permission_tenant_id_role_id_fkey` FOREIGN KEY (`tenant_id`, `role_id`) REFERENCES `role`(`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `role_assignment` ADD CONSTRAINT `role_assignment_tenant_id_membership_id_fkey` FOREIGN KEY (`tenant_id`, `membership_id`) REFERENCES `membership`(`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `role_assignment` ADD CONSTRAINT `role_assignment_tenant_id_role_id_fkey` FOREIGN KEY (`tenant_id`, `role_id`) REFERENCES `role`(`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `role_assignment` ADD CONSTRAINT `role_assignment_tenant_id_company_id_fkey` FOREIGN KEY (`tenant_id`, `company_id`) REFERENCES `company`(`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `user_invitation` ADD CONSTRAINT `user_invitation_tenant_id_invited_by_fkey` FOREIGN KEY (`tenant_id`, `invited_by`) REFERENCES `membership`(`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `user_invitation` ADD CONSTRAINT `user_invitation_invited_by_platform_admin_id_fkey` FOREIGN KEY (`invited_by_platform_admin_id`) REFERENCES `platform_admin`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `user_invitation` ADD CONSTRAINT `user_invitation_accepted_user_id_fkey` FOREIGN KEY (`accepted_user_id`) REFERENCES `app_user`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `audit_log` ADD CONSTRAINT `audit_log_tenant_id_fkey` FOREIGN KEY (`tenant_id`) REFERENCES `tenant`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `audit_log` ADD CONSTRAINT `audit_log_tenant_id_company_id_fkey` FOREIGN KEY (`tenant_id`, `company_id`) REFERENCES `company`(`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `idempotency_record` ADD CONSTRAINT `idempotency_record_tenant_id_user_id_fkey` FOREIGN KEY (`tenant_id`, `user_id`) REFERENCES `membership`(`tenant_id`, `user_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `platform_idempotency_record` ADD CONSTRAINT `platform_idempotency_record_platform_admin_id_fkey` FOREIGN KEY (`platform_admin_id`) REFERENCES `platform_admin`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;
