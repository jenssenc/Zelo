/** 知识绑定子域只贡献原实例、HTTP与资产；同Native执行器、收据和C06由宿主提供，不另建服务。 */
import type { z } from "zod";
import type { SubdomainModuleContribution } from "../subdomains/contracts";
import type { MultimodalKnowledgeBindingsService } from "./service";
import { MULTIMODAL_KNOWLEDGE_BINDING_HTTP } from "./module-http";
import { KnowledgeBindingsController } from "./nest";

export interface KnowledgeBindingsModuleContext { readonly knowledgeBindings: MultimodalKnowledgeBindingsService }
const modules = ["assembly", "contracts", "execution", "host", "http", "index", "knowledge", "module-http", "module", "postgres", "nest", "operations", "ports", "reference-contracts", "reference-types", "service", "services", "source", "storage"];
export const knowledgeBindingsModule = {
  id: "knowledge-bindings",
  createServices: (context: KnowledgeBindingsModuleContext): KnowledgeBindingsModuleContext => ({ knowledgeBindings: context.knowledgeBindings }),
  http: MULTIMODAL_KNOWLEDGE_BINDING_HTTP,
  serviceHttp: {},
  permissions: [],
  openApiSchema: (_schema: z.ZodTypeAny) => undefined,
  controllers: [KnowledgeBindingsController],
  providers: [],
  adminEntry: "admin/knowledge-bindings/index.tsx",
  assets: ["src/knowledge-bindings/README.md", ...["index", "shared", "editor", "detail"].map(name => `admin/knowledge-bindings/${name}.tsx`),
    ...modules.flatMap(name => [`src/knowledge-bindings/${name}.ts`, `dist/knowledge-bindings/${name}.js`, `dist/knowledge-bindings/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<KnowledgeBindingsModuleContext, KnowledgeBindingsModuleContext, typeof MULTIMODAL_KNOWLEDGE_BINDING_HTTP>;
