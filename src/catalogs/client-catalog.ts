import { createReader } from "./readers.js";
import { buildCatalogSnapshot } from "./snapshot.js";
import type {
    CatalogSnapshot,
    CatalogState,
    ClientCatalog,
    CreatePolyesterCatalogOptions,
} from "./types.js";
import { CatalogNotReadyError } from "./types.js";
import { ConfigurationError } from "../shared/errors.js";
import { parseCatalogSnapshot } from "./snapshot-validation.js";

function isSameValue(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) return true;
    if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) {
        return false;
    }
    if (Array.isArray(a) || Array.isArray(b)) {
        if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) {
            if (!isSameValue(a[i], b[i])) return false;
        }
        return true;
    }
    const left = a as Record<string, unknown>;
    const right = b as Record<string, unknown>;
    const leftKeys = Object.keys(left).filter((key) => left[key] !== undefined);
    const rightKeys = Object.keys(right).filter((key) => right[key] !== undefined);
    if (leftKeys.length !== rightKeys.length) return false;
    for (const key of leftKeys) {
        if (
            !Object.prototype.hasOwnProperty.call(right, key) ||
            !isSameValue(left[key], right[key])
        ) {
            return false;
        }
    }
    return true;
}

function isSameSnapshot(a: CatalogSnapshot | undefined, b: CatalogSnapshot | undefined): boolean {
    if (a === b) return true;
    if (!a || !b) return false;
    if (a.version !== b.version || a.source !== b.source || a.tsMs !== b.tsMs) return false;
    return isSameValue(a.market, b.market) && isSameValue(a.zipper, b.zipper);
}

export function createPolyesterCatalog(options: CreatePolyesterCatalogOptions = {}): ClientCatalog {
    if (typeof options !== "object" || options === null || Array.isArray(options)) {
        throw new ConfigurationError("Catalog options must be an object.");
    }
    const cell = options.cell;
    let local: CatalogSnapshot | undefined = undefined;
    const getCurrent = (): CatalogSnapshot | undefined => {
        const current = cell ? cell.get() : local;
        return current === undefined ? undefined : parseCatalogSnapshot(current);
    };
    const setCurrent = (snapshot: CatalogSnapshot): void => {
        if (cell) cell.set(snapshot);
        else local = snapshot;
    };
    if (options.snapshot !== undefined && !getCurrent()) {
        setCurrent(parseCatalogSnapshot(options.snapshot));
    }

    const initial = getCurrent();
    let stateValue: CatalogState = initial
        ? { status: "fresh", source: initial.source }
        : { status: "empty" };
    /** What was served when the refresh behind a `stale` state began; that state ends once it is replaced. */
    let staleSnapshot: CatalogSnapshot | undefined;
    let refreshInFlight: Promise<CatalogSnapshot> | undefined;

    const reader = createReader(() => {
        const current = getCurrent();
        if (!current) throw new CatalogNotReadyError();
        return current;
    });

    /** The cell can be filled by another client, so what this one last recorded may be out of date. */
    function state(): CatalogState {
        if (stateValue.status === "refreshing") return stateValue;
        const current = getCurrent();
        if (stateValue.status === "stale" && isSameSnapshot(current, staleSnapshot)) {
            return stateValue;
        }
        staleSnapshot = undefined;
        if (!current) {
            if (stateValue.status !== "empty") stateValue = { status: "empty" };
        } else if (stateValue.status !== "fresh" || stateValue.source !== current.source) {
            stateValue = { status: "fresh", source: current.source };
        }
        return stateValue;
    }

    function setSnapshot(snapshot: CatalogSnapshot): void {
        const parsed = parseCatalogSnapshot(snapshot);
        setCurrent(parsed);
        staleSnapshot = undefined;
        stateValue = { status: "fresh", source: parsed.source };
    }

    function refresh(): Promise<CatalogSnapshot> {
        if (options.refresh === false || options.refresh === undefined) {
            const current = getCurrent();
            if (!current) return Promise.reject(new CatalogNotReadyError());
            return Promise.resolve(current);
        }
        if (refreshInFlight) return refreshInFlight;

        const previous = getCurrent();
        stateValue = { status: "refreshing", previousSource: previous?.source ?? "empty" };
        refreshInFlight = Promise.all([options.refresh.market(), options.refresh.zipper()])
            .then(([marketSeed, zipperSeed]) => {
                const snapshot = buildCatalogSnapshot({
                    market: marketSeed,
                    zipper: zipperSeed,
                    source: "api",
                    version: (getCurrent()?.version ?? 0) + 1,
                });
                setSnapshot(snapshot);
                return snapshot;
            })
            .catch((error) => {
                staleSnapshot = previous;
                stateValue = { status: "stale", source: previous?.source ?? "empty", error };
                throw error;
            })
            .finally(() => {
                refreshInFlight = undefined;
            });

        return refreshInFlight;
    }

    function ready(): Promise<CatalogSnapshot | null> {
        const current = getCurrent();
        if (current) return Promise.resolve(current);
        if (refreshInFlight) return refreshInFlight.catch(() => getCurrent() ?? null);
        return Promise.resolve(null);
    }

    function ensureReady(): Promise<CatalogSnapshot> {
        const current = getCurrent();
        if (current) return Promise.resolve(current);
        return refreshInFlight ?? refresh();
    }

    return {
        ...reader,
        state,
        ready,
        ensureReady,
        refresh,
        setSnapshot,
    };
}
