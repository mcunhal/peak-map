/**
 * One chain that upgrades old settings to the current shape, shared by share
 * links and the copy saved in this browser so a format change is written once.
 *
 * `MIGRATIONS[i]` turns version `i + 1` into `i + 2`; the current version is
 * therefore always one more than the number of steps. It is empty at v1, because
 * nothing has changed shape yet.
 */
import { LinkError } from './codec';

export const MIGRATIONS = [];
export const CURRENT_SCHEMA = 1;

/**
 * Bring `settings` written at version `from` up to the last step in `steps`.
 * `steps` is injectable so the chain can be tested before a real one exists.
 * A version below 1 or newer than the steps know is refused rather than guessed at.
 */
export function migrate(settings, from, steps = MIGRATIONS) {
  if (!Number.isInteger(from) || from < 1) throw new LinkError(`Unknown settings version ${from}`);
  if (from > steps.length + 1) throw new LinkError('This link was made by a newer version of the app');
  let out = settings;
  for (let i = from - 1; i < steps.length; i += 1) out = steps[i](out);
  return out;
}
