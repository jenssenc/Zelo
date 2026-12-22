import { Typography } from "antd";
import { useState } from "react";
import { Form, Input, Modal, useFeedback } from "../../components/ui";
import { useLocale } from "../../app/locale";

type DemoPasswordValues = { password: string; confirmPassword: string };

export function DemoPasswordModal({
  open,
  onClose,
  onResetPassword,
  onPasswordSet,
}: {
  open: boolean;
  onClose: () => void;
  onResetPassword: (input: { password: string }) => Promise<unknown>;
  onPasswordSet: (password: string) => void;
}) {
  const [form] = Form.useForm<DemoPasswordValues>();
  const [resetting, setResetting] = useState(false);
  const { toast } = useFeedback();
  const { t } = useLocale();

  const handleReset = async () => {
    const values = await form.validateFields();
    setResetting(true);
    try {
      await onResetPassword({ password: values.password });
      onPasswordSet(values.password);
      form.resetFields();
      onClose();
      toast({ type: "success", title: t("演示账号密码已设置。选择示例账号后即可登录。") });
    } catch {
      toast({ type: "error", title: t("未能设置演示账号密码，请确认本机开发服务和数据库已启动。") });
    } finally {
      setResetting(false);
    }
  };

  return (
    <Modal
      title={t("设置本地演示账号密码")}
      open={open}
      destroyOnHidden
      okText={t("保存密码")}
      cancelText={t("取消")}
      confirmLoading={resetting}
      onCancel={() => {
        form.resetFields();
        onClose();
      }}
      onOk={() => void handleReset()}
    >
      <Typography.Paragraph type="secondary">
        {t("这只会修改本机开发数据库中的演示账号；三个示例账号将使用同一个新密码。")}
      </Typography.Paragraph>
      <Form form={form} component={false} layout="vertical" requiredMark={false}>
        <Form.Item label={t("新密码")} name="password" rules={[
          { required: true, message: t("请设置密码") },
          { min: 8, message: t("密码至少 8 位") },
          { pattern: /[a-z]/i, message: t("密码需包含字母") },
          { pattern: /\d/, message: t("密码需包含数字") },
          { pattern: /[^a-z0-9]/i, message: t("密码需包含特殊字符") }
        ]}>
          <Input.Password autoComplete="new-password" />
        </Form.Item>
        <Form.Item label={t("确认密码")} name="confirmPassword" dependencies={["password"]} rules={[
          { required: true, message: t("请再次输入密码") },
          ({ getFieldValue }) => ({
            validator(_, value) {
              return !value || getFieldValue("password") === value
                ? Promise.resolve()
                : Promise.reject(new Error(t("两次输入的密码不一致")));
            }
          })
        ]}>
          <Input.Password autoComplete="new-password" />
        </Form.Item>
      </Form>
    </Modal>
  );
}
