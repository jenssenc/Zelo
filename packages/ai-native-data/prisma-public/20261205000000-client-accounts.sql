-- Public User/client tasks retain their own audience and owner tuple.
-- Existing operator/staff/customer/automation rows and fingerprints are unchanged.
ALTER TABLE `ai_tasks`
  DROP CHECK `ai_tasks_actor_scope`,
  ADD CONSTRAINT `ai_tasks_actor_scope` CHECK (
    (`ownerKind` = 'saas_admin' AND `audience` = 'operator' AND `scopeKind` = 'platform')
    OR (`ownerKind` = 'user' AND `audience` IN ('operator', 'staff') AND `scopeKind` IN ('tenant', 'workspace'))
    OR (`ownerKind` = 'user' AND `audience` = 'client' AND `scopeKind` = 'tenant')
    OR (`ownerKind` = 'customer' AND `audience` = 'client' AND `scopeKind` IN ('tenant', 'workspace'))
    OR (`ownerKind` = 'automation' AND `audience` = 'automation' AND `scopeKind` IN ('tenant', 'workspace'))
  );

ALTER TABLE `ai_approvals`
  DROP CHECK `ai_approvals_human`,
  ADD CONSTRAINT `ai_approvals_human` CHECK (
    (`actorKind` = 'saas_admin' AND `audience` = 'operator')
    OR (`actorKind` = 'user' AND `audience` IN ('operator', 'staff', 'client'))
    OR (`actorKind` = 'customer' AND `audience` = 'client')
  );

ALTER TABLE `ai_task_original_requests`
  DROP CHECK `ai_original_requests_owner_check`,
  ADD CONSTRAINT `ai_original_requests_owner_check` CHECK (
    `ownerKind` = 'user' AND `audience` IN ('operator', 'staff', 'client')
  );
