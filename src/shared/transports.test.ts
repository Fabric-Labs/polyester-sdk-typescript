/// <reference types="node" />
import {
    Code,
    ConnectError,
    createClient,
    type Interceptor,
    type Transport,
} from "@connectrpc/connect";
import { create, toBinary, toJsonString } from "@bufbuild/protobuf";
import { readFileSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { signAsync } from "@noble/ed25519";
import { AuthErrorCode, AuthErrorDetailSchema } from "../gen/auth/v1/auth_pb.js";
import { RateLimitService } from "../gen/ratelimit/v1/ratelimit_pb.js";
import { ApiKeyService } from "../gen/auth/v1/api_keys_pb.js";
import { LendingService } from "../gen/lending/v1/lending_service_pb.js";
import {
    ErrorCode as OrderErrorCode,
    ErrorDetailSchema as OrderErrorDetailSchema,
    OrdersService,
} from "../gen/orders/v1/orders_pb.js";
import { TriggersService } from "../gen/triggers/v1/triggers_pb.js";
import {
    FailureReason,
    LimiterScope,
    PolicyClass,
    RateLimitDetailSchema,
} from "../gen/polyester/ratelimit/v1/types_pb.js";
import { createErrorMappingTransport, toPolyesterError } from "./connect-error-mapping.js";
import { toConnectCallOptions } from "./request-options.js";
import * as Proto from "../gen/marketoverview/v1/marketoverview_pb.js";
import { formatUserFacingError, isRetryableError } from "../utils/errors.js";
import {
    AlreadyExistsError,
    AuthenticationError,
    ConfigurationError,
    InternalServerError,
    NetworkError,
    NotImplementedError,
    OutcomeUnknownError,
    PolyesterError,
    PreconditionFailedError,
    RateLimitError,
    RequestTooLargeError,
    RevisionConflictError,
    ServiceUnavailableError,
    TimeoutError,
    TimestampSkewError,
    TransientError,
    ValidationError,
    WithdrawDeadlineExpiredError,
} from "./errors.js";
import {
    createApiKeyEd25519AuthHeaders,
    createTransports,
    isAbortError,
    makeFetch,
} from "./transports.js";

function bytesToHex(bytes: Uint8Array): string {
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

describe("makeFetch", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("rethrows abort errors unchanged", async () => {
        const abortError = new DOMException("Request aborted", "AbortError");
        vi.spyOn(globalThis, "fetch").mockRejectedValue(abortError);

        await expect(makeFetch()("https://api.test")).rejects.toBe(abortError);
        expect(isAbortError(abortError)).toBe(true);
    });

    it("maps AbortSignal.timeout() expiries to TimeoutError", async () => {
        const cause = new DOMException("signal timed out", "TimeoutError");
        vi.spyOn(globalThis, "fetch").mockRejectedValue(cause);

        const rejection = expect(makeFetch()("https://api.test")).rejects;
        await rejection.toBeInstanceOf(TimeoutError);
        await rejection.toMatchObject({ cause, retryable: true });
    });

    it("wraps transport failures with the original cause", async () => {
        const cause = new TypeError("Failed to fetch");
        vi.spyOn(globalThis, "fetch").mockRejectedValue(cause);

        const rejection = expect(makeFetch()("https://api.test")).rejects;
        await rejection.toBeInstanceOf(NetworkError);
        await rejection.toMatchObject({
            name: "NetworkError",
            code: "NETWORK_ERROR",
            retryable: true,
            message: "Transport request failed",
            cause,
        });
    });

    it("rejects with NetworkError when a patched fetch resolves without a response", async () => {
        vi.spyOn(globalThis, "fetch").mockResolvedValue(undefined as unknown as Response);

        const rejection = expect(makeFetch()("https://api.test")).rejects;
        await rejection.toBeInstanceOf(NetworkError);
        await rejection.toMatchObject({ retryable: true });
    });

    it("passes through real HTTP 500 responses with the body buffered", async () => {
        const response = new Response("Backend failed", {
            status: 500,
            headers: { "x-request-id": "req_0123456789" },
        });
        vi.spyOn(globalThis, "fetch").mockResolvedValue(response);

        const res = await makeFetch()("https://api.test");
        expect(response.bodyUsed).toBe(true);
        expect(res.status).toBe(500);
        expect(res.headers.get("x-request-id")).toBe("req_0123456789");
        await expect(res.text()).resolves.toBe("Backend failed");
    });
});

describe("makeFetch response body limit", () => {
    const LIMIT = 32;
    const fetchOf = (res: Response) => makeFetch(async () => res, LIMIT);

    /** A body of `count` chunks of `size` bytes, produced only as they are read. */
    function chunkedBody(count: number, size = 8) {
        const stats = { chunks: 0, canceled: false };
        const body = new ReadableStream<Uint8Array>(
            {
                pull(controller) {
                    if (stats.chunks === count) {
                        controller.close();
                        return;
                    }
                    stats.chunks++;
                    controller.enqueue(new Uint8Array(size).fill(0x78));
                },
                cancel() {
                    stats.canceled = true;
                },
            },
            { highWaterMark: 0 },
        );
        return { body, stats };
    }

    it.each([
        ["a large finite body", 10, {}],
        ["an endless body", Infinity, {}],
        ["an endless body with a misleading Content-Length", Infinity, { "content-length": "8" }],
    ])("rejects and cancels %s past the limit", async (_, count, headers) => {
        const { body, stats } = chunkedBody(count);

        const rejection = expect(
            fetchOf(new Response(body, { status: 502, headers }))("https://api.test"),
        ).rejects;
        await rejection.toBeInstanceOf(InternalServerError);
        await rejection.toMatchObject({ status: 502, retryable: false });
        expect(stats.canceled).toBe(true);
        expect(stats.chunks).toBe(LIMIT / 8 + 1);
    });

    it("rejects an oversized problem+json body without parsing it", async () => {
        const problem = JSON.stringify({ code: "TIMESTAMP_SKEW", title: "x".repeat(LIMIT) });
        const res = new Response(problem, {
            status: 401,
            headers: { "content-type": "application/problem+json" },
        });

        const rejection = expect(fetchOf(res)("https://api.test")).rejects;
        await rejection.toBeInstanceOf(InternalServerError);
        await rejection.toMatchObject({ status: 401 });
    });

    it("maps a TIMESTAMP_SKEW problem within the limit", async () => {
        const res = new Response(JSON.stringify({ code: "TIMESTAMP_SKEW" }), {
            status: 401,
            headers: { "content-type": "application/problem+json" },
        });

        await expect(fetchOf(res)("https://api.test")).rejects.toBeInstanceOf(TimestampSkewError);
    });

    it("maps an SDK_VERSION_UNSUPPORTED problem to PreconditionFailedError with its detail", async () => {
        const detail = "Update with: npm install @polyester/sdk@0.40.0";
        const res = new Response(JSON.stringify({ code: "SDK_VERSION_UNSUPPORTED", detail }), {
            status: 400,
            headers: { "content-type": "application/problem+json" },
        });

        const rejection = expect(makeFetch(async () => res)("https://api.test")).rejects;
        await rejection.toBeInstanceOf(PreconditionFailedError);
        await rejection.toMatchObject({
            message: detail,
            status: 400,
            detail: { service: "request", code: "SDK_VERSION_UNSUPPORTED" },
        });
    });

    it.each([
        ["exactly at", LIMIT / 8],
        ["just below", LIMIT / 8 - 1],
    ])("buffers an error body %s the limit whole", async (_, count) => {
        const { body } = chunkedBody(count);
        const res = await fetchOf(
            new Response(body, { status: 500, headers: { "content-type": "application/json" } }),
        )("https://api.test");

        expect(res.status).toBe(500);
        await expect(res.text()).resolves.toBe("x".repeat(count * 8));
    });

    it("passes a Connect response through unread", async () => {
        const { body, stats } = chunkedBody(Infinity);
        const original = new Response(body, {
            headers: { "content-type": "application/connect+proto" },
        });

        await expect(fetchOf(original)("https://api.test")).resolves.toBe(original);
        expect(stats.chunks).toBe(0);
    });

    it("rethrows a caller abort while the body is read", async () => {
        const controller = new AbortController();
        const body = new ReadableStream<Uint8Array>(
            {
                start(stream) {
                    stream.enqueue(new Uint8Array(8));
                    controller.signal.addEventListener("abort", () =>
                        stream.error(controller.signal.reason),
                    );
                },
            },
            { highWaterMark: 0 },
        );

        const pending = fetchOf(new Response(body, { status: 500 }))("https://api.test", {
            signal: controller.signal,
        });
        controller.abort();
        await expect(pending).rejects.toBe(controller.signal.reason);
    });

    it("rejects an over-limit response through the transports with no unhandled rejection", async () => {
        const unhandled: unknown[] = [];
        const onUnhandled = (reason: unknown) => unhandled.push(reason);
        process.on("unhandledRejection", onUnhandled);
        try {
            // Past the default limit of 1 MiB.
            const { body } = chunkedBody(17, 64 * 1024);
            // Mimics fetch instrumentation that reads a clone of every response.
            const instrumentedFetch: typeof fetch = async () => {
                const res = new Response(body, {
                    status: 502,
                    headers: { "content-type": "text/html" },
                });
                void res.clone().text();
                return res;
            };
            const { publicApi } = createTransports({
                apiUrl: "https://api.test",
                fetch: instrumentedFetch,
            });
            const client = createClient(Proto.MarketOverviewService, publicApi);

            const rejection = expect(client.listMarketOverview({})).rejects;
            await rejection.toBeInstanceOf(InternalServerError);
            await rejection.toMatchObject({ status: 502 });
            await new Promise((resolve) => setTimeout(resolve, 20));
            expect(unhandled).toEqual([]);
        } finally {
            process.off("unhandledRejection", onUnhandled);
        }
    });
});

describe("createTransports", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it.each(["https://api.devnet.polyester.com", "https://api.testnet.polyester.com"])(
        "sends side-effect-free public catalogs from %s as GET",
        async (apiUrl) => {
            const customFetch = vi
                .fn<typeof fetch>()
                .mockResolvedValue(new Response(null, { status: 500 }));
            const { publicApi } = createTransports({ apiUrl, fetch: customFetch });
            const client = createClient(RateLimitService, publicApi);

            await expect(client.getRateLimitConfig({})).rejects.toBeInstanceOf(InternalServerError);
            await expect(client.getTradingRateLimits({})).rejects.toBeInstanceOf(
                InternalServerError,
            );
            expect(customFetch.mock.calls.map(([, init]) => init?.method)).toEqual(["GET", "POST"]);
        },
    );

    it("routes requests through a custom fetch instead of the global one", async () => {
        const globalFetch = vi.spyOn(globalThis, "fetch");
        const customFetch = vi
            .fn<typeof fetch>()
            .mockResolvedValue(new Response(null, { status: 500 }));
        const { publicApi } = createTransports({ apiUrl: "https://api.test", fetch: customFetch });
        const client = createClient(Proto.MarketOverviewService, publicApi);

        await expect(client.listMarketOverview({})).rejects.toBeInstanceOf(InternalServerError);
        expect(customFetch).toHaveBeenCalledOnce();
        expect(globalFetch).not.toHaveBeenCalled();
    });

    it("preserves mapped SDK errors outside Connect's call runner", async () => {
        vi.spyOn(globalThis, "fetch").mockResolvedValue(
            new Response(
                JSON.stringify({ code: "unauthenticated", message: "Authentication required." }),
                { status: 401, headers: { "content-type": "application/json" } },
            ),
        );
        const { publicApi } = createTransports({ apiUrl: "https://api.test" });
        const client = createClient(Proto.MarketOverviewService, publicApi);

        const rejection = expect(client.listMarketOverview({})).rejects;
        await rejection.toBeInstanceOf(AuthenticationError);
        await rejection.toBeInstanceOf(PolyesterError);
    });

    it.each([
        [400, ValidationError],
        [404, NotImplementedError],
        [408, TimeoutError],
        [412, PreconditionFailedError],
        [500, InternalServerError],
        [501, NotImplementedError],
    ])("maps bare HTTP %i responses by status", async (status, expected) => {
        vi.spyOn(globalThis, "fetch").mockResolvedValue(
            new Response("nope", { status, headers: { "content-type": "text/plain" } }),
        );
        const { publicApi } = createTransports({ apiUrl: "https://api.test" });
        const client = createClient(Proto.MarketOverviewService, publicApi);

        await expect(client.listMarketOverview({})).rejects.toBeInstanceOf(expected);
    });

    it.each([
        [
            "problem+json",
            new Response(JSON.stringify({ code: "TIMESTAMP_SKEW", status: 401, title: "Skew" }), {
                status: 401,
                headers: { "content-type": "application/problem+json" },
            }),
        ],
        [
            "Connect",
            new Response(JSON.stringify({ code: "invalid_argument", message: "TIMESTAMP_SKEW" }), {
                status: 400,
                headers: { "content-type": "application/json" },
            }),
        ],
    ])("maps %s TIMESTAMP_SKEW responses to a retryable TimestampSkewError", async (_, res) => {
        vi.spyOn(globalThis, "fetch").mockResolvedValue(res);
        const { publicApi } = createTransports({ apiUrl: "https://api.test" });
        const client = createClient(Proto.MarketOverviewService, publicApi);

        const rejection = expect(client.listMarketOverview({})).rejects;
        await rejection.toBeInstanceOf(TimestampSkewError);
        await rejection.toMatchObject({ code: "TIMESTAMP_SKEW", retryable: true });
    });

    it("maps backend withdraw deadline rejections to WithdrawDeadlineExpiredError", async () => {
        vi.spyOn(globalThis, "fetch").mockResolvedValue(
            new Response(
                JSON.stringify({
                    code: "invalid_argument",
                    message: "deadline_ts_sec has expired",
                }),
                { status: 400, headers: { "content-type": "application/json" } },
            ),
        );
        const { publicApi } = createTransports({ apiUrl: "https://api.test" });
        const client = createClient(Proto.MarketOverviewService, publicApi);

        const rejection = expect(client.listMarketOverview({})).rejects;
        await rejection.toBeInstanceOf(WithdrawDeadlineExpiredError);
        await rejection.toBeInstanceOf(ValidationError);
        await rejection.toMatchObject({ code: "WITHDRAW_DEADLINE_EXPIRED", status: 400 });
    });

    it("keeps other problem+json 401 responses as AuthenticationError", async () => {
        vi.spyOn(globalThis, "fetch").mockResolvedValue(
            new Response(JSON.stringify({ code: "UNAUTHENTICATED", status: 401 }), {
                status: 401,
                headers: { "content-type": "application/problem+json" },
            }),
        );
        const { publicApi } = createTransports({ apiUrl: "https://api.test" });
        const client = createClient(Proto.MarketOverviewService, publicApi);

        await expect(client.listMarketOverview({})).rejects.toBeInstanceOf(AuthenticationError);
    });

    it("maps bare HTTP 429 responses to RateLimitError with retry-after", async () => {
        vi.spyOn(globalThis, "fetch").mockResolvedValue(
            new Response(null, { status: 429, headers: { "retry-after": "2" } }),
        );
        const { publicApi } = createTransports({ apiUrl: "https://api.test" });
        const client = createClient(Proto.MarketOverviewService, publicApi);

        const rejection = expect(client.listMarketOverview({})).rejects;
        await rejection.toBeInstanceOf(RateLimitError);
        await rejection.toMatchObject({ retryAfterMs: 2000 });
    });

    it.each([
        ["known-length", (body: string) => ({ body, length: String(body.length) })],
        [
            "chunked",
            (body: string) => ({
                body: new ReadableStream<Uint8Array>({
                    start(controller) {
                        const bytes = new TextEncoder().encode(body);
                        controller.enqueue(bytes.slice(0, 10));
                        controller.enqueue(bytes.slice(10));
                        controller.close();
                    },
                }),
                length: undefined,
            }),
        ],
    ] as const)(
        "maps a %s HTTP 413 REQUEST_TOO_LARGE problem to RequestTooLargeError",
        async (_kind, makeBody) => {
            const { body, length } = makeBody(
                JSON.stringify({
                    type: "https://polyester.dev/problems/request-too-large",
                    title: "Request Entity Too Large",
                    status: 413,
                    detail: "request too large",
                    code: "REQUEST_TOO_LARGE",
                }),
            );
            vi.spyOn(globalThis, "fetch").mockResolvedValue(
                new Response(body, {
                    status: 413,
                    headers: {
                        "content-type": "application/problem+json",
                        ...(length ? { "content-length": length } : {}),
                    },
                }),
            );
            const { publicApi } = createTransports({ apiUrl: "https://api.test" });
            const client = createClient(Proto.MarketOverviewService, publicApi);

            const rejection = expect(client.listMarketOverview({})).rejects;
            await rejection.toBeInstanceOf(RequestTooLargeError);
            await rejection.toMatchObject({
                code: "REQUEST_TOO_LARGE",
                status: 413,
                retryable: false,
            });
        },
    );

    it("maps an interceptor-added AbortSignal.timeout() to TimeoutError", async () => {
        vi.spyOn(globalThis, "fetch").mockImplementation(
            (_input, init) =>
                new Promise<Response>((_resolve, reject) => {
                    const signal = init!.signal!;
                    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
                }),
        );
        const timeoutInterceptor: Interceptor = (next) => (req) =>
            next({ ...req, signal: AbortSignal.any([req.signal, AbortSignal.timeout(5)]) });
        const { publicApi } = createTransports({
            apiUrl: "https://api.test",
            interceptors: [timeoutInterceptor],
        });
        const client = createClient(Proto.MarketOverviewService, publicApi);

        const rejection = expect(client.listMarketOverview({})).rejects;
        await rejection.toBeInstanceOf(TimeoutError);
        await rejection.toMatchObject({ code: "TIMEOUT", retryable: true });
    });

    it.each([
        { source: "timeoutMs option", options: () => ({ timeoutMs: 5 }) },
        {
            source: "caller AbortSignal.timeout()",
            options: () => ({ signal: AbortSignal.timeout(5) }),
        },
    ])("maps a $source expiry to TimeoutError", async ({ options }) => {
        vi.spyOn(globalThis, "fetch").mockImplementation(
            (_input, init) =>
                new Promise<Response>((_resolve, reject) => {
                    const signal = init!.signal!;
                    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
                }),
        );
        const { publicApi } = createTransports({ apiUrl: "https://api.test" });
        const client = createClient(Proto.MarketOverviewService, publicApi);

        const rejection = expect(
            client.listMarketOverview({}, toConnectCallOptions(options())),
        ).rejects;
        await rejection.toBeInstanceOf(TimeoutError);
        await rejection.toMatchObject({ code: "TIMEOUT", retryable: true });
    });

    it("maps canceled ConnectErrors from timeout aborts to TimeoutError", () => {
        for (const message of [
            "The operation was aborted due to timeout",
            "signal timed out",
            "The operation timed out.",
        ]) {
            const cause = ConnectError.from(new DOMException(message, "TimeoutError"));
            expect(cause.code).toBe(Code.Canceled);
            const error = toPolyesterError(cause);
            expect(error).toBeInstanceOf(TimeoutError);
            expect(error).toMatchObject({ cause });
        }
        const aborted = ConnectError.from(new DOMException("signal is aborted", "AbortError"));
        expect(toPolyesterError(aborted)).toBe(aborted);
    });

    it("passes through server-sent canceled errors that mention a timeout", () => {
        const serverCanceled = new ConnectError(
            "upstream request timed out",
            Code.Canceled,
            new Headers({ "x-request-id": "req-1" }),
        );
        expect(toPolyesterError(serverCanceled)).toBe(serverCanceled);
    });

    it("captures status from bare HTTP errors", async () => {
        vi.spyOn(globalThis, "fetch").mockResolvedValue(
            new Response("upstream error", {
                status: 500,
                headers: { "content-type": "text/plain" },
            }),
        );
        const { publicApi } = createTransports({ apiUrl: "https://api.test" });
        const client = createClient(Proto.MarketOverviewService, publicApi);

        await expect(client.listMarketOverview({})).rejects.toMatchObject({ status: 500 });
    });

    it("derives status from Connect error codes", async () => {
        vi.spyOn(globalThis, "fetch").mockResolvedValue(
            new Response(JSON.stringify({ code: "resource_exhausted", message: "Slow down." }), {
                status: 429,
                headers: { "content-type": "application/json" },
            }),
        );
        const { publicApi } = createTransports({ apiUrl: "https://api.test" });
        const client = createClient(Proto.MarketOverviewService, publicApi);

        const rejection = expect(client.listMarketOverview({})).rejects;
        await rejection.toBeInstanceOf(RateLimitError);
        await rejection.toMatchObject({ status: 429 });
    });

    it("leaves status unset for client-side failures", async () => {
        vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
        const { publicApi } = createTransports({ apiUrl: "https://api.test" });
        const client = createClient(Proto.MarketOverviewService, publicApi);

        await expect(client.listMarketOverview({})).rejects.toMatchObject({ status: undefined });
    });

    it("maps a connection dropped while reading a 200 body to a retryable NetworkError", async () => {
        vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
            const body = new ReadableStream<Uint8Array>({
                pull(controller) {
                    controller.error(new TypeError("Failed to fetch"));
                },
            });
            return new Response(body, {
                status: 200,
                headers: { "content-type": "application/proto" },
            });
        });
        const { publicApi } = createTransports({ apiUrl: "https://api.test" });
        const client = createClient(Proto.MarketOverviewService, publicApi);

        const rejection = expect(client.listMarketOverview({})).rejects;
        await rejection.toBeInstanceOf(NetworkError);
        await rejection.toMatchObject({ code: "NETWORK_ERROR", retryable: true });
    });

    it.each([
        "Failed to fetch",
        "NetworkError when attempting to fetch resource.",
        "Load failed",
        "network error",
    ])("maps Unknown ConnectErrors caused by fetch TypeError %j to NetworkError", (message) => {
        expect(toPolyesterError(ConnectError.from(new TypeError(message)))).toBeInstanceOf(
            NetworkError,
        );
    });

    it("maps Unknown ConnectErrors caused by Node/Bun socket fetch errors to NetworkError", () => {
        const undiciSocket = new TypeError("terminated", {
            cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }),
        });
        const undiciTruncated = new TypeError("terminated", {
            cause: Object.assign(
                new Error("Response body length does not match content-length header"),
                { code: "UND_ERR_RES_CONTENT_LENGTH_MISMATCH" },
            ),
        });
        const bunReset = Object.assign(
            new TypeError("ECONNRESET: The socket connection was closed unexpectedly."),
            { code: "ECONNRESET" },
        );
        const bunClosed = Object.assign(
            new Error("The socket connection was closed unexpectedly."),
            { code: "ConnectionClosed" },
        );
        const bunClosedNoCode = new Error(
            "The socket connection was closed unexpectedly. For more information, pass `verbose: true`",
        );
        for (const cause of [undiciSocket, undiciTruncated, bunReset, bunClosed, bunClosedNoCode]) {
            const mapped = toPolyesterError(ConnectError.from(cause));
            expect(mapped).toBeInstanceOf(NetworkError);
            expect((mapped as NetworkError).retryable).toBe(true);
        }
    });

    it("keeps other Unknown ConnectErrors as InternalServerError", () => {
        for (const cause of [
            new TypeError("Cannot read properties of undefined (reading 'x')"),
            new TypeError("terminated"),
            new Error("Failed to fetch"),
        ]) {
            expect(toPolyesterError(ConnectError.from(cause))).toBeInstanceOf(InternalServerError);
        }
    });

    it.each([
        {
            name: "a non-Connect error response",
            expected: ServiceUnavailableError,
            respond: (res: ServerResponse) => {
                res.writeHead(502, { "content-type": "text/html" });
                res.write("<html>");
                setTimeout(() => res.end("</html>"), 20);
            },
        },
        {
            name: "a Connect error response",
            expected: InternalServerError,
            respond: (res: ServerResponse) => {
                res.writeHead(500, { "content-type": "application/json" });
                res.end(JSON.stringify({ code: "internal", message: "boom" }));
            },
        },
        {
            name: "a 200 non-Connect response",
            expected: InternalServerError,
            respond: (res: ServerResponse) => {
                res.writeHead(200, { "content-type": "text/html" });
                res.write("<html>");
                setTimeout(() => res.end("</html>"), 20);
            },
        },
        {
            name: "a redirect response",
            expected: NetworkError,
            respond: (res: ServerResponse) => {
                res.writeHead(302, { location: "/elsewhere", "content-type": "text/html" });
                res.write("<html>");
                setTimeout(() => res.end("</html>"), 20);
            },
        },
    ])("leaves no unhandled rejection for $name", async ({ expected, respond }) => {
        // Real HTTP so Connect's post-error abort reaches the response body.
        const server = createServer((_req, res) => respond(res));
        await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
        const { port } = server.address() as { port: number };
        const unhandled: unknown[] = [];
        const onUnhandled = (reason: unknown) => unhandled.push(reason);
        process.on("unhandledRejection", onUnhandled);
        try {
            // Mimics fetch instrumentation that reads a clone of every response.
            const instrumentedFetch: typeof fetch = async (input, init) => {
                const res = await fetch(input, init);
                void res.clone().text();
                return res;
            };
            const { publicApi } = createTransports({
                apiUrl: `http://127.0.0.1:${port}`,
                wireFormat: "json",
                fetch: instrumentedFetch,
            });
            const client = createClient(Proto.MarketOverviewService, publicApi);

            await expect(client.listMarketOverview({})).rejects.toBeInstanceOf(expected);
            await new Promise((resolve) => setTimeout(resolve, 50));
            expect(unhandled).toEqual([]);
        } finally {
            process.off("unhandledRejection", onUnhandled);
            server.close();
        }
    });

    it("preserves SDK network errors outside Connect's call runner", async () => {
        vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
        const { publicApi } = createTransports({ apiUrl: "https://api.test" });
        const client = createClient(Proto.MarketOverviewService, publicApi);

        const rejection = expect(client.listMarketOverview({})).rejects;
        await rejection.toBeInstanceOf(NetworkError);
        await rejection.toBeInstanceOf(PolyesterError);
    });

    it("maps JWT provider failures to AuthenticationError", async () => {
        const cause = new Error("credential store unavailable");
        const { authApi } = createTransports({
            apiUrl: "https://api.test",
            auth: {
                kind: "jwt",
                getToken: () => {
                    throw cause;
                },
            },
        });
        const client = createClient(Proto.MarketOverviewService, authApi);

        await expect(client.listMarketOverview({})).rejects.toMatchObject({
            name: "AuthenticationError",
            code: "UNAUTHENTICATED",
            cause,
        });
    });

    it("makes JWT authentication visible to user interceptors", async () => {
        let observedAuthorization: string | null = null;
        let sentAuthorization: string | null = null;
        const inspectAndOverrideAuth: Interceptor = (next) => async (request) => {
            observedAuthorization = request.header.get("Authorization");
            request.header.set("Authorization", "Bearer overridden");
            return next(request);
        };
        vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
            sentAuthorization = new Headers(init?.headers).get("Authorization");
            return new Response(JSON.stringify({ markets: [] }), {
                headers: { "content-type": "application/json" },
            });
        });
        const { authApi } = createTransports({
            apiUrl: "https://api.test",
            wireFormat: "json",
            interceptors: [inspectAndOverrideAuth],
            auth: {
                kind: "jwt",
                getToken: () => "secret",
            },
        });
        const client = createClient(Proto.MarketOverviewService, authApi);

        await client.listMarketOverview({});

        expect(observedAuthorization).toBe("Bearer secret");
        expect(sentAuthorization).toBe("Bearer overridden");
    });

    it("rejects invalid API key material as an SDK configuration error", async () => {
        const { authApi } = createTransports({
            apiUrl: "https://api.test",
            auth: {
                kind: "api-key-ed25519",
                getKeyId: () => "ak_test",
                getSecretKey: () => new Uint8Array(64),
            },
        });
        const client = createClient(Proto.MarketOverviewService, authApi);

        await expect(client.listMarketOverview({})).rejects.toBeInstanceOf(ConfigurationError);
        await expect(client.listMarketOverview({})).rejects.toThrow(
            "API key secret key must contain exactly 32 bytes",
        );
    });

    it("signs the request after user interceptors finish mutating its message", async () => {
        const secretKey = Uint8Array.from({ length: 32 }, (_, index) => index + 1);
        const mutateMessage: Interceptor = (next) => async (request) => {
            if (
                !request.stream &&
                "symbolId" in request.message &&
                Array.isArray(request.message.symbolId)
            ) {
                request.message.symbolId.push(42);
            }
            return next(request);
        };
        let capturedHeaders: Headers | undefined;
        vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
            capturedHeaders = new Headers(init?.headers);
            return new Response(JSON.stringify({ markets: [] }), {
                headers: { "content-type": "application/json" },
            });
        });
        const { authApi } = createTransports({
            apiUrl: "https://api.test",
            wireFormat: "json",
            interceptors: [mutateMessage],
            auth: {
                kind: "api-key-ed25519",
                getKeyId: () => "ak_test",
                getSecretKey: () => secretKey,
            },
        });
        const client = createClient(Proto.MarketOverviewService, authApi);

        await client.listMarketOverview({ symbolId: [1] });

        const timestamp = capturedHeaders?.get("X-API-TIMESTAMP");
        if (!timestamp) throw new Error("Expected API key timestamp header");
        const body = new TextEncoder().encode(
            toJsonString(
                Proto.ListMarketOverviewRequestSchema,
                create(Proto.ListMarketOverviewRequestSchema, { symbolId: [1, 42] }),
            ),
        );
        const hash = await crypto.subtle.digest("SHA-256", body);
        const canonical = `${timestamp}\nPOST\n/marketoverview.v1.MarketOverviewService/ListMarketOverview\n\n${bytesToHex(
            new Uint8Array(hash),
        )}`;
        const expectedSignature = bytesToHex(
            await signAsync(new TextEncoder().encode(canonical), secretKey),
        );

        expect(capturedHeaders?.get("X-API-SIGNATURE")).toBe(expectedSignature);
    });
});

describe("createApiKeyEd25519AuthHeaders", () => {
    it("signs the canonical request with API-key credentials", async () => {
        const secretKey = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
        const body = new TextEncoder().encode("body");
        const hash = await crypto.subtle.digest("SHA-256", body.slice());
        const bodyHash = bytesToHex(new Uint8Array(hash));
        const canonical = `1234567890\nGET\n/v1/rt/subscribe\na=1&b=2&channel=private%3Atest\n${bodyHash}`;
        const expectedSignature = bytesToHex(
            await signAsync(new TextEncoder().encode(canonical), secretKey),
        );

        const headers = await createApiKeyEd25519AuthHeaders(
            {
                kind: "api-key-ed25519",
                getKeyId: () => "ak_test",
                getSecretKey: () => secretKey,
            },
            {
                url: "https://api.example.test/v1/rt/subscribe?b=2&channel=private:test&a=1",
                method: "GET",
                body,
                timestamp: "1234567890",
            },
        );

        expect(headers).toEqual({
            "X-API-KEY-ID": "ak_test",
            "X-API-TIMESTAMP": "1234567890",
            "X-API-SIGNATURE": expectedSignature,
        });
    });

    // Byte-identical to testdata/signing_query_vectors.json in the Go, Python and
    // Rust SDKs: the server's canonical query (decoded bytes sorted, then RFC 3986
    // escaped) and decoded path. Seed 00..1f, timestamp 123, GET, no body.
    const signingVectors = JSON.parse(
        readFileSync(new URL("../../testdata/signing_query_vectors.json", import.meta.url), "utf8"),
    ) as { name: string; url: string; signature_hex: string }[];
    const vectorAuth = {
        kind: "api-key-ed25519",
        getKeyId: () => "test-key",
        getSecretKey: () => Uint8Array.from({ length: 32 }, (_, i) => i),
    } as const;

    it.each(signingVectors)("matches the server signing vector $name", async (vector) => {
        const headers = await createApiKeyEd25519AuthHeaders(vectorAuth, {
            url: vector.url,
            method: "GET",
            timestamp: "123",
        });

        expect(headers["X-API-SIGNATURE"]).toBe(vector.signature_hex);
    });

    it.each([
        "https://api.example.test/x?a=1;b=2",
        "https://api.example.test/x?a=%zz",
        "https://api.example.test/x%zz",
    ])("refuses to sign %s, which the server rejects", async (url) => {
        await expect(
            createApiKeyEd25519AuthHeaders(vectorAuth, { url, method: "GET" }),
        ).rejects.toBeInstanceOf(ConfigurationError);
    });

    it("signs the method upper-cased, as the server does", async () => {
        const sign = (method: string) =>
            createApiKeyEd25519AuthHeaders(vectorAuth, {
                url: "https://api.example.test/x",
                method,
                timestamp: "123",
            });

        expect((await sign("get"))["X-API-SIGNATURE"]).toBe(signingVectors[0]!.signature_hex);
    });

    it("sends and signs a receive window right after the timestamp line", async () => {
        const secretKey = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
        const hash = await crypto.subtle.digest("SHA-256", new Uint8Array(0));
        const canonical = `1234567890\n5000\nPOST\n/v1/orders\n\n${bytesToHex(new Uint8Array(hash))}`;
        const expectedSignature = bytesToHex(
            await signAsync(new TextEncoder().encode(canonical), secretKey),
        );

        const headers = await createApiKeyEd25519AuthHeaders(
            {
                kind: "api-key-ed25519",
                getKeyId: () => "ak_test",
                getSecretKey: () => secretKey,
                recvWindow: 5000,
            },
            { url: "https://api.example.test/v1/orders", method: "POST", timestamp: "1234567890" },
        );

        expect(headers).toEqual({
            "X-API-KEY-ID": "ak_test",
            "X-API-TIMESTAMP": "1234567890",
            "X-API-RECV-WINDOW": "5000",
            "X-API-SIGNATURE": expectedSignature,
        });
    });

    it.each([1, 60_000])("accepts the receive window bound %s", async (recvWindow) => {
        const headers = await createApiKeyEd25519AuthHeaders(
            {
                kind: "api-key-ed25519",
                getKeyId: () => "ak_test",
                getSecretKey: () => new Uint8Array(32),
                recvWindow,
            },
            { url: "https://api.example.test/v1/orders", method: "POST" },
        );

        expect(headers["X-API-RECV-WINDOW"]).toBe(String(recvWindow));
    });

    it.each([0, 60_001, 1.5, Number.NaN])(
        "rejects receive window %s before signing",
        async (recvWindow) => {
            await expect(
                createApiKeyEd25519AuthHeaders(
                    {
                        kind: "api-key-ed25519",
                        getKeyId: () => "ak_test",
                        getSecretKey: () => new Uint8Array(32),
                        recvWindow,
                    },
                    { url: "https://api.example.test/v1/orders", method: "POST" },
                ),
            ).rejects.toBeInstanceOf(ConfigurationError);
        },
    );

    it("allocates strictly increasing timestamps for concurrent requests", async () => {
        const secretKey = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
        const auth = {
            kind: "api-key-ed25519",
            getKeyId: () => "ak_test",
            getSecretKey: () => secretKey,
        } as const;
        const request = { url: "https://api.example.test/v1/rt/token", method: "GET" };

        const headers = await Promise.all(
            Array.from({ length: 5 }, () => createApiKeyEd25519AuthHeaders(auth, request)),
        );

        const timestamps = headers.map((h) => Number(h["X-API-TIMESTAMP"]));
        for (let i = 1; i < timestamps.length; i++) {
            expect(timestamps[i]).toBeGreaterThan(timestamps[i - 1]!);
        }
    });

    it("waits for the clock instead of leading it by more than 500 ms in a burst", async () => {
        vi.useFakeTimers({ toFake: ["Date", "setTimeout"] });
        try {
            // A fresh module, so the burst starts from an unused timestamp counter.
            vi.resetModules();
            const { createApiKeyEd25519AuthHeaders: sign } = await import("./transports.js");
            const auth = {
                kind: "api-key-ed25519",
                getKeyId: () => "ak_test",
                getSecretKey: () => new Uint8Array(32),
            } as const;
            const request = { url: "https://api.example.test/v1/rt/token", method: "GET" };
            let settled = 0;
            const burst = Array.from({ length: 503 }, () =>
                sign(auth, request).then((headers) => {
                    settled++;
                    return { timestamp: Number(headers["X-API-TIMESTAMP"]), signedAt: Date.now() };
                }),
            );

            const unblocked = await Promise.all(burst.slice(0, 501));
            expect(settled).toBe(501);
            await vi.advanceTimersByTimeAsync(2);
            const signed = [...unblocked, ...(await Promise.all(burst.slice(501)))];

            for (let i = 1; i < signed.length; i++) {
                expect(signed[i]!.timestamp).toBeGreaterThan(signed[i - 1]!.timestamp);
            }
            expect(Math.max(...signed.map((s) => s.timestamp - s.signedAt))).toBe(500);
        } finally {
            vi.useRealTimers();
        }
    });

    it("rejects missing API-key credentials", async () => {
        await expect(
            createApiKeyEd25519AuthHeaders(
                {
                    kind: "api-key-ed25519",
                    getKeyId: () => null,
                    getSecretKey: () => null,
                },
                { url: "https://api.example.test/v1/rt/token", method: "GET" },
            ),
        ).rejects.toThrow("Missing API key ID or secret key");
    });
});

describe("isRetryableError", () => {
    it("does not retry abort errors", () => {
        const abortError = new DOMException("Request aborted", "AbortError");

        expect(isRetryableError(abortError)).toBe(false);
    });

    it("retries network errors", () => {
        const err = new NetworkError("Transport request failed", {
            cause: new TypeError("Failed to fetch"),
        });

        expect(err).toBeInstanceOf(TransientError);
        expect(isRetryableError(err)).toBe(true);
    });
});

describe("error details through transports", () => {
    afterEach(() => vi.restoreAllMocks());

    it("loads wire-format detail descriptors on demand before mapping", async () => {
        const detail = toBinary(
            AuthErrorDetailSchema,
            create(AuthErrorDetailSchema, {
                code: AuthErrorCode.AUTH_REVISION_CONFLICT,
                message: "stale",
            }),
        );
        vi.spyOn(globalThis, "fetch").mockResolvedValue(
            new Response(
                JSON.stringify({
                    code: "failed_precondition",
                    message: "stale",
                    details: [
                        {
                            type: AuthErrorDetailSchema.typeName,
                            value: btoa(String.fromCharCode(...detail)).replace(/=+$/u, ""),
                        },
                    ],
                }),
                { status: 400, headers: { "content-type": "application/json" } },
            ),
        );
        const { publicApi } = createTransports({ apiUrl: "https://api.test" });
        const error = await createClient(RateLimitService, publicApi)
            .getRateLimitConfig({})
            .catch((error: unknown) => error);

        expect(error).toBeInstanceOf(RevisionConflictError);
        expect((error as RevisionConflictError).detail).toEqual({
            service: "auth",
            code: "AUTH_REVISION_CONFLICT",
            message: "stale",
        });
    });

    it("maps a Connect AUTH_TIMESTAMP_SKEW detail to a retryable TimestampSkewError", async () => {
        const detail = toBinary(
            AuthErrorDetailSchema,
            create(AuthErrorDetailSchema, {
                code: AuthErrorCode.AUTH_TIMESTAMP_SKEW,
                message: "API key timestamp is outside the allowed window",
            }),
        );
        vi.spyOn(globalThis, "fetch").mockResolvedValue(
            new Response(
                JSON.stringify({
                    code: "unauthenticated",
                    message: "API key timestamp is outside the allowed window",
                    details: [
                        {
                            type: AuthErrorDetailSchema.typeName,
                            value: btoa(String.fromCharCode(...detail)).replace(/=+$/u, ""),
                        },
                    ],
                }),
                { status: 401, headers: { "content-type": "application/json" } },
            ),
        );
        const { publicApi } = createTransports({ apiUrl: "https://api.test" });
        const error = await createClient(RateLimitService, publicApi)
            .getRateLimitConfig({})
            .catch((error: unknown) => error);

        expect(error).toBeInstanceOf(TimestampSkewError);
        expect(error).toMatchObject({
            code: "TIMESTAMP_SKEW",
            retryable: true,
            detail: { service: "auth", code: "AUTH_TIMESTAMP_SKEW" },
        });
    });

    it("surfaces a service's RateLimitDetail on resource_exhausted ahead of Retry-After", async () => {
        const detail = toBinary(
            RateLimitDetailSchema,
            create(RateLimitDetailSchema, {
                reason: FailureReason.QUOTA_EXCEEDED,
                limit: 30n,
                remaining: 0n,
                retryAfterMs: 1_409n,
                policyVersion: 5n,
                operationId: "auth.wallet_challenge",
                policyClass: PolicyClass.AUTH_PUBLIC,
                scope: LimiterScope.AUTH_SUBJECT,
            }),
        );
        vi.spyOn(globalThis, "fetch").mockResolvedValue(
            new Response(
                JSON.stringify({
                    code: "resource_exhausted",
                    message: "rate limit exceeded",
                    details: [
                        {
                            type: RateLimitDetailSchema.typeName,
                            value: btoa(String.fromCharCode(...detail)).replace(/=+$/u, ""),
                        },
                    ],
                }),
                {
                    status: 429,
                    headers: { "content-type": "application/json", "retry-after": "2" },
                },
            ),
        );
        const { publicApi } = createTransports({ apiUrl: "https://api.test" });
        const error = await createClient(RateLimitService, publicApi)
            .getRateLimitConfig({})
            .catch((error: unknown) => error);

        expect(error).toBeInstanceOf(RateLimitError);
        expect(error).toMatchObject({
            retryAfterMs: 1_409,
            rateLimit: {
                reason: "quota_exceeded",
                remaining: "0",
                operationId: "auth.wallet_challenge",
                policyClass: "auth_public",
                scope: "auth_subject",
            },
            detail: { service: "rate_limit", code: "RATE_LIMIT_EXCEEDED" },
        });
    });

    it.each([
        ["with Retry-After", { "retry-after": "59" }, 59_000],
        ["without Retry-After", {}, undefined],
    ] as const)(
        "maps the gateway's detail-less resource_exhausted %s to RateLimitError",
        async (_kind, headers, retryAfterMs) => {
            vi.spyOn(globalThis, "fetch").mockResolvedValue(
                new Response(
                    JSON.stringify({
                        code: "resource_exhausted",
                        message: "rate limit exceeded, retry later",
                    }),
                    { status: 429, headers: { "content-type": "application/json", ...headers } },
                ),
            );
            const { publicApi } = createTransports({ apiUrl: "https://api.test" });
            const error = await createClient(RateLimitService, publicApi)
                .getRateLimitConfig({})
                .catch((error: unknown) => error);

            expect(error).toBeInstanceOf(RateLimitError);
            expect((error as RateLimitError).retryAfterMs).toBe(retryAfterMs);
            expect((error as RateLimitError).rateLimit).toBeUndefined();
        },
    );
});

describe("Retry-After on 503", () => {
    afterEach(() => vi.restoreAllMocks());

    it.each([
        [
            "a Connect unavailable body",
            JSON.stringify({ code: "unavailable", message: "temporarily unavailable" }),
            "application/json",
        ],
        ["a bare 503", null, "text/plain"],
        [
            "a gateway outage phrase",
            JSON.stringify({ code: "unknown", message: "service temporarily unavailable" }),
            "application/json",
        ],
    ] as const)("keeps the server's Retry-After on %s", async (_kind, body, contentType) => {
        vi.spyOn(globalThis, "fetch").mockImplementation(
            async () =>
                new Response(body, {
                    status: 503,
                    headers: { "content-type": contentType, "retry-after": "7" },
                }),
        );
        const { publicApi } = createTransports({ apiUrl: "https://api.test" });
        const error = await createClient(RateLimitService, publicApi)
            .getRateLimitConfig({})
            .catch((error: unknown) => error);

        expect(error).toBeInstanceOf(ServiceUnavailableError);
        expect((error as ServiceUnavailableError).retryAfterMs).toBe(7_000);
    });
});

describe("order and trigger refusals", () => {
    afterEach(() => vi.restoreAllMocks());

    const HTTP_BY_CONNECT = {
        unavailable: 503,
        aborted: 409,
        already_exists: 409,
        resource_exhausted: 429,
        failed_precondition: 400,
    } as const;
    type Answer = readonly [connect: keyof typeof HTTP_BY_CONNECT, http?: number];

    const UNAVAILABLE: Answer = ["unavailable"];
    const ABORTED: Answer = ["aborted"];
    const EXHAUSTED: Answer = ["resource_exhausted"];
    const PRECONDITION: Answer = ["failed_precondition"];

    // Each code with the status the server sends today and the one it moves to.
    const RETRYABLE: Record<string, readonly [today: Answer, next: Answer]> = {
        ORDER_MODIFY_IN_PROGRESS: [UNAVAILABLE, ABORTED],
        ORDER_PLACEMENT_PENDING: [UNAVAILABLE, ABORTED],
        TRIGGER_CONTROL_IN_PROGRESS: [UNAVAILABLE, ABORTED],
        ATTACHED_EXIT_WORKING: [PRECONDITION, ABORTED],
        OCO_EXIT_WORKING: [PRECONDITION, ABORTED],
        OVERLOADED: [["resource_exhausted", 503], EXHAUSTED],
        SETTLEMENT_BACKLOGGED: [UNAVAILABLE, EXHAUSTED],
        TRIGGER_CONTROLS_BUSY: [UNAVAILABLE, EXHAUSTED],
        CELL_BOOK_FULL: [UNAVAILABLE, EXHAUSTED],
        PAIR_BACKLOGGED: [UNAVAILABLE, EXHAUSTED],
        CELL_BACKLOGGED: [UNAVAILABLE, EXHAUSTED],
        SHARD_BACKLOGGED: [UNAVAILABLE, EXHAUSTED],
        CAPITAL_VIEW_UNAVAILABLE: [UNAVAILABLE, PRECONDITION],
        FEE_SCHEDULE_UNAVAILABLE: [UNAVAILABLE, PRECONDITION],
        POLICY_UNAVAILABLE: [UNAVAILABLE, PRECONDITION],
        RATE_LIMIT_POLICY_UNAVAILABLE: [UNAVAILABLE, PRECONDITION],
        INDEX_PRICE_STALE: [UNAVAILABLE, PRECONDITION],
        LENDING_POOL_UNAVAILABLE: [UNAVAILABLE, PRECONDITION],
        QUICKSWAP_BROKER_FEE_TERMS_UNAVAILABLE: [UNAVAILABLE, PRECONDITION],
        QUICKSWAP_BROKER_ACCOUNT_UNAVAILABLE: [UNAVAILABLE, PRECONDITION],
        QUICKSWAP_ACCOUNT_OWNER_UNKNOWN: [UNAVAILABLE, PRECONDITION],
    };
    const UNKNOWN_CODE = "A_CODE_FROM_A_NEWER_SERVER";
    const BATCH_UNKNOWN: Record<string, readonly [today: Answer, next: Answer]> = {
        ...Object.fromEntries(
            [
                "PAIR_BACKLOGGED",
                "CELL_BACKLOGGED",
                "SHARD_BACKLOGGED",
                "INDEX_PRICE_STALE",
                "LENDING_POOL_UNAVAILABLE",
                "QUICKSWAP_BROKER_FEE_TERMS_UNAVAILABLE",
                "QUICKSWAP_BROKER_ACCOUNT_UNAVAILABLE",
                "QUICKSWAP_ACCOUNT_OWNER_UNKNOWN",
            ].map((code) => [code, RETRYABLE[code]!]),
        ),
        BORROW_CAPACITY_UNAVAILABLE: [PRECONDITION, PRECONDITION],
        // It may be one of these.
        [UNKNOWN_CODE]: [UNAVAILABLE, PRECONDITION],
    };

    /** Runs the calls against a server that refuses everything with `code`, in both wire forms. */
    async function refusals(
        code: string,
        [connect, http = HTTP_BY_CONNECT[connect]]: Answer,
        calls: (clients: {
            orders: ReturnType<typeof createClient<typeof OrdersService>>;
            triggers: ReturnType<typeof createClient<typeof TriggersService>>;
        }) => Promise<unknown>[],
    ): Promise<PolyesterError[]> {
        const number = OrderErrorCode[code as keyof typeof OrderErrorCode] ?? 99_999;
        const value = toBinary(
            OrderErrorDetailSchema,
            create(OrderErrorDetailSchema, { code: number }),
        );
        const bodies = [
            {
                contentType: "application/json",
                body: {
                    code: connect,
                    message: "refused",
                    details: [
                        {
                            type: OrderErrorDetailSchema.typeName,
                            value: Buffer.from(value).toString("base64"),
                        },
                    ],
                },
            },
            {
                contentType: "application/problem+json",
                body: { code, detail: "refused", status: http, title: "Refused" },
            },
        ];
        const errors: PolyesterError[] = [];
        for (const { contentType, body } of bodies) {
            vi.spyOn(globalThis, "fetch").mockImplementation(
                async () =>
                    new Response(JSON.stringify(body), {
                        status: http,
                        headers: { "content-type": contentType, "retry-after": "3" },
                    }),
            );
            const { authApi } = createTransports({ apiUrl: "https://api.test" });
            const results = await Promise.allSettled(
                calls({
                    orders: createClient(OrdersService, authApi),
                    triggers: createClient(TriggersService, authApi),
                }),
            );
            for (const result of results) {
                if (result.status === "fulfilled") throw new Error("expected a refusal");
                expect(result.reason).toBeInstanceOf(PolyesterError);
                expect(result.reason).toMatchObject({ status: http, message: expect.any(String) });
                errors.push(result.reason as PolyesterError);
            }
        }
        return errors;
    }
    type Calls = Parameters<typeof refusals>[2];
    const singles: Calls = ({ orders, triggers }) => [
        orders.createOrder({}),
        orders.createOrderList({}),
        orders.modifyOrder({}),
        orders.cancelOrder({}),
        orders.cancelAllOrders({}),
        triggers.createTrigger({}),
        triggers.createOco({}),
        triggers.modifyTrigger({}),
        triggers.cancelTrigger({}),
        triggers.batchCancelTriggers({}),
        triggers.cancelAllTriggers({}),
        triggers.pauseTrigger({}),
        triggers.resumeTrigger({}),
    ];
    const batches: Calls = ({ orders }) => [
        orders.batchCreateOrders({}),
        orders.batchCancelOrders({}),
    ];

    const eachStatus = (codes: Record<string, readonly [Answer, Answer]>) =>
        Object.entries(codes).flatMap(([code, answers]) =>
            answers.map((answer) => [code, answer] as const),
        );

    it.each(eachStatus(RETRYABLE))(
        "%s sent as %s is retryable on a single write",
        async (code, answer) => {
            for (const error of await refusals(code, answer, singles)) {
                expect(error).toBeInstanceOf(
                    code === "OVERLOADED" ? RateLimitError : ServiceUnavailableError,
                );
                expect(isRetryableError(error)).toBe(true);
                expect(error).toMatchObject({
                    message: "refused",
                    retryAfterMs: 3_000,
                    detail: { service: "orders", code },
                });
            }
        },
    );

    it.each(
        ["ORDER_REPAIRING", "ACCOUNT_ROUTING_INVALID"].flatMap((code) => [
            [code, PRECONDITION] as const,
            [code, UNAVAILABLE] as const,
        ]),
    )("%s sent as %s is final", async (code, answer) => {
        for (const calls of [singles, batches]) {
            for (const error of await refusals(code, answer, calls)) {
                expect(error).toBeInstanceOf(PreconditionFailedError);
                expect(error.retryable).toBe(false);
            }
        }
    });

    it.each(["UNAVAILABLE", "UPSTREAM_ERROR"])(
        "%s is an unknown outcome on a write, and retryable on a read",
        async (code) => {
            for (const calls of [singles, batches]) {
                for (const error of await refusals(code, UNAVAILABLE, calls)) {
                    expect(error).toBeInstanceOf(OutcomeUnknownError);
                    expect(isRetryableError(error)).toBe(false);
                    expect(error).toMatchObject({ detail: { service: "orders", code } });
                }
            }
            const reads: Calls = ({ orders, triggers }) => [
                orders.previewOrder({}),
                triggers.getTrigger({}),
            ];
            for (const error of await refusals(code, UNAVAILABLE, reads)) {
                expect(error).toBeInstanceOf(ServiceUnavailableError);
            }
        },
    );

    it("reads a code it doesn't know as an unknown outcome at 503, and as final at 400 and 409", async () => {
        for (const error of await refusals(UNKNOWN_CODE, UNAVAILABLE, singles)) {
            expect(error).toBeInstanceOf(OutcomeUnknownError);
        }
        for (const answer of [PRECONDITION, ABORTED]) {
            for (const error of await refusals(UNKNOWN_CODE, answer, singles)) {
                expect(error).not.toBeInstanceOf(OutcomeUnknownError);
                expect(error).not.toBeInstanceOf(AlreadyExistsError);
                expect(error.retryable).toBe(false);
            }
        }
    });

    it.each(eachStatus(BATCH_UNKNOWN))(
        "%s sent as %s is an unknown outcome on a whole batch",
        async (code, answer) => {
            for (const error of await refusals(code, answer, batches)) {
                expect(error).toBeInstanceOf(OutcomeUnknownError);
                expect(isRetryableError(error)).toBe(false);
            }
        },
    );

    it.each(RETRYABLE.SETTLEMENT_BACKLOGGED!.map((answer) => [answer] as const))(
        "SETTLEMENT_BACKLOGGED sent as %s is retryable on a whole batch",
        async (answer) => {
            for (const error of await refusals("SETTLEMENT_BACKLOGGED", answer, batches)) {
                expect(error).toBeInstanceOf(ServiceUnavailableError);
                expect(isRetryableError(error)).toBe(true);
            }
        },
    );

    it("uses AlreadyExistsError only for a duplicate", async () => {
        const duplicate = "CONFLICT_DUPLICATE_CLIENT_ORDER_ID";
        for (const error of await refusals(duplicate, ["already_exists"], singles)) {
            expect(error).toBeInstanceOf(AlreadyExistsError);
        }
        for (const error of await refusals("TRIGGER_WRITE_VERSION_MISMATCH", ABORTED, singles)) {
            expect(error).toBeInstanceOf(RevisionConflictError);
        }
    });

    it("tells the user when to try again", async () => {
        const copy = async (code: string) => {
            const [error] = await refusals(code, ABORTED, singles);
            return formatUserFacingError(error, "fallback");
        };
        expect(await copy("ORDER_MODIFY_IN_PROGRESS")).toBe(
            "This can't go through right now. Try again in a moment.",
        );
        expect(await copy("OVERLOADED")).toBe(
            "This can't go through right now. Try again in a moment.",
        );
        expect(await copy("OCO_EXIT_WORKING")).toBe(
            "An exit order is still working. Try again once it ends.",
        );
        expect(await copy("CELL_BOOK_FULL")).toBe(
            "This service is temporarily unavailable. Try again in a few minutes.",
        );
    });
});

describe("server timeouts on non-idempotent writes", () => {
    afterEach(() => vi.restoreAllMocks());

    const connectDeadline = {
        body: JSON.stringify({ code: "deadline_exceeded", message: "context deadline exceeded" }),
        contentType: "application/json",
    };
    const edgePage = { body: "error code: 504", contentType: "text/plain" };
    const jsonGateway = {
        body: JSON.stringify({ message: "Gateway Timeout" }),
        contentType: "application/json",
    };
    const edge502Html = {
        body: "<html><body>502 Bad Gateway</body></html>",
        contentType: "text/html",
    };
    const edge502Text = { body: "error code: 502", contentType: "text/plain" };

    function mockStatus(
        status: number,
        { body, contentType }: { body: string; contentType: string },
    ) {
        vi.spyOn(globalThis, "fetch").mockImplementation(
            async () => new Response(body, { status, headers: { "content-type": contentType } }),
        );
        return createTransports({ apiUrl: "https://api.test" }).publicApi;
    }

    function mock504(response: { body: string; contentType: string }) {
        return mockStatus(504, response);
    }

    function answer504(response: { body: string; contentType: string }) {
        return createClient(ApiKeyService, mock504(response));
    }

    it.each([
        ["deadline_exceeded", connectDeadline],
        ["an edge 504 page", edgePage],
        ["a JSON 504 without a Connect code", jsonGateway],
    ] as const)("reports %s on CreateApiKey as an unknown outcome", async (_kind, response) => {
        const error = await answer504(response)
            .createApiKey({})
            .catch((error: unknown) => error);

        expect(error).toBeInstanceOf(OutcomeUnknownError);
        expect((error as OutcomeUnknownError).retryable).toBe(false);
        expect((error as OutcomeUnknownError).status).toBe(504);
        const connectError = (error as OutcomeUnknownError).cause as {
            cause?: { metadata?: Headers };
        };
        expect(connectError.cause?.metadata?.has("x-polyester-sdk-http-status")).toBe(false);
    });

    it.each([
        ["deadline_exceeded", connectDeadline],
        ["an edge 504 page", edgePage],
    ] as const)(
        "reports %s on order and trigger writes as an unknown outcome",
        async (_kind, response) => {
            const orders = createClient(OrdersService, mock504(response));
            const triggers = createClient(TriggersService, mock504(response));
            const calls = [
                orders.createOrder({}),
                orders.batchCreateOrders({}),
                orders.modifyOrder({}),
                orders.batchReplaceOrders({}),
                orders.cancelOrder({}),
                orders.batchCancelOrders({}),
                orders.cancelAllOrders({}),
                orders.cancelAllAfter({}),
                triggers.createTrigger({}),
                triggers.createOco({}),
                triggers.modifyTrigger({}),
                triggers.cancelTrigger({}),
                triggers.batchCancelTriggers({}),
                triggers.cancelAllTriggers({}),
                triggers.cancelOco({}),
                triggers.pauseTrigger({}),
                triggers.resumeTrigger({}),
            ];

            for (const error of await Promise.all(
                calls.map((call) => call.catch((e: unknown) => e)),
            )) {
                expect(error).toBeInstanceOf(OutcomeUnknownError);
            }
            const preview = await orders.previewOrder({}).catch((e: unknown) => e);
            expect(preview).not.toBeInstanceOf(OutcomeUnknownError);
        },
    );

    it.each([
        ["an HTML edge 502 page", edge502Html],
        ["a plain-text edge 502 page", edge502Text],
    ] as const)(
        "reports %s on order writes as OutcomeUnknownError while keeping PreviewOrder retryable",
        async (_kind, response) => {
            const transport = mockStatus(502, response);
            const orders = createClient(OrdersService, transport);

            for (const call of [
                orders.createOrder({}),
                orders.modifyOrder({}),
                orders.cancelOrder({}),
                orders.batchCreateOrders({}),
                orders.batchReplaceOrders({}),
            ]) {
                const error = await call.catch((e: unknown) => e);
                expect(error).toBeInstanceOf(OutcomeUnknownError);
                expect((error as OutcomeUnknownError).retryable).toBe(false);
                expect((error as OutcomeUnknownError).status).toBe(502);
            }

            const preview = await orders.previewOrder({}).catch((e: unknown) => e);
            expect(preview).toBeInstanceOf(ServiceUnavailableError);
            expect((preview as ServiceUnavailableError).retryable).toBe(true);
            expect((preview as ServiceUnavailableError).status).toBe(502);
        },
    );

    it("reports a 503 without an error code on CreateOrder as an unknown outcome", async () => {
        const transport = mockStatus(503, {
            body: JSON.stringify({
                code: "unavailable",
                message: "order admission temporarily unavailable",
            }),
            contentType: "application/json",
        });
        const orders = createClient(OrdersService, transport);

        const error = await orders.createOrder({}).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(OutcomeUnknownError);
        expect(error).toMatchObject({ retryable: false, status: 503 });
        // Reading changes nothing.
        const preview = await orders.previewOrder({}).catch((e: unknown) => e);
        expect(preview).toBeInstanceOf(ServiceUnavailableError);
    });

    describe("a refused write that may have been applied", () => {
        /** A 503 as the server sends it, with one error detail and `Retry-After: 5`. */
        function mockUnavailable(typeName: string, value: Uint8Array) {
            vi.spyOn(globalThis, "fetch").mockImplementation(
                async () =>
                    new Response(
                        JSON.stringify({
                            code: "unavailable",
                            message: "busy",
                            details: [
                                { type: typeName, value: Buffer.from(value).toString("base64") },
                            ],
                        }),
                        {
                            status: 503,
                            headers: { "content-type": "application/json", "retry-after": "5" },
                        },
                    ),
            );
            const { publicApi } = createTransports({ apiUrl: "https://api.test" });
            return {
                orders: createClient(OrdersService, publicApi),
                triggers: createClient(TriggersService, publicApi),
                lending: createClient(LendingService, publicApi),
                apiKeys: createClient(ApiKeyService, publicApi),
            };
        }
        const mockRateLimiterOutage = () =>
            mockUnavailable(
                RateLimitDetailSchema.typeName,
                toBinary(
                    RateLimitDetailSchema,
                    create(RateLimitDetailSchema, { reason: FailureReason.AUTHORITY_UNAVAILABLE }),
                ),
            );
        const caught = (call: Promise<unknown>) => call.catch((e: unknown) => e);

        it("reports a rate limiter outage on writes as an unknown outcome", async () => {
            const { orders, triggers, lending } = mockRateLimiterOutage();

            for (const call of [
                orders.createOrder({}),
                orders.createOrderList({}),
                orders.batchCreateOrders({}),
                triggers.createTrigger({}),
                lending.supply({}),
            ]) {
                const error = await caught(call);
                expect(error).toBeInstanceOf(OutcomeUnknownError);
                expect(isRetryableError(error)).toBe(false);
                expect(error).toMatchObject({
                    status: 503,
                    detail: {
                        service: "rate_limit",
                        rateLimit: { reason: "authority_unavailable" },
                    },
                });
            }
        });

        it("keeps a rate limiter outage on a read retryable, and not a rate limit", async () => {
            const { orders, apiKeys } = mockRateLimiterOutage();

            for (const call of [orders.previewOrder({}), apiKeys.listApiKeys({})]) {
                const error = await caught(call);
                expect(error).toBeInstanceOf(ServiceUnavailableError);
                expect(error).toMatchObject({ retryable: true, retryAfterMs: 5_000 });
            }
        });

        it("keeps a batch refused before any item was read retryable", async () => {
            const { orders } = mockUnavailable(
                AuthErrorDetailSchema.typeName,
                toBinary(
                    AuthErrorDetailSchema,
                    create(AuthErrorDetailSchema, {
                        code: AuthErrorCode.AUTH_TEMPORARILY_UNAVAILABLE,
                    }),
                ),
            );

            const error = await caught(orders.batchCreateOrders({}));
            expect(error).toBeInstanceOf(ServiceUnavailableError);
        });
    });

    it("keeps deadline_exceeded on a read retryable", async () => {
        const error = await answer504(connectDeadline)
            .listApiKeys({})
            .catch((error: unknown) => error);

        expect(error).toBeInstanceOf(TimeoutError);
    });

    it("reports a client-side timeout on order, trigger, api-key, and lending writes as OutcomeUnknownError", async () => {
        vi.spyOn(globalThis, "fetch").mockImplementation(
            (_input, init) =>
                new Promise<Response>((_resolve, reject) => {
                    const abort = () => {
                        reject(init?.signal?.reason ?? new DOMException("Aborted", "AbortError"));
                    };
                    if (init?.signal?.aborted) abort();
                    else init?.signal?.addEventListener("abort", abort, { once: true });
                }),
        );
        const transport = createTransports({
            apiUrl: "https://api.example.test",
            auth: { kind: "jwt", getToken: () => "tok" },
        }).authApi;
        const orders = createClient(OrdersService, transport);
        const triggers = createClient(TriggersService, transport);
        const apiKeys = createClient(ApiKeyService, transport);
        const lending = createClient(LendingService, transport);

        const writeErrors = await Promise.all(
            [
                orders.createOrder({}, toConnectCallOptions({ timeoutMs: 10 })),
                triggers.createTrigger({}, toConnectCallOptions({ timeoutMs: 10 })),
                apiKeys.createApiKey({}, toConnectCallOptions({ timeoutMs: 10 })),
                lending.supply({}, toConnectCallOptions({ timeoutMs: 10 })),
                lending.withdraw({}, toConnectCallOptions({ timeoutMs: 10 })),
                lending.repay({}, toConnectCallOptions({ timeoutMs: 10 })),
            ].map((p) => p.catch((e: unknown) => e)),
        );
        for (const error of writeErrors) {
            expect(error).toBeInstanceOf(OutcomeUnknownError);
            expect((error as OutcomeUnknownError).retryable).toBe(false);
            expect((error as OutcomeUnknownError).status).toBeUndefined();
        }

        const readError = await apiKeys
            .listApiKeys({}, toConnectCallOptions({ timeoutMs: 10 }))
            .catch((e: unknown) => e);
        expect(readError).toBeInstanceOf(TimeoutError);
        expect((readError as TimeoutError).retryable).toBe(true);

        const previewError = await orders
            .previewOrder({}, toConnectCallOptions({ timeoutMs: 10 }))
            .catch((e: unknown) => e);
        expect(previewError).toBeInstanceOf(TimeoutError);
        expect((previewError as TimeoutError).retryable).toBe(true);
    });

    it("keeps a pre-aborted caller signal on a write as abort, not OutcomeUnknownError", async () => {
        const controller = new AbortController();
        controller.abort();
        const fetchMock = vi.spyOn(globalThis, "fetch");
        const transport = createTransports({
            apiUrl: "https://api.example.test",
            auth: { kind: "jwt", getToken: () => "tok" },
        }).authApi;
        const orders = createClient(OrdersService, transport);

        const error = await orders
            .createOrder({}, toConnectCallOptions({ signal: controller.signal, timeoutMs: 50 }))
            .catch((e: unknown) => e);

        expect(isAbortError(error)).toBe(true);
        expect(error).not.toBeInstanceOf(OutcomeUnknownError);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("reports a transport drop on non-idempotent writes as OutcomeUnknownError and keeps reads retryable", async () => {
        vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
        const transport = createTransports({
            apiUrl: "https://api.example.test",
            auth: { kind: "jwt", getToken: () => "tok" },
        }).authApi;
        const orders = createClient(OrdersService, transport);
        const triggers = createClient(TriggersService, transport);
        const apiKeys = createClient(ApiKeyService, transport);

        const writeCalls = [
            orders.createOrder({}),
            orders.batchCreateOrders({}),
            orders.modifyOrder({}),
            orders.batchReplaceOrders({}),
            orders.cancelOrder({}),
            orders.batchCancelOrders({}),
            orders.cancelAllOrders({}),
            orders.cancelAllAfter({}),
            triggers.createTrigger({}),
            triggers.createOco({}),
            triggers.modifyTrigger({}),
            triggers.cancelTrigger({}),
            triggers.batchCancelTriggers({}),
            triggers.cancelAllTriggers({}),
            triggers.cancelOco({}),
            triggers.pauseTrigger({}),
            triggers.resumeTrigger({}),
            apiKeys.createApiKey({}),
        ];
        for (const error of await Promise.all(
            writeCalls.map((call) => call.catch((e: unknown) => e)),
        )) {
            expect(error).toBeInstanceOf(OutcomeUnknownError);
            expect((error as OutcomeUnknownError).retryable).toBe(false);
            expect((error as OutcomeUnknownError).status).toBeUndefined();
            expect((error as OutcomeUnknownError).cause).toBeInstanceOf(NetworkError);
        }

        for (const readCall of [apiKeys.listApiKeys({}), orders.previewOrder({})]) {
            const error = await readCall.catch((e: unknown) => e);
            expect(error).toBeInstanceOf(NetworkError);
            expect((error as NetworkError).retryable).toBe(true);
        }
    });

    it("reports a socket destroyed after receiving CreateOrder as OutcomeUnknownError", async () => {
        let received = 0;
        const server = createServer((req, _res) => {
            req.on("data", () => {});
            req.on("end", () => {
                received++;
                req.socket.destroy();
            });
        });
        await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
        const { port } = server.address() as { port: number };
        try {
            const transport = createTransports({
                apiUrl: `http://127.0.0.1:${port}`,
                wireFormat: "json",
                auth: { kind: "jwt", getToken: () => "tok" },
            }).authApi;
            const orders = createClient(OrdersService, transport);

            const error = await orders.createOrder({}).catch((e: unknown) => e);
            expect(received).toBe(1);
            expect(error).toBeInstanceOf(OutcomeUnknownError);
            expect((error as OutcomeUnknownError).retryable).toBe(false);
            expect((error as OutcomeUnknownError).status).toBeUndefined();
            expect((error as OutcomeUnknownError).cause).toBeInstanceOf(NetworkError);
        } finally {
            server.close();
        }
    });

    it("reports an interrupted HTTP 200 body on CreateOrder as OutcomeUnknownError and on PreviewOrder as NetworkError", async () => {
        const server = createServer((req, res) => {
            req.on("data", () => {});
            req.on("end", () => {
                const full = JSON.stringify({ orderId: "1234567890", status: "ORDER_STATUS_OPEN" });
                res.writeHead(200, {
                    "content-type": "application/json",
                    "content-length": String(Buffer.byteLength(full)),
                });
                res.write(full.slice(0, Math.floor(full.length / 2)));
                setTimeout(() => res.socket?.destroy(), 10);
            });
        });
        await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
        const { port } = server.address() as { port: number };
        try {
            const transport = createTransports({
                apiUrl: `http://127.0.0.1:${port}`,
                wireFormat: "json",
                auth: { kind: "jwt", getToken: () => "tok" },
            }).authApi;
            const orders = createClient(OrdersService, transport);

            const writeError = await orders.createOrder({}).catch((e: unknown) => e);
            expect(writeError).toBeInstanceOf(OutcomeUnknownError);
            expect((writeError as OutcomeUnknownError).retryable).toBe(false);
            expect((writeError as OutcomeUnknownError).cause).toBeInstanceOf(NetworkError);

            const previewError = await orders.previewOrder({}).catch((e: unknown) => e);
            expect(previewError).toBeInstanceOf(NetworkError);
            expect((previewError as NetworkError).retryable).toBe(true);
        } finally {
            server.close();
        }
    });
});

describe("caller cancellation through transports", () => {
    afterEach(() => vi.restoreAllMocks());

    it.each(["default", "custom", "pre", "api-key", "jwt-pre"] as const)(
        "classifies %s cancellation without retrying",
        async (kind) => {
            const controller = new AbortController();
            const preAborted = kind === "pre" || kind === "jwt-pre";
            if (preAborted) controller.abort();
            const signal = controller.signal;
            let fetchAborted = false;
            const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(
                (_input, init) =>
                    new Promise<Response>((_resolve, reject) => {
                        const fetchSignal = init!.signal!;
                        const abort = () => {
                            fetchAborted = true;
                            reject(fetchSignal.reason);
                        };
                        if (fetchSignal.aborted) abort();
                        else fetchSignal.addEventListener("abort", abort, { once: true });
                        queueMicrotask(() => {
                            if (kind === "custom") controller.abort(new Error("route change"));
                            else controller.abort();
                        });
                    }),
            );
            const getToken = vi.fn(() => "fixture-token");
            const transports = createTransports({
                apiUrl: "https://api.test",
                auth:
                    kind === "api-key"
                        ? {
                              kind: "api-key-ed25519",
                              getKeyId: () => "fixture-key",
                              getSecretKey: () => new Uint8Array(32).fill(1),
                          }
                        : { kind: "jwt", getToken },
            });
            const client = createClient(
                RateLimitService,
                kind === "api-key" || kind === "jwt-pre"
                    ? transports.authApi
                    : transports.publicApi,
            );
            const error = await client
                .getRateLimitConfig({}, { signal })
                .catch((error: unknown) => error);
            expect(isAbortError(error)).toBe(true);
            expect(isRetryableError(error)).toBe(false);
            expect(error).not.toBeInstanceOf(ConfigurationError);
            expect(formatUserFacingError(error, "Backend failed.")).toBe("Request canceled.");
            expect(fetchMock).toHaveBeenCalledTimes(preAborted ? 0 : 1);
            expect(fetchAborted).toBe(!preAborted);
            if (kind === "jwt-pre") expect(getToken).not.toHaveBeenCalled();
            if (kind === "default" || preAborted) expect(error).toBe(signal.reason);
        },
    );

    it("rejects an already-expired timeout signal as a non-retryable abort", async () => {
        const signal = AbortSignal.timeout(1);
        await new Promise((resolve) => setTimeout(resolve, 10));
        const fetchMock = vi.spyOn(globalThis, "fetch");
        const { publicApi } = createTransports({ apiUrl: "https://api.test" });
        const client = createClient(RateLimitService, publicApi);

        const error = await client
            .getRateLimitConfig({}, { signal })
            .catch((error: unknown) => error);
        expect(isAbortError(error)).toBe(true);
        expect(isRetryableError(error)).toBe(false);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("does not classify a server cancellation as a caller abort", async () => {
        vi.spyOn(globalThis, "fetch").mockResolvedValue(
            new Response(JSON.stringify({ code: "canceled", message: "Server canceled." }), {
                status: 499,
                headers: { "content-type": "application/json" },
            }),
        );
        const { publicApi } = createTransports({ apiUrl: "https://api.test" });
        const client = createClient(RateLimitService, publicApi);
        const error = await client
            .getRateLimitConfig({}, { signal: new AbortController().signal })
            .catch((error: unknown) => error);
        expect(error).toBeInstanceOf(ConnectError);
        expect(isAbortError(error)).toBe(false);
        expect(isRetryableError(error)).toBe(false);
    });

    it("normalizes cancellation while consuming a stream", async () => {
        const controller = new AbortController();
        const transport: Transport = {
            unary: vi.fn(),
            async stream(method) {
                return {
                    stream: true,
                    service: method.parent,
                    method,
                    header: new Headers(),
                    trailer: new Headers(),
                    message: (async function* () {
                        yield create(method.output);
                        controller.abort(new Error("route change"));
                        throw new ConnectError("canceled", Code.Canceled);
                    })(),
                };
            },
        };
        const response = await createErrorMappingTransport(transport).stream(
            { ...RateLimitService.method.getRateLimitConfig, methodKind: "server_streaming" },
            controller.signal,
            undefined,
            undefined,
            (async function* () {})(),
        );
        const iterator = response.message[Symbol.asyncIterator]();
        expect((await iterator.next()).done).toBe(false);
        const error = await iterator.next().catch((error: unknown) => error);
        expect(isAbortError(error)).toBe(true);
        expect(isRetryableError(error)).toBe(false);
    });

    it.each([
        { authKind: "jwt", wireFormat: "binary", cancelKind: "timeout" },
        { authKind: "jwt", wireFormat: "json", cancelKind: "timeout" },
        { authKind: "jwt", wireFormat: "binary", cancelKind: "abort" },
        { authKind: "jwt", wireFormat: "json", cancelKind: "abort" },
        { authKind: "api-key-ed25519", wireFormat: "binary", cancelKind: "timeout" },
        { authKind: "api-key-ed25519", wireFormat: "json", cancelKind: "timeout" },
        { authKind: "api-key-ed25519", wireFormat: "binary", cancelKind: "abort" },
        { authKind: "api-key-ed25519", wireFormat: "json", cancelKind: "abort" },
    ] as const)(
        "cancels pending async $authKind auth on $cancelKind ($wireFormat) without dispatching fetch",
        async ({ authKind, wireFormat, cancelKind }) => {
            vi.useFakeTimers();
            try {
                const fetchMock = vi
                    .fn<typeof fetch>()
                    .mockResolvedValue(new Response(null, { status: 200 }));
                let resolveProvider!: () => void;
                const providerDelay = new Promise<void>((resolve) => {
                    resolveProvider = resolve;
                });
                const auth =
                    authKind === "jwt"
                        ? {
                              kind: "jwt" as const,
                              getToken: async () => {
                                  await providerDelay;
                                  return "late-token";
                              },
                          }
                        : {
                              kind: "api-key-ed25519" as const,
                              getKeyId: () => "ak_test",
                              getSecretKey: async () => {
                                  await providerDelay;
                                  return new Uint8Array(32).fill(1);
                              },
                          };

                const { authApi } = createTransports({
                    apiUrl: "https://api.test",
                    wireFormat,
                    auth,
                    fetch: fetchMock,
                });
                const client = createClient(RateLimitService, authApi);

                const controller = new AbortController();
                const call = client
                    .getRateLimitConfig(
                        {},
                        toConnectCallOptions(
                            cancelKind === "timeout"
                                ? { timeoutMs: 50 }
                                : { signal: controller.signal },
                        ),
                    )
                    .then(
                        () => ({ ok: true as const }),
                        (error: unknown) => ({ ok: false as const, error }),
                    );

                if (cancelKind === "timeout") {
                    await vi.advanceTimersByTimeAsync(50);
                } else {
                    controller.abort();
                }

                const result = await call;
                expect(result.ok).toBe(false);
                if (!result.ok) {
                    if (cancelKind === "timeout") {
                        expect(result.error).toBeInstanceOf(TimeoutError);
                        expect(isRetryableError(result.error)).toBe(true);
                    } else {
                        expect(isAbortError(result.error)).toBe(true);
                        expect(isRetryableError(result.error)).toBe(false);
                    }
                }

                // Provider settling later must not dispatch the canceled request.
                resolveProvider();
                await vi.advanceTimersByTimeAsync(0);
                expect(fetchMock).not.toHaveBeenCalled();
            } finally {
                vi.useRealTimers();
            }
        },
    );

    it.each(["jwt", "api-key-ed25519"] as const)(
        "cancels an unresolved async %s provider on timeout and abort without unhandled rejection",
        async (authKind) => {
            const unhandled: unknown[] = [];
            const onUnhandled = (reason: unknown) => unhandled.push(reason);
            process.on("unhandledRejection", onUnhandled);
            vi.useFakeTimers();
            try {
                const fetchMock = vi.fn<typeof fetch>();
                let rejectLate!: (err: Error) => void;
                const lateReject = new Promise<never>((_resolve, reject) => {
                    rejectLate = reject;
                });
                const neverSettling = new Promise<never>(() => {});

                const makeAuth = (pending: Promise<never>) =>
                    authKind === "jwt"
                        ? { kind: "jwt" as const, getToken: () => pending }
                        : {
                              kind: "api-key-ed25519" as const,
                              getKeyId: () => "ak_test",
                              getSecretKey: () => pending,
                          };

                const { authApi: neverApi } = createTransports({
                    apiUrl: "https://api.test",
                    auth: makeAuth(neverSettling),
                    fetch: fetchMock,
                });
                const neverClient = createClient(RateLimitService, neverApi);
                const timeoutCall = neverClient
                    .getRateLimitConfig({}, toConnectCallOptions({ timeoutMs: 25 }))
                    .catch((error: unknown) => error);
                await vi.advanceTimersByTimeAsync(25);
                expect(await timeoutCall).toBeInstanceOf(TimeoutError);

                const { authApi: lateApi } = createTransports({
                    apiUrl: "https://api.test",
                    auth: makeAuth(lateReject),
                    fetch: fetchMock,
                });
                const lateClient = createClient(RateLimitService, lateApi);
                const controller = new AbortController();
                const abortCall = lateClient
                    .getRateLimitConfig({}, toConnectCallOptions({ signal: controller.signal }))
                    .catch((error: unknown) => error);
                controller.abort();
                expect(isAbortError(await abortCall)).toBe(true);

                // Rejecting the abandoned provider promise must not surface as unhandled.
                rejectLate(new Error("late provider failure"));
                await vi.advanceTimersByTimeAsync(0);
                expect(fetchMock).not.toHaveBeenCalled();
                expect(unhandled).toEqual([]);
            } finally {
                vi.useRealTimers();
                process.off("unhandledRejection", onUnhandled);
            }
        },
    );

    it("cancels a burst timestamp clock wait when the signing signal aborts", async () => {
        vi.useFakeTimers({ toFake: ["Date", "setTimeout"] });
        try {
            vi.resetModules();
            const { createApiKeyEd25519AuthHeaders: sign } = await import("./transports.js");
            const auth = {
                kind: "api-key-ed25519",
                getKeyId: () => "ak_test",
                getSecretKey: () => new Uint8Array(32),
            } as const;
            const request = { url: "https://api.example.test/v1/rt/token", method: "GET" };

            // Exhaust the 500 ms lead window so the next call has to wait for the clock.
            await Promise.all(Array.from({ length: 501 }, () => sign(auth, request)));

            const controller = new AbortController();
            const waiting = sign(auth, { ...request, signal: controller.signal }).catch(
                (error: unknown) => error,
            );
            controller.abort();

            expect(isAbortError(await waiting)).toBe(true);
        } finally {
            vi.useRealTimers();
        }
    });
});
