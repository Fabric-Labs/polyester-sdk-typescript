import { createClient, type Client } from "@connectrpc/connect";
import * as Proto from "../../gen/strategies/v1/strategies_pb.js";
import {
    toConnectCallOptions,
    type PolyesterRequestOptions,
} from "../../shared/request-options.js";
import type { AuthAndPublicApiTransports } from "../../shared/transports.js";
import type { PolyesterRealtime } from "../../realtime/types.js";
import { snapshotThenStream } from "../../realtime/snapshot-then-stream.js";
import { ConfigurationError } from "../../shared/errors.js";
import { compareUnsignedIntegerStrings } from "../../shared/reconciliation.js";
import {
    createSdkSubscriptionErrorContext,
    notifySubscriptionError,
} from "../../shared/subscription-errors.js";
import type { BaseSubscribeInput } from "../../shared/types.js";
import { requireCanonicalPublicId } from "../../utils/public-id.js";
import { enumLabel } from "../../shared/proto-enum-codec.js";
import { parse } from "../../shared/validation.js";
import { removeUndefined } from "../../utils/remove-undefined.js";
import { tsObjToMs } from "../../utils/time.js";
import { BotStatusCodec } from "./strategies.codecs.js";
import { isStrategyBotNewer } from "./bot-version.js";
import {
    AddBotFundsInputSchema,
    BacktestIdInputSchema,
    BotFundingChangeIdInputSchema,
    BotIdInputSchema,
    CreateStrategyInputSchema,
    DeployBotInputSchema,
    DeployProposalInputSchema,
    ExplainStrategyInputSchema,
    BotFundsReturnIdInputSchema,
    ForkStrategyInputSchema,
    GetStrategyFilmInputSchema,
    GetStrategyReferenceInputSchema,
    GetStrategyTemplateFilmInputSchema,
    ListBacktestTradesInputSchema,
    ListBotFundingChangesInputSchema,
    ListCommunityStrategiesInputSchema,
    ListingIdInputSchema,
    ListBacktestsInputSchema,
    ListBotLogsInputSchema,
    ListBotDecisionsInputSchema,
    GetBotOrderDecisionInputSchema,
    ListBotActivityHoursInputSchema,
    ListBotVersionsInputSchema,
    ListBotsInputSchema,
    ListStrategiesInputSchema,
    ListStrategyNotesRevisionsInputSchema,
    ListStrategyRevisionsInputSchema,
    ProposeDeployInputSchema,
    PublishStrategyVersionInputSchema,
    RenameStrategyInputSchema,
    ReportCommunityStrategyInputSchema,
    ResumeBotInputSchema,
    ReturnBotFundsInputSchema,
    SaveDraftVersionInputSchema,
    SaveStrategyNotesInputSchema,
    StartBacktestInputSchema,
    StopBotInputSchema,
    StrategyIdInputSchema,
    StrategyVersionInputSchema,
    formatAddBotFundsResult,
    formatBacktest,
    formatBacktestTrade,
    formatBot,
    formatBotDetails,
    formatBotFundingChange,
    formatBotFundsReturn,
    formatBotUpdate,
    formatBotLogEntry,
    formatBotOrderDecision,
    formatListBotActivityHoursResult,
    formatListBotDecisionsResult,
    formatBotVersion,
    formatCommunityStrategy,
    formatCommunityStrategySummary,
    formatCreateStrategyResult,
    formatDeployProposal,
    formatDeployStatus,
    formatExplainStrategyResult,
    formatForkStrategyResult,
    formatProposeDeployResult,
    formatRenameStrategyResult,
    formatResumeBotResult,
    formatRunScenariosResult,
    formatSaveDraftVersionResult,
    formatStartBacktestResult,
    formatStopBotResult,
    formatStrategy,
    formatStrategyBacktestListItem,
    formatStrategyDetails,
    formatStrategyListing,
    formatStrategyNotes,
    formatStrategyReference,
    formatStrategyRevision,
    formatStrategyTemplate,
    formatStrategyVersion,
    type AddBotFundsInput,
    type AddBotFundsResult,
    type CommunityStrategy,
    type CreateStrategyInput,
    type CreateStrategyResult,
    type DeployBotInput,
    type ExplainStrategyInput,
    type ExplainStrategyResult,
    type ForkStrategyInput,
    type ForkStrategyResult,
    type GetStrategyFilmInput,
    type GetStrategyReferenceInput,
    type GetStrategyTemplateFilmInput,
    type ListBacktestTradesInput,
    type ListBacktestsInput,
    type ListBotFundingChangesInput,
    type ListBotLogsInput,
    type ListBotDecisionsInput,
    type GetBotOrderDecisionInput,
    type ListBotActivityHoursInput,
    type ListStrategyBotDecisionsResult,
    type ListStrategyBotActivityHoursResult,
    type StrategyBotOrderDecision,
    type ListBotVersionsInput,
    type ListBotsInput,
    type ListCommunityStrategiesInput,
    type ListCommunityStrategiesResult,
    type ListStrategiesInput,
    type ListStrategiesResult,
    type ListStrategyBacktestTradesResult,
    type ListStrategyBacktestsResult,
    type ListStrategyBotFundingChangesResult,
    type ListStrategyBotLogsResult,
    type ListStrategyBotVersionsResult,
    type ListStrategyBotsResult,
    type ListStrategyNotesRevisionsInput,
    type ListStrategyNotesRevisionsResult,
    type ListStrategyRevisionsInput,
    type ListStrategyRevisionsResult,
    type ProposeDeployInput,
    type ProposeStrategyDeployResult,
    type PublishStrategyVersionInput,
    type RenameStrategyInput,
    type ReportCommunityStrategyInput,
    type ResumeBotInput,
    type ReturnBotFundsInput,
    type RunStrategyScenariosResult,
    type SaveDraftVersionInput,
    type SaveDraftVersionResult,
    type SaveStrategyNotesInput,
    type StartBacktestInput,
    type StartStrategyBacktestResult,
    type StopBotInput,
    type StopStrategyBotResult,
    type Strategy,
    type StrategyBacktest,
    type StrategyBacktestInput,
    type StrategyBot,
    type StrategyBotDetails,
    type StrategyBotFundingChange,
    type StrategyBotFundingChangeInput,
    type StrategyBotFundsReturn,
    type StrategyBotFundsReturnInput,
    type StrategyBotInput,
    type StrategyBotUpdate,
    type StrategyDeployProposal,
    type StrategyDeployProposalInput,
    type StrategyDeployStatus,
    type StrategyDetails,
    type StrategyInput,
    type StrategyListing,
    type StrategyListingInput,
    type StrategyNotes,
    type StrategyReference,
    type StrategyTemplate,
    type StrategyVersion,
    type StrategyVersionInput,
} from "./strategies.schemas.js";
import { formatStrategyFilm, type StrategyFilm } from "./strategy-film.schemas.js";

/** One view of a bot from `strategies.subscribeBot`. */
export type StrategyBotEvent =
    /** The bot as `getBot` reads it, sent on every (re)subscribe. */
    | ({ kind: "snapshot" } & StrategyBotDetails)
    /**
     * A newer view from the channel. It has no money card or settings, and its decisions have
     * no log lines. When `bot.botId` differs from the subscribed `botId`, a later bot took the
     * subaccount over; versions are per bot, so its versions start again.
     */
    | ({ kind: "update" } & StrategyBotUpdate);

export interface SubscribeStrategyBotInput extends BaseSubscribeInput<StrategyBotEvent> {
    /** The bot to show, read with `getBot`. */
    botId: string;
    /** The bot's own subaccount (`bot.subaccountId`), whose channel carries its updates. */
    subaccountId: string;
}

/**
 * Writes, tests, proposes and deploys trading bots of the caller's main account: save drafts of a
 * strategy as immutable versions, run their behaviour examples, backtest them, record a deploy
 * proposal, deploy it from the user's own MFA-elevated session with a wallet signature, stop or
 * resume bots, and return a stopped bot's funds to the main account. Publishes a strategy's
 * version as its community listing, and browses, forks and reports the public listings. API keys
 * need `read-strategies`, `draft-strategies`, `propose-strategy-deploy`, `stop-strategies`,
 * `resume-strategy-bots`, `fork-strategies` or `return-strategy-bot-funds`, and a key scoped to a
 * subaccount is refused (`PermissionError`); `deployBot` requires the user's own MFA-elevated
 * session, and `publishVersion`, `unpublish` and `reportCommunity` the user's own session: they
 * refuse API keys and connected-app sessions. `getReference`, `listTemplates`, `listCommunity` and
 * `getCommunity` need no credentials. Errors carry a `strategies` detail; a
 * `ServiceUnavailableError` is safe to retry unchanged.
 */
export class StrategiesService {
    #client: Client<typeof Proto.StrategiesService>;
    /** For the public reads, which take no credentials and may be cached as GETs. */
    #publicClient: Client<typeof Proto.StrategiesService>;

    #realtime: PolyesterRealtime | undefined;

    constructor(transports: AuthAndPublicApiTransports, realtime?: PolyesterRealtime) {
        this.#client = createClient(Proto.StrategiesService, transports.authApi);
        this.#publicClient = createClient(Proto.StrategiesService, transports.publicApi);
        this.#realtime = realtime;
    }

    /**
     * What bot code is written against for one runtime version: the bot API reference and skill
     * pack, then the manifest's JSON Schema, the allowed indicators and the limits once the runtime
     * catalog is available. An unknown runtime version throws `ValidationError`
     * (`RUNTIME_VERSION_UNSUPPORTED`).
     */
    async getReference(
        input: GetStrategyReferenceInput = {},
        options?: PolyesterRequestOptions,
    ): Promise<StrategyReference> {
        const request = parse(GetStrategyReferenceInputSchema, input);
        const res = await this.#publicClient.getStrategyReference(
            request,
            toConnectCallOptions(options),
        );
        return formatStrategyReference(res);
    }

    /** Lists the bot templates: starting points with a manifest and code. */
    async listTemplates(options?: PolyesterRequestOptions): Promise<StrategyTemplate[]> {
        const res = await this.#publicClient.listStrategyTemplates(
            {},
            toConnectCallOptions(options),
        );
        return res.templates.map(formatStrategyTemplate);
    }

    /**
     * Creates a strategy: blank, from a template (`templateId`) or as a copy of one of the
     * caller's versions (`versionId`), the latter two saved as revision 1. The strategy cap
     * throws `PreconditionFailedError` (`STRATEGY_CAP_REACHED`, with `strategyCap`); an unknown
     * source throws `ResourceNotFoundError` (`TEMPLATE_NOT_FOUND`, `VERSION_NOT_FOUND`); reusing
     * `idempotencyKey` for another request throws `AlreadyExistsError`. A key stays used after its
     * strategy is deleted: the same request then throws `ResourceNotFoundError`
     * (`STRATEGY_NOT_FOUND`). Needs `draft-strategies`.
     */
    async create(
        input: CreateStrategyInput,
        options?: PolyesterRequestOptions,
    ): Promise<CreateStrategyResult> {
        const request = parse(CreateStrategyInputSchema, input);
        const res = await this.#client.createStrategy(request, toConnectCallOptions(options));
        return formatCreateStrategyResult(res);
    }

    /**
     * Checks a bot and saves it as the strategy's next revision, renaming the strategy to `name`.
     * A bot with mistakes is saved too, with `valid: false` and its `errors`. A stale
     * `expectedRevision` throws `RevisionConflictError` (`DRAFT_REVISION_CONFLICT`, with
     * `revisionConflict`): read the strategy again and reapply the change. With
     * `expectedNotesRevision`, notes saved since also throw `RevisionConflictError`
     * (`NOTES_REVISION_CONFLICT`, with `notesConflict`). Needs `draft-strategies`.
     */
    async saveDraftVersion(
        input: SaveDraftVersionInput,
        options?: PolyesterRequestOptions,
    ): Promise<SaveDraftVersionResult> {
        const request = parse(SaveDraftVersionInputSchema, input);
        const res = await this.#client.saveDraftVersion(request, toConnectCallOptions(options));
        return formatSaveDraftVersionResult(res);
    }

    /**
     * Reads a strategy, its current revision's version and its notes. An unknown strategy throws
     * `ResourceNotFoundError` (`STRATEGY_NOT_FOUND`). Needs `read-strategies`.
     */
    async get(input: StrategyInput, options?: PolyesterRequestOptions): Promise<StrategyDetails> {
        const request = parse(StrategyIdInputSchema, input);
        const res = await this.#client.getStrategy(request, toConnectCallOptions(options));
        return formatStrategyDetails(res);
    }

    /** Lists the caller's strategies, most recently saved or renamed first. Needs `read-strategies`. */
    async list(
        input: ListStrategiesInput = {},
        options?: PolyesterRequestOptions,
    ): Promise<ListStrategiesResult> {
        const request = parse(ListStrategiesInputSchema, input);
        const res = await this.#client.listStrategies(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        return { strategies: res.strategies.map(formatStrategy), nextPageToken: res.nextPageToken };
    }

    /**
     * Lists a strategy's saved drafts, newest first. An unknown strategy throws `ResourceNotFoundError`
     * (`STRATEGY_NOT_FOUND`). Needs `read-strategies`.
     */
    async listRevisions(
        input: ListStrategyRevisionsInput,
        options?: PolyesterRequestOptions,
    ): Promise<ListStrategyRevisionsResult> {
        const request = parse(ListStrategyRevisionsInputSchema, input);
        const res = await this.#client.listStrategyRevisions(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        return {
            revisions: res.revisions.map(formatStrategyRevision),
            nextPageToken: res.nextPageToken,
        };
    }

    /**
     * Reads a strategy's notes: its one-line summary and Markdown body as last saved, with
     * `notesRevision` `"0"` when never saved. An unknown strategy throws `ResourceNotFoundError`
     * (`STRATEGY_NOT_FOUND`). Needs `read-strategies`.
     */
    async getNotes(
        input: StrategyInput,
        options?: PolyesterRequestOptions,
    ): Promise<StrategyNotes> {
        const request = parse(StrategyIdInputSchema, input);
        const res = await this.#client.getStrategyNotes(request, toConnectCallOptions(options));
        if (!res.notes) throw new Error("GetStrategyNotes response is missing its notes");
        return formatStrategyNotes(res.notes);
    }

    /**
     * Saves a strategy's notes as their next revision; notes equal to the current ones add none
     * and return the current revision. A stale `expectedNotesRevision` throws
     * `RevisionConflictError` (`NOTES_REVISION_CONFLICT`, with `notesConflict`): read the notes
     * again, reapply the change and save with the new revision. A stale `expectedRevision` throws
     * `RevisionConflictError` (`DRAFT_REVISION_CONFLICT`); an unknown strategy throws
     * `ResourceNotFoundError` (`STRATEGY_NOT_FOUND`); reusing `idempotencyKey` for another request
     * throws `AlreadyExistsError`. Needs `draft-strategies`.
     */
    async saveNotes(
        input: SaveStrategyNotesInput,
        options?: PolyesterRequestOptions,
    ): Promise<StrategyNotes> {
        const request = parse(SaveStrategyNotesInputSchema, input);
        const res = await this.#client.saveStrategyNotes(request, toConnectCallOptions(options));
        if (!res.notes) throw new Error("SaveStrategyNotes response is missing its notes");
        return formatStrategyNotes(res.notes);
    }

    /**
     * Lists a strategy's saved notes, newest first, with how each was saved; every revision is
     * kept. An unknown strategy throws `ResourceNotFoundError` (`STRATEGY_NOT_FOUND`). Needs
     * `read-strategies`.
     */
    async listNotesRevisions(
        input: ListStrategyNotesRevisionsInput,
        options?: PolyesterRequestOptions,
    ): Promise<ListStrategyNotesRevisionsResult> {
        const request = parse(ListStrategyNotesRevisionsInputSchema, input);
        const res = await this.#client.listStrategyNotesRevisions(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        return {
            revisions: res.revisions.map(formatStrategyNotes),
            nextPageToken: res.nextPageToken,
        };
    }

    /**
     * Renames a strategy; its revisions stay as they are. An unknown strategy throws
     * `ResourceNotFoundError` (`STRATEGY_NOT_FOUND`). Needs `draft-strategies`.
     */
    async rename(input: RenameStrategyInput, options?: PolyesterRequestOptions): Promise<Strategy> {
        const request = parse(RenameStrategyInputSchema, input);
        const res = await this.#client.renameStrategy(request, toConnectCallOptions(options));
        return formatRenameStrategyResult(res);
    }

    /**
     * Deletes a strategy and its revisions; it never stops a bot. A strategy a running bot or a
     * waiting proposal uses, or whose community listing is public, throws
     * `PreconditionFailedError` (`STRATEGY_IN_USE`), and one whose listing moderation holds
     * (`LISTING_HELD`); an unknown one throws `ResourceNotFoundError`
     * (`STRATEGY_NOT_FOUND`). Needs `draft-strategies`.
     */
    async delete(input: StrategyInput, options?: PolyesterRequestOptions): Promise<void> {
        const request = parse(StrategyIdInputSchema, input);
        await this.#client.deleteStrategy(request, toConnectCallOptions(options));
    }

    /**
     * Reads a version's manifest, code, settings form and stored check result, to start a new
     * strategy from it. An
     * unknown or expired version throws `ResourceNotFoundError` (`VERSION_NOT_FOUND`). Needs
     * `read-strategies`.
     */
    async getVersion(
        input: StrategyVersionInput,
        options?: PolyesterRequestOptions,
    ): Promise<StrategyVersion> {
        const request = parse(StrategyVersionInputSchema, input);
        const res = await this.#client.getStrategyVersion(request, toConnectCallOptions(options));
        return formatStrategyVersion(res);
    }

    /**
     * Runs a version's behaviour examples against its code, on each market's trading rules as
     * they were when the version first ran; a version always gets the same result. A market not
     * listed on the exchange throws `PreconditionFailedError` (`VERSION_INVALID`); too many runs
     * throw `RateLimitError` (`SCENARIO_RUN_LIMIT_REACHED`). Needs `draft-strategies`.
     */
    async runScenarios(
        input: StrategyVersionInput,
        options?: PolyesterRequestOptions,
    ): Promise<RunStrategyScenariosResult> {
        const request = parse(StrategyVersionInputSchema, input);
        const res = await this.#client.runScenarios(request, toConnectCallOptions(options));
        return formatRunScenariosResult(res);
    }

    /**
     * Starts a backtest of a version; poll `getBacktest` until it is `done`, `failed` or
     * `not_backtestable`. The same version, window, settings and balances, under the same fee
     * rates and platform assumptions, return the existing backtest. A bot that cannot be
     * backtested throws `PreconditionFailedError` (`NOT_BACKTESTABLE`, with
     * `notBacktestableReason`). The daily limit throws `RateLimitError` (`BACKTEST_LIMIT_REACHED`)
     * that waits until the UTC day resets; the limit on backtests at once throws it without a
     * `retryAfter`, clearing when one finishes (`backtestLimit` says which). Reusing
     * `idempotencyKey` for another request throws `AlreadyExistsError` (`IDEMPOTENCY_CONFLICT`).
     * Needs `draft-strategies`.
     */
    async startBacktest(
        input: StartBacktestInput,
        options?: PolyesterRequestOptions,
    ): Promise<StartStrategyBacktestResult> {
        const request = parse(StartBacktestInputSchema, input);
        const res = await this.#client.startBacktest(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        return formatStartBacktestResult(res);
    }

    /** Reads one backtest, with its report once `done`. Needs `read-strategies`. */
    async getBacktest(
        input: StrategyBacktestInput,
        options?: PolyesterRequestOptions,
    ): Promise<StrategyBacktest> {
        const request = parse(BacktestIdInputSchema, input);
        const res = await this.#client.getBacktest(request, toConnectCallOptions(options));
        if (!res.backtest) throw new Error("GetBacktest response is missing its backtest");
        return formatBacktest(res.backtest);
    }

    /**
     * Lists a strategy's backtests, newest first, each as a headline: those of the versions its
     * revisions saved, kept 30 days after they finish. An unknown strategy throws
     * `ResourceNotFoundError` (`STRATEGY_NOT_FOUND`). Needs `read-strategies`.
     */
    async listBacktests(
        input: ListBacktestsInput,
        options?: PolyesterRequestOptions,
    ): Promise<ListStrategyBacktestsResult> {
        const request = parse(ListBacktestsInputSchema, input);
        const res = await this.#client.listBacktests(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        return {
            backtests: res.backtests.map(formatStrategyBacktestListItem),
            nextPageToken: res.nextPageToken,
        };
    }

    /**
     * Lists every trade of a finished backtest, a page at a time, in `tradeIndex` order. A
     * backtest not yet finished throws `PreconditionFailedError` (`BACKTEST_NOT_DONE`); an unknown
     * or expired one throws `ResourceNotFoundError` (`BACKTEST_NOT_FOUND`). Needs
     * `read-strategies`.
     */
    async listBacktestTrades(
        input: ListBacktestTradesInput,
        options?: PolyesterRequestOptions,
    ): Promise<ListStrategyBacktestTradesResult> {
        const request = parse(ListBacktestTradesInputSchema, input);
        const res = await this.#client.listBacktestTrades(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        return { trades: res.trades.map(formatBacktestTrade), nextPageToken: res.nextPageToken };
    }

    /**
     * The review summary of a version with the given `settings` (or default settings when omitted):
     * what a user approves when deploying it, its effective settings, required quote funding, and
     * the matching backtest a proposal of those settings attaches. Needs `read-strategies`.
     */
    async explain(
        input: ExplainStrategyInput,
        options?: PolyesterRequestOptions,
    ): Promise<ExplainStrategyResult> {
        const request = parse(ExplainStrategyInputSchema, input);
        const res = await this.#client.explainStrategy(request, toConnectCallOptions(options));
        return formatExplainStrategyResult(res);
    }

    /**
     * Records an immutable deploy proposal of a strategy's revision and returns the `deployUrl`
     * where the user deploys it with MFA and a wallet signature; it never deploys or moves funds.
     * Refusals throw `PreconditionFailedError` with the reason in the detail, for example
     * `SCENARIOS_FAILING`, `INSUFFICIENT_FUNDS` (with `shortfall`) or `BOT_CAP_REACHED` (with
     * `botCap`); an unknown strategy or revision throws `ResourceNotFoundError` (`STRATEGY_NOT_FOUND`,
     * `REVISION_NOT_FOUND`). Needs `propose-strategy-deploy`.
     */
    async proposeDeploy(
        input: ProposeDeployInput,
        options?: PolyesterRequestOptions,
    ): Promise<ProposeStrategyDeployResult> {
        const request = parse(ProposeDeployInputSchema, input);
        const res = await this.#client.proposeDeploy(request, toConnectCallOptions(options));
        return formatProposeDeployResult(res);
    }

    /**
     * Deploys one deploy proposal of the caller from the user's own MFA-elevated session. API keys
     * and sessions a connected app holds on the user's behalf are refused (`PermissionError`); a
     * session without recent MFA throws `SessionElevationRequiredError` (`MFA_ELEVATION_REQUIRED`).
     * A deploy that creates a subaccount needs `subaccountAuthorization` signed via
     * `subaccounts.createChallenge` (otherwise throws `PreconditionFailedError` with
     * `SUBACCOUNT_AUTHORIZATION_REQUIRED`). Each call waits up to about 20 seconds; call again
     * while it answers `setting_access`, or `funding` without `wait`. With `wait`, do what it says
     * first, e.g. add `wait.address` to the internal whitelist. Safe to retry on timeout or error:
     * calling again continues the same deploy and never starts a second bot. That includes a
     * retryable `ServiceUnavailableError` (`AUTH_TEMPORARILY_UNAVAILABLE`), when this attempt moved
     * no funds, and an ended session (`AuthenticationError`, `AUTH_SESSION_ENDED`) once signed in
     * again.
     */
    async deployBot(
        input: DeployBotInput,
        options?: PolyesterRequestOptions,
    ): Promise<StrategyDeployStatus> {
        const request = parse(DeployBotInputSchema, input);
        const res = await this.#client.deployBot(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        if (!res.status) throw new Error("DeployBot response is missing its status");
        return formatDeployStatus(res.status);
    }

    /**
     * Reads where a deploy proposal is, without advancing it. A deploy only moves on through
     * `deployBot`: while this reads `setting_access`, or `funding` once any `wait` is done, call
     * `deployBot` again; from `deploying`, polling this until `live`, `failed` or `expired` is
     * enough. Needs `read-strategies`.
     */
    async getDeployStatus(
        input: StrategyDeployProposalInput,
        options?: PolyesterRequestOptions,
    ): Promise<StrategyDeployStatus> {
        const request = parse(DeployProposalInputSchema, input);
        const res = await this.#client.getDeployStatus(request, toConnectCallOptions(options));
        if (!res.status) throw new Error("GetDeployStatus response is missing its status");
        return formatDeployStatus(res.status);
    }

    /**
     * Reads a deploy proposal as its deploy page shows it: what the user approves, and where the
     * proposal is. An unknown proposal throws `ResourceNotFoundError` (`PROPOSAL_NOT_FOUND`). Needs
     * `read-strategies`.
     */
    async getDeployProposal(
        input: StrategyDeployProposalInput,
        options?: PolyesterRequestOptions,
    ): Promise<StrategyDeployProposal> {
        const request = parse(DeployProposalInputSchema, input);
        const res = await this.#client.getDeployProposal(request, toConnectCallOptions(options));
        return formatDeployProposal(res);
    }

    /** Lists the caller's bots, newest first, with how many are in each status. Needs `read-strategies`. */
    async listBots(
        input: ListBotsInput = {},
        options?: PolyesterRequestOptions,
    ): Promise<ListStrategyBotsResult> {
        const request = parse(ListBotsInputSchema, input);
        const res = await this.#client.listBots(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        return {
            bots: res.bots.map(formatBot),
            nextPageToken: res.nextPageToken,
            statusCounts: res.statusCounts.map((c) => ({
                status: enumLabel(BotStatusCodec.protoToOutput, c.status),
                count: c.count,
            })),
        };
    }

    /**
     * Reads one bot: its money rules and settings, and its recent decisions and errors. Read its
     * subaccount's balances, open orders and profit and loss by its `subaccountId`, with
     * `balances.list`, `orders.listOpen` and `profitAndLoss.get`. Needs `read-strategies`.
     */
    async getBot(
        input: StrategyBotInput,
        options?: PolyesterRequestOptions,
    ): Promise<StrategyBotDetails> {
        const request = parse(BotIdInputSchema, input);
        const res = await this.#client.getBot(request, toConnectCallOptions(options));
        return formatBotDetails(res);
    }

    /**
     * Keeps one bot's view live from its subaccount's channel,
     * `private:strategies:bot:{subaccountId}:proto`. Emits a `snapshot` from `getBot` on every
     * (re)subscribe, since missed updates may not have been recovered, then each `update` at a
     * higher version than the last view delivered for its bot; repeats and older versions are
     * dropped, and so is a snapshot older than an update already delivered.
     *
     * Versions grow per bot, not per subaccount. When a later bot takes the subaccount over, its
     * updates arrive on the same channel with `bot.botId` different from the `botId` you
     * subscribed with, and its versions start again, possibly below the first bot's: its first
     * update is always delivered. Treat such an update as a takeover and refresh the bot list.
     * Updates carry no log lines: re-read `listBotLogs` after each one. A failed
     * `getBot` goes to `onError` and is retried while retryable; updates keep arriving meanwhile.
     * Throws ValidationError when `botId` or `subaccountId` is not a canonical public ID. Needs
     * `read-strategies`.
     */
    subscribeBot(input: SubscribeStrategyBotInput): () => void {
        const realtime = this.#realtime;
        if (!realtime) {
            throw new ConfigurationError(
                "strategies.subscribeBot requires a client-owned realtime connection.",
            );
        }
        const { id: botId } = requireCanonicalPublicId("bot", input.botId, "botId");
        const { id: subaccountId } = requireCanonicalPublicId(
            "account",
            input.subaccountId,
            "subaccountId",
        );
        const channel = `private:strategies:bot:${subaccountId}:proto`;
        // Highest version delivered per bot: the channel also carries later bots of the subaccount.
        const delivered = new Map<string, string>();
        const emit = (event: StrategyBotEvent) => {
            delivered.set(event.bot.botId, event.version);
            try {
                input.onEvent(event);
            } catch (error) {
                notifySubscriptionError(
                    input.onError,
                    createSdkSubscriptionErrorContext(channel, "publication_handler", error),
                );
            }
        };
        const deliverUpdates = (updates: readonly StrategyBotUpdate[]) => {
            for (const update of updates) {
                // The consumer may unsubscribe from inside onEvent.
                if (stream.isDisposed()) return;
                const held = delivered.get(update.bot.botId);
                if (
                    held !== undefined &&
                    compareUnsignedIntegerStrings(update.version, held) <= 0
                ) {
                    continue;
                }
                emit({ kind: "update", ...update });
            }
        };
        const stream = snapshotThenStream({
            realtime,
            channel,
            schema: Proto.BotUpdateSchema,
            snapshotRetry: {
                maxAttempts: Number.POSITIVE_INFINITY,
                delayMs: 1_000,
                maxDelayMs: 8_000,
            },
            // Each update is a whole view, so they need no snapshot to apply.
            snapshotFailureMode: "live",
            // A late snapshot older than a delivered update is dropped in applySnapshot.
            liveDuringSnapshotRetry: true,
            fetchSnapshot: () => this.getBot({ botId }),
            readPublication: (update) => [formatBotUpdate(update)],
            // One update per bot is lossless: each is a whole view. Keep the highest version,
            // since updates can arrive out of order before the snapshot.
            bufferPublicationKey: (update) => update.bot.botId,
            bufferReplaces: (held, next) => isStrategyBotNewer(next, held),
            // A snapshot for the original bot cannot recover a successor.
            retainOnReconnect: (update) => update.bot.botId !== botId,
            applySnapshot: (details, buffered) => {
                const held = delivered.get(details.bot.botId);
                if (
                    held === undefined ||
                    compareUnsignedIntegerStrings(details.version, held) >= 0
                ) {
                    emit({ kind: "snapshot", ...details });
                }
                deliverUpdates(buffered);
            },
            applyLivePublications: deliverUpdates,
            onOpen: input.onOpen,
            onClose: input.onClose,
            onError: input.onError,
        });
        return () => stream.unsubscribe();
    }

    /**
     * Lists the versions a bot ran, newest run first. An unknown bot throws `ResourceNotFoundError`
     * (`BOT_NOT_FOUND`). Needs `read-strategies`.
     */
    async listBotVersions(
        input: ListBotVersionsInput,
        options?: PolyesterRequestOptions,
    ): Promise<ListStrategyBotVersionsResult> {
        const request = parse(ListBotVersionsInputSchema, input);
        const res = await this.#client.listBotVersions(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        return { versions: res.versions.map(formatBotVersion), nextPageToken: res.nextPageToken };
    }

    /**
     * Stops a bot: it makes no new decisions, and `keep_orders` leaves its open orders with its
     * subaccount while `cancel_orders` cancels them. The bot reads `stopping` until the stop
     * completes; poll `getBot`. A stopped bot throws `PreconditionFailedError`
     * (`BOT_NOT_RUNNING`), as does one already stopping in the other mode
     * (`BOT_ALREADY_STOPPING`), except `keep_orders` over a `cancel_orders` stop waiting only on
     * an unconfirmed trigger or OCO (`unconfirmed_trigger`): that durably requests taking the stop
     * over (the response keeps `mode: "cancel_orders"` until the takeover completes, and if the
     * `cancel_orders` stop completes first the takeover request ends with it). Reusing
     * `idempotencyKey` for another request throws `AlreadyExistsError`. Needs `stop-strategies`.
     */
    async stopBot(
        input: StopBotInput,
        options?: PolyesterRequestOptions,
    ): Promise<StopStrategyBotResult> {
        const request = parse(StopBotInputSchema, input);
        const res = await this.#client.stopBot(request, toConnectCallOptions(options));
        return formatStopBotResult(res);
    }

    /**
     * Resumes a `paused` bot with its state, orders and price levels as they stood when it paused,
     * on the version, limits and funds approved at deploy. Generates `idempotencyKey` when omitted;
     * pass your own key to reuse it across retries. The bot reads `paused` until its resumption is
     * reported, then `running`. Throws `PreconditionFailedError` with `BOT_NOT_PAUSED` while the
     * bot is deploying or running (including a pause not yet reported), `BOT_ALREADY_STOPPING`
     * while stopping, or `BOT_NOT_RUNNING` once stopped; reusing `idempotencyKey` for another
     * request throws `AlreadyExistsError`. Owner's own session or a main-account API key with
     * `resume-strategy-bots` (connected-app sessions are refused). Takes no MFA.
     */
    async resumeBot(
        input: ResumeBotInput,
        options?: PolyesterRequestOptions,
    ): Promise<StrategyBot> {
        const request = parse(ResumeBotInputSchema, input);
        const res = await this.#client.resumeBot(request, toConnectCallOptions(options));
        return formatResumeBotResult(res);
    }

    /**
     * Records a return of every spendable balance of a stopped bot's subaccount to the caller's
     * main account, its only destination. Returns the processing receipt immediately (replaying
     * `idempotencyKey` returns the same receipt even after completion); poll `getBotFundsReturn`
     * by `returnId` until `completed` or `nothing_moved`. It never takes what open orders hold
     * (`held`), returning it as they fill or end. A bot that may still trade throws
     * `PreconditionFailedError` (`BOT_NOT_STOPPED`). Reusing `idempotencyKey` for another bot
     * throws `AlreadyExistsError`; a `ServiceUnavailableError` is safe to retry with the same key.
     * The owner's own session or a root-scoped API key with `return-strategy-bot-funds`.
     */
    async returnBotFunds(
        input: ReturnBotFundsInput,
        options?: PolyesterRequestOptions,
    ): Promise<StrategyBotFundsReturn> {
        const request = parse(ReturnBotFundsInputSchema, input);
        const res = await this.#client.returnBotFunds(request, toConnectCallOptions(options));
        if (!res.fundsReturn) throw new Error("ReturnBotFunds response is missing its return");
        return formatBotFundsReturn(res.fundsReturn);
    }

    /**
     * Reads one of the caller's returns of a stopped bot's funds by `returnId`. An unknown return
     * throws `ResourceNotFoundError`. Needs `read-strategies`.
     */
    async getBotFundsReturn(
        input: StrategyBotFundsReturnInput,
        options?: PolyesterRequestOptions,
    ): Promise<StrategyBotFundsReturn> {
        const request = parse(BotFundsReturnIdInputSchema, input);
        const res = await this.#client.getBotFundsReturn(request, toConnectCallOptions(options));
        if (!res.fundsReturn) throw new Error("GetBotFundsReturn response is missing its return");
        return formatBotFundsReturn(res.fundsReturn);
    }

    /**
     * Reads a bot's latest funds return that has started (the one requested last) by `botId`, such
     * as to restore its status after a page reload. A return that hasn't started yet or ended with
     * nothing to return before starting is skipped: read it by `returnId` with `getBotFundsReturn`.
     * Throws `ResourceNotFoundError` when the bot has no started return. Needs `read-strategies`.
     */
    async getLatestBotFundsReturn(
        input: StrategyBotInput,
        options?: PolyesterRequestOptions,
    ): Promise<StrategyBotFundsReturn> {
        const request = parse(BotIdInputSchema, input);
        const res = await this.#client.getBotFundsReturn(request, toConnectCallOptions(options));
        if (!res.fundsReturn) throw new Error("GetBotFundsReturn response is missing its return");
        return formatBotFundsReturn(res.fundsReturn);
    }

    /**
     * Moves funds from the caller's main account into a running or paused bot, optionally raising
     * its `spend: "total"` budget (`totalBudget`). Pass `validateOnly: true` to check inputs and
     * read `requiredFunding` without recording or moving funds (throws `FUNDING_BELOW_SPEND` with
     * `detail.requiredFunding` when the quote funding does not cover the raise). A bot trading a
     * market no longer open to bots throws `PreconditionFailedError` (`MARKET_NOT_ALLOWED`, with
     * `detail.markets`), as `proposeDeploy` does. An ended session throws `AuthenticationError`
     * (`AUTH_SESSION_ENDED`): sign in again. A retryable `ServiceUnavailableError`
     * (`AUTH_TEMPORARILY_UNAVAILABLE`) means this attempt did nothing: send the same request with
     * the same `idempotencyKey`. Owner's own recently MFA-elevated session only; API keys and
     * connected-app sessions are refused.
     */
    async addBotFunds(
        input: AddBotFundsInput,
        options?: PolyesterRequestOptions,
    ): Promise<AddBotFundsResult> {
        const request = parse(AddBotFundsInputSchema, input);
        const res = await this.#client.addBotFunds(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        return formatAddBotFundsResult(res);
    }

    /**
     * Reads one of the caller's bot funding changes by `changeId` (`fch_…`). Needs
     * `read-strategies`.
     */
    async getBotFundingChange(
        input: StrategyBotFundingChangeInput,
        options?: PolyesterRequestOptions,
    ): Promise<StrategyBotFundingChange> {
        const request = parse(BotFundingChangeIdInputSchema, input);
        const res = await this.#client.getBotFundingChange(request, toConnectCallOptions(options));
        if (!res.change) throw new Error("GetBotFundingChange response is missing its change");
        return formatBotFundingChange(res.change);
    }

    /**
     * Reads a bot's latest funding change (the one requested last) by `botId`. Throws
     * `ResourceNotFoundError` when the bot has no funding changes. Needs `read-strategies`.
     */
    async getLatestBotFundingChange(
        input: StrategyBotInput,
        options?: PolyesterRequestOptions,
    ): Promise<StrategyBotFundingChange> {
        const request = parse(BotIdInputSchema, input);
        const res = await this.#client.getBotFundingChange(request, toConnectCallOptions(options));
        if (!res.change) throw new Error("GetBotFundingChange response is missing its change");
        return formatBotFundingChange(res.change);
    }

    /**
     * Lists a bot's funding changes, newest requested first. Needs `read-strategies`.
     */
    async listBotFundingChanges(
        input: ListBotFundingChangesInput,
        options?: PolyesterRequestOptions,
    ): Promise<ListStrategyBotFundingChangesResult> {
        const request = parse(ListBotFundingChangesInputSchema, input);
        const res = await this.#client.listBotFundingChanges(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        return {
            changes: res.changes.map(formatBotFundingChange),
            nextPageToken: res.nextPageToken,
        };
    }

    /**
     * Reads a bot's recent activity, oldest first: the last 20 decisions of its current deployment,
     * each with the lines its call wrote, and its last 20 errors. Older entries are not kept, and
     * each lags the bot by up to about a minute. Follow new entries with the last page's
     * `followToken`. Needs `read-strategies`.
     */
    async listBotLogs(
        input: ListBotLogsInput,
        options?: PolyesterRequestOptions,
    ): Promise<ListStrategyBotLogsResult> {
        const request = parse(ListBotLogsInputSchema, input);
        const res = await this.#client.listBotLogs(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        return {
            entries: res.entries.map(formatBotLogEntry),
            nextPageToken: res.nextPageToken,
            followToken: res.followToken,
        };
    }

    /**
     * Pages a bot's decisions that did something, newest first: each call that placed, cancelled
     * or refused orders or triggers, paused the bot, or failed. Calls that did nothing are not
     * listed; `listBotActivityHours` counts them. A decision is listed a few seconds after
     * `getBot` first shows it: merge the two by `callSeq`. The oldest decisions, past about 32 MiB
     * or 365 days, are archived and no longer listed; `archived` says from where. Needs
     * `read-strategies`.
     */
    async listBotDecisions(
        input: ListBotDecisionsInput,
        options?: PolyesterRequestOptions,
    ): Promise<ListStrategyBotDecisionsResult> {
        const request = parse(ListBotDecisionsInputSchema, input);
        const res = await this.#client.listBotDecisions(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        return formatListBotDecisionsResult(res);
    }

    /**
     * Finds the decision behind one of a bot's orders by its client order ID: the call that placed
     * it and the bot's own calls that cancelled it. Read the order itself from `orders` by the
     * same client order ID. A client order ID the bot's code didn't place throws
     * `ValidationError`. An order the bot's own limits refused is found too, and `createdBy` says
     * why. Retry only on `pending`: once the bot has stopped, an ID none of its decisions names
     * throws `ResourceNotFoundError` with `detail.code` `DECISION_NOT_FOUND`, which is final.
     * Needs `read-strategies`.
     */
    async getBotOrderDecision(
        input: GetBotOrderDecisionInput,
        options?: PolyesterRequestOptions,
    ): Promise<StrategyBotOrderDecision> {
        const request = parse(GetBotOrderDecisionInputSchema, input);
        const res = await this.#client.getBotOrderDecision(request, toConnectCallOptions(options));
        return formatBotOrderDecision(res);
    }

    /**
     * Reads what a bot did in each UTC hour of a window of at most 744 whole hours (31 days): its
     * decisions by whether they acted, failed or did nothing, its fills, and the events it
     * skipped. Hours are kept for 400 days, and counts lag the bot by up to about a minute. Needs
     * `read-strategies`.
     */
    async listBotActivityHours(
        input: ListBotActivityHoursInput,
        options?: PolyesterRequestOptions,
    ): Promise<ListStrategyBotActivityHoursResult> {
        const request = parse(ListBotActivityHoursInputSchema, input);
        const res = await this.#client.listBotActivityHours(request, toConnectCallOptions(options));
        return formatListBotActivityHoursResult(res);
    }

    /**
     * Publishes a version of one of the caller's strategies as the strategy's community listing,
     * with a title, a description and types, and starts the platform's backtest of it. A strategy
     * has one listing: publishing again shows the new version and makes a `hidden` listing
     * `public` again. The user's own session only: API keys and connected-app sessions are
     * refused (`PermissionError`). An invalid version or failing behaviour examples throw
     * `PreconditionFailedError` (`VERSION_INVALID`, `SCENARIOS_FAILING`), as do a caller without
     * a username (`USERNAME_REQUIRED`), the listing cap (`LISTING_CAP_REACHED`, with
     * `listingCap`) and the daily publish limit (`PUBLISH_LIMIT_REACHED`, with `retryAfter` when
     * the UTC day resets) and a listing moderation holds (`LISTING_HELD`). Reusing
     * `idempotencyKey` for another request throws `AlreadyExistsError` (`IDEMPOTENCY_CONFLICT`).
     */
    async publishVersion(
        input: PublishStrategyVersionInput,
        options?: PolyesterRequestOptions,
    ): Promise<StrategyListing> {
        const request = parse(PublishStrategyVersionInputSchema, input);
        const res = await this.#client.publishStrategyVersion(
            request,
            toConnectCallOptions(options),
        );
        if (!res.listing) throw new Error("PublishStrategyVersion response is missing its listing");
        return formatStrategyListing(res.listing);
    }

    /**
     * Unpublishes one of the caller's community listings: it reads `hidden`, leaves the list and
     * `getCommunity` throws `ResourceNotFoundError` for it; copies already made stay. Unpublishing
     * a `hidden` listing changes nothing; a `held` one throws `PreconditionFailedError`
     * (`LISTING_HELD`) until moderation releases it. The user's own session only. Another account's listing
     * throws `ResourceNotFoundError` (`LISTING_NOT_FOUND`).
     */
    async unpublish(
        input: StrategyListingInput,
        options?: PolyesterRequestOptions,
    ): Promise<StrategyListing> {
        const request = parse(ListingIdInputSchema, input);
        const res = await this.#client.unpublishStrategy(request, toConnectCallOptions(options));
        if (!res.listing) throw new Error("UnpublishStrategy response is missing its listing");
        return formatStrategyListing(res.listing);
    }

    /**
     * Lists the public community listings, most recently published first, optionally only those
     * of some types or trading some markets, each with its platform backtest's results. Needs no
     * credentials.
     */
    async listCommunity(
        input: ListCommunityStrategiesInput = {},
        options?: PolyesterRequestOptions,
    ): Promise<ListCommunityStrategiesResult> {
        const request = parse(ListCommunityStrategiesInputSchema, input);
        const res = await this.#publicClient.listCommunityStrategies(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        return {
            strategies: res.strategies.map(formatCommunityStrategySummary),
            nextPageToken: res.nextPageToken,
        };
    }

    /**
     * Reads one public community listing with its published version's code, manifest, settings
     * form, money rules, flow and platform backtest report. An unknown or unpublished listing
     * throws `ResourceNotFoundError` (`LISTING_NOT_FOUND`), for its author too. Needs no
     * credentials.
     */
    async getCommunity(
        input: StrategyListingInput,
        options?: PolyesterRequestOptions,
    ): Promise<CommunityStrategy> {
        const request = parse(ListingIdInputSchema, input);
        const res = await this.#publicClient.getCommunityStrategy(
            request,
            toConnectCallOptions(options),
        );
        if (!res.strategy) throw new Error("GetCommunityStrategy response is missing its strategy");
        return formatCommunityStrategy(res.strategy);
    }

    /**
     * Copies a public community listing's published version into a new strategy of the caller,
     * as its revision 1, with the listing as its `origin`; nothing the author does later changes
     * it. An unknown or unpublished listing throws `ResourceNotFoundError` (`LISTING_NOT_FOUND`);
     * the strategy cap throws `PreconditionFailedError` (`STRATEGY_CAP_REACHED`, with
     * `strategyCap`); reusing `idempotencyKey` for another request throws `AlreadyExistsError`
     * (`IDEMPOTENCY_CONFLICT`). A key stays used after its strategy is deleted: the same request
     * then throws `ResourceNotFoundError` (`STRATEGY_NOT_FOUND`). Needs `fork-strategies`;
     * connected-app sessions are refused.
     */
    async fork(
        input: ForkStrategyInput,
        options?: PolyesterRequestOptions,
    ): Promise<ForkStrategyResult> {
        const request = parse(ForkStrategyInputSchema, input);
        const res = await this.#client.forkStrategy(request, toConnectCallOptions(options));
        return formatForkStrategyResult(res);
    }

    /**
     * Reports the version of a public community listing the reader saw to moderation, and returns
     * when the report was recorded, epoch ms; reporting the same version again returns the first
     * report's time. The user's own session only. The caller's own listing throws
     * `PreconditionFailedError` (`CANNOT_REPORT_OWN_LISTING`), as does the daily limit
     * (`REPORT_LIMIT_REACHED`, with `retryAfter` when the UTC day resets); an unknown listing or
     * version throws `ResourceNotFoundError` (`LISTING_NOT_FOUND`, `VERSION_NOT_FOUND`).
     */
    async reportCommunity(
        input: ReportCommunityStrategyInput,
        options?: PolyesterRequestOptions,
    ): Promise<{ reportedAt: number | null }> {
        const request = parse(ReportCommunityStrategyInputSchema, input);
        const res = await this.#client.reportCommunityStrategy(
            request,
            toConnectCallOptions(options),
        );
        return { reportedAt: tsObjToMs(res.reportedAt) ?? null };
    }

    /**
     * Reads the explanation film of one of the caller's strategy versions with the given
     * `settings` (or default settings when omitted), or why there is none. Sent over authenticated
     * POST only. Needs `read-strategies`.
     */
    async getFilm(
        input: GetStrategyFilmInput,
        options?: PolyesterRequestOptions,
    ): Promise<StrategyFilm> {
        const request = parse(GetStrategyFilmInputSchema, input);
        const res = await this.#client.getStrategyFilm(request, toConnectCallOptions(options));
        if (!res.film) throw new Error("GetStrategyFilm response is missing its film");
        return formatStrategyFilm(res.film);
    }

    /**
     * Reads the explanation film of a bot template, or why there is none. Public: needs no
     * credentials.
     */
    async getTemplateFilm(
        input: GetStrategyTemplateFilmInput,
        options?: PolyesterRequestOptions,
    ): Promise<StrategyFilm> {
        const request = parse(GetStrategyTemplateFilmInputSchema, input);
        const res = await this.#publicClient.getStrategyTemplateFilm(
            request,
            toConnectCallOptions(options),
        );
        if (!res.film) throw new Error("GetStrategyTemplateFilm response is missing its film");
        return formatStrategyFilm(res.film);
    }

    /**
     * Reads the explanation film of a public community listing's published version, or why there
     * is none. Public: needs no credentials.
     */
    async getCommunityFilm(
        input: StrategyListingInput,
        options?: PolyesterRequestOptions,
    ): Promise<StrategyFilm> {
        const request = parse(ListingIdInputSchema, input);
        const res = await this.#publicClient.getCommunityStrategyFilm(
            request,
            toConnectCallOptions(options),
        );
        if (!res.film) throw new Error("GetCommunityStrategyFilm response is missing its film");
        return formatStrategyFilm(res.film);
    }
}
