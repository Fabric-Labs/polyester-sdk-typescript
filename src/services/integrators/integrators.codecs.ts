import * as Proto from "../../gen/integrators/v1/integrators_pb.js";
import type { ProtoToOutput } from "../../utils/types.js";

export const INTEGRATOR_STATUS_VALUES = ["active", "suspended", "deregistered"] as const;
/**
 * Status of an integrator profile: `active` may be approved and charge fees on orders; `suspended`
 * and `deregistered` cannot be approved and have existing approvals removed.
 */
export type IntegratorStatus = (typeof INTEGRATOR_STATUS_VALUES)[number];

export const IntegratorStatusCodec = {
    protoToOutput: {
        [Proto.IntegratorStatus.STATUS_UNSPECIFIED]: "unspecified",
        [Proto.IntegratorStatus.ACTIVE]: "active",
        [Proto.IntegratorStatus.SUSPENDED]: "suspended",
        [Proto.IntegratorStatus.DEREGISTERED]: "deregistered",
    } satisfies ProtoToOutput<Proto.IntegratorStatus, IntegratorStatus>,
} as const;
