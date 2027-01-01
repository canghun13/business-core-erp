-- U6 시험 전용. 실제 업무 테이블이 아니다. 절차: docs/architecture/10-verification-plan.md
CREATE TABLE `u6_trial_item` (
  `tenant_id` CHAR(36) NOT NULL,
  `id` CHAR(36) NOT NULL,
  `code` VARCHAR(100) NOT NULL,
  `name` VARCHAR(100) NOT NULL,
  PRIMARY KEY (`tenant_id`, `id`),
  UNIQUE KEY `u6_trial_item_code` (`tenant_id`, `code`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `u6_trial_balance` (
  `tenant_id` CHAR(36) NOT NULL,
  `item_id` CHAR(36) NOT NULL,
  `qty` DECIMAL(19, 6) NOT NULL,
  PRIMARY KEY (`tenant_id`, `item_id`),
  CONSTRAINT `u6_trial_balance_item` FOREIGN KEY (`tenant_id`, `item_id`)
    REFERENCES `u6_trial_item` (`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `u6_trial_line` (
  `tenant_id` CHAR(36) NOT NULL,
  `id` CHAR(36) NOT NULL,
  `item_id` CHAR(36) NOT NULL,
  `qty` DECIMAL(19, 6) NOT NULL,
  PRIMARY KEY (`tenant_id`, `id`),
  CONSTRAINT `u6_trial_line_item` FOREIGN KEY (`tenant_id`, `item_id`)
    REFERENCES `u6_trial_item` (`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
