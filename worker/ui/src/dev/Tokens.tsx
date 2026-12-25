import * as stylex from '@stylexjs/stylex';
import { For, Show } from 'solid-js';
import { sx } from '../sx';
import { ansi, colors, depth, motion, radius, size, space, type } from '../tokens.stylex';
import { TOKEN_USES } from './tokenUses';

/**
 * Dev-only (`/_dev/tokens` under `vite dev`): every token with its use and the value it resolves
 * to at runtime. Colour groups show the light and the dark swatch side by side.
 */
const GROUPS = { colors, ansi, type, radius, size, space, depth, motion } as unknown as Record<keyof typeof TOKEN_USES, Record<string, unknown>>;
const COLOUR_GROUPS = new Set(['colors', 'ansi']);

const styles = stylex.create({
  page: { maxWidth: 1080, marginInline: 'auto', padding: 32, color: colors.text, font: type.body },
  h1: { margin: 0, font: type.title },
  h2: { margin: '32px 0 8px', font: type.heading },
  row: {
    display: 'grid',
    gridTemplateColumns: '160px minmax(0, 1fr) 220px 112px',
    alignItems: 'center',
    gap: 16,
    minHeight: size.row,
    borderTopWidth: 1,
    borderTopStyle: 'solid',
    borderTopColor: colors.separatorSoft,
  },
  name: { fontFamily: type.fontMono },
  use: { color: colors.textSecondary },
  value: { color: colors.textTertiary, font: type.meta, fontFamily: type.fontMono, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  swatches: { display: 'flex', gap: 8 },
  swatch: { width: 48, height: 20, borderRadius: radius.key, borderWidth: 1, borderStyle: 'solid', borderColor: colors.separator },
  light: { colorScheme: 'light' },
  dark: { colorScheme: 'dark' },
});

/** A compiled var is the string `var(--name)`; its declared value is read off :root. */
function declared(ref: unknown) {
  const name = String(ref).slice(4, -1);
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export function Tokens() {
  return (
    <main {...sx(styles.page)}>
      <h1 {...sx(styles.h1)}>Tokens</h1>
      <For each={Object.entries(TOKEN_USES)}>
        {([group, uses]) => (
          <section>
            <h2 {...sx(styles.h2)}>{group}</h2>
            <For each={Object.entries(uses)}>
              {([key, use]) => {
                const ref = GROUPS[group as keyof typeof TOKEN_USES][key];
                return (
                  <div {...sx(styles.row)}>
                    <span {...sx(styles.name)}>{key}</span>
                    <span {...sx(styles.use)}>{use}</span>
                    <span {...sx(styles.value)} title={declared(ref)}>{declared(ref)}</span>
                    <Show when={COLOUR_GROUPS.has(group)}>
                      <span {...sx(styles.swatches)}>
                        <span {...sx(styles.swatch, styles.light)} style={{ background: String(ref) }} />
                        <span {...sx(styles.swatch, styles.dark)} style={{ background: String(ref) }} />
                      </span>
                    </Show>
                  </div>
                );
              }}
            </For>
          </section>
        )}
      </For>
    </main>
  );
}
