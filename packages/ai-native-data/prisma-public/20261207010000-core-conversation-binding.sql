-- Immutable standard capability binding on the original conversation head.
-- No inferred backfill of historical NULL bindings and no new execution ledger.
ALTER TABLE `ai_conversations`
  ADD COLUMN `coreAiBinding` JSON NULL;
