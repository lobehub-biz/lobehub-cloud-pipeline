import { expect, test } from 'bun:test';

import type { Env } from './env';
import { logKey, parseLogKey, parseRunPath, pkey, projectOf, runMessage, runPath, slotKey, soleProject } from './project';

const env = { PRIVATE_REPO: 'lobehub-biz/lobehub-cloud' } as Env;
const project = projectOf('lobehub-biz/lobehub-cloud');

test('a project is the repository it builds, named by its repository name', () => {
  expect(project).toEqual({ id: 'lobehub-cloud', repo: 'lobehub-biz/lobehub-cloud' });
  expect(soleProject(env)).toEqual(project);
});

test('every key a project owns starts with its id, and two projects cannot read each other', () => {
  const other = projectOf('other-org/lobot');
  expect(pkey(project, 'runkey', 'abc', 'build')).toBe('lobehub-cloud:runkey:abc:build');
  expect(pkey(other, 'runkey', 'abc', 'build')).not.toBe(pkey(project, 'runkey', 'abc', 'build'));
  expect(slotKey(project, 'abc', 'build')).toBe('lobehub-cloud:abc:build');
  expect(logKey(project, 'build', 'abc', 7, 'id')).toBe('logs/lobehub-cloud/build/abc-7-id');
});

test('a run path or link names its project, and the one-segment form still names the sole project', () => {
  expect(parseRunPath('lobehub-cloud/abc1234', env)).toEqual({ project: { id: 'lobehub-cloud', repo: 'lobehub-cloud' }, sha: 'abc1234' });
  expect(parseRunPath('abc1234', env)).toEqual({ project: { id: 'lobehub-cloud', repo: 'lobehub-biz/lobehub-cloud' }, sha: 'abc1234' });
  expect(parseRunPath('lobehub-cloud/not-a-sha', env)).toBeNull();
  expect(runPath(project, 'abc123')).toBe('/r/lobehub-cloud/abc123');
  expect(runMessage(project, 'abc123')).toBe('run/lobehub-cloud/abc123');
});

test('a log key says which project it belongs to; keys written before that still parse', () => {
  expect(parseLogKey('logs/lobehub-cloud/build/abc123-7-id')).toEqual({ project: { id: 'lobehub-cloud', repo: 'lobehub-cloud' }, job: 'build', sha: 'abc123' });
  expect(parseLogKey('logs/build/abc123-7-id')).toEqual({ project: null, job: 'build', sha: 'abc123' });
  expect(parseLogKey('builds/abc123/dist.tgz')).toBeNull();
});
