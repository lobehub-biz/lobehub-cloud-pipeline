/** What the worker's shell writes into `<script id="boot">`. */
export type Boot = { page: 'run' | 'pools'; project: string; sha: string; repo: string; query: string };

export const BOOT: Boot = JSON.parse(document.getElementById('boot')?.textContent ?? '{}');
