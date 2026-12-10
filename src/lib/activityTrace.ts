import { AsyncLocalStorage } from "node:async_hooks";

const traces = new AsyncLocalStorage<string | undefined>();

export function activityTrace(): string | undefined {
  return traces.getStore();
}

export function traceActivity<T>(trace: string | undefined, run: () => T): T {
  return traces.run(trace, run);
}
