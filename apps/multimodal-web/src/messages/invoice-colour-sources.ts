/** 原红蓝票关系只由获权活动分配及原文档行相互印证；不从号码或金额推断。 */
import { z } from "zod";
import { ClientError, type ClientLifetime, type ClientPageData, type ClientPageRequest, type ClientScope } from "@rental-os/platform-client-contracts";
import { INVOICE_CLIENT_ROUTES as routes } from "@rental-os/multimodal-core/client-invoices";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { createCustomerBusinessPorts } from "../client-business";
import { InvoiceMatchedBusiness as Business, InvoiceMatchingReference } from "./invoice-matching";
import { readCustomerInvoiceOrigins } from "./invoice-origins";

const Id = z.string().uuid(), Parties = z.object({ enterpriseId: Id, customerId: Id }), Colour = z.enum(["blue", "red"]);
const Allocation = InvoiceMatchingReference.shape.allocations.element.extend({ id: Id, documentLineId: z.string(), originalAllocationId: Id.nullable() });
const Book = z.object({ id: Id, revision: z.number().int().positive(), documentId: Id, identityNumber: z.string(), colour: Colour, legallyVoided: z.boolean(),
  matching: InvoiceMatchingReference.extend({ allocations: z.array(Allocation) }).optional(),
  lines: z.array(z.object({ lineId: z.string(), originalDocumentId: Id.nullable(), originalLineId: z.string().nullable() })) });
const History = z.object({ redAllocationId: Id, originalAllocationId: Id, bookId: Id, bookRevision: z.number().int().positive(),
  documentId: Id, documentLineId: z.string(), matchId: Id, matchRevision: z.number().int().positive(), matchedAt: z.string().datetime(), chargeId: Id, business: Business });
const HistoryDetail = z.object({ historicalBlueSources: z.array(History).optional() });
const Application = z.object({ id: Id, revision: z.number().int().positive(), colour: Colour, state: z.string(),
  lines: z.array(Allocation.pick({ chargeId: true, business: true, originalAllocationId: true })) });
const Catalogue = z.object({ invoices: z.array(Book), requests: z.array(Application) });
const inFlight = new Set(["submitted", "approved", "issuing", "unknown"]);
type Book = z.infer<typeof Book>;
type BusinessRef = z.infer<typeof Business>;
type Allocation = z.infer<typeof Allocation>;
type History = z.infer<typeof History>;
type Link = { route: typeof routes.book | typeof routes.request; params: z.infer<typeof Parties> & { id: string }; title: string;
  colour: z.infer<typeof Colour>; status?: string; legallyVoided?: boolean; stamp: string; history?: History[] };
const sameBusiness = (left: BusinessRef, right: BusinessRef) => left.kind === right.kind && left.id === right.id;
const invoicePath = ({ enterpriseId, customerId }: z.infer<typeof Parties>) => `/enterprises/${enterpriseId}/customers/${customerId}/invoices`;
const allocationsFor = (book: Book, business: BusinessRef) => book.matching?.allocations.filter(row => sameBusiness(row.business, business)) ?? [];

export async function readCustomerInvoiceColourBasis(http: OrdersClientRequest, request: ClientPageRequest, page: ClientPageData,
  scope: ClientScope, lifetime: ClientLifetime) {
  const parties = Parties.parse(request.params), id = Id.parse(request.params.id), path = `${invoicePath(parties)}/books/${id}`;
  let raw: unknown;
  const origin = await readCustomerInvoiceOrigins({ async request(route, input, life) {
    if (route !== path || input.method !== "get") throw new ClientError("denied");
    raw = await http.request(route, input, life); return raw;
  } }, routes.book, request, page, scope, lifetime);
  lifetime.assertCurrent();
  const book = Book.parse(raw);
  const businesses = book.matching ? origin.sources.flatMap(row => row.kind ? [{ id: row.id, kind: row.kind }] : []) : [];
  const history = (HistoryDetail.parse(raw).historicalBlueSources ?? []).filter(source => {
    if (book.colour !== "red" || source.bookId === book.id || source.documentId === book.documentId) return false;
    const allocation = book.matching?.allocations.find(row => row.id === source.redAllocationId);
    if (!allocation || allocation.originalAllocationId !== source.originalAllocationId || allocation.chargeId !== source.chargeId
      || !sameBusiness(allocation.business, source.business)) return false;
    const lines = book.lines.filter(row => row.lineId === allocation.documentLineId);
    return lines.length === 1 && lines[0].originalDocumentId === source.documentId && lines[0].originalLineId === source.documentLineId;
  });
  if (new Set(history.map(source => source.redAllocationId)).size !== history.length) throw new ClientError("unavailable");
  return { parties: origin.parties, book, businesses, history, stamp: JSON.stringify([origin.proof, book, history]) };
}

const matchesOriginal = (blue: Book, first: Allocation, red: Book, second: Allocation) => {
  if (first.originalAllocationId !== null || second.originalAllocationId !== first.id || first.chargeId !== second.chargeId
    || !sameBusiness(first.business, second.business) || blue.documentId === red.documentId) return false;
  const firstLines = blue.lines.filter(row => row.lineId === first.documentLineId), secondLines = red.lines.filter(row => row.lineId === second.documentLineId);
  return firstLines.length === 1 && secondLines.length === 1 && secondLines[0].originalDocumentId === blue.documentId && secondLines[0].originalLineId === first.documentLineId;
};

async function readHistoricalBlueBook(http: OrdersClientRequest, parties: z.infer<typeof Parties>, id: string, scope: ClientScope, lifetime: ClientLifetime) {
  const path = invoicePath(parties) + "/books/" + id;
  let raw: unknown;
  try {
    const { invoices } = createCustomerBusinessPorts({ async request(route, input, life) {
      if (route !== path || input.method !== "get") throw new ClientError("denied");
      raw = await http.request(route, input, life); return raw;
    } });
    await invoices.book({ params: { ...parties, id }, search: "" }, scope, lifetime);
    lifetime.assertCurrent();
    return Book.parse(raw);
  } catch (error) {
    lifetime.assertCurrent();
    const status = (error as { response?: { status?: number } } | null)?.response?.status;
    if (status === 403 || status === 404 || error instanceof ClientError && ["denied", "unavailable"].includes(error.code)) return;
    throw error;
  }
}

export async function readCustomerInvoiceColourLinks(http: OrdersClientRequest, request: ClientPageRequest, page: ClientPageData,
  choice: { stamp: string; business: BusinessRef }, scope: ClientScope, lifetime: ClientLifetime) {
  const basis = await readCustomerInvoiceColourBasis(http, request, page, scope, lifetime);
  const business = basis.businesses.find(row => sameBusiness(row, choice.business));
  if (basis.stamp !== choice.stamp || !business) throw new ClientError("stale");
  const parties = basis.parties, path = invoicePath(parties), main = basis.book;
  let raw: unknown;
  const { invoices } = createCustomerBusinessPorts({ async request(route, input, life) {
    if (route !== path || input.method !== "get" || input.query?.kind !== business.kind || input.query.id !== business.id) throw new ClientError("denied");
    raw = await http.request(route, input, life); return raw;
  } });
  const report = await invoices.business({ params: { ...parties, businessKind: business.kind, businessId: business.id }, search: "" }, scope, lifetime);
  lifetime.assertCurrent();
  const value = Catalogue.parse(raw), cards = new Map(report.items.map(item => [item.id, item]));
  if (cards.size !== report.items.length) throw new ClientError("unavailable");
  const same = value.invoices.find(book => book.id === main.id);
  if (same && JSON.stringify(same) !== JSON.stringify(main)) throw new ClientError("stale");
  const others = value.invoices.filter(book => book.id !== main.id && book.colour !== main.colour);
  const blue = main.colour === "blue" ? [main] : others, red = main.colour === "red" ? [main] : others;
  const original = new Map<string, { book: Book; allocation: Allocation }>();
  for (const book of blue) for (const allocation of allocationsFor(book, business)) {
    if (original.has(allocation.id)) throw new ClientError("unavailable");
    original.set(allocation.id, { book, allocation });
  }
  const related = new Map<string, Book>(), redProved = new Set<string>(), requestSources = new Map<string, Pick<Allocation, "chargeId" | "business">>();
  if (main.colour === "blue") for (const [id, source] of original) requestSources.set(id, source.allocation);
  for (const book of red) for (const allocation of allocationsFor(book, business)) {
    const source = allocation.originalAllocationId ? original.get(allocation.originalAllocationId) : undefined;
    if (!source || !matchesOriginal(source.book, source.allocation, book, allocation)) continue;
    if (redProved.has(allocation.id)) throw new ClientError("unavailable");
    redProved.add(allocation.id);
    const counterpart = main.colour === "blue" ? book : source.book;
    related.set(counterpart.id, counterpart);
    requestSources.set(source.allocation.id, source.allocation);
  }
  const unresolvedBlue = main.colour === "blue" && red.some(book => {
    const documentLines = new Set(book.lines.filter(line => line.originalDocumentId === main.documentId).map(line => line.lineId));
    if (!book.matching) return documentLines.size > 0;
    return allocationsFor(book, business).some(row => !redProved.has(row.id)
      && (documentLines.has(row.documentLineId) || row.originalAllocationId !== null && original.has(row.originalAllocationId)));
  });
  const link = (route: Link["route"], record: Book | z.infer<typeof Application>): Link[] => {
    const card = cards.get(`${route === routes.book ? "book" : "request"}-${record.id}`), destination = card?.destination;
    if (!card || destination?.routeId !== route || destination.params?.id !== record.id
      || destination.params.enterpriseId !== parties.enterpriseId || destination.params.customerId !== parties.customerId) return [];
    return [{ route, params: { ...parties, id: record.id }, title: card.title, status: card.status, colour: record.colour,
      legallyVoided: "legallyVoided" in record ? record.legallyVoided : undefined, stamp: JSON.stringify(record) }];
  };
  const activeBooks = [...related.values()].flatMap(book => link(routes.book, book));
  const books = new Map(activeBooks.map(item => [item.params.id, item])), direct = new Map<string, Book | undefined>();
  for (const source of basis.history.filter(row => sameBusiness(row.business, business))) {
    // 历史费用可能已不在蓝票的当前业务目录；仍用原客户票据读口复权读取准确账簿。
    const listed = value.invoices.find(book => book.id === source.bookId);
    if (!listed && !direct.has(source.bookId)) direct.set(source.bookId, await readHistoricalBlueBook(http, parties, source.bookId, scope, lifetime));
    const book = listed ?? direct.get(source.bookId);
    if (!book || book.colour !== "blue" || book.id !== source.bookId || book.documentId !== source.documentId || book.revision !== source.bookRevision
      || !book.matching || book.matching.id === source.matchId) continue;
    const stamp = JSON.stringify(book), existing = books.get(book.id);
    if (existing && existing.stamp !== stamp) throw new ClientError("stale");
    books.set(book.id, { ...(existing ?? { route: routes.book, params: { ...parties, id: book.id }, title: book.identityNumber,
      colour: book.colour, legallyVoided: book.legallyVoided, stamp }), history: [...(existing?.history ?? []), source] });
    redProved.add(source.redAllocationId);
    requestSources.set(source.originalAllocationId, source);
  }
  const applications = value.requests.filter(application => application.colour === "red" && inFlight.has(application.state) && application.lines.some(row => {
    const source = row.originalAllocationId ? requestSources.get(row.originalAllocationId) : undefined;
    return source && row.chargeId === source.chargeId && sameBusiness(row.business, source.business);
  })).flatMap(application => link(routes.request, application));
  const unresolvedRed = main.colour === "red" && allocationsFor(main, business).some(row => !redProved.has(row.id));
  return { books: [...books.values()], applications, unresolved: unresolvedBlue || unresolvedRed || activeBooks.length !== related.size };
}

export async function readCustomerInvoiceColourTarget(http: OrdersClientRequest, request: ClientPageRequest, page: ClientPageData,
  choice: { stamp: string; business: BusinessRef }, selected: Link, scope: ClientScope, lifetime: ClientLifetime) {
  const current = await readCustomerInvoiceColourLinks(http, request, page, choice, scope, lifetime);
  const target = [...current.books, ...current.applications].find(item => item.route === selected.route && item.params.id === selected.params.id
    && item.params.enterpriseId === selected.params.enterpriseId && item.params.customerId === selected.params.customerId && item.stamp === selected.stamp);
  if (!target) throw new ClientError("stale");
  const isBook = target.route === routes.book, path = `${invoicePath(target.params)}/${isBook ? "books" : "requests"}/${target.params.id}`;
  let raw: unknown;
  const { invoices } = createCustomerBusinessPorts({ async request(route, input, life) {
    if (route !== path || input.method !== "get") throw new ClientError("denied");
    raw = await http.request(route, input, life); return raw;
  } });
  await (isBook ? invoices.book : invoices.request)({ params: target.params, search: "" }, scope, lifetime);
  lifetime.assertCurrent();
  if (JSON.stringify((isBook ? Book : Application).parse(raw)) !== target.stamp) throw new ClientError("stale");
  return { routeId: target.route, params: target.params };
}
