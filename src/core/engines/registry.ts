/**
 * The one place that pulls every adapter in so it self-registers.
 *
 * Why a dedicated module: both the runner (to execute) and `engine list` (to
 * report) need the SAME populated registry, but neither may import the
 * adapters directly. `profile.ts` tried that and created the cycle
 *
 *     profile -> ffmpeg -> spawn -> profile
 *
 * which the bundler resolved by emitting `contracts/errors.ts` a second time.
 * Two LaimaError classes meant `instanceof` failed across the boundary, and
 * every typed error was relabelled E_IO with its hint dropped — in the bundle
 * only, so the source-based test suite stayed green.
 *
 * Importing this module is a side effect by design; it exports nothing.
 */
import './builtin.ts';
import './ffmpeg.ts';
import './bun-script.ts';
import './agent.ts';
import './transformers-adapter.ts';
import './native-text.ts';
