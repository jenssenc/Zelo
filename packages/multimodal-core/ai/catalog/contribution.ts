/** 可供中心原发布/场景组合读取的静态贡献；不伪造公共registerDefinition或自动发布。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CATALOG_VERSION, deepFreeze } from "./contracts";
import { MULTIMODAL_AGENT_DEFINITIONS, definitionSchemas } from "./definitions";
import { MULTIMODAL_AGENT_TEMPLATES } from "./templates";
import { MULTIMODAL_BUSINESS_SCENES } from "./scenes";
import { MULTIMODAL_TOOL_OWNERSHIP } from "./tools";
import { validateCatalogPlan, projectSingleTaskPlan, assertOriginalIntents } from "./validation";
const material = deepFreeze({ version: CATALOG_VERSION, definitions: MULTIMODAL_AGENT_DEFINITIONS, templates: MULTIMODAL_AGENT_TEMPLATES,
  scenes: MULTIMODAL_BUSINESS_SCENES, toolOwnership: MULTIMODAL_TOOL_OWNERSHIP,
  publication: "requires_original_publication" as const, operatorCollaboration: "not_connected" as const, clientCollaboration: "not_connected" as const });
export function createMultimodalAgentCatalog() {
  return Object.freeze({ material, contentHash: requestFingerprint(material), schemas: definitionSchemas(),
    operatorScenes: material.scenes.filter(scene => scene.audiences.includes("operator")),
    clientScenes: material.scenes.filter(scene => scene.audiences.includes("client")),
    validatePlan: validateCatalogPlan, projectSingleTaskPlan, assertOriginalIntents });
}
