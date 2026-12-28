import * as Proto from "../../gen/ledger/read/v1/ledger_read_pb.js";
import { createClient, type Client } from "@connectrpc/connect";
import { deliverBatch } from "../../shared/subscription-errors.js";
import { requireCanonicalPublicId } from "../../utils/public-id.js";
import * as v from "valibot";
import { parse } from "../../shared/validation.js";
import type { PolyesterRealtime } from "../../realtime/index.js";
import { type SubaccountResolver, resolveAccountScopedInput } from "../subaccount-resolver.js";
import type { BaseSubscribeInput } from "../../shared/types.js";
import type { AuthApiTransports } from "../../shared/transports.js";
import {
    toConnectCallOptions,
    type PolyesterRequestOptions,
} from "../../shared/request-options.js";
import {
    LedgerTransferSchema,
    ListTransfersInputSchema,
    type LedgerTransfer,
    type ListTransfersInput,
} from "./transfers.schemas.js";

interface SubscribeTransfersInput extends BaseSubscribeInput<LedgerTransfer> {
    accountId: string;
}

/**
 * Reads and streams ledger transfer activity for the authenticated account scope.
 */
export class TransfersService {
    #client: Client<typeof Proto.LedgerReadService>;
    #realtime: PolyesterRealtime;
    #resolver?: SubaccountResolver;

    constructor(
        transports: AuthApiTransports,
        realtime: PolyesterRealtime,
        resolver: SubaccountResolver | undefined,
    ) {
        this.#client = createClient(Proto.LedgerReadService, transports.authApi);
        this.#realtime = realtime;
        this.#resolver = resolver;
    }

    /**
     * Returns ledger transfers for the resolved account scope with limit, direction, timestamp, code, ledger, and page-token filters.
     * Without a lower time bound the pages lead through the whole transfer history. Follow
     * `nextPageToken` until it comes back empty: a page can hold fewer rows than `limit`, or none,
     * and still be followed by another.
     */
    async list(
        input: ListTransfersInput = {},
        options?: PolyesterRequestOptions,
    ): Promise<{ transfers: LedgerTransfer[]; nextPageToken: string }> {
        const resolved = resolveAccountScopedInput(input, this.#resolver);
        const validatedInput = parse(ListTransfersInputSchema, resolved);
        const res = await this.#client.listTransfers(validatedInput, toConnectCallOptions(options));
        const transfers = parse(v.array(LedgerTransferSchema), res.transfers);
        return { transfers, nextPageToken: res.nextPageToken };
    }

    /**
     * Subscribes to private ledger transfer updates on `private:ledger:transfers:{accountId}:proto` (`acc_`-prefixed `accountId`) and emits parsed transfer rows.
     * Each publication batches transfer legs, emitted one at a time; `(transferId, accountCode,
     * isDebit)` identifies a leg, and a repeated identity replaces the earlier copy: do not drop it
     * as a duplicate. The first copy of a deposit or withdrawal leg can lack its flow, chain, or
     * external address; the transfer is settled all the same.
     */
    subscribe(input: SubscribeTransfersInput): () => void {
        const { id: accountId } = requireCanonicalPublicId("account", input.accountId, "accountId");
        const channel = `private:ledger:transfers:${accountId}:proto`;
        let open = true;
        const stop = this.#realtime.connectProtoChannel({
            channel,
            schema: Proto.TransferRowBatchSchema,
            onPublication: (batch) =>
                deliverBatch(
                    channel,
                    batch.events,
                    (row) => input.onEvent(parse(LedgerTransferSchema, row)),
                    input.onError,
                    () => open,
                ),
            onConnected: input.onOpen,
            onDisconnected: input.onClose,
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
