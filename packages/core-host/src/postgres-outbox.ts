/** Core-local PostgreSQL outbox: append with business facts and the Core's
 * original operations in the SAME local transaction. Owns delivery metadata,
 * no platform tables, credentials, timers, arbitrary SQL/URL or business writes.
 * Commit dispatching before sending. Lost acknowledgement/expired dispatch
 * only observes the ORIGINAL target receipt; it never sends again. Each item
 * has its own immutable key. A confirmed target receipt converges regardless
 * of an expired worker lease; all other state changes retain fencing CAS. */
import { createHash } from "node:crypto";
import { CoreIdSchema } from "@rental-os/core-contracts";
import { CoreEventFieldSchema, CoreEventNameSchema, CoreEventIdSchema, CoreEventEnvelopeSchema,
  assertCoreEventFields, parseCoreEventValues, type CoreEventField, type CoreEventValue } from "@rental-os/core-contracts/events";
import type { CoreHostSqlTransaction } from "./postgres";

export type PostgresCoreOutboxState = "pending" | "leased" | "dispatching" | "unknown" | "delivered" | "rejected";
export interface PostgresCoreOutboxKey {
  eventId: string; tenantId: string; coreId: string; operationId: string; kind: string;
  /** Mandatory per-item identity: explicitly use "default" for a single item. */
  itemKey: string;
}
export interface PostgresCoreOutboxCausality {
  rootEventId: string; causeEventId: string | null; depth: number;
  /** Original root -> direct cause, without payload or cached mapping authority. */
  eventIds: readonly string[];
}
export interface PostgresCoreOutboxInput extends PostgresCoreOutboxKey {
  payloadHash: string; payload: Readonly<Record<string, CoreEventValue>>; causalityChain: PostgresCoreOutboxCausality;
}
export interface PostgresCoreOutboxOperationProof extends PostgresCoreOutboxInput {
  /** From this Core's original operations receipt, never a UI acknowledgement. */
  receiptReference: string;
}
export interface PostgresCoreOutboxDeliveryReceipt extends PostgresCoreOutboxKey {
  payloadHash: string; receiptReference: string; committedAt: string;
}
export interface PostgresCoreOutboxEvent extends PostgresCoreOutboxInput {
  state: PostgresCoreOutboxState; attempt: number; nextAttemptAt: string;
  leaseOwner: string | null; leaseUntil: string | null; fencingToken: number;
  createdAt: string; deliveredAt: string | null; lastErrorCode: string | null;
  operationReceiptReference: string; deliveryReceipt: PostgresCoreOutboxDeliveryReceipt | null;
}
export interface PostgresCoreOutboxKind<Tx extends CoreHostSqlTransaction> {
  kind: string; fields: readonly CoreEventField[];
  /** MUST read local operations/facts in the caller's transaction and verify
   * exact field release and causality. Omitted/empty proof prevents insertion. */
  confirmIn(tx: Tx, event: Readonly<PostgresCoreOutboxInput>): Promise<PostgresCoreOutboxOperationProof>;
}
export interface PostgresCoreOutboxDatabase<Tx extends CoreHostSqlTransaction> {
  $transaction<T>(work: (tx: Tx) => Promise<T>, options: { isolationLevel: "Serializable"; maxWait: 2500; timeout: 5000 }): Promise<T>;
}
export type PostgresCoreOutboxPreflightFailure = { state: "pending" | "rejected" | "unknown"; code: string };
export interface PostgresCoreOutboxDispatcherBridge<Lease> {
  /** Re-read CURRENT mapping, delegator, binding/version and source read rights
   * through the official bridge. Event mapping references are locators only. */
  prepare(event: Readonly<PostgresCoreOutboxEvent>, signal: AbortSignal): Promise<
    { state: "ready"; lease: Lease } | PostgresCoreOutboxPreflightFailure>;
  /** A known refusal before target execution may be recorded without entering dispatching. */
  revalidate(event: Readonly<PostgresCoreOutboxEvent>, lease: Lease, signal: AbortSignal): Promise<void | PostgresCoreOutboxPreflightFailure>;
  /** Receiver revalidates this execution lease before its local commit.
   * not_dispatched is trusted proof that no target business bytes were sent. */
  send(event: Readonly<PostgresCoreOutboxEvent>, lease: Lease, signal: AbortSignal): Promise<
    { state: "delivered"; receipt: PostgresCoreOutboxDeliveryReceipt }
    | { state: "not_dispatched" | "rejected" | "unknown"; code: string }>;
  /** Exact original event/operation key with CURRENT receipt-read rights.
   * Missing receipt, expired TTL and unavailable peer never license resend. */
  readOriginal(event: Readonly<PostgresCoreOutboxEvent>, signal: AbortSignal): Promise<
    { state: "recorded"; receipt: PostgresCoreOutboxDeliveryReceipt } | { state: "not_observed" | "unavailable" }>;
}
export class PostgresCoreOutboxError extends Error {
  constructor(readonly code: "invalid" | "conflict" | "fenced" | "unavailable" | "unknown") { super("core_outbox_" + code); }
}
const fail = (code: PostgresCoreOutboxError["code"] = "invalid"): never => { throw new PostgresCoreOutboxError(code); };
const OPTIONS = Object.freeze({ isolationLevel: "Serializable" as const, maxWait: 2500 as const, timeout: 5000 as const });
const STATES = new Set<PostgresCoreOutboxState>(["pending", "leased", "dispatching", "unknown", "delivered", "rejected"]);
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
function isSerializationRollback(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const failure = error as { code?: string; sqlstate?: string; meta?: { code?: string } };
  return failure.code === "40001" || failure.sqlstate === "40001" || failure.code === "P2034"
    || failure.code === "P2010" && failure.meta?.code === "40001";
}
function text(value: unknown, max: number): string {
  if (typeof value !== "string" || !value.length || value.length > max || /[\x00-\x1f\x7f]/u.test(value)) return fail();
  return value;
}
function plain(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return fail();
  for (const key of Reflect.ownKeys(value)) {
    const field = Object.getOwnPropertyDescriptor(value, key)!;
    if (typeof key !== "string" || !field.enumerable || !("value" in field)) return fail();
  }
  return value as Record<string, unknown>;
}
function integer(value: unknown, max = Number.MAX_SAFE_INTEGER): number {
  const n = typeof value === "bigint" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0 || n > max) return fail();
  return n;
}
function time(value: unknown): string {
  const date = value instanceof Date ? value : typeof value === "string" ? new Date(value) : null;
  if (!date || !Number.isFinite(date.getTime())) return fail();
  return date.toISOString();
}
const identifier = (value: string) => value.length <= 63 ? value : value.slice(0, 46) + "_" + hash(value).slice(0, 16);
const quote = (value: string) => '"' + value + '"';
export function postgresCoreOutboxTable(coreId: string): string {
  return identifier(CoreIdSchema.parse(coreId).replaceAll("-", "_") + "_outbox");
}
export function postgresCoreOutboxMigration(coreId: string): string {
  const table = postgresCoreOutboxTable(coreId), target = quote(table);
  const constraint = (suffix: string) => quote(identifier(table + "_" + suffix));
  return `CREATE TABLE ${target} (
  "eventId" VARCHAR(128) NOT NULL, "tenantId" VARCHAR(191) NOT NULL,
  "coreId" VARCHAR(64) NOT NULL,
  "operationId" VARCHAR(191) NOT NULL, "kind" VARCHAR(80) NOT NULL, "itemKey" VARCHAR(191) NOT NULL,
  "payloadHash" VARCHAR(64) NOT NULL,
  "payload" JSONB NOT NULL, "causalityChain" JSONB NOT NULL,
  "state" VARCHAR(16) NOT NULL, "attempt" INTEGER NOT NULL DEFAULT 0,
  "nextAttemptAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  "leaseOwner" VARCHAR(128), "leaseUntil" TIMESTAMPTZ(3),
  "fencingToken" BIGINT NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  "deliveredAt" TIMESTAMPTZ(3), "lastErrorCode" VARCHAR(64),
  "operationReceiptReference" VARCHAR(191) NOT NULL, "deliveryReceipt" JSONB,
  CONSTRAINT ${constraint("pkey")} PRIMARY KEY ("eventId"),
  CONSTRAINT ${constraint("operation_key")} UNIQUE ("tenantId","coreId","operationId","kind","itemKey"),
  CONSTRAINT ${constraint("core_check")} CHECK ("coreId" = '${coreId}'),
  CONSTRAINT ${constraint("payload_hash_check")} CHECK ("payloadHash" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT ${constraint("payload_check")} CHECK (jsonb_typeof("payload") = 'object'),
  CONSTRAINT ${constraint("causality_check")} CHECK (jsonb_typeof("causalityChain") = 'object'),
  CONSTRAINT ${constraint("state_check")} CHECK ("state" IN ('pending','leased','dispatching','unknown','delivered','rejected')),
  CONSTRAINT ${constraint("attempt_check")} CHECK ("attempt" >= 0),
  CONSTRAINT ${constraint("fencing_check")} CHECK ("fencingToken" BETWEEN 0 AND 9007199254740991),
  CONSTRAINT ${constraint("lease_pair_check")} CHECK (("leaseOwner" IS NULL) = ("leaseUntil" IS NULL)),
  CONSTRAINT ${constraint("active_lease_check")} CHECK ("state" NOT IN ('leased','dispatching') OR "leaseOwner" IS NOT NULL),
  CONSTRAINT ${constraint("released_lease_check")} CHECK ("state" IN ('leased','dispatching','unknown') OR "leaseOwner" IS NULL),
  CONSTRAINT ${constraint("delivered_time_check")} CHECK (("state" = 'delivered') = ("deliveredAt" IS NOT NULL)),
  CONSTRAINT ${constraint("delivered_receipt_check")} CHECK (("state" = 'delivered') = ("deliveryReceipt" IS NOT NULL)),
  CONSTRAINT ${constraint("receipt_shape_check")} CHECK ("deliveryReceipt" IS NULL OR jsonb_typeof("deliveryReceipt") = 'object')
);
CREATE INDEX ${quote(identifier(table + "_ready"))} ON ${target} ("tenantId","coreId","state","nextAttemptAt","createdAt","eventId");
CREATE INDEX ${quote(identifier(table + "_leases"))} ON ${target} ("tenantId","coreId","state","leaseUntil");
`;
}
export function postgresCoreOutboxPayloadHash(payload: Readonly<Record<string, CoreEventValue>>): string {
  const source = plain(payload), sorted: Record<string, CoreEventValue> = Object.create(null);
  if (Object.keys(source).length > 32) return fail();
  for (const key of Object.keys(source).sort()) {
    CoreEventFieldSchema.shape.id.parse(key);
    const value = source[key];
    if (!(value === null || typeof value === "string" || typeof value === "boolean" || typeof value === "number" && Number.isFinite(value))) return fail();
    if (typeof value === "string" && value.length > 2000) return fail();
    sorted[key] = value;
  }
  const json = JSON.stringify(sorted); if (Buffer.byteLength(json, "utf8") > 8000) return fail(); return hash(json);
}
function causality(value: unknown, eventId: string): PostgresCoreOutboxCausality {
  const input = plain(value);
  if (Object.keys(input).some(key => !["rootEventId", "causeEventId", "depth", "eventIds"].includes(key))) return fail();
  const original = CoreEventEnvelopeSchema.pick({ rootEventId: true, causeEventId: true, depth: true })
    .parse({ rootEventId: input.rootEventId, causeEventId: input.causeEventId, depth: input.depth });
  if (!Array.isArray(input.eventIds) || input.eventIds.length !== original.depth) return fail();
  const ids = Array.from(input.eventIds, (id, index) => {
    if (!Object.hasOwn(input.eventIds as unknown[], index)) return fail();
    return CoreEventIdSchema.parse(id);
  });
  if (new Set(ids).size !== ids.length || ids.includes(eventId)) return fail();
  if (original.depth === 0 ? original.causeEventId !== null || original.rootEventId !== eventId
    : original.causeEventId === null || original.causeEventId === eventId || original.rootEventId === eventId
      || ids[0] !== original.rootEventId || ids.at(-1) !== original.causeEventId) return fail();
  return { ...original, eventIds: ids };
}
function statements(tx: CoreHostSqlTransaction, table: string) {
  const rewrite = (parts: TemplateStringsArray): TemplateStringsArray => {
    // Only the constructor's validated Core identifier replaces this constant;
    // every tenant/key/payload remains a prepared-statement parameter.
    const result = parts.map(part => part.replaceAll("__CORE_OUTBOX__", quote(table)));
    Object.defineProperty(result, "raw", { value: [...result] }); return result as unknown as TemplateStringsArray;
  };
  return {
    query<T>(parts: TemplateStringsArray, ...values: unknown[]): Promise<T> { return tx.$queryRaw<T>(rewrite(parts), ...values); },
    execute(parts: TemplateStringsArray, ...values: unknown[]): Promise<number> { return tx.$executeRaw(rewrite(parts), ...values); }
  };
}
function native(tx: CoreHostSqlTransaction): void {
  if (!tx || "$transaction" in tx || typeof tx.$queryRaw !== "function" || typeof tx.$executeRaw !== "function") return fail();
}
const sensitive = /token|secret|password|credential|authorization|privatekey|apikey|^(?:content|body|plaintext|fulltext|html|sql|url)$/iu;
function errorCode(value: string): string { if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/u.test(value)) return fail(); return value; }
export class PostgresCoreOutbox<Tx extends CoreHostSqlTransaction> {
  readonly coreId: string; readonly table: string;
  private readonly kinds: ReadonlyMap<string, PostgresCoreOutboxKind<Tx>>;
  private readonly leaseMs: number; private readonly backoffMs: number;
  constructor(private readonly database: PostgresCoreOutboxDatabase<Tx>, options: {
    coreId: string; kinds: readonly PostgresCoreOutboxKind<Tx>[]; leaseMs?: number; backoffMs?: number;
  }) {
    this.coreId = CoreIdSchema.parse(options.coreId); this.table = postgresCoreOutboxTable(this.coreId);
    if (!database || typeof database.$transaction !== "function" || !Array.isArray(options.kinds) || !options.kinds.length || options.kinds.length > 256) fail();
    const kinds = new Map<string, PostgresCoreOutboxKind<Tx>>();
    const sources: readonly PostgresCoreOutboxKind<Tx>[] = options.kinds;
    for (const source of sources) {
      const kind = CoreEventNameSchema.parse(source.kind), fields = source.fields.map(field => CoreEventFieldSchema.parse(field)); assertCoreEventFields(fields);
      if (kinds.has(kind) || fields.length > 32 || typeof source.confirmIn !== "function"
        || fields.some(field => sensitive.test(field.id.replaceAll("_", "")))) fail();
      kinds.set(kind, Object.freeze({ kind, fields: Object.freeze(fields), confirmIn: source.confirmIn.bind(source) }));
    }
    this.kinds = kinds; this.leaseMs = options.leaseMs ?? 15000; this.backoffMs = options.backoffMs ?? 1000;
    if (integer(this.leaseMs, 60000) < 100 || integer(this.backoffMs, 60000) < 1) fail();
  }
  private key(value: PostgresCoreOutboxKey): PostgresCoreOutboxKey {
    const key = { eventId: CoreEventIdSchema.parse(value.eventId), tenantId: text(value.tenantId, 191),
      coreId: CoreIdSchema.parse(value.coreId), operationId: text(value.operationId, 191), kind: CoreEventNameSchema.parse(value.kind),
      itemKey: text(value.itemKey, 191) };
    if (key.coreId !== this.coreId || !this.kinds.has(key.kind)) return fail(); return key;
  }
  private input(value: PostgresCoreOutboxInput): PostgresCoreOutboxInput {
    const source = plain(value), key = this.key(value);
    if (Object.keys(source).some(name => !["eventId", "tenantId", "coreId", "operationId", "kind", "itemKey", "payloadHash", "payload", "causalityChain"].includes(name))) return fail();
    const payload = parseCoreEventValues(this.kinds.get(key.kind)!.fields, value.payload);
    for (const [name, field] of Object.entries(payload)) {
      if (sensitive.test(name.replaceAll("_", "")) || /tenantid$/iu.test(name.replaceAll("_", "")) && field !== null && field !== key.tenantId) return fail();
      if (typeof field === "string" && (/^(?:Bearer\s|-----BEGIN |https?:\/\/)/iu.test(field)
        || /\b(?:SELECT\s.+\sFROM|DELETE\s+FROM|DROP\s+TABLE|CREATE\s+TABLE|UPDATE\s.+\sSET)\b/iu.test(field)
        || /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/u.test(field))) return fail();
    }
    const payloadHash = postgresCoreOutboxPayloadHash(payload);
    if (!/^[a-f0-9]{64}$/u.test(value.payloadHash) || value.payloadHash !== payloadHash) return fail();
    return { ...key, payloadHash, payload, causalityChain: causality(value.causalityChain, key.eventId) };
  }
  private deliveryReceipt(event: PostgresCoreOutboxInput, value: unknown): PostgresCoreOutboxDeliveryReceipt {
    const source = plain(value), key = this.key(source as unknown as PostgresCoreOutboxKey);
    if (Object.keys(source).some(name => !["eventId", "tenantId", "coreId", "operationId", "kind", "itemKey", "payloadHash", "receiptReference", "committedAt"].includes(name))
      || Object.keys(key).some(name => key[name as keyof PostgresCoreOutboxKey] !== event[name as keyof PostgresCoreOutboxKey])
      || source.payloadHash !== event.payloadHash) return fail("conflict");
    const receiptReference = text(source.receiptReference, 191); if (/https?:\/\/|Bearer\s/iu.test(receiptReference)) return fail();
    return { ...key, payloadHash: event.payloadHash, receiptReference, committedAt: time(source.committedAt) };
  }
  private row(value: Record<string, unknown>): PostgresCoreOutboxEvent {
    const input = this.input({ eventId: value.eventId, tenantId: value.tenantId, coreId: value.coreId, operationId: value.operationId,
      kind: value.kind, itemKey: value.itemKey, payloadHash: value.payloadHash, payload: value.payload, causalityChain: value.causalityChain } as PostgresCoreOutboxInput);
    const state = value.state as PostgresCoreOutboxState; if (!STATES.has(state)) return fail();
    return { ...input, state, attempt: integer(value.attempt, 2147483647), fencingToken: integer(value.fencingToken),
      nextAttemptAt: time(value.nextAttemptAt), createdAt: time(value.createdAt),
      leaseOwner: value.leaseOwner === null ? null : text(value.leaseOwner, 128), leaseUntil: value.leaseUntil === null ? null : time(value.leaseUntil),
      deliveredAt: value.deliveredAt === null ? null : time(value.deliveredAt), lastErrorCode: value.lastErrorCode === null ? null : errorCode(text(value.lastErrorCode, 64)),
      operationReceiptReference: text(value.operationReceiptReference, 191), deliveryReceipt: value.deliveryReceipt === null ? null : this.deliveryReceipt(input, value.deliveryReceipt) };
  }
  private async find(tx: Tx, key: PostgresCoreOutboxKey, lock = false): Promise<PostgresCoreOutboxEvent | null> {
    // Structural TypeScript inputs can carry payload/metadata. Compare only
    // eventId and the five-part business key; immutable content is checked separately.
    key = this.key(key);
    const sql = statements(tx, this.table);
    const rows = lock ? await sql.query<Record<string, unknown>[]>`SELECT * FROM __CORE_OUTBOX__ WHERE "tenantId"=${key.tenantId} AND "coreId"=${key.coreId}
      AND ("eventId"=${key.eventId} OR ("operationId"=${key.operationId} AND "kind"=${key.kind} AND "itemKey"=${key.itemKey})) FOR UPDATE`
      : await sql.query<Record<string, unknown>[]>`SELECT * FROM __CORE_OUTBOX__ WHERE "tenantId"=${key.tenantId} AND "coreId"=${key.coreId}
      AND ("eventId"=${key.eventId} OR ("operationId"=${key.operationId} AND "kind"=${key.kind} AND "itemKey"=${key.itemKey}))`;
    if (rows.length > 1) return fail("conflict"); if (!rows.length) return null;
    const row = this.row(rows[0]);
    if (Object.keys(key).some(name => row[name as keyof PostgresCoreOutboxKey] !== key[name as keyof PostgresCoreOutboxKey])) return fail("conflict"); return row;
  }
  async appendIn(tx: Tx, value: PostgresCoreOutboxInput): Promise<{ event: PostgresCoreOutboxEvent; duplicate: boolean; commit: "not_observed" }> {
    native(tx); const event = this.input(value), sql = statements(tx, this.table), existing = await this.find(tx, event);
    const same = (row: PostgresCoreOutboxEvent) => {
      if (row.payloadHash !== event.payloadHash || JSON.stringify(row.causalityChain) !== JSON.stringify(event.causalityChain)) return fail("conflict"); return row;
    };
    if (existing) return { event: same(existing), duplicate: true, commit: "not_observed" };
    const proof = await this.kinds.get(event.kind)!.confirmIn(tx, structuredClone(event)); if (!proof) return fail();
    const reference = text(proof.receiptReference, 191), original = this.input({ eventId: proof.eventId, tenantId: proof.tenantId, coreId: proof.coreId,
      operationId: proof.operationId, kind: proof.kind, itemKey: proof.itemKey, payloadHash: proof.payloadHash, payload: proof.payload, causalityChain: proof.causalityChain });
    if (Object.keys(this.key(event)).some(name => original[name as keyof PostgresCoreOutboxKey] !== event[name as keyof PostgresCoreOutboxKey])
      || original.payloadHash !== event.payloadHash || JSON.stringify(original.causalityChain) !== JSON.stringify(event.causalityChain)
      || /https?:\/\/|Bearer\s/iu.test(reference)) return fail("conflict");
    const count = await sql.execute`INSERT INTO __CORE_OUTBOX__ ("eventId","tenantId","coreId","operationId","kind","itemKey","payloadHash","payload","causalityChain","state","operationReceiptReference")
      VALUES (${event.eventId},${event.tenantId},${event.coreId},${event.operationId},${event.kind},${event.itemKey},${event.payloadHash},CAST(${JSON.stringify(event.payload)} AS JSONB),
      CAST(${JSON.stringify(event.causalityChain)} AS JSONB),'pending',${reference}) ON CONFLICT ("eventId") DO NOTHING`;
    const recorded = await this.find(tx, event); if (!recorded || count !== 0 && count !== 1) return fail("conflict");
    return { event: same(recorded), duplicate: count === 0, commit: "not_observed" };
  }
  read(value: PostgresCoreOutboxKey): Promise<PostgresCoreOutboxEvent | null> { const key = this.key(value); return this.database.$transaction(tx => this.find(tx, key), OPTIONS); }
  private keys(tenantId: string, limit: number, unresolved: boolean): Promise<PostgresCoreOutboxKey[]> {
    text(tenantId, 191); if (integer(limit, 50) < 1) return fail();
    return this.database.$transaction(async tx => {
      const sql = statements(tx, this.table);
      const rows = unresolved ? await sql.query<PostgresCoreOutboxKey[]>`SELECT "eventId","tenantId","coreId","operationId","kind","itemKey" FROM __CORE_OUTBOX__
        WHERE "tenantId"=${tenantId} AND "coreId"=${this.coreId} AND (("state"='unknown' AND ("leaseUntil" IS NULL OR "leaseUntil"<=clock_timestamp()))
        OR ("state"='dispatching' AND "leaseUntil"<=clock_timestamp())) ORDER BY "createdAt","eventId" LIMIT ${limit}`
        : await sql.query<PostgresCoreOutboxKey[]>`SELECT "eventId","tenantId","coreId","operationId","kind","itemKey" FROM __CORE_OUTBOX__
        WHERE "tenantId"=${tenantId} AND "coreId"=${this.coreId} AND (("state"='pending' AND "nextAttemptAt"<=clock_timestamp())
        OR ("state"='leased' AND "leaseUntil"<=clock_timestamp())) ORDER BY "createdAt","eventId" LIMIT ${limit}`;
      return rows.map(row => this.key(row));
    }, OPTIONS);
  }
  ready(tenantId: string, limit = 20): Promise<PostgresCoreOutboxKey[]> { return this.keys(tenantId, limit, false); }
  unresolved(tenantId: string, limit = 20): Promise<PostgresCoreOutboxKey[]> { return this.keys(tenantId, limit, true); }
  claim(value: PostgresCoreOutboxKey, owner: string, observation = false): Promise<PostgresCoreOutboxEvent | null> {
    const key = this.key(value); text(owner, 128);
    return this.database.$transaction(async tx => {
      await this.find(tx, key, true); const sql = statements(tx, this.table);
      const count = observation ? await sql.execute`UPDATE __CORE_OUTBOX__ SET "state"='unknown',"fencingToken"="fencingToken"+1,"leaseOwner"=${owner},
        "leaseUntil"=clock_timestamp()+${this.leaseMs}*INTERVAL '1 millisecond' WHERE "tenantId"=${key.tenantId} AND "coreId"=${key.coreId}
        AND "eventId"=${key.eventId} AND "operationId"=${key.operationId} AND "kind"=${key.kind} AND "itemKey"=${key.itemKey}
        AND (("state"='unknown' AND ("leaseUntil" IS NULL OR "leaseUntil"<=clock_timestamp())) OR ("state"='dispatching' AND "leaseUntil"<=clock_timestamp()))`
        : await sql.execute`UPDATE __CORE_OUTBOX__ SET "state"='leased',"attempt"="attempt"+1,"fencingToken"="fencingToken"+1,"leaseOwner"=${owner},
        "leaseUntil"=clock_timestamp()+${this.leaseMs}*INTERVAL '1 millisecond',"lastErrorCode"=NULL WHERE "tenantId"=${key.tenantId} AND "coreId"=${key.coreId}
        AND "eventId"=${key.eventId} AND "operationId"=${key.operationId} AND "kind"=${key.kind} AND "itemKey"=${key.itemKey}
        AND (("state"='pending' AND "nextAttemptAt"<=clock_timestamp()) OR ("state"='leased' AND "leaseUntil"<=clock_timestamp()))`;
      return count === 1 ? this.find(tx, key) : null;
    }, OPTIONS);
  }
  startDispatch(event: PostgresCoreOutboxEvent): Promise<PostgresCoreOutboxEvent> { return this.change(event, "dispatching", null); }
  defer(event: PostgresCoreOutboxEvent, code: string): Promise<PostgresCoreOutboxEvent> { return this.change(event, "pending", errorCode(code)); }
  reject(event: PostgresCoreOutboxEvent, code: string): Promise<PostgresCoreOutboxEvent> { return this.change(event, "rejected", errorCode(code)); }
  unknown(event: PostgresCoreOutboxEvent, code: string): Promise<PostgresCoreOutboxEvent> { return this.change(event, "unknown", errorCode(code)); }
  delivered(event: PostgresCoreOutboxEvent, value: PostgresCoreOutboxDeliveryReceipt): Promise<PostgresCoreOutboxEvent> {
    const key = this.key(event), original = this.input({ ...key, payload: event.payload, payloadHash: event.payloadHash, causalityChain: event.causalityChain });
    const receipt = this.deliveryReceipt(original, value);
    const persist = () => this.database.$transaction(async tx => {
      const current = await this.find(tx, key, true); if (!current) return fail("unavailable");
      if (current.payloadHash !== original.payloadHash || JSON.stringify(current.causalityChain) !== JSON.stringify(original.causalityChain)) return fail("conflict");
      if (current.state === "delivered") {
        if (JSON.stringify(current.deliveryReceipt) !== JSON.stringify(receipt)) return fail("conflict");
        return current; // Same immutable receipt: no UPDATE, timestamps or fencing changes.
      }
      if (!["dispatching", "unknown"].includes(current.state)) return fail("fenced");
      // Receipt confirmation is independent of worker ownership. A new reader
      // may have claimed unknown while the old worker receives a committed
      // target acknowledgement. Requiring its old fence/lease would lose proof.
      const sql = statements(tx, this.table), count = await sql.execute`UPDATE __CORE_OUTBOX__ SET "state"='delivered',"leaseOwner"=NULL,"leaseUntil"=NULL,
        "lastErrorCode"=NULL,"deliveredAt"=clock_timestamp(),"deliveryReceipt"=CAST(${JSON.stringify(receipt)} AS JSONB)
        WHERE "tenantId"=${key.tenantId} AND "coreId"=${key.coreId} AND "eventId"=${key.eventId}
        AND "operationId"=${key.operationId} AND "kind"=${key.kind} AND "itemKey"=${key.itemKey}
        AND "payloadHash"=${original.payloadHash} AND "causalityChain"=CAST(${JSON.stringify(original.causalityChain)} AS JSONB)
        AND "state" IN ('dispatching','unknown') AND "deliveryReceipt" IS NULL`;
      if (count !== 1) return fail("fenced");
      const recorded = await this.find(tx, key); if (!recorded) return fail("unavailable"); return recorded;
    }, OPTIONS);
    // An observer may advance the fence after this transaction took its snapshot.
    // Only retry a confirmed rollback, with the same receipt and no target call.
    return persist().catch(error => {
      if (!isSerializationRollback(error)) throw error;
      return persist();
    });
  }
  private change(event: PostgresCoreOutboxEvent, state: Exclude<PostgresCoreOutboxState, "delivered">, code: string | null): Promise<PostgresCoreOutboxEvent> {
    const key = this.key(event); integer(event.fencingToken); text(event.leaseOwner, 128);
    const original = this.input({ ...key, payload: event.payload, payloadHash: event.payloadHash, causalityChain: event.causalityChain });
    if (!(event.state === "leased" && ["pending","dispatching","unknown","rejected"].includes(state)
      || event.state === "dispatching" && ["pending","unknown","rejected"].includes(state)
      || event.state === "unknown" && state === "unknown")) return fail();
    const backoff = Math.min(60000, this.backoffMs * 2 ** Math.min(event.attempt, 16));
    return this.database.$transaction(async tx => {
      const sql = statements(tx, this.table), count = state === "dispatching"
        ? await sql.execute`UPDATE __CORE_OUTBOX__ SET "state"='dispatching' WHERE "tenantId"=${key.tenantId} AND "coreId"=${key.coreId}
          AND "eventId"=${key.eventId} AND "operationId"=${key.operationId} AND "kind"=${key.kind} AND "itemKey"=${key.itemKey} AND "state"='leased'
          AND "payloadHash"=${original.payloadHash} AND "causalityChain"=CAST(${JSON.stringify(original.causalityChain)} AS JSONB)
          AND "fencingToken"=${event.fencingToken} AND "leaseOwner"=${event.leaseOwner} AND "leaseUntil">clock_timestamp()`
        : await sql.execute`UPDATE __CORE_OUTBOX__ SET "state"=${state},"leaseOwner"=NULL,"leaseUntil"=NULL,"lastErrorCode"=${code},
          "nextAttemptAt"=clock_timestamp()+${backoff}*INTERVAL '1 millisecond',"deliveredAt"=NULL,"deliveryReceipt"=NULL
          WHERE "tenantId"=${key.tenantId} AND "coreId"=${key.coreId}
          AND "eventId"=${key.eventId} AND "operationId"=${key.operationId} AND "kind"=${key.kind} AND "itemKey"=${key.itemKey} AND "state"=${event.state}
          AND "payloadHash"=${original.payloadHash} AND "causalityChain"=CAST(${JSON.stringify(original.causalityChain)} AS JSONB)
          AND "fencingToken"=${event.fencingToken} AND "leaseOwner"=${event.leaseOwner} AND "leaseUntil">clock_timestamp()`;
      if (count !== 1) return fail("fenced"); const current = await this.find(tx, key); if (!current) return fail("unavailable"); return current;
    }, OPTIONS);
  }
}
export function createPostgresCoreOutbox<Tx extends CoreHostSqlTransaction>(options: {
  coreId: string; database: PostgresCoreOutboxDatabase<Tx>; kinds: readonly PostgresCoreOutboxKind<Tx>[]; leaseMs?: number; backoffMs?: number;
}): PostgresCoreOutbox<Tx> { return new PostgresCoreOutbox(options.database, options); }
export function createPostgresCoreOutboxDispatcher<Tx extends CoreHostSqlTransaction, Lease>(outbox: PostgresCoreOutbox<Tx>, source: PostgresCoreOutboxDispatcherBridge<Lease>) {
  if (!source || [source.prepare, source.revalidate, source.send, source.readOriginal].some(method => typeof method !== "function")) return fail();
  const bridge = Object.freeze({ prepare: source.prepare.bind(source), revalidate: source.revalidate.bind(source), send: source.send.bind(source), readOriginal: source.readOriginal.bind(source) });
  const uncertain = async (event: PostgresCoreOutboxEvent, code: string): Promise<PostgresCoreOutboxEvent> => {
    try { return await outbox.unknown(event, code); } catch { throw new PostgresCoreOutboxError("unknown"); }
  };
  const recordPreflight = (event: PostgresCoreOutboxEvent, result: PostgresCoreOutboxPreflightFailure) => {
    if (result.state === "pending") return outbox.defer(event, result.code);
    if (result.state === "rejected") return outbox.reject(event, result.code);
    return uncertain(event, result.code);
  };
  return Object.freeze({
    async deliverOnce(key: PostgresCoreOutboxKey, owner: string, signal: AbortSignal): Promise<PostgresCoreOutboxEvent | null> {
      if (signal.aborted) throw new PostgresCoreOutboxError("unavailable"); let event = await outbox.claim(key, owner);
      if (!event) return outbox.read(key); // Original terminal/unknown receipt, no new send.
      try {
        const prepared = await bridge.prepare(structuredClone(event), signal);
        if (prepared.state !== "ready") return recordPreflight(event, prepared);
        const refusal = await bridge.revalidate(structuredClone(event), prepared.lease, signal);
        if (refusal) return recordPreflight(event, refusal);
        if (signal.aborted) return outbox.defer(event, "cancelled_before_dispatch");
        event = await outbox.startDispatch(event); // Commit acknowledged before any send.
        const result = await bridge.send(structuredClone(event), prepared.lease, signal);
        if (result.state === "delivered") return await outbox.delivered(event, result.receipt);
        if (result.state === "not_dispatched") return await outbox.defer(event, result.code);
        if (result.state === "rejected") return await outbox.reject(event, result.code);
        return await uncertain(event, result.code);
      } catch { return uncertain(event, "delivery_unknown"); } // Lost local COMMIT also never sends again.
    },
    async reconcile(key: PostgresCoreOutboxKey, owner: string, signal: AbortSignal): Promise<PostgresCoreOutboxEvent | null> {
      if (signal.aborted) throw new PostgresCoreOutboxError("unavailable"); const event = await outbox.claim(key, owner, true);
      if (!event) return outbox.read(key);
      try {
        const result = await bridge.readOriginal(structuredClone(event), signal);
        return result.state === "recorded" ? await outbox.delivered(event, result.receipt)
          : await uncertain(event, result.state === "not_observed" ? "original_receipt_not_observed" : "original_receipt_unavailable");
      } catch { return uncertain(event, "original_receipt_unknown"); }
    }
  });
}
