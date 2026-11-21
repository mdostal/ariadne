// Server-side access to the read library for the UI. Roots come from the environment (ARIADNE_HOME,
// ARIADNE_RUNS, set by `ariadne ui` or the e2e), never from a request. Nothing is cached: each call
// reads the files again. ui-read-lib-bridge replaces this with its server-only facade.
import { createReadApi } from "@ariadne/read";

export function readApi() {
  return createReadApi();
}
