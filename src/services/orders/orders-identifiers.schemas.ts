import * as v from "valibot";
import { positivePublicIdInputSchema } from "../../shared/schemas.js";

/** Characters a client order ID or client OCO ID may use. */
export const OrderIdempotencyKeyPattern = /^[A-Za-z0-9._:/-]*$/;

/** Prefix reserved for server-assigned client order IDs on trigger-placed orders. */
export const RESERVED_TRIGGER_CLIENT_ORDER_ID_PREFIX = "trg:";

// Sent as given: the format refuses whitespace instead of trimming it away.
// Lookup and cancel accept server-assigned `trg:` IDs; only newly assigned client IDs refuse it.
const ClientOrderIdWireInputSchema = v.pipe(
    v.string(),
    v.maxLength(36),
    v.regex(OrderIdempotencyKeyPattern, "clientOrderId has an invalid format"),
);

export const ClientOrderIdInputSchema = v.pipe(ClientOrderIdWireInputSchema, v.minLength(1));

export const OptionalClientOrderIdInputSchema = v.optional(ClientOrderIdWireInputSchema);

export function optionalClientOrderIdWireInputSchema(
    fieldName: "clientOrderId" | "newClientOrderId" = "clientOrderId",
) {
    return v.optional(
        v.pipe(
            v.string(),
            v.maxLength(36),
            v.regex(OrderIdempotencyKeyPattern, `${fieldName} has an invalid format`),
        ),
    );
}

export function optionalNewClientOrderIdInputSchema(
    fieldName: "clientOrderId" | "newClientOrderId" = "clientOrderId",
) {
    return v.optional(
        v.pipe(
            v.string(),
            v.maxLength(36),
            v.regex(OrderIdempotencyKeyPattern, `${fieldName} has an invalid format`),
            v.check(
                (value) => !value.startsWith(RESERVED_TRIGGER_CLIENT_ORDER_ID_PREFIX),
                `${fieldName} cannot start with the reserved "${RESERVED_TRIGGER_CLIENT_ORDER_ID_PREFIX}" prefix`,
            ),
        ),
    );
}

/**
 * Replacement targets placed by triggers may retain their own `trg:` client order ID.
 * Only reject `trg:` locally when targeting by `clientOrderId` and assigning a different one;
 * when targeting by physical `orderId`, the server validates whether the order already owns it.
 */
export function isAllowedReplacementClientOrderId(input: {
    key: { case: "orderId"; value: bigint } | { case: "clientOrderId"; value: string };
    newClientOrderId?: string;
}): boolean {
    const next = input.newClientOrderId;
    if (!next || !next.startsWith(RESERVED_TRIGGER_CLIENT_ORDER_ID_PREFIX)) return true;
    if (input.key.case === "orderId") return true;
    return input.key.value === next;
}

export const RESERVED_NEW_CLIENT_ORDER_ID_MESSAGE = `newClientOrderId cannot start with the reserved "${RESERVED_TRIGGER_CLIENT_ORDER_ID_PREFIX}" prefix`;

export function positiveOrderIdInputSchema(fieldName = "orderId") {
    return positivePublicIdInputSchema("order", fieldName);
}

export const OrderIdInputSchema = positiveOrderIdInputSchema();

export const OrderRequestIdInputSchema = v.pipe(
    v.string(),
    v.minLength(1),
    v.maxLength(64),
    v.regex(OrderIdempotencyKeyPattern, "requestId has an invalid format"),
);
