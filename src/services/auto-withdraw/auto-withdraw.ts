import { Code, ConnectError, createClient, type Client } from "@connectrpc/connect";
import * as Proto from "../../gen/chain/withdraw/v1/auto_withdraw_pb.js";
import type { AccountScopedInput } from "../../shared/account-scope.js";
import { toPolyesterError } from "../../shared/connect-error-mapping.js";
import { PolyesterError, RevisionConflictError } from "../../shared/errors.js";
import {
    toConnectCallOptions,
    type PolyesterMutationOptions,
    type PolyesterRequestOptions,
} from "../../shared/request-options.js";
import type { AuthApiTransports } from "../../shared/transports.js";
import { parse } from "../../shared/validation.js";
import { removeUndefined } from "../../utils/remove-undefined.js";
import { type SubaccountResolver, resolveAccountScopedInput } from "../subaccount-resolver.js";
import {
    AutoWithdrawRuleSchema,
    AutoWithdrawScopedInputSchema,
    DeleteAutoWithdrawRuleInputSchema,
    GetAutoWithdrawRuleInputSchema,
    GetAutoWithdrawRunInputSchema,
    GetAutoWithdrawRunResultSchema,
    ListAutoWithdrawChecksInputSchema,
    ListAutoWithdrawChecksResultSchema,
    ListAutoWithdrawRulesResultSchema,
    ListAutoWithdrawRunsInputSchema,
    ListAutoWithdrawRunsResultSchema,
    PreviewAutoWithdrawRunsResultSchema,
    SetAutoWithdrawRuleEnabledInputSchema,
    SetAutoWithdrawRuleInputSchema,
    type AutoWithdrawRule,
    type AutoWithdrawScopedInput,
    type DeleteAutoWithdrawRuleInput,
    type GetAutoWithdrawRuleInput,
    type AutoWithdrawRun,
    type GetAutoWithdrawRunInput,
    type ListAutoWithdrawChecksInput,
    type ListAutoWithdrawChecksResult,
    type ListAutoWithdrawRunsInput,
    type ListAutoWithdrawRunsResult,
    type PreviewAutoWithdrawRunsResult,
    type SetAutoWithdrawRuleEnabledInput,
    type SetAutoWithdrawRuleInput,
} from "./auto-withdraw.schemas.js";

/**
 * A stale `expectedVersion` comes back as the withdraw `VERSION_CONFLICT` detail (older
 * servers send `CONFLICT`), or as a bare
 * `Aborted`, which the transport would otherwise surface as a retryable `TransientError`.
 * Either one becomes a `RevisionConflictError`: refetch the rule, don't retry blindly.
 */
function rethrowVersionConflict(err: unknown): never {
    const mapped = toPolyesterError(err);
    if (
        mapped instanceof PolyesterError &&
        !(mapped instanceof RevisionConflictError) &&
        ((mapped.detail?.service === "withdraw" &&
            (mapped.detail.code === "VERSION_CONFLICT" || mapped.detail.code === "CONFLICT")) ||
            (mapped.cause instanceof ConnectError &&
                mapped.cause.code === Code.Aborted &&
                mapped.cause.details.length === 0))
    ) {
        throw new RevisionConflictError(
            mapped.message || "Auto-withdraw rule changed since it was last read.",
            { cause: mapped.cause, detail: mapped.detail, status: mapped.status },
        );
    }
    throw mapped;
}

/**
 * Manages scheduled auto-withdraw rules of the root account or a subaccount: each rule pays
 * balances out on an hourly, daily, weekly, biweekly or monthly UTC slot to destinations on
 * the account's external withdraw whitelist, sweeping balances or paying fixed amounts in kind, or,
 * with a `conversion`, after the run
 * converts listed source assets into one payout asset through swaps from the account. API keys can
 * read rules, runs and previews; creating, changing or resuming a rule needs a session login with
 * withdraw rights and a fresh single-use step-up token (`stepUpToken`), while pausing or deleting
 * needs no step-up. A missing step-up throws `StepUpRequiredError` or
 * `SessionElevationRequiredError`; check `isFreshStepUpRequiredError` before retrying with a new
 * token.
 */
export class AutoWithdrawService {
    #client: Client<typeof Proto.AutoWithdrawService>;
    #resolver?: SubaccountResolver;

    constructor(transports: AuthApiTransports, resolver?: SubaccountResolver) {
        this.#client = createClient(Proto.AutoWithdrawService, transports.authApi);
        this.#resolver = resolver;
    }

    /**
     * Lists the latest version of each non-deleted rule of the account, oldest first. The list is
     * complete and needs no pagination.
     */
    async listRules(
        input: AutoWithdrawScopedInput = {},
        options?: PolyesterRequestOptions,
    ): Promise<AutoWithdrawRule[]> {
        const request = parse(AutoWithdrawScopedInputSchema, this.resolveInput(input));
        const response = await this.#client.listAutoWithdrawRules(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        return parse(ListAutoWithdrawRulesResultSchema, response).rules;
    }

    /**
     * Reads the latest version of one rule by `ruleId` (`awrl_…`). Throws
     * `PreconditionFailedError` (`AUTO_WITHDRAW_RULE_DELETED`) for a deleted rule and
     * `ResourceNotFoundError` (`AUTO_WITHDRAW_RULE_NOT_FOUND`) when no rule of the caller's
     * accounts has this ID.
     */
    async getRule(
        input: GetAutoWithdrawRuleInput,
        options?: PolyesterRequestOptions,
    ): Promise<AutoWithdrawRule> {
        const request = parse(GetAutoWithdrawRuleInputSchema, input);
        const response = await this.#client.getAutoWithdrawRule(
            request,
            toConnectCallOptions(options),
        );
        return parse(AutoWithdrawRuleSchema, response.rule);
    }

    /**
     * Creates a rule (when `ruleId` is omitted and `expectedVersion` is `0`) or replaces the
     * latest version of one (`ruleId` set with its latest `expectedVersion`), returning the new
     * version. A stale version throws `RevisionConflictError`; exceeding the account's rule limit
     * throws `PreconditionFailedError` (`AUTO_WITHDRAW_RULE_LIMIT_REACHED`, with `detail.maxRules`).
     * Requires a fresh `stepUpToken`, and with a `conversion` also the `swap` permission on the
     * account (else `PermissionError`). A conversion's swaps place spot orders, so on a subaccount
     * the policy must include `trade-spot` too, else the rule is refused with
     * `SPOT_TRADING_NOT_PERMITTED`.
     */
    async setRule(
        input: SetAutoWithdrawRuleInput,
        options?: PolyesterMutationOptions,
    ): Promise<AutoWithdrawRule> {
        const scopedInput =
            input && input.ruleId !== undefined && input.account === undefined
                ? input
                : this.resolveInput(input);
        const request = parse(SetAutoWithdrawRuleInputSchema, scopedInput);
        const response = await this.#client
            .setAutoWithdrawRule(removeUndefined(request), toConnectCallOptions(options))
            .catch(rethrowVersionConflict);
        return parse(AutoWithdrawRuleSchema, response.rule);
    }

    /**
     * Pauses (`enabled: false`) or resumes (`enabled: true`) a rule by `ruleId` (`awrl_…`),
     * keeping its schedule and destinations, and returns the latest version: a new one, or the
     * current one unchanged when the rule is already in that state. Each change creates a version,
     * so pass the latest `version` as `expectedVersion`; a stale one throws
     * `RevisionConflictError`. Pausing needs no step-up. Resuming needs a fresh `stepUpToken`,
     * checks every destination again like `setRule` (including, for a conversion rule, the `swap`
     * permission and a subaccount policy's `trade-spot`), and clears a pause the rule set itself;
     * a refusal leaves the rule paused.
     */
    async setRuleEnabled(
        input: SetAutoWithdrawRuleEnabledInput,
        options?: PolyesterMutationOptions,
    ): Promise<AutoWithdrawRule> {
        const request = parse(SetAutoWithdrawRuleEnabledInputSchema, input);
        const response = await this.#client
            .setAutoWithdrawRuleEnabled(request, toConnectCallOptions(options))
            .catch(rethrowVersionConflict);
        return parse(AutoWithdrawRuleSchema, response.rule);
    }

    /**
     * Deletes a rule by `ruleId` (`awrl_…`). It stops paying at once: a run in progress pays
     * nothing further. Requires a session login with withdraw rights on the account and no
     * step-up. A stale `expectedVersion` throws `RevisionConflictError`; a deleted rule's ID keeps
     * naming its runs and account activity.
     */
    async deleteRule(
        input: DeleteAutoWithdrawRuleInput,
        options?: PolyesterMutationOptions,
    ): Promise<void> {
        const request = parse(DeleteAutoWithdrawRuleInputSchema, input);
        await this.#client
            .deleteAutoWithdrawRule(request, toConnectCallOptions(options))
            .catch(rethrowVersionConflict);
    }

    /**
     * Previews the next run of each non-deleted rule of the account from its balances now, using
     * the same planning as the run. Each rule preview is computed independently against current
     * balances, so previews for rules sharing an asset are not additive and can sum to more than
     * the account holds: an earlier run may spend a balance first and leave less for a later one
     * (do not sum them as a total). Readable by API keys with `read-auto-withdraw`. With a USD
     * minimum on any rule, a failed price read throws a retryable error.
     */
    async previewRuns(
        input: AutoWithdrawScopedInput = {},
        options?: PolyesterRequestOptions,
    ): Promise<PreviewAutoWithdrawRunsResult> {
        const request = parse(AutoWithdrawScopedInputSchema, this.resolveInput(input));
        const response = await this.#client.previewAutoWithdrawRuns(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        return parse(PreviewAutoWithdrawRunsResultSchema, response);
    }

    /**
     * Lists the account's runs with their payouts, newest first, of every rule or of one
     * (`ruleId`, including deleted rules). Pass the previous `nextPageToken` as `pageToken` to
     * continue; an empty `nextPageToken` means no more runs.
     */
    async listRuns(
        input: ListAutoWithdrawRunsInput = {},
        options?: PolyesterRequestOptions,
    ): Promise<ListAutoWithdrawRunsResult> {
        const request = parse(ListAutoWithdrawRunsInputSchema, this.resolveInput(input));
        const response = await this.#client.listAutoWithdrawRuns(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        return parse(ListAutoWithdrawRunsResultSchema, response);
    }

    /**
     * Reads one run of the account by `runId` (`awr_…`). Throws `ResourceNotFoundError`
     * (`AUTO_WITHDRAW_RUN_NOT_FOUND`) when the account has no visible run with this ID.
     */
    async getRun(
        input: GetAutoWithdrawRunInput,
        options?: PolyesterRequestOptions,
    ): Promise<AutoWithdrawRun> {
        const request = parse(GetAutoWithdrawRunInputSchema, this.resolveInput(input));
        const response = await this.#client.getAutoWithdrawRun(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        return parse(GetAutoWithdrawRunResultSchema, response).run;
    }

    /**
     * Lists the account's scheduled checks, newest slot first, of every rule or of one (`ruleId`,
     * including deleted rules): slots that paid nothing with their decision inputs, runs started,
     * deferred and missed slots. Pass the previous `nextPageToken` as `pageToken`, with the same
     * scope, filters and time bounds, to continue; an empty `nextPageToken` means no more checks.
     * A `deferred` row can acquire its decision later, so a new traversal may differ from one
     * already passed.
     */
    async listChecks(
        input: ListAutoWithdrawChecksInput = {},
        options?: PolyesterRequestOptions,
    ): Promise<ListAutoWithdrawChecksResult> {
        const request = parse(ListAutoWithdrawChecksInputSchema, this.resolveInput(input));
        const response = await this.#client.listAutoWithdrawChecks(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        return parse(ListAutoWithdrawChecksResultSchema, response);
    }

    private resolveInput<TInput extends AccountScopedInput>(input: TInput): TInput {
        return resolveAccountScopedInput(input, this.#resolver);
    }
}
