/** 展示原项目执行和跨合同交接快照，不把协调可见范围转为本方经营权。 */
import { FormSection, RecordFacts } from "@rental-os/platform-admin/ui";
import type { ProjectExecutionReference, ProjectTransferSnapshot } from "../../src/transport-plans/project-execution-contracts";
import { executionLabel } from "./project-selection";
export function ProjectExecutionFacts({ reference, title }: { reference: ProjectExecutionReference; title: string }) {
  return <FormSection title={title}><RecordFacts items={[
    { key: "project", label: "项目", value: reference.projectId, wide: true },
    { key: "contract", label: "原销售合同", value: reference.orderId, wide: true },
    { key: "plan", label: "共同计划", value: `${reference.planId} · 版本 ${reference.planVersion}`, wide: true },
    { key: "flow", label: "原计划货物流", value: reference.flowId, wide: true },
    { key: "basis", label: "执行依据", value: executionLabel(reference), wide: true }
  ]} /></FormSection>;
}
export function ProjectTransferFacts({ value }: { value: ProjectTransferSnapshot }) {
  return <><FormSection title="原项目保管关系"><RecordFacts items={[
    { key: "source", label: "原交出企业", value: value.sourceEnterpriseId, wide: true },
    { key: "receiver", label: "原接收企业", value: value.receiverEnterpriseId, wide: true }
  ]} /></FormSection><ProjectExecutionFacts reference={value.source} title="交出合同执行" /><ProjectExecutionFacts reference={value.receiver} title="接收合同执行" /></>;
}
