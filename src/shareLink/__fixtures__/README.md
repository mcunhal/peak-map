These fixtures are never edited. Each `v1-<preset>.txt` is a share link as schema
version 1 wrote it, and the `.json` beside it is what opening it must give back.
They prove that links already shared keep opening. A new schema version adds files
of its own (`v2-*`); it does not touch these. `scripts/writeLinkFixtures.mjs` made
them and refuses to overwrite them.
