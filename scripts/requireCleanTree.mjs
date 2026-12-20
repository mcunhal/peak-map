// Deploy guard: a deployed build ID must name a real commit, so refuse to ship
// from a tree with uncommitted changes. What counts as dirt is defined in
// treeState.mjs, shared with the build ID.
import { blockingPorcelainLines } from './treeState.mjs';

let blocking;
try {
  blocking = blockingPorcelainLines();
} catch {
  // Fail closed: if the tree cannot be inspected it cannot be called clean.
  console.error('git unavailable: cannot verify the tree is committed.');
  process.exit(1);
}

if (blocking.length) {
  console.error('Commit first: a deployed build ID must name a real commit.');
  console.error(blocking.join('\n'));
  process.exit(1);
}
