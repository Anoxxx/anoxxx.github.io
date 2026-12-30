import test from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';

const root = new URL('../', import.meta.url);
const build = new URL('../build/', import.meta.url);

test('the production build is self-contained for GitHub Pages', async () => {
  await rm(build, { recursive: true, force: true });

  const result = spawnSync(process.execPath, ['build.mjs'], {
    cwd: root,
    encoding: 'utf8',
  });

  assert.equal(result.status, 0, result.stderr || result.stdout);

  const expected = [
    'index.html',
    'review/index.html',
    'review/review.mjs',
    'letter-of-intent/index.html',
    'letter-of-intent/letter.css',
    'letter-of-intent/letter.mjs',
    'reading/index.html',
    'reading/reader.mjs',
    'reading/discussion.mjs',
    'reading/discussion.css',
    'thesis/index.html',
    'thesis/reader.mjs',
    'styles.css',
    'brush-api.mjs',
    'earth-model.mjs',
    'earth-renderer.mjs',
    'earth-fallback.svg',
    'CNAME',
    '.nojekyll',
    'vendor/p5-brush.esm.js',
    'vendor/p5-brush.LICENSE.md',
  ];
  await Promise.all(expected.map((entry) => access(new URL(entry, build))));
  const redirect = await readFile(new URL('review/review.mjs', build), 'utf8');
  assert.ok(redirect.includes("location.replace('/letter-of-intent/' + location.hash)"));
  const letter = await readFile(new URL('letter-of-intent/index.html', build), 'utf8');
  assert.match(letter, /type="password"/);
  assert.doesNotMatch(letter, /<article/);
  const oldReader = await readFile(new URL('reading/reader.mjs', build), 'utf8');
  assert.match(oldReader, /location\.replace\('\/thesis\/' \+ location\.hash\)/);
  const thesis = await readFile(new URL('thesis/index.html', build), 'utf8');
  assert.match(thesis, /type="password"/);
  assert.doesNotMatch(thesis, /<article/);

  const html = await readFile(new URL('index.html', build), 'utf8');
  assert.match(html, /\.\/vendor\/p5-brush\.esm\.js/);
  assert.match(html, /\.\/earth-renderer\.mjs/);
  assert.match(html, /\.\/earth-fallback\.svg/);
  assert.doesNotMatch(html, /%PUBLIC_URL%|static\/js\/main\./);
  assert.doesNotMatch(html, /\.\/node_modules\//);
});
