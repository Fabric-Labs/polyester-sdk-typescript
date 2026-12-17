import type { MessageInitShape } from "@bufbuild/protobuf";
import * as v from "valibot";
import * as Proto from "../../gen/auth/v1/sessions_pb.js";
import { OptionalTimestampMsSchema } from "../../shared/schemas.js";
import { createMutationRequestId } from "../../shared/request-id.js";
import { PROTOBUF_UINT32_MAX } from "../../shared/wire-bounds.js";
import type { InputToProto, ProtoToOutput } from "../../utils/types.js";

/** Scopes `endSessions` accepts. */
export const SESSION_END_SCOPE_VALUES = [
    "session",
    "device",
    "other_sessions",
    "all_sessions",
] as const;
export type SessionEndScopeValue = (typeof SESSION_END_SCOPE_VALUES)[number];

export const SessionEndScopeCodec = {
    inputToProto: {
        session: Proto.SessionEndScope.SESSION,
        device: Proto.SessionEndScope.DEVICE,
        other_sessions: Proto.SessionEndScope.OTHER_SESSIONS,
        all_sessions: Proto.SessionEndScope.ALL_SESSIONS,
    } satisfies InputToProto<SessionEndScopeValue, Proto.SessionEndScope>,
    protoToOutput: {
        [Proto.SessionEndScope.END_SCOPE_UNSPECIFIED]: "unspecified",
        [Proto.SessionEndScope.SESSION]: "session",
        [Proto.SessionEndScope.DEVICE]: "device",
        [Proto.SessionEndScope.OTHER_SESSIONS]: "other_sessions",
        [Proto.SessionEndScope.ALL_SESSIONS]: "all_sessions",
        /** The calling session, ended by `signOut`; reported in account activity only. */
        [Proto.SessionEndScope.SIGN_OUT]: "sign_out",
    } satisfies ProtoToOutput<Proto.SessionEndScope, SessionEndScopeValue | "sign_out">,
} as const;

export const ListSessionsInputSchema = v.strictObject({
    /** Page size; omit for the server default. */
    limit: v.optional(
        v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(PROTOBUF_UINT32_MAX)),
    ),
    /** `nextPageToken` from the previous page, from the same session. */
    pageToken: v.optional(v.string()),
});
export type ListSessionsInput = v.InferInput<typeof ListSessionsInputSchema>;

export const EndSessionsInputSchema = v.pipe(
    v.strictObject({
        /**
         * Makes the request safe to retry: use a new key per user action and the same key when
         * retrying it. Generated when omitted, so pass one to retry an unknown outcome.
         */
        idempotencyKey: v.optional(v.pipe(v.string(), v.minLength(1)), createMutationRequestId),
        scope: v.picklist(SESSION_END_SCOPE_VALUES),
        /** `sessionId` for `"session"`, `deviceId` for `"device"`; omit for the other scopes. */
        targetId: v.optional(v.string(), ""),
    }),
    v.transform(
        ({ scope, ...rest }) =>
            ({
                ...rest,
                scope: SessionEndScopeCodec.inputToProto[scope],
            }) satisfies MessageInitShape<typeof Proto.EndSessionsRequestSchema>,
    ),
);
export type EndSessionsInput = v.InferInput<typeof EndSessionsInputSchema>;

const SessionSchema = v.object({
    /** Opaque; equal to the `sessionId` sign-in and MFA responses return. */
    sessionId: v.string(),
    /** This is the calling session. */
    current: v.boolean(),
    /** Browser family reported at sign-in, such as `"Chrome"`; `""` when unknown. */
    browser: v.string(),
    /** Operating system family reported at sign-in, such as `"macOS"`; `""` when unknown. */
    os: v.string(),
    /** Sign-in IP address, masked. */
    maskedIp: v.string(),
    /** Approximate sign-in location; `undefined` when unknown. */
    location: v.optional(v.object({ countryCode: v.string(), city: v.string() })),
    /** Authentication methods the session used, such as wallet or TOTP. */
    authenticationMethods: v.array(v.string()),
    /** Epoch ms. */
    signedInAt: OptionalTimestampMsSchema,
    /** Last account-security activity, epoch ms; coarse, not a live presence signal. */
    lastActiveAt: OptionalTimestampMsSchema,
    /** When the session's last credential expires, epoch ms. */
    expiresAt: OptionalTimestampMsSchema,
    /** Latest completed MFA check, epoch ms; `undefined` when none. */
    mfaAt: OptionalTimestampMsSchema,
});
export type SignedInSession = v.InferOutput<typeof SessionSchema>;

export const SessionsPageSchema = v.object({
    /** Devices with sessions on this page; the first page starts with the calling device. */
    devices: v.array(
        v.object({
            /** Opaque, account-specific; `""` when the device can only be ended session by session. */
            deviceId: v.string(),
            /** `sessions` includes the calling session. */
            current: v.boolean(),
            sessions: v.array(SessionSchema),
        }),
    ),
    /** Pass as `pageToken` for the next page; `""` on the last page. */
    nextPageToken: v.string(),
});
export type SessionsPage = v.InferOutput<typeof SessionsPageSchema>;
export type SessionDevice = SessionsPage["devices"][number];

const SessionEndAcknowledgementSchema = v.object({
    /** When the end was recorded, epoch ms; a replay returns the original time. */
    endedAt: OptionalTimestampMsSchema,
    /** Sessions this request ended that were still active; `0` never means not found. */
    endedSessionCount: v.number(),
    /** The calling session is now ended: discard its credentials, as `logout()` does. */
    currentSessionEnded: v.boolean(),
    /** Repeats the result of an earlier request with the same `idempotencyKey`. */
    replayed: v.boolean(),
});
export type SessionEndAcknowledgement = v.InferOutput<typeof SessionEndAcknowledgementSchema>;

export const SessionEndResponseSchema = v.pipe(
    v.object({ acknowledgement: SessionEndAcknowledgementSchema }),
    v.transform(({ acknowledgement }) => acknowledgement),
);
