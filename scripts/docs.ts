/**
 * What Kiosko's scaffold-plugin-repos.ts writes for every official plugin,
 * for this one alone: the screenshots (docs/<widget>.png, painted with demo
 * data by Kiosko's own compositor), kiosko-manifest.json and README.md
 * (generated from the definition, with docs/README-extra.md as is).
 *
 *   node --conditions=source scripts/docs.ts
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Registry, composeWidget, normalize, pluginManifest, registerFonts } from '@kiosko/core';
import { localize, themeById, type Field } from '@kiosko/sdk';
import def from '../src/index.ts';

const dir = resolve(import.meta.dirname, '..');
const repo = 'kiosko-plugin-captions';
const owner = 'kiosko-lcd';
const L = (x: Parameters<typeof localize>[0]) => localize(x, 'en');
const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));

function optionRows(f: Field | undefined, prefix = ''): string[] {
  if (!f || f.kind !== 'object') return [];
  const rows: string[] = [];
  for (const [k, sub] of Object.entries(f.props as Record<string, Field>)) {
    const name = `${prefix}${k}`;
    const d = sub.kind === 'string' && sub.secret ? '*(secret)*' : `\`${JSON.stringify(sub.default)}\``;
    const kind = sub.kind === 'enum' ? ((sub.values as readonly string[]).length > 8 ? 'language' : (sub.values as readonly string[]).map((v) => `\`${v}\``).join(' \\| ')) : sub.kind === 'number' && sub.unit === 'ms' ? 'duration (ms)' : sub.kind;
    const label = [L(sub.label), L(sub.help)].filter(Boolean).join('. ');
    rows.push(`| \`${name}\` | ${kind} | ${d.length > 60 ? '…' : d} | ${label.replace(/\|/g, '\\|')} |`);
  }
  return rows;
}
const table = (f: Field | undefined) => {
  const rows = optionRows(f);
  return rows.length ? `| Option | Type | Default | |\n|---|---|---|---|\n${rows.join('\n')}\n` : '*No options.*\n';
};

registerFonts();
const registry = new Registry();
registry.add(def, dir);
const cfg = normalize({ locale: 'en', theme: 'midnight' });
const theme = themeById('midnight');
const now = Date.parse('2026-11-29T10:42:00');
mkdirSync(join(dir, 'docs'), { recursive: true });
for (const w of def.widgets ?? []) {
  const pref = w.size?.preferred ?? { w: 480, h: 300 };
  const r = composeWidget({ cfg, registry, theme, type: `${def.id}/${w.id}`, width: pref.w, height: pref.h, now, title: L(w.name) });
  writeFileSync(join(dir, 'docs', `${w.id}.png`), r.canvas.toBuffer('image/png'));
}
const screenshots = Object.fromEntries((def.widgets ?? []).map((w) => [w.id, `docs/${w.id}.png`]));
writeFileSync(join(dir, 'kiosko-manifest.json'), `${JSON.stringify(pluginManifest(def, { pkg, screenshots }), null, 2)}\n`);

const widgets = (def.widgets ?? []).map((w) => `### ${L(w.name)} — \`${def.id}/${w.id}\`

${L(w.description)}

![${L(w.name)}](docs/${w.id}.png)

Uses: ${(w.sources ?? []).map((s) => `\`${s}\``).join(', ')}.

${table(w.options)}`);
const sources = (def.sources ?? []).map((s) => `### ${L(s.name)} — \`${def.id}/${s.id}\`

${L(s.description)} Options are set once in Kiosko → Settings → Data sources.

${table(s.options)}`);
const extra = existsSync(join(dir, 'docs', 'README-extra.md')) ? readFileSync(join(dir, 'docs', 'README-extra.md'), 'utf8').trim() : '';
const p = def.permissions ?? {};
const readme = `# ${repo}

${L(def.description)}

A plugin for [Kiosko](https://github.com/${owner}/kiosko), the widget mosaic for small USB LCD panels.

![Live captions](docs/live.png)

## Install

In Kiosko, **Plugins → Install from npm** → \`${repo}\`, then restart Kiosko. Or from a terminal:

\`\`\`sh
npm install --prefix ~/.config/kiosko/plugins ${repo}
\`\`\`

(macOS: \`~/Library/Application Support/Kiosko/plugins\`, Windows: \`%APPDATA%\\Kiosko\\plugins\`.)

Then install the engine, whisper.cpp (see *Requirements*).

## What it does on your machine

- **Microphone**: records from the microphone, or from this computer's sound if you choose, **only while a captions widget is on a panel**, with "● Listening" on it the whole time. See *Privacy* below.
- **Runs**: ${(p.exec ?? []).map((x) => `\`${x}\``).join(', ')}.
- **Internet**: \`${p.network?.[0]}\`, once, to download the Whisper model you pick. Nothing else; never the audio or the text.
- **Local network**: only if you turn it on, for a whisper-server or an LLM of yours on another computer at home.

${extra}

## Widgets

${widgets.join('\n')}
## Data sources

${sources.join('\n')}
## Development

\`\`\`sh
npm install
npm test          # node:test
npm run check     # TypeScript
npm run build     # dist/index.js, what Kiosko loads
\`\`\`

To try it in a running Kiosko without publishing: \`kiosko plugins link .\` and restart Kiosko.

Working on Kiosko and its plugins together: clone them side by side
(\`kiosko/\` and \`kiosko-plugins/${repo}/\`) and run \`npm install\` in
\`kiosko/\`; its workspaces link every plugin found in \`../kiosko-plugins\`.

## License

MIT
`;
writeFileSync(join(dir, 'README.md'), readme.replace(/\n{3,}/g, '\n\n'));
console.log('docs/*.png, kiosko-manifest.json, README.md');
