// Compiled by `pnpm run typecheck:consumer` only (see tsconfig.json here); never run.
import {
	createFetchStore,
	createFetchStreamStore,
	type FetchStore,
	type FetchStreamStore,
} from "@marianmeres/fetch-store";

const worker = async (id: string) => ({ id });
const user: FetchStore<{ id: string }, [string]> = createFetchStore(worker);
const id: string | undefined = (await user.fetch("1"))?.id;
// @ts-expect-error worker argument types reach the store
user.fetch(1);

const feed: FetchStreamStore<number> = createFetchStreamStore<number>((emit) => {
	emit("data", 1);
});

// subscribe() returns @marianmeres/store's Unsubscribe, which implements Symbol.dispose
const unsubscribe = feed.subscribe(({ data, isFetching }) => [data, isFetching]);
unsubscribe();
{
	using _sub = user.subscribe(() => {});
}

export { id };
