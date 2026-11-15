// biome-ignore-all lint/suspicious/noExplicitAny: tests read loosely typed store snapshots and drive emit with arbitrary payloads on purpose

import assert from "node:assert/strict";
import { test } from "node:test";
import { createFetchStore, createFetchStreamStore } from "../src/fetch-store.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("basic flow", async () => {
	const s = createFetchStore(async () => ({ foo: "baz" }), { foo: "bar" });
	// clog(s.get());

	assert.deepEqual(s.get().data?.foo, "bar");
	assert.deepEqual(s.get().lastFetchError, null);
	assert.deepEqual(s.get().lastFetchStart, null);
	assert.deepEqual(s.get().successCounter, 0);

	await s.fetch();

	// clog(s.get());
	assert.deepEqual(s.get().data?.foo, "baz");
	assert.deepEqual(s.get().lastFetchError, null);
	assert(s.get().lastFetchStart);
	assert.deepEqual(s.get().successCounter, 1);

	// unsub();
});

test("error handling works", async () => {
	let i = 0;
	let e = 0;
	const s = createFetchStore<{ foo: string } | boolean>(
		async () => {
			if (!i++) throw new Error();
			return true;
		},
		{ foo: "bar" },
	);

	const unsub = s.subscribe(({ lastFetchError }) => {
		if (lastFetchError) e++;
	});

	await s.fetch();

	assert(s.get().lastFetchError);
	assert(s.get().lastFetchStart);
	assert.deepEqual(s.get().successCounter, 0);

	await s.fetch();

	assert.deepEqual(s.get().lastFetchError, null);
	assert(s.get().lastFetchStart);
	assert.deepEqual(s.get().successCounter, 1);

	assert.deepEqual(e, 1);

	unsub();
});

test("reset error test", async () => {
	const s = createFetchStore(async () => {
		throw new Error();
	});
	await s.fetch();
	assert(s.get().lastFetchError);
	s.resetError();
	assert.deepEqual(s.get().lastFetchError, null);
});

test("subscribe", async () => {
	let counter = 0;
	let result = 0;
	let isFetchingCounter = 0;

	const s = createFetchStore<{ counter: number }>(async () => ({
		counter: ++counter,
	}));

	const unsub = s.subscribe((v) => {
		result = v.data?.counter ?? 0;
		isFetchingCounter += Number(v.isFetching);
	});

	await s.fetch();
	await s.fetch();
	await s.fetch();

	//
	assert.deepEqual(result, 3);
	assert(isFetchingCounter >= 3);

	unsub();
});

test("subscribe & fetch silent", async () => {
	let counter = 0;
	let result = 0;
	let isFetchingCounter = 0;

	const s = createFetchStore<{ counter: number }>(async () => ({
		counter: ++counter,
	}));

	const unsub = s.subscribe((v) => {
		result = v.data?.counter ?? 0;
		isFetchingCounter += Number(v.isFetching);
	});

	await s.fetchSilent();
	await s.fetchSilent();
	await s.fetchSilent();

	//
	assert.deepEqual(result, 3);
	assert.deepEqual(isFetchingCounter, 0);

	unsub();
});

test("create data factory", async () => {
	let counter = 0;
	let result = 0;

	const s = createFetchStore<{ counter: number }>(
		async () => ({ counter: ++counter }),
		{ counter },
		{ dataFactory: (data, _old) => ({ counter: data.counter * 1000 }) },
	);

	const unsub = s.subscribe((v) => {
		result = v.data?.counter ?? 0;
	});

	await s.fetch();
	await s.fetch();
	await s.fetch();

	assert.deepEqual(result, 3000);
	assert.deepEqual(s.get().successCounter, 3);

	unsub();
});

test("fetch once works", async () => {
	let counter = 0;
	let result = 0;

	const s = createFetchStore<{ counter: number }>(async () => ({
		counter: ++counter,
	}));

	const unsub = s.subscribe((v) => (result = v.data?.counter ?? 0));

	await s.fetchOnce([null], 2);
	await s.fetchOnce([null], 2); // ignored
	await sleep(5);
	await s.fetchOnce([null], 2);
	await s.fetchOnce([null], 2); // ignored

	assert.deepEqual(result, 2);
	assert.deepEqual(counter, 2);
	assert.deepEqual(s.get().successCounter, 2);

	await sleep(10);

	// now hack the internal timer, so it thinks it just fetched
	s.touch();

	// these must be no-op
	await s.fetchOnce([null], 5);
	await s.fetchOnce([null], 5);
	await s.fetchOnce([null], 5);

	// these stay unchanged
	assert.deepEqual(result, 2);
	assert.deepEqual(counter, 2);

	// only successCounter is increased (the touch increases it)
	assert.deepEqual(s.get().successCounter, 3);

	// now again, slightly different
	await sleep(6); // reset
	s.getInternalDataStore().set({ counter: 123 });
	assert.deepEqual(s.get().data?.counter, 123);

	// now fetchingOnce will resume the counter (the 123 is trashed)
	await s.fetchOnce([null], 5);
	assert.deepEqual(s.get().data?.counter, 3);

	// but not if we do the same with touch...
	await sleep(6); // reset
	s.touch({ counter: 123 }); // by touching the internal clock we trick the fetchOnce below
	await s.fetchOnce([null], 5);
	assert.deepEqual(s.get().data?.counter, 123); // THIS IS THE THING: counter IS NOT 3 as above

	unsub();
});

test("internal data store hackings", async () => {
	const s = createFetchStore<any>(async () => ({ foo: "bar" }));
	await s.fetch();
	assert.deepEqual(s.get().data.foo, "bar");
	s.getInternalDataStore().set({ hey: "ho" });
	assert.deepEqual(s.get().data.hey, "ho");

	// reset test
	s.reset();
	assert.deepEqual(s.get().data, null);
	assert.deepEqual(s.get().successCounter, 0);
});

test("fetchRecursive basic flow works", async () => {
	let _counter = 0;
	const s = createFetchStore(async () => ++_counter);

	// Count one entry per actual fetch (silent fetches now bump successCounter,
	// so we dedupe subscriber fires via the counter rather than raw notifications).
	const _log: any[] = [];
	let _lastSuccess = 0;
	const unsub = s.subscribe((o) => {
		if (o.data && o.successCounter !== _lastSuccess) {
			_lastSuccess = o.successCounter;
			_log.push(o);
		}
	});

	const stop = s.fetchRecursive([], 50);

	await sleep(130);
	stop();
	unsub();
	// clog(_log);

	// first poll | second poll | third poll
	//      sleep      |  sleep      |  stop
	assert(_log.length >= 2 && _log.length <= 4, `expected 2-4 logs, got ${_log.length}`);
});

test("fetchRecursive immediate stop", async () => {
	let _counter = 0;
	const s = createFetchStore(async () => ++_counter);

	const _log: any[] = [];
	const unsub = s.subscribe((o) => o.data && _log.push(o));

	const stop = s.fetchRecursive([], 100);

	stop();
	unsub();

	// clog(_log);
	assert.deepEqual(_log.length, 0);
});

test("fetchStream", async () => {
	let _aborted = false;
	let _counter = 0;
	const s = createFetchStreamStore((emit, _fetchArgs) => {
		let _times = 3;
		(async () => {
			while (--_times) {
				if (_aborted) break;
				await sleep(50);
				if (_aborted) break;
				emit("data", ++_counter);
			}
			emit("end");
		})();

		return () => (_aborted = true);
	});

	const _log: any[] = [];
	const unsub = s.subscribe((o) => _log.push(o));

	const stop = s.fetchStream();

	await sleep(120);

	// clog(_log);
	stop();
	unsub();

	assert(_aborted);

	// 1 initial, 1 meta stream start, 2 data emits, 1 meta stream end
	assert.deepEqual(_log.length, 5);

	//
	assert(_log.at(-1).lastFetchEnd - _log.at(-1).lastFetchStart >= 100); // 2 * 50
});

test("fetchStream recursive", async () => {
	let _aborted = false;
	let _counter = 0;

	const s = createFetchStreamStore((emit, _fetchArgs) => {
		let _times = 3;
		(async () => {
			while (--_times) {
				await sleep(10);
				if (_aborted) break;
				emit("data", ++_counter);
				// clog(_counter);
			}
			emit("end");
			// clog('end', Date.now());
		})();
		return () => (_aborted = true);
	});

	const _log: Record<string, number[]> = {};
	const unsub = s.subscribe((o) => {
		// clog(o);
		if (o.isFetching && o.lastFetchStart && o.data) {
			const id = o.lastFetchStart.valueOf();
			_log[id] ??= [];
			_log[id].push(o.data as number);
		}
	});

	const stop = s.fetchStream([], 10);

	// set some more than 3 x 2 x 10
	await sleep(200);
	// clog(_slept);

	stop();
	unsub();
	// clog(_log);

	const startTimestamps = Object.keys(_log).sort();
	assert(startTimestamps.length > 3);

	// check first 3
	assert.deepEqual(_log[startTimestamps[0]!]?.join(), "1,2");
	// here, the first "2" is a consequence of derivation from two stores ("meta" and "data")
	// where if meta is updated the derived value is still triggered
	assert.deepEqual(_log[startTimestamps[1]!]?.join(), "2,3,4");
	assert.deepEqual(_log[startTimestamps[2]!]?.join(), "4,5,6");
	// ...
});

test("dedupeInflight returns same promise for concurrent calls", async () => {
	let fetchCount = 0;
	const s = createFetchStore(
		async () => {
			fetchCount++;
			await sleep(50);
			return { value: fetchCount };
		},
		null,
		{ dedupeInflight: true },
	);

	// Start multiple fetches concurrently
	const p1 = s.fetch();
	const p2 = s.fetch();
	const p3 = s.fetch();

	// All promises should be the same instance
	assert(p1 === p2, "p1 and p2 should be the same promise");
	assert(p2 === p3, "p2 and p3 should be the same promise");

	await Promise.all([p1, p2, p3]);

	// Only one actual fetch should have occurred
	assert.deepEqual(fetchCount, 1);
	assert.deepEqual(s.get().successCounter, 1);
});

test("dedupeInflight allows new fetch after previous completes", async () => {
	let fetchCount = 0;
	const s = createFetchStore(
		async () => {
			fetchCount++;
			await sleep(10);
			return { value: fetchCount };
		},
		null,
		{ dedupeInflight: true },
	);

	await s.fetch();
	assert.deepEqual(fetchCount, 1);

	await s.fetch();
	assert.deepEqual(fetchCount, 2);

	assert.deepEqual(s.get().successCounter, 2);
});

test("dedupeInflight works for fetchSilent", async () => {
	let fetchCount = 0;
	const s = createFetchStore(
		async () => {
			fetchCount++;
			await sleep(50);
			return { value: fetchCount };
		},
		null,
		{ dedupeInflight: true },
	);

	const p1 = s.fetchSilent();
	const p2 = s.fetchSilent();

	assert(p1 === p2, "silent promises should be deduplicated");

	await Promise.all([p1, p2]);
	assert.deepEqual(fetchCount, 1);
});

test("abortable passes signal to worker", async () => {
	let receivedSignal: AbortSignal | null = null;

	const s = createFetchStore(
		async (...args: unknown[]) => {
			receivedSignal = args[0] as AbortSignal;
			await sleep(10);
			return { done: true };
		},
		null,
		{ abortable: true },
	);

	await s.fetch();

	assert(receivedSignal !== null, "signal should be passed to worker");
	assert(
		(receivedSignal as AbortSignal) instanceof AbortSignal,
		"should be an AbortSignal",
	);
});

test("abortable aborts previous request on new fetch", async () => {
	const signals: AbortSignal[] = [];

	const s = createFetchStore(
		async (...args: unknown[]) => {
			const signal = args[0] as AbortSignal;
			signals.push(signal);
			await sleep(100);
			return { done: true };
		},
		null,
		{ abortable: true },
	);

	// Start first fetch (will be aborted)
	const p1 = s.fetch();

	// Wait a bit, then start second fetch (aborts first)
	await sleep(20);
	const p2 = s.fetch();

	// Wait for both to settle
	await Promise.allSettled([p1, p2]);

	// First signal should be aborted
	assert(signals[0]?.aborted, "first request should be aborted");
	// Second should complete (not aborted)
	assert.deepEqual(signals[1]?.aborted, false);
});

test("manual abort() cancels in-flight request", async () => {
	let signalRef: AbortSignal | null = null;

	const s = createFetchStore(
		async (...args: unknown[]) => {
			signalRef = args[0] as AbortSignal;
			await sleep(100);
			return { done: true };
		},
		null,
		{ abortable: true },
	);

	const fetchPromise = s.fetch();

	await sleep(10);
	s.abort();

	await fetchPromise;

	assert(signalRef !== null, "signal should be set");
	assert(
		(signalRef as AbortSignal).aborted,
		"signal should be aborted after manual abort()",
	);
});

test("aborted request does not update lastFetchError", async () => {
	const s = createFetchStore(
		async (...args: unknown[]) => {
			const signal = args[0] as AbortSignal;
			await sleep(100);
			signal.throwIfAborted();
			return { done: true };
		},
		null,
		{ abortable: true },
	);

	const p1 = s.fetch();
	await sleep(10);
	s.abort();

	await p1;

	// Abort errors should not be stored
	assert.deepEqual(s.get().lastFetchError, null);
});

test("reset clears inflight promises and aborts", async () => {
	let signalRef: AbortSignal | null = null;

	const s = createFetchStore(
		async (...args: unknown[]) => {
			signalRef = args[0] as AbortSignal;
			await sleep(100);
			return { done: true };
		},
		null,
		{ abortable: true, dedupeInflight: true },
	);

	s.fetch();
	await sleep(10);

	s.reset();

	assert(signalRef !== null, "signal should be set");
	assert((signalRef as AbortSignal).aborted, "reset should abort in-flight request");
	assert.deepEqual(s.get().data, null);
	assert.deepEqual(s.get().successCounter, 0);
});

// ---- A1: aborted fetch must reset isFetching ----

test("A1: manual abort clears isFetching", async () => {
	const s = createFetchStore(
		async (...args: unknown[]) => {
			const signal = args[0] as AbortSignal;
			await sleep(100);
			signal.throwIfAborted();
			return { done: true };
		},
		null,
		{ abortable: true },
	);

	const p = s.fetch();
	await sleep(10);
	assert(s.get().isFetching, "isFetching should be true mid-flight");

	s.abort();
	await p;

	assert.deepEqual(s.get().isFetching, false, "isFetching must be cleared after abort");
	assert.deepEqual(s.get().lastFetchError, null, "abort should not set lastFetchError");
	assert(s.get().lastFetchEnd !== null, "lastFetchEnd must be set after abort");
});

// ---- A2: fetchSilent updates timestamps + successCounter so fetchOnceSilent caches ----

test("A2: fetchSilent advances lastFetchStart and successCounter", async () => {
	let calls = 0;
	const s = createFetchStore(async () => {
		calls++;
		return { v: calls };
	});

	await s.fetchSilent();

	assert(s.get().lastFetchStart !== null, "silent fetch sets lastFetchStart");
	assert(s.get().lastFetchEnd !== null, "silent fetch sets lastFetchEnd");
	assert.deepEqual(s.get().successCounter, 1, "silent fetch bumps successCounter");
	// isFetching must remain false — the whole point of "silent"
	assert.deepEqual(s.get().isFetching, false);
});

test("A2: fetchOnceSilent caches within threshold", async () => {
	let calls = 0;
	const s = createFetchStore(async () => ({ v: ++calls }));

	await s.fetchOnceSilent([], 300_000);
	await s.fetchOnceSilent([], 300_000);
	await s.fetchOnceSilent([], 300_000);

	assert.deepEqual(calls, 1, "threshold must prevent re-fetch");
	assert.deepEqual(s.get().successCounter, 1);
});

test("A2: fetchOnceSilent refetches after threshold expires", async () => {
	let calls = 0;
	const s = createFetchStore(async () => ({ v: ++calls }));

	await s.fetchOnceSilent([], 2);
	await sleep(5);
	await s.fetchOnceSilent([], 2);

	assert.deepEqual(calls, 2);
});

// ---- A3: FetchStreamStore.reset must stop the running stream ----

test("A3: stream reset stops the worker", async () => {
	let _stopped = false;
	const s = createFetchStreamStore((emit) => {
		(async () => {
			// never emits "end"
			while (!_stopped) {
				await sleep(20);
				if (!_stopped) emit("data", Math.random());
			}
		})();
		return () => {
			_stopped = true;
		};
	});

	s.fetchStream();
	await sleep(50);

	assert(!_stopped, "stream should still be running");

	s.reset();

	assert(_stopped, "reset() must invoke the worker cleanup function");
	assert.deepEqual(s.get().data, null);
	assert.deepEqual(s.get().isFetching, false);
});

// ---- A4: emit("end") must not wipe a prior error ----

test("A4: error then end preserves lastFetchError", async () => {
	const s = createFetchStreamStore((emit) => {
		(async () => {
			await sleep(5);
			emit("error", new Error("boom"));
			emit("end");
		})();
		return () => {};
	});

	const stop = s.fetchStream();
	await sleep(30);
	stop();

	assert(s.get().lastFetchError, "lastFetchError must survive a following end event");
	assert.deepEqual(s.get().lastFetchError?.message, "boom");
	assert.deepEqual(s.get().isFetching, false);
});

// ---- A5: stream worker that throws synchronously must not leave isFetching stuck ----

test("A5: synchronous worker throw resets isFetching", () => {
	const s = createFetchStreamStore(() => {
		throw new Error("sync fail");
	});

	s.fetchStream();

	assert.deepEqual(s.get().isFetching, false, "sync throw must reset isFetching");
	assert(s.get().lastFetchError, "sync throw must be captured as error");
	assert.deepEqual(s.get().lastFetchError?.message, "sync fail");
});

// ---- A8: stopping a running stream must close the run (isFetching false, lastFetchEnd) ----
// (github issue #1 — emits after cancel are ignored, so "end" can never arrive on its own)

test("A8: stop() closes the run when cleanup emits end", async () => {
	const s = createFetchStreamStore<number>((emit) => {
		const t = setInterval(() => emit("data", 1), 10);
		return () => {
			clearInterval(t);
			emit("end");
		};
	});

	const stop = s.fetchStream([]);
	await sleep(25);
	assert.deepEqual(s.get().isFetching, true);

	stop();

	assert.deepEqual(s.get().data, 1);
	assert.deepEqual(s.get().isFetching, false, "stop() must clear isFetching");
	assert(s.get().lastFetchEnd instanceof Date, "stop() must set lastFetchEnd");
});

test("A8: stop() closes the run when the worker ends asynchronously", async () => {
	const s = createFetchStreamStore<number>((emit) => {
		let stopped = false;
		(async () => {
			while (!stopped) {
				await sleep(5);
				if (!stopped) emit("data", 1);
			}
			emit("end"); // arrives after cancel -> ignored
		})();
		return () => {
			stopped = true;
		};
	});

	const stop = s.fetchStream();
	await sleep(20);
	stop();

	assert.deepEqual(s.get().isFetching, false);
	const end = s.get().lastFetchEnd;
	assert(end instanceof Date);

	await sleep(20);
	assert.deepEqual(s.get().lastFetchEnd, end, "late end must not touch meta");
});

test("A8: stop() closes the run when cleanup emits nothing, keeps error", () => {
	let emitRef: ((name: any, data?: any) => void) | null = null;
	const s = createFetchStreamStore<number>((emit) => {
		emitRef = emit;
		return () => {};
	});

	const stop = s.fetchStream();
	emitRef!("error", new Error("boom"));
	stop();

	assert.deepEqual(s.get().isFetching, false);
	assert(s.get().lastFetchEnd instanceof Date);
	assert.deepEqual(
		s.get().lastFetchError?.message,
		"boom",
		"stop() must not clear errors",
	);
});

test("A8: stop() while idle between recursive runs leaves meta untouched", async () => {
	const s = createFetchStreamStore<number>((emit) => {
		emit("data", 1);
		emit("end");
	});

	const stop = s.fetchStream([], 1_000);
	assert.deepEqual(s.get().isFetching, false);
	const end = s.get().lastFetchEnd;
	assert(end instanceof Date);

	let notified = 0;
	const unsub = s.subscribe(() => notified++);
	notified = 0; // ignore the immediate call on subscribe

	await sleep(5);
	stop();
	unsub();

	assert.deepEqual(notified, 0, "nothing to close, so no notification");
	assert.deepEqual(s.get().lastFetchEnd, end);
});

test("A8: restarting fetchStream does not flicker isFetching to false", () => {
	const s = createFetchStreamStore<number>(() => () => {});
	s.fetchStream();

	const seen: boolean[] = [];
	const unsub = s.subscribe((v) => seen.push(v.isFetching));
	s.fetchStream(); // supersedes the running stream
	unsub();

	assert(!seen.includes(false), `unexpected isFetching sequence: ${seen.join()}`);
	assert.deepEqual(s.get().isFetching, true);
	assert.deepEqual(s.get().lastFetchEnd, null);
});

// ---- A6: reset during a non-abortable in-flight fetch must not be overwritten ----

test("A6: reset wins over a late non-abortable response", async () => {
	const s = createFetchStore(async () => {
		await sleep(50);
		return { v: 42 };
	});

	const p = s.fetch();
	await sleep(10);
	s.reset();

	await p;

	assert.deepEqual(
		s.get().data,
		null,
		"reset state must not be overwritten by late response",
	);
	assert.deepEqual(s.get().successCounter, 0);
	assert.deepEqual(s.get().isFetching, false);
});

// ---- A7: fetchOnce must join an in-flight request instead of returning stale data ----

test("A7: fetchOnce joins in-flight fetch", async () => {
	let calls = 0;
	const s = createFetchStore(async () => {
		calls++;
		await sleep(50);
		return { v: calls };
	});

	const p1 = s.fetch();
	await sleep(5);
	// At this point isFetching=true and data is still null.
	// Old behavior returned null immediately. New behavior must join p1.
	const p2 = s.fetchOnce();

	const [r1, r2] = await Promise.all([p1, p2]);

	assert.deepEqual(calls, 1, "only one fetch should have run");
	assert.deepEqual((r1 as any).v, 1);
	assert.deepEqual((r2 as any).v, 1);
});

// ---- C3: concurrent fetchOnce calls must dedupe to a single fetch ----

test("C3: concurrent fetchOnce on a cold store dedupes", async () => {
	let calls = 0;
	const s = createFetchStore(async () => {
		calls++;
		await sleep(20);
		return { v: calls };
	});

	const [a, b, c] = await Promise.all([s.fetchOnce(), s.fetchOnce(), s.fetchOnce()]);

	assert.deepEqual(calls, 1, "cold concurrent fetchOnce must dedupe");
	assert.deepEqual((a as any).v, 1);
	assert.deepEqual((b as any).v, 1);
	assert.deepEqual((c as any).v, 1);
});

// ---- C6: stream worker emits after stop() are ignored ----

test("C6: emit after stop() is ignored", async () => {
	let rogueEmit: ((name: any, data?: any) => void) | null = null;

	const s = createFetchStreamStore((emit) => {
		rogueEmit = emit;
		return () => {};
	});

	const stop = s.fetchStream();
	stop();

	// Simulate an ill-behaved worker that keeps emitting after cancel.
	rogueEmit!("data", { leak: true });
	rogueEmit!("error", new Error("ignored"));

	assert.deepEqual(s.get().data, null, "post-stop data emit must be ignored");
	assert.deepEqual(
		s.get().lastFetchError,
		null,
		"post-stop error emit must be ignored",
	);
});

// ---- Argument-type inference (B2) ----

test("B2: worker argument types are inferred on fetch/fetchSilent", async () => {
	const s = createFetchStore(async (id: string, n: number) => ({ id, n }));

	// If the generic A did not propagate, these calls would still typecheck as
	// `unknown[]` — but compile-time checking at least ensures the inferred
	// arity matches. Runtime behavior is the real assertion here.
	const r = await s.fetch("abc", 7);
	assert.deepEqual(r?.id, "abc");
	assert.deepEqual(r?.n, 7);

	const r2 = await s.fetchSilent("xyz", 2);
	assert.deepEqual(r2?.id, "xyz");
});

// ---- Recursive polling can now use non-silent fetch (C5) ----

test("C5: fetchRecursive with silent:false flips isFetching", async () => {
	let flips = 0;
	const s = createFetchStore(async () => {
		await sleep(10);
		return { v: 1 };
	});

	const unsub = s.subscribe((v) => {
		if (v.isFetching) flips++;
	});

	const stop = s.fetchRecursive([], 30, { silent: false });
	await sleep(80);
	stop();
	unsub();

	assert(flips >= 2, `expected visible isFetching flips, got ${flips}`);
});
