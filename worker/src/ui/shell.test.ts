import { expect, test } from 'bun:test';
import { shellPage } from './shell';

const boot = (html: string) => JSON.parse(/<script id="boot" type="application\/json">(.*?)<\/script>/.exec(html)![1]);

test('the run shell loads the built app with its version and boots the run page', async () => {
  const html = await shellPage({ page: 'run', project: 'lobehub-cloud', sha: '9fedec7a3c1e', search: '?exp=9&sig=abc&utm=x', repo: 'lobehub-biz/lobehub-cloud' }, '1798205945428').text();
  expect(html).toContain('<link rel="stylesheet" href="/_/app.css?v=1798205945428">');
  expect(html).toContain('<script type="module" src="/_/app.js?v=1798205945428"></script>');
  expect(html).toContain('<title>9fedec7a · run</title>');
  expect(boot(html)).toEqual({ page: 'run', project: 'lobehub-cloud', sha: '9fedec7a3c1e', repo: 'lobehub-biz/lobehub-cloud', query: '?exp=9&sig=abc' });
});

test('the pools shell boots the report and keeps no link signature', async () => {
  const html = await shellPage({ page: 'pools', search: '?exp=9&sig=abc', repo: 'lobehub-biz/lobehub-cloud' }, '1').text();
  expect(html).toContain('<title>池子报告 · relay</title>');
  expect(boot(html)).toEqual({ page: 'pools', project: '', sha: '', repo: 'lobehub-biz/lobehub-cloud', query: '' });
});

test('boot data cannot close its script tag', async () => {
  const html = await shellPage({ page: 'run', project: 'lobehub-cloud', sha: 'abc1234', search: '', repo: '</script><script>alert(1)</script>' }, '1').text();
  expect(html).not.toContain('</script><script>alert(1)');
  expect(boot(html).repo).toBe('</script><script>alert(1)</script>');
});
