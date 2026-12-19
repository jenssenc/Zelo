/** Formal browser/server observation and explicit human control contract for
 * GUI inspection, human takeover, pause, cancel, business-object mutation
 * invalidation, and re-authorized resume (AGW-06.4).
 *
 * Invariants:
 * - Opening or inspecting a business page in GUI (`inspect_gui`) NEVER fences,
 *   pauses, or cancels an active task.
 * - `human_takeover`, `pause`, and `cancel` advance `controlRevision` and
 *   `fencingToken` under CAS + operation idempotency, blocking new step
 *   dispatches while preserving reconciliation of in-flight `unknown` keys.
 * - `cancelled` is terminal; resuming after takeover/pause requires fresh
 *   current authorization, exact CAS revision, zero remaining `unknown` keys,
 *   and re-acknowledgement of any GUI-mutated business objects. */
import { leafClosed, leafEnum, leafId, leafInt, leafList, leafRef, leafText, leafTime, type AiLeafSchemaDraft } from './ai-leaf-schema';
import { validateAiLeafSchemaValue } from './ai-leaf-schema-validation';

export const AI_TASK_GUI_CONTROL_FENCE_VERSION = 'agent-gui-control-fence-1' as const;
export const AI_TASK_GUI_CONTROL_STATES = ['active', 'paused', 'taken_over_by_human', 'cancelled'] as const;
export type AiTaskGuiControlState = (typeof AI_TASK_GUI_CONTROL_STATES)[number];

export const AI_TASK_GUI_CONTROL_ACTIONS = ['inspect_gui', 'human_takeover', 'pause', 'cancel', 'resume'] as const;
export type AiTaskGuiControlAction = (typeof AI_TASK_GUI_CONTROL_ACTIONS)[number];

export const AI_TASK_GUI_CONTROL_HTTP = Object.freeze({
  basePath: 'ai-native/task-control-fence',
  read: 'read',
  command: 'command',
  operation: 'operation',
} as const);

export interface AiTaskGuiBusinessObjectSnapshot {
  readonly coreId: string;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly revision: number;
  readonly stateHash: string;
  readonly updatedAt: string;
  readonly updatedBySubjectId: string;
}

export interface AiTaskGuiBusinessObjectAck {
  readonly coreId: string;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly revision: number;
  readonly stateHash: string;
}

export interface AiTaskGuiControlQuery {
  readonly taskId: string;
}

export interface AiTaskGuiControlOperationQuery {
  readonly taskId: string;
  readonly operationId: string;
}

export type AiTaskGuiControlCommand =
  | {
      readonly taskId: string;
      readonly action: 'inspect_gui';
    }
  | {
      readonly taskId: string;
      readonly operationId: string;
      readonly action: 'human_takeover' | 'pause' | 'cancel';
      readonly expectedControlRevision: number | null;
      readonly reason: string;
      readonly inFlightUnknownKeys?: readonly string[];
    }
  | {
      readonly taskId: string;
      readonly operationId: string;
      readonly action: 'resume';
      readonly expectedControlRevision: number;
      readonly acknowledgedBusinessObjects: readonly AiTaskGuiBusinessObjectAck[];
      readonly remainingUnknownKeys: readonly string[];
    };

export interface AiTaskGuiControlStateProjection {
  readonly fenceVersion: typeof AI_TASK_GUI_CONTROL_FENCE_VERSION;
  readonly taskId: string;
  readonly controlState: AiTaskGuiControlState;
  readonly controlRevision: number;
  readonly fencingToken: number;
  readonly activeOwnerSubjectId: string;
  readonly lastControlOperationId: string | null;
  readonly lastControlReason: string | null;
  readonly lastControlAt: string;
  readonly lastGuiInspectionAt: string | null;
  readonly observedBusinessObjects: readonly AiTaskGuiBusinessObjectSnapshot[];
  readonly inFlightUnknownKeys: readonly string[];
  readonly newDispatchPermitted: boolean;
  readonly reconcileOriginalKeysPermitted: true;
}

export interface AiTaskGuiControlObservation {
  readonly state: 'default_active' | 'observed';
  readonly fence: AiTaskGuiControlStateProjection;
  readonly allowedActions: readonly AiTaskGuiControlAction[];
  readonly observedAt: string;
  readonly execution: 'read_only_no_start_no_dispatch';
}

export type AiTaskGuiControlFailureCode =
  | 'AI_ACCESS_DENIED'
  | 'AI_REVISION_CONFLICT'
  | 'AI_TASK_CANCELLED_TERMINAL'
  | 'AI_UNRESOLVED_UNKNOWN_BLOCKS_RESUME'
  | 'AI_BUSINESS_OBJECT_STALE_ON_RESUME';

export type AiTaskGuiControlReceipt =
  | {
      readonly state: 'not_observed';
      readonly taskId: string;
      readonly operationId: string;
    }
  | {
      readonly state: 'committed';
      readonly taskId: string;
      readonly operationId: string | null;
      readonly idempotentReplay: boolean;
      readonly fence: AiTaskGuiControlStateProjection;
      readonly allowedActions: readonly AiTaskGuiControlAction[];
    }
  | {
      readonly state: 'rejected';
      readonly taskId: string;
      readonly operationId: string;
      readonly code: AiTaskGuiControlFailureCode;
      readonly detail: string;
    };

const taskId = { ...leafId(), maxLength: 36 };
const operationId = { ...leafId(), maxLength: 64 };
const subjectId = leafId();
const sha256 = { ...leafText(64, 64), pattern: '^[a-f0-9]{64}$(?![\\s\\S])' };
const controlRevision = leafInt(0, 4294967294);
const positiveRevision = leafInt(1, 4294967294);
const nullableExpectedRevision: AiLeafSchemaDraft = { oneOf: [controlRevision, { type: 'null' }] };
const unknownKeysList: AiLeafSchemaDraft = { ...leafList(leafId(), 32, 0), uniqueItems: true };
const actionsList: AiLeafSchemaDraft = {
  ...leafList(leafEnum(...AI_TASK_GUI_CONTROL_ACTIONS), 5, 0),
  uniqueItems: true,
};

export const AI_TASK_GUI_CONTROL_SCHEMAS = Object.freeze({
  AiTaskGuiBusinessObjectSnapshot: leafClosed({
    coreId: leafId(),
    resourceType: leafId(),
    resourceId: leafId(),
    revision: positiveRevision,
    stateHash: sha256,
    updatedAt: leafTime,
    updatedBySubjectId: subjectId,
  }),
  AiTaskGuiBusinessObjectAck: leafClosed({
    coreId: leafId(),
    resourceType: leafId(),
    resourceId: leafId(),
    revision: positiveRevision,
    stateHash: sha256,
  }),
  AiTaskGuiControlQuery: leafClosed({ taskId }),
  AiTaskGuiControlOperationQuery: leafClosed({ taskId, operationId }),
  AiTaskGuiControlCommand: {
    oneOf: [
      leafClosed({
        taskId,
        action: leafEnum('inspect_gui'),
      }),
      leafClosed(
        {
          taskId,
          operationId,
          action: leafEnum('human_takeover', 'pause', 'cancel'),
          expectedControlRevision: nullableExpectedRevision,
          reason: leafText(240, 1),
          inFlightUnknownKeys: unknownKeysList,
        },
        ['taskId', 'operationId', 'action', 'expectedControlRevision', 'reason'],
      ),
      leafClosed({
        taskId,
        operationId,
        action: leafEnum('resume'),
        expectedControlRevision: positiveRevision,
        acknowledgedBusinessObjects: leafList(leafRef('AiTaskGuiBusinessObjectAck'), 64, 0),
        remainingUnknownKeys: unknownKeysList,
      }),
    ],
  },
  AiTaskGuiControlStateProjection: leafClosed({
    fenceVersion: leafEnum(AI_TASK_GUI_CONTROL_FENCE_VERSION),
    taskId,
    controlState: leafEnum(...AI_TASK_GUI_CONTROL_STATES),
    controlRevision,
    fencingToken: positiveRevision,
    activeOwnerSubjectId: subjectId,
    lastControlOperationId: { oneOf: [operationId, { type: 'null' }] },
    lastControlReason: { oneOf: [leafText(240, 1), { type: 'null' }] },
    lastControlAt: leafTime,
    lastGuiInspectionAt: { oneOf: [leafTime, { type: 'null' }] },
    observedBusinessObjects: leafList(leafRef('AiTaskGuiBusinessObjectSnapshot'), 64, 0),
    inFlightUnknownKeys: unknownKeysList,
    newDispatchPermitted: { type: 'boolean' },
    reconcileOriginalKeysPermitted: { type: 'boolean', const: true },
  }),
  AiTaskGuiControlObservation: leafClosed({
    state: leafEnum('default_active', 'observed'),
    fence: leafRef('AiTaskGuiControlStateProjection'),
    allowedActions: actionsList,
    observedAt: leafTime,
    execution: leafEnum('read_only_no_start_no_dispatch'),
  }),
  AiTaskGuiControlReceipt: {
    oneOf: [
      leafClosed({
        state: leafEnum('not_observed'),
        taskId,
        operationId,
      }),
      leafClosed({
        state: leafEnum('committed'),
        taskId,
        operationId: { oneOf: [operationId, { type: 'null' }] },
        idempotentReplay: { type: 'boolean' },
        fence: leafRef('AiTaskGuiControlStateProjection'),
        allowedActions: actionsList,
      }),
      leafClosed({
        state: leafEnum('rejected'),
        taskId,
        operationId,
        code: leafEnum(
          'AI_ACCESS_DENIED',
          'AI_REVISION_CONFLICT',
          'AI_TASK_CANCELLED_TERMINAL',
          'AI_UNRESOLVED_UNKNOWN_BLOCKS_RESUME',
          'AI_BUSINESS_OBJECT_STALE_ON_RESUME',
        ),
        detail: leafText(400, 1),
      }),
    ],
  },
} satisfies Record<string, AiLeafSchemaDraft>);

export interface AiTaskGuiControlContractValues {
  AiTaskGuiControlQuery: AiTaskGuiControlQuery;
  AiTaskGuiControlOperationQuery: AiTaskGuiControlOperationQuery;
  AiTaskGuiControlCommand: AiTaskGuiControlCommand;
  AiTaskGuiControlStateProjection: AiTaskGuiControlStateProjection;
  AiTaskGuiControlObservation: AiTaskGuiControlObservation;
  AiTaskGuiControlReceipt: AiTaskGuiControlReceipt;
}

export function isAiTaskGuiControlValue<K extends keyof AiTaskGuiControlContractValues>(
  name: K,
  value: unknown,
): value is AiTaskGuiControlContractValues[K] {
  try {
    return (
      new TextEncoder().encode(JSON.stringify(value)).byteLength <= 131072 &&
      validateAiLeafSchemaValue(AI_TASK_GUI_CONTROL_SCHEMAS[name], value, AI_TASK_GUI_CONTROL_SCHEMAS)
    );
  } catch {
    return false;
  }
}
