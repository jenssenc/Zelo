/** 经营者专用配置的不可变版本。凭据只通过原SecretBox保管，和租户收单/SMTP完全分开。 */
import { BadRequestException, ConflictException, ServiceUnavailableException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { CommerceOperatorConfigView, SaveCommerceOperatorConfigRequest } from "@rental-os/platform-contracts/commerce";
import type { SecretBox } from "../../common/secret-box";
import { smtpConnection, type SmtpConnection } from "../integrations/smtp-transport";
import { CommerceAccess } from "./commerce-access";
import { commerceJson, type CommerceSql, type StoredCommerceConfig } from "./commerce-store";

interface CommerceSettings {
  publicBaseUrl: string;
  mail: { host: string; port: number; secure: boolean; fromEmail: string; fromName?: string } | null;
  stripeTest: boolean;
}
export interface CommerceConfigRuntime {
  id: string; version: number; selfService: boolean; active: boolean; publicBaseUrl: string;
  mail: SmtpConnection | null; stripeTest: { secretKey: string; webhookSecret: string } | null;
}

export class CommerceConfigService {
  constructor(private readonly access: CommerceAccess, private readonly secrets: Pick<SecretBox, "encrypt" | "decrypt">,
    readonly deployment: { allowSelfService: boolean; allowLocalHttp: boolean }) {}

  private publicUrl(value: string) {
    let url: URL;
    try { url = new URL(value); } catch { throw new BadRequestException("经营页面公开地址无效"); }
    if (url.username || url.password || url.search || url.hash || url.pathname !== "/"
      || url.protocol !== "https:" && !(this.deployment.allowLocalHttp && url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)))
      throw new BadRequestException("经营公开地址须为无路径/凭据的HTTPS来源；本地受控开发可显式选回环HTTP");
    return url.origin;
  }

  async active(tx: Pick<CommerceSql, "$queryRaw">): Promise<StoredCommerceConfig | null> {
    const rows = await tx.$queryRaw<StoredCommerceConfig[]>`SELECT "id", "version", "active", "selfService", "settings", "sealedCredentials"
      FROM commerce_operator_configs WHERE "active" = TRUE ORDER BY "version" DESC LIMIT 2`;
    if (rows.length > 1) throw new ServiceUnavailableException("经营配置存在多个生效版本，请经营者核对");
    return rows[0] ?? null;
  }

  async byId(tx: Pick<CommerceSql, "$queryRaw">, id: string): Promise<StoredCommerceConfig> {
    const rows = await tx.$queryRaw<StoredCommerceConfig[]>`SELECT "id", "version", "active", "selfService", "settings", "sealedCredentials"
      FROM commerce_operator_configs WHERE "id" = ${id}`;
    if (!rows[0]) throw new ServiceUnavailableException("原经营配置版本不存在，不能切换密钥查询原交易");
    return rows[0];
  }

  private view(row: StoredCommerceConfig | null): CommerceOperatorConfigView {
    const settings = row ? commerceJson<CommerceSettings>(row.settings) : null;
    return { id: row?.id ?? null, version: row?.version ?? 0, selfService: !!row?.selfService,
      deploymentAllowsSelfService: this.deployment.allowSelfService, publicBaseUrl: settings?.publicBaseUrl ?? null,
      mailConfigured: !!settings?.mail, stripeTestConfigured: settings?.stripeTest === true, productionPayments: "disabled" };
  }

  read() { return this.access.run("operator", undefined, async tx => this.view(await this.active(tx))); }

  sealVerification(token: string) { return this.secrets.encrypt({ verification: token }); }
  openVerification(ciphertext: string) {
    const token = this.secrets.decrypt(ciphertext).verification;
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/u.test(token)) throw new ServiceUnavailableException("原验证凭证无法解密");
    return token;
  }

  save(input: SaveCommerceOperatorConfigRequest) {
    if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0 || typeof input.selfService !== "boolean")
      throw new BadRequestException("请提供原配置版本和明确自助开关");
    const base = this.publicUrl(input.publicBaseUrl), credentials: Record<string, string> = {};
    let mail: CommerceSettings["mail"] = null;
    if (input.smtp) {
      const parsed = smtpConnection(input.smtp, { username: input.smtp.username, password: input.smtp.password });
      mail = { host: parsed.host, port: parsed.port, secure: parsed.secure, fromEmail: parsed.fromEmail, fromName: parsed.fromName };
      credentials.smtpUsername = parsed.username; credentials.smtpPassword = parsed.password;
    }
    if (input.stripeTest) {
      if (!/^(?:sk|rk|rkcs)_test_[A-Za-z0-9]+$/u.test(input.stripeTest.secretKey) || !/^whsec_[A-Za-z0-9]+$/u.test(input.stripeTest.webhookSecret))
        throw new BadRequestException("仅接受明确Stripe测试密钥及Webhook签名密钥；实款密钥不能进入此入口");
      credentials.stripeSecretKey = input.stripeTest.secretKey; credentials.stripeWebhookSecret = input.stripeTest.webhookSecret;
    }
    return this.access.run("operator", undefined, async (tx, actor, revalidate) => {
      const current = await this.active(tx);
      if ((current?.version ?? 0) !== input.expectedVersion) throw new ConflictException("经营配置已变化，请重新核对版本");
      // 空白密码框不是清除指令。只在本次原配置锁内继承原密文内容，旧版本仍供原交易查询。
      const previous = current ? commerceJson<CommerceSettings>(current.settings) : null;
      const retained = current ? this.secrets.decrypt(current.sealedCredentials) : {};
      const settings: CommerceSettings = { publicBaseUrl: base,
        mail: input.smtp === undefined ? previous?.mail ?? null : mail,
        stripeTest: input.stripeTest === undefined ? previous?.stripeTest ?? false : !!input.stripeTest };
      if (input.selfService && !settings.mail) throw new BadRequestException("开放自助开通需要经营者自己的邮件配置");
      if (input.smtp === undefined && settings.mail) {
        credentials.smtpUsername = retained.smtpUsername; credentials.smtpPassword = retained.smtpPassword;
      }
      if (input.stripeTest === undefined && settings.stripeTest) {
        credentials.stripeSecretKey = retained.stripeSecretKey; credentials.stripeWebhookSecret = retained.stripeWebhookSecret;
      }
      const sealed = this.secrets.encrypt(credentials);
      await revalidate();
      if (current) await tx.$executeRaw`UPDATE commerce_operator_configs SET "active" = FALSE WHERE "id" = ${current.id} AND "active" = TRUE`;
      const id = randomUUID(), version = input.expectedVersion + 1;
      await tx.$executeRaw`INSERT INTO commerce_operator_configs ("id", "version", "active", "selfService", "settings", "sealedCredentials", "createdBy", "createdAt")
        VALUES (${id}, ${version}, TRUE, ${input.selfService}, CAST(${JSON.stringify(settings)} AS JSONB), ${sealed}, ${actor.id}, (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'))`;
      await tx.operationLog.create({ data: { tenantId: actor.tenantId, userId: actor.id, action: "commerce.config.saved",
        detail: { configId: id, version, selfService: input.selfService, mailConfigured: !!settings.mail, stripeTestConfigured: settings.stripeTest } } });
      return this.view(await this.byId(tx, id));
    });
  }

  /** 只交受控运输使用；不得作为HTTP响应、日志或任务上下文。旧配置仅用于原结果查询。 */
  runtime(row: StoredCommerceConfig): CommerceConfigRuntime {
    const settings = commerceJson<CommerceSettings>(row.settings), secrets = this.secrets.decrypt(row.sealedCredentials);
    return { id: row.id, version: row.version, selfService: !!row.selfService, active: !!row.active,
      publicBaseUrl: this.publicUrl(settings.publicBaseUrl), mail: settings.mail
        ? smtpConnection(settings.mail, { username: secrets.smtpUsername, password: secrets.smtpPassword }) : null,
      stripeTest: settings.stripeTest ? { secretKey: secrets.stripeSecretKey, webhookSecret: secrets.stripeWebhookSecret } : null };
  }
}
