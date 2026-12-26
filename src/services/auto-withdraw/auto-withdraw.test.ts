import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { describe, expect, it } from "vitest";
import { AuthErrorCode, AuthErrorDetailSchema } from "../../gen/auth/v1/auth_pb.js";
import * as Proto from "../../gen/chain/withdraw/v1/auto_withdraw_pb.js";
import { AutoWithdrawFundsLocation } from "../../gen/polyester/type/v1/auto_withdraw_funds_location_pb.js";
import * as SwapProto from "../../gen/swap/v1/swap_pb.js";
import { ErrorCode, ErrorDetailSchema } from "../../gen/chain/withdraw/v1/withdraw_pb.js";
import { createErrorMappingTransport } from "../../shared/connect-error-mapping.js";
import {
    PreconditionFailedError,
    RateLimitError,
    RequestDeadlineExceededError,
    RevisionConflictError,
    ServiceUnavailableError,
    SessionElevationRequiredError,
    StepUpRequiredError,
    TransientError,
    ValidationError,
} from "../../shared/errors.js";
import { AUTH_STEP_UP_HEADER_NAME } from "../../shared/request-options.js";
import { parse } from "../../shared/validation.js";
import {
    rejectingUnaryTransport,
    subaccountResolverStub,
    unaryTransport,
} from "../../testing/service-harness.js";
import { formatPublicId } from "../../utils/public-id.js";
import { isFreshStepUpRequiredError } from "../../utils/connect-mfa-errors.js";
import { isRevisionConflictError } from "../../utils/errors.js";
import { toU128 } from "../../utils/u128.js";
import { AutoWithdrawService } from "./auto-withdraw.js";
import {
    SetAutoWithdrawRuleInputSchema,
    type AutoWithdrawSweepDestinationInput,
    type SetAutoWithdrawRuleInput,
} from "./auto-withdraw.schemas.js";
import {
    AUTO_WITHDRAW_CONVERSION_TWAP_DEFAULT_DURATION_MS,
    AUTO_WITHDRAW_CONVERSION_TWAP_MAX_DURATION_MS,
    AUTO_WITHDRAW_CONVERSION_TWAP_MIN_DURATION_MS,
} from "./index.js";

const E18 = 10n ** 18n;
const ts = (seconds: number) => ({ seconds: BigInt(seconds), nanos: 0 });
const RULE_ID = formatPublicId("autoWithdrawRule", 101n);
const RUN_ID = formatPublicId("autoWithdrawRun", 505n);

const destination: AutoWithdrawSweepDestinationInput = {
    target: {
        assetId: 2,
        destinationChainId: 8453,
        destinationAddress: " 0xabc ",
    },
    minAmount: "10",
    maxAmount: "1000.5",
};

function rawRule(overrides: Record<string, unknown> = {}) {
    return {
        ruleId: 101n,
        subaccountId: 0n,
        version: 3,
        name: "Treasury sweep",
        enabled: true,
        schedule: { cadence: Proto.AutoWithdrawCadence.WEEKLY, weekday: 5, minuteOfDay: 90 },
        payout: {
            case: "sweep" as const,
            value: {
                destinations: [
                    {
                        target: {
                            assetId: 2,
                            destinationChainId: 8453n,
                            destinationAddress: "0xabc",
                        },
                        minAmountE18: toU128(10n * E18),
                        maxAmountE18: toU128(1_000_500_000_000_000_000_000n),
                    },
                ],
            },
        },
        createdAt: ts(1_700_000_000),
        ...overrides,
    };
}

function setInput(overrides: Partial<SetAutoWithdrawRuleInput> = {}): SetAutoWithdrawRuleInput {
    return {
        expectedVersion: 0,
        schedule: { cadence: "daily", minuteOfDay: 0 },
        payout: {
            type: "sweep",
            destinations: [destination],
        },
        ...overrides,
    };
}

function serviceWith(response: Record<string, unknown> = { rule: rawRule() }) {
    const transport = unaryTransport(response);
    return { transport, service: new AutoWithdrawService({ authApi: transport.transport }) };
}

function rejectingService(error: ConnectError) {
    return new AutoWithdrawService({
        authApi: createErrorMappingTransport(rejectingUnaryTransport(error)),
    });
}

describe("AutoWithdrawService schedule and rule validation", () => {
    it.each([
        [
            { cadence: "hourly", minuteOfHour: 59 },
            { cadence: 3, minuteOfHour: 59 },
        ],
        [
            { cadence: "daily", minuteOfDay: 1439 },
            { cadence: 1, minuteOfDay: 1439 },
        ],
        [
            { cadence: "weekly", weekday: "sunday", minuteOfDay: 0 },
            { cadence: 2, weekday: 7, minuteOfDay: 0 },
        ],
        [
            { cadence: "biweekly", weekday: "monday", minuteOfDay: 30, anchorDate: "2026-11-04" },
            { cadence: 4, weekday: 1, minuteOfDay: 30, anchorDate: "2026-11-04" },
        ],
        [
            { cadence: "monthly", dayOfMonth: 31, minuteOfDay: 600 },
            { cadence: 5, dayOfMonth: 31, minuteOfDay: 600 },
        ],
    ] as const)("sends a valid %o schedule", async (schedule, expected) => {
        const { transport, service } = serviceWith();
        await service.setRule(setInput({ schedule }));
        expect(transport.lastCall()?.message.schedule).toEqual(expected);
    });

    it.each([
        ["hourly with minuteOfDay", { cadence: "hourly", minuteOfHour: 0, minuteOfDay: 0 }],
        ["hourly minute out of range", { cadence: "hourly", minuteOfHour: 60 }],
        ["daily with weekday", { cadence: "daily", minuteOfDay: 0, weekday: "monday" }],
        ["daily with minuteOfHour", { cadence: "daily", minuteOfDay: 0, minuteOfHour: 5 }],
        ["daily minute out of range", { cadence: "daily", minuteOfDay: 1440 }],
        ["weekly without weekday", { cadence: "weekly", minuteOfDay: 0 }],
        ["weekly with ISO weekday number", { cadence: "weekly", weekday: 1, minuteOfDay: 0 }],
        [
            "weekly with anchorDate",
            { cadence: "weekly", weekday: "monday", minuteOfDay: 0, anchorDate: "2026-11-02" },
        ],
        ["biweekly without anchorDate", { cadence: "biweekly", weekday: "monday", minuteOfDay: 0 }],
        [
            "biweekly with impossible date",
            { cadence: "biweekly", weekday: "monday", minuteOfDay: 0, anchorDate: "2026-02-30" },
        ],
        [
            "biweekly with non-ISO date",
            { cadence: "biweekly", weekday: "monday", minuteOfDay: 0, anchorDate: "11/02/2026" },
        ],
        ["monthly day 0", { cadence: "monthly", dayOfMonth: 0, minuteOfDay: 0 }],
        ["monthly day 32", { cadence: "monthly", dayOfMonth: 32, minuteOfDay: 0 }],
        [
            "monthly with weekday",
            { cadence: "monthly", dayOfMonth: 1, minuteOfDay: 0, weekday: "monday" },
        ],
        ["unknown cadence", { cadence: "yearly", minuteOfDay: 0 }],
    ])("rejects %s before sending", async (_name, schedule) => {
        const { transport, service } = serviceWith();
        await expect(
            service.setRule(setInput({ schedule: schedule as never })),
        ).rejects.toBeInstanceOf(ValidationError);
        expect(transport.calls).toHaveLength(0);
    });

    it("rejects destination counts outside 1–32, duplicate assets, bad versions and bad names", async () => {
        const { transport, service } = serviceWith();
        const many = Array.from({ length: 33 }, (_, i) => ({
            ...destination,
            target: { ...destination.target, assetId: i + 1 },
        }));
        for (const input of [
            setInput({ payout: { type: "sweep", destinations: [] } }),
            setInput({ payout: { type: "sweep", destinations: many } }),
            setInput({
                payout: { type: "sweep", destinations: [destination, { ...destination }] },
            }),
            setInput({ expectedVersion: -1 }),
            setInput({ expectedVersion: 1.5 }),
            setInput({ name: "a".repeat(65) }),
            setInput({ name: "bad\nname" }),
        ]) {
            await expect(service.setRule(input)).rejects.toBeInstanceOf(ValidationError);
        }
        await expect(
            service.setRule(
                setInput({
                    name: "Treasury sweep ✓",
                    payout: { type: "sweep", destinations: many.slice(0, 32) },
                }),
            ),
        ).resolves.toBeDefined();
        expect(transport.calls).toHaveLength(1);
    });
});

describe("AutoWithdrawService U128 decimal conversions and presence", () => {
    it("encodes sweep decimal amounts and keepAtLeast as exact 18-decimal U128 values", async () => {
        const { transport, service } = serviceWith();
        const u128Max = (1n << 128n) - 1n;
        await service.setRule(
            setInput({
                name: "Weekly",
                payout: {
                    type: "sweep",
                    destinations: [
                        {
                            ...destination,
                            minAmount: "0.000000000000000001",
                            maxAmount: "1000.5",
                            keepAtLeast: "250",
                        },
                        {
                            target: { ...destination.target, assetId: 3 },
                            minAmount: "0",
                            maxAmount: "340282366920938463463.374607431768211455",
                            keepAtLeast: null,
                        },
                    ],
                    minUsdValue: "25.75",
                },
            }),
        );

        expect(transport.lastCall()?.message).toEqual({
            expectedVersion: 0,
            name: "Weekly",
            schedule: { cadence: 1, minuteOfDay: 0 },
            payout: {
                case: "sweep",
                value: {
                    destinations: [
                        {
                            target: {
                                assetId: 2,
                                destinationChainId: 8453n,
                                destinationAddress: "0xabc",
                            },
                            minAmountE18: toU128(1n),
                            maxAmountE18: toU128(1_000_500_000_000_000_000_000n),
                            keepAtLeastE18: toU128(250n * E18),
                        },
                        {
                            target: {
                                assetId: 3,
                                destinationChainId: 8453n,
                                destinationAddress: "0xabc",
                            },
                            minAmountE18: toU128(0n),
                            maxAmountE18: toU128(u128Max),
                        },
                    ],
                    minUsdValueE18: toU128(25_750_000_000_000_000_000n),
                },
            },
        });
    });

    it.each([
        ["more than 18 decimals", { minAmount: "0.0000000000000000001" }],
        ["above U128", { maxAmount: "340282366920938463463.374607431768211456" }],
        ["negative", { minAmount: "-1" }],
        ["not a decimal", { maxAmount: "1e3" }],
        ["max below min", { minAmount: "5", maxAmount: "4" }],
        ["zero max", { minAmount: "0", maxAmount: "0" }],
        ["negative keepAtLeast", { keepAtLeast: "-1" }],
    ])("rejects an amount %s", async (_name, amounts) => {
        const { transport, service } = serviceWith();
        await expect(
            service.setRule(
                setInput({
                    payout: { type: "sweep", destinations: [{ ...destination, ...amounts }] },
                }),
            ),
        ).rejects.toBeInstanceOf(ValidationError);
        expect(transport.calls).toHaveLength(0);
    });

    it.each([
        [
            "a sweep maximum below its minimum",
            { type: "sweep", destinations: [{}, {}, { minAmount: "10", maxAmount: "5" }] },
            "payout.destinations.2.maxAmount must be greater than 0 and at least minAmount: 5",
        ],
        [
            "a sweep amount that is no decimal",
            { type: "sweep", destinations: [{}, { keepAtLeast: "-1" }] },
            "payout.destinations.1.keepAtLeast must be a non-negative decimal number: -1",
        ],
        [
            "a zero fixed amount",
            { type: "fixed", destinations: [{ amount: "1" }, { amount: "0" }] },
            "payout.destinations.1.amount must be greater than 0: 0",
        ],
    ])("names the destination of %s", async (_name, { type, destinations }, message) => {
        const { transport, service } = serviceWith();
        const payout = {
            type,
            destinations: destinations.map((amounts, index) => ({
                ...(type === "sweep" ? destination : {}),
                target: { ...destination.target, assetId: index + 1 },
                ...amounts,
            })),
        };
        const error = await service
            .setRule(setInput({ payout: payout as never }))
            .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(ValidationError);
        expect((error as ValidationError).message).toContain(message);
        expect(transport.calls).toHaveLength(0);
    });

    it("names the conversion source of a bad amount", async () => {
        const { transport, service } = serviceWith();
        await expect(
            service.setRule(
                setInput({
                    conversion: {
                        payoutAssetId: 2,
                        sources: [{ assetId: 3 }, { assetId: 4, maxPerRun: "x" }],
                    },
                }),
            ),
        ).rejects.toThrow("conversion.sources.1.maxPerRun must be a non-negative decimal number");
        expect(transport.calls).toHaveLength(0);
    });

    it("rejects a USD minimum with more than 18 decimals and omits it when null", async () => {
        const { transport, service } = serviceWith();
        await expect(
            service.setRule(
                setInput({
                    payout: {
                        type: "sweep",
                        destinations: [destination],
                        minUsdValue: "0.0000000000000000001",
                    },
                }),
            ),
        ).rejects.toBeInstanceOf(ValidationError);
        await service.setRule(
            setInput({
                payout: { type: "sweep", destinations: [destination], minUsdValue: null },
            }),
        );
        const payout = transport.lastCall()?.message.payout as { value: Record<string, unknown> };
        expect(payout.value).not.toHaveProperty("minUsdValueE18");
    });

    it("preserves U128 wire presence for omitted vs explicitly zero conversion caps", () => {
        const parsed = parse(
            SetAutoWithdrawRuleInputSchema,
            setInput({
                conversion: {
                    payoutAssetId: 2,
                    sources: [
                        // Omitted keepAtLeast and maxPerRun -> unset (no cap)
                        { assetId: 1 },
                        // Explicitly zero keepAtLeast and maxPerRun -> present as U128(0) (sells nothing)
                        { assetId: 3, keepAtLeast: "0", maxPerRun: "0" },
                        // Positive keepAtLeast and null maxPerRun -> keepAtLeast set, maxPerRun unset
                        { assetId: 4, keepAtLeast: "100", maxPerRun: null },
                    ],
                },
            }),
        );
        const message = create(Proto.SetAutoWithdrawRuleRequestSchema, parsed);
        const decoded = fromBinary(
            Proto.SetAutoWithdrawRuleRequestSchema,
            toBinary(Proto.SetAutoWithdrawRuleRequestSchema, message),
        );

        expect(decoded.conversion?.sources[0]?.keepAtLeastE18).toBeUndefined();
        expect(decoded.conversion?.sources[0]?.maxPerRunE18).toBeUndefined();

        expect(decoded.conversion?.sources[1]?.keepAtLeastE18).toEqual(
            create(Proto.AutoWithdrawConversionSourceSchema, {
                keepAtLeastE18: toU128(0n),
            }).keepAtLeastE18,
        );
        expect(decoded.conversion?.sources[1]?.maxPerRunE18).toEqual(
            create(Proto.AutoWithdrawConversionSourceSchema, {
                maxPerRunE18: toU128(0n),
            }).maxPerRunE18,
        );

        expect(decoded.conversion?.sources[2]?.keepAtLeastE18).toMatchObject({
            hi: 5n,
            lo: 7_766_279_631_452_241_920n,
        });
        expect(decoded.conversion?.sources[2]?.maxPerRunE18).toBeUndefined();
    });

    it("decodes a rule's amounts, enums, ids, sweep payout, conversion and times", async () => {
        const { service } = serviceWith({
            rule: rawRule({
                ruleId: 101n,
                subaccountId: 42n,
                name: "Primary sweep",
                createdByAccountId: 77n,
                payout: {
                    case: "sweep",
                    value: {
                        destinations: [
                            {
                                target: {
                                    assetId: 2,
                                    destinationChainId: 8453n,
                                    destinationAddress: "0xabc",
                                },
                                minAmountE18: toU128(10n * E18),
                                maxAmountE18: toU128(1_000_500_000_000_000_000_000n),
                                keepAtLeastE18: toU128(50n * E18),
                                minFloorE18: toU128(E18 / 2n),
                            },
                        ],
                        minUsdValueE18: toU128(100n * E18 + 1n),
                    },
                },
                conversion: {
                    payoutAssetId: 2,
                    sources: [
                        { assetId: 1, keepAtLeastE18: toU128(0n), maxPerRunE18: toU128(0n) },
                        { assetId: 3, keepAtLeastE18: toU128(25n * E18) },
                    ],
                    twapDurationMs: 600_000n,
                },
                pause: {
                    assetId: 2,
                    reason: "destination_not_whitelisted",
                    pausedAt: ts(1_700_000_100),
                },
            }),
        });

        await expect(service.getRule({ ruleId: RULE_ID })).resolves.toEqual({
            ruleId: RULE_ID,
            subaccountId: formatPublicId("account", 42n),
            version: 3,
            name: "Primary sweep",
            enabled: true,
            schedule: { cadence: "weekly", weekday: "friday", minuteOfDay: 90 },
            payout: {
                type: "sweep",
                destinations: [
                    {
                        target: {
                            assetId: 2,
                            destinationChainId: 8453,
                            destinationAddress: "0xabc",
                        },
                        minAmount: "10",
                        maxAmount: "1000.5",
                        keepAtLeast: "50",
                        minFloor: "0.5",
                    },
                ],
                minUsdValue: "100.000000000000000001",
            },
            conversion: {
                payoutAssetId: 2,
                sources: [
                    { assetId: 1, keepAtLeast: "0", maxPerRun: "0" },
                    { assetId: 3, keepAtLeast: "25", maxPerRun: null },
                ],
                twapDurationMs: 600_000,
            },
            createdAt: 1_700_000_000_000,
            updatedAt: 1_700_000_000_000,
            createdByAccountId: formatPublicId("account", 77n),
            pause: {
                assetId: 2,
                reason: "destination_not_whitelisted",
                pausedAt: 1_700_000_100_000,
            },
        });
    });

    it("decodes a root rule with no USD minimum, no pause, unknown cadence and unknown future payout mode", async () => {
        const { service } = serviceWith({
            rule: rawRule({
                schedule: { cadence: 99 },
                payout: { case: "future", value: {} } as never,
            }),
        });
        await expect(service.getRule({ ruleId: RULE_ID })).resolves.toMatchObject({
            ruleId: RULE_ID,
            subaccountId: "",
            createdByAccountId: "",
            schedule: { cadence: "unspecified" },
            payout: { type: "unspecified" },
            conversion: null,
            pause: null,
        });
    });
});

describe("AutoWithdrawService conversion", () => {
    it("sends conversion config and omits it for an in-kind rule", async () => {
        const { transport, service } = serviceWith({
            rule: rawRule({
                conversion: {
                    payoutAssetId: 2,
                    sources: [{ assetId: 1, maxPerRunE18: toU128(500n * E18) }],
                    twapDurationMs: 600_000n,
                },
            }),
        });

        await expect(
            service.setRule(
                setInput({
                    conversion: {
                        payoutAssetId: 2,
                        sources: [{ assetId: 1, maxPerRun: "500" }],
                        twapDurationMs: 600_000,
                    },
                }),
            ),
        ).resolves.toMatchObject({
            conversion: {
                payoutAssetId: 2,
                sources: [{ assetId: 1, keepAtLeast: null, maxPerRun: "500" }],
                twapDurationMs: 600_000,
            },
        });
        expect(transport.lastCall()?.message).toMatchObject({
            conversion: {
                payoutAssetId: 2,
                sources: [{ assetId: 1, maxPerRunE18: toU128(500n * E18) }],
                twapDurationMs: 600_000n,
            },
        });

        await service.setRule(setInput({ conversion: null }));
        expect(transport.lastCall()?.message).not.toHaveProperty("conversion");
    });

    it("reads a conversion rule's zero TWAP duration as the 300000 ms default", async () => {
        expect(AUTO_WITHDRAW_CONVERSION_TWAP_MIN_DURATION_MS).toBe(60_000);
        expect(AUTO_WITHDRAW_CONVERSION_TWAP_MAX_DURATION_MS).toBe(3_600_000);
        expect(AUTO_WITHDRAW_CONVERSION_TWAP_DEFAULT_DURATION_MS).toBe(300_000);

        const { service } = serviceWith({
            rule: rawRule({
                conversion: {
                    payoutAssetId: 2,
                    sources: [{ assetId: 1 }],
                    twapDurationMs: 0n,
                },
            }),
        });

        await expect(
            service.setRule(
                setInput({ conversion: { payoutAssetId: 2, sources: [{ assetId: 1 }] } }),
            ),
        ).resolves.toMatchObject({
            conversion: {
                payoutAssetId: 2,
                sources: [{ assetId: 1, keepAtLeast: null, maxPerRun: null }],
                twapDurationMs: AUTO_WITHDRAW_CONVERSION_TWAP_DEFAULT_DURATION_MS,
            },
        });
    });

    it.each([
        ["a zero payout asset", { payoutAssetId: 0, sources: [{ assetId: 1 }] }],
        ["empty sources", { payoutAssetId: 2, sources: [] }],
        ["duplicate sources", { payoutAssetId: 2, sources: [{ assetId: 1 }, { assetId: 1 }] }],
        ["source equal to payoutAssetId", { payoutAssetId: 2, sources: [{ assetId: 2 }] }],
        [
            "a fractional TWAP duration",
            { payoutAssetId: 2, sources: [{ assetId: 1 }], twapDurationMs: 60_000.5 },
        ],
        [
            "a zero TWAP duration",
            { payoutAssetId: 2, sources: [{ assetId: 1 }], twapDurationMs: 0 },
        ],
    ])("rejects conversion with %s before sending", async (_name, conversion) => {
        const { transport, service } = serviceWith();
        await expect(
            service.setRule(setInput({ conversion: conversion as never })),
        ).rejects.toBeInstanceOf(ValidationError);
        expect(transport.calls).toHaveLength(0);
    });

    it("decodes a converting run's swap and skipped conversions", async () => {
        const { service } = serviceWith({
            runs: [
                {
                    runId: 505n,
                    ruleId: 101n,
                    runSeq: 13n,
                    ruleVersion: 4,
                    scheduledFor: ts(1_700_007_200),
                    state: Proto.AutoWithdrawRunState.RUN_CONVERTING,
                    reason: "",
                    steps: [],
                    createdAt: ts(1_700_007_201),
                    conversions: [
                        {
                            sourceAssetId: 1,
                            amountE18: toU128(E18 / 2n),
                            swapId: 77n,
                            execution: create(SwapProto.ExecutionSchema, {
                                strategy: {
                                    case: "twap",
                                    value: { durationMs: 600_000n, sliceIntervalMs: 60_000n },
                                },
                            }),
                            status: SwapProto.SwapStatus.PARTIALLY_COMPLETED,
                            reason: SwapProto.SwapReason.INTERMEDIATE_BELOW_MINIMUM,
                            isTerminal: true,
                            executedAmountE18: toU128(E18 / 2n),
                            unspentAmountE18: toU128(0n),
                            receivedAmountE18: toU128(31_000n * E18),
                            legs: [
                                create(SwapProto.SwapLegSchema, {
                                    leg: 0,
                                    symbolId: 9,
                                    side: SwapProto.Side.SELL,
                                    spentE18: toU128(E18 / 2n),
                                    receivedE18: toU128(31_000n * E18),
                                    feeE18: toU128(31n * E18),
                                    feeAssetId: 2,
                                }),
                            ],
                            skipReason: "",
                        },
                        {
                            sourceAssetId: 5,
                            amountE18: toU128(E18),
                            swapId: 0n,
                            isTerminal: true,
                            legs: [],
                            skipReason: "source_cap_zero",
                        },
                        {
                            sourceAssetId: 6,
                            amountE18: toU128(2n * E18),
                            swapId: 0n,
                            isTerminal: false,
                            legs: [],
                            skipReason: "",
                            waitReason: Proto.AutoWithdrawConversionWaitReason.OPEN_SWAP_LIMIT,
                        },
                    ],
                },
            ],
            nextPageToken: "",
        });

        const { runs } = await service.listRuns();
        expect(runs[0]).toMatchObject({
            runId: RUN_ID,
            ruleId: RULE_ID,
            state: "converting",
            finishedAt: null,
        });
        expect(runs[0]?.conversions).toEqual([
            {
                sourceAssetId: 1,
                amount: "0.5",
                swapId: formatPublicId("swap", 77n),
                execution: {
                    type: "twap",
                    durationMs: 600_000,
                    sliceIntervalMs: 60_000,
                    jitterEnabled: false,
                },
                status: "partially_completed",
                reason: "intermediate_below_minimum",
                isTerminal: true,
                executedAmount: "0.5",
                unspentAmount: "0",
                receivedAmount: "31000",
                legs: [
                    {
                        leg: 0,
                        symbolId: 9,
                        side: "sell",
                        spent: "0.5",
                        received: "31000",
                        fee: "31",
                        feeAssetId: 2,
                    },
                ],
                skipReason: null,
                waitReason: null,
                payoutAssetId: 0,
            },
            {
                sourceAssetId: 5,
                amount: "1",
                swapId: null,
                execution: null,
                status: null,
                reason: null,
                isTerminal: true,
                executedAmount: "0",
                unspentAmount: "0",
                receivedAmount: "0",
                legs: [],
                skipReason: "source_cap_zero",
                waitReason: null,
                payoutAssetId: 0,
            },
            {
                sourceAssetId: 6,
                amount: "2",
                swapId: null,
                execution: null,
                status: null,
                reason: null,
                isTerminal: false,
                executedAmount: "0",
                unspentAmount: "0",
                receivedAmount: "0",
                legs: [],
                skipReason: null,
                waitReason: "open_swap_limit",
                payoutAssetId: 0,
            },
        ]);
    });

    it("decodes a preview asset's conversion quote including sellAmount", async () => {
        const { service } = serviceWith({
            previews: [
                {
                    ruleId: 101n,
                    ruleVersion: 4,
                    status: Proto.AutoWithdrawPreviewStatus.WILL_PAY,
                    assets: [
                        {
                            assetId: 1,
                            availableE18: toU128(2n * E18),
                            payableE18: toU128(0n),
                            heldBackE18: toU128(E18),
                            holdReason: "converts",
                            conversion: {
                                payoutAssetId: 2,
                                sellAmountE18: toU128(E18),
                                expectedAmountOutE18: toU128(62_000n * E18),
                                minAmountOutE18: toU128(61_380n * E18),
                                priceImpactBps: 12,
                                execution: create(SwapProto.ExecutionSchema, {
                                    strategy: { case: "market", value: {} },
                                }),
                                skipReason: "",
                            },
                        },
                    ],
                },
            ],
            computedAt: ts(1_700_000_000),
        });

        const result = await service.previewRuns();
        expect(result.previews[0]?.assets[0]).toMatchObject({
            holdReason: "converts",
            payable: "0",
            heldBack: "1",
            conversion: {
                payoutAssetId: 2,
                sellAmount: "1",
                expectedAmountOut: "62000",
                minAmountOut: "61380",
                priceImpactBps: 12,
                execution: { type: "market" },
                skipReason: null,
            },
        });
    });
});

describe("AutoWithdrawService account scope and rule CRUD", () => {
    it("lists rules for the resolved account, main, or an explicit subaccount", async () => {
        const transport = unaryTransport({ rules: [rawRule()] });
        const service = new AutoWithdrawService(
            { authApi: transport.transport },
            subaccountResolverStub(formatPublicId("account", 42n)),
        );

        const rules = await service.listRules();
        expect(rules).toHaveLength(1);
        expect(rules[0]?.ruleId).toBe(RULE_ID);
        expect(transport.lastCall()?.message).toEqual({ subaccountId: 42n });

        await service.listRules({ account: "main" });
        expect(transport.lastCall()?.message).toEqual({});

        await service.listRules({ account: { subaccountId: formatPublicId("account", 7n) } });
        expect(transport.lastCall()?.message).toEqual({ subaccountId: 7n });

        await expect(
            service.listRules({ subaccountId: formatPublicId("account", 7n) } as never),
        ).rejects.toBeInstanceOf(ValidationError);
    });

    it("resolves active account when creating a rule, and omits subaccountId when updating by ruleId without account", async () => {
        const transport = unaryTransport({ rule: rawRule() });
        const service = new AutoWithdrawService(
            { authApi: transport.transport },
            subaccountResolverStub(formatPublicId("account", 42n)),
        );

        await service.setRule(setInput());
        expect(transport.lastCall()?.message).toMatchObject({ subaccountId: 42n });

        await service.setRule(setInput({ ruleId: RULE_ID, expectedVersion: 3 }));
        expect(transport.lastCall()?.message).toMatchObject({ ruleId: 101n, expectedVersion: 3 });
        expect(transport.lastCall()?.message).not.toHaveProperty("subaccountId");

        await service.setRule(
            setInput({
                ruleId: RULE_ID,
                account: { subaccountId: formatPublicId("account", 9n) },
                expectedVersion: 3,
            }),
        );
        expect(transport.lastCall()?.message).toMatchObject({
            ruleId: 101n,
            subaccountId: 9n,
            expectedVersion: 3,
        });
    });

    it("deletes a rule by ruleId and expectedVersion without step-up", async () => {
        const { transport, service } = serviceWith({});
        await expect(
            service.deleteRule({ ruleId: RULE_ID, expectedVersion: 3 }),
        ).resolves.toBeUndefined();
        expect(transport.lastCall()?.message).toEqual({ ruleId: 101n, expectedVersion: 3 });
        expect(new Headers(transport.lastCall()?.headers).has(AUTH_STEP_UP_HEADER_NAME)).toBe(
            false,
        );
    });
});

describe("AutoWithdrawService step-up", () => {
    it("sends the step-up token on set and resume, and pauses without one", async () => {
        const { transport, service } = serviceWith({
            rule: rawRule({ version: 4, enabled: false }),
        });

        await service.setRule(setInput({ ruleId: RULE_ID, expectedVersion: 3 }), {
            stepUpToken: " fresh ",
        });
        expect(new Headers(transport.lastCall()?.headers).get(AUTH_STEP_UP_HEADER_NAME)).toBe(
            "fresh",
        );

        // A paused version keeps its destinations, so it can resume to them.
        await expect(
            service.setRuleEnabled({
                ruleId: RULE_ID,
                expectedVersion: 3,
                enabled: false,
            }),
        ).resolves.toMatchObject({
            ruleId: RULE_ID,
            version: 4,
            enabled: false,
            payout: { type: "sweep", destinations: [{ target: { assetId: 2 } }] },
        });
        expect(transport.lastCall()?.message).toEqual({
            ruleId: 101n,
            expectedVersion: 3,
            enabled: false,
        });
        expect(new Headers(transport.lastCall()?.headers).has(AUTH_STEP_UP_HEADER_NAME)).toBe(
            false,
        );

        await service.setRuleEnabled(
            { ruleId: RULE_ID, expectedVersion: 4, enabled: true },
            { stepUpToken: "fresh-2" },
        );
        expect(transport.lastCall()?.message).toEqual({
            ruleId: 101n,
            expectedVersion: 4,
            enabled: true,
        });
        expect(new Headers(transport.lastCall()?.headers).get(AUTH_STEP_UP_HEADER_NAME)).toBe(
            "fresh-2",
        );
        await expect(
            service.setRuleEnabled({ ruleId: RULE_ID, expectedVersion: 4 } as never),
        ).rejects.toBeInstanceOf(ValidationError);
    });

    it("surfaces step-up and elevation requirements as the typed MFA errors", async () => {
        const authError = (code: AuthErrorCode) =>
            new ConnectError("verification required", Code.PermissionDenied, undefined, [
                { desc: AuthErrorDetailSchema, value: create(AuthErrorDetailSchema, { code }) },
            ]);

        const stepUp = rejectingService(authError(AuthErrorCode.AUTH_STEP_UP_REQUIRED));
        const err = await stepUp.setRule(setInput()).catch((e: unknown) => e);
        expect.soft(err).toBeInstanceOf(StepUpRequiredError);
        expect(isFreshStepUpRequiredError(err)).toBe(true);

        const elevation = rejectingService(authError(AuthErrorCode.AUTH_MFA_ELEVATION_REQUIRED));
        await expect(
            elevation.setRuleEnabled({ ruleId: RULE_ID, expectedVersion: 1, enabled: true }),
        ).rejects.toBeInstanceOf(SessionElevationRequiredError);
    });
});

describe("AutoWithdrawService version conflicts and rule limits", () => {
    const withdrawError = (code: Code, withdrawCode: ErrorCode, maxRules = 0) =>
        new ConnectError("expected version 2, current 3", code, undefined, [
            {
                desc: ErrorDetailSchema,
                value: create(ErrorDetailSchema, { code: withdrawCode, maxRules }),
            },
        ]);

    it("maps the withdraw version conflict details and bare Aborted to RevisionConflictError", async () => {
        for (const error of [
            withdrawError(Code.Aborted, ErrorCode.VERSION_CONFLICT),
            withdrawError(Code.FailedPrecondition, ErrorCode.CONFLICT),
            withdrawError(Code.Aborted, ErrorCode.CONFLICT),
            new ConnectError("stale", Code.Aborted),
        ]) {
            const service = rejectingService(error);
            for (const call of [
                () => service.setRule(setInput({ ruleId: RULE_ID, expectedVersion: 2 })),
                () =>
                    service.setRuleEnabled({
                        ruleId: RULE_ID,
                        expectedVersion: 2,
                        enabled: false,
                    }),
                () => service.deleteRule({ ruleId: RULE_ID, expectedVersion: 2 }),
            ]) {
                const err = await call().catch((e: unknown) => e);
                expect(err).toBeInstanceOf(RevisionConflictError);
                expect(isRevisionConflictError(err)).toBe(true);
                expect((err as RevisionConflictError).retryable).toBe(false);
                expect((err as RevisionConflictError).cause).toBe(error);
            }
        }
    });

    it("maps AUTO_WITHDRAW_RULE_LIMIT_REACHED with maxRules to non-retryable PreconditionFailedError", async () => {
        const service = rejectingService(
            withdrawError(Code.ResourceExhausted, ErrorCode.AUTO_WITHDRAW_RULE_LIMIT_REACHED, 1),
        );
        const err = await service.setRule(setInput()).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(PreconditionFailedError);
        expect((err as PreconditionFailedError).retryable).toBe(false);
        expect((err as PreconditionFailedError).detail).toEqual({
            service: "withdraw",
            code: "AUTO_WITHDRAW_RULE_LIMIT_REACHED",
            maxRules: 1,
        });
    });

    it("keeps the typed error of an Aborted that carries a detail", async () => {
        const authAborted = (code: AuthErrorCode) =>
            new ConnectError("verification required", Code.Aborted, undefined, [
                { desc: AuthErrorDetailSchema, value: create(AuthErrorDetailSchema, { code }) },
            ]);
        const cases: [ConnectError, (err: unknown) => void][] = [
            [
                authAborted(AuthErrorCode.AUTH_STEP_UP_REQUIRED),
                (err) => {
                    expect.soft(err).toBeInstanceOf(StepUpRequiredError);
                    expect.soft(isFreshStepUpRequiredError(err)).toBe(true);
                },
            ],
            [
                authAborted(AuthErrorCode.AUTH_MFA_ELEVATION_REQUIRED),
                (err) => expect.soft(err).toBeInstanceOf(SessionElevationRequiredError),
            ],
            [
                withdrawError(Code.Aborted, ErrorCode.STEP_UP_UNAVAILABLE),
                (err) => {
                    expect.soft(err).toBeInstanceOf(ServiceUnavailableError);
                    expect.soft((err as ServiceUnavailableError).retryable).toBe(true);
                },
            ],
            [
                withdrawError(Code.Aborted, ErrorCode.RATE_LIMIT_EXCEEDED),
                (err) => expect.soft(err).toBeInstanceOf(RateLimitError),
            ],
            [
                withdrawError(Code.DeadlineExceeded, ErrorCode.REQUEST_DEADLINE_EXCEEDED),
                (err) => {
                    expect.soft(err).toBeInstanceOf(RequestDeadlineExceededError);
                    expect.soft((err as RequestDeadlineExceededError).retryable).toBe(true);
                },
            ],
            [
                // A detail the SDK cannot decode is not a bare Aborted either.
                Object.assign(new ConnectError("aborted", Code.Aborted), {
                    details: [{ type: "example.v1.UnknownDetail", value: new Uint8Array() }],
                }),
                (err) => expect.soft(err).toBeInstanceOf(TransientError),
            ],
        ];

        for (const [error, check] of cases) {
            const service = rejectingService(error);
            for (const call of [
                () => service.setRule(setInput({ ruleId: RULE_ID, expectedVersion: 2 })),
                () =>
                    service.setRuleEnabled({
                        ruleId: RULE_ID,
                        expectedVersion: 2,
                        enabled: false,
                    }),
                () => service.deleteRule({ ruleId: RULE_ID, expectedVersion: 2 }),
            ]) {
                const err = await call().catch((e: unknown) => e);
                expect.soft(err, error.rawMessage).not.toBeInstanceOf(RevisionConflictError);
                check(err);
            }
        }
    });

    it("leaves other write failures unchanged", async () => {
        const service = rejectingService(
            withdrawError(Code.FailedPrecondition, ErrorCode.EXTERNAL_DESTINATION_NOT_WHITELISTED),
        );
        const err = await service.setRule(setInput()).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(PreconditionFailedError);
        expect(err).not.toBeInstanceOf(RevisionConflictError);
    });
});

describe("AutoWithdrawService runs", () => {
    it("sends paging and ruleId filter input and decodes a page of runs", async () => {
        const { transport, service } = serviceWith({
            runs: [
                {
                    runId: 505n,
                    ruleId: 101n,
                    runSeq: 12n,
                    ruleVersion: 3,
                    scheduledFor: ts(1_700_003_600),
                    state: Proto.AutoWithdrawRunState.RUN_PARTIALLY_FAILED,
                    reason: "",
                    steps: [
                        {
                            assetId: 2,
                            destinationChainId: 8453n,
                            destinationAddress: "0xabc",
                            availableE18: toU128(1_500n * E18),
                            amountE18: toU128(1_000_500_000_000_000_000_000n),
                            state: Proto.AutoWithdrawStepState.STEP_COMPLETED,
                            reason: "",
                            intentId: "intent-1",
                            txHash: "0xdead",
                            valueUsdE18: toU128(999n * E18),
                            networkFeeE18: toU128((4n * E18) / 10n),
                        },
                        {
                            assetId: 3,
                            destinationChainId: 1n,
                            destinationAddress: "0xdef",
                            availableE18: toU128(5n),
                            amountE18: toU128(0n),
                            state: Proto.AutoWithdrawStepState.STEP_SKIPPED,
                            reason: "below_reserve",
                            intentId: "",
                            txHash: "",
                        },
                    ],
                    createdAt: ts(1_700_003_601),
                    finishedAt: ts(1_700_003_700),
                },
                {
                    runId: 504n,
                    ruleId: 101n,
                    runSeq: 11n,
                    ruleVersion: 3,
                    scheduledFor: ts(1_700_000_000),
                    state: 42,
                    reason: "nothing_to_pay",
                    steps: [],
                    createdAt: ts(1_700_000_001),
                },
            ],
            nextPageToken: "cursor-2",
        });

        const page = await service.listRuns({
            account: "main",
            ruleId: RULE_ID,
            limit: 2,
            pageToken: " cursor-1 ",
        });
        expect(transport.lastCall()?.message).toEqual({
            ruleId: 101n,
            limit: 2,
            pageToken: "cursor-1",
        });
        expect(page).toEqual({
            runs: [
                {
                    runId: RUN_ID,
                    ruleId: RULE_ID,
                    runSeq: "12",
                    ruleVersion: 3,
                    scheduledFor: 1_700_003_600_000,
                    state: "partially_failed",
                    reason: null,
                    steps: [
                        {
                            assetId: 2,
                            destinationChainId: 8453,
                            destinationAddress: "0xabc",
                            available: "1500",
                            amount: "1000.5",
                            valueUsd: "999",
                            networkFee: "0.4",
                            state: "completed",
                            reason: null,
                            intentId: "intent-1",
                            txHash: "0xdead",
                            fixedAmount: null,
                            fundsLocation: null,
                        },
                        {
                            assetId: 3,
                            destinationChainId: 1,
                            destinationAddress: "0xdef",
                            available: "0.000000000000000005",
                            amount: "0",
                            valueUsd: null,
                            networkFee: null,
                            state: "skipped",
                            reason: "below_reserve",
                            intentId: null,
                            txHash: null,
                            fixedAmount: null,
                            fundsLocation: null,
                        },
                    ],
                    createdAt: 1_700_003_601_000,
                    finishedAt: 1_700_003_700_000,
                    conversions: [],
                    ruleName: "",
                },
                {
                    runId: formatPublicId("autoWithdrawRun", 504n),
                    ruleId: RULE_ID,
                    runSeq: "11",
                    ruleVersion: 3,
                    scheduledFor: 1_700_000_000_000,
                    state: "unspecified",
                    reason: "nothing_to_pay",
                    steps: [],
                    createdAt: 1_700_000_001_000,
                    finishedAt: null,
                    conversions: [],
                    ruleName: "",
                },
            ],
            nextPageToken: "cursor-2",
        });
    });

    it("defaults paging and rejects an out-of-range limit", async () => {
        const { transport, service } = serviceWith({ runs: [], nextPageToken: "" });
        await expect(service.listRuns({ account: "main" })).resolves.toEqual({
            runs: [],
            nextPageToken: "",
        });
        expect(transport.lastCall()?.message).toEqual({ limit: 0, pageToken: "" });
        await expect(service.listRuns({ limit: 101 })).rejects.toBeInstanceOf(ValidationError);
    });
});

describe("AutoWithdrawService previews", () => {
    it("decodes rule previews, keeping unknown amounts and missing destinations null", async () => {
        const { transport, service } = serviceWith({
            previews: [
                {
                    ruleId: 101n,
                    ruleVersion: 3,
                    status: Proto.AutoWithdrawPreviewStatus.WILL_PAY,
                    nextRunAt: ts(1_700_003_600),
                    minUsdValueE18: toU128(25n * E18),
                    assets: [
                        {
                            assetId: 2,
                            destinationChainId: 8453n,
                            destinationAddress: "0xabc",
                            availableE18: toU128(5125n * (E18 / 10n)),
                            payableE18: toU128(500n * E18),
                            heldBackE18: toU128(125n * (E18 / 10n)),
                            holdReason: "keep_at_least",
                            minimumE18: toU128(50n * E18),
                            valueUsdE18: toU128(49995n * (E18 / 100n)),
                            pricedAt: ts(1_699_999_990),
                            networkFeeE18: toU128((4n * E18) / 10n),
                            networkFeeSampledAt: ts(1_699_999_900),
                        },
                        {
                            assetId: 9,
                            destinationChainId: 0n,
                            destinationAddress: "",
                            availableE18: toU128(E18),
                            payableE18: toU128(0n),
                            heldBackE18: toU128(E18),
                            holdReason: "future_open_reason",
                        },
                    ],
                },
            ],
            computedAt: ts(1_700_000_000),
        });

        await expect(
            service.previewRuns({ account: { subaccountId: formatPublicId("account", 9n) } }),
        ).resolves.toEqual({
            previews: [
                {
                    ruleId: RULE_ID,
                    ruleVersion: 3,
                    status: "will_pay",
                    nextRunAt: 1_700_003_600_000,
                    pause: null,
                    minUsdValue: "25",
                    assets: [
                        {
                            assetId: 2,
                            destinationChainId: 8453,
                            destinationAddress: "0xabc",
                            available: "512.5",
                            payable: "500",
                            heldBack: "12.5",
                            holdReason: "keep_at_least",
                            minimum: "50",
                            valueUsd: "499.95",
                            pricedAt: 1_699_999_990_000,
                            networkFee: "0.4",
                            networkFeeSampledAt: 1_699_999_900_000,
                            payableFrom: null,
                            conversion: null,
                        },
                        {
                            assetId: 9,
                            destinationChainId: null,
                            destinationAddress: null,
                            available: "1",
                            payable: "0",
                            heldBack: "1",
                            holdReason: "future_open_reason",
                            minimum: null,
                            valueUsd: null,
                            pricedAt: null,
                            networkFee: null,
                            networkFeeSampledAt: null,
                            payableFrom: null,
                            conversion: null,
                        },
                    ],
                },
            ],
            computedAt: 1_700_000_000_000,
        });
        expect(transport.lastCall()?.message).toEqual({ subaccountId: 9n });
    });

    it("decodes an empty preview list when the account has no rules", async () => {
        const { service } = serviceWith({
            previews: [],
            computedAt: ts(1_700_000_000),
        });
        await expect(service.previewRuns()).resolves.toEqual({
            previews: [],
            computedAt: 1_700_000_000_000,
        });
    });
});

describe("AutoWithdrawService fixed payouts", () => {
    const fixedTarget = { assetId: 2, destinationChainId: 8453, destinationAddress: "0xabc" };

    it("encodes fixed destination amounts as exact 18-decimal U128 values", async () => {
        const { transport, service } = serviceWith();
        await service.setRule(
            setInput({
                payout: {
                    type: "fixed",
                    destinations: [
                        { target: fixedTarget, amount: "250.5" },
                        { target: { ...fixedTarget, assetId: 3 }, amount: "0.000000000000000001" },
                    ],
                },
            }),
        );
        expect(transport.lastCall()?.message.payout).toEqual({
            case: "fixed",
            value: {
                destinations: [
                    {
                        target: { ...fixedTarget, destinationChainId: 8453n },
                        amountE18: toU128(250_500_000_000_000_000_000n),
                    },
                    {
                        target: { ...fixedTarget, assetId: 3, destinationChainId: 8453n },
                        amountE18: toU128(1n),
                    },
                ],
            },
        });
    });

    it.each([
        ["a zero amount", [{ target: fixedTarget, amount: "0" }]],
        ["no destinations", []],
        [
            "duplicate assets",
            [
                { target: fixedTarget, amount: "1" },
                { target: fixedTarget, amount: "2" },
            ],
        ],
    ])("rejects %s before sending", async (_name, destinations) => {
        const { transport, service } = serviceWith();
        await expect(
            service.setRule(setInput({ payout: { type: "fixed", destinations } })),
        ).rejects.toBeInstanceOf(ValidationError);
        expect(transport.calls).toHaveLength(0);
    });

    it("decodes a fixed rule and a fixed step's amount and funds location", async () => {
        const { service } = serviceWith({
            rule: rawRule({
                payout: {
                    case: "fixed",
                    value: {
                        destinations: [
                            {
                                target: { ...fixedTarget, destinationChainId: 8453n },
                                amountE18: toU128(250n * E18),
                                networkFeeE18: toU128(E18 / 4n),
                            },
                            {
                                target: { ...fixedTarget, assetId: 3, destinationChainId: 1n },
                                amountE18: toU128(5n * E18),
                            },
                        ],
                    },
                },
                updatedAt: ts(1_700_000_500),
            }),
        });
        const rule = await service.getRule({ ruleId: RULE_ID });
        expect(rule.payout).toEqual({
            type: "fixed",
            destinations: [
                { target: fixedTarget, amount: "250", networkFee: "0.25" },
                {
                    target: { ...fixedTarget, assetId: 3, destinationChainId: 1 },
                    amount: "5",
                    networkFee: null,
                },
            ],
        });
        expect(rule.updatedAt).toBe(1_700_000_500_000);
    });
});

describe("AutoWithdrawService run and check history", () => {
    it("reads one run by ID with its rule name and fixed step", async () => {
        const { transport, service } = serviceWith({
            run: {
                runId: 505n,
                ruleId: 101n,
                runSeq: 14n,
                ruleVersion: 5,
                ruleName: "Rent",
                scheduledFor: ts(1_700_010_800),
                state: Proto.AutoWithdrawRunState.RUN_FAILED,
                reason: "",
                steps: [
                    {
                        assetId: 2,
                        destinationChainId: 8453n,
                        destinationAddress: "0xabc",
                        availableE18: toU128(1_000n * E18),
                        amountE18: toU128(251n * E18),
                        fixedAmountE18: toU128(250n * E18),
                        state: Proto.AutoWithdrawStepState.STEP_FAILED,
                        reason: "account_liquidating",
                        intentId: "",
                        txHash: "",
                        fundsLocation: AutoWithdrawFundsLocation.FUNDS_ON_ACCOUNT,
                    },
                ],
                createdAt: ts(1_700_010_801),
            },
        });

        const run = await service.getRun({ account: "main", runId: RUN_ID });
        expect(transport.lastCall()?.message).toEqual({ runId: 505n });
        expect(run).toMatchObject({
            runId: RUN_ID,
            ruleId: RULE_ID,
            ruleName: "Rent",
            state: "failed",
            steps: [
                {
                    amount: "251",
                    fixedAmount: "250",
                    reason: "account_liquidating",
                    fundsLocation: "funds_on_account",
                },
            ],
        });
    });

    it("rejects a run ID of another kind before sending", async () => {
        const { transport, service } = serviceWith({ run: {} });
        await expect(service.getRun({ runId: RULE_ID })).rejects.toBeInstanceOf(ValidationError);
        expect(transport.calls).toHaveLength(0);
    });

    it("sends check filters and decodes a page of checks", async () => {
        const { transport, service } = serviceWith(
            create(Proto.ListAutoWithdrawChecksResponseSchema, {
                checks: [
                    {
                        ruleId: 101n,
                        ruleVersion: 3,
                        firstSlot: ts(1_700_000_000),
                        lastSlot: ts(1_700_007_200),
                        slotCount: 3,
                        outcome: Proto.AutoWithdrawCheckOutcome.NO_PAYOUT,
                        reason: "below_minimum",
                        destinations: [
                            {
                                assetId: 2,
                                availableE18: (5n * E18).toString(),
                                keepAtLeastE18: "0",
                                candidateE18: (5n * E18).toString(),
                                minimumE18: (10n * E18).toString(),
                                holdReason: "below_minimum",
                            },
                        ],
                        firstCheckedAt: ts(1_700_000_001),
                        lastCheckedAt: ts(1_700_007_201),
                        firstRead: {
                            tradingEpoch: 7n,
                            tradingSequence: 120n,
                            readAt: ts(1_700_000_001),
                        },
                        lastRead: { tradingEpoch: 7n, tradingSequence: 180n },
                    },
                    {
                        ruleId: 101n,
                        ruleVersion: 3,
                        firstSlot: ts(1_700_010_800),
                        lastSlot: ts(1_700_010_800),
                        slotCount: 1,
                        outcome: Proto.AutoWithdrawCheckOutcome.DEFERRED,
                        reason: "previous_run_active",
                        blockingRunId: 504n,
                    },
                    {
                        ruleId: 101n,
                        ruleVersion: 3,
                        slotCount: 1,
                        outcome: Proto.AutoWithdrawCheckOutcome.RUN_STARTED,
                        runId: 505n,
                    },
                ],
                nextPageToken: "cursor-2",
                coverageStart: ts(1_690_000_000),
                windowStart: ts(1_699_000_000),
                windowEnd: ts(1_700_100_000),
            }),
        );

        const page = await service.listChecks({
            account: "main",
            ruleId: RULE_ID,
            assetId: 2,
            outcomes: ["no_payout", "deferred"],
            startTime: 1_699_000_000_000,
            endTime: 1_700_100_000_500,
            limit: 50,
            pageToken: " cursor-1 ",
        });
        expect(transport.lastCall()?.message).toEqual({
            subaccountId: 0n,
            ruleId: 101n,
            assetId: 2,
            outcomes: [
                Proto.AutoWithdrawCheckOutcome.NO_PAYOUT,
                Proto.AutoWithdrawCheckOutcome.DEFERRED,
            ],
            startTime: { seconds: 1_699_000_000n, nanos: 0 },
            endTime: { seconds: 1_700_100_000n, nanos: 500_000_000 },
            limit: 50,
            pageToken: "cursor-1",
        });
        expect(page.nextPageToken).toBe("cursor-2");
        expect(page.coverageStart).toBe(1_690_000_000_000);
        expect(page.windowStart).toBe(1_699_000_000_000);
        expect(page.windowEnd).toBe(1_700_100_000_000);
        expect(page.checks[0]).toEqual({
            ruleId: RULE_ID,
            ruleVersion: 3,
            firstSlot: 1_700_000_000_000,
            lastSlot: 1_700_007_200_000,
            slotCount: 3,
            outcome: "no_payout",
            reason: "below_minimum",
            runId: null,
            blockingRunId: null,
            destinations: [
                {
                    assetId: 2,
                    available: "5",
                    keepAtLeast: "0",
                    candidate: "5",
                    minimum: "10",
                    fee: null,
                    requiredGross: null,
                    holdReason: "below_minimum",
                    valueUsd: null,
                    thresholdUsd: null,
                },
            ],
            aggregateUsd: null,
            aggregateThresholdUsd: null,
            firstCheckedAt: 1_700_000_001_000,
            lastCheckedAt: 1_700_007_201_000,
            firstRead: { tradingEpoch: "7", tradingSequence: "120", readAt: 1_700_000_001_000 },
            lastRead: { tradingEpoch: "7", tradingSequence: "180", readAt: null },
        });
        expect(page.checks[1]).toMatchObject({
            outcome: "deferred",
            reason: "previous_run_active",
            runId: null,
            blockingRunId: formatPublicId("autoWithdrawRun", 504n),
        });
        expect(page.checks[2]).toMatchObject({
            outcome: "run_started",
            reason: null,
            runId: RUN_ID,
            firstSlot: null,
            firstRead: null,
        });
    });

    it("defaults check paging and rejects an out-of-range limit", async () => {
        const { transport, service } = serviceWith(
            create(Proto.ListAutoWithdrawChecksResponseSchema),
        );
        await expect(service.listChecks()).resolves.toEqual({
            checks: [],
            nextPageToken: "",
            coverageStart: null,
            windowStart: null,
            windowEnd: null,
        });
        expect(transport.lastCall()?.message).toEqual({
            subaccountId: 0n,
            limit: 0,
            pageToken: "",
        });
        await expect(service.listChecks({ limit: 101 })).rejects.toBeInstanceOf(ValidationError);
    });
});
