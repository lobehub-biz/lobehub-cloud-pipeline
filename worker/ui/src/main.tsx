import * as stylex from '@stylexjs/stylex';
import { lazy } from 'solid-js';
import { render } from 'solid-js/web';
import './global.css';
import { MenuHost } from './components/Menu';
import { ToastHost } from './components/Toast';
import { BOOT } from './run/boot';
import { RunApp } from './run/RunApp';
import { sx } from './sx';
import { applyAppearance } from './theme';
import { colors, type } from './tokens.stylex';

const page = stylex.create({
  body: { backgroundColor: colors.bg, color: colors.text, font: type.body },
});

applyAppearance();
document.body.className = sx(page.body).class ?? '';
const root = document.getElementById('app')!;
// A separate chunk: the run page never loads the report and its chart.
const ReportApp = lazy(() => import('./report/ReportApp'));

if (import.meta.env.DEV && location.pathname === '/_dev/tokens') {
  // Dynamic so the production build drops the dev-only Token page entirely.
  import('./dev/Tokens').then(({ Tokens }) => render(() => <Tokens />, root));
} else {
  render(
    () => (
      <>
        {BOOT.page === 'pools' ? <ReportApp /> : <RunApp />}
        <MenuHost />
        <ToastHost />
      </>
    ),
    root,
  );
}
