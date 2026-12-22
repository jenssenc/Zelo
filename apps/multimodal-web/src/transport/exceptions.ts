/** 签收与异常普通客户贡献；仅登记原客户业务适配，页面寿命、表单保护及原操作恢复由公共宿主提供。 */
import type { ClientAction, ClientContribution, ClientRoute } from "@rental-os/platform-client-contracts";
import { action, field, route, text } from "./index";
import { deliveryRecordWithBatchReturn } from "./delivery-progress";
import { deliveryContinuation } from "./delivery-continuation";
export interface MultimodalExceptionsClientPort {
  home: ClientRoute["load"]; workspace: ClientRoute["load"]; record: ClientRoute["load"]; fulfillment: ClientRoute["load"];
  report: ClientRoute["load"]; authority: ClientRoute["load"]; revoke: ClientRoute["load"]; confirm: ClientRoute["load"]; decide: ClientRoute["load"];
  prepareReport: ClientAction["prepare"]; prepareAuthority: ClientAction["prepare"]; prepareRevoke: ClientAction["prepare"];
  prepareConfirm: ClientAction["prepare"]; prepareAccept: ClientAction["prepare"]; prepareReject: ClientAction["prepare"]; readReceipt: ClientAction["readReceipt"];
  originReturn: ClientRoute["load"]; prepareOriginReturn: ClientAction["prepare"];
  reverseReturn: ClientRoute["load"]; prepareReverseReturn: ClientAction["prepare"];
  proxyVerify: ClientRoute["load"]; prepareProxyVerify: ClientAction["prepare"]; prepareProxyDispute: ClientAction["prepare"];
  changeDraft: ClientRoute["load"]; changeSubmit: ClientRoute["load"]; changeWithdraw: ClientRoute["load"];
  changeAgreement: ClientRoute["load"]; prepareChangeAgreementAccept: ClientAction["prepare"]; prepareChangeAgreementReject: ClientAction["prepare"];
  prepareChangeSave: ClientAction["prepare"]; prepareChangeSubmit: ClientAction["prepare"]; prepareChangeRefresh: ClientAction["prepare"]; prepareChangeWithdraw: ClientAction["prepare"];
  insuranceDraft: ClientRoute["load"]; insuranceCoverage: ClientRoute["load"]; insuranceWithdraw: ClientRoute["load"];
  prepareInsuranceSave: ClientAction["prepare"]; prepareInsuranceWithdraw: ClientAction["prepare"];
  claimSubmit: ClientRoute["load"]; claimDecide: ClientRoute["load"]; claimWithdraw: ClientRoute["load"];
  prepareClaimSubmit: ClientAction["prepare"]; prepareClaimAccept: ClientAction["prepare"]; prepareClaimReject: ClientAction["prepare"]; prepareClaimWithdraw: ClientAction["prepare"];
  emergencyDecide: ClientRoute["load"]; prepareEmergencyConfirm: ClientAction["prepare"]; prepareEmergencyDispute: ClientAction["prepare"];
  incidentDraft: ClientRoute["load"]; incidentEdit: ClientRoute["load"]; incidentSubmit: ClientRoute["load"]; incidentWithdraw: ClientRoute["load"];
  prepareIncidentSave: ClientAction["prepare"]; prepareIncidentEdit: ClientAction["prepare"]; prepareIncidentSubmit: ClientAction["prepare"]; prepareIncidentWithdraw: ClientAction["prepare"];
}
export function exceptionsClientRoutes(port: MultimodalExceptionsClientPort): ClientContribution["routes"] {
  const evidence = field("evidence", "本次办理依据与说明", "Evidence and explanation", true, true);
  const incidentFields = (required: boolean) => [
    field("category", "异常类别（拒收／短少／破损／延误／损失待核／退回／其他）", "Incident category", required),
    field("occurredAt", "所报发生时间（含时区）", "Reported occurrence time with timezone", required),
    field("description", "待核情况", "Details awaiting review", required, true), field("evidence", "原材料和来源依据", "Original material and source evidence", required, true)
  ];
  return [
    route("transport-change-agreement", text("核对企业变更方案", "Review the enterprise change proposal"), port.changeAgreement, false, [
      action("transport-change-agreement", "accept-transport-change-agreement", text("同意所示方案，待合同实施", "Accept these terms for original contract implementation"), [evidence], port.prepareChangeAgreementAccept, port),
      action("transport-change-agreement", "reject-transport-change-agreement", text("拒绝所示方案并说明原因", "Reject these terms with evidence"), [evidence], port.prepareChangeAgreementReject, port)
    ]),
    route("transport-delivery-proxy-verify", text("核验纸质回单", "Verify the original paper receipt"), deliveryContinuation(port, "proxyVerify"), false, [
      action("transport-delivery-proxy-verify", "verify-transport-delivery-proxy", text("核验通过，登记原实收", "Verify and record the original receipt"), [
        field("authorityNumber", "上方原收货授权序号", "Receipt authority number shown above"), evidence
      ], port.prepareProxyVerify, port),
      action("transport-delivery-proxy-verify", "dispute-transport-delivery-proxy", text("有争议，要求原录入人补证", "Dispute and request evidence"), [evidence], port.prepareProxyDispute, port)
    ]),
    route("transport-incident-draft", text("准备异常材料", "Prepare incident material"), port.incidentDraft, false, [
      action("transport-incident-draft", "save-transport-incident-draft", text("保存待核材料", "Save material for review"), incidentFields(true), port.prepareIncidentSave, port)
    ]),
    route("transport-incident-draft-edit", text("编辑异常准备材料", "Edit incident material"), port.incidentEdit, false, [
      action("transport-incident-draft-edit", "edit-transport-incident-draft", text("保存修改并刷新原来源", "Save edits and refresh source"), incidentFields(false), port.prepareIncidentEdit, port)
    ]),
    route("transport-incident-draft-submit", text("确认报告所示异常", "Confirm the incident report"), port.incidentSubmit, false, [
      action("transport-incident-draft-submit", "submit-transport-incident-draft", text("按所示版本正式报告", "Submit this exact report"), [evidence], port.prepareIncidentSubmit, port)
    ]),
    route("transport-incident-draft-withdraw", text("撤回异常准备材料", "Withdraw incident material"), port.incidentWithdraw, false, [
      action("transport-incident-draft-withdraw", "withdraw-transport-incident-draft", text("撤回未提交材料", "Withdraw unsubmitted material"), [evidence], port.prepareIncidentWithdraw, port)
    ]),
    route("transport-emergency-decide", text("核对应急事实并后补确认", "Review emergency measures"), port.emergencyDecide, false, [
      action("transport-emergency-decide", "confirm-transport-emergency", text("确认所示保全事实", "Confirm the recorded measures"), [evidence], port.prepareEmergencyConfirm, port),
      action("transport-emergency-decide", "dispute-transport-emergency", text("对保全事实提出争议", "Dispute the recorded measures"), [evidence], port.prepareEmergencyDispute, port)
    ]),
    route("transport-claim-submit", text("向责任企业提出索赔", "Submit claim to responsible carrier"), port.claimSubmit, false, [
      action("transport-claim-submit", "submit-transport-claim", text("提交本合同索赔材料", "Submit contract claim evidence"), [
        field("cargoLines", "索赔货物每行：上方序号｜数量（沿原单位）", "Cargo number | claimed quantity in original unit", true, true),
        field("requestedAmount", "申请金额（CNY，两位小数）", "Requested amount in CNY"), field("reason", "索赔理由", "Reason", true, true),
        field("originEvidence", "本人申请及身份依据", "Claimant evidence", true, true), evidence,
        field("deadlineAt", "原约定索赔截止（含时区，未知留空）", "Original claim deadline with timezone, if known", false),
        field("deadlineEvidence", "时效原依据（未知须说明）", "Original deadline evidence", true, true), field("policyNumber", "关联上方保单序号（可选）", "Policy number shown above, optional", false)
      ], port.prepareClaimSubmit, port)
    ]),
    route("transport-claim-decide", text("决定本版本赔付方案", "Decide this compensation offer"), port.claimDecide, false, [
      action("transport-claim-decide", "accept-transport-claim", text("同意本版本金额及责任方案", "Accept this exact offer"), [evidence], port.prepareClaimAccept, port),
      action("transport-claim-decide", "reject-transport-claim", text("拒绝本版本方案", "Reject this offer"), [evidence], port.prepareClaimReject, port)
    ]),
    route("transport-claim-withdraw", text("撤回未确认索赔", "Withdraw unconfirmed claim"), port.claimWithdraw, false, [
      action("transport-claim-withdraw", "withdraw-transport-claim", text("撤回本人原索赔", "Withdraw my original claim"), [evidence], port.prepareClaimWithdraw, port)
    ]),
    route("transport-insurance-coverage", text("逐段保险覆盖", "Insurance coverage by segment"), port.insuranceCoverage),
    route("transport-insurance-draft", text("登记已有保单", "Register existing insurance policy"), port.insuranceDraft, false, [
      action("transport-insurance-draft", "save-transport-insurance", text("保存保单草稿待核验", "Save policy draft for verification"), [
        field("policyNumber", "原保单号", "Policy number"), field("insuranceType", "险种", "Insurance type"),
        field("insurer", "保险人名称", "Insurer"), field("insurerEvidence", "保险人主体依据", "Insurer identity evidence", true, true),
        field("policyholder", "投保人名称", "Policyholder"), field("policyholderEvidence", "投保人主体依据", "Policyholder identity evidence", true, true),
        field("insured", "被保险人名称", "Insured party"), field("insuredEvidence", "被保险人主体依据", "Insured identity evidence", true, true),
        field("insuredValue", "保险价值（CNY，最多两位小数）", "Insured value in CNY"),
        field("issuedAt", "原件签发时间（含时区）", "Issue time with timezone"), field("validFrom", "保险开始（含时区）", "Coverage starts with timezone"),
        field("validUntil", "保险截止（含时区）", "Coverage ends with timezone"),
        field("planNumber", "上方计划序号", "Plan number shown above"), field("segmentNumbers", "该计划覆盖段序号（逗号分隔）", "Covered segment numbers separated by commas"),
        field("cargoLines", "覆盖货物每行：序号｜数量（沿原单位）", "One cargo line: number | quantity in original unit", true, true),
        field("shareCoverage", "项目统一保单须填“同意”，仅共享最小覆盖摘要", "Enter 同意 for project coverage sharing", false),
        field("deductible", "免赔条款（无免赔也须按原件填写）", "Deductible terms", true, true), field("exclusions", "除外条款", "Exclusions", true, true),
        field("claimInstructions", "理赔资料、时效及原依据", "Claims documents, time limits and evidence", true, true), field("policyEvidence", "保单原件依据", "Policy evidence", true, true)
      ], port.prepareInsuranceSave, port)
    ]),
    route("transport-insurance-withdraw", text("撤回保单草稿", "Withdraw policy draft"), port.insuranceWithdraw, false, [
      action("transport-insurance-withdraw", "withdraw-transport-insurance", text("撤回本人未核验登记", "Withdraw my unverified registration"), [evidence], port.prepareInsuranceWithdraw, port)
    ]),
    route("transport-change-draft", text("变更申请草稿", "Change request draft"), port.changeDraft, false, [
      action("transport-change-draft", "save-transport-change", text("保存申请草稿并核对影响", "Save draft and review impact"), [
        field("kind", "申请类型（改线／改派／调整分批／调整交付时间／变更货物／取消或终止／退回）", "Requested change type"),
        field("lineNumbers", "本次货物序号（逗号分隔）", "Cargo numbers, separated by commas"),
        field("requestedArrivalAt", "拟交付时间（调整时间时填写，含时区）", "Requested delivery time with timezone", false),
        field("cargoChanges", "货物变更每行：序号｜拟改合同量｜具体变更内容", "Cargo changes: number | requested quantity | details", false, true),
        field("description", "变更原因与拟安排", "Reason and proposed arrangements", true, true), evidence
      ], port.prepareChangeSave, port)
    ]),
    route("transport-change-submit", text("核对并提交变更申请", "Review and submit change request"), port.changeSubmit, false, [
      action("transport-change-submit", "refresh-transport-change", text("重新核对当前影响，保留草稿", "Refresh current impact and keep draft"), [evidence], port.prepareChangeRefresh, port),
      action("transport-change-submit", "submit-transport-change", text("向责任企业正式提交申请", "Submit request to responsible carrier"), [evidence], port.prepareChangeSubmit, port)
    ]),
    route("transport-change-withdraw", text("撤回变更申请", "Withdraw change request"), port.changeWithdraw, false, [
      action("transport-change-withdraw", "withdraw-transport-change", text("撤回原申请", "Withdraw original request"), [evidence], port.prepareChangeWithdraw, port)
    ]),
    route("transport-exception-orders", text("我的签收与异常", "My deliveries and incidents"), port.home, true),
    route("transport-exceptions", text("合同签收与异常", "Contract deliveries and incidents"), port.workspace),
    route("transport-exception", text("签收与异常详情", "Delivery or incident details"), deliveryRecordWithBatchReturn(port.record)),
    route("transport-fulfillment", text("货物与未决事项", "Cargo and open issues"), port.fulfillment),
    route("transport-exception-report", text("报告运输异常", "Report transport incident"), port.report, false, [
      action("transport-exception-report", "report-transport-incident", text("提交异常报告", "Submit incident report"), [
        field("category", "异常类别（拒收／短少／破损／延误／损失待核／退回／其他）", "Category: refusal / shortage / damage / delay / loss / return / other"),
        field("occurredAt", "实际发生时间（含时区，如2026-12-05T14:30:00+08:00）", "Occurrence time with timezone"),
        field("description", "实际情况", "What happened", true, true), evidence
      ], port.prepareReport, port)
    ]),
    route("transport-receipt-authority", text("确认收货授权", "Confirm receipt authority"), port.authority, false, [
      action("transport-receipt-authority", "grant-receipt-authority", text("确认本项收货授权", "Confirm this receipt authority"), [
        field("signerName", "收货人姓名", "Recipient name", true, false, 160),
        field("pickupCredentialType", "自提才填：证件类型（身份证／驾驶证／护照）", "Pickup only: identity_card / driver_license / passport", false, false, 24),
        field("pickupCredentialSuffix", "自提才填：证件末四位", "Pickup only: last four characters of the ID", false, false, 4),
        field("pickupVehiclePlate", "自提才填：提货车辆号牌", "Pickup only: collection vehicle plate", false, false, 16),
        field("signerMode", "后续签收入口（本人／线下）", "Signing channel: 本人 (my account) / 线下 (external evidence)"),
        field("basis", "授权依据（合同收货人／客户代签）", "Basis: contract_receiver / customer_delegation"),
        field("lineNumbers", "获权货物序号（按上方货物编号，用逗号分隔）", "Cargo numbers shown above, separated by commas"),
        field("validFrom", "授权开始（含时区时间）", "Valid from with timezone"), field("validUntil", "授权截止（含时区时间）", "Valid until with timezone"),
        field("customerSignedBy", "客户原签署人", "Customer signatory", true, false, 160), field("customerSignedAt", "客户实际签署时间（含时区）", "Customer signing time with timezone"),
        field("authorityEvidence", "授权依据与原件", "Authorization evidence", true, true), field("identityEvidence", "客户签署身份依据", "Customer identity evidence", true, true)
      ], port.prepareAuthority, port)
    ]),
    route("transport-receipt-revoke", text("撤销收货授权", "Revoke receipt authority"), port.revoke, false, [
      action("transport-receipt-revoke", "revoke-receipt-authority", text("确认撤销本项授权", "Confirm revocation"), [evidence], port.prepareRevoke, port)
    ]),
    route("transport-delivery-confirm", text("逐行确认本批签收", "Confirm this delivery by cargo line"), deliveryContinuation(port, "confirm"), false, [
      action("transport-delivery-confirm", "confirm-transport-delivery", text("确认本批实际签收与差异", "Confirm actual receipt and discrepancies"), [
        field("actualLines", "逐行填写：序号｜实收｜拒收｜短少｜实收中破损｜实测净重｜实测体积｜本行货况依据。每行一条，数量0须明填；未测净重或体积填-。", "One line each: number | received | refused | shortage | damaged received | measured net weight | volume m3 | cargo evidence. Enter explicit zeroes; use - for unmeasured dimensions.", true, true, 18000),
        field("weightUnit", "计量重量单位（kg／tonne，有实收必填）", "Measured weight unit: kg / tonne", false),
        field("measuredAt", "实际计量时间（含时区，有实收必填）", "Measurement time with timezone", false),
        field("measurementSource", "本批计量来源（有实收必填）", "Measurement source", false, false, 160),
        field("measurementReference", "本批原计量凭证号（有实收必填）", "Original measurement reference", false, false, 160),
        field("measurementEvidence", "本批计量凭证（有实收必填）", "Measurement evidence", false, true),
        field("signedAt", "实际签收时间（含时区）", "Actual signing time with timezone"),
        field("signatureEvidence", "本次签收依据", "Receipt evidence", true, true), field("identityEvidence", "本人收货身份依据", "Recipient identity evidence", true, true), evidence
      ], port.prepareConfirm, port)
    ]),
    route("transport-origin-return-confirm", text("确认起点货物已收回", "Confirm cargo returned at origin"), port.originReturn, false, [
      action("transport-origin-return-confirm", "confirm-origin-return", text("确认本批已实际收回", "Confirm actual return receipt"), [
        field("returnLines", "逐行填写：序号｜实际收回量｜实测净重｜实测体积｜货况依据。每行一条；未测净重或体积填-。", "One line each: number | actual returned quantity | measured net weight | volume m3 | cargo evidence. Use - for unmeasured dimensions.", true, true, 18000),
        field("weightUnit", "计量重量单位（kg／tonne）", "Weight unit: kg / tonne"),
        field("measuredAt", "实际计量时间（含时区）", "Measurement time with timezone"),
        field("measurementSource", "计量来源", "Measurement source", true, false, 160),
        field("measurementReference", "原计量凭证号", "Original measurement reference", true, false, 160),
        field("measurementEvidence", "本批计量凭证", "Measurement evidence", true, true),
        field("occurredAt", "实际收回时间（含时区）", "Actual receipt time with timezone"),
        field("receivedBy", "本人实际收货姓名", "Actual recipient name"),
        field("identityEvidence", "本人收回身份依据", "Recipient identity evidence", true, true), evidence
      ], port.prepareOriginReturn, port)
    ]),
    route("transport-reverse-return-confirm", text("核实最终接收人已收回货物", "Confirm the final receiver has received returned cargo"), port.reverseReturn, false, [
      action("transport-reverse-return-confirm", "confirm-reverse-return", text("确认本批已实际收回", "Confirm actual return receipt"), [
        field("returnLines", "逐行填写：序号｜实际收回量｜实测净重｜实测体积｜货况依据。每行一条；未测净重或体积填-。", "One line each: number | actual returned quantity | measured net weight | volume m3 | cargo evidence. Use - for unmeasured dimensions.", true, true, 18000),
        field("weightUnit", "计量重量单位（kg／tonne）", "Weight unit: kg / tonne"),
        field("measuredAt", "实际计量时间（含时区）", "Measurement time with timezone"),
        field("measurementSource", "计量来源", "Measurement source", true, false, 160),
        field("measurementReference", "原计量凭证号", "Original measurement reference", true, false, 160),
        field("measurementEvidence", "本批计量凭证", "Measurement evidence", true, true),
        field("occurredAt", "实际收回时间（含时区）", "Actual receipt time with timezone"),
        field("receivedBy", "上方指定接收人的实际姓名", "Actual designated recipient name"),
        field("identityEvidence", "货主核实接收人的身份依据", "Customer verification of receiver identity", true, true), evidence
      ], port.prepareReverseReturn, port)
    ]),
    route("transport-disposition-decide", text("确认数量处置", "Decide on cargo disposition"), port.decide, false, [
      action("transport-disposition-decide", "accept-transport-disposition", text("同意此版本处置，待企业实际办理", "Accept this disposition for enterprise execution"), [evidence], port.prepareAccept, port),
      action("transport-disposition-decide", "reject-transport-disposition", text("拒绝此版本处置", "Reject this disposition"), [evidence], port.prepareReject, port)
    ])
  ];
}
