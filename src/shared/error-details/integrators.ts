import {
    IntegratorErrorCode,
    IntegratorErrorDetailSchema,
} from "../../gen/integrators/v1/integrators_pb.js";
import {
    codeName,
    decodeDetail,
    type ConnectErrorDetail,
    type PolyesterErrorDetail,
} from "../error-detail.js";

export function decode(raw: ConnectErrorDetail): PolyesterErrorDetail | undefined {
    const integrator = decodeDetail(raw, IntegratorErrorDetailSchema);
    const code = integrator && codeName(IntegratorErrorCode, integrator.code);
    return code ? { service: "integrators", code, message: integrator.message } : undefined;
}
