import { create, toBinary } from "@bufbuild/protobuf";
import { base64Encode } from "@bufbuild/protobuf/wire";
import { describe, expect, it, vi } from "vitest";
import * as Proto from "../../gen/partner/v1/partner_pb.js";
import { PolicyClass, RateLimitDetailSchema } from "../../gen/polyester/ratelimit/v1/types_pb.js";
import { RateLimitError, ServiceUnavailableError, ValidationError } from "../../shared/errors.js";
import { createTransports } from "../../shared/transports.js";
import { unaryTransport } from "../../testing/service-harness.js";
import { PartnersService } from "./partners.js";
import type {
    SubmitAmbassadorApplicationInput,
    SubmitBrokerApplicationInput,
} from "./partners.types.js";

const broker: SubmitBrokerApplicationInput = {
    fullName: " Jane Doe ",
    email: "jane@example.com",
    telegram: "@jane_handle",
    companyOrProject: "Example Wallet",
    about: "A digital wallet.\n",
    quickswapIntegration: "Offer swaps in the wallet.",
};

const ambassador: SubmitAmbassadorApplicationInput = {
    name: "Jane Doe",
    email: "jane@example.com",
    telegram: "@jane_handle",
    audienceChannels: ["youtube", "x", "website_or_newsletter", "discord", "telegram", "other"],
    otherAudience: " Meetups ",
    audienceSize: "from_1k_to_10k",
    pitch: "I teach new users how swaps work.",
    links: ["https://example.com"],
};

/** A service over the real transports, whose auth provider must never be asked for a credential. */
function serviceAnswering(status: number, body: object, headers: Record<string, string> = {}) {
    const getToken = vi.fn(() => "token");
    const fetch = vi.fn(async (_url: unknown, _init?: RequestInit) =>
        Response.json(body, { status, headers }),
    );
    const transports = createTransports({
        apiUrl: "https://api.example.com",
        auth: { kind: "jwt", getToken },
        wireFormat: "json",
        fetch: fetch as unknown as typeof globalThis.fetch,
    });
    return { service: new PartnersService(transports), fetch, getToken };
}

describe("PartnersService", () => {
    it("submits a broker application unchanged and returns nothing", async () => {
        const publicApi = unaryTransport({});
        const service = new PartnersService({ publicApi: publicApi.transport });

        await expect(service.submitBrokerApplication(broker)).resolves.toBeUndefined();
        expect(publicApi.lastCall()?.method.name).toBe("SubmitBrokerApplication");
        expect(publicApi.lastCall()?.message).toEqual(broker);

        const full = {
            ...broker,
            discord: "jane",
            xProfileUrl: "https://x.com/jane",
            launchTimeframe: "Q2",
            links: ["https://example.com/a", "not a url"],
        };
        await service.submitBrokerApplication(full);
        expect(publicApi.lastCall()?.message).toEqual(full);
    });

    it("submits an ambassador application with its enum labels mapped", async () => {
        const publicApi = unaryTransport({});
        const service = new PartnersService({ publicApi: publicApi.transport });

        await expect(service.submitAmbassadorApplication(ambassador)).resolves.toBeUndefined();
        expect(publicApi.lastCall()?.method.name).toBe("SubmitAmbassadorApplication");
        expect(publicApi.lastCall()?.message).toEqual({
            ...ambassador,
            audienceChannels: [
                Proto.AudienceChannel.YOUTUBE,
                Proto.AudienceChannel.X,
                Proto.AudienceChannel.WEBSITE_OR_NEWSLETTER,
                Proto.AudienceChannel.DISCORD,
                Proto.AudienceChannel.TELEGRAM,
                Proto.AudienceChannel.OTHER,
            ],
            audienceSize: Proto.AudienceSize.FROM_1K_TO_10K,
        });
    });

    it.each([
        ["under_1k", Proto.AudienceSize.UNDER_1K],
        ["from_10k_to_100k", Proto.AudienceSize.FROM_10K_TO_100K],
        ["at_least_100k", Proto.AudienceSize.AT_LEAST_100K],
        ["not_sure_yet", Proto.AudienceSize.NOT_SURE_YET],
    ] as const)("maps audience size %s", async (audienceSize, expected) => {
        const publicApi = unaryTransport({});
        await new PartnersService({ publicApi: publicApi.transport }).submitAmbassadorApplication({
            ...ambassador,
            audienceSize,
        });
        expect(publicApi.lastCall()?.message).toMatchObject({ audienceSize: expected });
    });

    it("does not accept unspecified as an audience channel or size", async () => {
        const publicApi = unaryTransport({});
        const service = new PartnersService({ publicApi: publicApi.transport });

        await expect(
            // @ts-expect-error unspecified is not an input label.
            service.submitAmbassadorApplication({ ...ambassador, audienceSize: "unspecified" }),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(
            service.submitAmbassadorApplication({
                ...ambassador,
                // @ts-expect-error unspecified is not an input label.
                audienceChannels: ["unspecified"],
            }),
        ).rejects.toBeInstanceOf(ValidationError);
        expect(publicApi.calls).toHaveLength(0);
    });

    it("sends no credential, even from a signed-in client", async () => {
        const { service, fetch, getToken } = serviceAnswering(200, {});

        await service.submitBrokerApplication(broker);
        await service.submitAmbassadorApplication(ambassador);

        expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
            "https://api.example.com/partner.v1.PartnerService/SubmitBrokerApplication",
            "https://api.example.com/partner.v1.PartnerService/SubmitAmbassadorApplication",
        ]);
        expect(getToken).not.toHaveBeenCalled();
        for (const [, init] of fetch.mock.calls) {
            expect(init?.method).toBe("POST");
            expect(new Headers(init?.headers).has("authorization")).toBe(false);
        }
    });

    it("throws RateLimitError with the wait from the partner_application detail", async () => {
        const detail = toBinary(
            RateLimitDetailSchema,
            create(RateLimitDetailSchema, {
                policyClass: PolicyClass.PARTNER_APPLICATION,
                retryAfterMs: 42_000n,
            }),
        );
        const { service } = serviceAnswering(429, {
            code: "resource_exhausted",
            message: "rate limit exceeded",
            details: [
                { type: "polyester.ratelimit.v1.RateLimitDetail", value: base64Encode(detail) },
            ],
        });

        const error = await service.submitBrokerApplication(broker).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(RateLimitError);
        expect(error).toMatchObject({
            retryable: true,
            retryAfterMs: 42_000,
            rateLimit: { policyClass: "partner_application" },
        });
    });

    it("reads the wait from Retry-After when the refusal has no detail", async () => {
        const { service } = serviceAnswering(
            429,
            { code: "resource_exhausted", message: "rate limit exceeded" },
            { "retry-after": "60" },
        );

        const error = await service
            .submitAmbassadorApplication(ambassador)
            .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(RateLimitError);
        expect(error).toMatchObject({ retryAfterMs: 60_000 });
    });

    it.each([
        ["unavailable", 503, { code: "unavailable", message: "unavailable" }],
        ["a bare 502", 502, {}],
    ])("keeps %s retryable, since resubmitting is safe", async (_name, status, body) => {
        const { service } = serviceAnswering(status, body);

        const error = await service.submitBrokerApplication(broker).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(ServiceUnavailableError);
        expect(error).toMatchObject({ retryable: true });
    });
});
