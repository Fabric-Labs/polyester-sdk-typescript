import { createClient, type Client } from "@connectrpc/connect";
import * as Proto from "../../gen/integrators/v1/integrators_pb.js";
import {
    toConnectCallOptions,
    type PolyesterMutationOptions,
    type PolyesterRequestOptions,
} from "../../shared/request-options.js";
import type { AuthApiTransports } from "../../shared/transports.js";
import { parse } from "../../shared/validation.js";
import {
    ApproveIntegratorFeeInputSchema,
    GetIntegratorInputSchema,
    IntegratorFeeApprovalSchema,
    IntegratorProfileSchema,
    IntegratorSchema,
    ListIntegratorFeeApprovalsInputSchema,
    ListIntegratorFeeApprovalsResultSchema,
    RegisterIntegratorInputSchema,
    RevokeIntegratorFeeInputSchema,
    UpdateIntegratorInputSchema,
    type ApproveIntegratorFeeInput,
    type GetIntegratorInput,
    type Integrator,
    type IntegratorFeeApproval,
    type IntegratorProfile,
    type ListIntegratorFeeApprovalsInput,
    type RegisterIntegratorInput,
    type RevokeIntegratorFeeInput,
    type UpdateIntegratorInput,
} from "./integrators.schemas.js";

/**
 * Manages integrator registration profiles and per-account integrator fee approvals.
 *
 * Registration operations (`register`, `getProfile`, `update`, `deregister`) require the main
 * account's signed-in website session; mutations require an MFA-elevated session.
 * Approval mutations (`approveFee`, `revokeFee`) require a website session; creating an approval
 * or raising its maximum also requires a fresh step-up proof (`options.stepUpToken`).
 * `listFeeApprovals` also accepts a main-account API key with `read-integrator-fee-approvals`.
 */
export class IntegratorsService {
    #registrationClient: Client<typeof Proto.IntegratorRegistrationService>;
    #approvalClient: Client<typeof Proto.IntegratorApprovalService>;

    constructor(transports: AuthApiTransports) {
        this.#registrationClient = createClient(
            Proto.IntegratorRegistrationService,
            transports.authApi,
        );
        this.#approvalClient = createClient(Proto.IntegratorApprovalService, transports.authApi);
    }

    /**
     * Registers the main account as an integrator. Its main account ID becomes its integrator ID.
     * Requires an MFA-elevated session. Throws `PreconditionFailedError` (`INTEGRATOR_PROFILE_EXISTS`)
     * when a profile already exists unless deregistered with all approvals removed.
     */
    async register(
        input: RegisterIntegratorInput,
        options?: PolyesterRequestOptions,
    ): Promise<IntegratorProfile> {
        const request = parse(RegisterIntegratorInputSchema, input);
        const response = await this.#registrationClient.registerIntegrator(
            request,
            toConnectCallOptions(options),
        );
        return parse(IntegratorProfileSchema, response.profile);
    }

    /**
     * Reads the main account's own integrator profile. Throws `ResourceNotFoundError`
     * (`INTEGRATOR_NOT_FOUND`) when it has none.
     */
    async getProfile(options?: PolyesterRequestOptions): Promise<IntegratorProfile> {
        const response = await this.#registrationClient.getIntegratorProfile(
            {},
            toConnectCallOptions(options),
        );
        return parse(IntegratorProfileSchema, response.profile);
    }

    /**
     * Updates selected fields of an active integrator profile using `expectedRevision`.
     * Requires an MFA-elevated session. Throws `RevisionConflictError` (`AUTH_REVISION_CONFLICT`)
     * on a stale revision, or `PreconditionFailedError` (`INTEGRATOR_NOT_ACTIVE`) when not active.
     */
    async update(
        input: UpdateIntegratorInput,
        options?: PolyesterRequestOptions,
    ): Promise<IntegratorProfile> {
        const request = parse(UpdateIntegratorInputSchema, input);
        const response = await this.#registrationClient.updateIntegrator(
            request,
            toConnectCallOptions(options),
        );
        return parse(IntegratorProfileSchema, response.profile);
    }

    /**
     * Deregisters the main account as an integrator and removes all existing approvals of it.
     * Requires an MFA-elevated session. Throws `PreconditionFailedError` (`INTEGRATOR_NOT_ACTIVE`)
     * when the profile is not active.
     */
    async deregister(options?: PolyesterRequestOptions): Promise<IntegratorProfile> {
        const response = await this.#registrationClient.deregisterIntegrator(
            {},
            toConnectCallOptions(options),
        );
        return parse(IntegratorProfileSchema, response.profile);
    }

    /**
     * Reads an integrator's public summary for the approval flow. Throws `ResourceNotFoundError`
     * (`INTEGRATOR_NOT_FOUND`) when no integrator exists for `integratorId`.
     */
    async get(input: GetIntegratorInput, options?: PolyesterRequestOptions): Promise<Integrator> {
        const request = parse(GetIntegratorInputSchema, input);
        const response = await this.#approvalClient.getIntegrator(
            request,
            toConnectCallOptions(options),
        );
        return parse(IntegratorSchema, response.integrator);
    }

    /**
     * Approves an integrator on an account or changes an existing approval's maximum fee.
     * A new approval or higher maximum requires MFA enrollment and a fresh step-up proof
     * (`options.stepUpToken`). A lower or equal maximum requires only the session.
     */
    async approveFee(
        input: ApproveIntegratorFeeInput,
        options?: PolyesterMutationOptions,
    ): Promise<IntegratorFeeApproval> {
        const request = parse(ApproveIntegratorFeeInputSchema, input);
        const response = await this.#approvalClient.approveIntegratorFee(
            request,
            toConnectCallOptions(options),
        );
        return parse(IntegratorFeeApprovalSchema, response.approval);
    }

    /**
     * Revokes an account's approval of an integrator. Succeeds even if no approval existed.
     * Open orders keep the fee they were placed with; cancel them separately to stop it.
     */
    async revokeFee(
        input: RevokeIntegratorFeeInput,
        options?: PolyesterRequestOptions,
    ): Promise<void> {
        const request = parse(RevokeIntegratorFeeInputSchema, input);
        await this.#approvalClient.revokeIntegratorFee(request, toConnectCallOptions(options));
    }

    /**
     * Lists an account's active integrator fee approvals, oldest integrator ID first (at most 10).
     * API keys need `read-integrator-fee-approvals` on a main-account scope.
     */
    async listFeeApprovals(
        input: ListIntegratorFeeApprovalsInput,
        options?: PolyesterRequestOptions,
    ): Promise<IntegratorFeeApproval[]> {
        const request = parse(ListIntegratorFeeApprovalsInputSchema, input);
        const response = await this.#approvalClient.listIntegratorFeeApprovals(
            request,
            toConnectCallOptions(options),
        );
        return parse(ListIntegratorFeeApprovalsResultSchema, response).approvals;
    }
}
