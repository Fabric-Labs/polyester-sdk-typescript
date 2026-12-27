import { compareUnsignedIntegerStrings } from "../../shared/reconciliation.js";
import { isRetryableError } from "../../utils/errors.js";
import type { LedgerTransfer } from "../transfers/transfers.schemas.js";
import type {
    LedgerBalance,
    LedgerBalanceSnapshot,
    LedgerBalanceUpdate,
    LedgerTradingBalanceUpdate,
} from "./balances.schemas.js";

/** Contract: an incomplete Trading step whose next sequence takes longer than this means reload. */
export const INCOMPLETE_STEP_TIMEOUT_MS = 2_000;
/** Maximum retry attempts for a failing retryable snapshot before pausing until the next (re)subscribe. */
export const MAX_SNAPSHOT_RETRIES = 3;
export const SNAPSHOT_RETRY_BASE_MS = 1_000;
export const SNAPSHOT_RETRY_MAX_MS = 30_000;
/** How long a load may keep answering the held epoch before an update of an unknown one is let go. */
export const UNKNOWN_EPOCH_TIMEOUT_MS = 5_000;
/** Maximum updates kept while waiting for a snapshot; past it the oldest are discarded. */
export const MAX_BUFFERED_UPDATES = 5_000;

function retryDelayMs(attempt: number, random = Math.random): number {
    const ceiling = Math.min(SNAPSHOT_RETRY_BASE_MS * 2 ** attempt, SNAPSHOT_RETRY_MAX_MS);
    // Equal jitter in [ceiling / 2, ceiling) so concurrent account subscriptions do not retry in lockstep.
    return Math.round(ceiling * (0.5 + random() * 0.5));
}

/** One consistent view of the account's balances, emitted by `balances.subscribe`. */
export interface LedgerBalancesEvent {
    /** `snapshot` after a (re)load, `trading` after a complete Trading step, `funding` after a newer Funding balance. */
    kind: "snapshot" | "trading" | "funding";
    /** Every asset's balances after this event. */
    balances: LedgerBalance[];
    tradingEpoch: string;
    tradingSequence: string;
    /** Every Trading transfer whose `tsNs` is at or below this is in `balances`. */
    tradingAppliedThroughTsNs: string;
    /** The Trading transfer legs this step applied, oldest first; empty unless `kind` is `trading`. */
    transfers: LedgerTransfer[];
}

interface BalanceSyncParams {
    fetchSnapshot: () => Promise<LedgerBalanceSnapshot>;
    emit: (event: LedgerBalancesEvent) => void;
    onSnapshotError: (error: unknown) => void;
    /** Read synchronously: logout marks the socket disconnected before its listeners hear of it. */
    isConnected: () => boolean;
    /** Optional PRNG in `[0, 1)` for jittered retry backoff; defaults to `Math.random`. */
    random?: () => number;
}

type TradingFields = LedgerTradingBalanceUpdate["balances"][number];

interface BufferedUpdate {
    update: LedgerBalanceUpdate;
    receivedAt: number;
}

const ZERO_BALANCE = {
    trading: "0",
    reserved: "0",
    available: "0",
    funding: "0",
    fundingRevision: "0",
};

/**
 * `next` with the held Funding balance when that one is newer: a Funding update can arrive, and be
 * shown, while a snapshot answered before it is in flight.
 */
function keepNewerFunding(
    next: LedgerBalance,
    held: ReadonlyMap<number, LedgerBalance>,
): LedgerBalance {
    const shown = held.get(next.assetId);
    if (!shown || compareUnsignedIntegerStrings(shown.fundingRevision, next.fundingRevision) <= 0) {
        return next;
    }
    return { ...next, funding: shown.funding, fundingRevision: shown.fundingRevision };
}

/**
 * Keeps an account's balances exact from the balance stream, as `ledger.read.v1.BalanceUpdate`
 * documents: buffer, seed with `GetBalances`, apply each epoch's Trading steps in sequence, drop
 * repeats and dropped epochs, and reload on a new epoch, a gap or a stalled incomplete step.
 *
 * A snapshot can still answer from behind the stream. Repeated reloads for a gap or a new epoch then
 * back off, and keep the updates they are for until a snapshot reaches them.
 */
export function createBalanceSync(params: BalanceSyncParams) {
    let generation = 0;
    let state: "loading" | "live" | "failed" = "loading";
    let buffer: BufferedUpdate[] = [];
    // Reloads for a gap or a new epoch since the balances last followed the stream.
    let resyncs = 0;
    let loadStartedAt = 0;
    // Epochs of the Trading updates received before the subscription's first load began; the first
    // snapshot drops those it does not answer.
    let earlyEpochs: string[] = [];
    const dropped = new Set<string>();
    let epoch: string | undefined;
    let sequence = 0n;
    let appliedThrough = "0";
    // The position of the last complete step: what `balances` shows.
    let shown = { sequence: "0", appliedThrough: "0" };
    let balances = new Map<number, LedgerBalance>();
    let pending = new Map<number, TradingFields>();
    let pendingTransfers: LedgerTransfer[] = [];
    let stallTimer: ReturnType<typeof setTimeout> | undefined;
    let stallExpired = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    function emit(kind: LedgerBalancesEvent["kind"], transfers: LedgerTransfer[] = []): void {
        params.emit({
            kind,
            balances: [...balances.values()].map((b) => ({ ...b })),
            tradingEpoch: epoch ?? "0",
            tradingSequence: shown.sequence,
            tradingAppliedThroughTsNs: shown.appliedThrough,
            transfers,
        });
    }

    /** Ends the current load, wait or live step, keeping the buffered updates. */
    function cancel(): void {
        generation++;
        state = "loading";
        pending = new Map();
        pendingTransfers = [];
        clearTimeout(stallTimer);
        stallTimer = undefined;
        stallExpired = false;
        clearTimeout(retryTimer);
        retryTimer = undefined;
    }

    function stop(): void {
        cancel();
        buffer = [];
        resyncs = 0;
    }

    /** Reloads for `kept`, the updates no snapshot has reached: at once, then with backoff. */
    function resync(kept: BufferedUpdate[]): void {
        cancel();
        buffer = kept;
        if (resyncs++ === 0) return load();
        retryTimer = setTimeout(
            () => {
                if (params.isConnected()) load();
            },
            retryDelayMs(resyncs - 2, params.random),
        );
    }

    function load(attempt = 0): void {
        cancel();
        const current = generation;
        loadStartedAt = Date.now();
        params.fetchSnapshot().then(
            (snapshot) => {
                if (current !== generation) return;
                if (!params.isConnected()) return stop();
                // A snapshot can be from behind a newer epoch, so once one is held only a held epoch it
                // moved on from is over. One that goes back to a dropped epoch is not a move.
                const returned = dropped.delete(snapshot.tradingEpoch);
                if (epoch === undefined) {
                    for (const e of earlyEpochs) if (e !== snapshot.tradingEpoch) dropped.add(e);
                } else if (epoch !== snapshot.tradingEpoch && !returned) {
                    dropped.add(epoch);
                }
                epoch = snapshot.tradingEpoch;
                sequence = BigInt(snapshot.tradingSequence);
                appliedThrough = snapshot.tradingAppliedThroughTsNs;
                const held = balances;
                balances = new Map(
                    snapshot.balances.map((b) => [b.assetId, keepNewerFunding(b, held)]),
                );
                shown = { sequence: snapshot.tradingSequence, appliedThrough };
                state = "live";
                emit("snapshot");
                const buffered = buffer;
                buffer = [];
                // What the next snapshot needs if this one is behind: the Trading updates from the first
                // it does not reach (only a snapshot past the steps before that one can), and Funding.
                const kept: BufferedUpdate[] = [];
                let behind = false;
                for (const entry of buffered) {
                    if (current !== generation) return;
                    const { update, receivedAt } = entry;
                    if (update.account === "funding") applyFunding(update);
                    else if (!behind && applyTrading(update, receivedAt)) continue;
                    else behind = true;
                    kept.push(entry);
                }
                if (current !== generation) return;
                if (behind) return resync(kept);
                resyncs = 0;
                if (stallExpired) load();
            },
            (error: unknown) => {
                if (current !== generation) return;
                params.onSnapshotError(error);
                if (!isRetryableError(error) || attempt >= MAX_SNAPSHOT_RETRIES) {
                    // Wait for the next (re)subscribe rather than retry or buffer without bound.
                    stop();
                    state = "failed";
                    return;
                }
                const delay = retryDelayMs(attempt, params.random);
                retryTimer = setTimeout(() => {
                    if (current === generation && params.isConnected()) load(attempt + 1);
                }, delay);
            },
        );
    }

    function applyFunding(update: Extract<LedgerBalanceUpdate, { account: "funding" }>): void {
        let changed = false;
        for (const b of update.balances) {
            const held = balances.get(b.assetId);
            if (
                held &&
                compareUnsignedIntegerStrings(b.fundingRevision, held.fundingRevision) <= 0
            ) {
                continue;
            }
            balances.set(b.assetId, { ...ZERO_BALANCE, ...held, ...b });
            changed = true;
        }
        if (changed) emit("funding");
    }

    /** False when the update needs a newer snapshot: its epoch is unknown or it leaves a gap. */
    function applyTrading(update: LedgerTradingBalanceUpdate, receivedAt: number): boolean {
        if (dropped.has(update.tradingEpoch)) return true;
        if (update.tradingEpoch !== epoch) {
            // Not added to `dropped`: if it was the newer epoch after all, its next update reloads.
            return loadStartedAt - receivedAt >= UNKNOWN_EPOCH_TIMEOUT_MS;
        }
        const next = BigInt(update.tradingSequence);
        if (next <= sequence) return true;
        if (next !== sequence + 1n) return false;

        sequence = next;
        resyncs = 0;
        clearTimeout(stallTimer);
        stallTimer = undefined;
        stallExpired = false;
        for (const b of update.balances) pending.set(b.assetId, b);
        pendingTransfers.push(...update.transfers);
        appliedThrough = update.tradingAppliedThroughTsNs;
        if (!update.complete) {
            const elapsed = Math.max(0, Date.now() - receivedAt);
            const remaining = INCOMPLETE_STEP_TIMEOUT_MS - elapsed;
            if (remaining <= 0) {
                stallExpired = true;
            } else {
                stallTimer = setTimeout(load, remaining);
            }
            return true;
        }
        for (const [assetId, b] of pending) {
            balances.set(assetId, { ...ZERO_BALANCE, ...balances.get(assetId), ...b });
        }
        shown = { sequence: next.toString(), appliedThrough };
        const transfers = pendingTransfers;
        pending = new Map();
        pendingTransfers = [];
        transfers.sort((a, b) => compareUnsignedIntegerStrings(a.tsNs, b.tsNs));
        emit("trading", transfers);
        return true;
    }

    return {
        /** On every (re)subscribe: missed publications may not have been recovered, so reload. */
        connected(): void {
            earlyEpochs = buffer.flatMap(({ update }) =>
                update.account === "trading" ? [update.tradingEpoch] : [],
            );
            stop();
            load();
        },
        disconnected: stop,
        dispose: stop,
        update(update: LedgerBalanceUpdate): void {
            if (state === "failed") return;
            const receivedAt = Date.now();
            if (state === "live") {
                if (update.account === "funding") applyFunding(update);
                else if (!applyTrading(update, receivedAt)) resync([{ update, receivedAt }]);
                return;
            }
            buffer.push({ update, receivedAt });
            if (buffer.length > MAX_BUFFERED_UPDATES) buffer.shift();
            // A resync can wait 30 seconds and Funding does not depend on it, so show it now too.
            if (update.account === "funding" && resyncs > 0) applyFunding(update);
        },
    };
}
