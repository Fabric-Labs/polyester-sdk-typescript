import { createClient, type Client } from "@connectrpc/connect";
import * as LendingReadProto from "../../gen/lending/v1/lending_read_pb.js";
import * as LendingSettingsProto from "../../gen/lending/v1/lending_settings_pb.js";
import * as LendingExplorerProto from "../../gen/lending/v1/lending_explorer_pb.js";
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
import {
    EmergencyFundEntriesPageSchema,
    EmergencyFundSummarySchema,
    FundHoldingsPageSchema,
    FundLotSchema,
    GetFundLotInputSchema,
    GetLendingPoolInputSchema,
    GetLendingSettingsInputSchema,
    GetLiquidationReceiptInputSchema,
    GetPoolLossInputSchema,
    GetPoolRateHistoryInputSchema,
    LendingPoolSchema,
    LendingSettingsStateSchema,
    LiquidationReceiptSchema,
    LiquidationReceiptsPageSchema,
    ListEmergencyFundEntriesInputSchema,
    ListFundHoldingsInputSchema,
    ListLendingPoolsInputSchema,
    ListLendingPoolsResultSchema,
    ListLiquidationReceiptsInputSchema,
    ListPoolLossesInputSchema,
    PoolLossesPageSchema,
    PoolLossSchema,
    PoolRateHistoryPageSchema,
    SetAutoLendInputSchema,
    SetAutoLendResultSchema,
    StoredLendingSettingsSchema,
    UpdateLendingSettingsInputSchema,
    type EmergencyFundEntriesPage,
    type EmergencyFundSummary,
    type FundHoldingsPage,
    type FundLot,
    type GetFundLotInput,
    type GetLendingPoolInput,
    type GetLendingSettingsInput,
    type GetLiquidationReceiptInput,
    type GetPoolLossInput,
    type GetPoolRateHistoryInput,
    type LendingPool,
    type LendingSettingsState,
    type LiquidationReceipt,
    type LiquidationReceiptsPage,
    type ListEmergencyFundEntriesInput,
    type ListFundHoldingsInput,
    type ListLendingPoolsInput,
    type ListLiquidationReceiptsInput,
    type ListPoolLossesInput,
    type PoolLoss,
    type PoolLossesPage,
    type PoolRateHistoryPage,
    type SetAutoLendInput,
    type SetAutoLendResult,
    type StoredLendingSettings,
    type UpdateLendingSettingsInput,
} from "./lending.schemas.js";

/**
 * Reads public lending pool data and explorer records (emergency funds, pool losses, backstop
 * holdings, and liquidation receipts), and manages authenticated per-account margin/lending and
 * auto-lend settings.
 *
 * Public reads (`listPools`, `getPool`, `getPoolRateHistory`, `getEmergencyFund`,
 * `listEmergencyFundEntries`, `listPoolLosses`, `getPoolLoss`, `listFundHoldings`, `getFundLot`,
 * `listLiquidationReceipts`, `getLiquidationReceipt`) use `publicApi` and need no auth.
 * Account settings (`getSettings`, `updateSettings`, `setAutoLend`) use `authApi`; switching
 * `marginEnabled` to `true` requires a session login and a fresh `options.stepUpToken`.
 */
export class LendingService {
    #readClient: Client<typeof LendingReadProto.LendingReadService>;
    #settingsClient: Client<typeof LendingSettingsProto.LendingSettingsService>;
    #explorerClient: Client<typeof LendingExplorerProto.LendingExplorerService>;
    #resolver?: SubaccountResolver;

    constructor(transports: AuthAndPublicApiTransports, resolver?: SubaccountResolver) {
        this.#readClient = createClient(LendingReadProto.LendingReadService, transports.publicApi);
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
     * `StepUpRequiredError`. A stale revision throws `RevisionConflictError`; a concurrent pending
     * update throws `PreconditionFailedError` (`SETTINGS_CHANGE_PENDING`).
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

    /** Lists committed movements into and out of one pool's emergency fund and treasury backstop, newest first. */
    async listEmergencyFundEntries(
        input: ListEmergencyFundEntriesInput,
        options?: PolyesterRequestOptions,
    ): Promise<EmergencyFundEntriesPage> {
        const request = parse(ListEmergencyFundEntriesInputSchema, input);
        const response = await this.#explorerClient.listEmergencyFundEntries(
            request,
            toConnectCallOptions(options),
        );
        return parse(EmergencyFundEntriesPageSchema, response);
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

    /** Lists holdings held in kind by emergency funds and the treasury backstop, newest first. */
    async listFundHoldings(
        input: ListFundHoldingsInput = {},
        options?: PolyesterRequestOptions,
    ): Promise<FundHoldingsPage> {
        const request = parse(ListFundHoldingsInputSchema, input);
        const response = await this.#explorerClient.listFundHoldings(
            request,
            toConnectCallOptions(options),
        );
        return parse(FundHoldingsPageSchema, response);
    }

    /** Reads one backstop holding by its public ID (`lot_…`). */
    async getFundLot(input: GetFundLotInput, options?: PolyesterRequestOptions): Promise<FundLot> {
        const request = parse(GetFundLotInputSchema, input);
        const response = await this.#explorerClient.getFundLot(
            request,
            toConnectCallOptions(options),
        );
        return parse(FundLotSchema, response.lot);
    }

    /** Lists public liquidation receipts, newest first. */
    async listLiquidationReceipts(
        input: ListLiquidationReceiptsInput = {},
        options?: PolyesterRequestOptions,
    ): Promise<LiquidationReceiptsPage> {
        const request = parse(ListLiquidationReceiptsInputSchema, input);
        const response = await this.#explorerClient.listLiquidationReceipts(
            request,
            toConnectCallOptions(options),
        );
        return parse(LiquidationReceiptsPageSchema, response);
    }

    /** Reads one public liquidation receipt by its public ID (`liq_…`). */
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
