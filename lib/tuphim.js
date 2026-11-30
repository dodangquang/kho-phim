'use strict';

// Public Motchill catalogue adapter with mirror & secondary API fallback.
// No upstream account, cookie, API key or video-byte proxy.
const dns = require('node:dns/promises');
const net = require('node:net');
const { filterAds, ordinaryPlaylist, filterableHost } = require('./hls-ads');
const MOTCHILL_SITES = ['https://motchillko.com', 'https://motchilli.biz', 'https://motchillm.net'];
const MOTCHILL_HOSTS = new Set(MOTCHILL_SITES.map(u => new URL(u).hostname));
const PHIMAPI = 'https://phimapi.com';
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
function isMotchillHost(hostname) {
  for (const h of MOTCHILL_HOSTS) {
    if (hostname === h || hostname.endsWith('.' + h)) return true;
  }
  return false;
}
function image(raw, baseSite = MOTCHILL_SITES[0]) {
  if (!raw) return '';
  const u = secureUrl(raw, baseSite);
  if (!u) return '';
  const host = new URL(u).hostname;
  if (isMotchillHost(host) || host === 'phimimg.com' || host.endsWith('.phimimg.com')) return u;
  return '';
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
function parseItems(html, baseSite = MOTCHILL_SITES[0]) {
  const items = [];
  const seen = new Set();
  const re = /<li class="item[^"]*">([\s\S]*?)<\/li>/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const block = m[1];
    const rawSlug = block.match(/href="(?:https?:\/\/[a-z0-9.-]+)?\/phim\/([a-zA-Z0-9_-]+)\/?"/i)?.[1];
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
    const poster = image(rawImg, baseSite);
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
function parseDetail(html, rawSlug, baseSite = MOTCHILL_SITES[0]) {
  const titleMatch = html.match(/<h1[^>]*>[\s\S]*?<span class="title">([\s\S]*?)<\/span>/);
  if (!titleMatch) throw new SourceError(404, 'Không tìm thấy phim tại Motchill.');
  const name = decodeHtml(titleMatch[1]);
  const realRaw = decodeHtml(html.match(/<span class="real-name">([\s\S]*?)<\/span>/)?.[1] || '');
  const ym = realRaw.match(/\((\d{4})\)\s*$/);
  let year = ym ? Number(ym[1]) : 0;
  const originName = ym ? realRaw.slice(0, ym.index).trim() : realRaw;
  const posterRaw = html.match(/<div class="poster">[\s\S]*?<img[^>]*src="([^"]+)"/)?.[1] || '';
  const poster = image(posterRaw, baseSite);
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
  const watchMatch = html.match(/href="(?:https?:\/\/[a-z0-9.-]+)?(\/xem-phim\/[^"]+)"/i);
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
    for (const ep of m[2].matchAll(/<a[^>]*href="(?:https?:\/\/[a-z0-9.-]+)?\/xem-phim\/([^"\/]+)\/([^"\/]+)\/?"[^>]*>([\s\S]*?)<\/a>/gi)) {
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
function normalizePhimApiMovie(item) {
  if (!item || !SLUG.test(item.slug || '')) return null;
  const imgDomain = 'https://phimimg.com';
  const list = rows => (Array.isArray(rows) ? rows : []).map(x => ({ id: String(x.id || x.slug || ''), name: String(x.name || ''), slug: String(x.slug || '') }));
  const lang = String(item.lang || '');
  return {
    _id: String(item._id || item.slug),
    slug: PREFIX + item.slug,
    name: String(item.name || item.slug),
    origin_name: String(item.origin_name || ''),
    content: decodeHtml(item.content || ''),
    type: item.type === 'movie' ? 'single' : String(item.type || ''),
    status: String(item.status || ''),
    year: Number(item.year) || 0,
    quality: String(item.quality || 'HD'),
    lang,
    time: String(item.time || ''),
    lang_keys: langKeysFromText(lang),
    episode_current: String(item.episode_current || ''),
    episode_total: String(item.episode_total || ''),
    poster_url: image(item.poster_url, imgDomain),
    thumb_url: image(item.thumb_url || item.poster_url, imgDomain),
    modified: { time: String(item.modified?.time || '') },
    category: list(item.category),
    country: list(item.country),
    actor: Array.isArray(item.actor) ? item.actor.map(x => String(x || '')) : [],
    director: Array.isArray(item.director) ? item.director.map(x => String(x || '')) : [],
    tmdb: { id: String(item.tmdb?.id || ''), type: String(item.tmdb?.type || ''), vote_average: Number(item.tmdb?.vote_average) || 0, vote_count: item.tmdb?.vote_count == null ? null : Number(item.tmdb.vote_count) || 0 },
    imdb: { id: String(item.imdb?.id || ''), vote_average: Number(item.imdb?.vote_average) || 0, vote_count: item.imdb?.vote_count == null ? null : Number(item.imdb.vote_count) || 0 }
  };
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
function isChallengeHtml(html) {
  return /cf-browser-verification|cf_chl_opt|__cf_chl_|challenge-platform|Attention Required!\s*\|\s*Cloudflare|<title>\s*Just a moment\.{0,3}\s*<\/title>/i.test(String(html || ''));
}
function hasListContainer(html) {
  return /<div[^>]*class="[^"]*\blist-films\b/i.test(String(html || ''));
}
function extractStreamVsM3u8(raw) {
  const safe = secureUrl(raw);
  if (!safe) return '';
  try {
    const u = new URL(safe);
    if (!/^(?:[a-z0-9-]+\.)?streamvsmov\.com$/i.test(u.hostname)) return '';
    const m = /^\/video\/([a-zA-Z0-9_-]{8,64})\/?$/.exec(u.pathname);
    return m ? secureUrl(u.origin + '/stream/' + m[1] + '/master.m3u8') : '';
  } catch (_) {
    return '';
  }
}
function embedRank(raw) {
  const safe = secureUrl(raw);
  if (!safe) return 0;
  try {
    const u = new URL(safe);
    if (/^(?:[a-z0-9-]+\.)?streamvsmov\.com$/i.test(u.hostname) && /^\/video\/[a-zA-Z0-9_-]{8,64}\/?$/.test(u.pathname)) return 3;
    if (/^(?:[a-z0-9-]+\.)?streamc\.xyz$/i.test(u.hostname)) return 2;
    if (/^player\.phimapi\.com$/i.test(u.hostname) && u.pathname.startsWith('/player/')) return 1;
  } catch (_) {}
  return 0;
}
function isSafeEmbed(raw) {
  return embedRank(raw) > 0 ? secureUrl(raw) : '';
}
function selectBestEmbedServer(servers) {
  let best = null;
  let bestRank = 0;
  for (const s of Array.isArray(servers) ? servers : []) {
    if (!s || s.type !== 'embed') continue;
    const rank = embedRank(s.link);
    if (rank > bestRank) {
      bestRank = rank;
      best = { ...s, link: secureUrl(s.link) };
    }
  }
  return best;
}
function effectiveM3u8Servers(servers) {
  const m3u8 = (Array.isArray(servers) ? servers : []).filter(s => s && s.type === 'm3u8');
  if (!m3u8.some(s => s.source === 'vs')) {
    const embedVs = (Array.isArray(servers) ? servers : []).find(s => s && s.source === 'embed_vs' && extractStreamVsM3u8(s.link))
      || (Array.isArray(servers) ? servers : []).find(s => s && s.type === 'embed' && extractStreamVsM3u8(s.link));
    if (embedVs) {
      m3u8.push({
        name: embedVs.name || 'VIP #4',
        type: 'm3u8',
        source: embedVs.source || 'embed_vs',
        link: extractStreamVsM3u8(embedVs.link),
        subtitle: embedVs.subtitle || ''
      });
    }
  }
  const priority = s => (s.source === 'main' ? 3 : s.source === 'vs' ? 2 : s.source === 'embed_vs' ? 1 : 0);
  return m3u8.slice().sort((a, b) => priority(b) - priority(a));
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
  const cache = new Map(), flights = new Map(), linksCache = new Map();
  const LINKS_CACHE_TTL = 10 * 60 * 1000;
  let cacheBytes = 0, active = 0, activeSiteIndex = 0;
  function getCachedLinks(key) {
    const hit = linksCache.get(key);
    if (!hit) return null;
    if (hit.until <= now()) { linksCache.delete(key); return null; }
    return hit.links;
  }
  function setCachedLinks(key, links) {
    if (!links || !links.length) return;
    if (linksCache.has(key)) linksCache.delete(key);
    while (linksCache.size >= 200) {
      const first = linksCache.keys().next().value;
      if (first === undefined) break;
      linksCache.delete(first);
    }
    linksCache.set(key, { links, until: now() + LINKS_CACHE_TTL });
  }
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
  async function read(url, { media = false, maxBytes = 2 * 1024 * 1024, timeoutMs = 10000, blockedHosts = null, onVisit = null } = {}) {
    let allowedOrigin;
    try { allowedOrigin = new URL(url).origin; } catch (_) {
      const error = new SourceError(502, media ? 'Địa chỉ nguồn phát không hợp lệ.' : 'Địa chỉ nguồn không hợp lệ.');
      if (media) error.isSecurityError = true;
      throw error;
    }
    const deadline = now() + timeoutMs;
    const visitedUrls = new Set();
    const visitedHosts = new Set();
    for (let redirects = 0; redirects < 4; redirects++) {
      if (media) {
        const safe = secureUrl(url);
        if (!safe) {
          const error = new SourceError(502, 'Địa chỉ nguồn phát không hợp lệ.');
          error.isSecurityError = true;
          throw error;
        }
        const records = await lookup(new URL(safe).hostname, { all: true });
        if (!records.length || records.some(x => isPrivate(x.address))) {
          const error = new SourceError(502, 'Địa chỉ nguồn phát không được hỗ trợ.');
          error.isSecurityError = true;
          throw error;
        }
      }
      const currentHost = new URL(url).hostname;
      visitedUrls.add(url);
      visitedHosts.add(currentHost);
      if (onVisit) onVisit(currentHost);
      const remaining = deadline - now();
      if (remaining <= 0) throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      const response = await fetchImpl(url, {
        redirect: 'manual',
        signal: AbortSignal.timeout(Math.max(1, remaining)),
        headers: {
          Accept: media ? 'application/vnd.apple.mpegurl,text/plain' : 'text/html,application/xhtml+xml,application/json',
          'User-Agent': USER_AGENT
        }
      });
      if (response.status >= 300 && response.status < 400) {
        const loc = response.headers.get('location');
        if (!loc || !loc.trim()) throw new SourceError(502, 'Nguồn phim chuyển hướng không hợp lệ.');
        let next;
        try { next = new URL(loc, url); } catch (_) { throw new SourceError(502, 'Nguồn phim chuyển hướng không hợp lệ.'); }
        if (!media && next.origin !== allowedOrigin && !isMotchillHost(next.hostname)) throw new SourceError(502, 'Nguồn phim chuyển hướng không hợp lệ.');
        if (!media && blockedHosts && blockedHosts.has(next.hostname)) throw new SourceError(502, 'Mirror chuyển hướng về miền đang lỗi.');
        if (visitedUrls.has(next.href)) throw new SourceError(502, 'Nguồn phim chuyển hướng lặp.');
        url = next.href; continue;
      }
      if (!response.ok) {
        const error = new SourceError(response.status === 404 ? 404 : 502, media ? 'Server phát đang lỗi. Vui lòng chọn server khác.' : 'Nguồn phim chưa trả được dữ liệu. Vui lòng thử lại hoặc chọn server khác.');
        error.upstreamStatus = response.status;
        throw error;
      }
      if (Number(response.headers.get('content-length')) > maxBytes) throw new SourceError(502, 'Dữ liệu nguồn vượt giới hạn.');
      if (!response.body) return { body: '', url };
      const reader = response.body.getReader(), chunks = []; let size = 0;
      try {
        for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.byteLength; if (size > maxBytes) throw new SourceError(502, 'Dữ liệu nguồn vượt giới hạn.'); chunks.push(Buffer.from(value)); }
      } finally { await reader.cancel().catch(() => {}); }
      return { body: Buffer.concat(chunks).toString('utf8'), url };
    }
    throw new SourceError(502, 'Nguồn phim chuyển hướng quá nhiều lần.');
  }
  async function motchillFetch(path, validate = null) {
    let lastError = null;
    const failedHosts = new Set();
    const motchillDeadline = now() + 6000;
    for (let offset = 0; offset < MOTCHILL_SITES.length; offset++) {
      const remaining = motchillDeadline - now();
      if (offset > 0 && remaining <= 200) break;
      const idx = (activeSiteIndex + offset) % MOTCHILL_SITES.length;
      const site = MOTCHILL_SITES[idx];
      const siteHost = new URL(site).hostname;
      if (failedHosts.has(siteHost)) continue;
      const visited = new Set([siteHost]);
      try {
        const res = await read(site + path, {
          maxBytes: 1024 * 1024,
          timeoutMs: Math.min(3500, Math.max(1, remaining)),
          blockedHosts: failedHosts,
          onVisit: host => visited.add(host)
        });
        if (isChallengeHtml(res.body)) throw new SourceError(502, 'Nguồn phim yêu cầu xác minh.');
        if (validate && !validate(res)) throw new SourceError(502, 'Nguồn phim trả về trang không hợp lệ.');
        let finalOrigin = site;
        let finalIdx = idx;
        try {
          const finalUrl = new URL(res.url);
          if (isMotchillHost(finalUrl.hostname)) {
            finalOrigin = finalUrl.origin;
            const knownIdx = MOTCHILL_SITES.indexOf(finalOrigin);
            if (knownIdx >= 0) finalIdx = knownIdx;
          }
        } catch (_) {}
        activeSiteIndex = finalIdx;
        return { body: res.body, site: finalOrigin };
      } catch (error) {
        for (const host of visited) failedHosts.add(host);
        lastError = error;
      }
    }
    throw lastError || new SourceError(502, 'Không kết nối được các miền Motchill.');
  }
  async function pageHtml(path, ttl = 90000, validate = null) {
    return cached('page:' + path, ttl, () => motchillFetch(path, validate));
  }
  async function phimapiJson(path, ttl = 90000) {
    return cached('phimapi:' + path, ttl, async () => {
      const { body } = await read(PHIMAPI + path, { maxBytes: 2 * 1024 * 1024, timeoutMs: 3000 });
      let parsed;
      try { parsed = JSON.parse(body); } catch (_) { throw new SourceError(502, 'Nguồn phụ trả dữ liệu không hợp lệ.'); }
      if (!parsed || parsed.status === false) throw new SourceError(404, 'Không tìm thấy dữ liệu ở nguồn phụ.');
      return parsed;
    });
  }
  async function resolve(token) {
    const { movieSlug, epSlug, serverKey } = decodeStreamToken(token);
    return cached('stream:' + token, 20000, async () => {
      const backupMatch = /^bk-(\d+)-(\d+)$/.exec(epSlug);
      if (serverKey === 'phimapi' && backupMatch) {
        const data = await phimapiJson('/phim/' + movieSlug, 15000);
        const srv = (data.episodes || [])[Number(backupMatch[1])];
        const ep = (srv?.server_data || [])[Number(backupMatch[2])];
        const url = secureUrl(ep?.link_m3u8 || '');
        if (!url || !/\.m3u8$/i.test(new URL(url).pathname)) throw new SourceError(404, 'Không tìm thấy luồng phát dự phòng.');
        return { url, subtitles: [] };
      }
      const { body } = await motchillFetch('/xem-phim/' + movieSlug + '/' + epSlug + '/');
      const { servers } = parseWatchPage(body, movieSlug);
      const m3u8Servers = servers.filter(s => s.type === 'm3u8');
      let selected = m3u8Servers.find(s => s.source === serverKey);
      if (!selected && (serverKey === 'embed_vs' || serverKey === 'vs')) {
        const embedVs = servers.find(s => s.source === 'embed_vs' && extractStreamVsM3u8(s.link))
          || servers.find(s => s.type === 'embed' && extractStreamVsM3u8(s.link));
        if (embedVs) {
          selected = { ...embedVs, type: 'm3u8', link: extractStreamVsM3u8(embedVs.link) };
        } else if (serverKey === 'embed_vs') {
          selected = m3u8Servers.find(s => s.source === 'vs');
        }
      }
      if (!selected && serverKey !== 'main' && serverKey !== 'vs' && serverKey !== 'embed_vs') {
        const embedCandidate = servers.find(s => s.type === 'embed' && s.source === serverKey && extractStreamVsM3u8(s.link));
        if (embedCandidate) {
          selected = { ...embedCandidate, type: 'm3u8', link: extractStreamVsM3u8(embedCandidate.link) };
        }
      }
      if (!selected) throw new SourceError(502, 'Server này chưa cung cấp HLS cho tập này. Hãy chọn server khác.');
      const url = secureUrl(selected.link);
      if (!url || !/\.m3u8$/i.test(new URL(url).pathname)) throw new SourceError(502, 'Server này chưa cung cấp HLS công khai.');
      const rawSub = selected.subtitle || (serverKey === 'embed_vs' ? m3u8Servers.find(s => s.source === 'vs')?.subtitle : '') || '';
      const subUrl = rawSub ? secureUrl(rawSub) : '';
      const subtitles = subUrl && /\.vtt$/i.test(new URL(subUrl).pathname) ? [{ lang: 'vi', label: 'Tiếng Việt', url: subUrl }] : [];
      return { url, subtitles };
    });
  }
  async function resolveEmbed(token) {
    const { movieSlug, epSlug, serverKey } = decodeStreamToken(token);
    return cached('embed:' + token, 20000, async () => {
      const backupMatch = /^bk-(\d+)-(\d+)$/.exec(epSlug);
      if (serverKey === 'phimapi' && backupMatch) {
        const data = await phimapiJson('/phim/' + movieSlug, 15000);
        const srv = (data.episodes || [])[Number(backupMatch[1])];
        const ep = (srv?.server_data || [])[Number(backupMatch[2])];
        const embedUrl = isSafeEmbed(ep?.link_embed || '');
        if (!embedUrl) throw new SourceError(404, 'Không tìm thấy trình phát dự phòng cho tập này.');
        return embedUrl;
      }
      const { body } = await motchillFetch('/xem-phim/' + movieSlug + '/' + epSlug + '/');
      const { servers } = parseWatchPage(body, movieSlug);
      const best = selectBestEmbedServer(servers);
      if (!best) throw new SourceError(404, 'Không tìm thấy trình phát dự phòng cho tập này.');
      return best.link;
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
  async function filteredStream(token, indices, isIndex, resolvedData) {
    const data = resolvedData || await resolve(token), base = origin + '/source/stream/' + token;
    if (!filterableHost(data.url) || data.subtitles.length) {
      if (!isIndex) throw new SourceError(404, 'Không có danh sách phát này.');
      return null;
    }
    let url = data.url, result;
    for (let depth = 0; depth <= indices.length; depth++) {
      // If a CDN rejects a server-side read, preserve the original device path.
      try { result = await playlist(url); } catch (error) {
        if (error.isSecurityError) throw error;
        console.warn('Optional HLS filter read failed', JSON.stringify({ host: new URL(url).hostname, status: error.upstreamStatus || null, error: error.name }));
        if (depth < indices.length) {
          const cachedLinks = getCachedLinks(url);
          if (cachedLinks) {
            const nextUrl = cachedLinks[indices[depth]];
            if (!nextUrl) throw new SourceError(404, 'Không có danh sách chất lượng này.');
            url = nextUrl;
            continue;
          }
        }
        return { redirect: url };
      }
      if (depth === indices.length) break;
      let links;
      try { links = playlistLinks(result.body, result.url); }
      catch (_) { return { redirect: result.url }; }
      if (links.length) {
        setCachedLinks(url, links);
        if (result.url !== url) setCachedLinks(result.url, links);
      }
      url = links[indices[depth]];
      if (!url) throw new SourceError(404, 'Không có danh sách chất lượng này.');
    }
    if (!ordinaryPlaylist(result.body)) return { redirect: result.url };
    let links;
    try { links = playlistLinks(result.body, result.url); }
    catch (_) { return { redirect: result.url }; }
    if (links.length) {
      setCachedLinks(url, links);
      if (result.url !== url) setCachedLinks(result.url, links);
    }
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
  async function detailBackup(upstream, audio) {
    const data = await phimapiJson('/phim/' + upstream, 15000);
    const normalized = normalizePhimApiMovie(data.movie);
    if (!normalized) throw new SourceError(404, 'Không tìm thấy phim.');
    const playable = (Array.isArray(data.episodes) ? data.episodes : []).map((srv, sIdx) => ({
      server_name: String(srv.server_name || 'Dự phòng'),
      server_data: (Array.isArray(srv.server_data) ? srv.server_data : [])
        .map((ep, eIdx) => {
          const m3u8 = secureUrl(ep?.link_m3u8 || '');
          const embed = isSafeEmbed(ep?.link_embed || '');
          if (!m3u8 && !embed) return null;
          return {
            name: String(ep.name || eIdx + 1),
            slug: String(ep.slug || 'tap-' + (eIdx + 1)),
            filename: String(ep.filename || ep.name || eIdx + 1),
            link_m3u8: m3u8 ? origin + '/source/stream/' + encodeStreamToken(upstream, 'bk-' + sIdx + '-' + eIdx, 'phimapi') + '/index.m3u8' : '',
            link_embed: embed
          };
        }).filter(Boolean)
    })).filter(s => s.server_data.length);
    const matchesAudio = server => {
      const name = server.server_name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      return audio === 'lt' ? /long\s*tieng|\[\s*lt\s*\]/.test(name) : audio === 'tm' && /thuyet\s*minh|\[\s*tm\s*\]/.test(name);
    };
    playable.sort((a, b) => Number(matchesAudio(b)) - Number(matchesAudio(a)));
    if (audio) {
      normalized.audio_preference = audio;
      if (!playable.some(matchesAudio)) normalized.audio_notice = 'Chưa thấy server ghi nhãn ' + (audio === 'lt' ? 'Lồng tiếng' : 'Thuyết minh') + ' trong nguồn phát hiện tại. Bạn có thể chọn server khác.';
    }
    return { status: true, source: 'phimapi-backup', audio: audio || undefined, movie: normalized, episodes: playable };
  }
  async function detail(slug, audio = '') {
    if (audio && !['lt', 'tm'].includes(audio)) throw new SourceError(400, 'Âm thanh không hợp lệ.');
    if (!slug.startsWith(PREFIX)) throw new SourceError(410, 'Nguồn cũ đã ngừng dùng. Tìm lại phim trên Motchill.');
    const upstream = slug.slice(PREFIX.length);
    if (!SLUG.test(upstream)) throw new SourceError(400, 'Phim không hợp lệ.');
    try {
      const { body: detailHtml, site } = await pageHtml('/phim/' + upstream + '/', 15000);
      const { movie: normalized, watchPath } = parseDetail(detailHtml, upstream, site);
      let playable = [];
      if (watchPath) {
        const cleanWatchPath = watchPath.replace(/^https?:\/\/[a-z0-9.-]+/i, '');
        const { body: firstWatchHtml } = await pageHtml(cleanWatchPath, 15000);
        const firstParsed = parseWatchPage(firstWatchHtml, upstream);
        const firstEpSlug = cleanWatchPath.match(/\/xem-phim\/[^/]+\/([^/]+)/)?.[1] || '';
        const groups = firstParsed.groups.length
          ? firstParsed.groups
          : (firstEpSlug && (firstParsed.servers.some(s => s.type === 'm3u8') || selectBestEmbedServer(firstParsed.servers))
            ? [{ label: 'Vietsub', episodes: [{ epSlug: firstEpSlug, name: 'Full' }] }]
            : []);
        const validSubUrl = raw => {
          const s = raw ? secureUrl(raw) : '';
          return s && /\.vtt$/i.test(new URL(s).pathname) ? s : '';
        };
        const groupServers = await Promise.all(groups.slice(0, 16).map(async group => {
          const ep0 = group.episodes[0];
          let parsed = firstParsed;
          if (ep0 && ep0.epSlug !== firstEpSlug) {
            try {
              const { body: html } = await pageHtml('/xem-phim/' + upstream + '/' + ep0.epSlug + '/', 15000);
              parsed = parseWatchPage(html, upstream);
            } catch (_) { parsed = { servers: [] }; }
          }
          const m3u8Servers = effectiveM3u8Servers(parsed.servers);
          const bestEmbed = selectBestEmbedServer(parsed.servers);
          const embedUrlFor = (epSlug, idx) => !bestEmbed ? '' : (idx === 0 ? bestEmbed.link : origin + '/source/embed/' + encodeStreamToken(upstream, epSlug, 'embed'));
          if (m3u8Servers.length > 0) {
            return m3u8Servers.map(srv => {
              const ep0Sub = validSubUrl(srv.subtitle);
              return {
                server_name: group.label + ' (' + srv.name + ')',
                server_data: group.episodes.slice(0, 5000).map((ep, idx) => ({
                  name: ep.name,
                  slug: ep.epSlug,
                  filename: ep.name,
                  link_m3u8: origin + '/source/stream/' + encodeStreamToken(upstream, ep.epSlug, srv.source) + '/index.m3u8',
                  link_embed: embedUrlFor(ep.epSlug, idx),
                  server_source: srv.source,
                  ...(idx === 0 && ep0Sub ? { subtitle_url: ep0Sub } : {})
                }))
              };
            });
          }
          if (bestEmbed) {
            return [{
              server_name: group.label + ' (' + (bestEmbed.name || 'VIP #3') + ')',
              server_data: group.episodes.slice(0, 5000).map((ep, idx) => ({
                name: ep.name,
                slug: ep.epSlug,
                filename: ep.name,
                link_m3u8: '',
                link_embed: embedUrlFor(ep.epSlug, idx),
                server_source: bestEmbed.source || 'embed'
              }))
            }];
          }
          return [];
        }));
        playable = groupServers.flat().filter(s => s.server_data.length);
      }
      if (!playable.length) {
        try {
          const backup = await detailBackup(upstream, audio);
          if (backup && backup.episodes && backup.episodes.length > 0) return backup;
        } catch (_) {}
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
    } catch (primaryError) {
      try {
        return await detailBackup(upstream, audio);
      } catch (_) {
        throw primaryError;
      }
    }
  }
  async function listBackup(clean, query, page, limit) {
    let path;
    let audioKey = '';
    if (clean === 'tim-kiem') {
      const keyword = (query.get('keyword') || '').trim();
      path = '/v1/api/tim-kiem?keyword=' + encodeURIComponent(keyword) + '&page=' + page + '&limit=' + limit;
    } else if (/^(the-loai|quoc-gia)\/[a-z0-9-]+$/.test(clean)) {
      path = '/v1/api/' + clean + '?page=' + page + '&limit=' + limit;
    } else {
      const category = clean.replace(/^danh-sach\//, '');
      if (category === 'phim-long-tieng' || category === 'phim-thuyet-minh') {
        audioKey = category === 'phim-long-tieng' ? 'lt' : 'tm';
        path = '/v1/api/danh-sach/' + category + '?page=' + page + '&limit=' + limit;
      } else if (['phim-moi', 'phim-moi-cap-nhat'].includes(category)) {
        path = '/danh-sach/phim-moi-cap-nhat?page=' + page;
      } else {
        path = '/v1/api/danh-sach/' + category + '?page=' + page + '&limit=' + limit;
      }
    }
    const raw = await phimapiJson(path);
    const rawItems = raw.items || raw.data?.items || [];
    const items = rawItems.map(normalizePhimApiMovie).filter(Boolean).map(item => audioKey ? { ...item, audio_preference: audioKey } : item);
    const p = raw.pagination || raw.data?.params?.pagination || {};
    const pagination = {
      currentPage: Number(p.currentPage) || page,
      totalPages: Number(p.totalPages) || 1,
      totalItems: Number(p.totalItems) || items.length,
      totalItemsPerPage: Number(p.totalItemsPerPage) || limit
    };
    return { status: true, source: 'phimapi-backup', audio: audioKey || undefined, items, pagination, data: { items, params: { pagination } } };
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
    try {
      if (audioKey) {
        const batchSize = 5;
        const startPage = (page - 1) * batchSize + 1;
        const pages = await Promise.all(
          Array.from({ length: batchSize }, (_, i) => {
            const p = startPage + i;
            return pageHtml('/phim/' + (p > 1 ? 'page/' + p + '/' : ''), 90000, res => hasListContainer(res.body)).catch(() => null);
          })
        );
        const validPages = pages.filter(p => p && !isChallengeHtml(p.body) && hasListContainer(p.body));
        if (!validPages.length) throw new SourceError(502, 'Không tải được danh sách Motchill.');
        const seen = new Set();
        const collected = [];
        let maxUpstreamPages = startPage;
        for (const res of validPages) {
          const pag = parsePagination(res.body, startPage, 24);
          if (pag.totalPages > maxUpstreamPages) maxUpstreamPages = pag.totalPages;
          for (const item of parseItems(res.body, res.site)) {
            if (!item.lang_keys.includes(audioKey) || seen.has(item.slug)) continue;
            seen.add(item.slug);
            collected.push({ ...item, audio_preference: audioKey });
          }
        }
        if (!collected.length) throw new SourceError(502, 'Không có phim phù hợp trong danh mục.');
        const items = collected.slice(0, limit);
        const totalPages = Math.max(page, Math.ceil(maxUpstreamPages / batchSize));
        const pagination = { currentPage: page, totalPages, totalItems: totalPages * limit, totalItemsPerPage: limit };
        return { status: true, source: 'motchill', audio: audioKey, items, pagination, data: { items, params: { pagination } } };
      }
      const { body: html, site } = await pageHtml(upstreamPath, 90000, res => hasListContainer(res.body));
      if (isChallengeHtml(html) || !hasListContainer(html)) throw new SourceError(502, 'Nguồn phim trả về trang không hợp lệ.');
      const parsed = parseItems(html, site);
      if (clean !== 'tim-kiem' && parsed.length === 0) throw new SourceError(502, 'Danh sách phim trống.');
      const items = parsed.slice(0, limit);
      const pagination = parsePagination(html, page, 24, items.length);
      return { status: true, source: 'motchill', items, pagination, data: { items, params: { pagination } } };
    } catch (primaryError) {
      try {
        return await listBackup(clean, query, page, limit);
      } catch (_) {
        throw primaryError;
      }
    }
  }
  return async function route(path, query = new URLSearchParams()) {
    path = String(path || '').replace(/^\/+|\/+$/g, '');
    if (path.length > 512 || /[\\\x00-\x20]/.test(path)) throw new SourceError(400, 'Đường dẫn không hợp lệ.');
    if (path.startsWith('phim/')) return { json: await detail(path.slice(5), query.get('audio') || '') };
    const embed = /^embed\/([a-zA-Z0-9_-]+)$/.exec(path);
    if (embed) return { redirect: await resolveEmbed(embed[1]) };
    const stream = /^stream\/([a-zA-Z0-9_-]+)\/(index|subtitle-\d+|playlist(?:-\d{1,2}){1,3})\.m3u8$/.exec(path);
    if (stream) {
      const data = await resolve(stream[1]), base = origin + '/source/stream/' + stream[1];
      if (stream[2].startsWith('playlist')) {
        const indices = stream[2].split('-').slice(1).map(Number);
        if (indices.some(i => i > 31)) throw new SourceError(404, 'Không có danh sách chất lượng này.');
        return filteredStream(stream[1], indices, false, data);
      }
      if (stream[2] !== 'index') {
        const track = data.subtitles[+stream[2].slice(9)];
        if (!track) throw new SourceError(404, 'Không có phụ đề này.');
        return { hls: '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:86400\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:86400.000,\n' + track.url + '\n#EXT-X-ENDLIST\n' };
      }
      const filtered = await filteredStream(stream[1], [], true, data);
      if (filtered) return filtered;
      // Let the viewer request unmodified streams directly. Some public CDNs
      // serve devices but return 404 to a serverless data-centre fetch.
      if (!data.subtitles.length) return { redirect: data.url };
      let result;
      try {
        result = await cached('manifest:' + stream[1], 15000, async () => {
          const res = await read(data.url, { media: true, maxBytes: 1024 * 1024, timeoutMs: 6500 });
          if (!res.body.trimStart().startsWith('#EXTM3U')) {
            const err = new SourceError(502, 'Server trả về danh sách phát không hợp lệ.');
            err.isInvalidManifest = true;
            throw err;
          }
          return res;
        });
      } catch (error) {
        if (error.isSecurityError) throw error;
        console.warn('Subtitle manifest read failed', JSON.stringify({ host: new URL(data.url).hostname, status: error.upstreamStatus || null, error: error.name }));
        return { redirect: data.url };
      }
      return { hls: withSubtitles(result.body, result.url, data.subtitles, base) };
    }
    return { json: await list(path, query) };
  };
}
module.exports = {
  createSource,
  SourceError,
  parseItems,
  parseDetail,
  parseWatchPage,
  encodeStreamToken,
  decodeStreamToken,
  withSubtitles,
  secureUrl,
  isPrivate,
  extractStreamVsM3u8,
  embedRank,
  isSafeEmbed,
  selectBestEmbedServer,
  effectiveM3u8Servers,
  isChallengeHtml,
  hasListContainer,
  MOTCHILL_SITES
};
