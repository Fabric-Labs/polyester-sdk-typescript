import { defineService } from "../../core-client.js";
import { PartnersService } from "./partners.js";

/** Returns the client's PartnersService, creating it on first use. */
export const partnersService = defineService((context) => new PartnersService(context.transports));
