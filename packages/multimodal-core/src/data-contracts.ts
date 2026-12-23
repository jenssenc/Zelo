/** 费用期限、审核与交付回查依赖 002，原 001 单独部署时须先升级再接入新版服务。 */
export const MULTIMODAL_DATA_VERSION = "0.2.1";
export const MULTIMODAL_DATA_READABLE = { minInclusive: MULTIMODAL_DATA_VERSION, maxExclusive: "0.2.2" } as const;
