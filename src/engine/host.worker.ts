import { createHost } from "./host";
import type { ToHost } from "./host";

const scope = self as unknown as Worker;
const handle = createHost((m) => scope.postMessage(m));
scope.onmessage = (e: MessageEvent<ToHost>) => handle(e.data);
