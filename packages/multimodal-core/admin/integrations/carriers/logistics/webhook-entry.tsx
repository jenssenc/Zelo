/** 从当前企业进入已登记标准Webhook查询；输入只定位原连接，真实读权仍由同源服务核验。 */
import { useEffect, useRef } from "react";
import { Alert, CorePage, Form, Input, useCoreRequest } from "@rental-os/platform-admin/core";
import { FormSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { CarrierWebhookManagementRequest } from "../../../../src/integrations/carrier-webhook-management/contracts";
import { destination, useCarrierNavigation } from "../shared";

const selection = CarrierWebhookManagementRequest.pick({ enterpriseId: true, connectionId: true });

export function CarrierWebhookEntryPage() {
  const { params } = useCarrierNavigation(), { queryKey } = useCoreRequest();
  const enterprise = selection.shape.enterpriseId.safeParse(params.enterpriseId);
  if (!enterprise.success) return <CorePage title="标准Webhook核对">
    <Alert type="warning" title="当前入口缺少企业范围" description="请从企业承运商连接页面进入。" />
  </CorePage>;
  return <Entry key={JSON.stringify([queryKey, enterprise.data])} enterpriseId={enterprise.data} />;
}

function Entry({ enterpriseId }: { enterpriseId: string }) {
  const [form] = Form.useForm<{ connectionId: string }>(), { navigate } = useCarrierNavigation();
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  return <CorePage title="标准Webhook核对" summary="从公共Webhook配置取得原连接号，查询本企业已获权的投递与历史。" actions={[
    { id: "back", kind: "navigate", label: "企业连接", slot: "navigation", to: destination("carrier-enterprise", { enterpriseId }) },
    { id: "open", kind: "command", label: "进入原连接核对", emphasis: "primary", execute: async () => {
      const values = await form.validateFields();
      if (!active.current) throw new Error("企业或会话已变化，请从当前范围重新进入");
      if (values.connectionId !== form.getFieldValue("connectionId")) throw new Error("原连接号已变化，请按当前输入重新进入");
      const route = selection.parse({ enterpriseId, connectionId: values.connectionId });
      navigate("carrier-standard-webhook", route);
    } }
  ]}>
    <Form form={form} layout="vertical">
      <FormSection title="原连接">
        <RecordFacts items={[{ key: "enterprise", label: "当前企业号", value: enterpriseId }]} />
        <Form.Item name="connectionId" label="标准Webhook连接号" rules={[{ required: true }, {
          validator: async (_, value) => {
            if (!selection.shape.connectionId.safeParse(value).success) throw new Error("请填写公共Webhook配置中的有效连接号");
          }
        }]}><Input placeholder="填写公共Webhook配置中的原连接号" /></Form.Item>
      </FormSection>
    </Form>
    <Alert type="info" title="连接须有本企业的已批准范围" description="使用公共Webhook连接号；运输业务连接号另用于运输执行查询。进入页面后仍须核当前成员、合同与委托读权。" />
  </CorePage>;
}
