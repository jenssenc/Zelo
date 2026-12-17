# T01 当前知识引用

[index.ts](./index.ts) 的 `withKnowledgeSourcesIn` 在原 BindingContext 中把 MM04 当前发布版本映射到已有 C06 文档版本；缺真实 tenant 知识端口或导入证明仍提供 undefined，不代建索引、Task、身份或事务。

## 原订单与关系读权

[references.ts](./references.ts) 的 `withKnowledgeReferenceSourcesIn({ context, services, authorizeIn, clock? }, work)` 接根已有 `services.orders`、`services.directory` 实例，只调用原 `assertReadIn`。authorizeIn 类型直接沿原共用Core读取参加者取得，由原 composeMultimodalPlatformHost 权威供给；每次按 orders:read／orders:self／parties:read 核同 Native 当前Auth/Core与原Task权限范围的交集，并在退出前重核原租约。不能用知识绑定许可、恒真函数或管理权补这个依赖。将回调内返回的 references 传给原 `withKnowledgeSourcesIn({ context, projection, references }, work)`；两层共用同一 BindingContext、仓储和原 Native，不使用普通 get/run 或创建第二业务服务。

订单引用从同 Native 原仓储读取当前 order 与相符的已保存 revision，按原 operator 企业订单或 client 本人订单权威复权，再核真实所属企业及客户 party。已接受报价存在时还核其原合同关联，不用当前资料覆盖历史快照。原引用合同只有订单 ID，本适配固定本次实际读到的 revision，重复读取及退出前换版即拒绝；没有添加模型可填的版本或主体字段。

operator 的 party 引用复用原目录 parties:read、当前企业关系和字段权威。client 只允许本次已获权本人订单证明的同企业、同 customerId；未接通用客户目录时，单独的 party 引用仍不可用。linkedEnterpriseId、名称或信用代码不授对方企业知识范围。订单关系核验不返回订单、联系人或主体正文，读证据只在本回调中保留版本指纹，每次仍读取原对象。

`references.selectIn` 仅缩窄已有绑定候选，企业来源须落在实际引用的所属企业；公共 NULL 还须从原发布版本确认 audience:public，NULL 本身不是公开证明。`references.assertIn` 核当前绑定完整版本、真实来源及每个明确对象的范围；index 拒绝加入、修改或重复候选。原 MM04 可见性、角色投影和 C06 search/read_body/snippet/resolve_source ACL 继续由原知识链执行。当前绑定只提供企业与内容版本，不能据此声称文档与某个订单、客户或承运商有专属条目关联。

## 明确选择后的原片段查看

[source-read.ts](./source-read.ts) 的 `readKnowledgeSourceIn({ call, sources, input, result, source })` 只在原 `withKnowledgeSourcesIn` 回调内 await。call 是原 CommonReadContext，sources 是该次回调产生的 CommonKnowledgeSources；input、result 与 source 分别由宿主保留原请求、已解码的同源结果和逐条明确选择，不能用当前页面重新贴身份／请求定位。无来源为 not_connected，原结果不含该条明确来源或绑定已变化为 unavailable，不自动选第一条、换请求或检索其他文档。

入口沿原 KnowledgeSearchInput、KnowledgeDocumentSource、KnowledgeSelection、KnowledgeSearchOutput 解析。先调用原 sources.selectIn，核分类、bindingRevision、投影、当前最多50个唯一文档版本／ACL；选中片段须仍在原最多20条结果内且属于当前候选。只沿当前本人 public／client 或原 operator 获权投影，原 selectIn 继续负责真实租户、Native、订单／关系、MM04发布版本及导入证明；此入口不新建授权或以结果字段自授读权。

实际元数据与正文调用同一份原 composeKnowledgeServices 的 documents.read 和 sources.readChunk(..., "resolve_source")，继续核 C06 的元数据、来源与正文 ACL、完整片段定位及前后版本。各异步边界重核原调用／请求与端口引用，metadata／片段之后再调用原 selectIn；最后核原记录修订、标题、有效期和纯文本与所选结果相符。真实待解析／索引、处理失败、撤回／过期等按原状态返回；源权、版本或请求变化不释放旧正文。输出是原 KnowledgeSearchOutput，成功仅一条原片段，不返回下载URL、附件字节或任意文件路径。

原 call.revalidate 和 signal 贯穿读取；结束后保留的源须由原 selectIn 寿命拒绝。原取消、主体／Native拒绝及其他实际失败向宿主传播，C06不可读取保持 unavailable；不调用Gateway、检索模型、Task、写入、连接或新事务。本次compose的局部原缓存在finally按原来源清除，原共享端口和宿主缓存不改。HTTP、正式出口、原查看回调挂载及真实C06宿主仍由PM接续，源码参加者不代表这些链路已验收。

## 生命周期与接续

[read-context.ts](./read-context.ts) 共用原用户／受众／租户／Native围栏，在异步前后重新核身份、范围与原复权；不能以恒真结构端口替代原两个领域实例。已选择来源在回调退出前再次核订单／party、绑定及 C06 证据，结束后保留的引用端口拒绝使用。

当前缺口仍是根实际调用装配、真实 tenant C06 端口及导入证明、原 Task 发布／release、通用 client party 投影和实际宿主。政府／运营只沿原领域已有读权，适配不补管理权限或伪造政府主体。准确阶段字节和必要验证留原多式联运 Core 开发记录；此目录源码不能代替真实 HTTP、SQL、模型或页面验收。

验证复用 [原内存类型入口](../../../../scripts/check-selected-prisma-types.cjs) 与原离线 preload；只核本目录入口和一次短 stdin，不新增脚本、环境或依赖。
