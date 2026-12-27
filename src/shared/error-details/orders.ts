import { Code, ConnectError } from "@connectrpc/connect";
import * as v from "valibot";
import { ErrorCode, ErrorDetailSchema } from "../../gen/orders/v1/orders_pb.js";
import { OrderErrorDetailSchema } from "../../services/orders/order-errors.schemas.js";
import {
    decodeDetail,
    type ConnectErrorDetail,
    type PolyesterErrorDetail,
} from "../error-detail.js";

export function decode(raw: ConnectErrorDetail): PolyesterErrorDetail | undefined {
    const order = decodeDetail(raw, ErrorDetailSchema);
    if (!order) return undefined;
    const parsed = v.safeParse(OrderErrorDetailSchema, order);
    return parsed.success ? { service: "orders", ...parsed.output } : undefined;
}

const DUPLICATE_CODES: ReadonlySet<number> = new Set([
    ErrorCode.CONFLICT_DUPLICATE_CLIENT_ORDER_ID,
    ErrorCode.CONFLICT_DUPLICATE_CLIENT_TRIGGER_ID,
    ErrorCode.CONFLICT_IDEMPOTENCY_KEY_REUSE,
    ErrorCode.DUPLICATE_ORDER_ID,
    ErrorCode.ORDER_ID_CONFLICT,
]);

const CONNECT_CODE_BY_STATUS: Record<number, Code> = {
    400: Code.InvalidArgument,
    409: Code.Aborted,
    429: Code.ResourceExhausted,
    503: Code.Unavailable,
};

/**
 * The ConnectRPC form of a REST order or trigger refusal, so its error code decides there too.
 * Undefined for a status whose own mapping is right for every code.
 */
export function connectErrorFromProblem(
    problem: { code?: unknown; detail?: unknown },
    { status, headers }: Response,
): ConnectError | undefined {
    const connectCode = CONNECT_CODE_BY_STATUS[status];
    if (connectCode === undefined) return undefined;
    const known: unknown = ErrorCode[problem.code as keyof typeof ErrorCode];
    const code = typeof known === "number" ? known : ErrorCode.UNSPECIFIED;
    return new ConnectError(
        typeof problem.detail === "string" ? problem.detail : "",
        DUPLICATE_CODES.has(code) ? Code.AlreadyExists : connectCode,
        headers,
        [{ desc: ErrorDetailSchema, value: { code } }],
    );
}
