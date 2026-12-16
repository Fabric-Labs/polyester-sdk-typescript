import * as v from "valibot";
import {
    OptionalTimestampMsSchema,
    publicIdInputSchema,
    publicIdSchema,
} from "../../shared/schemas.js";
import { PositiveStringInputSchema } from "../shared.js";

/** Selects a pending app connection request. */
export const AppConnectionRequestInputSchema = v.strictObject({
    /** The `request` query parameter the authorization endpoint gave the consent page. */
    requestId: PositiveStringInputSchema,
});

export type AppConnectionRequestInput = v.InferInput<typeof AppConnectionRequestInputSchema>;

/** Approves a pending app connection request. */
export const ApproveAppConnectionRequestInputSchema = v.strictObject({
    ...AppConnectionRequestInputSchema.entries,
    /**
     * The request's `lendingPositionsConsentVersion`, sent only after the owner opts in to that
     * lending disclosure for this request; never copy it automatically. Omit for lending settings only.
     */
    lendingPositionsConsentVersion: v.optional(v.string(), ""),
});

export type ApproveAppConnectionRequestInput = v.InferInput<
    typeof ApproveAppConnectionRequestInputSchema
>;

export const RevokeConnectedAppInputSchema = v.strictObject({
    /** `connectedAppId` from `connectedApps.list`. */
    connectedAppId: publicIdInputSchema("connectedApp", "connectedAppId"),
});

export type RevokeConnectedAppInput = v.InferInput<typeof RevokeConnectedAppInputSchema>;

/** The OAuth client of an app, as it presents itself on the consent page. */
export const ConnectedAppClientSchema = v.object({
    clientId: v.string(),
    name: v.string(),
    /**
     * Host of `clientId` when it is an https URL (e.g. `"chatgpt.com"`): where the app publishes
     * its own client metadata document. Empty for an app registered with Polyester.
     */
    clientIdHost: v.optional(v.string(), ""),
});

export type ConnectedAppClient = v.InferOutput<typeof ConnectedAppClientSchema>;

const ClientSchema = v.optional(ConnectedAppClientSchema, {
    clientId: "",
    name: "",
    clientIdHost: "",
});

/** A pending request from an app to connect to the account. Times are epoch milliseconds. */
export const AppConnectionRequestSchema = v.pipe(
    v.object({
        client: ClientSchema,
        scopes: v.array(v.string()),
        resource: v.string(),
        redirectHost: v.string(),
        redirectLoopback: v.optional(v.boolean(), false),
        expiresAt: OptionalTimestampMsSchema,
        lendingPositionsConsentVersion: v.optional(v.string(), ""),
    }),
    v.transform((request) => ({
        client: request.client,
        /** OAuth scopes the app asks for, e.g. `"account:read"`, `"strategies:manage"`, or `"orders:trade"`. */
        scopes: request.scopes,
        /** Absolute URL the app requests access to (`/mcp` or `/mcp/trade`). */
        resource: request.resource,
        /** Host the app receives the answer on, with its port when named. */
        redirectHost: request.redirectHost,
        /** Whether the app receives the answer at a loopback address on the user's own computer. */
        redirectLoopback: request.redirectLoopback,
        /** After this the request can no longer be approved or denied. */
        expiresAt: request.expiresAt ?? null,
        /**
         * Lending disclosure offered with `"account:read"`, e.g. `"lending-positions-v1"`; empty
         * when none is offered. Show it off by default and send it on approval only if the owner opts in.
         */
        lendingPositionsConsentVersion: request.lendingPositionsConsentVersion,
    })),
);

export type AppConnectionRequest = v.InferOutput<typeof AppConnectionRequestSchema>;

/** An app connected to the account. Times are epoch milliseconds. */
export const ConnectedAppSchema = v.pipe(
    v.object({
        connectedAppId: publicIdSchema("connectedApp"),
        client: ClientSchema,
        scopes: v.array(v.string()),
        resource: v.string(),
        connectedAt: OptionalTimestampMsSchema,
        lastUsedAt: OptionalTimestampMsSchema,
        expiresAt: OptionalTimestampMsSchema,
        redirectHost: v.optional(v.string(), ""),
        redirectLoopback: v.optional(v.boolean(), false),
        lendingPositionsGranted: v.optional(v.boolean(), false),
    }),
    v.transform((app) => ({
        /** Pass to `connectedApps.revoke`. */
        connectedAppId: app.connectedAppId,
        client: app.client,
        /** OAuth scopes the account granted the app. */
        scopes: app.scopes,
        /** Absolute URL of the server the app uses the account through. */
        resource: app.resource,
        connectedAt: app.connectedAt ?? null,
        /** Last use or refresh, at minute precision; null until the app first uses its access. */
        lastUsedAt: app.lastUsedAt ?? null,
        /** The connection ends then unless it is disconnected first. */
        expiresAt: app.expiresAt ?? null,
        /** Host the app received the answer on when connected, with port when named; empty if unknown. */
        redirectHost: app.redirectHost,
        /** Whether `redirectHost` is a loopback address on the user's own computer. */
        redirectLoopback: app.redirectLoopback,
        /** Whether the app can read lending positions and history; `scopes` alone cover only lending settings. */
        lendingPositionsGranted: app.lendingPositionsGranted,
    })),
);

export type ConnectedApp = v.InferOutput<typeof ConnectedAppSchema>;

export const ConnectedAppsSchema = v.array(ConnectedAppSchema);

/** Where to send the browser to hand the app its answer. */
export const AppConnectionRequestRedirectSchema = v.object({ redirectUrl: v.string() });

export type AppConnectionRequestRedirect = v.InferOutput<typeof AppConnectionRequestRedirectSchema>;
