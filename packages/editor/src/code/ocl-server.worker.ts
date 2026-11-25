// The OCL language server in a Web Worker (ocl-server.ts). Vite builds this file as a separate
// chunk (new Worker(new URL(…)) in ocl-lsp.ts), loaded at the first focus of an OCL field:
// Langium and the grammar never go into the main bundle of the editor.
import { startOclServer } from './ocl-server.js';

// the global scope of the worker (typed as a Worker: the editor compiles with the DOM library, not WebWorker)
startOclServer(globalThis as unknown as Worker);
