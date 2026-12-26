/** Workbench scopes come from current business menus and original task readers.
 * A source can be readable without having a menu; selecting it grants nothing. */
import type { CoreRegisteredPage, CoreScopeReference } from '@rental-os/core-contracts';
import type { useCoreSession } from '../../core/useCoreSession';
import { supportsAgentTaskAttention } from './agent-task-attention-source';
import { agentTaskSourceIsMine, visibleAgentTaskSources, type PlatformAgentTaskSource } from './agent-task-sources';
import type { AgentTaskPagePosition } from './agent-task-collection-location';

export type AgentTaskCollectionView = 'home' | 'tasks' | 'attention' | 'recent';

export interface AgentTaskSourceBinding {
  readonly source: PlatformAgentTaskSource;
  readonly containerKey: string;
  readonly container: CoreScopeReference['container'];
  /** Presentation only, offered to this visit's first binding. */
  readonly restoredPage?: AgentTaskPagePosition;
  /** Rechecks the host scope. Failure retires this binding permanently; retry
   * creates another generation rather than reviving buffered material. */
  scopeCurrent(): boolean;
  readonly generation: number;
}

export function agentTaskSourcesForView(sources: readonly PlatformAgentTaskSource[], _view: AgentTaskCollectionView) {
  // Decisions and recent visits are personal task views too. Organizational
  // supervision keeps its own registered read page and field projection.
  return sources.filter(agentTaskSourceIsMine);
}

export function agentWorkbenchScopeCoreIds(menuCoreIds: readonly string[], sources: readonly PlatformAgentTaskSource[],
  pages: ReadonlyMap<string, CoreRegisteredPage<unknown>>, cores: Pick<ReturnType<typeof useCoreSession>, 'canAccess' | 'canReadPage'>,
  view: AgentTaskCollectionView | 'new'): string[] {
  const forView = view === 'new' ? [] : agentTaskSourcesForView(sources, view);
  const taskSources = visibleAgentTaskSources(view === 'attention' ? forView.filter(supportsAgentTaskAttention) : forView,
    pages, cores.canAccess, '*', cores.canReadPage);
  return [...new Set([...menuCoreIds, ...taskSources.map(source => source.coreId)])].sort((left, right) => left.localeCompare(right));
}
