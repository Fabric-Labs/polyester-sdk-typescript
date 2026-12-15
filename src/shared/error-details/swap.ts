import { scaledToDecimal } from "../../catalogs/decimal.js";
import { ErrorCode, ErrorDetailSchema } from "../../gen/swap/v1/swap_pb.js";
import { formatPublicId } from "../../utils/public-id.js";
import { fromU128 } from "../../utils/u128.js";
import {
    codeName,
    decodeDetail,
    type ConnectErrorDetail,
    type PolyesterErrorDetail,
} from "../error-detail.js";

export function decode(raw: ConnectErrorDetail): PolyesterErrorDetail | undefined {
    const swap = decodeDetail(raw, ErrorDetailSchema);
    const code = swap && codeName(ErrorCode, swap.code);
    if (!code) return undefined;
    return {
        service: "swap",
        code,
        ...(swap.swapId ? { swapId: formatPublicId("swap", swap.swapId) } : {}),
        ...(swap.minAmountE18
            ? { minAmount: scaledToDecimal(fromU128(swap.minAmountE18), 18) }
            : {}),
        ...(swap.maxAmountE18
            ? { maxAmount: scaledToDecimal(fromU128(swap.maxAmountE18), 18) }
            : {}),
        ...(swap.maxOpenSwaps ? { maxOpenSwaps: swap.maxOpenSwaps } : {}),
        // 0 is meaningful here (below one slice's minimum), so key on the code, not the value.
        ...(code === "SLICE_COUNT_EXCEEDS_DEPTH" ? { maxSlices: swap.maxSlices } : {}),
        ...(swap.minSliceAmountE18
            ? { minSliceAmount: scaledToDecimal(fromU128(swap.minSliceAmountE18), 18) }
            : {}),
        ...(swap.routeMinimumAmountOutE18
            ? {
                  routeMinimumAmountOut: scaledToDecimal(
                      fromU128(swap.routeMinimumAmountOutE18),
                      18,
                  ),
              }
            : {}),
    };
}
