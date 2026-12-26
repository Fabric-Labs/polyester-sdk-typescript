import { ErrorCode, ErrorDetailSchema } from "../../gen/marketdata/v1/marketdata_pb.js";
import {
    codeName,
    decodeDetail,
    type ConnectErrorDetail,
    type PolyesterErrorDetail,
} from "../error-detail.js";

export function decode(raw: ConnectErrorDetail): PolyesterErrorDetail | undefined {
    const marketData = decodeDetail(raw, ErrorDetailSchema);
    const code = marketData && codeName(ErrorCode, marketData.code);
    return code ? { service: "market_data", code, reason: marketData.reason } : undefined;
}
