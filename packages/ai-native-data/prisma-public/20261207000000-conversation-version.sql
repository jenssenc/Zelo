-- Bind new conversations to their server-selected capability version.
-- Historical heads remain NULL: neither current registration nor a later turn
-- proves which capability version was selected when an empty head was created.
ALTER TABLE `ai_conversations`
  ADD COLUMN `capabilityVersion` VARCHAR(64) NULL;
