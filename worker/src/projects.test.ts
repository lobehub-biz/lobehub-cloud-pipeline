import { expect, test } from 'bun:test';

import type { Env } from './env';
import { projectCap, projectConfigs, projectFor, projectJobs, projectLabel, projectPools, toProject } from './projects';

const envWith = (projects: unknown): Env =>
  ({ PRIVATE_REPO: 'lobehub-biz/lobehub-cloud', DAILY_CAP: '400', KV: { get: async () => projects } }) as unknown as Env;

test('without a list only the configured repository is served, as before projects existed', async () => {
  const env = envWith(null);
  expect(await projectConfigs(env)).toEqual([{ repo: 'lobehub-biz/lobehub-cloud' }]);
  expect((await projectFor(env, 'lobehub-biz/lobehub-cloud'))?.repo).toBe('lobehub-biz/lobehub-cloud');
  expect(await projectFor(env, 'other-org/lobot')).toBeNull();
});

test('a list routes each repository to its own config, with the defaults spelled out', async () => {
  const env = envWith([
    { repo: 'lobehub-biz/lobehub-cloud' },
    { repo: 'lobehub-biz/lobot', dailyCap: 120, pools: ['public'], jobs: [{ id: 'build', name: 'Build app bundle' }] },
  ]);
  const lobot = (await projectFor(env, 'lobehub-biz/lobot'))!;
  expect(toProject(lobot)).toEqual({ id: 'lobot', repo: 'lobehub-biz/lobot' });
  expect(projectCap(lobot, env)).toBe(120);
  expect(projectPools(env, lobot.repo).then((p) => p)).resolves.toEqual(['public']);
  expect(await projectJobs(env, lobot.repo)).toEqual([{ id: 'build', name: 'Build app bundle' }]);
  const cloud = (await projectFor(env, 'lobehub-biz/lobehub-cloud'))!;
  expect(projectCap(cloud, env)).toBe(400);
  expect(projectLabel(cloud)).toBe('ci:build');
  expect(await projectPools(env, cloud.repo)).toBeNull();
});

test('a malformed list falls back to the one repository instead of serving nobody', async () => {
  expect(await projectConfigs(envWith('nonsense'))).toEqual([{ repo: 'lobehub-biz/lobehub-cloud' }]);
  expect(await projectConfigs(envWith([{ repo: 'no-slash' }]))).toEqual([{ repo: 'lobehub-biz/lobehub-cloud' }]);
});
