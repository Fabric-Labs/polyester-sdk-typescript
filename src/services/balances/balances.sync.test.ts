import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NetworkError, ServiceUnavailableError, ValidationError } from "../../shared/errors.js";
import type { LedgerBalanceSnapshot, LedgerBalanceUpdate } from "./balances.schemas.js";
import {
    INCOMPLETE_STEP_TIMEOUT_MS,
    MAX_SNAPSHOT_RETRIES,
    SNAPSHOT_RETRY_BASE_MS,
    createBalanceSync,
    type LedgerBalancesEvent,
} from "./balances.sync.js";

function snapshot(epoch: string, sequence: string, trading = "1"): LedgerBalanceSnapshot {
    return {
        balances: [
            {
                assetId: 1,
                trading,
                reserved: "0",
                available: trading,
                funding: "5",
                fundingRevision: "10",
            },
        ],
        tradingEpoch: epoch,
        tradingSequence: sequence,
        tradingAppliedThroughTsNs: "0",
    };
}

function trading(
    epoch: string,
    sequence: number,
    value: string,
    complete = true,
): LedgerBalanceUpdate {
    return {
        account: "trading",
        tradingEpoch: epoch,
        tradingSequence: String(sequence),
        complete,
        tradingAppliedThroughTsNs: String(sequence),
        balances: [{ assetId: 1, trading: value, reserved: "0", available: value }],
        transfers: [],
    };
}

function funding(revision: string, value: string): LedgerBalanceUpdate {
    return {
        account: "funding",
        balances: [{ assetId: 1, funding: value, fundingRevision: revision }],
    };
}

function setup(
    answers: Array<LedgerBalanceSnapshot | Error>,
    options?: { random?: () => number },
): ReturnType<typeof setupWithOptions>;
function setup(
    ...answers: Array<LedgerBalanceSnapshot | Error>
): ReturnType<typeof setupWithOptions>;
function setup(
    first: Array<LedgerBalanceSnapshot | Error> | LedgerBalanceSnapshot | Error,
    ...rest: Array<LedgerBalanceSnapshot | Error | { random?: () => number } | undefined>
) {
    if (Array.isArray(first)) {
        return setupWithOptions(first, rest[0] as { random?: () => number } | undefined);
    }
    return setupWithOptions([first, ...(rest as Array<LedgerBalanceSnapshot | Error>)]);
}

function setupWithOptions(
    answers: Array<LedgerBalanceSnapshot | Error>,
    options?: { random?: () => number },
) {
    const events: LedgerBalancesEvent[] = [];
    const errors: unknown[] = [];
    const fetchSnapshot = vi.fn(async () => {
        const next = answers.length > 1 ? answers.shift() : answers[0];
        if (next instanceof Error) throw next;
        return next!;
    });
    const sync = createBalanceSync({
        fetchSnapshot,
        emit: (event) => events.push(event),
        onSnapshotError: (error) => errors.push(error),
        isConnected: () => true,
        random: options?.random,
    });
    const trading1 = () => events.map((e) => [e.kind, e.balances[0]?.trading, e.tradingSequence]);
    return { sync, events, errors, fetchSnapshot, trading1 };
}

describe("createBalanceSync", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("buffers until the snapshot answers, then applies only the steps after its position", async () => {
        const { sync, trading1 } = setup(snapshot("E", "2"));
        sync.connected();
        sync.update(trading("E", 2, "stale"));
        sync.update(trading("E", 3, "3"));
        await vi.advanceTimersByTimeAsync(0);
        sync.update(trading("E", 3, "repeat"));
        sync.update(trading("E", 4, "4"));

        expect(trading1()).toEqual([
            ["snapshot", "1", "2"],
            ["trading", "3", "3"],
            ["trading", "4", "4"],
        ]);
    });

    it("emits a step only once it is complete and keeps funding from the newest revision", async () => {
        const { sync, events, trading1 } = setup(snapshot("E", "0"));
        sync.connected();
        await vi.advanceTimersByTimeAsync(0);
        sync.update(trading("E", 1, "half", false));
        sync.update(funding("9", "old"));
        sync.update(funding("11", "6"));
        sync.update(trading("E", 2, "2"));

        expect(trading1()).toEqual([
            ["snapshot", "1", "0"],
            ["funding", "1", "0"],
            ["trading", "2", "2"],
        ]);
        expect(events.at(-1)?.balances[0]).toMatchObject({ funding: "6", fundingRevision: "11" });
    });

    it("reloads on a sequence gap, a new epoch, or a stalled incomplete step", async () => {
        const { sync, fetchSnapshot } = setup(
            snapshot("E", "0"),
            snapshot("E", "5"),
            snapshot("F", "1"),
            snapshot("F", "1"),
        );
        sync.connected();
        await vi.advanceTimersByTimeAsync(0);

        sync.update(trading("E", 3, "gap"));
        await vi.advanceTimersByTimeAsync(0);
        expect(fetchSnapshot).toHaveBeenCalledTimes(2);

        sync.update(trading("F", 1, "new epoch"));
        await vi.advanceTimersByTimeAsync(0);
        expect(fetchSnapshot).toHaveBeenCalledTimes(3);

        // E was held before F, so its late updates are dropped without reloading.
        sync.update(trading("E", 6, "late"));
        sync.update(trading("F", 2, "half", false));
        sync.update(funding("99", "x"));
        await vi.advanceTimersByTimeAsync(INCOMPLETE_STEP_TIMEOUT_MS - 1);
        expect(fetchSnapshot).toHaveBeenCalledTimes(3);
        await vi.advanceTimersByTimeAsync(1);
        expect(fetchSnapshot).toHaveBeenCalledTimes(4);
    });

    it("drops an epoch received before the load that answered another one", async () => {
        const { sync, fetchSnapshot } = setup(snapshot("F", "0"));
        sync.update(trading("E", 9, "before load"));
        sync.connected();
        await vi.advanceTimersByTimeAsync(0);
        sync.update(trading("E", 10, "late"));
        await vi.advanceTimersByTimeAsync(0);
        expect(fetchSnapshot).toHaveBeenCalledTimes(1);
    });

    it("ignores edits to emitted rows", async () => {
        const { sync, events } = setup(snapshot("E", "0"));
        sync.connected();
        await vi.advanceTimersByTimeAsync(0);
        events[0]!.balances[0]!.fundingRevision = "100";
        sync.update(funding("11", "6"));
        expect(events.at(-1)?.balances[0]).toMatchObject({ funding: "6", fundingRevision: "11" });
    });

    it("retries a retryable snapshot failure with jittered backoff and stops on another", async () => {
        const retryable = setup([new ServiceUnavailableError("busy"), snapshot("E", "0")], {
            random: () => 0,
        });
        retryable.sync.connected();
        await vi.advanceTimersByTimeAsync(0);
        expect(retryable.errors).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(SNAPSHOT_RETRY_BASE_MS / 2 - 1);
        expect(retryable.fetchSnapshot).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1);
        expect(retryable.trading1()).toEqual([["snapshot", "1", "0"]]);

        const fatal = setup(new ValidationError("bad scope"));
        fatal.sync.connected();
        await vi.advanceTimersByTimeAsync(10_000);
        expect(fatal.fetchSnapshot).toHaveBeenCalledTimes(1);
        expect(fatal.errors).toHaveLength(1);
    });

    it("caps retryable snapshot failures, applies jitter across accounts, and recovers on reconnect", async () => {
        // Account A gets low jitter (0.5x), Account B gets high jitter (~1.0x), so they do not retry in lockstep.
        const subA = setup([new ServiceUnavailableError("busy")], { random: () => 0 });
        const subB = setup([new NetworkError("offline")], { random: () => 0.99 });

        subA.sync.connected();
        subB.sync.connected();
        await vi.advanceTimersByTimeAsync(0);
        expect(subA.fetchSnapshot).toHaveBeenCalledTimes(1);
        expect(subB.fetchSnapshot).toHaveBeenCalledTimes(1);

        // At 500ms, subA has retried once while subB has not yet retried.
        await vi.advanceTimersByTimeAsync(500);
        expect(subA.fetchSnapshot).toHaveBeenCalledTimes(2);
        expect(subB.fetchSnapshot).toHaveBeenCalledTimes(1);

        // Advance well past all retry windows (60 seconds): both must stop at 1 initial + MAX_SNAPSHOT_RETRIES.
        await vi.advanceTimersByTimeAsync(60_000);
        expect(subA.fetchSnapshot).toHaveBeenCalledTimes(1 + MAX_SNAPSHOT_RETRIES);
        expect(subB.fetchSnapshot).toHaveBeenCalledTimes(1 + MAX_SNAPSHOT_RETRIES);
        expect(subA.errors).toHaveLength(1 + MAX_SNAPSHOT_RETRIES);
        expect(subB.errors).toHaveLength(1 + MAX_SNAPSHOT_RETRIES);

        // No further calls over another minute.
        await vi.advanceTimersByTimeAsync(60_000);
        expect(subA.fetchSnapshot).toHaveBeenCalledTimes(1 + MAX_SNAPSHOT_RETRIES);
        expect(subB.fetchSnapshot).toHaveBeenCalledTimes(1 + MAX_SNAPSHOT_RETRIES);

        // Updates arriving while failed are dropped rather than buffered, and a reconnect reloads cleanly.
        const recoverable = setup(
            [
                new ServiceUnavailableError("busy"),
                new ServiceUnavailableError("busy"),
                new ServiceUnavailableError("busy"),
                new ServiceUnavailableError("busy"),
                snapshot("E", "5", "42"),
            ],
            { random: () => 0 },
        );
        recoverable.sync.connected();
        await vi.advanceTimersByTimeAsync(60_000);
        expect(recoverable.fetchSnapshot).toHaveBeenCalledTimes(1 + MAX_SNAPSHOT_RETRIES);
        recoverable.sync.update(trading("E", 6, "99"));
        recoverable.sync.connected();
        await vi.advanceTimersByTimeAsync(0);
        expect(recoverable.fetchSnapshot).toHaveBeenCalledTimes(2 + MAX_SNAPSHOT_RETRIES);
        expect(recoverable.trading1()).toEqual([["snapshot", "42", "5"]]);
    });

    it("reloads immediately after a slow snapshot when a buffered incomplete step already waited >= 2s", async () => {
        const events: LedgerBalancesEvent[] = [];
        let call = 0;
        const fetchSnapshot = vi.fn(
            () =>
                new Promise<LedgerBalanceSnapshot>((resolve) => {
                    call++;
                    const delay = call === 1 ? 2_250 : 50;
                    setTimeout(() => resolve(snapshot("7", "10", "100")), delay);
                }),
        );
        const sync = createBalanceSync({
            fetchSnapshot,
            emit: (event) => events.push(event),
            onSnapshotError: vi.fn(),
            isConnected: () => true,
        });

        sync.connected();
        await vi.advanceTimersByTimeAsync(3);
        sync.update(trading("7", 11, "90", false));

        await vi.advanceTimersByTimeAsync(2_246);
        expect(fetchSnapshot).toHaveBeenCalledTimes(1);

        // Snapshot #1 resolves at t = 2250 ms; buffered seq 11 already waited 2247 ms >= 2000 ms.
        await vi.advanceTimersByTimeAsync(1);
        expect(events).toHaveLength(1);
        expect(events[0]?.kind).toBe("snapshot");
        expect(fetchSnapshot).toHaveBeenCalledTimes(2);
    });

    it("counts buffered time toward the 2s incomplete-step window and ignores funding, repeats and dropped epochs", async () => {
        let resolveFirst!: (snap: LedgerBalanceSnapshot) => void;
        const fetchSnapshot = vi
            .fn<() => Promise<LedgerBalanceSnapshot>>()
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveFirst = resolve;
                    }),
            )
            .mockResolvedValue(snapshot("E", "12", "200"));
        const sync = createBalanceSync({
            fetchSnapshot,
            emit: vi.fn(),
            onSnapshotError: vi.fn(),
            isConnected: () => true,
        });

        // Mark "OLD" as seen before load so it becomes dropped once snapshot answers epoch "E".
        sync.update(trading("OLD", 1, "1"));
        sync.connected();
        await vi.advanceTimersByTimeAsync(200);
        sync.update(trading("E", 11, "90", false));

        // Resolve snapshot 600 ms after the incomplete update arrived (1400 ms remaining).
        await vi.advanceTimersByTimeAsync(600);
        resolveFirst(snapshot("E", "10", "100"));
        await vi.advanceTimersByTimeAsync(0);
        expect(fetchSnapshot).toHaveBeenCalledTimes(1);

        // Non-advancing updates during the remaining window must not cancel or reset the timer.
        await vi.advanceTimersByTimeAsync(500);
        sync.update(funding("11", "6"));
        sync.update(trading("E", 11, "90", false));
        sync.update(trading("OLD", 2, "2"));

        await vi.advanceTimersByTimeAsync(INCOMPLETE_STEP_TIMEOUT_MS - 600 - 500 - 1);
        expect(fetchSnapshot).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1);
        expect(fetchSnapshot).toHaveBeenCalledTimes(2);
    });

    it("cancels a buffered incomplete-step timer when the continuation arrives in time or in the same buffer", async () => {
        // Case 1: continuation arrives live before the remaining buffered window expires.
        let resolveFirst!: (snap: LedgerBalanceSnapshot) => void;
        const liveEvents: LedgerBalancesEvent[] = [];
        const liveFetch = vi
            .fn<() => Promise<LedgerBalanceSnapshot>>()
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveFirst = resolve;
                    }),
            )
            .mockResolvedValue(snapshot("E", "12", "200"));
        const liveSync = createBalanceSync({
            fetchSnapshot: liveFetch,
            emit: (event) => liveEvents.push(event),
            onSnapshotError: vi.fn(),
            isConnected: () => true,
        });

        liveSync.connected();
        liveSync.update(trading("E", 11, "90", false));
        await vi.advanceTimersByTimeAsync(1_200);
        resolveFirst(snapshot("E", "10", "100"));
        await vi.advanceTimersByTimeAsync(799);
        liveSync.update(trading("E", 12, "80", true));
        await vi.advanceTimersByTimeAsync(INCOMPLETE_STEP_TIMEOUT_MS);
        expect(liveFetch).toHaveBeenCalledTimes(1);
        expect(liveEvents.map((e) => [e.kind, e.tradingSequence])).toEqual([
            ["snapshot", "10"],
            ["trading", "12"],
        ]);

        // Case 2: continuation was already buffered behind an incomplete update during a >2s snapshot.
        let resolveSlow!: (snap: LedgerBalanceSnapshot) => void;
        const bufferedEvents: LedgerBalancesEvent[] = [];
        const bufferedFetch = vi
            .fn<() => Promise<LedgerBalanceSnapshot>>()
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveSlow = resolve;
                    }),
            )
            .mockResolvedValue(snapshot("E", "12", "200"));
        const bufferedSync = createBalanceSync({
            fetchSnapshot: bufferedFetch,
            emit: (event) => bufferedEvents.push(event),
            onSnapshotError: vi.fn(),
            isConnected: () => true,
        });

        bufferedSync.connected();
        bufferedSync.update(trading("E", 11, "90", false));
        await vi.advanceTimersByTimeAsync(100);
        bufferedSync.update(trading("E", 12, "80", true));
        await vi.advanceTimersByTimeAsync(2_150);
        resolveSlow(snapshot("E", "10", "100"));
        await vi.advanceTimersByTimeAsync(INCOMPLETE_STEP_TIMEOUT_MS);
        expect(bufferedFetch).toHaveBeenCalledTimes(1);
        expect(bufferedEvents.map((e) => [e.kind, e.tradingSequence])).toEqual([
            ["snapshot", "10"],
            ["trading", "12"],
        ]);
    });

    it("tracks the newest buffered incomplete update and reloads when only non-advancing updates follow an expired one", async () => {
        // Case 1: seq 11 expired in buffer, but seq 12 (also incomplete) arrived more recently.
        let resolveChained!: (snap: LedgerBalanceSnapshot) => void;
        const chainedFetch = vi
            .fn<() => Promise<LedgerBalanceSnapshot>>()
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveChained = resolve;
                    }),
            )
            .mockResolvedValue(snapshot("E", "13", "200"));
        const chainedSync = createBalanceSync({
            fetchSnapshot: chainedFetch,
            emit: vi.fn(),
            onSnapshotError: vi.fn(),
            isConnected: () => true,
        });

        chainedSync.connected();
        chainedSync.update(trading("E", 11, "90", false));
        await vi.advanceTimersByTimeAsync(1_500);
        chainedSync.update(trading("E", 12, "85", false));
        await vi.advanceTimersByTimeAsync(750);
        resolveChained(snapshot("E", "10", "100"));
        await vi.advanceTimersByTimeAsync(0);
        // 750 ms elapsed since seq 12 arrived -> 1250 ms remaining.
        expect(chainedFetch).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1_249);
        expect(chainedFetch).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1);
        expect(chainedFetch).toHaveBeenCalledTimes(2);

        // Case 2: expired buffered incomplete update followed by funding, repeat, and dropped epoch.
        let resolveNoise!: (snap: LedgerBalanceSnapshot) => void;
        const noiseFetch = vi
            .fn<() => Promise<LedgerBalanceSnapshot>>()
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveNoise = resolve;
                    }),
            )
            .mockResolvedValue(snapshot("E", "12", "200"));
        const noiseSync = createBalanceSync({
            fetchSnapshot: noiseFetch,
            emit: vi.fn(),
            onSnapshotError: vi.fn(),
            isConnected: () => true,
        });

        noiseSync.update(trading("OLD", 1, "1"));
        noiseSync.connected();
        noiseSync.update(trading("E", 11, "90", false));
        await vi.advanceTimersByTimeAsync(1_500);
        noiseSync.update(funding("11", "6"));
        noiseSync.update(trading("E", 11, "90", false));
        noiseSync.update(trading("OLD", 2, "2"));
        await vi.advanceTimersByTimeAsync(750);
        resolveNoise(snapshot("E", "10", "100"));
        await vi.advanceTimersByTimeAsync(0);
        expect(noiseFetch).toHaveBeenCalledTimes(2);
    });
});

it("orders a completed step by nanoseconds across updates without losing ties", async () => {
    const { sync, events } = setup(snapshot("E", "10"));
    sync.connected();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const step = (seq: number, complete: boolean, ...times: string[]) =>
        sync.update({
            ...trading("E", seq, "1", complete),
            transfers: times.map((tsNs) => ({ tsNs })),
        } as LedgerBalanceUpdate);
    step(11, false, "1500", "1600");
    expect(events).toHaveLength(1);
    step(12, true, "999", "1500");
    expect(events.at(-1)?.transfers.map((t) => t.tsNs)).toEqual(["999", "1500", "1500", "1600"]);
    sync.dispose();
});
