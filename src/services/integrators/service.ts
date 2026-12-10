import { defineService } from "../../core-client.js";
import { IntegratorsService } from "./integrators.js";

/** Returns the client's IntegratorsService, creating it on first use. */
export const integratorsService = defineService(
    (context) => new IntegratorsService(context.transports),
);
