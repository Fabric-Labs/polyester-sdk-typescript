import * as Proto from "../../gen/orders/v1/orders_pb.js";
import * as ProtoRead from "../../gen/orders/v1/orders_read_pb.js";
import type { ProtoToOutput } from "../../utils/types.js";

export const TRADE_SIDE_VALUES = ["buy", "sell"] as const;
export type TradeSideValue = (typeof TRADE_SIDE_VALUES)[number];

export const TradeSideCodec = {
    inputToProto: {
        buy: Proto.Side.BUY,
        sell: Proto.Side.SELL,
    } satisfies Record<TradeSideValue, Proto.Side>,
} as const;

export const TRADE_LIQUIDITY_VALUES = ["maker", "taker", "auction"] as const;
export type TradeLiquidityValue = (typeof TRADE_LIQUIDITY_VALUES)[number];

export const TradeLiquidityCodec = {
    protoToOutput: {
        [ProtoRead.Fill_Role.ROLE_UNSPECIFIED]: "unspecified",
        [ProtoRead.Fill_Role.MAKER]: "maker",
        [ProtoRead.Fill_Role.TAKER]: "taker",
        [ProtoRead.Fill_Role.AUCTION]: "auction",
    } satisfies ProtoToOutput<ProtoRead.Fill_Role, TradeLiquidityValue>,
} as const;
