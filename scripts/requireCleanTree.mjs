// Deploy guard: a deployed build ID must name a real commit, so refuse to ship
// from a tree with uncommitted changes. Untracked files under the tool
// directories below are scratch output, never part of a build, so they pass.
import { execSync } from 'node:child_process';

const IGNORED_UNTRACKED = ['.claude/', 'review-out/', '.superpowers/'];

const lines = execSync('git status --porcelain', { encoding: 'utf8' })
  .split('\n')
  .filter(Boolean);

const blocking = lines.filter((line) => {
  if (!line.startsWith('?? ')) return true;
  const path = line.slice(3);
  return !IGNORED_UNTRACKED.some((dir) => path.startsWith(dir));
});

if (blocking.length) {
  console.error('Commit first: a deployed build ID must name a real commit.');
  console.error(blocking.join('\n'));
  process.exit(1);
}
