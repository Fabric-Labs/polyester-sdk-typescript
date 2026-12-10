import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import * as v from "valibot";
import * as ProtoMfa from "../../gen/auth/v1/mfa_pb.js";

import { formatPublicId } from "../../utils/public-id.js";
import * as Proto from "../../gen/auth/v1/subaccounts_pb.js";
import {
    CreateSubaccountResultSchema,
    EffectiveSubaccountPermissionsSchema,
    ListSubaccountInvitesInputSchema,
    SubaccountActivityEventSchema,
    SubaccountMutationResultSchema,
    SubaccountSchema,
    UpdateSubaccountInputSchema,
} from "./subaccounts.schemas.js";
import { InviteStatusCodec } from "./subaccounts.codecs.js";

const baseSubaccount = {
    id: 1n,
    role: Proto.SubaccountRole.OWNER,
    smartAccountAddress: "0xabc",
    ownerRootSmartAccountAddress: "0xabc",
    subaccountPolicyId: 1n,
    revision: 1n,
};

describe("subaccount policy IDs", () => {
    it("formats the unset placeholder policy ID as an empty string", () => {
        expect(
            v.parse(SubaccountSchema, {
                ...baseSubaccount,
                status: Proto.SubaccountStatus.ACTIVE,
                subaccountPolicyId: 0n,
            }).subaccountPolicyId,
        ).toBe("");
        expect(
            v.parse(EffectiveSubaccountPermissionsSchema, {
                role: Proto.SubaccountRole.ADMIN,
                subaccountPolicyId: 0n,
            }).subaccountPolicyId,
        ).toBe("");
        expect(
            v.parse(SubaccountSchema, {
                ...baseSubaccount,
                status: Proto.SubaccountStatus.ACTIVE,
            }).subaccountPolicyId,
        ).toBe(formatPublicId("policy", 1n));
    });
});

describe("subaccount status schemas", () => {
    it("exposes backend status values without display-name remapping", () => {
        expect(
            v.parse(SubaccountSchema, {
                ...baseSubaccount,
                status: Proto.SubaccountStatus.ACTIVE,
            }).status,
        ).toBe("active");
        expect(
            v.parse(SubaccountSchema, {
                ...baseSubaccount,
                status: Proto.SubaccountStatus.DISABLED,
            }).status,
        ).toBe("disabled");
    });

    it("labels a canceled invite with the canceled spelling", () => {
        expect(InviteStatusCodec.protoToOutput[Proto.SubaccountInviteStatus.CANCELLED]).toBe(
            "canceled",
        );
    });

    it("parses smart-account salt nonce metadata", () => {
        expect(
            v.parse(SubaccountSchema, {
                ...baseSubaccount,
                status: Proto.SubaccountStatus.ACTIVE,
                smartAccountSaltNonce: 7,
            }).smartAccountSaltNonce,
        ).toBe(7);
        expect(
            v.parse(CreateSubaccountResultSchema, {
                subaccountId: 1n,
                totalCreated: 7,
                smartAccountSaltNonce: 7,
                revision: 18_446_744_073_709_551_615n,
            }),
        ).toEqual({
            subaccountId: formatPublicId("account", 1n),
            totalCreated: 7,
            smartAccountSaltNonce: 7,
            revision: "18446744073709551615",
            replayed: false,
        });
    });

    it("maps update status input to backend status values", () => {
        const cases = [
            ["active", Proto.SubaccountStatus.ACTIVE],
            ["disabled", Proto.SubaccountStatus.DISABLED],
        ] as const;

        for (const [status, expected] of cases) {
            expect(
                v.parse(UpdateSubaccountInputSchema, {
                    subaccountId: formatPublicId("account", 1n),
                    expectedRevision: "7",
                    status,
                }).subaccount.status,
            ).toBe(expected);
        }

        expect(() =>
            v.parse(UpdateSubaccountInputSchema, {
                subaccountId: formatPublicId("account", 1n),
                expectedRevision: "7",
                status: "frozen",
            }),
        ).toThrow();
    });

    it("builds a one-field patch without synthesizing omitted values", () => {
        expect(
            v.parse(UpdateSubaccountInputSchema, {
                subaccountId: formatPublicId("account", 1n),
                expectedRevision: "7",
                label: "",
            }),
        ).toEqual({
            subaccountId: 1n,
            subaccount: { label: "" },
            updateMask: { paths: ["label"] },
            expectedRevision: 7n,
        });
    });

    it("keeps empty mutation responses as result objects", () => {
        expect(v.parse(SubaccountMutationResultSchema, {})).toEqual({});
    });
});

describe("ListSubaccountInvitesInputSchema", () => {
    it("maps omitted direction to both directions and filters incoming or outgoing", () => {
        const cases = [
            [{}, Proto.SubaccountInviteDirection.DIRECTION_UNSPECIFIED],
            [{ direction: "incoming" }, Proto.SubaccountInviteDirection.INCOMING],
            [{ direction: "outgoing" }, Proto.SubaccountInviteDirection.OUTGOING],
        ] as const;

        for (const [input, expected] of cases) {
            expect(v.parse(ListSubaccountInvitesInputSchema, input)).toEqual({
                direction: expected,
            });
        }

        expect(() => v.parse(ListSubaccountInvitesInputSchema, { direction: "all" })).toThrow();
    });
});

describe("SubaccountActivityEventSchema details", () => {
    it.each<[MessageInitShape<typeof Proto.ActivityDetailsSchema>["kind"], unknown]>([
        [
            { case: "account", value: { username: { from: "old", to: "new" } } },
            { type: "account", username: { from: "old", to: "new" }, generatedUsername: false },
        ],
        [
            {
                case: "subaccount",
                value: {
                    status: {
                        from: Proto.SubaccountStatus.ACTIVE,
                        to: Proto.SubaccountStatus.DISABLED,
                    },
                    requireMemberMfa: { from: false, to: true },
                },
            },
            {
                type: "subaccount",
                status: { from: "active", to: "disabled" },
                requireMemberMfa: { from: false, to: true },
            },
        ],
        [
            {
                case: "member",
                value: {
                    brokerRole: {
                        from: Proto.ActivityBrokerRole.ACTIVITY_BROKER_VIEWER,
                        to: Proto.ActivityBrokerRole.ACTIVITY_BROKER_OWNER,
                    },
                    ownershipTransfer: true,
                },
            },
            {
                type: "member",
                role: undefined,
                brokerRole: { from: "viewer", to: "owner" },
                ownershipTransfer: true,
            },
        ],
        [
            {
                case: "brokerAllowlist",
                value: {
                    action: Proto.ActivityAllowlistAction.ACTIVITY_ALLOWLIST_ADD,
                    destination: "0xdef",
                    destinationChainId: 8453n,
                },
            },
            { type: "broker_allowlist", action: "add", destinationChainId: "8453" },
        ],
        [
            {
                case: "security",
                value: {
                    factorType: ProtoMfa.MFAFactorType.MFA_FACTOR_TYPE_PASSKEY,
                    challengePurpose:
                        ProtoMfa.MFAChallengePurpose.MFA_CHALLENGE_PURPOSE_FRESH_STEP_UP,
                    recoveryCodesRotated: true,
                },
            },
            {
                type: "security",
                factorType: "passkey",
                challengePurpose: "freshStepUp",
                recoveryCodesRotated: true,
            },
        ],
        [
            {
                case: "guardSigner",
                value: {
                    signerAddress: "0xabcd000000000000000000000000000000000001",
                    previousSignerAddress: "0xabcd000000000000000000000000000000000000",
                    chain: {
                        transactionHash: `0x${"a".repeat(64)}`,
                        blockTime: { seconds: 1_700_000_000n, nanos: 0 },
                    },
                },
            },
            {
                type: "guard_signer",
                signerAddress: "0xabcd000000000000000000000000000000000001",
                previousSignerAddress: "0xabcd000000000000000000000000000000000000",
                chain: {
                    transactionHash: `0x${"a".repeat(64)}`,
                    blockTime: 1_700_000_000_000,
                },
            },
        ],
        [
            {
                case: "whitelist",
                value: {
                    address: "So11111111111111111111111111111111111111112",
                    destinationChainId: 101n,
                    required: { from: false, to: true },
                    chain: {
                        transactionHash: `0x${"b".repeat(64)}`,
                    },
                },
            },
            {
                type: "whitelist",
                address: "So11111111111111111111111111111111111111112",
                destinationChainId: "101",
                required: { from: false, to: true },
                chain: {
                    transactionHash: `0x${"b".repeat(64)}`,
                    blockTime: undefined,
                },
            },
        ],
        [
            {
                case: "autoWithdrawRule",
                value: {
                    ruleId: 101n,
                    name: "Weekly sweep",
                    version: { from: 1n, to: 2n },
                    enabled: { from: false, to: true },
                    destinationsAdded: [
                        {
                            assetId: 7,
                            destinationChainId: 8453n,
                            destinationAddress: "0xAbCd000000000000000000000000000000000002",
                        },
                    ],
                    destinationsRemoved: [],
                    scheduleChanged: true,
                    limitsChanged: false,
                    pauseAssetId: 0,
                    pauseReason: "",
                },
            },
            {
                type: "auto_withdraw_rule",
                ruleId: formatPublicId("autoWithdrawRule", 101n),
                name: "Weekly sweep",
                version: { from: 1, to: 2 },
                enabled: { from: false, to: true },
                destinationsAdded: [
                    {
                        assetId: 7,
                        destinationChainId: "8453",
                        destinationAddress: "0xAbCd000000000000000000000000000000000002",
                    },
                ],
                destinationsRemoved: [],
                scheduleChanged: true,
                limitsChanged: false,
                pauseAssetId: 0,
                pauseReason: "",
            },
        ],
        [
            {
                case: "bridgeDeposits",
                value: {
                    chain: {
                        transactionHash: `0x${"c".repeat(64)}`,
                        blockTime: { seconds: 1_700_000_005n, nanos: 0 },
                    },
                },
            },
            {
                type: "bridge_deposits",
                chain: {
                    transactionHash: `0x${"c".repeat(64)}`,
                    blockTime: 1_700_000_005_000,
                },
            },
        ],
        [
            {
                case: "depositDestination",
                value: {
                    previousDestination: Proto.ActivityDepositDestination.TRADING,
                    destination: Proto.ActivityDepositDestination.FUNDING,
                    chain: {
                        transactionHash: `0x${"d".repeat(64)}`,
                        blockTime: { seconds: 1_700_000_009n, nanos: 0 },
                    },
                },
            },
            {
                type: "deposit_destination",
                previousDestination: "trading",
                destination: "funding",
                chain: {
                    transactionHash: `0x${"d".repeat(64)}`,
                    blockTime: 1_700_000_009_000,
                },
            },
        ],
        [
            {
                case: "depositDestination",
                value: {
                    previousDestination: Proto.ActivityDepositDestination.UNSPECIFIED,
                    destination: Proto.ActivityDepositDestination.FUNDING,
                },
            },
            {
                type: "deposit_destination",
                previousDestination: "unspecified",
                destination: "funding",
                chain: undefined,
            },
        ],
        [{ case: undefined }, { type: "unspecified" }],
    ])("formats %o", (kind, expected) => {
        const event = v.parse(
            SubaccountActivityEventSchema,
            create(Proto.ActivityEventSchema, { details: { kind } }),
        );
        expect(event.details).toMatchObject(expected as object);
    });

    it("formats new entity kinds, actions, and system reasons", () => {
        const event = v.parse(
            SubaccountActivityEventSchema,
            create(Proto.ActivityEventSchema, {
                entityKind: Proto.ActivityEntityKind.ACTIVITY_ENTITY_AUTO_WITHDRAW_RULE,
                eventAction: Proto.ActivityEventAction.ACTIVITY_ACTION_ADDED,
                actor: {
                    kind: Proto.ActivityActorKind.ACTIVITY_ACTOR_SYSTEM,
                    systemReason:
                        Proto.ActivitySystemReason.ACTIVITY_SYSTEM_AUTO_WITHDRAW_RULE_PAUSED,
                },
            }),
        );
        expect(event).toMatchObject({
            entityKind: "auto_withdraw_rule",
            eventAction: "added",
            actor: {
                kind: "system",
                systemReason: "auto_withdraw_rule_paused",
            },
        });

        const exported = v.parse(
            SubaccountActivityEventSchema,
            create(Proto.ActivityEventSchema, {
                entityKind: Proto.ActivityEntityKind.ACTIVITY_ENTITY_GUARD_SIGNER,
                eventAction: Proto.ActivityEventAction.ACTIVITY_ACTION_EXPORTED,
                actor: {
                    kind: Proto.ActivityActorKind.ACTIVITY_ACTOR_SYSTEM,
                    systemReason: Proto.ActivitySystemReason.ACTIVITY_SYSTEM_CHAIN_CONFIRMED,
                },
            }),
        );
        expect(exported).toMatchObject({
            entityKind: "guard_signer",
            eventAction: "exported",
            actor: {
                kind: "system",
                systemReason: "chain_confirmed",
            },
        });

        const depositDest = v.parse(
            SubaccountActivityEventSchema,
            create(Proto.ActivityEventSchema, {
                entityKind: Proto.ActivityEntityKind.ACTIVITY_ENTITY_DEPOSIT_DESTINATION,
                eventAction: Proto.ActivityEventAction.ACTIVITY_ACTION_UPDATED,
            }),
        );
        expect(depositDest).toMatchObject({
            entityKind: "deposit_destination",
            eventAction: "updated",
        });
    });

    it("formats copied action, preserves boolChange absence vs false, and decodes policy/destination additions", () => {
        const policyEvent = v.parse(
            SubaccountActivityEventSchema,
            create(Proto.ActivityEventSchema, {
                entityKind: Proto.ActivityEntityKind.ACTIVITY_ENTITY_POLICY,
                eventAction: Proto.ActivityEventAction.ACTIVITY_ACTION_COPIED,
                details: {
                    kind: {
                        case: "policy",
                        value: {
                            apiKeyId: "k_1",
                            apiKeyLabel: "Bot Key",
                            spotMarkets: { added: [{ symbolId: 1 }], removed: [{ symbolId: 2 }] },
                            allSpotMarkets: { to: false },
                        },
                    },
                },
            }),
        );
        expect(policyEvent).toMatchObject({
            eventAction: "copied",
            details: {
                type: "policy",
                apiKeyId: "k_1",
                apiKeyLabel: "Bot Key",
                spotMarkets: { added: [{ symbolId: 1 }], removed: [{ symbolId: 2 }] },
                allSpotMarkets: { to: false },
            },
        });
        if (policyEvent.details?.type === "policy") {
            expect(policyEvent.details.allSpotMarkets?.from).toBeUndefined();
        }

        const destEvent = v.parse(
            SubaccountActivityEventSchema,
            create(Proto.ActivityEventSchema, {
                entityKind: Proto.ActivityEntityKind.ACTIVITY_ENTITY_DESTINATION,
                eventAction: Proto.ActivityEventAction.ACTIVITY_ACTION_COPIED,
                details: {
                    kind: {
                        case: "destination",
                        value: {
                            sourceAccountId: 3n,
                            sourceAddressBookEntryId: 9n,
                            targetAccountId: 4n,
                        },
                    },
                },
            }),
        );
        expect(destEvent.details).toMatchObject({
            type: "destination",
            sourceAccountId: formatPublicId("account", 3n),
            sourceAddressBookEntryId: formatPublicId("addressBookEntry", 9n),
            targetAccountId: formatPublicId("account", 4n),
        });
    });
});
