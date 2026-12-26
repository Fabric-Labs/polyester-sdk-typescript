import { createClient, type Client } from "@connectrpc/connect";
import { SymbolIdInputSchema } from "../shared.js";
import { create } from "@bufbuild/protobuf";
import {
    HeatmapService as HeatmapRpc,
    HeatmapLiveBucketSchema as ProtoHeatmapLiveBucketSchema,
    HeatmapTimeRangeSchema,
} from "../../gen/marketdata/v1/heatmap_pb.js";
import type { PolyesterRealtime } from "../../realtime/types.js";
import { connectReadyGatedProtoChannel } from "../../realtime/ready-gated-subscription.js";
import type { BaseSubscribeInput } from "../../shared/types.js";
import { readyCallOptions, type PolyesterRequestOptions } from "../../shared/request-options.js";
import type { SdkScales } from "../../shared/decimal-surface.js";
import type { PublicApiTransports } from "../../shared/transports.js";
import { HEATMAP_INTERVAL_VALUES, type HeatmapIntervalValue } from "./heatmap.codecs.js";
import * as v from "valibot";
import { parse } from "../../shared/validation.js";
import {
    GetOrderbookHeatmapInputSchema,
    createOrderbookHeatmapLiveBucketSchema,
    createOrderbookHeatmapResponseSchema,
    type GetOrderbookHeatmapInput,
    type OrderbookHeatmapLiveBucket,
    type OrderbookHeatmapResponse,
} from "./heatmap.schemas.js";

export interface OrderbookHeatmapProvider {
    getOrderbookHeatmap(
        input: GetOrderbookHeatmapInput,
        options?: PolyesterRequestOptions,
    ): Promise<OrderbookHeatmapResponse>;
}

interface SubscribeHeatmapLiveInput extends BaseSubscribeInput<OrderbookHeatmapLiveBucket> {
    symbolId: number;
    interval: HeatmapIntervalValue;
}

const SubscribeHeatmapLiveParamsSchema = v.strictObject({
    symbolId: SymbolIdInputSchema,
    interval: v.picklist(HEATMAP_INTERVAL_VALUES),
});

/**
 * Reads historical order book heatmap chains and streams live heatmap buckets.
 */
export class HeatmapService implements OrderbookHeatmapProvider {
    #client: Client<typeof HeatmapRpc>;
    #realtime: PolyesterRealtime;
    #scales: SdkScales;
    #responseSchema: ReturnType<typeof createOrderbookHeatmapResponseSchema>;
    #liveBucketSchema: ReturnType<typeof createOrderbookHeatmapLiveBucketSchema>;

    constructor(transports: PublicApiTransports, realtime: PolyesterRealtime, scales: SdkScales) {
        this.#client = createClient(HeatmapRpc, transports.publicApi);
        this.#realtime = realtime;
        this.#scales = scales;
        this.#responseSchema = createOrderbookHeatmapResponseSchema(scales);
        this.#liveBucketSchema = createOrderbookHeatmapLiveBucketSchema(scales);
    }

    /**
     * Fetches order book heatmap data for a symbol, interval, depth, and quantity mode using either an absolute time range or cursor pagination. The response includes a keyframe anchor, delta buckets, pagination metadata, and live-anchor fields when available.
     *
     * `limit` is at most 5000 at the one-second interval and 20000 at the others.
     *
     * Page until `nextPageToken` is empty: a page can be shorter than `limit`. Then, only when
     * `hasLiveAnchor` is true, apply live buckets with `bookSeqEnd` greater than
     * `liveFromBookSeqEnd`; the anchor can be `"0"`, and every live update then applies. It is the
     * anchor of the newest history, so after a window with an `endTime` load the history through
     * `lastPersistedTsSec` first. When `hasLiveAnchor` is false, request the history again to get one.
     */
    async getOrderbookHeatmap(
        input: GetOrderbookHeatmapInput,
        options?: PolyesterRequestOptions,
    ): Promise<OrderbookHeatmapResponse> {
        const parsed = parse(GetOrderbookHeatmapInputSchema, input);
        const callOptions = await readyCallOptions(this.#scales, options);

        const res = await this.#client.getOrderbookHeatmap(
            {
                symbolId: parsed.symbolId,
                interval: parsed.interval,
                depth: parsed.depth,
                quantityMode: parsed.quantityMode,
                limit: parsed.limit,
                pageToken: parsed.pageToken,
                timeRange:
                    parsed.timeRange != null
                        ? create(HeatmapTimeRangeSchema, {
                              startTime: parsed.timeRange.startTime,
                              endTime: parsed.timeRange.endTime,
                          })
                        : undefined,
            },
            callOptions,
        );
        return parse(this.#responseSchema, res);
    }

    /**
     * Subscribes to live heatmap buckets on public:spot:market:heatmap:{interval}:{symbolId}:proto and emits parsed buckets for the selected interval.
     * A bucket's `bids` and `asks` are the whole view of the book as it leaves it, not deltas: do
     * not carry levels over from another bucket. A zero quantity means the level is empty, and not
     * every emptied level is listed.
     * A bucket, final or not, can arrive again with more updates: keep the one with the highest
     * `bookSeqEnd` per `tsSec`, and at an equal `bookSeqEnd` let `isFinal: true` supersede an open
     * update. A bucket's final payload can arrive after an update of a newer bucket, so track
     * buckets per `tsSec` rather than keeping only the newest one.
     */
    subscribeLive(input: SubscribeHeatmapLiveInput): () => void {
        const params = parse(SubscribeHeatmapLiveParamsSchema, {
            symbolId: input.symbolId,
            interval: input.interval,
        });
        const channel = `public:spot:market:heatmap:${params.interval}:${params.symbolId}:proto`;
        return connectReadyGatedProtoChannel(this.#realtime, {
            channel,
            schema: ProtoHeatmapLiveBucketSchema,
            ready: () => this.#scales.ready(),
            onPublication: (data) => {
                const bucket = parse(this.#liveBucketSchema, data);
                input.onEvent(bucket);
            },
            onConnected: input.onOpen,
            onDisconnected: input.onClose,
            onError: input.onError,
        });
    }
}
