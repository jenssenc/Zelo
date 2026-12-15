/** Join approved page definitions and assistant skill references once at
 * assembly. This index holds no live records and cannot grant tool access. */
import { CorePageDescriptorSchema, corePageKey, type CoreRegisteredPage } from "@rental-os/core-contracts";
import type { AgentCapabilityPreset, AssistantDefinition } from "./agent-capabilities";

export type AgentReferenceBinding = {
  pageId: string;
  kind: "record" | "setting";
  resourceType: string;
  skills: readonly string[];
};

export function referenceRegistry(pages: ReadonlyMap<string, CoreRegisteredPage<unknown>>) {
  const index = new Map<string, readonly Readonly<AgentReferenceBinding>[]>();
  const valid = (value: string) => CorePageDescriptorSchema.shape.id.safeParse(value).success;
  function register(coreId: string, declarations: readonly AgentReferenceBinding[], roles: readonly AssistantDefinition[]) {
    if (!Array.isArray(declarations) || declarations.length > 256 || index.has(coreId))
      throw new Error("业务引用登记重复或超限");
    const skills = new Set(roles.flatMap(role => role.skills.filter(s => s.coreId === coreId).map(s => s.id)));
    const seen = new Set<string>();
    const bindings = declarations.map((entry: AgentReferenceBinding) => {
      const { pageId, kind, resourceType, skills: ids } = entry;
      const page = pages.get(corePageKey(coreId, pageId));
      const key = JSON.stringify([pageId, kind, resourceType]);
      if (!page || page.coreId !== coreId || page.definition.id !== pageId || page.definition.purpose === "original_read"
        || !valid(resourceType) || !["record", "setting"].includes(kind) || seen.has(key)
        || !Array.isArray(ids) || ids.length > 32 || new Set(ids).size !== ids.length || ids.some(id => !skills.has(id)))
        throw new Error("业务引用必须唯一对应本 Core 的业务页、对象和岗位技能");
      seen.add(key);
      return Object.freeze({ pageId, kind, resourceType, skills: Object.freeze([...ids]) });
    });
    index.set(coreId, Object.freeze(bindings));
  }
  function resolve(coreId: string, pageId: string, kind: AgentReferenceBinding["kind"], resourceType?: string) {
    const options = index.get(coreId)?.filter(item => item.pageId === pageId && item.kind === kind
      && (!resourceType || item.resourceType === resourceType));
    return options?.length === 1 ? options[0] : undefined;
  }
  function sources(skill: AgentCapabilityPreset) {
    return index.get(skill.coreId)?.filter(item => item.skills.includes(skill.id)) ?? [];
  }
  return { register, directory: Object.freeze({ resolve, sources, registered: (coreId: string) => index.has(coreId) }) };
}
