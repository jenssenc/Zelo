/** 公共账号的显式客户会话投影；不携带管理角色、业务范围或Core使用权。 */
export const PLATFORM_CLIENT_AUTH_PATH = "/platform/client-auth" as const;
export interface PlatformClientSession {
  readonly audience: "client";
  readonly tenant: { readonly id: string; readonly code: string; readonly name: string };
  readonly user: { readonly id: string; readonly displayName: string; readonly mustChangePassword: boolean;
    readonly identityKind?: "internal" | "external" };
  readonly sessionRevision: string;
  /** 仅公共账号状态修订；Core客户关系每次由其真实权威重新读取。 */
  readonly authorizationRevision: string;
}
export interface PlatformClientLoginResponse {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresIn: number;
  readonly session: PlatformClientSession;
}
