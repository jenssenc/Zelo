/** 商户核验的唯一文件绑定；浏览器合同与原文件服务共用，不加载身份、存储或Node服务。 */
export const MERCHANT_VERIFICATION_FILE_BINDING = { businessModule: "multimodal", businessType: "merchant_verification", uploadScene: "merchant_verification_evidence" } as const;
