import { execSync } from 'node:child_process';
import { fileURLToPath, URL } from 'node:url';
import { blockingPorcelainLines } from './scripts/treeState.mjs';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue2';

// A share link records which build made it, so a link can later be told apart
// from the current renderer. The id is the commit hash, with `-dirty` when the
// tree has uncommitted changes (the hash then no longer names what was built).
// "Uncommitted" is the deploy guard's definition, so a build the guard accepts
// is never labelled dirty.
// Without git (a source tarball, say) there is no honest id, so say 'dev'.
function computeBuildId() {
  try {
    const hash = execSync('git rev-parse --short=7 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
    return blockingPorcelainLines().length ? `${hash}-dirty` : hash;
  } catch {
    return 'dev';
  }
}

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  // The rendering worker is created with `type: 'module'`, so it must be
  // bundled as one. The default here is IIFE, which cannot code-split; ES keeps
  // a lazily imported decoder possible (Portugal LiDAR used one, see
  // docs/archive/portugal-lidar.md).
  worker: {
    format: 'es',
  },
  define: {
    __BUILD_ID__: JSON.stringify(computeBuildId()),
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
});
