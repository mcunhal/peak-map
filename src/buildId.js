// The id is baked in by vite.config.js (`define`). Outside a Vite build, e.g.
// a bare node import, there is nothing to read, so fall back to 'dev'.
export const BUILD_ID = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev';
