/**
 * Monaco's base editor worker. It backs the editor's own background work —
 * diff computation, link detection, word-based suggestions — not language
 * services, which this bundle omits.
 */
// The .start module only exports a factory. The worker entry installs the
// message handler that actually starts Monaco's RPC server on first contact.
import "monaco-editor/editor/editor.worker.js";
