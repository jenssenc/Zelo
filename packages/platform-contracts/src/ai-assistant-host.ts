/** Published operator transports for the current member's workspace. A port
 * being mounted does not authorize a file, task, model call or control action. */
import { leafClosed, leafEnum, leafId, type AiLeafSchemaDraft } from './ai-leaf-schema';
import { validateAiLeafSchemaValue } from './ai-leaf-schema-validation';

export const AI_ASSISTANT_HOST_HTTP = Object.freeze({
  method: 'POST', path: 'ai-native/assistant-host/features', version: 'ain-assistant-host-1',
  taskControlReadProjection: 'task-control-read',
} as const);

export interface AiAssistantHostFeaturesQuery {
  projection?: typeof AI_ASSISTANT_HOST_HTTP.taskControlReadProjection;
}
export interface AiAssistantHostFeatures {
  version: typeof AI_ASSISTANT_HOST_HTTP.version;
  tenantId: string;
  workspaceId: string;
  subjectId: string;
  draftFiles: boolean;
  fileDownloads: boolean;
  originalFiles: boolean;
  taskGuiControl: boolean;
  /** Current control state and exact original-operation receipt reads. */
  taskGuiControlRead?: boolean;
}

const flag: AiLeafSchemaDraft = { type: 'boolean' };
export const AI_ASSISTANT_HOST_SCHEMAS = {
  AiAssistantHostFeaturesQuery: leafClosed({ projection: leafEnum(AI_ASSISTANT_HOST_HTTP.taskControlReadProjection) }, []),
  AiAssistantHostFeatures: leafClosed({ version: leafEnum(AI_ASSISTANT_HOST_HTTP.version),
    tenantId: leafId(), workspaceId: leafId(), subjectId: leafId(),
    draftFiles: flag, fileDownloads: flag, originalFiles: flag, taskGuiControl: flag, taskGuiControlRead: flag },
    ['version', 'tenantId', 'workspaceId', 'subjectId', 'draftFiles', 'fileDownloads', 'originalFiles', 'taskGuiControl']),
};

export const isAiAssistantHostFeaturesQuery = (value: unknown): value is AiAssistantHostFeaturesQuery =>
  validateAiLeafSchemaValue(AI_ASSISTANT_HOST_SCHEMAS.AiAssistantHostFeaturesQuery, value, AI_ASSISTANT_HOST_SCHEMAS);

export function isAiAssistantHostFeatures(value: unknown): value is AiAssistantHostFeatures {
  if (!validateAiLeafSchemaValue(AI_ASSISTANT_HOST_SCHEMAS.AiAssistantHostFeatures, value, AI_ASSISTANT_HOST_SCHEMAS)) return false;
  const result = value as AiAssistantHostFeatures;
  return (!result.fileDownloads || result.draftFiles) && (!result.originalFiles || result.fileDownloads)
    && (!result.taskGuiControl || result.taskGuiControlRead !== false);
}
