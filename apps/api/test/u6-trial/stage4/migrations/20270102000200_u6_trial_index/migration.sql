-- 의도한 실패: 둘째 문장이 실패하고(1061, 같은 인덱스) 셋째 문장은 실행되지 않는다.
CREATE INDEX `u6_trial_line_qty` ON `u6_trial_line` (`qty`);
CREATE INDEX `u6_trial_line_qty` ON `u6_trial_line` (`qty`);
CREATE INDEX `u6_trial_item_name` ON `u6_trial_item` (`name`);
