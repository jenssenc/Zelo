/** 双方办理新委托前展示原保管及待交范围；不从展示字段授予领用或取消旧责任。 */
import { Alert, ListSection, Table } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import type { ReverseCommissionCustody, ReverseCommissionHandover } from "../../src/transport-plans/reverse-commission-custody-contracts";
const units = { tonne: "吨", kg: "千克", m3: "立方米", piece: "件", vehicle: "辆", container: "箱" } as const;
export function ReverseCommissionCustodyFacts({ value }: { value?: ReverseCommissionCustody }) {
  if (!value) return null;
  return <ListSection title="本次原保管货物承接">
    <Alert type="info" title="本方已保管货物，另行接受本次运输" description="新委托接受后按以下原位置领用。保管量、原交接及旧费用保留，保存或接受不会再次收货。" />
    <RecordFacts items={[{ key: "request", label: "双方后继方案", value: value.requestId },
      { key: "decision", label: "本方原保管答复", value: value.decision.operationId }]} />
    <Table rowKey="positionId" dataSource={value.positions} pagination={false} columns={[
      { title: "原保管位置", dataIndex: "positionId" },
      { title: "本次承接量", key: "quantity", render: (_, row) => row.quantity + " " + units[row.unit] },
      { title: "原接收委托", key: "commission", render: (_, row) => row.originalCommission.id },
      { title: "原接受版本", key: "version", render: (_, row) => row.originalCommission.version }
    ]} />
  </ListSection>;
}

export function ReverseCommissionHandoverFacts({ value }: { value?: ReverseCommissionHandover }) {
  if (!value) return null;
  return <ListSection title="本次运输待交接范围">
    <Alert type="info" title="运输接受与实际交接分别记录" description="以下是本份委托确认时的原保管及待交范围。当前保管和可领用量以原双边交接结果为准，接受委托本身不代表收货。" />
    <RecordFacts items={[{ key: "source", label: "原保管企业", value: value.enterpriseId },
      { key: "receiver", label: "本次受托企业", value: value.receiverEnterpriseId },
      { key: "request", label: "双方后继方案", value: value.requestId },
      { key: "decision", label: "原保管答复", value: value.decision.operationId }]} />
    <Table rowKey="positionId" dataSource={value.positions} pagination={false} columns={[
      { title: "原保管位置", dataIndex: "positionId" },
      { title: "本次待交范围", key: "quantity", render: (_, row) => row.quantity + " " + units[row.unit] },
      { title: "原接收委托", key: "commission", render: (_, row) => row.originalCommission.id },
      { title: "原接受版本", key: "version", render: (_, row) => row.originalCommission.version }
    ]} />
  </ListSection>;
}
