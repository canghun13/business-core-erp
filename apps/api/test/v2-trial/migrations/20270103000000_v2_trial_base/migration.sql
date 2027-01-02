-- V2 시험 전용. `migrate diff` 결과에서 테이블 콜레이션만 utf8mb4_unicode_ci를 utf8mb4_bin으로 고쳤다(03의 설계).
-- CreateTable
CREATE TABLE `test_warehouse` (
    `tenant_id` CHAR(36) NOT NULL,
    `id` CHAR(36) NOT NULL,
    `code` VARCHAR(50) NOT NULL,

    UNIQUE INDEX `test_warehouse_tenant_id_code_key`(`tenant_id`, `code`),
    PRIMARY KEY (`tenant_id`, `id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `test_item` (
    `tenant_id` CHAR(36) NOT NULL,
    `id` CHAR(36) NOT NULL,
    `code` VARCHAR(50) NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 0,

    UNIQUE INDEX `test_item_tenant_id_code_key`(`tenant_id`, `code`),
    PRIMARY KEY (`tenant_id`, `id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `test_balance` (
    `tenant_id` CHAR(36) NOT NULL,
    `item_id` CHAR(36) NOT NULL,
    `qty` DECIMAL(19, 6) NOT NULL,

    PRIMARY KEY (`tenant_id`, `item_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `test_line` (
    `tenant_id` CHAR(36) NOT NULL,
    `id` CHAR(36) NOT NULL,
    `item_id` CHAR(36) NOT NULL,
    `warehouse_id` CHAR(36) NULL,
    `qty` DECIMAL(19, 6) NOT NULL,

    PRIMARY KEY (`tenant_id`, `id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- AddForeignKey
ALTER TABLE `test_balance` ADD CONSTRAINT `test_balance_tenant_id_item_id_fkey` FOREIGN KEY (`tenant_id`, `item_id`) REFERENCES `test_item`(`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `test_line` ADD CONSTRAINT `test_line_tenant_id_item_id_fkey` FOREIGN KEY (`tenant_id`, `item_id`) REFERENCES `test_item`(`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `test_line` ADD CONSTRAINT `test_line_tenant_id_warehouse_id_fkey` FOREIGN KEY (`tenant_id`, `warehouse_id`) REFERENCES `test_warehouse`(`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;
