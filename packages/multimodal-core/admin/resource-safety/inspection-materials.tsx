/** 只呈现原检验草稿的材料位置和置信；引用不授文件权限，不生成检验结论或人工复核结果。 */
import { Alert, ListSection, Table } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import type { InspectionMaterialDraft } from "../../src/resource-safety/material-contracts";

const percent = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 2 });
function fieldLocation(material: InspectionMaterialDraft, code: string) {
  const field = material.fields.find(value => value.code === code);
  if (!field) return "无提取位置";
  return field.locations.map(location => {
    if (!material.files.some(file => file.fileId === location.fileId)) return "原文件引用不一致，待核";
    const box = location.box;
    return `${location.fileId} · 第 ${location.page} 页 · 样本 ${location.sampleIndex + 1}${box
      ? ` · 区域：左 ${percent.format(box.left)}，上 ${percent.format(box.top)}，宽 ${percent.format(box.width)}，高 ${percent.format(box.height)}` : ""}`;
  }).join("；");
}

/** 追加到原样本表，观察值及单位仍取原记录；空置信与零置信分别显示。 */
export function inspectionMaterialColumns(material: InspectionMaterialDraft | undefined) {
  return material ? [
    { key: "material-confidence", title: "提取置信", render: (_: unknown, row: { code: string }) => {
      const field = material.fields.find(value => value.code === row.code);
      return field ? field.confidence === null ? "未提供" : percent.format(field.confidence) : "无提取记录";
    } },
    { key: "material-location", title: "原材料位置", render: (_: unknown, row: { code: string }) => fieldLocation(material, row.code) }
  ] : [];
}

export function InspectionMaterialFacts({ material }: { material: InspectionMaterialDraft | undefined }) {
  if (!material) return null;
  return <ListSection title="原材料与人工核对">
    <Alert type="warning" title="材料提取不能替代人工核对" description="请对照原件核对样本。提取置信不表示检验合格或已完成复核。" />
    <RecordFacts items={[
      { key: "template", label: "原检验模板", value: `${material.template.id} · 版本 ${material.template.version}` },
      { key: "observed", label: "材料提取时间", value: material.observedAt },
      { key: "review", label: "原件读取", value: "检验材料原件入口尚未接入", wide: true }
    ]} />
    <Table rowKey="fileId" dataSource={material.files} pagination={false} columns={[
      { key: "file", title: "原文件号", dataIndex: "fileId" },
      { key: "version", title: "提取依据文件版本", dataIndex: "version" }
    ]} />
  </ListSection>;
}
