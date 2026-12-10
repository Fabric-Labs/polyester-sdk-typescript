import type { MessageInitShape } from "@bufbuild/protobuf";
import * as v from "valibot";
import type * as Proto from "../../gen/integrators/v1/integrators_pb.js";
import { enumLabelSchema } from "../../shared/proto-enum-codec.js";
import {
    accountIdInputSchema,
    BigIntStringSchema,
    OptionalTimestampMsSchema,
    positiveBigintStringInputSchema,
    publicIdSchema,
} from "../../shared/schemas.js";
import { PROTOBUF_UINT64_MAX } from "../../shared/wire-bounds.js";
import { buildProtoPatch, defineProtoPatchFields } from "../../utils/proto-patch.js";
import { IntegratorStatusCodec } from "./integrators.codecs.js";

function hasControlChar(value: string): boolean {
    for (let i = 0; i < value.length; i += 1) {
        const code = value.charCodeAt(i);
        if (code <= 0x1f || code === 0x7f) return true;
    }
    return false;
}

function isHttpsUrl(value: string): boolean {
    if (hasControlChar(value)) return false;
    try {
        const parsed = new URL(value);
        return parsed.protocol === "https:" && parsed.hostname.length > 0;
    } catch {
        return false;
    }
}

const IntegratorNameInputSchema = v.pipe(
    v.string(),
    v.minLength(1, "name must be 1 to 64 characters."),
    v.maxLength(64, "name must be 1 to 64 characters."),
    v.check((s) => s.trim().length > 0, "name must not be blank."),
    v.check((s) => !hasControlChar(s), "name must not contain control characters."),
);

const IntegratorWebsiteInputSchema = v.pipe(
    v.string(),
    v.minLength(1, "website must be an https URL of at most 256 characters."),
    v.maxLength(256, "website must be an https URL of at most 256 characters."),
    v.check(isHttpsUrl, "website must be a valid https URL."),
);

/** Highest fee in tenths of a basis point, 1 to 500 (0.001% to 0.5%). */
const MaxFeeTenthBpsInputSchema = v.pipe(
    v.number(),
    v.integer(),
    v.minValue(1, "maxFeeTenthBps must be between 1 and 500."),
    v.maxValue(500, "maxFeeTenthBps must be between 1 and 500."),
);

const ExpectedRevisionInputSchema = v.pipe(
    positiveBigintStringInputSchema("expectedRevision"),
    v.maxValue(PROTOBUF_UINT64_MAX, "expectedRevision exceeds the uint64 range"),
);

export const RegisterIntegratorInputSchema = v.pipe(
    v.strictObject({
        /** Name shown to accounts considering an approval, 1 to 64 characters without control characters. */
        name: IntegratorNameInputSchema,
        /** Website shown to accounts considering an approval: an https URL of at most 256 characters. */
        website: IntegratorWebsiteInputSchema,
        /** Account fees are paid out to (`acc_…`): the main account or one of its subaccounts. */
        payoutAccountId: accountIdInputSchema("payoutAccountId"),
        /** Highest fee the integrator declares it charges, in tenths of a basis point (1 to 500 = 0.001% to 0.5%). */
        maxFeeTenthBps: MaxFeeTenthBpsInputSchema,
    }),
    v.transform(
        (profile) =>
            ({
                profile,
            }) satisfies MessageInitShape<typeof Proto.RegisterIntegratorRequestSchema>,
    ),
);

export type RegisterIntegratorInput = v.InferInput<typeof RegisterIntegratorInputSchema>;

type UpdateIntegratorPatch = {
    name?: string;
    website?: string;
    payoutAccountId?: bigint;
    maxFeeTenthBps?: number;
};

const INTEGRATOR_PATCH_FIELDS = defineProtoPatchFields<UpdateIntegratorPatch>()({
    name: { path: "name", encode: (name) => ({ name }) },
    website: { path: "website", encode: (website) => ({ website }) },
    payoutAccountId: {
        path: "payout_account_id",
        encode: (payoutAccountId) => ({ payoutAccountId }),
    },
    maxFeeTenthBps: {
        path: "max_fee_tenth_bps",
        encode: (maxFeeTenthBps) => ({ maxFeeTenthBps }),
    },
});

export const UpdateIntegratorInputSchema = v.pipe(
    v.strictObject({
        /** Revision of the latest profile read (`profile.revision`). */
        expectedRevision: ExpectedRevisionInputSchema,
        name: v.optional(IntegratorNameInputSchema),
        website: v.optional(IntegratorWebsiteInputSchema),
        payoutAccountId: v.optional(accountIdInputSchema("payoutAccountId")),
        maxFeeTenthBps: v.optional(MaxFeeTenthBpsInputSchema),
    }),
    v.check(
        ({ name, website, payoutAccountId, maxFeeTenthBps }) =>
            name !== undefined ||
            website !== undefined ||
            payoutAccountId !== undefined ||
            maxFeeTenthBps !== undefined,
        "At least one profile field must be provided.",
    ),
    v.transform(({ expectedRevision, ...fields }) => {
        const { patch: profile, updateMask } = buildProtoPatch(fields, INTEGRATOR_PATCH_FIELDS);
        return {
            profile,
            updateMask,
            expectedRevision,
        } satisfies MessageInitShape<typeof Proto.UpdateIntegratorRequestSchema>;
    }),
);

export type UpdateIntegratorInput = v.InferInput<typeof UpdateIntegratorInputSchema>;

export const GetIntegratorInputSchema = v.pipe(
    v.strictObject({
        /** Integrator ID (`acc_…`, the integrator's main account public ID). */
        integratorId: accountIdInputSchema("integratorId"),
    }),
    v.transform(
        ({ integratorId }) =>
            ({ integratorId }) satisfies MessageInitShape<typeof Proto.GetIntegratorRequestSchema>,
    ),
);

export type GetIntegratorInput = v.InferInput<typeof GetIntegratorInputSchema>;

export const ApproveIntegratorFeeInputSchema = v.pipe(
    v.strictObject({
        /** Account that approves (`acc_…`): the main account or a subaccount. */
        accountId: accountIdInputSchema("accountId"),
        /** Integrator to approve (`acc_…`). */
        integratorId: accountIdInputSchema("integratorId"),
        /**
         * Highest fee the integrator may charge on the account's orders, in tenths of a basis
         * point (1 to 500 = 0.001% to 0.5%), at most the integrator's declared maximum.
         */
        maxFeeTenthBps: MaxFeeTenthBpsInputSchema,
    }),
    v.transform(
        (input) => input satisfies MessageInitShape<typeof Proto.ApproveIntegratorFeeRequestSchema>,
    ),
);

export type ApproveIntegratorFeeInput = v.InferInput<typeof ApproveIntegratorFeeInputSchema>;

export const RevokeIntegratorFeeInputSchema = v.pipe(
    v.strictObject({
        /** Account the approval belongs to (`acc_…`). */
        accountId: accountIdInputSchema("accountId"),
        /** Integrator to revoke (`acc_…`). */
        integratorId: accountIdInputSchema("integratorId"),
    }),
    v.transform(
        (input) => input satisfies MessageInitShape<typeof Proto.RevokeIntegratorFeeRequestSchema>,
    ),
);

export type RevokeIntegratorFeeInput = v.InferInput<typeof RevokeIntegratorFeeInputSchema>;

export const ListIntegratorFeeApprovalsInputSchema = v.pipe(
    v.strictObject({
        /** Account whose approvals to list (`acc_…`): the main account or a subaccount. */
        accountId: accountIdInputSchema("accountId"),
    }),
    v.transform(
        (input) =>
            input satisfies MessageInitShape<typeof Proto.ListIntegratorFeeApprovalsRequestSchema>,
    ),
);

export type ListIntegratorFeeApprovalsInput = v.InferInput<
    typeof ListIntegratorFeeApprovalsInputSchema
>;

/** An integrator as accounts considering it see it. */
export const IntegratorSchema = v.object({
    /** Integrator ID (`acc_…`, the integrator's main account public ID). */
    integratorId: publicIdSchema("account"),
    /** Name declared by the integrator. */
    name: v.string(),
    /** Website declared by the integrator (https URL). */
    website: v.string(),
    /** Highest fee declared by the integrator, in tenths of a basis point (1 to 500). */
    maxFeeTenthBps: v.number(),
    status: enumLabelSchema(IntegratorStatusCodec.protoToOutput),
});

export type Integrator = v.InferOutput<typeof IntegratorSchema>;

/** The main account's own integrator profile. */
export const IntegratorProfileSchema = v.pipe(
    v.object({
        integrator: IntegratorSchema,
        payoutAccountId: publicIdSchema("account"),
        revision: BigIntStringSchema,
        statusSince: OptionalTimestampMsSchema,
        registeredAt: OptionalTimestampMsSchema,
    }),
    v.transform((profile) => ({
        integrator: profile.integrator,
        /** Account the integrator's fees are paid out to (`acc_…`). */
        payoutAccountId: profile.payoutAccountId,
        /** Profile revision as a uint64 decimal string; pass as `expectedRevision` to `update`. */
        revision: profile.revision,
        /** When the current status began, epoch ms; null when absent. */
        statusSince: profile.statusSince ?? null,
        /** When the main account first registered as an integrator, epoch ms; null when absent. */
        registeredAt: profile.registeredAt ?? null,
    })),
);

export type IntegratorProfile = v.InferOutput<typeof IntegratorProfileSchema>;

/** An account's approval of an integrator. */
export const IntegratorFeeApprovalSchema = v.pipe(
    v.object({
        accountId: publicIdSchema("account"),
        integratorId: publicIdSchema("account"),
        maxFeeTenthBps: v.number(),
        approvedAt: OptionalTimestampMsSchema,
    }),
    v.transform((approval) => ({
        /** Account the approval belongs to (`acc_…`). */
        accountId: approval.accountId,
        /** Approved integrator (`acc_…`). */
        integratorId: approval.integratorId,
        /** Highest fee the integrator may charge on the account's orders, in tenths of a basis point (1 to 500). */
        maxFeeTenthBps: approval.maxFeeTenthBps,
        /** When the approval or its latest change was given, epoch ms; null when absent. */
        approvedAt: approval.approvedAt ?? null,
    })),
);

export type IntegratorFeeApproval = v.InferOutput<typeof IntegratorFeeApprovalSchema>;

export const ListIntegratorFeeApprovalsResultSchema = v.object({
    approvals: v.optional(v.array(IntegratorFeeApprovalSchema), []),
});
