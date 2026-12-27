import { createClient, type Client } from "@connectrpc/connect";
import * as v from "valibot";
import * as LendingReadProto from "../../gen/lending/v1/lending_read_pb.js";
import * as LendingSettingsProto from "../../gen/lending/v1/lending_settings_pb.js";
import * as LendingExplorerProto from "../../gen/lending/v1/lending_explorer_pb.js";
import * as LendingServiceProto from "../../gen/lending/v1/lending_service_pb.js";
import type { AccountScopedInput } from "../../shared/account-scope.js";
import {
    toConnectCallOptions,
    type PolyesterMutationOptions,
    type PolyesterRequestOptions,
} from "../../shared/request-options.js";
import type { AuthAndPublicApiTransports } from "../../shared/transports.js";
import { parse } from "../../shared/validation.js";
import { removeUndefined } from "../../utils/remove-undefined.js";
import { resolveAccountScopedInput, type SubaccountResolver } from "../subaccount-resolver.js";
import type { PolyesterRealtime } from "../../realtime/types.js";
import { connectJsonChannel } from "../../realtime/json-channel.js";
import type { BaseSubscribeInput } from "../../shared/types.js";
import { requireCanonicalPublicId } from "../../utils/public-id.js";
import {
    CancelLendingWithdrawalInputSchema,
    EmergencyFundSummarySchema,
    GetLendingAccountInputSchema,
    GetLendingPoolInputSchema,
    GetLendingRequestInputSchema,
    GetLendingSettingsInputSchema,
    GetLiquidationReceiptInputSchema,
    GetPoolLossInputSchema,
    GetPoolRateHistoryInputSchema,
    LendingAccountSchema,
    LendingCommandResultSchema,
    LendingPoolSchema,
    LendingPoolUpdateSchema,
    LendingRequestUpdateSchema,
    LendingRequestLookupSchema,
    LendingRequestsPageSchema,
    LendingSettingsStateSchema,
    LiquidationReceiptSchema,
    LiquidationReceiptsPageSchema,
    ListLendingPoolsInputSchema,
    ListLendingPoolsResultSchema,
    ListLendingRequestsInputSchema,
    ListLiquidationReceiptsInputSchema,
    ListPoolLossesInputSchema,
    PoolLossesPageSchema,
    PoolLossSchema,
    PoolRateHistoryPageSchema,
    SetAutoLendInputSchema,
    SetAutoLendResultSchema,
    StoredLendingSettingsSchema,
    SupplyLendingInputSchema,
    UpdateLendingSettingsInputSchema,
    WithdrawLendingInputSchema,
    RepayLendingInputSchema,
    type RepayLendingInput,
    type CancelLendingWithdrawalInput,
    type EmergencyFundSummary,
    type GetLendingAccountInput,
    type GetLendingPoolInput,
    type GetLendingRequestInput,
    type GetLendingSettingsInput,
    type GetLiquidationReceiptInput,
    type GetPoolLossInput,
    type GetPoolRateHistoryInput,
    type LendingAccount,
    type LendingCommandResult,
    type LendingPool,
    type LendingPoolUpdate,
    type LendingRequestUpdate,
    type LendingRequestLookup,
    type LendingRequestsPage,
    type LendingSettingsState,
    type ListLendingPoolsInput,
    type ListLendingRequestsInput,
    type LiquidationReceipt,
    type LiquidationReceiptsPage,
    type ListLiquidationReceiptsInput,
    type ListPoolLossesInput,
    type PoolLoss,
    type PoolLossesPage,
    type PoolRateHistoryPage,
    type SetAutoLendInput,
    type SetAutoLendResult,
    type StoredLendingSettings,
    type SupplyLendingInput,
    type UpdateLendingSettingsInput,
    type WithdrawLendingInput,
} from "./lending.schemas.js";

/**
 * Reads public lending pool data and explorer records (emergency funds and pool losses), reads
 * an account's lending requests and its supplied and borrowed positions, supplies to and withdraws from the pools, and
 * manages per-account margin/lending and auto-lend settings.
 *
 * Public reads (`listPools`, `getPool`, `getPoolRateHistory`, `getEmergencyFund`,
 * `listPoolLosses`, `getPoolLoss`) use `publicApi` and need no auth. Account reads
 * (`getRequest`, `listRequests`, `getAccount`), commands (`supply`, `withdraw`,
 * `cancelWithdrawal`, `repay`) and settings (`getSettings`, `updateSettings`, `setAutoLend`) use
 * `authApi`; switching `marginEnabled` to `true` requires a session login and a fresh
 * `options.stepUpToken`.
 *
 * Commands answer whether a request was taken, not its outcome: read that with `getRequest`.
 * A request is taken at most once, and only at or before its `notAfter`. To resend after an
 * unknown outcome, send the identical input again (same `requestId`, `notAfter` and terms), so
 * pass your own `requestId` and `notAfter` whenever you may resend. Send the intent under a new
 * `requestId` only once a refusal or `getRequest` proves the first had no effect (`no_effect`,
 * or `admitted` with `pool_refused`); never while `getRequest` answers `unresolved`.
 */
export class LendingService {
    #readClient: Client<typeof LendingReadProto.LendingReadService>;
    #accountReadClient: Client<typeof LendingReadProto.LendingReadService>;
    #commandClient: Client<typeof LendingServiceProto.LendingService>;
    #settingsClient: Client<typeof LendingSettingsProto.LendingSettingsService>;
    #explorerClient: Client<typeof LendingExplorerProto.LendingExplorerService>;
    #realtime: PolyesterRealtime;
    #resolver?: SubaccountResolver;

    constructor(
        transports: AuthAndPublicApiTransports,
        realtime: PolyesterRealtime,
        resolver?: SubaccountResolver,
    ) {
        this.#realtime = realtime;
        this.#readClient = createClient(LendingReadProto.LendingReadService, transports.publicApi);
        this.#accountReadClient = createClient(
            LendingReadProto.LendingReadService,
            transports.authApi,
        );
        this.#commandClient = createClient(LendingServiceProto.LendingService, transports.authApi);
        this.#settingsClient = createClient(
            LendingSettingsProto.LendingSettingsService,
            transports.authApi,
        );
        this.#explorerClient = createClient(
            LendingExplorerProto.LendingExplorerService,
            transports.publicApi,
        );
        this.#resolver = resolver;
    }

    // --- LendingReadService (public) ---

    /** Lists lending pools, ordered by `assetId` ascending then `poolKind`. */
    async listPools(
        input: ListLendingPoolsInput = {},
        options?: PolyesterRequestOptions,
    ): Promise<LendingPool[]> {
        const request = parse(ListLendingPoolsInputSchema, input);
        const response = await this.#readClient.listPools(request, toConnectCallOptions(options));
        return parse(ListLendingPoolsResultSchema, response).pools;
    }

    /** Reads one lending pool by asset ID and pool kind. */
    async getPool(
        input: GetLendingPoolInput,
        options?: PolyesterRequestOptions,
    ): Promise<LendingPool> {
        const request = parse(GetLendingPoolInputSchema, input);
        const response = await this.#readClient.getPool(request, toConnectCallOptions(options));
        return parse(LendingPoolSchema, response.pool);
    }

    /**
     * Reads one pool's borrow APR, utilization, supply, and borrowing over a time window, oldest
     * first, with spans lacking data reported as `gaps`.
     */
    async getPoolRateHistory(
        input: GetPoolRateHistoryInput,
        options?: PolyesterRequestOptions,
    ): Promise<PoolRateHistoryPage> {
        const request = parse(GetPoolRateHistoryInputSchema, input);
        const response = await this.#readClient.getPoolRateHistory(
            request,
            toConnectCallOptions(options),
        );
        return parse(PoolRateHistoryPageSchema, response);
    }

    /**
     * Streams pool updates from `public:lending:pools`, each the pool's current figures as
     * `listPools` returns them. Read `listPools` for the starting set, then replace a pool with
     * each update for its `assetId` and `poolKind`, in the order they arrive; read it again on
     * each later `onOpen`. `version` says whether two figures are the same, not which is newer, so
     * an update in flight while `listPools` was read can be older than the read; the pool's next
     * update corrects it.
     */
    subscribePools(input: BaseSubscribeInput<LendingPoolUpdate>): () => void {
        return connectJsonChannel(this.#realtime, {
            channel: "public:lending:pools",
            parse: (data) => parse(LendingPoolUpdateSchema, data),
            onPublication: input.onEvent,
            onConnected: input.onOpen,
            onDisconnected: input.onClose,
            onError: input.onError,
        });
    }

    /**
     * Streams changes to the account's lending requests, withdrawal queue entries and
     * liquidations from `private:lending:account:{accountId}` (`acc_`-prefixed root account or
     * subaccount ID; needs lending read access). A `request` or `withdrawal_queue` update names a
     * request: read it with `getRequest` (same account) for its current result and queue position.
     * On a `liquidation` update, read `getAccount` again. Read `listRequests` and `getAccount` on
     * each `onOpen`, since updates sent while disconnected are not replayed. Updates of a kind
     * this SDK does not know are ignored.
     */
    subscribeRequests(
        input: BaseSubscribeInput<LendingRequestUpdate> & { accountId: string },
    ): () => void {
        const { id: accountId } = requireCanonicalPublicId("account", input.accountId, "accountId");
        return connectJsonChannel(this.#realtime, {
            channel: `private:lending:account:${accountId}`,
            parse: (data) => {
                const { kind } = parse(v.object({ kind: v.string() }), data);
                const known = LendingRequestUpdateSchema.options.some(
                    (option) => option.entries.kind.literal === kind,
                );
                return known ? parse(LendingRequestUpdateSchema, data) : undefined;
            },
            onPublication: (update) => update && input.onEvent(update),
            onConnected: input.onOpen,
            onDisconnected: input.onClose,
            onError: input.onError,
        });
    }

    // --- LendingReadService (authenticated account reads) ---

    /**
     * Looks up one lending request of the account and says what can be proved about it: exactly
     * by `lendingRequestId`, or by the client `requestId` with its `terms` (`notAfter` included)
     * for a request whose answer was lost. `admitted` carries the request and its result;
     * `no_effect` proves it was never taken; `unresolved` is never final, so do not send the
     * intent under a new `requestId` meanwhile. A request appears here within seconds of its
     * answer; before that a public ID answers `unresolved` with `confirmation_pending`. A
     * `lendingRequestId` belongs to its account only: read it with the same `account` it was sent
     * for, or the answer is `unresolved` with `confirmation_pending`.
     */
    async getRequest(
        input: GetLendingRequestInput,
        options?: PolyesterRequestOptions,
    ): Promise<LendingRequestLookup> {
        const request = parse(GetLendingRequestInputSchema, this.resolveInput(input));
        const response = await this.#accountReadClient.getLendingRequest(
            request,
            toConnectCallOptions(options),
        );
        return parse(LendingRequestLookupSchema, response);
    }

    /** Lists the account's lending requests, newest first, each with its terms and result. */
    async listRequests(
        input: ListLendingRequestsInput = {},
        options?: PolyesterRequestOptions,
    ): Promise<LendingRequestsPage> {
        const request = parse(ListLendingRequestsInputSchema, this.resolveInput(input));
        const response = await this.#accountReadClient.listLendingRequests(
            request,
            toConnectCallOptions(options),
        );
        return parse(LendingRequestsPageSchema, response);
    }

    /**
     * Reads the account's lending side at one point in time: what it has supplied to and borrowed
     * from each pool, ordered by `assetId` then `poolKind`, with one opaque `version`, and the
     * margin `health` of an account that owes, as of its `valuedAt`. Requests in progress are not
     * netted out. Just after a supply or withdrawal the figures can take a second to settle;
     * meanwhile it throws a retryable `ServiceUnavailableError` (`ACCOUNT_STATE_UNAVAILABLE`).
     * Health without a figure never fails the read: see `healthStatus`. `liquidationStatus` says
     * whether the account is being liquidated. While it is, it takes no new order, trigger or
     * supply and moves no funds out of Trading; the owner can still repay, add funds and withdraw
     * what it supplied.
     */
    async getAccount(
        input: GetLendingAccountInput = {},
        options?: PolyesterRequestOptions,
    ): Promise<LendingAccount> {
        const request = parse(GetLendingAccountInputSchema, this.resolveInput(input));
        const response = await this.#accountReadClient.getLendingAccount(
            request,
            toConnectCallOptions(options),
        );
        return parse(LendingAccountSchema, response);
    }

    // --- LendingService (authenticated commands) ---

    /**
     * Supplies `amount` of an asset from the account's free balance to one pool. Answers that the
     * request was taken; read its outcome with `getRequest`. `requestId` is generated and
     * `notAfter` defaults to 10 minutes ahead when omitted; see the class doc before resending.
     * `OUTCOME_UNKNOWN` and a timeout throw `OutcomeUnknownError`: resend the identical input or
     * read the request. An ended session throws `AuthenticationError` (`AUTH_SESSION_ENDED`): sign
     * in again. A retryable `ServiceUnavailableError` (`AUTH_TEMPORARILY_UNAVAILABLE`) means this
     * attempt did nothing: resend the identical input. `POOL_UNAVAILABLE` is a retryable
     * `ServiceUnavailableError` too, but wait before resending: lending may be paused.
     * `INSUFFICIENT_MARGIN` (`PreconditionFailedError`) had no effect: supply less, or repay first.
     */
    async supply(
        input: SupplyLendingInput,
        options?: PolyesterMutationOptions,
    ): Promise<LendingCommandResult> {
        const request = parse(SupplyLendingInputSchema, this.resolveInput(input));
        const response = await this.#commandClient.supply(request, toConnectCallOptions(options));
        return parse(LendingCommandResultSchema, response);
    }

    /**
     * Withdraws `amount`, or everything the position holds free (`all: true`), from one pool to the
     * account's free balance. The pool pays what it can at once and queues the rest. A stale
     * `expectedPositionRevision` throws `RevisionConflictError` with
     * `detail.currentPositionRevision`. Session errors and retry rules as for `supply`.
     */
    async withdraw(
        input: WithdrawLendingInput,
        options?: PolyesterMutationOptions,
    ): Promise<LendingCommandResult> {
        const request = parse(WithdrawLendingInputSchema, this.resolveInput(input));
        const response = await this.#commandClient.withdraw(request, toConnectCallOptions(options));
        return parse(LendingCommandResultSchema, response);
    }

    /**
     * Repays `amount`, or the whole debt (`all: true`), that the account owes one pool, from its
     * free balance. Read its outcome with `getRequest`, and what the account still owes with
     * `getAccount`. Another repay still open on the pool throws a retryable
     * `ServiceUnavailableError` (`REPAY_ALREADY_OPEN`): resend the identical input once it ends,
     * before `notAfter`. Retry rules as for `supply`.
     */
    async repay(
        input: RepayLendingInput,
        options?: PolyesterMutationOptions,
    ): Promise<LendingCommandResult> {
        const request = parse(RepayLendingInputSchema, this.resolveInput(input));
        const response = await this.#commandClient.repay(request, toConnectCallOptions(options));
        return parse(LendingCommandResultSchema, response);
    }

    /**
     * Cancels the queued part of one withdrawal by its `lendingRequestId`. A cancel that finds
     * nothing queued changes nothing, so resending it is harmless. Read the outcome with
     * `getRequest`.
     */
    async cancelWithdrawal(
        input: CancelLendingWithdrawalInput,
        options?: PolyesterMutationOptions,
    ): Promise<void> {
        const request = parse(CancelLendingWithdrawalInputSchema, this.resolveInput(input));
        await this.#commandClient.cancelWithdrawal(request, toConnectCallOptions(options));
    }

    // --- LendingSettingsService (authenticated) ---

    /**
     * Reads an account's saved and applied lending settings, pending fields, and per-pool
     * auto-lend settings.
     */
    async getSettings(
        input: GetLendingSettingsInput = {},
        options?: PolyesterRequestOptions,
    ): Promise<LendingSettingsState> {
        const request = parse(GetLendingSettingsInputSchema, this.resolveInput(input));
        const response = await this.#settingsClient.getLendingSettings(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        return parse(LendingSettingsStateSchema, response);
    }

    /**
     * Updates selected fields of an account's lending settings using `expectedRevision` (`"0"` to
     * create settings that do not exist yet). Enabling margin (`marginEnabled: true`) requires a
     * session login and a fresh `options.stepUpToken`; missing or consumed proofs throw
     * `StepUpRequiredError`; enabling it with an API key throws `PermissionError`
     * (`AUTH_SESSION_KIND_NOT_ALLOWED`). A stale revision throws `RevisionConflictError`; a
     * concurrent pending update throws `PreconditionFailedError` (`SETTINGS_CHANGE_PENDING`, retry
     * once it is in force). `SETTINGS_FROZEN` (`PreconditionFailedError`) is not retryable: contact
     * support. Switching margin off alone is taken even then.
     */
    async updateSettings(
        input: UpdateLendingSettingsInput,
        options?: PolyesterMutationOptions,
    ): Promise<StoredLendingSettings> {
        const request = parse(UpdateLendingSettingsInputSchema, this.resolveInput(input));
        const response = await this.#settingsClient.updateLendingSettings(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        return parse(StoredLendingSettingsSchema, response.stored);
    }

    /**
     * Sets an account's auto-lend switch and free-balance floor for one pool using
     * `expectedRevision` (`"0"` to create a setting the pool does not have yet).
     * `SETTINGS_FROZEN` (`PreconditionFailedError`) is not retryable: contact support. With
     * `enabled: true`, an ended session throws `AuthenticationError` (`AUTH_SESSION_ENDED`): sign in
     * again; a retryable `ServiceUnavailableError` (`AUTH_TEMPORARILY_UNAVAILABLE`) means this
     * attempt changed nothing: send the same request again.
     */
    async setAutoLend(
        input: SetAutoLendInput,
        options?: PolyesterRequestOptions,
    ): Promise<SetAutoLendResult> {
        const request = parse(SetAutoLendInputSchema, this.resolveInput(input));
        const response = await this.#settingsClient.setAutoLend(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        return parse(SetAutoLendResultSchema, response);
    }

    // --- LendingExplorerService (public) ---

    /** Reads every regular pool's emergency fund and treasury backstop, plus display USD totals. */
    async getEmergencyFund(options?: PolyesterRequestOptions): Promise<EmergencyFundSummary> {
        const response = await this.#explorerClient.getEmergencyFund(
            {},
            toConnectCallOptions(options),
        );
        return parse(EmergencyFundSummarySchema, response);
    }

    /** Lists one pool's losses, newest first, with declarations, payments, and cut details. */
    async listPoolLosses(
        input: ListPoolLossesInput,
        options?: PolyesterRequestOptions,
    ): Promise<PoolLossesPage> {
        const request = parse(ListPoolLossesInputSchema, input);
        const response = await this.#explorerClient.listPoolLosses(
            request,
            toConnectCallOptions(options),
        );
        return parse(PoolLossesPageSchema, response);
    }

    /** Reads one pool loss by its public ID (`lls_…`). */
    async getPoolLoss(
        input: GetPoolLossInput,
        options?: PolyesterRequestOptions,
    ): Promise<PoolLoss> {
        const request = parse(GetPoolLossInputSchema, input);
        const response = await this.#explorerClient.getPoolLoss(
            request,
            toConnectCallOptions(options),
        );
        return parse(PoolLossSchema, response.loss);
    }

    /**
     * Lists liquidation receipts, newest first: the steps taken, the penalty and any unpaid debt.
     * Public: a receipt names no account and no order.
     */
    async listLiquidationReceipts(
        input: ListLiquidationReceiptsInput = {},
        options?: PolyesterRequestOptions,
    ): Promise<LiquidationReceiptsPage> {
        const request = parse(ListLiquidationReceiptsInputSchema, input);
        const response = await this.#explorerClient.listLiquidationReceipts(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        return parse(LiquidationReceiptsPageSchema, response);
    }

    /**
     * Reads one liquidation receipt by its public ID (`liq_…`), which the account's owner finds in
     * `getAccount`. Throws ResourceNotFoundError when no liquidation has it.
     */
    async getLiquidationReceipt(
        input: GetLiquidationReceiptInput,
        options?: PolyesterRequestOptions,
    ): Promise<LiquidationReceipt> {
        const request = parse(GetLiquidationReceiptInputSchema, input);
        const response = await this.#explorerClient.getLiquidationReceipt(
            request,
            toConnectCallOptions(options),
        );
        return parse(LiquidationReceiptSchema, response.receipt);
    }

    private resolveInput<TInput extends AccountScopedInput>(input: TInput): TInput {
        return resolveAccountScopedInput(input, this.#resolver);
    }
}
