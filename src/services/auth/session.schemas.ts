import * as v from "valibot";
import { parsePublicId } from "../../utils/public-id.js";
import type { SessionData } from "./session.types.js";

const SessionAccountIdSchema = v.pipe(
    v.string(),
    v.check((value) => {
        const parsed = parsePublicId("account", value);
        return parsed !== undefined && parsed > 0n;
    }, 'Expected a canonical non-zero "acc_" public ID'),
);

export const AuthLoginMethodSchema = v.picklist([
    "google",
    "email",
    "metamask",
    "rabby",
    "phantom",
    "walletconnect",
]);

export const ActiveAccountInfoSchema = v.object({
    accountId: SessionAccountIdSchema,
    isMain: v.boolean(),
    mainAccountId: SessionAccountIdSchema,
    smartAccountAddress: v.optional(v.string()),
    label: v.optional(v.string()),
});

export const SessionDataSchema = v.object({
    environmentFingerprint: v.string(),
    provider: v.picklist(["metamask", "phantom", "turnkey", "other"]),
    loginMethod: v.nullable(AuthLoginMethodSchema),
    primaryWallet: v.string(),
    smartAccount: v.string(),
    activeAccount: v.optional(ActiveAccountInfoSchema),
    username: v.optional(v.string()),
});

/**
 * Parses raw session data into the SDK session shape.
 */
export function parseSessionData(value: unknown): SessionData | null {
    const parsed = v.safeParse(SessionDataSchema, value);
    return parsed.success ? parsed.output : null;
}
