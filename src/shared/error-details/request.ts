import {
    RequestErrorCode,
    RequestErrorDetailSchema,
} from "../../gen/polyester/api/v1/request_error_pb.js";
import {
    decodeDetail,
    type ConnectErrorDetail,
    type PolyesterErrorDetail,
} from "../error-detail.js";

/** An unknown code decodes to nothing, so the error maps by its transport code alone. */
export function decode(raw: ConnectErrorDetail): PolyesterErrorDetail | undefined {
    const detail = decodeDetail(raw, RequestErrorDetailSchema);
    switch (detail?.code) {
        case RequestErrorCode.REQUEST_TOO_LARGE:
            return {
                service: "request",
                code: "REQUEST_TOO_LARGE",
                limitBytes: Number(detail.limitBytes),
            };
        case RequestErrorCode.SDK_VERSION_UNSUPPORTED:
            return { service: "request", code: "SDK_VERSION_UNSUPPORTED" };
        default:
            return undefined;
    }
}
