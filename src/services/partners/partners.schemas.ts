import * as v from "valibot";
import {
    AUDIENCE_CHANNEL_VALUES,
    AUDIENCE_SIZE_VALUES,
    AudienceChannelCodec,
    AudienceSizeCodec,
} from "./partners.codecs.js";

// Text goes out exactly as typed; the server trims it and checks lengths, email and URLs.

export const SubmitBrokerApplicationInputSchema = v.strictObject({
    fullName: v.string(),
    email: v.string(),
    /** Telegram username. */
    telegram: v.string(),
    /** Discord contact. */
    discord: v.optional(v.string()),
    companyOrProject: v.string(),
    /** What the company or project does. */
    about: v.string(),
    /** How it would integrate Quick Swap. */
    quickswapIntegration: v.string(),
    /** Profile URL on x.com, such as `"https://x.com/handle"`. */
    xProfileUrl: v.optional(v.string()),
    /** Planned launch timeframe, as free text. */
    launchTimeframe: v.optional(v.string()),
    /** HTTP or HTTPS URLs. */
    links: v.optional(v.array(v.string())),
});

export type SubmitBrokerApplicationInput = v.InferInput<typeof SubmitBrokerApplicationInputSchema>;

export const SubmitAmbassadorApplicationInputSchema = v.strictObject({
    name: v.string(),
    email: v.string(),
    /** Telegram username. */
    telegram: v.string(),
    /** Discord contact. */
    discord: v.optional(v.string()),
    /** At least one channel, each named once. */
    audienceChannels: v.pipe(
        v.array(v.picklist(AUDIENCE_CHANNEL_VALUES)),
        v.transform((channels) =>
            channels.map((channel) => AudienceChannelCodec.inputToProto[channel]),
        ),
    ),
    /** Describes the `other` channel; refused unless `audienceChannels` includes it. */
    otherAudience: v.optional(v.string()),
    audienceSize: v.pipe(
        v.picklist(AUDIENCE_SIZE_VALUES),
        v.transform((size) => AudienceSizeCodec.inputToProto[size]),
    ),
    /** Reason for applying. */
    pitch: v.string(),
    /** At least one HTTP or HTTPS URL. */
    links: v.array(v.string()),
});

export type SubmitAmbassadorApplicationInput = v.InferInput<
    typeof SubmitAmbassadorApplicationInputSchema
>;
