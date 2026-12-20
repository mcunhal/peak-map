// The single definition of "uncommitted changes that matter", shared by the
// deploy guard and the build ID so a build is `-dirty` exactly when the guard
// would refuse to deploy it. Untracked files under the tool directories below
// are scratch output, never part of a build, so they do not count.
import { execSync } from 'node:child_process';

const IGNORED_UNTRACKED = ['.claude/', 'review-out/', '.superpowers/'];

// Throws when git is unavailable or the cwd is not a repository; callers
// decide whether that fails closed (the guard) or falls back (the build ID).
export function blockingPorcelainLines() {
  const out = execSync('git status --porcelain', {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  return out
    .split('\n')
    .filter(Boolean)
    .filter((line) => {
      if (!line.startsWith('?? ')) return true;
      const path = line.slice(3);
      return !IGNORED_UNTRACKED.some((dir) => path.startsWith(dir));
    });
}
