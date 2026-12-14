import { ErrorCode, ErrorDetailSchema } from "../../gen/alerts/v1/price_alerts_pb.js";
import { formatPublicId } from "../../utils/public-id.js";
import {
    codeName,
    decodeDetail,
    type ConnectErrorDetail,
    type PolyesterErrorDetail,
} from "../error-detail.js";

export function decode(raw: ConnectErrorDetail): PolyesterErrorDetail | undefined {
    const alert = decodeDetail(raw, ErrorDetailSchema);
    const code = alert && codeName(ErrorCode, alert.code);
    if (!code) return undefined;
    return alert.existingAlertId !== 0n
        ? {
              service: "alerts",
              code,
              existingAlertId: formatPublicId("priceAlert", alert.existingAlertId),
          }
        : { service: "alerts", code };
}
