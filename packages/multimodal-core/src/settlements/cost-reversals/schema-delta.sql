-- 正式前进迁移的最小约束差异候选；归PM核收，本文件未执行，不覆盖原013。
-- 新零额只能替代已存在的同范围成本；原替代唯一键／FK和revision=1保持。
ALTER TABLE `multimodal_cost_allocations`
  DROP CHECK `multimodal_direct_cost_positive`,
  ADD CONSTRAINT `multimodal_direct_cost_amount`
    CHECK (`amount` > 0 OR (`amount` = 0 AND `replaces_id` IS NOT NULL));
