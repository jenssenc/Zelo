/** 官网客户贡献沿CustomerWebsite原路由、审批/操作寿命及未保存保护，不把运营身份当客户。 */
import type { ClientContribution } from "@rental-os/platform-client-contracts";
import { PORTAL_CLIENT_ROUTES as routes, type PortalClientPort } from "@rental-os/multimodal-core/client-portal";
import { action, field, route, text } from "../transport";
export function portalClientRoutes(port: PortalClientPort): ClientContribution["routes"] {
  const note = field("note", "办理说明", "Explanation", true, true), material = field("materials", "材料（每行：材料名称：说明）", "Materials (one name: description per line)", false, true, 12000),
    files = field("files", "材料文件（每行：材料名称 | 原文件标识 | 原版本 | 说明）", "Files (material name | file ID | version | caption)", false, true, 6000);
  return [{ ...route(routes.content, text("新闻与资讯", "News and information"), port.content, true), searchable: true },
    route(routes.article, text("内容详情", "Article"), port.article, false, [action(routes.article, "record-read", text("记为已阅读", "Mark as read"), [], port.prepareRead, port)]),
    route(routes.comments, text("评论", "Comments"), port.comments, false, [action(routes.comments, "submit-comment", text("提交评论审核", "Submit comment for review"), [field("body", "评论内容", "Comment", true, true, 2000)], port.prepareComment(false), port)]),
    route(routes.comment, text("回复与举报", "Reply and report"), port.comment, false, [action(routes.comment, "submit-comment", text("回复评论", "Reply"), [field("body", "回复内容", "Reply", true, true, 2000)], port.prepareComment(true), port),
      action(routes.comment, "report-comment", text("举报评论", "Report comment"), [field("reason", "举报原因", "Reason", true, true, 2000)], port.prepareReport, port)]),
    route(routes.myComments, text("我的评论", "My comments"), port.myComments, true), route(routes.reports, text("我的举报", "My reports"), port.reports, true),
    route(routes.ownComment, text("本人评论审核", "My comment review"), port.ownComment, false, [action(routes.ownComment, "withdraw-comment", text("撤回本人评论", "Withdraw my comment"), [note], port.prepareCommentWithdraw, port)]),
    route(routes.preferences, text("兴趣设置", "Interests"), port.preferences, true, [action(routes.preferences, "save-preferences", text("保存兴趣设置", "Save interests"), [field("enabled", "启用兴趣排序（是／否）", "Personalize (yes/no)", true), field("categoryIds", "分类标识（从上方分类选择，每行一项）", "Category IDs (one per line)", false, true, 2000)], port.preparePreference, port)]),
    { ...route(routes.applications, text("我的合作申请", "My cooperation requests"), port.applications, true), searchable: true },
    route(routes.application, text("提交合作申请", "Apply for cooperation"), port.application, false, [action(routes.application, "submit-cooperation", text("提交合作申请", "Submit request"), [
      field("companyName", "申请企业名称", "Company", true, false, 200), field("background", "企业背景", "Background", true, true, 4000), field("needs", "合作需求", "Cooperation needs", true, true, 4000), field("proposal", "合作方案", "Proposal", true, true, 8000),
      field("name", "联系人", "Contact", true, false, 160), field("phone", "电话", "Phone", true, false, 80), field("email", "邮箱", "Email", false, false, 160), field("address", "联系地址", "Address", true, true, 500), material, files], port.prepareApplication, port)]),
    route(routes.cooperation, text("合作申请与实施", "Cooperation and delivery"), port.cooperation, false, [
      action(routes.cooperation, "supplement-cooperation", text("补充原申请材料", "Supplement request"), [{ ...material, required: true }, files, field("proposal", "补充后的完整方案", "Updated proposal", true, true, 8000), note], port.prepareSupplement, port),
      action(routes.cooperation, "feedback-cooperation", text("提交实施反馈", "Submit feedback"), [field("text", "反馈", "Feedback", true, true, 2000), note], port.prepareFeedback, port),
      action(routes.cooperation, "withdraw-cooperation", text("撤回未签署申请", "Withdraw unsigned request"), [note], port.prepareWithdraw, port)]),
    route(routes.task, text("更新实施任务", "Update delivery task"), port.task, false, [action(routes.task, "progress-cooperation", text("更新本人任务进度", "Update my task"), [
      field("state", "进度（working／completed）", "Progress (working/completed)", true), field("completionEvidence", "实施或培训交付依据", "Delivery evidence", false, true, 2000), field("delayReason", "延期原因（逾期必填）", "Delay reason", false, true, 2000),
      field("files", "追加证据文件（每行：原文件标识 | 原版本 | 说明）", "Evidence (file ID | version | caption)", false, true, 6000), note], port.prepareProgress, port)])];
}
