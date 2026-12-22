import { defineService } from "../../core-client.js";
import { LendingService } from "./lending.js";

/** Returns the client's LendingService, creating it on first use. */
export const lendingService = defineService(
    (context) => new LendingService(context.transports, context.realtime, context.resolver),
);
