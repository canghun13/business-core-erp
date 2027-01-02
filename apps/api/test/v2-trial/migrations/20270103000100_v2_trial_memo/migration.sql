-- AlterTable
ALTER TABLE `test_line` ADD COLUMN `memo` VARCHAR(100) NULL;

-- CreateIndex
CREATE INDEX `test_line_tenant_id_memo_idx` ON `test_line`(`tenant_id`, `memo`);
