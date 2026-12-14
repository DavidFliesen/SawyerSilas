import { readFile, readdir, stat } from 'node:fs/promises';
import { resolve, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const decode = value => value.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const attrs = tag => Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(["'])(.*?)\2/g)].map(m => [m[1], decode(m[3])]));
const caughtServices = {
  spotify: /^https:\/\/open\.spotify\.com\/(?:album|track)\/[A-Za-z0-9]+(?:\?.*)?$/,
  applemusic: /^https:\/\/music\.apple\.com\/[a-z]{2}\/(?:album|song)\/[^/?]+\/\d+(?:\?.*)?$/,
  itunes: /^https:\/\/music\.apple\.com\/[a-z]{2}\/(?:album|song)\/[^/?]+\/\d+\?.*\bapp=itunes\b/,
  amazonmusic: /^https:\/\/music\.amazon\.(?:com|co\.uk)\/(?:albums|tracks)\/[A-Z0-9]+(?:\?.*)?$/,
  youtube: /^https:\/\/www\.youtube\.com\/watch\?v=[\w-]+(?:&.*)?$/,
  youtubemusic: /^https:\/\/music\.youtube\.com\/watch\?v=[\w-]+(?:&.*)?$/,
  tidal: /^https:\/\/(?:listen\.|www\.)?tidal\.com\/(?:browse\/)?(?:album|track)\/\d+(?:\?.*)?$/,
  iheartradio: /^https:\/\/www\.iheart\.com\/artist\/[^/]+\/(?:albums|songs)\/[^/?]+\/?$/,
  deezer: /^https:\/\/www\.deezer\.com\/(?:[a-z]{2}\/)?(?:album|track)\/\d+$/,
};
const christmasServices = {
  youtube: caughtServices.youtube,
  youtubemusic: caughtServices.youtubemusic,
  deezer: caughtServices.deezer,
  iheartradio: caughtServices.iheartradio,
  spotify: caughtServices.spotify,
  applemusic: caughtServices.applemusic,
  itunes: /^https:\/\/(?:music|itunes)\.apple\.com\/[a-z]{2}\/(?:album|song)\/[^/?]+\/(?:id)?\d+\?.*\bapp=itunes\b/,
  tidal: caughtServices.tidal,
  amazonmusic: caughtServices.amazonmusic,
  amazon: /^https:\/\/(?:www\.)?amazon\.com\/dp\/[A-Z0-9]+(?:\?.*)?$/,
};
async function walk(dir) {
  const files = [];
  for (const item of await readdir(dir, {withFileTypes:true})) {
    const path = resolve(dir, item.name);
    files.push(...(item.isDirectory() ? await walk(path) : [path]));
  }
  return files;
}
export async function auditSite(directory, { expectedVersion } = {}) {
  const root = resolve(directory);
  const allFiles = await walk(root);
  const htmlFiles = allFiles.filter(path => path.endsWith('.html'));
  const caseNames = new Map();
  for (const path of allFiles) {
    const name = relative(root, path);
    const lower = name.toLowerCase();
    if (caseNames.has(lower)) throw new Error('Case-duplicate files: ' + caseNames.get(lower) + ' and ' + name);
    caseNames.set(lower, name);
    if (/(^|[\\/])index\.html$/i.test(name) && !/(^|[\\/])index\.html$/.test(name)) throw new Error('Use lowercase index.html: ' + name);
  }
  const errors = [], pages = new Map();
  let internalReferences = 0;
  for (const path of htmlFiles) {
    const html = await readFile(path, 'utf8');
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
    pages.set(path, {html, ids: new Set(ids)});
    const name = relative(root, path);
    if (!/<!doctype html>/i.test(html) || !/<head[\s>]/i.test(html) || !/<main[\s>]/i.test(html) || !/<h1[\s>]/i.test(html) || !/<\/html>/i.test(html)) errors.push(name + ': incomplete or empty page');
    if (ids.length !== new Set(ids).size) errors.push(name + ': duplicate element IDs');
    const hub = name === 'index.html';
    const upcoming = ['songs/christmas-in-a-cardboard-box/index.html','songs/jingle-bells-fer-evry-left-out-soul/index.html'].includes(name);
    for (const id of (hub ? ['christmas','music','artist','main'] : ['story', 'listen', 'artist', 'main'])) if (!ids.includes(id)) errors.push(name + ': missing #' + id);
    const grid = html.match(/<div class="service-grid"[^>]*>([\s\S]*?)<\/div>/)?.[1] || '';
    const serviceLinks = [...grid.matchAll(/<a\b[^>]+>/g)].map(m => attrs(m[0]));
    const christmas = (name === 'songs/back-when-christmas-was-bigger-than-the-world/index.html');
    if (christmas) {
      if (!html.includes('datetime="2026-11-29"')) errors.push(name + ': release date missing');
      if (!serviceLinks.length && !html.includes('(links coming soon)')) errors.push(name + ': pending release notice missing');
      if (serviceLinks.length && html.includes('(links coming soon)')) errors.push(name + ': remove stale pending notice');
      for (const service of Object.keys(christmasServices)) {
        if (!serviceLinks.some(link => link['data-service'] === service)) errors.push(name + ': missing listening service ' + service);
      }
      if (/data-presave|Nov 29 Pre-Release/.test(grid)) errors.push(name + ': stale pre-release link');
      for (const link of serviceLinks) {
        if (!christmasServices[link['data-service']]?.test(link.href || '')) errors.push(name + ': invalid direct service URL');
      }
    } else if (upcoming && (!['2026-12-15','2026-12-20'].every(d => html.includes('datetime="'+d+'"')))) errors.push(name + ': release calendar missing');
    else if (!hub && !upcoming && serviceLinks.length < 8) errors.push(name + ': listening services missing');
    if (/songs\/(?:gator-bob|one-more-angel)\//.test(name)) {
      const required = ['spotify', 'applemusic', 'amazonmusic', 'youtubemusic', 'tidal', 'qobuz', 'iheartradio', 'amazon'];
      if (name.includes('gator-bob')) required.push('youtube');
      for (const icon of required) if (!grid.includes('music-services.svg#' + icon + '"')) errors.push(name + ': missing listening service ' + icon);
    }
    if (new Set(serviceLinks.map(a => a.href)).size !== serviceLinks.length) errors.push(name + ': duplicate service URLs');
    if (/Read the Story<\/a>/i.test(html)) errors.push(name + ': short story button returned');
    if (!hub && (html.match(/class="button primary"[^>]*>Read the Full Story<\/a>/g) || []).length !== 1) errors.push(name + ': expected one full story action');
    if (/distrokid\.com\/dashboard|<iframe/i.test(html) || (!upcoming && /distrokid\.com\/hyperfollow/i.test(html))) errors.push(name + ': unexpected redirect service or embedded player');
    if (!html.includes('Ridgeworn Records') || !/Website release v\d+\.\d+\.\d+/.test(html)) errors.push(name + ': footer credits/version missing');
    if (expectedVersion && !html.includes('Website release v' + expectedVersion)) errors.push(name + ': expected website release v' + expectedVersion);
  }
  for (const required of ['index.html', 'songs/caught-in-the-rise/index.html', 'songs/gator-bob/index.html', 'songs/one-more-angel/index.html']) {
    if (!pages.has(resolve(root, required))) errors.push('Required page missing: ' + required);
  }
  for (const [path, {html}] of pages) {
    const pageUrl = new URL(relative(root, path).split(sep).join('/'), 'https://audit.invalid/');
    for (const match of html.matchAll(/<(?:a|img|script|link|use|audio|source)\b[^>]*>/g)) {
      const a = attrs(match[0]);
      for (const key of ['href','src']) {
        if (!(key in a)) continue;
        const value = a[key];
        if (!value || /^(?:javascript:|data:)/i.test(value)) {errors.push(relative(root,path) + ': unsafe or empty URL'); continue;}
        const url = new URL(value, pageUrl);
        if (url.origin !== pageUrl.origin) continue;
        internalReferences++;
        let target = resolve(root, '.' + decodeURIComponent(url.pathname));
        if (!target.startsWith(root + sep) && target !== root) {errors.push('Reference escapes site root');continue;}
        try {if ((await stat(target)).isDirectory()) target = resolve(target,'index.html'); await stat(target);}
        catch {errors.push(relative(root,path) + ': missing ' + value);continue;}
        if (url.hash) {
          const id = decodeURIComponent(url.hash.slice(1));
          const targetIds = pages.get(target)?.ids || new Set([...(await readFile(target,'utf8')).matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]));
          if (!targetIds.has(id)) errors.push(relative(root,path) + ': broken fragment ' + value);
        }
      }
    }
  }
  const caughtPages = ['songs/caught-in-the-rise/index.html'];
  const grids = caughtPages.map(name => {
    const html = pages.get(resolve(root,name))?.html || '';
    const actual = [...html.matchAll(/<a\b[^>]*data-service="[^"]+"[^>]*>/g)].map(m=>attrs(m[0]));
    const services = new Map(actual.map(link => [link['data-service'], link.href]));
    if (services.size !== actual.length) errors.push(name + ': duplicate listening service');
    for (const [service, pattern] of Object.entries(caughtServices)) {
      const url = services.get(service);
      if (!url) errors.push(name + ': missing listening service ' + service);
      else if (!pattern.test(url)) errors.push(name + ': invalid direct URL for ' + service);
    }
    return services;
  });
  const feature = pages.get(resolve(root, 'index.html'))?.html || '';
  const christmasPage = pages.get(resolve(root, 'songs/back-when-christmas-was-bigger-than-the-world/index.html'))?.html || '';
  const sleeves = [...feature.matchAll(/<article class="sleeve"><a href="\.\/songs\/([^"]+)\/">/g)].map(m=>m[1]);
  if (sleeves.join(',') !== 'christmas-in-a-cardboard-box,jingle-bells-fer-evry-left-out-soul,back-when-christmas-was-bigger-than-the-world') errors.push('Holiday collection missing or out of order');
  if (!christmasPage.includes('back-when-christmas-was-bigger-than-the-world-preview.m4a')) errors.push('Christmas preview missing');
  if (errors.length) throw new Error('Site audit failed:\n' + errors.join('\n'));
  const result = {directory, pages:htmlFiles.length, internalReferences, featuredServices:grids[0].size, errors:0};
  console.log(JSON.stringify(result));
  return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await auditSite(process.argv[2] || 'public');
