'use strict';

// Public Motchill catalogue adapter. No upstream account, cookie, API key or video-byte proxy.
const dns = require('node:dns/promises');
const net = require('node:net');
const { filterAds, ordinaryPlaylist, filterableHost } = require('./hls-ads');
const SITE = 'https://motchillko.com';
const PREFIX = 'tp--';
const SLUG = /^[a-zA-Z0-9_-]{1,176}$/;
const TOKEN = /^[a-zA-Z0-9_-]{4,512}$/;
const ORIGIN = 'https://khophimqd.vercel.app';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
class SourceError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function positive(value, fallback, max) {
  if (value == null || value === '') return fallback;
  if (!/^\d+$/.test(String(value)) || +value < 1 || +value > max) throw new SourceError(400, 'Tham số không hợp lệ.');
  return +value;
}
function secureUrl(raw, base) {
  try {
    const u = base ? new URL(raw, base) : new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password || u.port || net.isIP(u.hostname) || !u.hostname.includes('.') || /(?:^|\.)(?:localhost|local|internal|test|invalid)$/.test(u.hostname)) return '';
    return u.href;
  } catch (_) { return ''; }
}
function image(raw) {
  if (!raw) return '';
  const u = secureUrl(raw, SITE);
  if (!u) return '';
  const host = new URL(u).hostname;
  return host === 'motchillko.com' || host.endsWith('.motchillko.com') ? u : '';
}
function decodeHtml(raw) {
  if (!raw) return '';
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…' };
  return String(raw)
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&([a-z]+);/gi, (m, k) => named[k.toLowerCase()] ?? m)
    .replace(/\s+/g, ' ')
    .normalize('NFC')
    .trim();
}
function langKeysFromText(text) {
  const norm = String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const keys = [];
  if (/vietsub/.test(norm)) keys.push('vs');
  if (/long\s*tieng/.test(norm)) keys.push('lt');
  if (/thuyet\s*minh/.test(norm)) keys.push('tm');
  return keys;
}
function encodeStreamToken(movieSlug, epSlug, serverKey) {
  return Buffer.from(movieSlug + '/' + epSlug + '/' + serverKey, 'utf8').toString('base64url');
}
function decodeStreamToken(token) {
  if (!TOKEN.test(token)) throw new SourceError(400, 'Tập phim không hợp lệ.');
  let decoded;
  try { decoded = Buffer.from(token, 'base64url').toString('utf8'); } catch (_) { throw new SourceError(400, 'Tập phim không hợp lệ.'); }
  const parts = decoded.split('/');
  if (parts.length !== 3 || !SLUG.test(parts[0]) || !SLUG.test(parts[1]) || !/^[a-zA-Z0-9_-]{1,32}$/.test(parts[2])) {
    throw new SourceError(400, 'Tập phim không hợp lệ.');
  }
  return { movieSlug: parts[0], epSlug: parts[1], serverKey: parts[2] };
}
function parseItems(html) {
  const items = [];
  const seen = new Set();
  const re = /<li class="item[^"]*">([\s\S]*?)<\/li>/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const block = m[1];
    const rawSlug = block.match(/href="(?:https?:\/\/motchillko\.com)?\/phim\/([a-zA-Z0-9_-]+)\/?"/)?.[1];
    if (!rawSlug || !SLUG.test(rawSlug) || seen.has(rawSlug)) continue;
    seen.add(rawSlug);
    const label = decodeHtml(block.match(/<span class="label[^"]*">([\s\S]*?)<\/span>/)?.[1] || '');
    const rawImg = block.match(/data-original="([^"]+)"/)?.[1] || block.match(/src="([^"]+)"/)?.[1] || '';
    const imgTitle = decodeHtml(block.match(/<img[^>]*title="([^"]+)"/)?.[1] || '');
    const rawTitle = decodeHtml(
      block.match(/<div class="name">[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/)?.[1] ||
      block.match(/title="([^"]+)"/)?.[1] ||
      rawSlug
    );
    const ym = rawTitle.match(/\s+((?:19|20)\d{2})$/);
    const year = ym ? Number(ym[1]) : 0;
    const name = imgTitle || (ym ? rawTitle.slice(0, ym.index).trim() : rawTitle);
    const langMatch = label.match(/(?:Vietsub|Thuyết Minh|Lồng Tiếng)(?:\s*\+\s*(?:Vietsub|Thuyết Minh|Lồng Tiếng))*/i);
    const lang = langMatch ? langMatch[0].trim() : '';
    const episodeCurrent = label.replace(/\s*(?:Vietsub|Thuyết Minh|Lồng Tiếng)(?:\s*\+\s*(?:Vietsub|Thuyết Minh|Lồng Tiếng))*/gi, '').trim();
    const poster = image(rawImg);
    items.push({
      _id: rawSlug,
      slug: PREFIX + rawSlug,
      name: name || rawSlug,
      origin_name: '',
      content: '',
      type: /^Full\b/i.test(episodeCurrent) ? 'single' : 'series',
      status: /^Hoàn\s*Tất|^Full\b/i.test(episodeCurrent) ? 'completed' : 'ongoing',
      year,
      quality: 'HD',
      lang,
      time: '',
      lang_keys: langKeysFromText(label),
      episode_current: episodeCurrent,
      episode_total: '',
      poster_url: poster,
      thumb_url: poster,
      modified: { time: '' },
      category: [],
      country: [],
      actor: [],
      director: [],
      tmdb: { id: '', type: '', vote_average: 0, vote_count: null },
      imdb: { id: '', vote_average: 0, vote_count: null }
    });
  }
  return items;
}
function parsePagination(html, page, limit = 24, itemCount = 0) {
  const nums = [...html.matchAll(/<(?:a|span)[^>]*class="[^"]*page-numbers[^"]*"[^>]*>(\d+)<\/(?:a|span)>/g)].map(m => Number(m[1])).filter(n => Number.isFinite(n) && n > 0);
  const totalPages = nums.length ? Math.max(page, ...nums) : (itemCount > 0 ? page : 1);
  return {
    currentPage: page,
    totalPages,
    totalItems: totalPages === 1 ? itemCount : totalPages * limit,
    totalItemsPerPage: limit
  };
}
function parseDetail(html, rawSlug) {
  const titleMatch = html.match(/<h1[^>]*>[\s\S]*?<span class="title">([\s\S]*?)<\/span>/);
  if (!titleMatch) throw new SourceError(404, 'Không tìm thấy phim tại Motchill.');
  const name = decodeHtml(titleMatch[1]);
  const realRaw = decodeHtml(html.match(/<span class="real-name">([\s\S]*?)<\/span>/)?.[1] || '');
  const ym = realRaw.match(/\((\d{4})\)\s*$/);
  let year = ym ? Number(ym[1]) : 0;
  const originName = ym ? realRaw.slice(0, ym.index).trim() : realRaw;
  const posterRaw = html.match(/<div class="poster">[\s\S]*?<img[^>]*src="([^"]+)"/)?.[1] || '';
  const poster = image(posterRaw);
  const content = decodeHtml(html.match(/<div id="info-film">[\s\S]*?<div class="tab">([\s\S]*?)<\/div>/)?.[1] || '');
  const fields = {};
  for (const m of html.matchAll(/<dt>([^<]+)<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/g)) {
    const key = decodeHtml(m[1]).replace(/:$/, '').toLowerCase();
    fields[key] = m[2];
  }
  const statusText = decodeHtml(fields['trạng thái'] || '');
  const lang = decodeHtml(fields['ngôn ngữ'] || '') || (statusText.match(/(?:Vietsub|Thuyết Minh|Lồng Tiếng)(?:\s*\+\s*(?:Vietsub|Thuyết Minh|Lồng Tiếng))*/i)?.[0] || '');
  const episodeCurrent = statusText.replace(/\s*(?:Vietsub|Thuyết Minh|Lồng Tiếng)(?:\s*\+\s*(?:Vietsub|Thuyết Minh|Lồng Tiếng))*/gi, '').trim();
  const episodeTotal = decodeHtml(fields['số tập'] || '').replace(/[^\d]/g, '');
  const time = decodeHtml(fields['thời lượng'] || '');
  const tinhTrang = decodeHtml(fields['tình trạng'] || '');
  const yearField = Number(decodeHtml(fields['năm sản xuất'] || '').replace(/[^\d]/g, '')) || 0;
  if (yearField) year = yearField;
  const extractLinks = (fragment, pattern) => {
    const out = [];
    for (const m of (fragment || '').matchAll(/<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
      const label = decodeHtml(m[2]);
      if (!label || /đang cập nhật/i.test(label)) continue;
      const slug = m[1].match(pattern)?.[1] || '';
      out.push({ id: slug || label, name: label, slug });
    }
    return out;
  };
  const category = extractLinks(fields['thể loại'], /\/the-loai\/([^/"]+)/);
  const country = extractLinks(fields['quốc gia'], /\/quoc-gia\/([^/"]+)/);
  const director = extractLinks(fields['đạo diễn'], /\/dao-dien\/([^/"]+)/).map(x => x.name);
  const actor = extractLinks(fields['diễn viên'], /\/dien-vien\/([^/"]+)/).map(x => x.name);
  const watchMatch = html.match(/href="(?:https?:\/\/motchillko\.com)?(\/xem-phim\/[^"]+)"/);
  const watchPath = watchMatch ? watchMatch[1] : '';
  const isSingle = /^Full\b/i.test(episodeCurrent) || episodeTotal === '1' || /\/tap-full-sv-/i.test(watchPath);
  return {
    watchPath,
    movie: {
      _id: rawSlug,
      slug: PREFIX + rawSlug,
      name: name || rawSlug,
      origin_name: originName,
      content,
      type: isSingle ? 'single' : 'series',
      status: /hoàn thành|hoàn tất|full/i.test(tinhTrang || statusText) ? 'completed' : 'ongoing',
      year,
      quality: 'HD',
      lang,
      time,
      lang_keys: langKeysFromText(lang + ' ' + statusText),
      episode_current: episodeCurrent,
      episode_total: episodeTotal,
      poster_url: poster,
      thumb_url: poster,
      modified: { time: '' },
      category,
      country,
      actor,
      director,
      tmdb: { id: '', type: '', vote_average: 0, vote_count: null },
      imdb: { id: '', vote_average: 0, vote_count: null }
    }
  };
}
function parseWatchPage(html, movieSlug) {
  const groups = [];
  const boxRe = /<div class="control-box clear">[\s\S]*?<div class="server-episode-block">([\s\S]*?)<\/div>[\s\S]*?<div class="list-episode">([\s\S]*?)<\/div>/g;
  let m;
  while ((m = boxRe.exec(html)) !== null) {
    const label = decodeHtml(m[1]).replace(/:+$/, '').trim() || 'Vietsub';
    const episodes = [];
    const seen = new Set();
    for (const ep of m[2].matchAll(/<a[^>]*href="(?:https?:\/\/motchillko\.com)?\/xem-phim\/([^"\/]+)\/([^"\/]+)\/?"[^>]*>([\s\S]*?)<\/a>/g)) {
      if (ep[1] !== movieSlug || !SLUG.test(ep[2]) || seen.has(ep[2])) continue;
      seen.add(ep[2]);
      episodes.push({ epSlug: ep[2], name: decodeHtml(ep[3]) || ep[2] });
    }
    if (episodes.length) groups.push({ label, episodes });
  }
  const servers = [];
  for (const s of html.matchAll(/<a[^>]*class="[^"]*streaming-server[^"]*"[^>]*>([\s\S]*?)<\/a>/g)) {
    const tag = s[0];
    const type = tag.match(/data-type="([^"]+)"/)?.[1] || '';
    const source = tag.match(/data-source="([^"]+)"/)?.[1] || '';
    const link = tag.match(/data-link="([^"]+)"/)?.[1] || '';
    const sub = tag.match(/data-subtitle="([^"]+)"/)?.[1] || '';
    const name = decodeHtml(s[1]);
    if (type && source && link) servers.push({ name: name || source, type, source, link, subtitle: sub });
  }
  return { groups, servers };
}
function hlsQuote(value) { return String(value).replace(/["\r\n\\]/g, ''); }
function absolutePlaylist(body, base) {
  function resource(uri) {
    const resolved = secureUrl(new URL(uri, base).href);
    if (!resolved) throw new SourceError(502, 'Địa chỉ trong danh sách phát không hợp lệ.');
    return resolved;
  }
  return body.split(/\r?\n/).map(line => {
    if (line && !line.startsWith('#')) return resource(line.trim());
    return line.replace(/URI="([^"]+)"/g, (_, uri) => 'URI="' + resource(uri) + '"');
  }).join('\n');
}
function withSubtitles(body, sourceUrl, subtitles, streamBase) {
  if (!body.trimStart().startsWith('#EXTM3U')) throw new SourceError(502, 'Server trả về danh sách phát không hợp lệ.');
  // DRM/encrypted media stays with its provider; this adapter handles ordinary HLS only.
  if (/^#EXT-X-(?:SESSION-)?KEY:.*METHOD=(?!NONE)/m.test(body)) throw new SourceError(502, 'Nguồn phát mã hóa này chưa được hỗ trợ.');
  const tracks = subtitles.map((s, i) => '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="kho-sub",NAME="' + hlsQuote(s.label) + '",LANGUAGE="' + hlsQuote(s.lang) + '",DEFAULT=' + ((s.lang === 'vi' || s.lang === 'vie') ? 'YES' : 'NO') + ',AUTOSELECT=YES,URI="' + streamBase + '/subtitle-' + i + '.m3u8"');
  const absolute = absolutePlaylist(body, sourceUrl);
  if (!tracks.length) return absolute;
  if (/^#EXT-X-STREAM-INF:/m.test(absolute)) {
    // Keep the provider's subtitle groups when it already has them.
    if (/^#EXT-X-STREAM-INF:.*SUBTITLES=/m.test(absolute)) return absolute;
    return absolute.replace('#EXTM3U', '#EXTM3U\n' + tracks.join('\n')).replace(/^(#EXT-X-STREAM-INF:[^\r\n]*)/gm, '$1,SUBTITLES="kho-sub"');
  }
  return '#EXTM3U\n#EXT-X-VERSION:3\n' + tracks.join('\n') + '\n#EXT-X-STREAM-INF:BANDWIDTH=6000000,SUBTITLES="kho-sub"\n' + sourceUrl + '\n';
}
function isPrivate(address) {
  if (net.isIP(address) === 4) {
    const [a, b] = address.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168 || a === 100 && b >= 64 && b <= 127 || a >= 224;
  }
  const a = address.toLowerCase();
  return a === '::' || a === '::1' || a.startsWith('fc') || a.startsWith('fd') || a.startsWith('fe8') || a.startsWith('fe9') || a.startsWith('fea') || a.startsWith('feb') || a.startsWith('::ffff:');
}
function createSource({ fetchImpl = fetch, lookup = dns.lookup, origin = ORIGIN, now = Date.now } = {}) {
  const cache = new Map(), flights = new Map();
  let cacheBytes = 0, active = 0;
  async function cached(key, ttl, work) {
    const hit = cache.get(key);
    if (hit && hit.until > now()) return hit.value;
    if (flights.has(key)) return flights.get(key);
    if (active >= 24) throw new SourceError(503, 'Nguồn phim đang bận. Vui lòng thử lại.');
    active++;
    const promise = (async () => {
      const value = await work(), size = Buffer.byteLength(JSON.stringify(value));
      if (cache.has(key)) { cacheBytes -= cache.get(key).size; cache.delete(key); }
      while (cache.size >= 100 || cacheBytes + size > 12 * 1024 * 1024) {
        const first = cache.keys().next().value;
        if (first === undefined) break;
        cacheBytes -= cache.get(first).size; cache.delete(first);
      }
      if (size < 2 * 1024 * 1024) { cache.set(key, { value, size, until: now() + ttl }); cacheBytes += size; }
      return value;
    })().finally(() => { flights.delete(key); active--; });
    flights.set(key, promise); return promise;
  }
  async function read(url, { media = false, maxBytes = 2 * 1024 * 1024, timeoutMs = 12000 } = {}) {
    for (let redirects = 0; redirects < 4; redirects++) {
      if (media) {
        const safe = secureUrl(url);
        if (!safe) throw new SourceError(502, 'Địa chỉ nguồn phát không hợp lệ.');
        const records = await lookup(new URL(safe).hostname, { all: true });
        if (!records.length || records.some(x => isPrivate(x.address))) throw new SourceError(502, 'Địa chỉ nguồn phát không được hỗ trợ.');
      }
      const response = await fetchImpl(url, {
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          Accept: media ? 'application/vnd.apple.mpegurl,text/plain' : 'text/html,application/xhtml+xml,application/json',
          'User-Agent': USER_AGENT
        }
      });
      if (response.status >= 300 && response.status < 400) {
        const next = new URL(response.headers.get('location') || '', url);
        if (!media && next.origin !== new URL(SITE).origin) throw new SourceError(502, 'Nguồn phim chuyển hướng không hợp lệ.');
        url = next.href; continue;
      }
      if (!response.ok) {
        const error = new SourceError(response.status === 404 ? 404 : 502, media ? 'Server phát đang lỗi. Vui lòng chọn server khác.' : 'Motchill chưa trả được dữ liệu. Vui lòng thử lại hoặc chọn server khác.');
        error.upstreamStatus = response.status;
        throw error;
      }
      if (Number(response.headers.get('content-length')) > maxBytes) throw new SourceError(502, 'Dữ liệu nguồn vượt giới hạn.');
      const reader = response.body.getReader(), chunks = []; let size = 0;
      try {
        for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.byteLength; if (size > maxBytes) throw new SourceError(502, 'Dữ liệu nguồn vượt giới hạn.'); chunks.push(Buffer.from(value)); }
      } finally { await reader.cancel().catch(() => {}); }
      return { body: Buffer.concat(chunks).toString('utf8'), url };
    }
    throw new SourceError(502, 'Nguồn phim chuyển hướng quá nhiều lần.');
  }
  async function pageHtml(path, ttl = 90000) {
    return cached('page:' + path, ttl, async () => (await read(SITE + path, { maxBytes: 1024 * 1024 })).body);
  }
  async function resolve(token) {
    const { movieSlug, epSlug, serverKey } = decodeStreamToken(token);
    return cached('stream:' + token, 20000, async () => {
      const { body } = await read(SITE + '/xem-phim/' + movieSlug + '/' + epSlug + '/', { maxBytes: 1024 * 1024 });
      const { servers } = parseWatchPage(body, movieSlug);
      const m3u8Servers = servers.filter(s => s.type === 'm3u8');
      const selected = m3u8Servers.find(s => s.source === serverKey);
      if (!selected) throw new SourceError(502, 'Server này chưa cung cấp HLS cho tập này. Hãy chọn server khác.');
      const url = secureUrl(selected.link);
      if (!url || !/\.m3u8$/i.test(new URL(url).pathname)) throw new SourceError(502, 'Server này chưa cung cấp HLS công khai.');
      const subUrl = selected.subtitle ? secureUrl(selected.subtitle) : '';
      const subtitles = subUrl && /\.vtt$/i.test(new URL(subUrl).pathname) ? [{ lang: 'vi', label: 'Tiếng Việt', url: subUrl }] : [];
      return { url, subtitles };
    });
  }
  async function playlist(url) {
    return cached('manifest:' + url, 15000, async () => {
      const result = await read(url, { media: true, maxBytes: 1024 * 1024, timeoutMs: 6500 });
      if (!result.body.trimStart().startsWith('#EXTM3U')) throw new SourceError(502, 'Server trả về danh sách phát không hợp lệ.');
      return result;
    });
  }
  function playlistLinks(body, url) {
    const links = [];
    if (!/^#EXT-X-STREAM-INF:/m.test(body)) return links;
    // Separate audio/subtitle tracks need coordinated timeline edits.
    if (/^#EXT-X-MEDIA:.*\bURI=/m.test(body)) throw new SourceError(502, 'Giữ nguyên danh sách có track riêng.');
    const add = uri => {
      const target = secureUrl(new URL(uri, url).href);
      if (!target || !/\.m3u8$/i.test(new URL(target).pathname)) throw new SourceError(502, 'Danh sách chất lượng không hợp lệ.');
      if (!links.includes(target)) links.push(target);
      if (links.length > 32) throw new SourceError(502, 'Danh sách chất lượng vượt giới hạn.');
    };
    for (const raw of body.split(/\r?\n/)) {
      const line = raw.trim();
      if (line && !line.startsWith('#')) add(line);
      else for (const match of line.matchAll(/URI="([^"]+)"/g)) add(match[1]);
    }
    return links;
  }
  async function filteredStream(token, indices, isIndex) {
    const data = await resolve(token), base = origin + '/source/stream/' + token;
    if (!filterableHost(data.url) || data.subtitles.length) {
      if (!isIndex) throw new SourceError(404, 'Không có danh sách phát này.');
      return null;
    }
    let url = data.url, result;
    for (let depth = 0; depth <= indices.length; depth++) {
      // If a CDN rejects a server-side read, preserve the original device path.
      try { result = await playlist(url); } catch (error) {
        console.warn('Optional HLS filter read failed', JSON.stringify({ host: new URL(url).hostname, status: error.upstreamStatus || null, error: error.name }));
        if (error.upstreamStatus === 404) throw new SourceError(404, 'Luồng phát không tồn tại trên server này.');
        if (depth !== indices.length) throw new SourceError(502, 'Chưa tải được danh sách chất lượng.');
        return { redirect: url };
      }
      if (depth === indices.length) break;
      const links = playlistLinks(result.body, result.url);
      url = links[indices[depth]];
      if (!url) throw new SourceError(404, 'Không có danh sách chất lượng này.');
    }
    if (!ordinaryPlaylist(result.body)) return { redirect: result.url };
    let links;
    try { links = playlistLinks(result.body, result.url); }
    catch (_) { return { redirect: result.url }; }
    if (links.length && indices.length >= 3) return { redirect: result.url };
    const filtered = filterAds(result.body, result.url);
    if (!links.length && !filtered.removed) return { redirect: result.url };
    let body = absolutePlaylist(filtered.body, result.url);
    const childUrl = i => base + '/playlist-' + [...indices, i].join('-') + '.m3u8';
    if (links.length) {
      // Children are selected by bounded indices into the provider's manifest.
      // No caller-supplied URL is accepted or proxied; media bytes stay on CDN.
      body = body.split('\n').map(line => {
        if (line && !line.startsWith('#')) return childUrl(links.indexOf(line));
        return line.replace(/URI="([^"]+)"/g, (_, uri) => 'URI="' + childUrl(links.indexOf(uri)) + '"');
      }).join('\n');
    }
    return { hls: body };
  }
  async function detail(slug, audio = '') {
    if (audio && !['lt', 'tm'].includes(audio)) throw new SourceError(400, 'Âm thanh không hợp lệ.');
    if (!slug.startsWith(PREFIX)) throw new SourceError(410, 'Nguồn cũ đã ngừng dùng. Tìm lại phim trên Tủ Phim.');
    const upstream = slug.slice(PREFIX.length);
    if (!SLUG.test(upstream)) throw new SourceError(400, 'Phim không hợp lệ.');
    const detailHtml = await pageHtml('/phim/' + upstream + '/', 15000);
    const { movie: normalized, watchPath } = parseDetail(detailHtml, upstream);
    let playable = [];
    if (watchPath) {
      const cleanWatchPath = watchPath.replace(/^https?:\/\/motchillko\.com/, '');
      const firstWatchHtml = await pageHtml(cleanWatchPath, 15000);
      const firstParsed = parseWatchPage(firstWatchHtml, upstream);
      const firstEpSlug = cleanWatchPath.match(/\/xem-phim\/[^/]+\/([^/]+)/)?.[1] || '';
      const groups = firstParsed.groups.length
        ? firstParsed.groups
        : (firstEpSlug && firstParsed.servers.some(s => s.type === 'm3u8')
          ? [{ label: 'Vietsub', episodes: [{ epSlug: firstEpSlug, name: 'Full' }] }]
          : []);
      const groupServers = await Promise.all(groups.slice(0, 16).map(async group => {
        const ep0 = group.episodes[0];
        let parsed = firstParsed;
        if (ep0 && ep0.epSlug !== firstEpSlug) {
          try {
            const html = await pageHtml('/xem-phim/' + upstream + '/' + ep0.epSlug + '/', 15000);
            parsed = parseWatchPage(html, upstream);
          } catch (_) { parsed = { servers: [] }; }
        }
        const m3u8Servers = parsed.servers.filter(s => s.type === 'm3u8');
        return m3u8Servers.map(srv => ({
          server_name: group.label + ' (' + srv.name + ')',
          server_data: group.episodes.slice(0, 5000).map(ep => ({
            name: ep.name,
            slug: ep.epSlug,
            filename: ep.name,
            link_m3u8: origin + '/source/stream/' + encodeStreamToken(upstream, ep.epSlug, srv.source) + '/index.m3u8',
            link_embed: ''
          }))
        }));
      }));
      playable = groupServers.flat().filter(s => s.server_data.length);
    }
    const matchesAudio = server => {
      const name = server.server_name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      return audio === 'lt' ? /\[\s*lt\s*\]|long\s*tieng/.test(name) : audio === 'tm' && /\[\s*tm\s*\]|thuyet\s*minh/.test(name);
    };
    playable.sort((a, b) => Number(matchesAudio(b)) - Number(matchesAudio(a)));
    if (audio) {
      normalized.audio_preference = audio;
      if (!playable.some(matchesAudio)) normalized.audio_notice = 'Chưa thấy server ghi nhãn ' + (audio === 'lt' ? 'Lồng tiếng' : 'Thuyết minh') + ' trong nguồn phát hiện tại. Bạn có thể chọn server khác.';
    }
    return { status: true, source: 'motchill', audio: audio || undefined, movie: normalized, episodes: playable };
  }
  async function list(path, query) {
    const page = positive(query.get('page'), 1, 100000);
    const limit = positive(query.get('limit'), 24, 60);
    const clean = path.replace(/^v1\/api\//, '');
    let audioKey = '';
    let upstreamPath = '';
    if (clean === 'tim-kiem') {
      const keyword = (query.get('keyword') || '').trim();
      if (!keyword || keyword.length > 200) throw new SourceError(400, 'Từ khóa không hợp lệ.');
      upstreamPath = (page > 1 ? '/page/' + page + '/' : '/') + '?s=' + encodeURIComponent(keyword);
    } else if (/^(the-loai|quoc-gia)\/[a-z0-9-]+$/.test(clean)) {
      upstreamPath = '/' + clean + (page > 1 ? '/page/' + page + '/' : '/');
    } else {
      const category = clean.replace(/^danh-sach\//, '');
      const audioCategories = { 'phim-long-tieng': 'lt', 'phim-thuyet-minh': 'tm' };
      const categoryPaths = {
        'phim-moi': '/phim/',
        'phim-moi-cap-nhat': '/phim/',
        'phim-bo': '/danh-sach/phim-bo/',
        'phim-le': '/danh-sach/phim-le/',
        'phim-chieu-rap': '/danh-sach/phim-chieu-rap/',
        'hoat-hinh': '/danh-sach/hoat-hinh/',
        'tv-shows': '/danh-sach/tv-shows/'
      };
      if (audioCategories[category]) audioKey = audioCategories[category];
      else if (categoryPaths[category]) upstreamPath = categoryPaths[category] + (page > 1 ? 'page/' + page + '/' : '');
      else throw new SourceError(404, 'Danh mục không được hỗ trợ.');
    }
    if (audioKey) {
      const batchSize = 5;
      const startPage = (page - 1) * batchSize + 1;
      const pages = await Promise.all(
        Array.from({ length: batchSize }, (_, i) => {
          const p = startPage + i;
          return pageHtml('/phim/' + (p > 1 ? 'page/' + p + '/' : '')).catch(() => '');
        })
      );
      const seen = new Set();
      const collected = [];
      let maxUpstreamPages = startPage;
      for (const html of pages) {
        if (!html) continue;
        const pag = parsePagination(html, startPage, 24);
        if (pag.totalPages > maxUpstreamPages) maxUpstreamPages = pag.totalPages;
        for (const item of parseItems(html)) {
          if (!item.lang_keys.includes(audioKey) || seen.has(item.slug)) continue;
          seen.add(item.slug);
          collected.push({ ...item, audio_preference: audioKey });
        }
      }
      const items = collected.slice(0, limit);
      const totalPages = Math.max(page, Math.ceil(maxUpstreamPages / batchSize));
      const pagination = { currentPage: page, totalPages, totalItems: totalPages * limit, totalItemsPerPage: limit };
      return { status: true, source: 'motchill', audio: audioKey, items, pagination, data: { items, params: { pagination } } };
    }
    const html = await pageHtml(upstreamPath);
    const parsed = parseItems(html);
    const items = parsed.slice(0, limit);
    const pagination = parsePagination(html, page, 24, items.length);
    return { status: true, source: 'motchill', items, pagination, data: { items, params: { pagination } } };
  }
  return async function route(path, query = new URLSearchParams()) {
    path = String(path || '').replace(/^\/+|\/+$/g, '');
    if (path.length > 512 || /[\\\x00-\x20]/.test(path)) throw new SourceError(400, 'Đường dẫn không hợp lệ.');
    if (path.startsWith('phim/')) return { json: await detail(path.slice(5), query.get('audio') || '') };
    const stream = /^stream\/([a-zA-Z0-9_-]+)\/(index|subtitle-\d+|playlist(?:-\d{1,2}){1,3})\.m3u8$/.exec(path);
    if (stream) {
      const data = await resolve(stream[1]), base = origin + '/source/stream/' + stream[1];
      if (stream[2].startsWith('playlist')) {
        const indices = stream[2].split('-').slice(1).map(Number);
        if (indices.some(i => i > 31)) throw new SourceError(404, 'Không có danh sách chất lượng này.');
        return filteredStream(stream[1], indices, false);
      }
      if (stream[2] !== 'index') {
        const track = data.subtitles[+stream[2].slice(9)];
        if (!track) throw new SourceError(404, 'Không có phụ đề này.');
        return { hls: '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:86400\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:86400.000,\n' + track.url + '\n#EXT-X-ENDLIST\n' };
      }
      const filtered = await filteredStream(stream[1], [], true);
      if (filtered) return filtered;
      // Let the viewer request unmodified streams directly. Some public CDNs
      // serve devices but return404 to a serverless data-centre fetch.
      if (!data.subtitles.length) return { redirect: data.url };
      const result = await cached('manifest:' + stream[1], 15000, () => read(data.url, { media: true, maxBytes: 1024 * 1024 }));
      return { hls: withSubtitles(result.body, result.url, data.subtitles, base) };
    }
    return { json: await list(path, query) };
  };
}
module.exports = { createSource, SourceError, parseItems, parseDetail, parseWatchPage, encodeStreamToken, decodeStreamToken, withSubtitles, secureUrl, isPrivate };
