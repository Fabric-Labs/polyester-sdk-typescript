import * as v from "valibot";
import { publicIdToBigInt } from "../utils/public-id.js";

export const AccountScopeSchema = v.union([
    v.picklist(["active", "main"]),
    v.strictObject({
        subaccountId: v.pipe(
            v.string(),
            v.trim(),
            v.minLength(1),
            v.transform((value) => {
                publicIdToBigInt("account", value, "subaccountId");
                return value;
            }),
        ),
    }),
]);

export type AccountScope = v.InferInput<typeof AccountScopeSchema>;

export type AccountScopedInput = {
    account?: AccountScope;
};

export const OptionalAccountScopeSchema = v.optional(AccountScopeSchema);

export const AccountScopeInputEntries = {
    account: OptionalAccountScopeSchema,
};

export function accountScopeToSubaccountId(account: AccountScope | undefined): bigint | undefined {
    if (account === undefined || account === "active" || account === "main") return undefined;
    return publicIdToBigInt("account", account.subaccountId.trim(), "subaccountId");
}

export function accountScopeToSubaccountIdOrZero(account: AccountScope | undefined): bigint {
    return accountScopeToSubaccountId(account) ?? 0n;
}
