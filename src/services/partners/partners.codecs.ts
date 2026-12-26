import * as Proto from "../../gen/partner/v1/partner_pb.js";
import type { InputToProto } from "../../utils/types.js";

export const AUDIENCE_CHANNEL_VALUES = [
    "x",
    "youtube",
    "discord",
    "telegram",
    "website_or_newsletter",
    "other",
] as const;
/** Where an ambassador reaches their audience. */
export type AudienceChannel = (typeof AUDIENCE_CHANNEL_VALUES)[number];

export const AUDIENCE_SIZE_VALUES = [
    "under_1k",
    "from_1k_to_10k",
    "from_10k_to_100k",
    "at_least_100k",
    "not_sure_yet",
] as const;
/** Approximate size of an ambassador's audience. */
export type AudienceSize = (typeof AUDIENCE_SIZE_VALUES)[number];

export const AudienceChannelCodec = {
    inputToProto: {
        x: Proto.AudienceChannel.X,
        youtube: Proto.AudienceChannel.YOUTUBE,
        discord: Proto.AudienceChannel.DISCORD,
        telegram: Proto.AudienceChannel.TELEGRAM,
        website_or_newsletter: Proto.AudienceChannel.WEBSITE_OR_NEWSLETTER,
        other: Proto.AudienceChannel.OTHER,
    } satisfies InputToProto<AudienceChannel, Proto.AudienceChannel>,
} as const;

export const AudienceSizeCodec = {
    inputToProto: {
        under_1k: Proto.AudienceSize.UNDER_1K,
        from_1k_to_10k: Proto.AudienceSize.FROM_1K_TO_10K,
        from_10k_to_100k: Proto.AudienceSize.FROM_10K_TO_100K,
        at_least_100k: Proto.AudienceSize.AT_LEAST_100K,
        not_sure_yet: Proto.AudienceSize.NOT_SURE_YET,
    } satisfies InputToProto<AudienceSize, Proto.AudienceSize>,
} as const;
