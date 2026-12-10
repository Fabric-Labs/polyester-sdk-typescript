import { ErrorCode, ErrorDetailSchema } from "../../gen/lending/v1/lending_pb.js";
import {
    codeName,
    decodeDetail,
    type ConnectErrorDetail,
    type PolyesterErrorDetail,
} from "../error-detail.js";

export function decode(raw: ConnectErrorDetail): PolyesterErrorDetail | undefined {
    const lending = decodeDetail(raw, ErrorDetailSchema);
    const code = lending && codeName(ErrorCode, lending.code);
    return code ? { service: "lending", code } : undefined;
}
