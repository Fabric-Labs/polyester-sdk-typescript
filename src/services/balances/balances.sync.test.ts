import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NetworkError, ServiceUnavailableError, ValidationError } from "../../shared/errors.js";
import type { LedgerBalanceSnapshot, LedgerBalanceUpdate } from "./balances.schemas.js";
import {
    INCOMPLETE_STEP_TIMEOUT_MS,
    MAX_BUFFERED_UPDATES,
    MAX_SNAPSHOT_RETRIES,
    SNAPSHOT_RETRY_BASE_MS,
    UNKNOWN_EPOCH_TIMEOUT_MS,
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

    describe("when snapshots answer from behind the stream", () => {
        // With `random: () => 0` the waits are 500 ms, 1 s, 2 s, 4 s and so on.
        const lowJitter = { random: () => 0 };
        const positions = (events: LedgerBalancesEvent[]) =>
            events.map((e) => `${e.kind} ${e.tradingEpoch}:${e.tradingSequence}`);

        it("backs off instead of refetching every round trip, and catches up from the kept updates", async () => {
            const roundTripMs = 60;
            const lagMs = 2_000;
            const everyMs = 50;
            const start = Date.now();
            // 100 steps were published before the subscription, then one every 50 ms.
            const published = () => 100 + Math.floor((Date.now() - start) / everyMs);
            const events: LedgerBalancesEvent[] = [];
            const fetchSnapshot = vi.fn(async () => {
                await new Promise((resolve) => setTimeout(resolve, roundTripMs));
                return snapshot("E", String(published() - lagMs / everyMs));
            });
            const sync = createBalanceSync({
                fetchSnapshot,
                emit: (event) => events.push(event),
                onSnapshotError: vi.fn(),
                isConnected: () => true,
                random: () => 0.5,
            });

            sync.connected();
            for (let i = 0; i < 240; i++) {
                await vi.advanceTimersByTimeAsync(everyMs);
                sync.update(trading("E", published(), String(published())));
            }

            // At once twice, then after 750 ms and 1.5 s; the last one reaches the kept updates.
            expect(fetchSnapshot).toHaveBeenCalledTimes(4);
            expect(events.at(-1)?.tradingSequence).toBe(String(published()));
            const steps = events.filter((e) => e.kind === "trading").map((e) => e.tradingSequence);
            expect(new Set(steps).size).toBe(steps.length);
            sync.dispose();
        });

        it("reloads at once for the first gap and again after recovering from one", async () => {
            const { sync, events, fetchSnapshot } = setup(
                [
                    snapshot("E", "0"),
                    snapshot("E", "0"), // still behind the gap
                    snapshot("E", "2"),
                    snapshot("E", "5"), // behind the second gap
                    snapshot("E", "6"),
                ],
                lowJitter,
            );
            sync.connected();
            await vi.advanceTimersByTimeAsync(0);
            sync.update(trading("E", 3, "3"));
            await vi.advanceTimersByTimeAsync(0);
            expect(fetchSnapshot).toHaveBeenCalledTimes(2);

            sync.update(trading("E", 4, "4"));
            await vi.advanceTimersByTimeAsync(499);
            expect(fetchSnapshot).toHaveBeenCalledTimes(2);
            await vi.advanceTimersByTimeAsync(1);
            expect(positions(events).slice(-3)).toEqual([
                "snapshot E:2",
                "trading E:3",
                "trading E:4",
            ]);

            sync.update(trading("E", 5, "5"));
            sync.update(trading("E", 7, "7"));
            await vi.advanceTimersByTimeAsync(0);
            expect(fetchSnapshot).toHaveBeenCalledTimes(4);
            await vi.advanceTimersByTimeAsync(499);
            expect(fetchSnapshot).toHaveBeenCalledTimes(4);
            await vi.advanceTimersByTimeAsync(1);
            expect(positions(events).slice(-2)).toEqual(["snapshot E:6", "trading E:7"]);
        });

        it("keeps backing off when the updates before a gap apply again and again", async () => {
            const { sync, events, fetchSnapshot } = setup([snapshot("E", "0")], lowJitter);
            sync.connected();
            for (const seq of [1, 2, 4]) sync.update(trading("E", seq, String(seq)));
            await vi.advanceTimersByTimeAsync(400);
            expect(fetchSnapshot).toHaveBeenCalledTimes(2);
            await vi.advanceTimersByTimeAsync(59_600);
            // After 0.5, 1, 2, 4, 8, 15 and 15 seconds.
            expect(fetchSnapshot).toHaveBeenCalledTimes(9);
            // Each step, and so its transfers, is emitted once.
            expect(positions(events).filter((p) => p.startsWith("trading"))).toEqual([
                "trading E:1",
                "trading E:2",
            ]);
            sync.dispose();
        });

        it("cancels the wait on disconnect and dispose, and reconnects at once with a fresh backoff", async () => {
            const { sync, events, fetchSnapshot } = setup([snapshot("E", "0")], lowJitter);
            sync.connected();
            sync.update(trading("E", 5, "5"));
            await vi.advanceTimersByTimeAsync(2_000);
            expect(fetchSnapshot).toHaveBeenCalledTimes(4);

            sync.disconnected();
            await vi.advanceTimersByTimeAsync(60_000);
            expect(fetchSnapshot).toHaveBeenCalledTimes(4);

            // The kept updates went with the connection, so nothing is left to reload for.
            sync.connected();
            expect(fetchSnapshot).toHaveBeenCalledTimes(5);
            await vi.advanceTimersByTimeAsync(60_000);
            expect(fetchSnapshot).toHaveBeenCalledTimes(5);

            sync.update(trading("E", 5, "5"));
            await vi.advanceTimersByTimeAsync(499);
            expect(fetchSnapshot).toHaveBeenCalledTimes(6);
            await vi.advanceTimersByTimeAsync(1);
            expect(fetchSnapshot).toHaveBeenCalledTimes(7);

            sync.dispose();
            const emitted = events.length;
            await vi.advanceTimersByTimeAsync(60_000);
            expect(fetchSnapshot).toHaveBeenCalledTimes(7);
            expect(events).toHaveLength(emitted);
        });

        it("keeps the updates when a reload for a gap fails and is retried", async () => {
            const { sync, events } = setup(
                [snapshot("E", "0"), new ServiceUnavailableError("busy"), snapshot("E", "2")],
                lowJitter,
            );
            sync.connected();
            await vi.advanceTimersByTimeAsync(0);
            sync.update(trading("E", 3, "3"));
            await vi.advanceTimersByTimeAsync(SNAPSHOT_RETRY_BASE_MS / 2);
            expect(positions(events)).toEqual(["snapshot E:0", "snapshot E:2", "trading E:3"]);
        });

        it("shows Funding during a wait and keeps it over an older snapshot", async () => {
            const { sync, events } = setup([snapshot("E", "0")], lowJitter);
            sync.connected();
            sync.update(trading("E", 5, "5"));
            await vi.advanceTimersByTimeAsync(100);
            sync.update(funding("11", "6"));
            expect(events.at(-1)).toMatchObject({ kind: "funding", balances: [{ funding: "6" }] });

            // Two more snapshots answer funding revision 10.
            await vi.advanceTimersByTimeAsync(1_900);
            expect(events.filter((e) => e.kind === "snapshot")).toHaveLength(4);
            expect(events.filter((e) => e.kind === "funding")).toHaveLength(1);
            expect(events.at(-1)).toMatchObject({ kind: "snapshot", balances: [{ funding: "6" }] });
            sync.dispose();
        });

        it.each([
            ["a new epoch", trading("F", 1, "2"), snapshot("F", "1", "2")],
            ["a sequence gap", trading("E", 3, "2"), snapshot("E", "3", "2")],
        ])(
            "never rolls Funding back or repeats it when it arrives while %s reloads",
            async (_trigger, update, reloaded) => {
                let resolveReload!: (snap: LedgerBalanceSnapshot) => void;
                const events: LedgerBalancesEvent[] = [];
                const sync = createBalanceSync({
                    fetchSnapshot: vi
                        .fn<() => Promise<LedgerBalanceSnapshot>>()
                        .mockResolvedValueOnce(snapshot("E", "1"))
                        .mockReturnValueOnce(new Promise((resolve) => (resolveReload = resolve))),
                    emit: (event) => events.push(event),
                    onSnapshotError: vi.fn(),
                    isConnected: () => true,
                });
                sync.connected();
                await vi.advanceTimersByTimeAsync(0);
                sync.update(update);
                sync.update(funding("11", "6"));
                // Answered before the Funding update: its Trading is newer, its Funding older.
                resolveReload(reloaded);
                await vi.advanceTimersByTimeAsync(0);

                expect(
                    events.map(({ kind, balances: [b] }) => [
                        kind,
                        b?.trading,
                        b?.funding,
                        b?.fundingRevision,
                    ]),
                ).toEqual([
                    ["snapshot", "1", "5", "10"],
                    ["funding", "1", "6", "11"],
                    ["snapshot", "2", "6", "11"],
                ]);

                // A newer Funding balance still follows, and only once.
                sync.update(funding("12", "7"));
                sync.update(funding("12", "7"));
                expect(events).toHaveLength(4);
                expect(events.at(-1)).toMatchObject({
                    kind: "funding",
                    balances: [{ funding: "7" }],
                });
                sync.dispose();
            },
        );

        it("takes a snapshot's Funding when it is newer than the one shown", async () => {
            const newer = snapshot("E", "3", "2");
            Object.assign(newer.balances[0]!, { funding: "8", fundingRevision: "12" });
            const { sync, events } = setup([snapshot("E", "1"), newer], lowJitter);
            sync.connected();
            await vi.advanceTimersByTimeAsync(0);
            sync.update(funding("11", "6"));
            sync.update(trading("E", 3, "2"));
            await vi.advanceTimersByTimeAsync(0);
            expect(events.at(-1)).toMatchObject({
                kind: "snapshot",
                balances: [{ funding: "8", fundingRevision: "12" }],
            });
            sync.dispose();
        });

        it("follows a new epoch that snapshots do not answer yet", async () => {
            const { sync, events, fetchSnapshot } = setup(
                [snapshot("E", "5"), snapshot("E", "5"), snapshot("E", "5"), snapshot("F", "1")],
                lowJitter,
            );
            sync.connected();
            await vi.advanceTimersByTimeAsync(0);
            sync.update(trading("F", 1, "f1"));
            await vi.advanceTimersByTimeAsync(100);
            sync.update(trading("F", 2, "f2"));
            await vi.advanceTimersByTimeAsync(1_400);
            expect(fetchSnapshot).toHaveBeenCalledTimes(4);
            expect(positions(events).slice(-2)).toEqual(["snapshot F:1", "trading F:2"]);

            // E was held before F, so it is dropped as usual.
            sync.update(trading("E", 6, "late"));
            sync.update(trading("F", 3, "f3"));
            await vi.advanceTimersByTimeAsync(60_000);
            expect(fetchSnapshot).toHaveBeenCalledTimes(4);
            expect(positions(events).at(-1)).toBe("trading F:3");
        });

        it("returns to the newer epoch after a snapshot answers a dropped one", async () => {
            const { sync, events } = setup(
                [
                    snapshot("E", "5"),
                    snapshot("F", "1"),
                    snapshot("E", "5"), // behind the move to F
                    snapshot("F", "3"),
                ],
                lowJitter,
            );
            sync.connected();
            await vi.advanceTimersByTimeAsync(0);
            sync.update(trading("F", 1, "f1"));
            await vi.advanceTimersByTimeAsync(0);
            sync.update(trading("F", 4, "gap"));
            await vi.advanceTimersByTimeAsync(500);
            expect(positions(events).slice(-3)).toEqual([
                "snapshot E:5",
                "snapshot F:3",
                "trading F:4",
            ]);
        });

        it("keeps the newest epoch when a snapshot answers one in between", async () => {
            const { sync, events } = setup(
                [
                    snapshot("E", "5"),
                    snapshot("E", "5"),
                    snapshot("F", "1"), // behind the move to G
                    snapshot("G", "1"),
                ],
                lowJitter,
            );
            sync.connected();
            await vi.advanceTimersByTimeAsync(0);
            sync.update(trading("F", 1, "f1"));
            await vi.advanceTimersByTimeAsync(0);
            sync.update(trading("G", 1, "g1"));
            sync.update(trading("G", 2, "g2"));
            await vi.advanceTimersByTimeAsync(1_500);
            expect(positions(events).slice(-3)).toEqual([
                "snapshot F:1",
                "snapshot G:1",
                "trading G:2",
            ]);
        });

        it("lets an earlier epoch's late update go once snapshots have had time to answer it", async () => {
            const { sync, events, fetchSnapshot } = setup([snapshot("E", "5")], lowJitter);
            sync.connected();
            await vi.advanceTimersByTimeAsync(0);
            sync.update(trading("D", 9, "late"));
            await vi.advanceTimersByTimeAsync(100);
            sync.update(trading("E", 6, "6"));
            // At 0, 0.5, 1.5, 3.5 and 7.5 seconds.
            await vi.advanceTimersByTimeAsync(UNKNOWN_EPOCH_TIMEOUT_MS + 2_400);
            expect(fetchSnapshot).toHaveBeenCalledTimes(6);
            expect(positions(events).at(-1)).toBe("trading E:6");
            await vi.advanceTimersByTimeAsync(60_000);
            expect(fetchSnapshot).toHaveBeenCalledTimes(6);
        });

        it("reloads once for a stalled incomplete step", async () => {
            const { sync, fetchSnapshot } = setup([snapshot("E", "0")], lowJitter);
            sync.connected();
            await vi.advanceTimersByTimeAsync(0);
            sync.update(trading("E", 1, "half", false));
            await vi.advanceTimersByTimeAsync(60_000);
            expect(fetchSnapshot).toHaveBeenCalledTimes(2);

            // The same when the step expired in the buffer, during a wait for a gap.
            const kept = setup(
                [snapshot("E", "0"), snapshot("E", "0"), snapshot("E", "0"), snapshot("E", "2")],
                { random: () => 0.99 },
            );
            kept.sync.connected();
            await vi.advanceTimersByTimeAsync(0);
            kept.sync.update(trading("E", 3, "half", false));
            await vi.advanceTimersByTimeAsync(60_000);
            expect(kept.fetchSnapshot).toHaveBeenCalledTimes(5);
        });

        it("keeps only the newest updates once the buffer is full", async () => {
            const { sync, events } = setup(
                [snapshot("E", "0"), snapshot("E", "0"), snapshot("E", "9"), snapshot("E", "10")],
                lowJitter,
            );
            sync.connected();
            await vi.advanceTimersByTimeAsync(0);
            const last = MAX_BUFFERED_UPDATES + 10;
            for (let seq = 2; seq <= last; seq++) sync.update(trading("E", seq, String(seq)));
            // Updates 11 on are left: the snapshot at 9 is behind them, the one at 10 reaches them.
            await vi.advanceTimersByTimeAsync(500);
            expect(positions(events).at(-1)).toBe("snapshot E:9");
            await vi.advanceTimersByTimeAsync(1_000);
            expect(positions(events).at(-1)).toBe(`trading E:${last}`);
        });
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
