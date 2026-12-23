import { describe, expect, it } from "vitest";
import * as v from "valibot";
import * as ProtoRateLimit from "../../gen/polyester/ratelimit/v1/types_pb.js";
import * as ProtoWrite from "../../gen/orders/v1/orders_pb.js";
import { OrderErrorDetailSchema } from "./order-errors.schemas.js";

describe("OrderErrorDetailSchema", () => {
    it.each([
        [ProtoWrite.ErrorCode.POLICY_MAX_OPEN_ORDERS, "POLICY_MAX_OPEN_ORDERS"],
        [ProtoWrite.ErrorCode.SUBACCOUNT_READ_FORBIDDEN, "SUBACCOUNT_READ_FORBIDDEN"],
        [ProtoWrite.ErrorCode.POLICY_SPOT_READ_DENY, "POLICY_SPOT_READ_DENY"],
        [ProtoWrite.ErrorCode.API_KEY_SPOT_READ_DENY, "API_KEY_SPOT_READ_DENY"],
        [ProtoWrite.ErrorCode.API_KEY_SPOT_TRADE_DENY, "API_KEY_SPOT_TRADE_DENY"],
        [ProtoWrite.ErrorCode.QUOTE_SIZE_TOO_SMALL, "QUOTE_SIZE_TOO_SMALL"],
        [ProtoWrite.ErrorCode.ICEBERG_NOT_ALLOWED, "ICEBERG_NOT_ALLOWED"],
        [ProtoWrite.ErrorCode.ICEBERG_DISPLAY_TOO_SMALL, "ICEBERG_DISPLAY_TOO_SMALL"],
        [ProtoWrite.ErrorCode.ICEBERG_DISPLAY_INVALID, "ICEBERG_DISPLAY_INVALID"],
        [ProtoWrite.ErrorCode.PEG_LIMIT_VIOLATION, "PEG_LIMIT_VIOLATION"],
        [ProtoWrite.ErrorCode.PEG_REFERENCE_UNAVAILABLE, "PEG_REFERENCE_UNAVAILABLE"],
        [ProtoWrite.ErrorCode.INVALID_PEG, "INVALID_PEG"],
        [
            ProtoWrite.ErrorCode.TRIGGER_ACTIVATION_PRICE_NOT_MODIFIABLE,
            "TRIGGER_ACTIVATION_PRICE_NOT_MODIFIABLE",
        ],
        [ProtoWrite.ErrorCode.ORDER_LIST_NOT_SUPPORTED, "ORDER_LIST_NOT_SUPPORTED"],
        [ProtoWrite.ErrorCode.ORDER_LIST_MEMBER_NOT_MODIFIABLE, "ORDER_LIST_MEMBER_NOT_MODIFIABLE"],
        [ProtoWrite.ErrorCode.CREDIT_ORDER_NOT_MODIFIABLE, "CREDIT_ORDER_NOT_MODIFIABLE"],
    ] as const)("maps order rejection %s to %s", (code, expected) => {
        expect(
            v.parse(OrderErrorDetailSchema, {
                code,
                violations: [],
            }),
        ).toEqual({ code: expected, violations: [] });
    });

    it("reads a code newer than this build as UNSPECIFIED instead of failing", () => {
        expect(v.parse(OrderErrorDetailSchema, { code: 9_999, violations: [] })).toEqual({
            code: "UNSPECIFIED",
            violations: [],
        });
    });

    it("reads a preview's price band limit as a decimal price", () => {
        expect(
            v.parse(OrderErrorDetailSchema, {
                code: ProtoWrite.ErrorCode.PRICE_BAND_VIOLATION,
                violations: [],
                priceBandLimitTicks: 1_837_500_000_000n,
            }),
        ).toEqual({ code: "PRICE_BAND_VIOLATION", violations: [], priceBandLimit: "1837.5" });
    });

    it("reads a timestamp-ahead refusal's deadline horizon in milliseconds", () => {
        expect(
            v.parse(OrderErrorDetailSchema, {
                code: ProtoWrite.ErrorCode.REQUEST_TIMESTAMP_AHEAD,
                violations: [],
                deadlineHorizon: {
                    serverTimeMs: 1_700_000_000_000n,
                    deadlineMs: 1_700_000_061_005n,
                    maxDeadlineAheadMs: 61_001,
                },
            }),
        ).toEqual({
            code: "REQUEST_TIMESTAMP_AHEAD",
            violations: [],
            deadlineHorizon: {
                serverTimeMs: 1_700_000_000_000,
                deadlineMs: 1_700_000_061_005,
                maxDeadlineAheadMs: 61_001,
            },
        });
    });

    it("preserves exact structured rate-limit guidance", () => {
        expect(
            v.parse(OrderErrorDetailSchema, {
                code: ProtoWrite.ErrorCode.RATE_LIMIT_EXCEEDED,
                violations: [],
                rateLimit: {
                    reason: ProtoRateLimit.FailureReason.QUOTA_EXCEEDED,
                    limit: 100n,
                    remaining: 0n,
                    retryAfterMs: 1_500n,
                    policyVersion: 7n,
                    operationId: "orders.create",
                    policyClass: ProtoRateLimit.PolicyClass.TRADING_PLACE,
                    scope: ProtoRateLimit.LimiterScope.SUBACCOUNT,
                    refillModel: ProtoRateLimit.RefillModel.ROLLING_WINDOW,
                },
            }),
        ).toEqual({
            code: "RATE_LIMIT_EXCEEDED",
            violations: [],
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
    });

    it("maps unknown rate-limit enum values to unspecified", () => {
        expect(
            v.parse(OrderErrorDetailSchema, {
                code: ProtoWrite.ErrorCode.RATE_LIMIT_EXCEEDED,
                violations: [],
                rateLimit: {
                    reason: 999,
                    operationId: "orders.create",
                    policyClass: ProtoRateLimit.PolicyClass.TRADING_PLACE,
                    scope: ProtoRateLimit.LimiterScope.SUBACCOUNT,
                    refillModel: ProtoRateLimit.RefillModel.CONTINUOUS,
                },
            }),
        ).toMatchObject({ rateLimit: { reason: "unspecified" } });
    });
});
