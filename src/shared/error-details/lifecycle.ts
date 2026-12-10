import { ErrorCode, ErrorDetailSchema } from "../../gen/chain/lifecycle/v1/lifecycle_read_pb.js";
import {
    codeName,
    decodeDetail,
    type ConnectErrorDetail,
    type PolyesterErrorDetail,
} from "../error-detail.js";

export function decode(raw: ConnectErrorDetail): PolyesterErrorDetail | undefined {
    const lifecycle = decodeDetail(raw, ErrorDetailSchema);
    const code = lifecycle && codeName(ErrorCode, lifecycle.code);
    return code ? { service: "lifecycle", code } : undefined;
}
