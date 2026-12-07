import { ErrorCode, ErrorDetailSchema, UiToolStatus } from "../../gen/ai/v1/assistant_pb.js";
import { UiToolStatusCodec } from "../../services/assistant/assistant.codecs.js";
import { formatPublicId } from "../../utils/public-id.js";
import { enumLabel } from "../proto-enum-codec.js";
import {
    codeName,
    decodeDetail,
    type ConnectErrorDetail,
    type PolyesterErrorDetail,
} from "../error-detail.js";

export function decode(raw: ConnectErrorDetail): PolyesterErrorDetail | undefined {
    const assistant = decodeDetail(raw, ErrorDetailSchema);
    const code = assistant && codeName(ErrorCode, assistant.code);
    if (!code) return undefined;
    const detail: PolyesterErrorDetail = { service: "assistant", code };
    if (assistant.pendingApprovalId !== 0n) {
        detail.pendingApprovalId = formatPublicId("approval", assistant.pendingApprovalId);
    }
    if (assistant.uiToolStatus !== UiToolStatus.UI_TOOL_STATUS_UNSPECIFIED) {
        detail.uiToolStatus = enumLabel(UiToolStatusCodec.protoToOutput, assistant.uiToolStatus);
    }
    return detail;
}
