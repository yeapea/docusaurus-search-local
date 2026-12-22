import * as Comlink from "comlink";
import { SearchResult } from "../../shared/interfaces";

interface RemoteWorker {
  fetchIndexes(baseUrl: string, searchContext: string): Promise<void>;
  search(
    baseUrl: string,
    searchContext: string,
    input: string,
    limit: number
  ): Promise<SearchResult[]>;
}

let remoteWorkerPromise: Promise<RemoteWorker> | undefined;

async function startRemoteWorker(): Promise<RemoteWorker> {
  const worker = new Worker(new URL("./worker.js", import.meta.url));
  // A worker whose script did not load answers nothing, it only reports an error.
  const failed = new Promise<never>((_resolve, reject) => {
    worker.addEventListener(
      "error",
      () => reject(new Error("The search worker did not load")),
      { once: true }
    );
  });
  const Remote = Comlink.wrap(worker) as any;
  return await Promise.race([new Remote(), failed]);
}

function getRemoteWorker() {
  if (process.env.NODE_ENV === "production" && !remoteWorkerPromise) {
    remoteWorkerPromise = startRemoteWorker();
    // A worker that did not start is not kept, so the next search starts another.
    remoteWorkerPromise.catch(() => {
      remoteWorkerPromise = undefined;
    });
  }
  return remoteWorkerPromise;
}

export async function fetchIndexesByWorker(
  baseUrl: string,
  searchContext: string
): Promise<void> {
  if (process.env.NODE_ENV === "production") {
    const remoteWorker = await getRemoteWorker();
    await remoteWorker!.fetchIndexes(baseUrl, searchContext);
  }
}

export async function searchByWorker(
  baseUrl: string,
  searchContext: string,
  input: string,
  limit: number
): Promise<SearchResult[]> {
  if (process.env.NODE_ENV === "production") {
    const remoteWorker = await getRemoteWorker();
    return remoteWorker!.search(baseUrl, searchContext, input, limit);
  }
  return [];
}
