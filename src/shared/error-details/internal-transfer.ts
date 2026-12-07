import type { ConnectError } from "@connectrpc/connect";
import { DustNotEligibleDetailSchema } from "../../gen/transfer/v1/dust_conversion_pb.js";
import { ErrorCode, ErrorDetailSchema } from "../../gen/transfer/v1/internal_transfer_pb.js";
import { DustAssetEligibilityCodec } from "../../services/dust-conversion/dust-conversion.codecs.js";
import { enumLabel } from "../proto-enum-codec.js";
import {
    codeName,
    decodeDetail,
    type ConnectErrorDetail,
    type PolyesterErrorDetail,
} from "../error-detail.js";

function isDustNotEligibleDetail(raw: ConnectErrorDetail): boolean {
    const typeName = "desc" in raw ? raw.desc.typeName : raw.type;
    return typeName === DustNotEligibleDetailSchema.typeName;
}

export function decode(
    raw: ConnectErrorDetail,
    error: ConnectError,
): PolyesterErrorDetail | undefined {
    const transfer = decodeDetail(raw, ErrorDetailSchema);
    const code = transfer && codeName(ErrorCode, transfer.code);
    if (!code) return undefined;
    const detail: Extract<PolyesterErrorDetail, { service: "internal_transfer" }> = {
        service: "internal_transfer",
        code,
    };
    const rawDustDetail = error.details.find(isDustNotEligibleDetail);
    const dustDetail = rawDustDetail && decodeDetail(rawDustDetail, DustNotEligibleDetailSchema);
    if (dustDetail) {
        detail.dustNotEligible = {
            sources: dustDetail.sources.map((source) => ({
                assetId: source.assetId,
                eligibility: enumLabel(DustAssetEligibilityCodec.protoToOutput, source.eligibility),
            })),
            payoutRoundsToZero: dustDetail.payoutRoundsToZero,
        };
    }
    return detail;
}
