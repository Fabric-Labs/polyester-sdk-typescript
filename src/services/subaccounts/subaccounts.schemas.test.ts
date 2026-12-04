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
        [{ case: undefined }, { type: "unspecified" }],
    ])("formats %o", (kind, expected) => {
        const event = v.parse(
            SubaccountActivityEventSchema,
            create(Proto.ActivityEventSchema, { details: { kind } }),
        );
        expect(event.details).toMatchObject(expected as object);
    });
});
