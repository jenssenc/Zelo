/** 只投影岗位移交所需的作业定位及计划时段。原作业页面重新核对当前运输责任。 */
import { z } from "zod";
import { Id, PlatformId, Revision } from "../enterprise-contracts";
import { StationProcess } from "../handovers/station-contracts";

export const StaffStationQuery = z.object({
  memberId: PlatformId, memberRevision: Revision, after: Id.optional()
}).strict();
export const StaffStationPage = z.object({
  enterpriseId: Id, memberId: PlatformId, memberRevision: Revision, next: Id.nullable(),
  rows: z.array(z.object({
    id: Id, revision: Revision, process: StationProcess,
    state: z.enum(["draft","scheduled","accepted","running","paused"]),
    from: z.string().datetime(), until: z.string().datetime()
  }).strict()).max(20)
}).strict();
