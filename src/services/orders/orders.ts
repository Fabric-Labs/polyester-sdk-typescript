import * as ProtoRead from "../../gen/orders/v1/orders_read_pb.js";
import * as ProtoWrite from "../../gen/orders/v1/orders_pb.js";
import { Code, ConnectError, createClient, type Client } from "@connectrpc/connect";
import type * as v from "valibot";
import { parse } from "../../shared/validation.js";
import {
    type SubaccountResolver,
    readyAccountCall,
    resolveAccountScopedInput,
} from "../subaccount-resolver.js";
import { removeUndefined } from "../../utils/remove-undefined.js";
import {
    toConnectCallOptions,
    type PolyesterMutationOptions,
    type PolyesterRequestOptions,
} from "../../shared/request-options.js";
import type { PolyesterRealtime } from "../../realtime/types.js";
import {
    connectReadyGated,
    connectReadyGatedProtoChannel,
} from "../../realtime/ready-gated-subscription.js";
import type { PrivateOrdersEvent } from "../../realtime/private-orders.js";
import {
    formatPublicId,
    formatPublicIdOrEmpty,
    requireCanonicalPublicId,
} from "../../utils/public-id.js";
import type { BaseSubscribeInput } from "../../shared/types.js";
import {
    createCatalogRefreshQueue,
    hasKnownSymbol,
    type SdkScales,
} from "../../shared/decimal-surface.js";
import { deliverBatch } from "../../shared/subscription-errors.js";
import { toPolyesterError } from "../../shared/connect-error-mapping.js";
import { hasConnectErrorDetail, loadErrorDetailDecoders } from "../../shared/error-detail.js";
import { InternalServerError, PolyesterError } from "../../shared/errors.js";
import { createMutationRequestId } from "../../shared/request-id.js";
import type { AuthApiTransports } from "../../shared/transports.js";
import { formatConnectError, isResourceNotFoundError } from "../../utils/errors.js";
import {
    OpenOrdersInputSchema,
    OrderHistoryInputSchema,
    type NewOrderInput,
    createNewOrderInputSchema,
    CancelOrderInputSchema,
    CancelOrderResultSchema,
    type CancelOrderResult,
    CancelAllOrdersInputSchema,
    CancelAllOrdersResponseSchema,
    type CancelAllOrdersResponse,
    type Order,
    GetOrderDetailsInputSchema,
    createCreateOrderResultSchema,
    createPreviewOrderResultSchema,
    type PreviewOrderResult,
    type ModifyOrderInput,
    assertKnownModifyOrderInputKeys,
    createModifyOrderInputSchema,
    ModifyOrderResultSchema,
    type CreateOrderResult,
    type ModifyOrderResult,
    type OrderDetails,
    formatOrder,
    createOrderDetailsSchema,
    CancelAllAfterInputSchema,
    CancelAllAfterResultSchema,
    type CancelAllAfterInput,
    type CancelAllAfterResult,
    BatchCancelOrdersInputSchema,
    BatchCancelOrdersResultSchema,
    type BatchCancelOrdersInput,
    type BatchCancelOrdersResult,
    createBatchCreateOrdersResultSchema,
    type BatchCreateOrdersInput,
    type BatchCreateOrdersResult,
    BatchReplaceOrdersResultSchema,
    type BatchReplaceOrdersInput,
    type BatchReplaceOrdersResult,
    GetBatchReplaceStatusInputSchema,
    GetBatchReplaceStatusResultSchema,
    type GetBatchReplaceStatusInput,
    type GetBatchReplaceStatusResult,
    GetModifyOrderResultInputSchema,
    GetModifyOrderResultSchema,
    type GetModifyOrderResult,
    type GetModifyOrderResultInput,
    assertKnownBatchReplaceOrderItemInputKeys,
    createBatchCreateOrdersInputSchema,
    createBatchReplaceOrdersInputSchema,
} from "./orders.schemas.js";
import {
    CancelOrderListInputSchema,
    CancelOrderListResultSchema,
    CreateOrderListResultSchema,
    GetOrderListInputSchema,
    ListOrderListsInputSchema,
    createCreateOrderListInputSchema,
    formatOrderList,
    type CancelOrderListInput,
    type CancelOrderListResult,
    type CreateOrderListInput,
    type CreateOrderListResult,
    type GetOrderListInput,
    type ListOrderListsInput,
    type OrderList,
    type OrderListsPage,
} from "./orders-list.schemas.js";

const MISCLASSIFIED_ORDER_NOT_FOUND_MESSAGE = "order not found";

function connectErrorOf(error: unknown): ConnectError | undefined {
    if (error instanceof ConnectError) return error;
    return error instanceof PolyesterError && error.cause instanceof ConnectError
        ? error.cause
        : undefined;
}

function isLegacyUnknownOrderNotFound(error: unknown, mapped: unknown): boolean {
    if (!(mapped instanceof InternalServerError) || mapped.detail) return false;
    const cause = connectErrorOf(error);
    if (cause && cause.code !== Code.Unknown) return false;
    return formatConnectError(error, "").toLowerCase() === MISCLASSIFIED_ORDER_NOT_FOUND_MESSAGE;
}

function isOrderNotFoundError(error: unknown): boolean {
    const mapped = toPolyesterError(error);
    return (
        isResourceNotFoundError(error) ||
        (mapped instanceof PolyesterError &&
            mapped.detail?.service === "orders" &&
            mapped.detail.code === "NOT_FOUND") ||
        isLegacyUnknownOrderNotFound(error, mapped)
    );
}

export interface SubscribeOrderListsInput extends BaseSubscribeInput<OrderList> {
    /** `acc_`-prefixed root account or subaccount ID. */
    accountId: string;
}

export interface SubscribeOrdersInput extends BaseSubscribeInput<Order> {
    /** The account's canonical `acc_`-prefixed public ID, the root account's or a sub-account's. */
    accountId: string;
    /**
     * The account's full live view: open orders, orders not yet on the book, and
     * recently ended orders. Sent when the subscription starts and whenever the
     * server replaces its state; replace local order state with it. When omitted,
     * each snapshot order goes to `onEvent` instead.
     */
    onSnapshot?: (orders: Order[]) => void;
    /**
     * Orders that left the live view and remain only in history. Not cancellations.
     * Without `onSnapshot`, also the orders a resync snapshot no longer contains.
     */
    onRemoved?: (orderIds: string[]) => void;
    /**
     * `true` while the account's live view is behind; `false` once it caught up.
     * `orderIds`, when set, names the only orders whose rows show an earlier state;
     * the rest of the view is current. A later call replaces the earlier one. Staleness
     * carries over a reconnect until the stream shows the view current again.
     */
    onStale?: (stale: boolean, orderIds?: string[]) => void;
    /**
     * The stream reflects every order change acknowledged before it subscribed, including
     * every order read made before then. Wait for it before relying on the stream. Called
     * again after each resubscribe or reconnect.
     */
    onReady?: () => void;
}

function formatReturnedBatchRequestId(id: bigint): string {
    try {
        return id > 0n ? formatPublicId("batchRequest", id) : String(id);
    } catch {
        return String(id);
    }
}

function assertBatchResultCount(operation: string, requested: number, returned: number): void {
    if (requested !== returned) {
        throw new Error(
            `${operation} returned ${returned} results for ${requested} requested items.`,
        );
    }
}

/**
 * Manages account-scoped spot orders across read, write, and realtime order update surfaces.
 */
export class OrdersService {
    #readClient: Client<typeof ProtoRead.OrdersReadService>;
    #writeClient: Client<typeof ProtoWrite.OrdersService>;
    #realtime: PolyesterRealtime;
    #resolver?: SubaccountResolver;
    #scales: SdkScales;
    #orderDetailsSchema: ReturnType<typeof createOrderDetailsSchema>;
    #newOrderInputSchema: ReturnType<typeof createNewOrderInputSchema>;
    #modifyOrderInputSchema: ReturnType<typeof createModifyOrderInputSchema>;
    #batchCreateOrdersInputSchema: ReturnType<typeof createBatchCreateOrdersInputSchema>;

    constructor(
        transports: AuthApiTransports,
        realtime: PolyesterRealtime,
        resolver: SubaccountResolver | undefined,
        scales: SdkScales,
    ) {
        this.#readClient = createClient(ProtoRead.OrdersReadService, transports.authApi);
        this.#writeClient = createClient(ProtoWrite.OrdersService, transports.authApi);
        this.#realtime = realtime;
        this.#resolver = resolver;
        this.#scales = scales;
        this.#orderDetailsSchema = createOrderDetailsSchema(scales);
        this.#newOrderInputSchema = createNewOrderInputSchema(scales);
        this.#modifyOrderInputSchema = createModifyOrderInputSchema(scales);
        this.#batchCreateOrdersInputSchema = createBatchCreateOrdersInputSchema(scales);
    }

    /**
     * Returns open orders for the resolved root account or subaccount, with optional symbol IDs, trigger ID, lineage ID, side, pagination, and attached-risk inclusion filters. Results are paginated with a server-determined page size: a single call is not the full set of open orders — keep calling with the returned nextPageToken until it is empty. While the current state of an order in scope is briefly unavailable, it throws ServiceUnavailableError (a retryable TransientError) rather than omit the order: retry the same request.
     */
    async listOpen(
        input: v.InferInput<typeof OpenOrdersInputSchema> = {},
        options?: PolyesterRequestOptions,
    ): Promise<{ orders: Order[]; nextPageToken: string }> {
        const { resolved, callOptions, read } = await readyAccountCall(
            this.#scales,
            input,
            this.#resolver,
            options,
        );
        const validatedInput = parse(OpenOrdersInputSchema, resolved);
        const res = await this.#readClient.getOpenOrders(
            removeUndefined(validatedInput),
            callOptions,
        );
        return {
            orders: await read(() => res.orders.map((order) => formatOrder(this.#scales, order))),
            nextPageToken: res.nextPageToken,
        };
    }

    /**
     * Returns historical orders for the resolved account scope, the order that ended last first (`terminalTsNs`), supporting symbol IDs, trigger ID, lineage ID, side, status, terminal-time range (`startTsNs`/`endTsNs` filter `terminalTsNs`), pagination, and attached-risk filters. A page may hold fewer orders than requested, or none: keep calling with the returned nextPageToken until it is empty. While the current state of an order on the page is briefly unavailable, it throws ServiceUnavailableError (a retryable TransientError) rather than return a stale state: retry the same request.
     * An order that ended without a fill is kept for at least 90 days and can be gone after that. An order that ends while you page appears only when the first page is read again.
     */
    async listHistory(
        input: v.InferInput<typeof OrderHistoryInputSchema> = {},
        options?: PolyesterRequestOptions,
    ): Promise<{ orders: Order[]; nextPageToken: string }> {
        const { resolved, callOptions, read } = await readyAccountCall(
            this.#scales,
            input,
            this.#resolver,
            options,
        );
        const validatedInput = parse(OrderHistoryInputSchema, resolved);
        const res = await this.#readClient.getOrderHistory(
            removeUndefined(validatedInput),
            callOptions,
        );
        return {
            orders: await read(() => res.orders.map((order) => formatOrder(this.#scales, order))),
            nextPageToken: res.nextPageToken,
        };
    }

    /**
     * Evaluates one complete order intent against current market, policy, risk, and balance state without creating an order, reserving funds, or claiming its client order ID.
     * A post-only limit is checked against a recent best opposite price, at a pegged order's set price rather than its cap; the check is skipped without a recent price, so `create()` may still reject with `POST_ONLY_CROSS`.
     * `rejection` carries the reasons of the account and the market. A malformed order, for example on an unknown pair, throws as it does in `create()`.
     */
    async preview(
        input: NewOrderInput,
        options?: PolyesterRequestOptions,
    ): Promise<PreviewOrderResult> {
        const { resolved, callOptions } = await readyAccountCall(
            this.#scales,
            input,
            this.#resolver,
            options,
        );
        const request = parse(this.#newOrderInputSchema, resolved);
        const response = await this.#writeClient.previewOrder(
            removeUndefined(request),
            callOptions,
        );
        return parse(
            createPreviewOrderResultSchema(this.#scales, request.order.symbolId),
            response,
        );
    }

    /**
     * Places a spot order with an explicit market-IOC, limit-GTC, limit-GTD, limit-IOC, or limit-FOK execution policy and optional attached risk controls. Size it by `qty`, a BUY IOC by `maxQuoteDebit`, or a SELL IOC by `quoteProceeds`, the quote it stops at before fees. A GTC or GTD limit can show only `execution.displayQty` at a time (iceberg), and `peg` takes a limit price from the best bid or ask at entry, capped or floored by `execution.price`. clientOrderId is an account-scoped correlation, lookup, and cancellation identifier. An order reserves its clientOrderId while open and for 90 seconds after it ends. Reuse while reserved returns CONFLICT_DUPLICATE_CLIENT_ORDER_ID, including after completion; it does not replay the earlier result. After an ambiguous timeout, call `getDetails({ clientOrderId })`. An immediate lookup miss does not prove admission failed. Without clientOrderId, the outcome may remain unknown.
     *
     * A clientOrderId whose request made no order (a refused create, or a modify that ended the order at its filled quantity) is free once that request and every cancel sent by the ID have answered: a cancel still on its way can cancel the new order. If a cancel's answer never came, or was `ORDER_CANCEL_OUTCOME_UNKNOWN`, use another ID.
     */
    async create(
        input: NewOrderInput,
        options?: PolyesterMutationOptions,
    ): Promise<CreateOrderResult> {
        const { resolved, callOptions } = await readyAccountCall(
            this.#scales,
            input,
            this.#resolver,
            options,
        );
        const validatedInput = parse(this.#newOrderInputSchema, resolved);
        const requestPayload = removeUndefined(validatedInput);
        const res = await this.#writeClient.createOrder(requestPayload, callOptions);
        return parse(
            createCreateOrderResultSchema(this.#scales, validatedInput.order.symbolId),
            res,
        );
    }

    /**
     * Places 1–20 spot orders in one best-effort request. Results preserve item order and report admission as accepted or rejected; accepted orders still require lifecycle reconciliation. requestId is the idempotency boundary for the ordered batch and is generated when omitted; supply and reuse it when an ambiguous batch may be retried. Reusing the account-scoped requestId with the same payload within 90 seconds of the first attempt returns each decided item's original result and result time and retries items still unresolved, never admitting an item twice; a different payload during that window returns CONFLICT_IDEMPOTENCY_KEY_REUSE. A batch in which no item counted against the rate limit (every item was rate limited, or rejected before reaching admission) keeps no result, so a repeat of it is evaluated as a new request. After 90 seconds the ID is free and a repeat can place its orders again (except an item whose clientOrderId is still in use, refused with CONFLICT_DUPLICATE_CLIENT_ORDER_ID), so read the items back instead of repeating an older batch. Per-item clientOrderId values are optional correlation identifiers and must be unique when supplied.
     *
     * A batch refused as a whole, for example with `PAIR_BACKLOGGED`, throws {@link OutcomeUnknownError}: it may already have placed some of its orders. Within 90 seconds of the first attempt, resend the same items under the same requestId; after that, read the orders back first. A new requestId can place them twice.
     */
    async batchCreate(
        input: BatchCreateOrdersInput,
        options?: PolyesterMutationOptions,
    ): Promise<BatchCreateOrdersResult> {
        const { resolved: scoped, callOptions } = await readyAccountCall(
            this.#scales,
            input,
            this.#resolver,
            options,
        );
        const resolved = {
            ...scoped,
            requestId: input.requestId ?? createMutationRequestId(),
        };
        const request = parse(this.#batchCreateOrdersInputSchema, resolved);
        const response = await this.#writeClient.batchCreateOrders(
            removeUndefined(request),
            callOptions,
        );
        const result = parse(
            createBatchCreateOrdersResultSchema(
                this.#scales,
                request.items.map((item) => item.symbolId),
            ),
            response,
        );
        assertBatchResultCount("batchCreate", input.items.length, result.results.length);
        return result;
    }

    /**
     * Requests cancellation of one order in the resolved account scope by order id or client order id, with optional symbol routing. The response acknowledges the cancellation request, not the order's final lifecycle state; reconcile through order reads or realtime before releasing local state. A missing target remains a {@link ResourceNotFoundError}; callers performing desired-state cleanup may treat that error as success when the order could already have filled or left the book.
     */
    async cancel(
        input: v.InferInput<typeof CancelOrderInputSchema>,
        options?: PolyesterMutationOptions,
    ): Promise<CancelOrderResult> {
        const resolved = resolveAccountScopedInput(input, this.#resolver);

        const validated = parse(CancelOrderInputSchema, resolved);

        const res = await this.#writeClient.cancelOrder(
            {
                key: validated.key,
                symbolId: validated.symbolId,
                subaccountId: validated.subaccountId,
                dryRun: validated.dryRun,
            },
            toConnectCallOptions(options),
        );
        return parse(CancelOrderResultSchema, res);
    }

    /**
     * Cancels 1–50 explicit orders in one best-effort request. Results preserve item order and acknowledge cancellation admission rather than final order state. Supply a stable requestId when an ambiguous batch may be retried. Retry with the same items and requestId within 90 seconds of the first attempt; after that the ID is free and a repeat is a new request, evaluated against the orders as they are then.
     *
     * A batch refused as a whole, for example with `PAIR_BACKLOGGED`, throws {@link OutcomeUnknownError}: it may already have canceled some of its orders. Resend it the same way.
     */
    async batchCancel(
        input: BatchCancelOrdersInput,
        options?: PolyesterMutationOptions,
    ): Promise<BatchCancelOrdersResult> {
        const resolved = {
            ...resolveAccountScopedInput(input, this.#resolver),
            requestId: input.requestId ?? createMutationRequestId(),
        };
        const request = parse(BatchCancelOrdersInputSchema, resolved);
        const response = await this.#writeClient.batchCancelOrders(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        const result = parse(BatchCancelOrdersResultSchema, response);
        assertBatchResultCount("batchCancel", input.items.length, result.results.length);
        return result;
    }

    /**
     * Applies a price, quantity, or attached-risk patch to one open order, with an optional
     * `newClientOrderId` for the successor order if the order is replaced (`newClientOrderId` is
     * not a patch on its own). The symbol ID routes policy checks and quantity scaling. A requestId
     * is generated when omitted; provide a stable value when retrying the same logical
     * modification. An order funded by borrowing is refused with `CREDIT_ORDER_NOT_MODIFIABLE`,
     * unchanged: cancel it and place another.
     *
     * A refusal with `ORDER_MODIFY_IN_PROGRESS` or `ORDER_PLACEMENT_PENDING` changed nothing and
     * throws a retryable {@link ServiceUnavailableError}: retry shortly with the same requestId.
     */
    async modify(
        input: ModifyOrderInput,
        options?: PolyesterMutationOptions,
    ): Promise<ModifyOrderResult> {
        const { resolved: scoped, callOptions } = await readyAccountCall(
            this.#scales,
            input,
            this.#resolver,
            options,
        );
        const resolved = {
            ...scoped,
            requestId: input.requestId ?? createMutationRequestId(),
        };
        assertKnownModifyOrderInputKeys(resolved);
        const validated = parse(this.#modifyOrderInputSchema, resolved);
        const res = await this.#writeClient.modifyOrder(removeUndefined(validated), callOptions);
        return parse(ModifyOrderResultSchema, res);
    }

    /**
     * Reads where one `modify` stands and its final recorded outcome by the `requestId` it was
     * sent with, retained for 5 minutes after its answer (including after
     * `ORDER_MODIFY_OUTCOME_UNKNOWN`). Identical `modify` retries only replay during the first 90
     * seconds of that window: after 90 seconds, a reused `requestId` can execute a new
     * modification, while a reuse rejected before acceptance leaves no result so this read still
     * returns the earlier answer (compare `result.tsNs` with when the modification was sent). Retry
     * `ServiceUnavailableError` with the same request; `ResourceNotFoundError` means no
     * modification is in flight or retained, never that it was rejected: reconcile the order
     * itself after the window.
     */
    async getModifyOrderResult(
        input: GetModifyOrderResultInput,
        options?: PolyesterRequestOptions,
    ): Promise<GetModifyOrderResult> {
        const resolved = resolveAccountScopedInput(input, this.#resolver);
        const request = parse(GetModifyOrderResultInputSchema, resolved);
        const response = await this.#readClient.getModifyOrderResult(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        if (response.requestId !== request.requestId) {
            throw new InternalServerError(
                `getModifyOrderResult returned requestId "${response.requestId}" for requested "${request.requestId}".`,
            );
        }
        return parse(GetModifyOrderResultSchema, response);
    }

    /**
     * Replaces 1–50 same-symbol orders and returns an index-stable durable admission receipt. Reuse requestId only when retrying the same logical batch; use the returned batchRequestId for later status reads. An AMENDED actionTaken amends the order in place under oldOrderId with no successor, keeping its queue priority (or ends at its filled quantity when the new total quantity is at or below what has already filled); keep tracking oldOrderId.
     *
     * An item refused for its value (a price off the pair's tick size, or an invalid attached-risk price, distance or slippage) is rejected alone in `results`, with its `code` and an `error` whose violations name the item's fields under its index (for example `items[1].new_price_ticks`, where the index is the result's `itemIndex`); the other items are processed. Resend only the corrected rejected items under a fresh `requestId`. An order funded by borrowing is refused with `CREDIT_ORDER_NOT_MODIFIABLE`, unchanged: cancel it and place another. A malformed batch still throws as a whole.
     *
     * The receipt answers admission, before each admitted item's change completes. Until then, the next change of the same order is rejected with the retryable item `code` `ORDER_MODIFY_IN_PROGRESS`, or `ORDER_PLACEMENT_PENDING` when it names the returned `replacementOrderId`. Resend only those items, in a new batch under a fresh `requestId`, after a short jittered backoff (for example 50 ms doubling to 1 s). A batch that admitted at least one item replays its admission result under its `requestId` for 90 seconds from acceptance, whereas a batch in which every item was rejected retains no result and a repeat (or another payload under the same key) is evaluated as a new request; admitted items must never be resent, and a batch whose outcome you did not receive is reconciled under its own `requestId`, never resent under a new one.
     *
     * An admitted item can still be refused when it applies, and one not applied 2 seconds after
     * admission is refused with `MODIFY_APPLY_EXPIRED`. Either way it changed nothing. For 90
     * seconds from batch acceptance, `getDetails` of a refused replacement's `replacementOrderId`
     * (or its new `clientOrderId`, if one was named) reads `rejected` with `symbolId` 0 and
     * `"0"` placeholder terms. Take its terms from the batch sent.
     *
     * A fill can bring an admitted item's order to the new total quantity before the item applies.
     * The order then ends `canceled` with `qty_at_or_below_filled` and no replacement, although a
     * retry of the batch still answers `replaced`. `getBatchReplaceStatus` has the final outcome.
     */
    async batchReplace(
        input: BatchReplaceOrdersInput,
        options?: PolyesterMutationOptions,
    ): Promise<BatchReplaceOrdersResult> {
        for (const item of input.items) {
            assertKnownBatchReplaceOrderItemInputKeys(item);
        }
        const { resolved: scoped, callOptions } = await readyAccountCall(
            this.#scales,
            input,
            this.#resolver,
            options,
        );
        const resolved = {
            ...scoped,
            requestId: input.requestId ?? createMutationRequestId(),
        };
        const request = parse(createBatchReplaceOrdersInputSchema(this.#scales), resolved);
        const response = await this.#writeClient.batchReplaceOrders(
            removeUndefined(request),
            callOptions,
        );
        const result = parse(BatchReplaceOrdersResultSchema, response);
        assertBatchResultCount("batchReplace", input.items.length, result.results.length);
        return result;
    }

    /**
     * Reads the admission and each item's current execution phase for an accepted batch
     * replacement. Status is retained for 90 seconds from acceptance and is readable as soon as
     * `batchReplace` returns. A `ServiceUnavailableError` means the status is not established
     * yet: retry the same request within the window. A `ResourceNotFoundError` means no batch is
     * retained under this ID (none was accepted, the batch admitted no item, or the window ended),
     * never that the replacement was rejected: reconcile the individual orders and never resubmit
     * an accepted batch. An
     * item's `updatedTsNs` can be a later recovery time, so do not use it to identify a refusal.
     * For AMENDED items, the order is amended in place under oldOrderId (or ends at its filled
     * quantity when the new total quantity is at or below what has already filled); orderStatus
     * describes oldOrderId and replacementOrderId is undefined. An item admitted as REPLACED reads
     * AMENDED when a fill brought its order to that total first: no replacement exists.
     */
    async getBatchReplaceStatus(
        input: GetBatchReplaceStatusInput,
        options?: PolyesterRequestOptions,
    ): Promise<GetBatchReplaceStatusResult> {
        const resolved = resolveAccountScopedInput(input, this.#resolver);
        const request = parse(GetBatchReplaceStatusInputSchema, resolved);
        const response = await this.#readClient.getBatchReplaceStatus(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        if (response.batchRequestId !== request.batchRequestId) {
            throw new InternalServerError(
                `getBatchReplaceStatus returned batchRequestId ${formatReturnedBatchRequestId(response.batchRequestId)} for requested ${formatPublicId("batchRequest", request.batchRequestId)}.`,
            );
        }
        return parse(GetBatchReplaceStatusResultSchema, response);
    }

    /**
     * Cancels all matching open orders for the resolved account scope, optionally narrowed by up to 100 symbol IDs and side, with dry-run preview. A requestId is generated when omitted; reuse it with the same criteria for retries. Completed results are retained for at least two minutes; use a fresh key for each new cancellation.
     * `canceledOrders` lists up to 200 of the orders whose cancellation was requested, oldest first; `truncated` is true when `totalCanceled` counts more. Read each order's final state from `orders.subscribe` or the order reads.
     * A retry with the same requestId and criteria returns the original counts with `listingStatus: "not_retained_read_open_orders"` and an empty `canceledOrders`, which does not mean nothing was canceled; read open orders instead.
     */
    async cancelAll(
        input: v.InferInput<typeof CancelAllOrdersInputSchema>,
        options?: PolyesterMutationOptions,
    ): Promise<CancelAllOrdersResponse> {
        const resolved = {
            ...resolveAccountScopedInput(input, this.#resolver),
            requestId: input.requestId ?? createMutationRequestId(),
        };
        const validated = parse(CancelAllOrdersInputSchema, resolved);
        const res = await this.#writeClient.cancelAllOrders(
            removeUndefined(validated),
            toConnectCallOptions(options),
        );
        return parse(CancelAllOrdersResponseSchema, res);
    }

    /**
     * Arms, refreshes, or disables the caller's own dead-man switch on the account, optionally scoped by symbol ID and side. timeoutSec 0 disables it; 10–120 arms it. An armed switch returns its recorded `effectiveScope`. Generate a new requestId for each deliberate heartbeat, but reuse the same ID when retrying one ambiguous heartbeat.
     * Each API key has its own switch, at most eight keys per account, and signed-in sessions share one: a call never changes or disables another key's switch. A switch that fires cancels the account's orders in its scope, whoever placed them.
     */
    async cancelAllAfter(
        input: CancelAllAfterInput,
        options?: PolyesterMutationOptions,
    ): Promise<CancelAllAfterResult> {
        const resolved = {
            ...resolveAccountScopedInput(input, this.#resolver),
            requestId: input.requestId ?? createMutationRequestId(),
        };
        const request = parse(CancelAllAfterInputSchema, resolved);
        const response = await this.#writeClient.cancelAllAfter(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        return parse(CancelAllAfterResultSchema, response);
    }

    /**
     * Links a working GTC limit to a pending member on one pair: `working` is placed and funded
     * now, and the pending member, a GTC limit (`pendingOrder`) or a take-profit and stop-loss OCO
     * (`pendingOco`, an OTOCO), is submitted, and funded, only once `working` has fully executed
     * and settled. A refused
     * activation leaves the working trade intact. Members cannot be modified; cancel the list
     * and create a new one. `clientListId` is the idempotency key and is generated when omitted:
     * pass your own and resend identical terms to recover the original receipt after an
     * ambiguous outcome. Read each member's fills with `getDetails`.
     */
    async createOrderList(
        input: CreateOrderListInput,
        options?: PolyesterMutationOptions,
    ): Promise<CreateOrderListResult> {
        const { resolved, callOptions } = await readyAccountCall(
            this.#scales,
            input,
            this.#resolver,
            options,
        );
        const request = parse(createCreateOrderListInputSchema(this.#scales), resolved);
        const response = await this.#writeClient.createOrderList(request, callOptions);
        return parse(CreateOrderListResultSchema, response);
    }

    /**
     * Stops a list's pending activation and requests cancellation of its live member. Executions
     * already committed can still settle. Repeating it returns the list's current state.
     */
    async cancelOrderList(
        input: CancelOrderListInput,
        options?: PolyesterMutationOptions,
    ): Promise<CancelOrderListResult> {
        const resolved = resolveAccountScopedInput(input, this.#resolver);
        const request = parse(CancelOrderListInputSchema, resolved);
        const response = await this.#writeClient.cancelOrderList(
            request,
            toConnectCallOptions(options),
        );
        return parse(CancelOrderListResultSchema, response);
    }

    /**
     * Reads one order list by `orderListId`, readable after it ends, or the latest list created
     * under a `clientListId`; null when no list matches. While history catches up after a list
     * ends it throws a retryable `ServiceUnavailableError`: retry the same request.
     */
    async getOrderList(
        input: GetOrderListInput,
        options?: PolyesterRequestOptions,
    ): Promise<OrderList | null> {
        const { resolved, callOptions, read } = await readyAccountCall(
            this.#scales,
            input,
            this.#resolver,
            options,
        );
        const request = parse(GetOrderListInputSchema, resolved);
        let response: ProtoRead.GetOrderListResponse;
        try {
            response = await this.#readClient.getOrderList(request, callOptions);
        } catch (error) {
            // Injected transports skip SDK error mapping, so load the detail decoder here.
            await loadErrorDetailDecoders(error);
            if (isOrderNotFoundError(error)) return null;
            throw error;
        }
        const list = response.orderList;
        return list ? read(() => formatOrderList(this.#scales, list)) : null;
    }

    /**
     * Lists the account's order lists, newest creation first, through its whole history. A page
     * may hold fewer lists than `limit`, or none, and still have a `nextPageToken`: keep calling
     * with it and unchanged filters until it is empty. `startTime` bounds the range to at most 31
     * days. Retry a `ServiceUnavailableError` with the same request.
     */
    async listOrderLists(
        input: ListOrderListsInput = {},
        options?: PolyesterRequestOptions,
    ): Promise<OrderListsPage> {
        const { resolved, callOptions, read } = await readyAccountCall(
            this.#scales,
            input,
            this.#resolver,
            options,
        );
        const request = parse(ListOrderListsInputSchema, resolved);
        const response = await this.#readClient.listOrderLists(request, callOptions);
        return {
            orderLists: await read(() =>
                response.orderLists.map((list) => formatOrderList(this.#scales, list)),
            ),
            nextPageToken: response.nextPageToken,
        };
    }

    /**
     * Streams the account's order list revisions from `private:spot:order-lists:{accountId}:proto`,
     * each as the `OrderList` that `getOrderList` returns. Keep the copy of each `orderListId`
     * with the highest `revision` and ignore any other: a reconnect can repeat an earlier one.
     * Read the list again with `getOrderList` after a gap in its revisions, and read the lists
     * you hold again after a reconnect (`onOpen` after `onClose`).
     */
    subscribeOrderLists(input: SubscribeOrderListsInput): () => void {
        const { id: accountId } = requireCanonicalPublicId("account", input.accountId, "accountId");
        const channel = `private:spot:order-lists:${accountId}:proto`;
        const scales = this.#scales;
        let open = true;
        // A list naming a pair missing from the catalog waits for it to refresh.
        const queue = createCatalogRefreshQueue(scales, channel, input.onError, () => open);
        const stop = connectReadyGatedProtoChannel(this.#realtime, {
            channel,
            schema: ProtoRead.OrderListSchema,
            ready: () => scales.ready(),
            onPublication: (list) =>
                queue(!hasKnownSymbol(scales, list.symbolId), () =>
                    input.onEvent(formatOrderList(scales, list)),
                ),
            onConnected: () => queue(false, () => input.onOpen?.(), "subscribed_handler"),
            onDisconnected: () => queue(false, () => input.onClose?.(), "unsubscribed_handler"),
            onDropped: () => {
                open = false;
            },
            onError: input.onError,
        });
        return () => {
            open = false;
            stop();
        };
    }

    /**
     * Fetches one physical order and a bounded page of lineage executions through its generation.
     * Pass nextPageToken as pageToken with the same orderId to continue; deduplicate transfers by (txId, accountCode, isDebit).
     * Set includeExecutionHistory to false for state-only polling, omitting limit and pageToken.
     * Execution pages are eventually consistent and need not reconcile with cumulative order quantities.
     * `executionsComplete` is true once the trades across every page add up to the filled quantity; while false, read again for the rest.
     * Returns null only when no order matches the lookup key in a subaccount you can read. One you
     * cannot read, or that does not exist, throws ResourceNotFoundError instead, which says nothing
     * about the order. Right after an accepted create the order may not be readable yet, and the
     * call throws ServiceUnavailableError (a retryable TransientError) instead: retry with the same orderId or clientOrderId after a short delay.
     * That error does not mean the order is missing, so never place the order again because of it.
     * The SDK makes one request and does not retry on its own.
     */
    async getDetails(
        input: v.InferInput<typeof GetOrderDetailsInputSchema>,
        options?: PolyesterRequestOptions,
    ): Promise<OrderDetails | null> {
        const { resolved, callOptions, read } = await readyAccountCall(
            this.#scales,
            input,
            this.#resolver,
            options,
        );
        const validatedInput = parse(GetOrderDetailsInputSchema, resolved);
        let res: ProtoRead.GetOrderResponse;
        try {
            res = await this.#readClient.getOrder(removeUndefined(validatedInput), callOptions);
        } catch (error) {
            // Injected transports skip SDK error mapping, so load the detail decoder here.
            await loadErrorDetailDecoders(error);
            // A missing order carries no detail; with one, it is the subaccount that was not found.
            const cause = connectErrorOf(error);
            if (isOrderNotFoundError(error) && !(cause && hasConnectErrorDetail(cause))) {
                return null;
            }
            throw error;
        }
        if (!res.order) return null;
        return read(() => parse(this.#orderDetailsSchema, res));
    }

    /**
     * Streams an account's orders over the private WebSocket until the returned unsubscribe
     * function is called. Each changed order arrives complete through `onEvent`; keep the
     * copy with the higher `version`, since equal versions are identical except for `feeTotal`
     * (`feeTotal` is not covered by `version`: stream updates leave it unset, and a read with
     * the same version can carry a newer `feeTotal`; read the order again until `feeTotal.qty`
     * equals the filled quantity). Gaps, expired tokens, and reconnects resume from the last
     * applied position automatically.
     * Throws ValidationError when `accountId` is not a canonical `acc_`-prefixed public ID.
     */
    subscribe(input: SubscribeOrdersInput): () => void {
        const { id: accountId } = requireCanonicalPublicId("account", input.accountId, "accountId");
        const channel = `private:spot:orders:${accountId}`;
        const onError = input.onError;
        const scales = this.#scales;
        let open = true;
        // A publication naming a pair missing from the catalog waits for it to refresh.
        const queue = createCatalogRefreshQueue(scales, channel, onError, () => open);
        const missesCatalog = (orders: readonly ProtoRead.Order[]) =>
            orders.some((o) => !hasKnownSymbol(scales, o.symbolId));
        const deliver = (orders: readonly ProtoRead.Order[]) =>
            deliverBatch(
                channel,
                orders,
                (o) => input.onEvent(formatOrder(scales, o)),
                onError,
                () => open,
            );
        // Order IDs in the live view, so a snapshot can report orders that left it while
        // their removal was not delivered (a resync after an expired cursor).
        const live = new Set<bigint>();
        const stop = connectReadyGated<PrivateOrdersEvent>(
            {
                channel,
                ready: () => this.#scales.ready(),
                onPublication: (event) =>
                    queue(
                        event.type === "snapshot"
                            ? missesCatalog(event.orders)
                            : event.type === "unit" && missesCatalog(event.unit.orders),
                        () => handle(event),
                    ),
                onDropped: () => {
                    open = false;
                },
                // Queued too, so onClose never precedes the stream health it ends.
                onConnected: () => queue(false, () => input.onOpen?.(), "subscribed_handler"),
                onDisconnected: () => queue(false, () => input.onClose?.(), "unsubscribed_handler"),
                onError,
            },
            (handlers) =>
                this.#realtime.connectPrivateOrders({
                    accountId,
                    onEvent: handlers.onPublication,
                    onConnected: handlers.onConnected,
                    onDisconnected: handlers.onDisconnected,
                    onDropped: handlers.onDropped,
                    onError: handlers.onError,
                }),
        );
        return () => {
            open = false;
            stop();
        };

        function handle(event: PrivateOrdersEvent): void {
            if (event.type === "ready") {
                input.onReady?.();
                return;
            }
            if (event.type === "stale") {
                input.onStale?.(
                    event.stale,
                    event.orderIds?.map((id) => formatPublicIdOrEmpty("order", id)),
                );
                return;
            }
            if (event.type === "snapshot") {
                const ids = new Set(event.orders.map((o) => o.orderId));
                const removed = [...live].filter((id) => !ids.has(id));
                live.clear();
                for (const id of ids) live.add(id);
                if (input.onSnapshot) {
                    const orders: Order[] = [];
                    deliverBatch(
                        channel,
                        event.orders,
                        (o) => orders.push(formatOrder(scales, o)),
                        onError,
                        () => open,
                    );
                    input.onSnapshot(orders);
                    return;
                }
                deliver(event.orders);
                // The consumer may unsubscribe from inside onEvent.
                if (open && removed.length > 0) {
                    input.onRemoved?.(removed.map((id) => formatPublicIdOrEmpty("order", id)));
                }
                return;
            }
            const { unit } = event;
            for (const o of unit.orders) live.add(o.orderId);
            for (const id of unit.removedOrderIds) live.delete(id);
            deliver(unit.orders);
            if (open && unit.removedOrderIds.length > 0) {
                input.onRemoved?.(
                    unit.removedOrderIds.map((id) => formatPublicIdOrEmpty("order", id)),
                );
            }
        }
    }
}
