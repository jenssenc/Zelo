/** 当前数据库版本只声明 PostgreSQL 基线可读范围；不作为实际部署或业务验收证明。 */
export const MULTIMODAL_DATA_VERSION = "0.2.0";
/** 059增加附加费用核准版本及全域收据关联；旧结构不具备当前完整读写合同。 */
export const MULTIMODAL_DATA_READABLE = { minInclusive: "0.2.0", maxExclusive: "0.2.1" } as const;
