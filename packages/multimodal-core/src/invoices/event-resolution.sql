-- Forward migration candidate: existing rows and original receipts stay at the first observation.
ALTER TABLE `multimodal_invoice_events`
  ADD COLUMN `source_revision` TINYINT UNSIGNED NOT NULL DEFAULT 1 AFTER `external_reference`,
  ADD UNIQUE KEY `multimodal_invoice_event_source_revision` (`tenant_id`,`enterprise_id`,`book_id`,`kind`,`external_reference`,`source_revision`),
  DROP INDEX `multimodal_invoice_event_source`,
  ADD CONSTRAINT `multimodal_invoice_event_source_sequence` CHECK (`source_revision` IN (1, 2));
