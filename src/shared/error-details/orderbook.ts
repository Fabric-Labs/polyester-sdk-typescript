import { ErrorCode, ErrorDetailSchema } from "../../gen/orderbook/v1/orderbook_pb.js";
import {
    codeName,
    decodeDetail,
    type ConnectErrorDetail,
    type PolyesterErrorDetail,
} from "../error-detail.js";

export function decode(raw: ConnectErrorDetail): PolyesterErrorDetail | undefined {
    const orderbook = decodeDetail(raw, ErrorDetailSchema);
    const code = orderbook && codeName(ErrorCode, orderbook.code);
    return code ? { service: "orderbook", code } : undefined;
}
