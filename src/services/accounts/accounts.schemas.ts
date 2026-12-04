import * as v from "valibot";
import * as ProtoResolve from "../../gen/auth/v1/resolve_pb.js";
import { enumLabelSchema } from "../../shared/proto-enum-codec.js";
import { formatRestAccountId } from "../../shared/rest-account-id.js";
import { PublicIdSchema } from "../../shared/schemas.js";
import { ResolvedAccountKindCodec, ResolveHintCodec } from "./accounts.codecs.js";

function normalizeResolveHint(value?: string): ProtoResolve.ResolveHint {
    const raw = (value ?? "").trim();
    if (!raw) return ProtoResolve.ResolveHint.RESOLVE_HINT_UNSPECIFIED;
    const key = raw.toUpperCase().replace(/^RESOLVE_HINT_/, "");
    return (
        ResolveHintCodec.keyToProtoLookup[key] ?? ProtoResolve.ResolveHint.RESOLVE_HINT_UNSPECIFIED
    );
}

export const ResolveAccountInputSchema = v.pipe(
    v.strictObject({
        query: v.pipe(v.string(), v.trim(), v.minLength(1, "query is required")),
        hint: v.pipe(
            v.optional(v.string(), ""),
            v.transform((value) => normalizeResolveHint(value)),
        ),
        includeSubaccounts: v.optional(v.boolean(), false),
    }),
    v.transform(({ query, hint, includeSubaccounts }) => ({
        // ConnectRPC services return bare base58 account IDs, while ResolveService's ID hint
        // expects the `acc_`-prefixed REST ID. Keep any query that already has a kind prefix
        // (contains `_`) verbatim so `acc_` is not doubled and wrong-kind prefixes pass through.
        query:
            hint === ProtoResolve.ResolveHint.ID && !query.includes("_")
                ? formatRestAccountId(query)
                : query,
        hint,
        includeSubaccounts,
    })),
);

export type ResolveAccountInput = v.InferInput<typeof ResolveAccountInputSchema>;

export const ResolvedAccountSchema = v.object({
    smartAccountAddress: v.string(),
    kind: enumLabelSchema(ResolvedAccountKindCodec.protoToOutput),
    rootUsername: v.optional(v.string()),
    subaccountLabel: v.optional(v.string()),
    accountId: PublicIdSchema,
});

export const ResolvedAccountArraySchema = v.optional(v.array(ResolvedAccountSchema), []);

export type ResolvedAccount = v.InferOutput<typeof ResolvedAccountSchema>;
