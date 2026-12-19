/** Industry presets contain definition data only. Publication, opening, merchant prices,
 * actual resources and operating rules remain with the original category governance. */
import { RentalInventoryMode, type RentalAttributeDefinition, type RentalCategoryDefinition,
  type RentalCategoryTerminology } from "./contracts";

import { RENTAL_INDUSTRY_TEMPLATE_IDS } from "./category-governance";
type IndustryTemplateId = typeof RENTAL_INDUSTRY_TEMPLATE_IDS[number];
type GenericTemplateId = "serialized" | "quantity" | "kit";

const modelField = (code: string, label: string, type: RentalAttributeDefinition["type"],
  extra: Partial<RentalAttributeDefinition> = {}): RentalAttributeDefinition =>
  ({ code, label, type, scope: "item_group", clientVisible: true, ...extra });
const assetField = (code: string, label: string, type: RentalAttributeDefinition["type"],
  extra: Partial<RentalAttributeDefinition> = {}): RentalAttributeDefinition =>
  ({ code, label, type, scope: "asset", ...extra });

function definition(id: IndustryTemplateId, base: (id: GenericTemplateId) => RentalCategoryDefinition) {
  const value = base("kit");
  value.code = id;
  value.version = "rental-industry-template-1";
  // Do not inherit a camera/kit extension requirement or sample commercial terms.
  value.defaultCapabilities = ["serialized_inventory", "quantity_inventory", "bundle_inventory", "pickup", "return"];
  value.requiredCapabilities = [];
  delete value.conditionalCapabilities;
  value.businessModel.supportsUsagePricing = false;
  value.businessModel.supportsPreauthorization = false;
  value.businessModel.supportsQualificationReview = false;
  value.businessModel.defaults.rules = { evidenceRequired: true, qualificationDocumentTypes: [],
    cancellation: { freeBeforeHours: 0, lateFeeType: "none", lateFeeValue: 0, weatherExceptionEnabled: false } };
  value.businessModel.defaults.overdue = { graceMinutes: 0, feeMode: "manual_review", feeMultiplier: 1 };
  return value;
}

function terms(value: RentalCategoryDefinition, zh: RentalCategoryTerminology, en: RentalCategoryTerminology,
  nameEn: string, descriptionEn: string) {
  value.terminology = zh;
  value.display = { ...value.display, nameEn, descriptionEn, terminologyEn: en,
    defaultWorkspaceName: value.name, defaultWorkspaceNameEn: nameEn };
  value.attributeSchema = Object.fromEntries(value.businessModel.assetFields.map(field => [field.code, field.type]));
  return value;
}

function venue(base: (id: GenericTemplateId) => RentalCategoryDefinition) {
  const value = definition("venue", base);
  value.name = "场地与空间租赁";
  value.description = "会议室、摄影棚、直播间、活动厅和体育场地。每个独立可预约分区使用实际场地资产；整场由相同分区组成，避免重复建库存。营业时段、布场清场缓冲与费用在经营规则中配置。";
  value.supportedInventoryModes = [RentalInventoryMode.Serialized, RentalInventoryMode.Bundle];
  value.defaultCapabilities = value.defaultCapabilities.filter(code => code !== "quantity_inventory");
  value.businessModel.pricingUnits = ["hour", "day_24h", "calendar_day"];
  value.businessModel.defaultPricingUnit = "hour";
  value.businessModel.deliveryDestination = "tenant_location";
  value.businessModel.locationTypes = ["store", "project_site"];
  value.businessModel.defaults.initialSetup = { operatorName: "本商户", locationName: "场馆", locationType: "store" };
  value.businessModel.assetFields = [
    modelField("venueType", "场地类型", "select", { required: true, options: ["会议室", "培训教室", "摄影棚", "直播间", "活动厅", "体育场地", "其他"] }),
    modelField("areaSqm", "使用面积", "number", { unit: "㎡" }),
    modelField("capacity", "场地容纳人数", "number", { unit: "人" }),
    modelField("layout", "场地布局", "string"), modelField("facilities", "配套设施", "string"),
    modelField("accessibility", "无障碍设施", "string"), modelField("usageRestrictions", "使用限制", "string"),
    assetField("spaceCode", "实际场地编号", "string", { required: true, unique: true }),
    assetField("floor", "楼层或区域", "string"), assetField("accessInstructions", "内部进场指引", "string")
  ];
  value.businessModel.catalogPresentation = { itemGroupDescription: "每个可单独预约的场地或分区建立独立项目；整场套装引用相同分区，不能再登记一套重复实物。容纳人数是展示信息，不代替人数准入核定。",
    itemGroupCodeLabel: "场地项目编码", itemGroupNameLabel: "场地项目名称", itemGroupNamePlaceholder: "例如：一号会议室、A 区球场",
    itemGroupSummaryFields: ["venueType", "areaSqm", "capacity"], assetDescription: "一个资产对应一个真实、可独立占用的场地分区。", assetSummaryFields: ["spaceCode", "floor"] };
  value.businessModel.valueAddedServicePresets = ["场地布置", "清场保洁", "现场技术支持"];
  value.businessModel.defaults.inspectionFields = [
    { code: "condition_ok", label: "场地及设施完好", type: "boolean", required: true },
    { code: "cleanliness", label: "场地清洁状态", type: "select", required: true, options: ["良好", "需清洁", "严重污损"] },
    { code: "access_items_ok", label: "钥匙及通行物品齐全", type: "boolean", required: false },
    { code: "condition_note", label: "场地检查说明", type: "text", required: false }
  ];
  return terms(value,
    { itemLabel: "场地", itemGroupLabel: "场地项目", assetLabel: "场地分区", fulfillmentLabel: "场馆", pickupLabel: "入场交接", returnLabel: "离场验收", identifierLabel: "场地编号", serialLabel: "场地标识",
      navigationLabels: { inventoryGroup: "场地与空间", itemGroups: "场地项目", pricingGroups: "场地定价分组", assets: "实际场地与分区", locations: "场馆管理" } },
    { itemLabel: "Space", itemGroupLabel: "Bookable space", assetLabel: "Space unit", fulfillmentLabel: "Venue", pickupLabel: "Check in", returnLabel: "Check out", identifierLabel: "Space number", serialLabel: "Space identifier" },
    "Venue and space rental", "Meeting rooms, studios, event halls and sports spaces. Shared subdivisions use the same actual inventory. Configure opening hours, preparation and cleanup buffers separately.");
}

function eventEquipment(base: (id: GenericTemplateId) => RentalCategoryDefinition) {
  const value = definition("event_equipment", base);
  value.name = "会展与活动设备租赁";
  value.description = "灯光音响、显示屏、舞台、桌椅和会展物料。设备可按单件、数量或套装管理；配送、安装和撤场服务分别配置，套装引用实际组件库存。";
  value.defaultCapabilities.push("delivery", "kit_handover");
  value.conditionalCapabilities = [{ code: "kit_handover", when: { inventoryModes: [RentalInventoryMode.Bundle] } }];
  value.businessModel.pricingUnits = ["hour", "day_24h", "calendar_day", "week"];
  value.businessModel.defaultPricingUnit = "day_24h";
  value.businessModel.fulfillmentModes = ["store_pickup_return", "delivery", "onsite_delivery"];
  value.businessModel.locationTypes = ["store", "warehouse", "delivery_hub", "project_site"];
  value.businessModel.defaults.initialSetup = { operatorName: "本商户", locationName: "设备仓", locationType: "warehouse" };
  value.businessModel.assetFields = [
    modelField("equipmentType", "活动设备类型", "select", { required: true, options: ["灯光", "音响", "显示屏", "舞台", "桌椅", "展架", "婚庆物料", "其他"] }),
    modelField("brand", "品牌", "string"), modelField("model", "型号规格", "string"),
    modelField("dimensions", "尺寸", "string"), modelField("powerW", "额定功率", "number", { unit: "W" }),
    modelField("connection", "接口及供电要求", "string"), modelField("installationRequirements", "安装条件", "string"),
    assetField("serialNo", "设备序列号", "string", { unique: true }),
    assetField("conditionGrade", "成色等级", "select", { options: ["A", "B", "C"] })
  ];
  value.businessModel.catalogPresentation = { itemGroupCodeLabel: "设备物料编码", itemGroupNameLabel: "设备物料名称", itemGroupNamePlaceholder: "例如：无线话筒套装、折叠椅",
    itemGroupSummaryFields: ["equipmentType", "brand", "model"], assetSummaryFields: ["serialNo", "conditionGrade"] };
  value.businessModel.valueAddedServicePresets = ["设备运输", "现场安装", "撤场回收", "现场技术支持"];
  value.businessModel.defaults.inspectionFields = [
    { code: "count_ok", label: "设备数量齐全", type: "boolean", required: true },
    { code: "function_ok", label: "设备功能正常", type: "boolean", required: true },
    { code: "appearance_ok", label: "外观完好", type: "boolean", required: true },
    { code: "kit_complete", label: "套装附件齐全", type: "boolean", required: true, appliesToCapability: "kit_handover" },
    { code: "damage_note", label: "缺损说明", type: "text", required: false }
  ];
  return terms(value,
    { itemLabel: "设备物料", itemGroupLabel: "设备物料型号", assetLabel: "设备资产", fulfillmentLabel: "设备仓与交接点", pickupLabel: "出库交接", returnLabel: "回收验收", deliveryLabel: "运输到场", identifierLabel: "设备编号", serialLabel: "设备序列号",
      navigationLabels: { inventoryGroup: "会展活动设备", itemGroups: "设备与物料", pricingGroups: "设备定价分组", assets: "设备资产与库存", locations: "设备仓与交接点" } },
    { itemLabel: "Equipment", itemGroupLabel: "Equipment model", assetLabel: "Equipment asset", fulfillmentLabel: "Depot", pickupLabel: "Dispatch handover", returnLabel: "Return inspection", deliveryLabel: "Site delivery", identifierLabel: "Equipment number", serialLabel: "Serial number" },
    "Event equipment rental", "Lighting, audio, displays, staging and event supplies. Use serialized, quantity or component-backed kit inventory with separately configured transport and installation services.");
}

function apparel(base: (id: GenericTemplateId) => RentalCategoryDefinition) {
  const value = definition("apparel", base);
  value.name = "服饰与礼服租赁";
  value.description = "婚纱、汉服、演出服、毕业礼服及配饰。每个款式、尺码和颜色组合独立建商品；贵重礼服逐件管理，同规格服饰可按数量管理。清洗及修改通过原服务、工单和周转规则办理。";
  value.display = { icon: "clothing" };
  value.defaultCapabilities.push("delivery", "kit_handover");
  value.conditionalCapabilities = [{ code: "kit_handover", when: { inventoryModes: [RentalInventoryMode.Bundle] } }];
  value.businessModel.pricingUnits = ["day_24h", "calendar_day", "week"];
  value.businessModel.defaultPricingUnit = "calendar_day";
  value.businessModel.fulfillmentModes = ["store_pickup_return", "delivery", "carrier_shipping"];
  value.businessModel.assetFields = [
    modelField("garmentType", "服饰类型", "select", { required: true, options: ["婚纱", "礼服", "汉服", "演出服", "毕业礼服", "配饰", "其他"] }),
    modelField("styleCode", "款号", "string", { required: true }), modelField("size", "尺码", "string", { required: true }),
    modelField("color", "颜色", "string", { required: true }), modelField("material", "面料", "string"),
    modelField("measurements", "成衣尺寸说明", "string"), modelField("careInstructions", "护理要求", "string"),
    assetField("garmentNo", "单件衣物编号", "string", { required: true, unique: true }),
    assetField("conditionGrade", "衣物成色", "select", { options: ["A", "B", "C"] }),
    assetField("alterationNote", "单件修改记录摘要", "string")
  ];
  value.businessModel.catalogPresentation = { itemGroupDescription: "同款不同尺码或颜色分别建商品，不能仅在订单备注中选择尺码。成衣尺寸为商品规格，客户量体资料不进入公开商品属性。",
    itemGroupCodeLabel: "款式尺码编码", itemGroupNameLabel: "服饰名称", itemGroupNamePlaceholder: "例如：白色礼服 A 款 / M 码",
    itemGroupSummaryFields: ["garmentType", "styleCode", "size", "color"], assetSummaryFields: ["garmentNo", "conditionGrade"] };
  value.businessModel.valueAddedServicePresets = ["衣物清洗", "尺寸修改", "配送服务"];
  value.businessModel.defaults.inspectionFields = [
    { code: "count_ok", label: "衣物数量齐全", type: "boolean", required: true },
    { code: "stain_status", label: "污渍情况", type: "select", required: true, options: ["无污渍", "可清洗污渍", "需人工定损"] },
    { code: "damage_status", label: "破损情况", type: "select", required: true, options: ["完好", "需修补", "需人工定损"] },
    { code: "kit_complete", label: "套装附件齐全", type: "boolean", required: true, appliesToCapability: "kit_handover" },
    { code: "alteration_note", label: "交接修改说明", type: "text", required: false }
  ];
  return terms(value,
    { itemLabel: "服饰", itemGroupLabel: "款式尺码", assetLabel: "单件衣物", fulfillmentLabel: "服饰门店", pickupLabel: "取衣", returnLabel: "还衣验收", deliveryLabel: "服饰配送", identifierLabel: "衣物编号", serialLabel: "衣物标识",
      navigationLabels: { inventoryGroup: "服饰与礼服", itemGroups: "款式与尺码", pricingGroups: "服饰定价分组", assets: "衣物与配饰库存", locations: "服饰门店" } },
    { itemLabel: "Garment", itemGroupLabel: "Style and size", assetLabel: "Individual garment", fulfillmentLabel: "Apparel store", pickupLabel: "Collect garments", returnLabel: "Garment return inspection", deliveryLabel: "Garment delivery", identifierLabel: "Garment number", serialLabel: "Garment identifier" },
    "Apparel and formalwear rental", "Wedding dresses, formalwear, costumes and accessories. Each style, size and colour combination has its own stock. Configure cleaning, alterations and turnaround in the existing workflows.");
}

export function industryCategoryCreationTemplates(base: (id: GenericTemplateId) => RentalCategoryDefinition) {
  const factories = { venue, event_equipment: eventEquipment, apparel };
  return RENTAL_INDUSTRY_TEMPLATE_IDS.map(id => ({ id, revision: "rental-industry-template-1", definition: factories[id](base) }));
}
