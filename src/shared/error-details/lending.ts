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
    if (!code) return undefined;
    return code === "POSITION_CHANGED"
        ? {
              service: "lending",
              code,
              currentPositionRevision: lending.currentPositionRevision.toString(),
          }
        : { service: "lending", code };
}
