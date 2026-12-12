/** 项目交接只为原双边交接补准确执行引用；不创建另一本交接、操作或货物账。 */
import { HandoverSchema } from "../handovers/contracts";
import { ProjectTransferSnapshot } from "./project-execution-contracts";
import type { z } from "zod";

export const ProjectTransferHandoverSchema = HandoverSchema.extend({ projectTransfer: ProjectTransferSnapshot }).strict();
export type ProjectTransferHandover = z.infer<typeof ProjectTransferHandoverSchema>;
