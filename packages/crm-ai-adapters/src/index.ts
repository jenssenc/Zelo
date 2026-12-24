/** CRM的选装AI接点；普通Core构建不依赖AI，效果仍由原客户待办服务裁定。 */
export { createCrmRenewalAiParticipant, prepareCrmRenewalAiAction, CRM_RENEWAL_AI_TOOL, CRM_RENEWAL_AI_ACTION_ID, CRM_RENEWAL_REGISTRATION_REF,
  CrmRenewalAiActionSchema, type CrmRenewalAiAction, type CrmRenewalAiAuthority } from './renewal-task';
export { createCrmRenewalSources } from './renewal-sources';
export { createCrmRenewalFollowup } from './renewal-followup';
export { createCrmRenewalHistory } from './renewal-history';
export { createCrmRenewalInputParticipant, CrmRenewalSourceManifestSchema, type CrmRenewalSourceManifest } from './renewal-inputs';
