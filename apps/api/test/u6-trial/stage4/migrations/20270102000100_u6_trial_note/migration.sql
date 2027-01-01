-- stage2의 실패를 rolled-back 처리한 뒤 다시 적용하는 수정본.
ALTER TABLE `u6_trial_item` ADD COLUMN `note` VARCHAR(100) NULL;
