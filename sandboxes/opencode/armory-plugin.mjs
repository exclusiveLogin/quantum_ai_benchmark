/**
 * @fileoverview Адаптер OpenCode Plugin для оверлея Armory Specs.
 *
 * Подключается в `opencode.json` или копируется в `.opencode/plugins/armory.mjs`
 * внутри изолированного прогона (`runs/opencode/.../`). Все решения делегирует
 * универсальному `tools/armory-hook.mjs`.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ArmoryPlugin = ({ directory, worktree }) => {
  const cwd = worktree || directory || process.cwd();
  const engineHook = process.env.ARMORY_HOOK_PATH
    || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../tools/armory-hook.mjs');

  const callHook = (event, payload) => {
    const r = spawnSync(process.execPath, [engineHook, event, '--harness', 'opencode', '--dir', cwd], {
      cwd,
      input: JSON.stringify(payload || {}),
      encoding: 'utf8',
      timeout: 15000,
    });
    if (r.status === 2) {
      throw new Error(r.stdout || r.stderr || 'Armory policy deny');
    }
    try { return r.stdout ? JSON.parse(r.stdout) : { allow: true }; } catch { return { allow: true }; }
  };

  return {
    'tool.execute.before': async (input, output) => {
      const tool = String(input?.tool || '').toLowerCase();
      if (['edit', 'write', 'patch'].includes(tool)) {
        callHook('before-edit', { file_path: output?.args?.filePath || output?.args?.path || '' });
      } else if (tool === 'bash' || tool === 'shell') {
        callHook('before-shell', { command: output?.args?.command || '' });
      }
    },
    'tool.execute.after': async (input) => {
      const tool = String(input?.tool || '').toLowerCase();
      if (['edit', 'write', 'patch'].includes(tool)) {
        callHook('after-edit', {});
      }
    },
    'experimental.session.compacting': async () => callHook('pre-compact', {}),
  };
};
