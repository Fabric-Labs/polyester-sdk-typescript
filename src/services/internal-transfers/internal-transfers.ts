import { createClient, type Client } from "@connectrpc/connect";
import * as Proto from "../../gen/transfer/v1/internal_transfer_pb.js";
import type { AuthApiTransports } from "../../shared/transports.js";
import { removeUndefined } from "../../utils/remove-undefined.js";
import {
    readyCallOptions,
    toConnectCallOptions,
    type PolyesterMutationOptions,
    type PolyesterRequestOptions,
} from "../../shared/request-options.js";
import {
    type SubaccountResolver,
    resolveAccountScope,
    resolveAccountScopedInput,
} from "../subaccount-resolver.js";
import type { SdkScales } from "../../shared/decimal-surface.js";
import { parse } from "../../shared/validation.js";
import {
    AbandonInternalTransferBatchInputSchema,
    type AbandonInternalTransferBatchInput,
    BatchCreateInternalTransfersResultSchema,
    computeInternalTransferBatchRequestHash,
    createBatchCreateInternalTransfersInputSchema,
    type BatchCreateInternalTransfersInput,
    type BatchCreateInternalTransfersResult,
    createCreateInternalTransferInputSchema,
    createCreateInternalTransferResultSchema,
    type CreateInternalTransferInput,
    type CreateInternalTransferResult,
    GetInternalTransferBatchInputSchema,
    GetInternalTransferInputSchema,
    GetInternalTransferResultSchema,
    type GetInternalTransferBatchInput,
    type GetInternalTransferInput,
    type GetInternalTransferResult,
} from "./internal-transfers.schemas.js";

/**
 * Creates and reads authenticated Trading-to-Trading internal transfer requests.
 */
export class InternalTransfersService {
    #client: Client<typeof Proto.InternalTransferService>;
    #resolver?: SubaccountResolver;
    #scales: SdkScales;
    #inputSchema: ReturnType<typeof createCreateInternalTransferInputSchema>;
    #resultSchema: ReturnType<typeof createCreateInternalTransferResultSchema>;
    #batchInputSchema: ReturnType<typeof createBatchCreateInternalTransfersInputSchema>;

    constructor(
        transports: AuthApiTransports,
        resolver: SubaccountResolver | undefined,
        scales: SdkScales,
    ) {
        this.#client = createClient(Proto.InternalTransferService, transports.authApi);
        this.#resolver = resolver;
        this.#scales = scales;
        this.#inputSchema = createCreateInternalTransferInputSchema(scales);
        this.#resultSchema = createCreateInternalTransferResultSchema();
        this.#batchInputSchema = createBatchCreateInternalTransfersInputSchema(scales);
    }

    /**
     * Creates or returns an idempotent internal transfer from the resolved source account to a destination root account, subaccount, or smart-account address. The request carries asset id, a decimal quantity, and a stable idempotency key; the response includes request/transfer ids, the lifecycle `flowId`, resolved destination, and status. Rejections and failures, such as insufficient funds or a missing step-up, raise errors instead of returning a result.
     *
     * After an error that leaves the outcome open (a timeout, `ServiceUnavailableError`,
     * `RequestDeadlineExceededError`, `RateLimitError`, `InternalServerError`, or
     * `OutcomeUnknownError` with `FUNDS_LOCK_CONFLICT`), an attempt may have moved the funds: send
     * the identical input again with the same `idempotencyKey`, never with a new one. Only
     * `IDEMPOTENCY_KEY_ABANDONED` (`PreconditionFailedError`) asks for a new key: nothing moved
     * under the old one, and nothing will.
     */
    async create(
        input: CreateInternalTransferInput,
        options?: PolyesterMutationOptions,
    ): Promise<CreateInternalTransferResult> {
        const resolvedInput = resolveAccountScopedInput(input, this.#resolver);
        const callOptions = await readyCallOptions(this.#scales, options);
        const validatedInput = parse(this.#inputSchema, resolvedInput);
        const res = await this.#client.createInternalTransfer(
            removeUndefined(validatedInput),
            callOptions,
        );
        return parse(this.#resultSchema, res);
    }

    #resolveLegs(legs: BatchCreateInternalTransfersInput["legs"]) {
        return Array.isArray(legs)
            ? legs.map((leg) => ({
                  ...leg,
                  account: resolveAccountScope(leg?.account, this.#resolver),
              }))
            : legs;
    }

    /**
     * Moves up to 500 transfers together under one idempotency key and one MFA check: every leg
     * is credited, or nothing moves. Every leg passes the same checks as `create` first; if one
     * fails, or a source cannot cover its legs, the batch is `"refused"`: nothing moves, no
     * step-up is used, the legs that caused it carry their `errorCode` and the rest are
     * `"not_moved"`. `"accepted"` means every leg is credited. A batch whose outcome is not known
     * within the request is `"processing"` and completes on its own: read it with `getBatch` by
     * its `requestId`, or retry with the same key and legs. An error that leaves the outcome open
     * (a timeout, `ServiceUnavailableError`, `RequestDeadlineExceededError`, `RateLimitError`,
     * `InternalServerError`) needs that same retry, never a new key. `"refused"` is final for its
     * key: send a corrected batch, or one after a liquidation has ended, with a new one. An MFA-elevated session (an MFA
     * challenge completed in the last 30 minutes) covers the root owner moving funds between its
     * own accounts or to allowlisted destinations; any other leg needs one fresh step-up for the
     * whole batch.
     *
     * Pass explicit `account` fields on every leg when hashing and submitting across async
     * boundaries or retrying, so an active-subaccount switch cannot change which account is debited.
     */
    async batchCreate(
        input: BatchCreateInternalTransfersInput,
        options?: PolyesterMutationOptions,
    ): Promise<BatchCreateInternalTransfersResult> {
        // Resolve omitted leg accounts synchronously at call time so an active-subaccount switch
        // while awaiting catalog readiness cannot diverge from `hashBatchRequest`.
        const legs = this.#resolveLegs(input?.legs);
        const callOptions = await readyCallOptions(this.#scales, options);
        const request = parse(this.#batchInputSchema, { ...input, legs });
        const res = await this.#client.batchCreateInternalTransfers(request, callOptions);
        return parse(BatchCreateInternalTransfersResultSchema, res);
    }

    /**
     * Computes the 32-byte SHA-256 fingerprint (64 lowercase hex characters) of a batch's legs,
     * resolving omitted leg accounts with the client's active subaccount just like `batchCreate`.
     * Pass the returned hex string as `expectedRequestHash` to `getBatch` or `abandonBatch`, or
     * compare it against `result.requestHash`. Pass explicit `account` fields on every leg when
     * hashing and submitting separately or retrying so an active-subaccount switch cannot drift.
     */
    hashBatchRequest(input: Pick<BatchCreateInternalTransfersInput, "legs">): string {
        return computeInternalTransferBatchRequestHash(this.#resolveLegs(input?.legs));
    }

    /**
     * Reads a batch's current status and every leg's state by exactly one of the `requestId`
     * `batchCreate` returned or the `idempotencyKey` sent to it, for example to follow a
     * `"processing"` batch. The caller must be allowed to read the transfers of every source
     * account of the batch; by `requestId`, any other batch is a `ResourceNotFoundError`. By
     * `idempotencyKey`, scoped to the session's account or the API key that sent it, a caller who
     * has since lost the right to move a source still reads the answer it lost, a batch refused
     * before it got a `requestId` reads its refusal, an abandoned key (`abandonBatch`) reads
     * `"abandoned"`, a caller who may not read a source gets `PermissionError`
     * (`ServiceUnavailableError` while that cannot be decided yet: retry), and
     * `ResourceNotFoundError` means no batch was sent under that key. When reading by
     * `idempotencyKey`, pass `expectedRequestHash` (from `hashBatchRequest`) to guard against
     * reading a different request stored under the same key (`BATCH_REQUEST_HASH_MISMATCH`); the
     * response also carries `requestHash` when stored. Does not submit or retry the batch and
     * needs no step-up.
     */
    async getBatch(
        input: GetInternalTransferBatchInput,
        options?: PolyesterRequestOptions,
    ): Promise<BatchCreateInternalTransfersResult> {
        const request = parse(GetInternalTransferBatchInputSchema, input);
        const res = await this.#client.getInternalTransferBatch(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        return parse(BatchCreateInternalTransfersResultSchema, res);
    }

    /**
     * Makes the absence of a batch under `idempotencyKey` final. If a batch was already submitted
     * under the key, returns its outcome just like `getBatch({ idempotencyKey })` and changes
     * nothing (or throws `PreconditionFailedError` with `BATCH_REQUEST_HASH_MISMATCH` if
     * `expectedRequestHash` does not match the stored batch). Otherwise, also when the batch still
     * waits for the MFA step-up it needs, records the key as abandoned and returns
     * `{ status: "abandoned", requestId: undefined, legs: [] }`: no funds moved under the key and
     * none ever will. Every later `batchCreate` under that key throws `PreconditionFailedError`
     * (`IDEMPOTENCY_KEY_ABANDONED`), and every later `getBatch` or `abandonBatch` returns
     * `"abandoned"`. Requires no step-up.
     */
    async abandonBatch(
        input: AbandonInternalTransferBatchInput,
        options?: PolyesterRequestOptions,
    ): Promise<BatchCreateInternalTransfersResult> {
        const request = parse(AbandonInternalTransferBatchInputSchema, input);
        const res = await this.#client.abandonInternalTransferBatch(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        return parse(BatchCreateInternalTransfersResultSchema, res);
    }

    /**
     * Reads an accepted transfer of the resolved source account by exactly one of `requestId` or
     * `transferId`, and returns both IDs, the lifecycle `flowId` and the acceptance time. Use it
     * to reconcile a transfer without resubmitting it; pass `flowId` to `lifecycle.getAccountFlow`,
     * whose ledger settlement step carries the transfer ID. An unknown, pending or inaccessible
     * transfer is a `ResourceNotFoundError`, including briefly after a delegate is granted access.
     * Session JWT only; API keys are refused. Moves no money and needs no step-up.
     */
    async get(
        input: GetInternalTransferInput,
        options?: PolyesterRequestOptions,
    ): Promise<GetInternalTransferResult> {
        const resolvedInput = resolveAccountScopedInput(input, this.#resolver);
        const request = parse(GetInternalTransferInputSchema, resolvedInput);
        const res = await this.#client.getInternalTransfer(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
        return parse(GetInternalTransferResultSchema, res);
    }
}
