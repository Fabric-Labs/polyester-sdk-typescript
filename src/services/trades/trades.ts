import { createOrderTransferSchema, type OrderTransfer } from "../orders/orders-output.schemas.js";
import * as Proto from "../../gen/orders/v1/orders_read_pb.js";
import { createClient, type Client } from "@connectrpc/connect";
import * as v from "valibot";
import { parse } from "../../shared/validation.js";
import { removeUndefined } from "../../utils/remove-undefined.js";
import { type SubaccountResolver, readyAccountCall } from "../subaccount-resolver.js";
import type { PolyesterRealtime } from "../../realtime/types.js";
import { deliverBatch } from "../../shared/subscription-errors.js";
import { requireCanonicalPublicId } from "../../utils/public-id.js";
import { connectReadyGatedProtoChannel } from "../../realtime/ready-gated-subscription.js";
import type { BaseSubscribeInput } from "../../shared/types.js";
import type { PolyesterRequestOptions } from "../../shared/request-options.js";
import {
    createCatalogRefreshQueue,
    hasKnownSymbol,
    type SdkScales,
} from "../../shared/decimal-surface.js";
import type { AuthApiTransports } from "../../shared/transports.js";
import {
    GetUserTradesInputSchema,
    formatUserTrade,
    type GetUserTradesInput,
    type Trade,
} from "./trades.schemas.js";

interface SubscribeTradesInput extends BaseSubscribeInput<Trade> {
    accountId: string;
}

/**
 * Reads and streams authenticated user trade fills.
 */
export class TradesService {
    #client: Client<typeof Proto.OrdersReadService>;
    #realtime: PolyesterRealtime;
    #resolver?: SubaccountResolver;
    #scales: SdkScales;

    constructor(
        transports: AuthApiTransports,
        realtime: PolyesterRealtime,
        resolver: SubaccountResolver | undefined,
        scales: SdkScales,
    ) {
        this.#client = createClient(Proto.OrdersReadService, transports.authApi);
        this.#realtime = realtime;
        this.#resolver = resolver;
        this.#scales = scales;
    }

    /**
     * Returns user trades for the resolved root account or subaccount, supporting symbol, side, time range, limit, page token, and after-match-ID replay cursor filters. The `afterMatchId` cursor requires `symbolId`, enforced at the type and validation level. Results include the next page token from GetUserTrades.
     * Scope executions to an order or lineage, optionally through a generation. Requested transfers
     * belong to matches on this page; deduplicate them across pages by (txId, accountCode, isDebit).
     */
    async list(
        input: GetUserTradesInput = {},
        options?: PolyesterRequestOptions,
    ): Promise<{ trades: Trade[]; transfers: OrderTransfer[]; nextPageToken: string }> {
        const { resolved, callOptions, read } = await readyAccountCall(
            this.#scales,
            input,
            this.#resolver,
            options,
        );
        const validatedInput = parse(GetUserTradesInputSchema, resolved);
        const res = await this.#client.getUserTrades(removeUndefined(validatedInput), callOptions);
        return {
            trades: await read(() =>
                res.trades.map((trade) => formatUserTrade(this.#scales, trade)),
            ),
            transfers: parse(v.array(createOrderTransferSchema()), res.transfers ?? []),
            nextPageToken: res.nextPageToken,
        };
    }

    /**
     * Subscribes to private user trade updates on `private:spot:trades:{accountId}:proto` (`acc_`-prefixed `accountId`) and emits parsed fills.
     * Each publication batches fills, emitted one at a time; `(matchId, orderId)` identifies a
     * fill, and a repeated identity replaces the earlier copy.
     */
    subscribe(input: SubscribeTradesInput): () => void {
        const { id: accountId } = requireCanonicalPublicId("account", input.accountId, "accountId");
        const channel = `private:spot:trades:${accountId}:proto`;
        const scales = this.#scales;
        let open = true;
        const queue = createCatalogRefreshQueue(scales, channel, input.onError, () => open);
        const stop = connectReadyGatedProtoChannel(this.#realtime, {
            channel,
            schema: Proto.UserTradeBatchSchema,
            ready: () => scales.ready(),
            onPublication: (batch) =>
                queue(
                    batch.events.some((trade) => !hasKnownSymbol(scales, trade.symbolId)),
                    () =>
                        deliverBatch(
                            channel,
                            batch.events,
                            (trade) => input.onEvent(formatUserTrade(scales, trade)),
                            input.onError,
                            () => open,
                        ),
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
}
