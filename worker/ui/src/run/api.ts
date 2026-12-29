import { toast } from '../components/Toast';
import { BOOT } from './boot';
import { refresh } from './store';

/** Keeps the run link's signature (`exp`, `sig`) on every request the page makes. */
export function withQuery(path: string, extra = '') {
  const params = [BOOT.query.replace(/^\?/, ''), extra].filter(Boolean).join('&');
  return params ? `${path}${path.includes('?') ? '&' : '?'}${params}` : path;
}

export function runUrl() {
  return `${location.origin}/r/${BOOT.project}/${BOOT.sha}${BOOT.query}`;
}

export function lineUrl(job: string, line?: number) {
  return `${runUrl()}#job=${encodeURIComponent(job)}${line ? `&L=${line}` : ''}`;
}

export async function copy(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    toast('操作失败：浏览器不允许访问剪贴板', {});
  }
}

async function act(path: string, extra: string, ok: (body: any) => string) {
  try {
    const res = await fetch(withQuery(path, extra), { method: 'POST' });
    if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
    toast(ok(await res.json()));
  } catch (error) {
    toast(`操作失败：${error instanceof Error ? error.message : error}`, { retry: () => act(path, extra, ok) });
  }
  refresh();
}

export function rerun(mode: 'failed' | 'all' | 'job', job?: string) {
  return act(`/rerun/${BOOT.project}/${BOOT.sha}`, `mode=${mode}${job ? `&job=${encodeURIComponent(job)}` : ''}`, (body) =>
    `已重跑 ${body.started} 个任务${body.cancelled ? `（先取消了 ${body.cancelled} 个进行中的）` : ''}`);
}

export function cancelJobs(job: string) {
  return act(`/cancel/${BOOT.project}/${BOOT.sha}`, `job=${encodeURIComponent(job)}`, (body) => `已取消 ${body.cancelled} 个任务的 check`);
}
