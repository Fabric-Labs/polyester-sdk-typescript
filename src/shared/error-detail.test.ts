import { create, toBinary } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { toU128 } from "../utils/u128.js";
import { AuthErrorCode, AuthErrorDetailSchema } from "../gen/auth/v1/auth_pb.js";
import { ProfileErrorCode, ProfileErrorDetailSchema } from "../gen/auth/v1/profile_pb.js";
import {
    ErrorCode as LifecycleErrorCode,
    ErrorDetailSchema as LifecycleErrorDetailSchema,
} from "../gen/chain/lifecycle/v1/lifecycle_read_pb.js";
import {
    ErrorCode as WithdrawErrorCode,
    ErrorDetailSchema as WithdrawErrorDetailSchema,
} from "../gen/chain/withdraw/v1/withdraw_pb.js";
import {
    IntegratorErrorCode,
    IntegratorErrorDetailSchema,
} from "../gen/integrators/v1/integrators_pb.js";
import {
    ErrorCode as LendingErrorCode,
    ErrorDetailSchema as LendingErrorDetailSchema,
} from "../gen/lending/v1/lending_pb.js";
import {
    ErrorCode as ClaimsErrorCode,
    ErrorDetailSchema as ClaimsErrorDetailSchema,
} from "../gen/claims/v1/claims_pb.js";
import {
    ErrorCode as LedgerErrorCode,
    ErrorDetailSchema as LedgerErrorDetailSchema,
} from "../gen/ledger/read/v1/ledger_read_pb.js";
import {
    ErrorCode as MarketOverviewErrorCode,
    ErrorDetailSchema as MarketOverviewErrorDetailSchema,
} from "../gen/marketoverview/v1/marketoverview_pb.js";
import {
    ErrorCode as MarketDataErrorCode,
    ErrorDetailSchema as MarketDataErrorDetailSchema,
} from "../gen/marketdata/v1/marketdata_pb.js";
import {
    ErrorCode as OrderbookErrorCode,
    ErrorDetailSchema as OrderbookErrorDetailSchema,
} from "../gen/orderbook/v1/orderbook_pb.js";
import {
    ErrorCode as OrderErrorCode,
    ErrorDetailSchema as OrderErrorDetailSchema,
} from "../gen/orders/v1/orders_pb.js";
import {
    FailureReason,
    LimiterScope,
    PolicyClass,
    RateLimitDetailSchema,
    RefillModel,
} from "../gen/polyester/ratelimit/v1/types_pb.js";
import {
    ErrorCode as InternalTransferErrorCode,
    ErrorDetailSchema as InternalTransferErrorDetailSchema,
} from "../gen/transfer/v1/internal_transfer_pb.js";
import {
    DustAssetEligibility,
    DustNotEligibleDetailSchema,
} from "../gen/transfer/v1/dust_conversion_pb.js";
import {
    ErrorCode as AssistantErrorCode,
    ErrorDetailSchema as AssistantErrorDetailSchema,
    UiToolStatus,
} from "../gen/ai/v1/assistant_pb.js";
import { ErrorDetailSchema as PriceAlertErrorDetailSchema } from "../gen/alerts/v1/price_alerts_pb.js";
import { ErrorDetailSchema as NotificationErrorDetailSchema } from "../gen/notifications/v1/notifications_pb.js";
import {
    ErrorCode as SwapErrorCode,
    ErrorDetailSchema as SwapErrorDetailSchema,
} from "../gen/swap/v1/swap_pb.js";
import {
    ErrorCode as StrategiesErrorCode,
    ErrorDetailSchema as StrategiesErrorDetailSchema,
} from "../gen/strategies/v1/strategies_pb.js";
import {
    RequestErrorCode,
    RequestErrorDetailSchema,
} from "../gen/polyester/api/v1/request_error_pb.js";
import {
    ERROR_DETAIL_TYPE_NAMES,
    loadErrorDetailDecoders,
    parseConnectErrorDetail,
} from "./error-detail.js";

function error(details: ConnectError["details"]): ConnectError {
    const result = new ConnectError("rejected", Code.InvalidArgument);
    result.details = details;
    return result;
}

describe("loadErrorDetailDecoders", () => {
    it("decodes a detail only after its decoder loads", async () => {
        vi.resetModules();
        const fresh = await import("./error-detail.js");
        const rejected = error([
            {
                desc: ClaimsErrorDetailSchema,
                value: create(ClaimsErrorDetailSchema, { code: ClaimsErrorCode.CLAIM_UNAVAILABLE }),
            },
        ]);
        expect(fresh.parseConnectErrorDetail(rejected)).toBeUndefined();

        await fresh.loadErrorDetailDecoders(rejected);

        expect(fresh.parseConnectErrorDetail(rejected)).toEqual({
            service: "claims",
            code: "CLAIM_UNAVAILABLE",
        });
    });

    it("ignores unknown detail types and non-Connect errors", async () => {
        vi.resetModules();
        const fresh = await import("./error-detail.js");
        await fresh.loadErrorDetailDecoders(new Error("plain"));
        await fresh.loadErrorDetailDecoders(
            error([{ type: "unknown.ErrorDetail", value: new Uint8Array() }]),
        );
        expect(
            fresh.parseConnectErrorDetail(
                error([{ type: "unknown.ErrorDetail", value: new Uint8Array() }]),
            ),
        ).toBeUndefined();
    });
});

describe("parseConnectErrorDetail", () => {
    beforeAll(() => loadErrorDetailDecoders());

    it("returns typed details for every backend service", () => {
        expect(
            parseConnectErrorDetail(
                error([
                    {
                        desc: AuthErrorDetailSchema,
                        value: create(AuthErrorDetailSchema, {
                            code: AuthErrorCode.AUTH_USERNAME_TAKEN,
                            message: "taken",
                        }),
                    },
                ]),
            ),
        ).toEqual({ service: "auth", code: "AUTH_USERNAME_TAKEN", message: "taken" });
        expect(
            parseConnectErrorDetail(
                error([
                    {
                        desc: ProfileErrorDetailSchema,
                        value: create(ProfileErrorDetailSchema, {
                            code: ProfileErrorCode.PROFILE_INVALID_FIELD,
                            field: "bio",
                            message: "bad bio",
                        }),
                    },
                ]),
            ),
        ).toEqual({
            service: "profile",
            code: "PROFILE_INVALID_FIELD",
            field: "bio",
            message: "bad bio",
        });
        expect(
            parseConnectErrorDetail(
                error([
                    {
                        desc: OrderErrorDetailSchema,
                        value: create(OrderErrorDetailSchema, {
                            code: OrderErrorCode.STALE_QUOTE,
                            violations: [
                                {
                                    fieldPath: "price",
                                    ruleId: "positive",
                                    message: "must be positive",
                                },
                            ],
                            rateLimit: {
                                reason: FailureReason.QUOTA_EXCEEDED,
                                limit: 100n,
                                remaining: 0n,
                                retryAfterMs: 1_500n,
                                policyVersion: 7n,
                                operationId: "orders.create",
                                policyClass: PolicyClass.TRADING_PLACE,
                                scope: LimiterScope.SUBACCOUNT,
                                refillModel: RefillModel.ROLLING_WINDOW,
                            },
                        }),
                    },
                ]),
            ),
        ).toEqual({
            service: "orders",
            code: "STALE_QUOTE",
            violations: [{ fieldPath: "price", ruleId: "positive", message: "must be positive" }],
            rateLimit: {
                reason: "quota_exceeded",
                limit: "100",
                remaining: "0",
                retryAfterMs: "1500",
                policyVersion: "7",
                operationId: "orders.create",
                policyClass: "trading_place",
                scope: "subaccount",
                refillModel: "rolling_window",
            },
        });
        expect(
            parseConnectErrorDetail(
                error([
                    {
                        desc: WithdrawErrorDetailSchema,
                        value: create(WithdrawErrorDetailSchema, {
                            code: WithdrawErrorCode.AMOUNT_BELOW_MINIMUM,
                        }),
                    },
                ]),
            ),
        ).toEqual({ service: "withdraw", code: "AMOUNT_BELOW_MINIMUM" });
        expect(
            parseConnectErrorDetail(
                error([
                    {
                        desc: WithdrawErrorDetailSchema,
                        value: create(WithdrawErrorDetailSchema, {
                            code: WithdrawErrorCode.MIN_AMOUNT_BELOW_FLOOR,
                            fieldPath: "destinations[0].min_amount_e18",
                            minFloorE18: toU128(1_250_000_000_000_000_000n),
                        }),
                    },
                ]),
            ),
        ).toEqual({
            service: "withdraw",
            code: "MIN_AMOUNT_BELOW_FLOOR",
            fieldPath: "destinations[0].min_amount_e18",
            minFloor: "1.25",
        });
        expect(
            parseConnectErrorDetail(
                error([
                    {
                        desc: WithdrawErrorDetailSchema,
                        value: create(WithdrawErrorDetailSchema, {
                            code: WithdrawErrorCode.EXTERNAL_DESTINATION_COOLING_DOWN,
                            payableFrom: { seconds: 1_700_000_000n, nanos: 0 },
                        }),
                    },
                ]),
            ),
        ).toEqual({
            service: "withdraw",
            code: "EXTERNAL_DESTINATION_COOLING_DOWN",
            payableFrom: 1_700_000_000_000,
        });
        expect(
            parseConnectErrorDetail(
                error([
                    {
                        desc: WithdrawErrorDetailSchema,
                        value: create(WithdrawErrorDetailSchema, {
                            code: WithdrawErrorCode.AUTO_WITHDRAW_RULE_LIMIT_REACHED,
                            maxRules: 1,
                        }),
                    },
                ]),
            ),
        ).toEqual({
            service: "withdraw",
            code: "AUTO_WITHDRAW_RULE_LIMIT_REACHED",
            maxRules: 1,
        });
        expect(
            parseConnectErrorDetail(
                error([
                    {
                        desc: WithdrawErrorDetailSchema,
                        value: create(WithdrawErrorDetailSchema, {
                            code: WithdrawErrorCode.FIXED_AMOUNT_NOT_WHOLE_UNIT,
                            fieldPath: "fixed.destinations[1].amount_e18",
                            unitE18: toU128(10_000_000_000_000_000n),
                            maxLimit: 100,
                        }),
                    },
                ]),
            ),
        ).toEqual({
            service: "withdraw",
            code: "FIXED_AMOUNT_NOT_WHOLE_UNIT",
            fieldPath: "fixed.destinations[1].amount_e18",
            unit: "0.01",
            maxLimit: 100,
        });
        expect(
            parseConnectErrorDetail(
                error([
                    {
                        desc: InternalTransferErrorDetailSchema,
                        value: create(InternalTransferErrorDetailSchema, {
                            code: InternalTransferErrorCode.DESTINATION_NOT_WHITELISTED,
                        }),
                    },
                ]),
            ),
        ).toEqual({ service: "internal_transfer", code: "DESTINATION_NOT_WHITELISTED" });
        expect(
            parseConnectErrorDetail(
                error([
                    {
                        desc: LedgerErrorDetailSchema,
                        value: create(LedgerErrorDetailSchema, {
                            code: LedgerErrorCode.UPSTREAM_ERROR,
                        }),
                    },
                ]),
            ),
        ).toEqual({ service: "ledger", code: "UPSTREAM_ERROR" });
        expect(
            parseConnectErrorDetail(
                error([
                    {
                        desc: MarketOverviewErrorDetailSchema,
                        value: create(MarketOverviewErrorDetailSchema, {
                            code: MarketOverviewErrorCode.UPSTREAM_ERROR,
                        }),
                    },
                ]),
            ),
        ).toEqual({ service: "market_overview", code: "UPSTREAM_ERROR" });
        expect(
            parseConnectErrorDetail(
                error([
                    {
                        desc: ClaimsErrorDetailSchema,
                        value: create(ClaimsErrorDetailSchema, {
                            code: ClaimsErrorCode.CLAIM_UNAVAILABLE,
                        }),
                    },
                ]),
            ),
        ).toEqual({ service: "claims", code: "CLAIM_UNAVAILABLE" });
        expect(
            parseConnectErrorDetail(
                error([
                    {
                        desc: RequestErrorDetailSchema,
                        value: create(RequestErrorDetailSchema, {
                            code: RequestErrorCode.REQUEST_TOO_LARGE,
                            limitBytes: 1_048_576n,
                        }),
                    },
                ]),
            ),
        ).toEqual({ service: "request", code: "REQUEST_TOO_LARGE", limitBytes: 1_048_576 });
        expect(
            parseConnectErrorDetail(
                error([
                    {
                        desc: RequestErrorDetailSchema,
                        value: create(RequestErrorDetailSchema, { code: 7 as RequestErrorCode }),
                    },
                ]),
            ),
        ).toBeUndefined();
    });

    it("pins every loadable type name to its generated descriptor", () => {
        expect([...ERROR_DETAIL_TYPE_NAMES].sort()).toEqual(
            [
                AuthErrorDetailSchema,
                ProfileErrorDetailSchema,
                OrderErrorDetailSchema,
                LifecycleErrorDetailSchema,
                WithdrawErrorDetailSchema,
                IntegratorErrorDetailSchema,
                InternalTransferErrorDetailSchema,
                LedgerErrorDetailSchema,
                LendingErrorDetailSchema,
                MarketOverviewErrorDetailSchema,
                MarketDataErrorDetailSchema,
                OrderbookErrorDetailSchema,
                ClaimsErrorDetailSchema,
                PriceAlertErrorDetailSchema,
                AssistantErrorDetailSchema,
                NotificationErrorDetailSchema,
                StrategiesErrorDetailSchema,
                SwapErrorDetailSchema,
                RateLimitDetailSchema,
                RequestErrorDetailSchema,
            ]
                .map((schema) => schema.typeName)
                .sort(),
        );
    });

    it("decodes wire details and skips invalid wire payloads", () => {
        const valid = {
            type: WithdrawErrorDetailSchema.typeName,
            value: toBinary(
                WithdrawErrorDetailSchema,
                create(WithdrawErrorDetailSchema, {
                    code: WithdrawErrorCode.AMOUNT_BELOW_MINIMUM,
                }),
            ),
        };
        expect(
            parseConnectErrorDetail(
                error([
                    { type: WithdrawErrorDetailSchema.typeName, value: new Uint8Array([0xff]) },
                    { type: "unknown.ErrorDetail", value: new Uint8Array() },
                    valid,
                ]),
            ),
        ).toEqual({ service: "withdraw", code: "AMOUNT_BELOW_MINIMUM" });
    });

    it("decodes the auth timestamp window of a skewed request", () => {
        expect(
            parseConnectErrorDetail(
                error([
                    {
                        type: AuthErrorDetailSchema.typeName,
                        value: toBinary(
                            AuthErrorDetailSchema,
                            create(AuthErrorDetailSchema, {
                                code: AuthErrorCode.AUTH_TIMESTAMP_SKEW,
                                message: "skew",
                                timestampWindow: {
                                    serverTimeMs: 1_700_000_000_123n,
                                    recvWindowMs: 5_000,
                                    maxFutureMs: 1_000,
                                },
                            }),
                        ),
                    },
                ]),
            ),
        ).toEqual({
            service: "auth",
            code: "AUTH_TIMESTAMP_SKEW",
            message: "skew",
            timestampWindow: {
                serverTimeMs: 1_700_000_000_123,
                recvWindowMs: 5_000,
                maxFutureMs: 1_000,
            },
        });
    });

    it("reads market data and order book codes from a detail behind the validation violations", () => {
        // Sent first, with no decoder of its own.
        const violations = { type: "buf.validate.Violations", value: new Uint8Array() };
        const marketData = (code: MarketDataErrorCode) =>
            parseConnectErrorDetail(
                error([
                    violations,
                    {
                        desc: MarketDataErrorDetailSchema,
                        value: create(MarketDataErrorDetailSchema, { code, reason: "bad" }),
                    },
                ]),
            );
        expect(marketData(MarketDataErrorCode.PAGE_TOKEN_INVALID)).toEqual({
            service: "market_data",
            code: "PAGE_TOKEN_INVALID",
            reason: "bad",
        });
        expect(marketData(999 as MarketDataErrorCode)).toBeUndefined();
        expect(
            parseConnectErrorDetail(
                error([
                    violations,
                    {
                        desc: OrderbookErrorDetailSchema,
                        value: create(OrderbookErrorDetailSchema, {
                            code: OrderbookErrorCode.INVALID_DEPTH,
                        }),
                    },
                ]),
            ),
        ).toEqual({ service: "orderbook", code: "INVALID_DEPTH" });
    });

    it("preserves detail order and ignores unknown enum values", () => {
        expect(
            parseConnectErrorDetail(
                error([
                    {
                        desc: WithdrawErrorDetailSchema,
                        value: create(WithdrawErrorDetailSchema, {
                            code: WithdrawErrorCode.AMOUNT_BELOW_MINIMUM,
                        }),
                    },
                    {
                        desc: InternalTransferErrorDetailSchema,
                        value: create(InternalTransferErrorDetailSchema, {
                            code: InternalTransferErrorCode.DESTINATION_NOT_WHITELISTED,
                        }),
                    },
                ]),
            ),
        ).toEqual({ service: "withdraw", code: "AMOUNT_BELOW_MINIMUM" });
        expect(
            parseConnectErrorDetail(
                error([
                    {
                        desc: StrategiesErrorDetailSchema,
                        value: create(StrategiesErrorDetailSchema, {
                            code: StrategiesErrorCode.FUNDING_BELOW_SPEND,
                            fieldPath: "funding[0].amount",
                            requiredFunding: { asset: "USDT", amount: "250.5" },
                        }),
                    },
                ]),
            ),
        ).toEqual({
            service: "strategies",
            code: "FUNDING_BELOW_SPEND",
            fieldPath: "funding[0].amount",
            requiredFunding: { asset: "USDT", amount: "250.5" },
        });
        expect(
            parseConnectErrorDetail(
                error([
                    {
                        desc: WithdrawErrorDetailSchema,
                        value: create(WithdrawErrorDetailSchema, {
                            code: 999 as WithdrawErrorCode,
                        }),
                    },
                ]),
            ),
        ).toBeUndefined();
    });

    it("decodes DustNotEligibleDetail alongside transfer ErrorDetail in either order and assistant uiToolStatus", () => {
        const transferDetail = {
            desc: InternalTransferErrorDetailSchema,
            value: create(InternalTransferErrorDetailSchema, {
                code: InternalTransferErrorCode.DUST_NOT_ELIGIBLE,
            }),
        };
        const dustDetail = {
            desc: DustNotEligibleDetailSchema,
            value: create(DustNotEligibleDetailSchema, {
                sources: [{ assetId: 7, eligibility: DustAssetEligibility.NO_BALANCE }],
                payoutRoundsToZero: false,
            }),
        };
        const expectedDust = {
            service: "internal_transfer",
            code: "DUST_NOT_ELIGIBLE",
            dustNotEligible: {
                sources: [{ assetId: 7, eligibility: "no_balance" }],
                payoutRoundsToZero: false,
            },
        };
        expect(parseConnectErrorDetail(error([transferDetail, dustDetail]))).toEqual(expectedDust);
        expect(parseConnectErrorDetail(error([dustDetail, transferDetail]))).toEqual(expectedDust);

        expect(
            parseConnectErrorDetail(
                error([
                    {
                        desc: AssistantErrorDetailSchema,
                        value: create(AssistantErrorDetailSchema, {
                            code: AssistantErrorCode.UI_TOOL_ALREADY_RESOLVED,
                            uiToolStatus: UiToolStatus.TOOL_TIMED_OUT,
                        }),
                    },
                ]),
            ),
        ).toEqual({
            service: "assistant",
            code: "UI_TOOL_ALREADY_RESOLVED",
            uiToolStatus: "timed_out",
        });

        expect(
            parseConnectErrorDetail(
                error([
                    {
                        desc: LifecycleErrorDetailSchema,
                        value: create(LifecycleErrorDetailSchema, {
                            code: LifecycleErrorCode.TIME_RANGE_TOO_LONG,
                        }),
                    },
                ]),
            ),
        ).toEqual({ service: "lifecycle", code: "TIME_RANGE_TOO_LONG" });

        expect(
            parseConnectErrorDetail(
                error([
                    {
                        desc: IntegratorErrorDetailSchema,
                        value: create(IntegratorErrorDetailSchema, {
                            code: IntegratorErrorCode.INTEGRATOR_FEE_ABOVE_DECLARED_MAX,
                            message: "exceeds max",
                        }),
                    },
                ]),
            ),
        ).toEqual({
            service: "integrators",
            code: "INTEGRATOR_FEE_ABOVE_DECLARED_MAX",
            message: "exceeds max",
        });

        expect(
            parseConnectErrorDetail(
                error([
                    {
                        desc: LendingErrorDetailSchema,
                        value: create(LendingErrorDetailSchema, {
                            code: LendingErrorCode.SETTINGS_REVISION_CONFLICT,
                        }),
                    },
                ]),
            ),
        ).toEqual({ service: "lending", code: "SETTINGS_REVISION_CONFLICT" });

        expect(
            parseConnectErrorDetail(
                error([
                    {
                        desc: SwapErrorDetailSchema,
                        value: create(SwapErrorDetailSchema, {
                            code: SwapErrorCode.MIN_AMOUNT_OUT_BELOW_ROUTE_MINIMUM,
                            minSliceAmountE18: toU128(5_000_000_000_000_000_000n),
                            routeMinimumAmountOutE18: toU128(250_000_000_000_000_000n),
                        }),
                    },
                ]),
            ),
        ).toEqual({
            service: "swap",
            code: "MIN_AMOUNT_OUT_BELOW_ROUTE_MINIMUM",
            minSliceAmount: "5",
            routeMinimumAmountOut: "0.25",
        });
    });
});
