import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { describe, expect, it } from "vitest";
import * as AuthProto from "../../gen/auth/v1/auth_pb.js";
import * as Proto from "../../gen/integrators/v1/integrators_pb.js";
import { createErrorMappingTransport } from "../../shared/connect-error-mapping.js";
import {
    PreconditionFailedError,
    ResourceNotFoundError,
    RevisionConflictError,
    StepUpRequiredError,
    ValidationError,
} from "../../shared/errors.js";
import { rejectingUnaryTransport, unaryTransport } from "../../testing/service-harness.js";
import { isFreshStepUpRequiredError } from "../../utils/connect-mfa-errors.js";
import { formatPublicId } from "../../utils/public-id.js";
import { IntegratorsService } from "./integrators.js";

const ts = (seconds: number) => ({ seconds: BigInt(seconds), nanos: 0 });
const MAIN_ID = formatPublicId("account", 10n);
const PAYOUT_ID = formatPublicId("account", 11n);
const SUB_ID = formatPublicId("account", 22n);

function rawIntegrator(overrides: Record<string, unknown> = {}) {
    return create(Proto.IntegratorSchema, {
        integratorId: 10n,
        name: "Acme Desk",
        website: "https://acme.example",
        maxFeeTenthBps: 50,
        status: Proto.IntegratorStatus.ACTIVE,
        ...overrides,
    });
}

function rawProfile(overrides: Record<string, unknown> = {}) {
    return create(Proto.IntegratorProfileSchema, {
        integrator: rawIntegrator(),
        payoutAccountId: 11n,
        revision: 3n,
        statusSince: ts(1_700_000_000),
        registeredAt: ts(1_699_000_000),
        ...overrides,
    });
}

function serviceWith(response: Record<string, unknown>) {
    const transport = unaryTransport(response);
    return { transport, service: new IntegratorsService({ authApi: transport.transport }) };
}

function rejectingService(code: Code, details: ConstructorParameters<typeof ConnectError>[3]) {
    const raw = rejectingUnaryTransport(new ConnectError("rejected", code, undefined, details));
    return new IntegratorsService({ authApi: createErrorMappingTransport(raw) });
}

describe("IntegratorsService", () => {
    it("registers an integrator profile and validates name, website, payoutAccountId, and maxFeeTenthBps", async () => {
        const { transport, service } = serviceWith({ profile: rawProfile() });

        const profile = await service.register({
            name: "Acme Desk",
            website: "https://acme.example",
            payoutAccountId: PAYOUT_ID,
            maxFeeTenthBps: 50,
        });

        expect(transport.lastCall()?.method.name).toBe("RegisterIntegrator");
        expect(transport.lastCall()?.message).toEqual({
            profile: {
                name: "Acme Desk",
                website: "https://acme.example",
                payoutAccountId: 11n,
                maxFeeTenthBps: 50,
            },
        });
        expect(profile).toEqual({
            integrator: {
                integratorId: MAIN_ID,
                name: "Acme Desk",
                website: "https://acme.example",
                maxFeeTenthBps: 50,
                status: "active",
            },
            payoutAccountId: PAYOUT_ID,
            revision: "3",
            statusSince: 1_700_000_000_000,
            registeredAt: 1_699_000_000_000,
        });

        await expect(
            service.register({
                name: "   ",
                website: "https://acme.example",
                payoutAccountId: PAYOUT_ID,
                maxFeeTenthBps: 50,
            }),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(
            service.register({
                name: "Bad\nName",
                website: "https://acme.example",
                payoutAccountId: PAYOUT_ID,
                maxFeeTenthBps: 50,
            }),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(
            service.register({
                name: "Acme",
                website: "http://acme.example",
                payoutAccountId: PAYOUT_ID,
                maxFeeTenthBps: 50,
            }),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(
            service.register({
                name: "Acme",
                website: "https://acme.example",
                payoutAccountId: PAYOUT_ID,
                maxFeeTenthBps: 0,
            }),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(
            service.register({
                name: "Acme",
                website: "https://acme.example",
                payoutAccountId: PAYOUT_ID,
                maxFeeTenthBps: 501,
            }),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(
            service.register({
                name: "Acme",
                website: "https://acme.example",
                payoutAccountId: formatPublicId("order", 11n),
                maxFeeTenthBps: 50,
            }),
        ).rejects.toBeInstanceOf(ValidationError);
    });

    it("reads, updates with a FieldMask and expectedRevision, and deregisters the profile", async () => {
        const { transport, service } = serviceWith({ profile: rawProfile() });

        await expect(service.getProfile()).resolves.toMatchObject({ revision: "3" });
        expect(transport.lastCall()?.method.name).toBe("GetIntegratorProfile");

        await service.update({
            expectedRevision: "3",
            website: "https://new.acme.example",
            maxFeeTenthBps: 100,
        });
        expect(transport.lastCall()?.method.name).toBe("UpdateIntegrator");
        expect(transport.lastCall()?.message).toEqual({
            expectedRevision: 3n,
            profile: {
                website: "https://new.acme.example",
                maxFeeTenthBps: 100,
            },
            updateMask: {
                paths: ["website", "max_fee_tenth_bps"],
            },
        });

        await expect(service.update({ expectedRevision: "3" })).rejects.toBeInstanceOf(
            ValidationError,
        );
        await expect(
            service.update({ expectedRevision: "0", name: "Acme" }),
        ).rejects.toBeInstanceOf(ValidationError);

        await service.deregister();
        expect(transport.lastCall()?.method.name).toBe("DeregisterIntegrator");
    });

    it("reads public integrator summary and manages fee approvals with stepUpToken", async () => {
        const getTransport = unaryTransport({ integrator: rawIntegrator() });
        const getService = new IntegratorsService({ authApi: getTransport.transport });
        await expect(getService.get({ integratorId: MAIN_ID })).resolves.toEqual({
            integratorId: MAIN_ID,
            name: "Acme Desk",
            website: "https://acme.example",
            maxFeeTenthBps: 50,
            status: "active",
        });
        expect(getTransport.lastCall()?.method.name).toBe("GetIntegrator");
        expect(getTransport.lastCall()?.message).toEqual({ integratorId: 10n });

        const approval = create(Proto.IntegratorFeeApprovalSchema, {
            accountId: 22n,
            integratorId: 10n,
            maxFeeTenthBps: 25,
            approvedAt: ts(1_700_000_500),
        });
        const approvalTransport = unaryTransport({ approval, approvals: [approval] });
        const approvalService = new IntegratorsService({ authApi: approvalTransport.transport });

        const approved = await approvalService.approveFee(
            { accountId: SUB_ID, integratorId: MAIN_ID, maxFeeTenthBps: 25 },
            { stepUpToken: "step-up-proof" },
        );
        expect(approvalTransport.lastCall()?.method.name).toBe("ApproveIntegratorFee");
        expect(approvalTransport.lastCall()?.message).toEqual({
            accountId: 22n,
            integratorId: 10n,
            maxFeeTenthBps: 25,
        });
        expect(new Headers(approvalTransport.lastCall()?.headers).get("X-Auth-Step-Up")).toBe(
            "step-up-proof",
        );
        expect(approved).toEqual({
            accountId: SUB_ID,
            integratorId: MAIN_ID,
            maxFeeTenthBps: 25,
            approvedAt: 1_700_000_500_000,
        });

        await approvalService.revokeFee({ accountId: SUB_ID, integratorId: MAIN_ID });
        expect(approvalTransport.lastCall()?.method.name).toBe("RevokeIntegratorFee");
        expect(approvalTransport.lastCall()?.message).toEqual({
            accountId: 22n,
            integratorId: 10n,
        });

        const approvals = await approvalService.listFeeApprovals({ accountId: SUB_ID });
        expect(approvalTransport.lastCall()?.method.name).toBe("ListIntegratorFeeApprovals");
        expect(approvals).toEqual([approved]);
    });

    it("maps IntegratorErrorDetail and auth step-up/revision details to typed SDK errors", async () => {
        const notFound = rejectingService(Code.NotFound, [
            {
                desc: Proto.IntegratorErrorDetailSchema,
                value: create(Proto.IntegratorErrorDetailSchema, {
                    code: Proto.IntegratorErrorCode.INTEGRATOR_NOT_FOUND,
                    message: "No integrator",
                }),
            },
        ]).get({ integratorId: MAIN_ID });
        await expect(notFound).rejects.toBeInstanceOf(ResourceNotFoundError);
        await expect(notFound).rejects.toMatchObject({
            detail: {
                service: "integrators",
                code: "INTEGRATOR_NOT_FOUND",
                message: "No integrator",
            },
        });

        const exists = rejectingService(Code.FailedPrecondition, [
            {
                desc: Proto.IntegratorErrorDetailSchema,
                value: create(Proto.IntegratorErrorDetailSchema, {
                    code: Proto.IntegratorErrorCode.INTEGRATOR_PROFILE_EXISTS,
                    message: "Already registered",
                }),
            },
        ]).register({
            name: "Acme",
            website: "https://acme.example",
            payoutAccountId: PAYOUT_ID,
            maxFeeTenthBps: 10,
        });
        await expect(exists).rejects.toBeInstanceOf(PreconditionFailedError);
        await expect(exists).rejects.toMatchObject({
            detail: { service: "integrators", code: "INTEGRATOR_PROFILE_EXISTS" },
        });

        const stale = rejectingService(Code.Aborted, [
            {
                desc: AuthProto.AuthErrorDetailSchema,
                value: create(AuthProto.AuthErrorDetailSchema, {
                    code: AuthProto.AuthErrorCode.AUTH_REVISION_CONFLICT,
                    message: "Stale revision",
                }),
            },
        ]).update({ expectedRevision: "1", name: "Acme" });
        await expect(stale).rejects.toBeInstanceOf(RevisionConflictError);

        let consumedErr: unknown;
        try {
            await rejectingService(Code.PermissionDenied, [
                {
                    desc: AuthProto.AuthErrorDetailSchema,
                    value: create(AuthProto.AuthErrorDetailSchema, {
                        code: AuthProto.AuthErrorCode.AUTH_STEP_UP_PROOF_CONSUMED,
                        message: "Proof already used",
                    }),
                },
            ]).approveFee({ accountId: SUB_ID, integratorId: MAIN_ID, maxFeeTenthBps: 25 });
        } catch (err) {
            consumedErr = err;
        }
        expect(consumedErr).toBeInstanceOf(StepUpRequiredError);
        expect(isFreshStepUpRequiredError(consumedErr)).toBe(true);
    });
});
