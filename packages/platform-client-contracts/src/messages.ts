/** 外壳文案；Core 的事实和业务文案由贡献提供，不在客户端翻译业务数据。 */
import type { ClientError, ClientLocale } from "./contracts";
export const CLIENT_ENGLISH = {
  "客户服务": "Customer services", "门店工作台": "Store workspace", "登录": "Sign in", "退出登录": "Sign out",
  "账号安全": "Account security",
  "正在核对会话…": "Checking your session…", "使用你的客户账号登录。": "Sign in with your customer account.",
  "使用你的员工账号登录。": "Sign in with your staff account.", "当前登录服务不可用。": "Sign-in is currently unavailable.",
  "重新连接": "Reconnect", "导航": "Navigation", "切换工作范围": "Switch work scope", "选择已授权范围": "Select an authorized scope",
  "语言": "Language", "深色外观": "Dark appearance", "浅色外观": "Light appearance", "搜索": "Search",
  "搜索当前页面": "Search this page", "扫码或输入编号": "Scan or enter a code", "打开": "Open", "扫描二维码": "Scan QR code",
  "刷新页面": "Refresh page", "正在加载…": "Loading…", "操作": "Actions", "确认执行": "Confirm action",
  "待核对的操作": "Operations to check", "读取原结果": "Read original result",
  "结果尚未确认，请核对原结果。": "The result is not confirmed. Check the original result.",
  "原结果暂时无法核对，请稍后重试读取。": "Original results are unavailable. Try reading them again later.",
  "暂时没有可用服务。": "No services are available yet.", "返回首页": "Return home", "取消": "Cancel",
  "此操作将提交到当前页面所示的业务对象。": "This action applies to the business object shown on this page.",
  "当前设备无法保留操作定位，暂不能提交。": "This device cannot retain operation references. Actions are unavailable.",
  "会话已变化，请重新打开页面。": "Your session changed. Open the page again.",
  "请先登录。": "Please sign in.", "你没有此页面或操作的权限。": "You do not have access to this page or action.",
  "这项服务已停用。": "This service is disabled.", "服务暂不可用，请稍后重试。": "This service is unavailable. Try again later.",
  "找不到此页面，请从导航重新进入。": "Page not found. Choose a page from the navigation.",
  "此操作仍待核对，请先读取原结果。": "This action still needs checking. Read its original result first.",
  "请补全必填信息并核对输入长度。": "Complete required fields and check input length.",
  "重新登录": "Sign in again",
  "更新登录密码": "Update your password", "继续使用前，请先更新登录密码。": "Update your password before continuing.",
  "当前密码": "Current password", "新密码": "New password", "确认新密码": "Confirm new password",
  "保存密码并继续": "Save password and continue", "两次输入的新密码不一致。": "The new passwords do not match.",
  "账号或密码不正确，请核对后重新登录。": "Check your account and password, then sign in again.",
  "登录尝试过于频繁，请稍后再试。": "Too many sign-in attempts. Try again later.",
  "登录或改密仍在处理中，请稍后重新连接。": "Sign-in or password update is still processing. Reconnect shortly.",
  "请核对当前密码，并使用符合账号安全要求且不同于旧密码的新密码。": "Check your current password and choose a different new password that meets your account's security requirements.",
  "改密结果尚未确认。请重新登录核对新密码，不要重复提交改密。": "The password update is unconfirmed. Sign in with the new password to check; do not repeat the update.",
  "本机已退出，服务端撤销结果尚未确认。": "You are signed out on this device. Server revocation is not confirmed.",
  "验证码或手机号证明已失效，请核对后重新办理。": "The code or phone verification has expired. Check it before proceeding.",
  "结果尚未确认，请保留本机记录并查询原结果，不要重复提交。": "The result is unconfirmed. Keep the local reference and check the original result without submitting again.",
  "原登录已完成，请由本人重新登录；登录凭据不通过原结果重新发放。": "The original sign-in completed. Sign in again; credentials are not issued through result recovery.",
  "本标签无法保留原结果定位，暂不能提交。": "This tab cannot retain original-result references. Submission is unavailable.",
} as const;
export type ClientMessage = keyof typeof CLIENT_ENGLISH;
export function clientText(message: ClientMessage, locale: ClientLocale): string {
  return locale === "en-US" ? CLIENT_ENGLISH[message] : message;
}
export function clientErrorText(error: ClientError["code"], locale: ClientLocale): string {
  const messages: Record<ClientError["code"], ClientMessage> = {
    stale: "会话已变化，请重新打开页面。", anonymous: "请先登录。", denied: "你没有此页面或操作的权限。",
    disabled: "这项服务已停用。", unavailable: "服务暂不可用，请稍后重试。", route_missing: "找不到此页面，请从导航重新进入。",
    operation_pending: "此操作仍待核对，请先读取原结果。",
    auth_invalid: "账号或密码不正确，请核对后重新登录。", auth_limited: "登录尝试过于频繁，请稍后再试。",
    auth_pending: "登录或改密仍在处理中，请稍后重新连接。",
    password_invalid: "请核对当前密码，并使用符合账号安全要求且不同于旧密码的新密码。",
    password_unknown: "改密结果尚未确认。请重新登录核对新密码，不要重复提交改密。",
    signout_unknown: "本机已退出，服务端撤销结果尚未确认。",
    proof_invalid: "验证码或手机号证明已失效，请核对后重新办理。",
    client_operation_unknown: "结果尚未确认，请保留本机记录并查询原结果，不要重复提交。",
    signin_required: "原登录已完成，请由本人重新登录；登录凭据不通过原结果重新发放。",
    storage_unavailable: "本标签无法保留原结果定位，暂不能提交。",
  };
  return clientText(messages[error], locale);
}
