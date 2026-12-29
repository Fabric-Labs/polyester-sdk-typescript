import * as Proto from "../../gen/triggers/v1/triggers_pb.js";
import { createClient, type Client } from "@connectrpc/connect";
import * as v from "valibot";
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
import {
    createCatalogRefreshQueue,
    hasKnownSymbol,
    withCatalogRefresh,
    type SdkScales,
} from "../../shared/decimal-surface.js";
import type { AuthApiTransports } from "../../shared/transports.js";
import { deliverBatch } from "../../shared/subscription-errors.js";
import { requireCanonicalPublicId } from "../../utils/public-id.js";
import { connectReadyGatedProtoChannel } from "../../realtime/ready-gated-subscription.js";
import { createMutationRequestId } from "../../shared/request-id.js";
import {
    createCreateOcoInputSchema,
    createCreateTriggerInputSchema,
    createModifyTriggerInputSchema,
    ListTriggersInputSchema,
    BatchCancelTriggersInputSchema,
    CancelAllTriggersInputSchema,
    CancelOcoInputSchema,
    CancelTriggerInputSchema,
    PauseTriggerInputSchema,
    ResumeTriggerInputSchema,
    GetTriggerInputSchema,
    ListTriggerEventsInputSchema,
    CreateTriggerResultSchema,
    CreateOcoResultSchema,
    CancelOcoResultSchema,
    BatchCancelTriggersResultSchema,
    CancelAllTriggersResultSchema,
    CancelTriggerResultSchema,
    ModifyTriggerResultSchema,
    PauseTriggerResultSchema,
    ResumeTriggerResultSchema,
    createTriggerSchema,
    createTriggerEventSchema,
    type Trigger,
    type CreateTriggerInput,
    type CreateOcoInput,
    type CreateOcoResult,
    type CancelOcoInput,
    type CancelOcoResult,
    type BatchCancelTriggersInput,
    type BatchCancelTriggersResult,
    type CancelAllTriggersInput,
    type CancelAllTriggersResult,
    type ListTriggersInput,
    type CancelTriggerInput,
    type GetTriggerInput,
    type ModifyTriggerInput,
    type PauseTriggerInput,
    type ResumeTriggerInput,
    type ListTriggerEventsInput,
    type CreateTriggerResult,
    type CancelTriggerResult,
    type ModifyTriggerResult,
    type PauseTriggerResult,
    type ResumeTriggerResult,
    type ListTriggerEventsResult,
    type TriggerEvent,
} from "./triggers.schemas.js";
import type { BaseSubscribeInput } from "../../shared/types.js";
import type { PolyesterRealtime } from "../../realtime/index.js";

export type {
    CreateTriggerResult,
    CancelTriggerResult,
    ModifyTriggerResult,
    PauseTriggerResult,
    ResumeTriggerResult,
    ListTriggerEventsResult,
};

export interface ListTriggersResult {
    triggers: Trigger[];
    nextPageToken: string;
}

interface SubscribeTriggersInput extends BaseSubscribeInput<Trigger> {
    accountId: string;
}

interface SubscribeTriggerEventsInput extends BaseSubscribeInput<TriggerEvent> {
    accountId: string;
}

/**
 * Manages standalone order triggers and their realtime lifecycle/event streams.
 */
export class TriggersService {
    #client: Client<typeof Proto.TriggersService>;
    #realtime: PolyesterRealtime;
    #resolver?: SubaccountResolver;
    #scales: SdkScales;
    #createTriggerInputSchema: ReturnType<typeof createCreateTriggerInputSchema>;
    #createOcoInputSchema: ReturnType<typeof createCreateOcoInputSchema>;
    #modifyTriggerInputSchema: ReturnType<typeof createModifyTriggerInputSchema>;
    #triggerSchema: ReturnType<typeof createTriggerSchema>;
    #triggerEventSchema: ReturnType<typeof createTriggerEventSchema>;

    constructor(
        transports: AuthApiTransports,
        realtime: PolyesterRealtime,
        resolver: SubaccountResolver | undefined,
        scales: SdkScales,
    ) {
        this.#client = createClient(Proto.TriggersService, transports.authApi);
        this.#realtime = realtime;
        this.#resolver = resolver;
        this.#scales = scales;
        this.#createTriggerInputSchema = createCreateTriggerInputSchema(scales);
        this.#createOcoInputSchema = createCreateOcoInputSchema(scales);
        this.#modifyTriggerInputSchema = createModifyTriggerInputSchema(scales);
        this.#triggerSchema = createTriggerSchema(scales);
        this.#triggerEventSchema = createTriggerEventSchema(scales);
    }

    /**
     * Creates a standalone trigger for a symbol ID, using that market's catalog quantity scale.
     * To recover from an `OutcomeUnknownError`, pass your own unique `clientTriggerId` and keep it
     * before the first call: an omitted one is generated per call and never returned, so a retry
     * would create a second trigger. With it, retry the identical create (same account) within
     * 90 s, which returns the trigger it created, or find it with `list({ clientTriggerId })`.
     */
    async create(
        input: CreateTriggerInput,
        options?: PolyesterMutationOptions,
    ): Promise<CreateTriggerResult> {
        const { resolved, callOptions } = await readyAccountCall(
            this.#scales,
            input,
            this.#resolver,
            options,
        );
        const validatedInput = parse(this.#createTriggerInputSchema, resolved);
        const res = await this.#client.createTrigger(validatedInput, callOptions);
        return parse(CreateTriggerResultSchema, res);
    }

    /**
     * Creates an OCO: a take-profit and a stop-loss over a quantity the account already holds, which
     * cancel each other. Returns the OCO's `orderListId` and both legs' trigger IDs; read the legs
     * with `list({ orderListId })`. An `OutcomeUnknownError` means the OCO may exist: list by
     * `clientListId` before retrying, which needs your own `clientListId` kept from before the
     * first call (an omitted one is generated per call and never returned).
     */
    async createOco(
        input: CreateOcoInput,
        options?: PolyesterMutationOptions,
    ): Promise<CreateOcoResult> {
        const { resolved, callOptions } = await readyAccountCall(
            this.#scales,
            input,
            this.#resolver,
            options,
        );
        const validated = parse(this.#createOcoInputSchema, resolved);
        const res = await this.#client.createOco(removeUndefined(validated), callOptions);
        return parse(CreateOcoResultSchema, res);
    }

    /**
     * Cancels both legs of an OCO by its `orderListId` and releases its reserved quantity. Canceling
     * either leg with `cancel` does the same.
     */
    async cancelOco(
        input: CancelOcoInput,
        options?: PolyesterMutationOptions,
    ): Promise<CancelOcoResult> {
        const resolved = resolveAccountScopedInput(input, this.#resolver);
        const validated = parse(CancelOcoInputSchema, resolved);
        const res = await this.#client.cancelOco(
            removeUndefined(validated),
            toConnectCallOptions(options),
        );
        return parse(CancelOcoResultSchema, res);
    }

    /**
     * Fetches one trigger by id in the resolved account scope and returns null when the backend response contains no trigger.
     */
    async get(input: GetTriggerInput, options?: PolyesterRequestOptions): Promise<Trigger | null> {
        const { resolved, callOptions, read } = await readyAccountCall(
            this.#scales,
            input,
            this.#resolver,
            options,
        );
        const validated = parse(GetTriggerInputSchema, resolved);
        const res = await this.#client.getTrigger(removeUndefined(validated), callOptions);

        const trigger = res.trigger;
        if (!trigger) return null;
        return read(() => parse(this.#triggerSchema, trigger));
    }

    /**
     * Converts a `triggers.v1.Trigger` message received from another API into the same `Trigger`
     * record that `get`, `list`, and `subscribe` return, scaled with this client's catalog.
     */
    async fromProto(trigger: Proto.Trigger): Promise<Trigger> {
        await this.#scales.ready();
        return withCatalogRefresh(this.#scales, () => parse(this.#triggerSchema, trigger));
    }

    /**
     * Lists triggers for the resolved account scope with optional symbol ID, status, trigger type, parent order, OCO (`orderListId` or `clientListId`), `clientTriggerId`, limit, and page-token filters. Results are returned newest-first. Every live trigger acknowledged before the call is listed; ended triggers can usually still be listed, so an empty result does not prove a trigger was never created (use `get` for known IDs or retry). Follow realtime trigger updates to track triggers and list to recover and reconcile, not to poll.
     */
    async list(
        input: ListTriggersInput = {},
        options?: PolyesterRequestOptions,
    ): Promise<ListTriggersResult> {
        const { resolved, callOptions, read } = await readyAccountCall(
            this.#scales,
            input,
            this.#resolver,
            options,
        );
        const validated = parse(ListTriggersInputSchema, resolved);
        const res = await this.#client.listTriggers(removeUndefined(validated), callOptions);
        return {
            triggers: await read(() => parse(v.array(this.#triggerSchema), res.triggers)),
            nextPageToken: res.nextPageToken,
        };
    }

    /**
     * Cancels an active trigger by id in the resolved account scope and returns the trigger id, resulting status, and server timestamp.
     * A trigger that has ended, including one a previous cancel already canceled, throws with code
     * `TRIGGER_STATUS_INVALID` for at least 90 s and may throw `TRIGGER_NOT_FOUND` after that. Treat either as done.
     */
    async cancel(
        input: CancelTriggerInput,
        options?: PolyesterMutationOptions,
    ): Promise<CancelTriggerResult> {
        const resolved = resolveAccountScopedInput(input, this.#resolver);
        const validated = parse(CancelTriggerInputSchema, resolved);
        const res = await this.#client.cancelTrigger(
            removeUndefined(validated),
            toConnectCallOptions(options),
        );
        return parse(CancelTriggerResultSchema, res);
    }

    /**
     * Cancels 1–50 distinct triggers in one best-effort request; results follow `triggerIds` order.
     * `accepted` means the cancellation was requested. A `rejected` item's `code` says why:
     * `TRIGGER_STATUS_INVALID` has already ended, and `RATE_LIMIT_EXCEEDED`, `PAIR_BACKLOGGED` and
     * `TRIGGER_CONTROL_IN_PROGRESS` can be retried in a new batch. A requestId is generated when
     * omitted; retry a timed-out batch unchanged with the same requestId within 90 seconds of the first
     * attempt; after that the ID is free and a repeat is a new request.
     */
    async batchCancel(
        input: BatchCancelTriggersInput,
        options?: PolyesterMutationOptions,
    ): Promise<BatchCancelTriggersResult> {
        const resolved = {
            ...resolveAccountScopedInput(input, this.#resolver),
            requestId: input.requestId ?? createMutationRequestId(),
        };
        const validated = parse(BatchCancelTriggersInputSchema, resolved);
        const res = await this.#client.batchCancelTriggers(
            removeUndefined(validated),
            toConnectCallOptions(options),
        );
        const result = parse(BatchCancelTriggersResultSchema, res);
        if (result.results.length !== validated.triggerIds.length) {
            throw new Error(
                `batchCancel returned ${result.results.length} results for ${validated.triggerIds.length} requested triggers.`,
            );
        }
        return result;
    }

    /**
     * Cancels every trigger of the account scope matching `symbolIds`, `side` and `triggerTypes`
     * (empty or omitted matches all), with its working orders (a TWAP slice, ladder levels, an
     * attached leg's exit); other orders stay open. `dryRun` only counts them. What it cancels is
     * fixed when its `requestId` is first accepted. A generated requestId is not returned, so pass
     * your own if you may retry an ambiguous failure: the same requestId and criteria within 2
     * minutes return the original count instead of cancelling again. The result
     * lists no trigger IDs, so refresh the trigger list afterwards.
     */
    async cancelAll(
        input: CancelAllTriggersInput = {},
        options?: PolyesterMutationOptions,
    ): Promise<CancelAllTriggersResult> {
        const resolved = {
            ...resolveAccountScopedInput(input, this.#resolver),
            requestId: input.requestId ?? createMutationRequestId(),
        };
        const validated = parse(CancelAllTriggersInputSchema, resolved);
        const res = await this.#client.cancelAllTriggers(
            removeUndefined(validated),
            toConnectCallOptions(options),
        );
        return parse(CancelAllTriggersResultSchema, res);
    }

    /**
     * Applies a limited patch to an existing trigger. Omit activationPrice or maxSlippage to leave it unchanged, or pass `{ kind: "none" }` to clear it. Once a trailing stop has started tracking, a new or different activation price rejects the whole patch with `TRIGGER_ACTIVATION_PRICE_NOT_MODIFIABLE`; clearing it or repeating the current price is still accepted. To wait for a new activation price, cancel the trigger and create another. A take-profit or stop-loss attached to an order, and either OCO leg, takes no maxSlippage: setting it rejects the whole patch with `TRIGGER_NOT_MODIFIABLE`; patch its trigger price alone. An optional symbol ID must name the trigger's own market. An API key limited to specific markets gets `API_KEY_MARKET_DENY` when the trigger's market is outside them.
     */
    async modify(
        input: ModifyTriggerInput,
        options?: PolyesterMutationOptions,
    ): Promise<ModifyTriggerResult> {
        const { resolved, callOptions } = await readyAccountCall(
            this.#scales,
            input,
            this.#resolver,
            options,
        );
        const validated = parse(this.#modifyTriggerInputSchema, resolved);
        const res = await this.#client.modifyTrigger(validated, callOptions);
        return parse(ModifyTriggerResultSchema, res);
    }

    /**
     * Pauses an active trigger without discarding its immutable strategy configuration.
     */
    async pause(
        input: PauseTriggerInput,
        options?: PolyesterMutationOptions,
    ): Promise<PauseTriggerResult> {
        const resolved = resolveAccountScopedInput(input, this.#resolver);
        const validated = parse(PauseTriggerInputSchema, resolved);
        const res = await this.#client.pauseTrigger(
            removeUndefined(validated),
            toConnectCallOptions(options),
        );
        return parse(PauseTriggerResultSchema, res);
    }

    /**
     * Resumes a paused trigger. A stop-loss or take-profit whose trigger price the market has already passed places its order at once. On a market that would refuse creating the trigger now (halted, cancel-only) the resume is refused with that code and the trigger stays paused. After a lost answer, read the trigger before you repeat the resume: `TRIGGER_STATUS_INVALID` can mean it has already placed its order. An optional symbol ID must name the trigger's own market. An API key limited to specific markets gets `API_KEY_MARKET_DENY` when the trigger's market is outside them.
     */
    async resume(
        input: ResumeTriggerInput,
        options?: PolyesterMutationOptions,
    ): Promise<ResumeTriggerResult> {
        const resolved = resolveAccountScopedInput(input, this.#resolver);
        const validated = parse(ResumeTriggerInputSchema, resolved);
        const res = await this.#client.resumeTrigger(
            removeUndefined(validated),
            toConnectCallOptions(options),
        );
        return parse(ResumeTriggerResultSchema, res);
    }

    /**
     * Returns newest-first historical lifecycle events for one trigger, optionally filtered by event type. Fired events enumerate child-order actions. The SDK defaults limit to 50.
     */
    async listEvents(
        input: ListTriggerEventsInput,
        options?: PolyesterRequestOptions,
    ): Promise<ListTriggerEventsResult> {
        const { resolved, callOptions } = await readyAccountCall(
            this.#scales,
            input,
            this.#resolver,
            options,
        );
        const validated = parse(ListTriggerEventsInputSchema, resolved);

        const res = await this.#client.listTriggerEvents(
            removeUndefined({
                triggerId: validated.triggerId,
                subaccountId: validated.subaccountId,
                limit: validated.limit ?? 50,
                eventType: validated.eventType,
                pageToken: validated.pageToken ?? "",
            }),
            callOptions,
        );

        return {
            events: parse(v.array(this.#triggerEventSchema), res.events),
            nextPageToken: res.nextPageToken,
        };
    }

    /**
     * Subscribes to private trigger state updates on `private:spot:triggers:{accountId}:proto` (`acc_`-prefixed `accountId`) and emits parsed trigger records.
     * Keep the copy of each trigger with the highest `version`, across list reads and updates, and ignore any copy whose
     * version is not higher than the one you hold: a reconnect can repeat an earlier state, and list results can lag.
     * Updates carry no `hold`: keep the one from your latest read until the trigger ends, and read the trigger again when
     * it, an order it placed, or the account's reserved balance changes.
     */
    subscribe(input: SubscribeTriggersInput): () => void {
        const { id: accountId } = requireCanonicalPublicId("account", input.accountId, "accountId");
        const channel = `private:spot:triggers:${accountId}:proto`;
        let open = true;
        const queue = createCatalogRefreshQueue(this.#scales, channel, input.onError, () => open);
        const stop = connectReadyGatedProtoChannel(this.#realtime, {
            channel,
            schema: Proto.TriggerSchema,
            ready: () => this.#scales.ready(),
            onPublication: (data) =>
                queue(!hasKnownSymbol(this.#scales, data.symbolId), () =>
                    input.onEvent(parse(this.#triggerSchema, data)),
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
     * Subscribes to private trigger lifecycle events on `private:spot:triggers:events:{accountId}:proto` (`acc_`-prefixed `accountId`) and emits parsed trigger event records.
     * Each publication batches events, emitted one at a time; `(triggerId, eventType, childSeq,
     * tsNs)` identifies an event, and a repeated identity replaces the earlier copy.
     */
    subscribeEvents(input: SubscribeTriggerEventsInput): () => void {
        const { id: accountId } = requireCanonicalPublicId("account", input.accountId, "accountId");
        const channel = `private:spot:triggers:events:${accountId}:proto`;
        let open = true;
        const stop = connectReadyGatedProtoChannel(this.#realtime, {
            channel,
            schema: Proto.TriggerEventBatchSchema,
            ready: () => this.#scales.ready(),
            onPublication: (batch) =>
                deliverBatch(
                    channel,
                    batch.events,
                    (event) => input.onEvent(parse(this.#triggerEventSchema, event)),
                    input.onError,
                    () => open,
                ),
            onConnected: () => input.onOpen?.(),
            onDisconnected: () => input.onClose?.(),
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
