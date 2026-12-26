import { createClient, type Client } from "@connectrpc/connect";
import * as Proto from "../../gen/partner/v1/partner_pb.js";
import {
    toConnectCallOptions,
    type PolyesterRequestOptions,
} from "../../shared/request-options.js";
import type { PublicApiTransports } from "../../shared/transports.js";
import { parse } from "../../shared/validation.js";
import { removeUndefined } from "../../utils/remove-undefined.js";
import {
    SubmitAmbassadorApplicationInputSchema,
    SubmitBrokerApplicationInputSchema,
    type SubmitAmbassadorApplicationInput,
    type SubmitBrokerApplicationInput,
} from "./partners.schemas.js";

/**
 * Takes applications for the Quick Swap partner (broker) and ambassador programs. Public: no
 * authentication needed.
 *
 * Success only confirms receipt: it means no approval and gives no account access. Applying again
 * to a program with the same email succeeds and leaves the first application unchanged, so a call
 * whose outcome is unknown is safe to repeat. Both forms share one valid submission per 60 seconds
 * per IP address, repeats included; past it they throw `RateLimitError`, with `retryAfterMs` when
 * the server says how long to wait.
 */
export class PartnersService {
    #client: Client<typeof Proto.PartnerService>;

    constructor(transports: PublicApiTransports) {
        this.#client = createClient(Proto.PartnerService, transports.publicApi);
    }

    /**
     * Applies for the Quick Swap partner (broker) program. Success only confirms receipt, and
     * applying again with the same email leaves the first application unchanged. Limited to one
     * submission per 60 seconds per IP address, shared with `submitAmbassadorApplication`.
     */
    async submitBrokerApplication(
        input: SubmitBrokerApplicationInput,
        options?: PolyesterRequestOptions,
    ): Promise<void> {
        const request = parse(SubmitBrokerApplicationInputSchema, input);
        await this.#client.submitBrokerApplication(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
    }

    /**
     * Applies for the ambassador program. Success only confirms receipt, and applying again with
     * the same email leaves the first application unchanged. Limited to one submission per 60
     * seconds per IP address, shared with `submitBrokerApplication`.
     */
    async submitAmbassadorApplication(
        input: SubmitAmbassadorApplicationInput,
        options?: PolyesterRequestOptions,
    ): Promise<void> {
        const request = parse(SubmitAmbassadorApplicationInputSchema, input);
        await this.#client.submitAmbassadorApplication(
            removeUndefined(request),
            toConnectCallOptions(options),
        );
    }
}
