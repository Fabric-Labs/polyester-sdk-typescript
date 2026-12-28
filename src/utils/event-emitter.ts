type EventCallback<T = unknown> = (data: T) => void;
const ORIGINAL_CALLBACK = Symbol("EventEmitter.originalCallback");
type StoredEventCallback<T = unknown> = EventCallback<T> & {
    [ORIGINAL_CALLBACK]?: EventCallback<T>;
};

/**
 * Minimal typed event emitter used by SDK services to publish auth and lifecycle state changes.
 */
export class EventEmitter<TEvents extends { [K in keyof TEvents]: unknown }> {
    #listeners: Map<keyof TEvents, Set<StoredEventCallback>> = new Map();

    /**
     * Registers an event listener and returns an unsubscribe function.
     */
    on<K extends keyof TEvents>(event: K, callback: EventCallback<TEvents[K]>): () => void {
        if (!this.#listeners.has(event)) {
            this.#listeners.set(event, new Set());
        }
        this.#listeners.get(event)!.add(callback as EventCallback);

        return () => {
            this.#listeners.get(event)?.delete(callback as EventCallback);
        };
    }

    /**
     * Registers an event listener that runs at most once.
     */
    once<K extends keyof TEvents>(event: K, callback: EventCallback<TEvents[K]>): () => void {
        let unsubscribe = () => {};
        const wrapped: StoredEventCallback<TEvents[K]> = Object.assign(
            (data: TEvents[K]) => {
                unsubscribe();
                callback(data);
            },
            { [ORIGINAL_CALLBACK]: callback },
        );
        unsubscribe = this.on(event, wrapped);
        return unsubscribe;
    }

    /**
     * Emits an event to all registered listeners, isolating errors thrown synchronously by each listener.
     */
    emit<K extends keyof TEvents>(event: K, data: TEvents[K]): void {
        const callbacks = this.#listeners.get(event);
        if (callbacks) {
            const snapshot = Array.from(callbacks);
            for (const callback of snapshot) {
                // A nested emit or an earlier listener may have removed this one since the snapshot.
                if (!this.#listeners.get(event)?.has(callback)) continue;
                try {
                    callback(data);
                } catch {
                    // A consumer callback must not interrupt the SDK operation or other listeners.
                }
            }
        }
    }

    /**
     * Removes a previously registered event listener.
     */
    off<K extends keyof TEvents>(event: K, callback?: EventCallback<TEvents[K]>): void {
        if (callback) {
            const callbacks = this.#listeners.get(event);
            if (!callbacks) return;
            callbacks.delete(callback as StoredEventCallback);
            for (const registered of callbacks) {
                if (registered[ORIGINAL_CALLBACK] === (callback as EventCallback)) {
                    callbacks.delete(registered);
                }
            }
        } else {
            this.#listeners.delete(event);
        }
    }

    /**
     * Removes every registered event listener.
     */
    removeAllListeners(): void {
        this.#listeners.clear();
    }
}
