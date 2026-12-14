import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, cp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { auditSite } from '../scripts/audit-site.mjs';

test('Christmas release rejects artist profiles and broken listen anchors', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sawyer-christmas-'));
  try {
    await cp('public', dir, {recursive:true});
    const path = join(dir, 'songs/back-when-christmas-was-bigger-than-the-world/index.html');
    const original = await readFile(path, 'utf8');
    await writeFile(path, original.replace('href="#listen"', 'href="#missing-listen"'));
    await assert.rejects(auditSite(dir), /broken fragment/);
    await writeFile(path, original.replace('https://open.spotify.com/track/2pCeuWMYQ3j2tUkvJjob6m', 'https://open.spotify.com/artist/example'));
    await assert.rejects(auditSite(dir), /invalid direct service URL/);
  } finally { await rm(dir, {recursive:true, force:true}); }
});

test('Christmas iTunes purchase link must target the store', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sawyer-itunes-'));
  try {
    await cp('public', dir, {recursive:true});
    const path = join(dir, 'songs/back-when-christmas-was-bigger-than-the-world/index.html');
    const original = await readFile(path, 'utf8');
    await writeFile(path, original.replace('?app=itunes', ''));
    await assert.rejects(auditSite(dir), /invalid direct service URL/);
  } finally { await rm(dir, {recursive:true, force:true}); }
});

test('all source and built pages have real stories, listening lists, and valid internal references', async () => {
  await auditSite('public');
  await auditSite('dist', { expectedVersion: JSON.parse(await readFile('site-config.json', 'utf8')).version });
});
test('audit rejects an uppercase Index.html before publishing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sawyer-case-'));
  try {
    await cp('public', dir, {recursive:true});
    await cp(join(dir,'index.html'), join(dir,'Index.html'));
    await assert.rejects(auditSite(dir), /Case-duplicate|lowercase index/);
  } finally { await rm(dir, {recursive:true, force:true}); }
});
test('audit rejects blank Gator Bob, missing music, duplicate story buttons, and broken fragments', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sawyer-audit-'));
  try {
    await cp('public', dir, {recursive:true});
    const path = join(dir,'songs/gator-bob/index.html');
    const original = await readFile(path,'utf8');
    const corruptions = [
      ['', /incomplete or empty page/],
      [original.replace(/<div class="service-grid"[^>]*>[\s\S]*?<\/div>/, ''), /listening services missing/],
      [original.replace('Read the Full Story</a>', 'Read the Story</a>'), /short story button/],
      [original.replace('href="#story"', 'href="#nonexistent"'), /broken fragment/],
    ];
    for (const [html, error] of corruptions) {
      await writeFile(path, html);
      await assert.rejects(auditSite(dir), error);
    }
  } finally { await rm(dir, {recursive:true, force:true}); }
});
test('audit rejects a removed or changed Caught in the Rise direct link', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sawyer-links-'));
  try {
    await cp('public', dir, {recursive:true});
    const path = join(dir,'songs/caught-in-the-rise/index.html');
    const original = await readFile(path,'utf8');
    await writeFile(path, original.replace(/\s*<a class="service-link button" data-service="deezer"[^>]*>[\s\S]*?<\/a>/, ''));
    await assert.rejects(auditSite(dir), /missing listening service deezer/);
    await writeFile(path, original.replace('https://tidal.com/track/577215688', 'https://tidal.com/artist/sawyer-silas/85425435'));
    await assert.rejects(auditSite(dir), /invalid direct URL for tidal/);
  } finally { await rm(dir, {recursive:true, force:true}); }
});

test('every catalog cover links to a distinct other song and the homepage includes all songs', async () => {
  const { readdir } = await import('node:fs/promises');
  const slugs = (await readdir('public/songs', {withFileTypes:true})).filter(d => d.isDirectory()).map(d => d.name);
  for (const slug of ['', ...slugs]) {
    const html = await readFile(slug ? 'public/songs/' + slug + '/index.html' : 'public/index.html','utf8');
    const catalog = html.split('<section class="music"')[1].split('</section>')[0];
    const linked = [...catalog.matchAll(/<a class="record-cover" href="[^"]*songs\/([^/]+)\/"[^>]*><img /g)].map(m => m[1]);
    assert.deepEqual(linked.sort(), slugs.filter(s => s !== slug).sort());
  }
});
