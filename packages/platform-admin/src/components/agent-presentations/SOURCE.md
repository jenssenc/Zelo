# 本地归档组件接入记录

日期：2026-10-27。来源：`uiarc-pro-archive/preview`。

## 来源边界

按来源 README 复制 `ai-chat/`、`agent-run/`、`shared/` 整个目录，附对应文档和 React、Lucide、ReactMarkdown 许可。`source-manifest.json` 保存复制时 SHA-256；它记录导入基线，不是修改后文件的当前哈希。

AI chat 为归档作者独立完成的实现；Agent run 保留公开归档 CSS 和变量、独立补全交互。不能把这些文件标成官方 Pro TypeScript。原归档和平台既有 vendor 均未修改。

## 接入修改

| 文件 | 必要适配 |
| --- | --- |
| AiChat.tsx | 原聊天状态可由租户 shell 托管，保留原分支算法；增加当前能力会话范围筛选与顶栏工作区入口；模型菜单移入两层输入框；本地化；接入共享动态偏好；附件对象URL由 shell 统一释放；原生业务接入使用可选宿主状态、发送检查及历史回调；受权宿主可控制模型选择、只读刷新及待回复的未核对标识，不修改原CSS |
| chat-state.ts | responder options 增加可选 chatId，用于隔离并发/过期运行；模型项可显式标记不可选择的状态，不能用占位项派发；model事件仅更新回复的原调用标识，保留原消息分支与输入选择 |
| chat-demo.ts | 去掉 `.ts` 导入后缀以兼容项目 TS 配置；原默认示例保留作来源资料；业务页面显式传入正式 responder/history/models，不显示原编码示例 |
| ChatMarkdown.tsx / ToolCall.tsx | 仅本地化可见按钮和提示，Markdown、引用、来源卡片和工具面板保持原实现 |
| AgentRun.tsx / agent-run-state.ts | activityOnly 模式隐藏编码结果、PR与重启动作；保留运行步骤及其输入/输出折叠；本地化和共享动态偏好；elapsedAvailable=false 时不显示未经核定的执行时间，原演示计时保持 |
| shared/MeasuredHeight.tsx | 保留测量弹簧，改读平台有效动态偏好 |
| layout.css | 主题色、字体、圆角和宿主尺寸；不改原 CSS 文件 |

原演示回应与示例结果仍保留在 `demo-response.ts`、`chat-demo.ts` 和 `capabilities.ts` 的示例函数中，不能作为业务数据。实际业务由上层 `OperatorContext.tsx`、`native-session.ts` 和 `NativeOperatorWorkspace.tsx` 通过正式原会话／Task／结果接口接入；原归档不直接获取业务凭据、不决定批准、不直连模型或Core。阶段验证与未验环境见专项原记录，不以组件来源或静态效果宣布业务已完成。

共享工作台的可选 `host.composer` 由当前身份外壳托管未发送输入，避免视图/GUI往返重挂丢失；未提供时沿原本地草稿。`host.header=false` 将新建和历史交给共享侧栏，外壳统一处理显式清空确认；不渲染重复成果按钮。`host.readOnly` 隐藏演示回放中会改写消息的编辑／重试／评价控件，复制和阅读仍可用。发送按钮与原 `canSend` 门槛一致，禁止附件的宿主同时禁用文件选择控件。原CSS、来源基线与演示资料保持；未装配执行服务的宿主明确提供不可用模型与禁发状态。只有宿主显式传入的演示可显示固定虚构材料，未发送占位会话和演示均不进入真实任务历史。

`host.sendAvailable` 只做渲染时的纯可用性判断，实际点击仍调用原 `canSend` 说明拒绝原因，避免渲染期间更新宿主状态。`composer.retainUntilReply` 保留被拒绝、停止或待核输入；原回复完成后，仅当前仍选中的同一对话、且文本没有再编辑时才清空。配对宿主声明 `composer.settlement: 'host'` 时，由原回复消费者按提交修订清理，组件不再按文本相等自行清空。该状态不授权重新发送，原 unknown 会话和任务键仍由 Native 消费者核对。

`host.selectedModel`让受权宿主持有当前选择，目录刷新不隐式采用其他模型或重挂输入框。`onModelChange`可返回false拒绝过期选择，此时不关闭菜单或宣告选择成功；原void回调保持兼容。`host.modelActions/onModelMenuOpen`只接原目录读取，`ChatModel.disabled`使不可用／失效占位明确不可选择。原组件仍不获取模型Key、配置端点或决定当前授权；实际选择、原受理和派发复验由宿主及原服务端完成。

`host.composerControls`是可选的业务输入插槽，位于同一原输入框内；例如报价交付选择不会依赖成果侧栏展开。业务宿主负责状态、原选择投影和提交验证，归档聊天不保存或推断交付规则；未提供时原布局与发送流程保持。

## 文档

- [AI chat](<docs/ai-chat.md>)
- [Agent run](<docs/agent-run.md>)
- [Agent 工作台与 Copilot 接入](<../../../README.md#agent-contributions-v1>)
