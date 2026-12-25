import { createEffect, Show } from 'solid-js';
import { closeMenu } from '../components/Menu';
import { AppShell } from '../layout/AppShell';
import { LogTopBar } from '../log/LogTopBar';
import { logKeys, LogView } from '../log/LogView';
import { cycleAppearance } from '../theme';
import { JobRail } from './JobRail';
import { Overview } from './Overview';
import { go, route } from './route';
import { RunTopBar } from './RunTopBar';
import { jobs, startPolling, state } from './store';

/** `/r/<sha>`: the overview, or one job's log at `#job=<id>`, beside the same job rail. */
export function RunApp() {
  startPolling();

  createEffect(() => {
    const run = state()?.run;
    if (!run) return;
    const sha = run.sha.slice(0, 8);
    const job = route().job && jobs().find((j) => j.id === route().job);
    if (job) {
      document.title = `${job.name} · ${sha}`;
      return;
    }
    const all = jobs();
    const mark = all.some((j) => j.result === 'failure') ? '✗ ' : all.some((j) => ['running', 'queued', 'pending'].includes(j.result)) ? '… ' : '✓ ';
    document.title = `${mark}${run.pr ? `#${run.pr} ` : ''}${sha}`;
  });

  addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && closeMenu()) return;
    const target = event.target as HTMLElement;
    const typing = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable;
    if (!typing && event.shiftKey && event.key.toLowerCase() === 'd' && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      cycleAppearance();
      return;
    }
    const keys = logKeys();
    if (keys) return keys(event);
    if (typing || event.metaKey || event.ctrlKey || event.altKey) return;
    if ((event.key === 'Enter' && target === document.body) || event.key === 'j') {
      const first = jobs()[0];
      if (first) {
        event.preventDefault();
        go(first.id);
      }
    }
  });

  return (
    <AppShell
      top={
        <Show when={route().job} keyed fallback={<RunTopBar />}>
          {(id) => <LogTopBar jobId={id} />}
        </Show>
      }
    >
      <JobRail />
      <Show when={route().job} keyed fallback={<Overview />}>
        {(id) => <LogView jobId={id} />}
      </Show>
    </AppShell>
  );
}
