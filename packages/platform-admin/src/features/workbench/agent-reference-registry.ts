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
  type Binding = Readonly<AgentReferenceBinding>;
  const index = new Map<string, {
    byPage: Map<string, Map<string, Binding>>;
    bySkill: Map<string, Binding[]>;
  }>();
  const valid = (value: string) => CorePageDescriptorSchema.shape.id.safeParse(value).success;
  function register(coreId: string, declarations: readonly AgentReferenceBinding[], roles: readonly AssistantDefinition[]) {
    if (!Array.isArray(declarations) || declarations.length > 256 || index.has(coreId))
      throw new Error("业务引用登记重复或超限");
    const skills = new Set(roles.flatMap(role => role.skills.filter(s => s.coreId === coreId).map(s => s.id)));
    const byPage = new Map<string, Map<string, Binding>>(), bySkill = new Map<string, Binding[]>();
    for (const { pageId, kind, resourceType, skills: ids } of declarations) {
      const page = pages.get(corePageKey(coreId, pageId));
      const key = `${kind}:${pageId}`;
      const resources = byPage.get(key) ?? new Map<string, Binding>();
      if (!page || page.coreId !== coreId || page.definition.id !== pageId || page.definition.purpose === "original_read"
        || !valid(resourceType) || !["record", "setting"].includes(kind) || resources.has(resourceType)
        || !Array.isArray(ids) || ids.length > 32 || new Set(ids).size !== ids.length || ids.some(id => !skills.has(id)))
        throw new Error("业务引用必须唯一对应本 Core 的业务页、对象和岗位技能");
      const binding = Object.freeze({ pageId, kind, resourceType, skills: Object.freeze([...ids]) });
      resources.set(resourceType, binding);
      byPage.set(key, resources);
      for (const id of ids) {
        const sources = bySkill.get(id);
        if (sources) sources.push(binding);
        else bySkill.set(id, [binding]);
      }
    }
    index.set(coreId, { byPage, bySkill });
  }
  function resolve(coreId: string, pageId: string, kind: AgentReferenceBinding["kind"], resourceType?: string) {
    const resources = index.get(coreId)?.byPage.get(`${kind}:${pageId}`);
    if (resourceType) return resources?.get(resourceType);
    return resources?.size === 1 ? resources.values().next().value : undefined;
  }
  function sources(skill: AgentCapabilityPreset) {
    return index.get(skill.coreId)?.bySkill.get(skill.id)?.slice() ?? [];
  }
  return { register, directory: Object.freeze({ resolve, sources, registered: (coreId: string) => index.has(coreId) }) };
}
