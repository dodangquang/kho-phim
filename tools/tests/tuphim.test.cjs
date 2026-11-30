'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createSource,
  parseItems,
  parseDetail,
  parseWatchPage,
  encodeStreamToken,
  withSubtitles,
  secureUrl,
  isPrivate,
  extractStreamVsM3u8,
  embedRank,
  isSafeEmbed,
  selectBestEmbedServer,
  effectiveM3u8Servers
} = require('../../lib/tuphim');
const { filterAds, filterableHost } = require('../../lib/hls-ads');

function itemHtml(slug, title, label = 'Tập 1 Vietsub', img = '/wp-content/uploads/2026/11/' + slug + '.webp') {
  return '<li class="item no-margin-left"><span class="label">' + label + '</span>' +
    '<a href="https://motchillko.com/phim/' + slug + '/" title="' + title + '">' +
    '<img class="img-film lazy" data-original="' + img + '" title="' + title + '" alt="' + title + '" />' +
    '<i class="icon-play"></i></a><div class="name"><span>' +
    '<a href="https://motchillko.com/phim/' + slug + '/" title="' + title + ' 2026">' + title + ' 2026</a>' +
    '</span></div></li>';
}
function listPageHtml(itemsHtml, pages = [1, 2]) {
  const pag = pages.map(p => '<li><a class="page-numbers" href="https://motchillko.com/phim/page/' + p + '/">' + p + '</a></li>').join('');
  return '<div class="list-films film-new"><ul>' + itemsHtml + '</ul><div class="pagination"><ul>' + pag + '</ul></div></div>';
}
function detailHtml(slug, title, watchPath = '/xem-phim/' + slug + '/tap-01-sv-0/') {
  return '<div class="poster"><img src="/wp-content/uploads/2026/11/' + slug + '.webp" />' +
    '<a class="btn-see btn-stream-link" href="https://motchillko.com' + watchPath + '">Xem phim</a></div>' +
    '<h1><span class="title">' + title + '</span></h1>' +
    '<span class="real-name">Original Title (2026)</span>' +
    '<dl class="col"><dt>Trạng thái:</dt><dd><span class="badge">Hoàn Tất (10/10) Vietsub</span></dd>' +
    '<dt>Thời lượng:</dt><dd>45 phút/tập</dd><dt>Số tập:</dt><dd>10</dd>' +
    '<dt>Tình trạng:</dt><dd>Hoàn thành</dd><dt>Ngôn ngữ:</dt><dd>Vietsub</dd>' +
    '<dt>Năm sản xuất:</dt><dd>2026</dd>' +
    '<dt>Quốc gia:</dt><dd><a href="https://motchillko.com/quoc-gia/han-quoc/">Hàn Quốc</a></dd>' +
    '<dt>Thể loại:</dt><dd><a href="https://motchillko.com/the-loai/hanh-dong/">Hành Động</a></dd></dl>' +
    '<div id="info-film"><div class="tab"><p>Nội dung phim mẫu.</p></div></div>';
}
function watchHtml(slug, groups, servers) {
  const boxes = groups.map(g =>
    '<div class="control-box clear"><div class="server-episode-block"><i class="fa fa-film"></i> ' + g.label + ':</div>' +
    '<div class="episodes"><div class="list-episode">' +
    g.episodes.map(e => '<a href="https://motchillko.com/xem-phim/' + slug + '/' + e.epSlug + '/">' + e.name + '</a>').join('') +
    '</div></div></div>'
  ).join('');
  const svs = servers.map(s =>
    '<a data-id="1" data-link="' + s.link + '"' + (s.subtitle ? ' data-subtitle="' + s.subtitle + '"' : '') +
    ' data-type="' + (s.type || 'm3u8') + '" data-source="' + (s.source || 'main') + '" class="streaming-server">' + (s.name || 'VIP #1') + '</a>'
  ).join('');
  return boxes + svs;
}
function mocked(routes) {
  const requests = [];
  const source = createSource({ lookup: async () => [{ address: '93.184.216.34' }], fetchImpl: async (url, options) => {
    requests.push({ url, options });
    const value = routes[url];
    if (value === undefined) throw Error('Unexpected URL ' + url);
    if (value instanceof Response) return value.clone();
    return new Response(typeof value === 'string' ? value : JSON.stringify(value), { status: 200 });
  }});
  return { source, requests };
}

const sampleToken = encodeStreamToken('sample-film', 'tap-01-sv-0', 'main');
const sampleWatchUrl = 'https://motchillko.com/xem-phim/sample-film/tap-01-sv-0/';

test('catalogue parser normalizes Motchill items and resolves Motchill images only', () => {
  const rows = parseItems(
    itemHtml('example-film', 'Phim Mẫu', 'Hoàn Tất (10/10) Vietsub + Lồng Tiếng', '/wp-content/uploads/2026/11/a.webp') +
    itemHtml('bad-img', 'Phim Khác', 'Full Vietsub', 'https://evil.example/a.webp')
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[0].slug, 'tp--example-film');
  assert.equal(rows[0].name, 'Phim Mẫu');
  assert.equal(rows[0].year, 2026);
  assert.deepEqual(rows[0].lang_keys, ['vs', 'lt']);
  assert.equal(rows[0].poster_url, 'https://motchillko.com/wp-content/uploads/2026/11/a.webp');
  assert.equal(rows[1].poster_url, '');
});

const adClip = 'd61a03b1dabe537cc05ffe5c9c280f56';
const adManifest = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:7\n#EXT-X-MEDIA-SEQUENCE:0\n' +
  '#EXTINF:4.0,\nfilm-before.ts\n#EXT-X-DISCONTINUITY\n' +
  '#EXTINF:3.72,\n/v8/' + adClip + '/segment_0001.ts\n' +
  '#EXTINF:2.36,\n/v8/' + adClip + '/segment_0002.ts\n' +
  '#EXT-X-DISCONTINUITY\n#EXTINF:5.0,\nfilm-after.ts\n#EXT-X-ENDLIST\n';

test('known inserted clips are removed with a timestamp reset between intact film segments', () => {
  const result = filterAds(adManifest, 'https://a.kvp726.com/movie/index.m3u8');
  assert.equal(result.removed, 2); assert.equal(result.seconds, 6.08);
  assert.doesNotMatch(result.body, new RegExp(adClip));
  assert.match(result.body, /#EXTINF:4\.0,\nfilm-before\.ts/);
  assert.match(result.body, /#EXT-X-DISCONTINUITY\n#EXTINF:5\.0,\nfilm-after\.ts/);
  assert.equal(result.body.match(/^#EXT-X-DISCONTINUITY$/gm).length, 1);
  const unknown = adManifest.replaceAll(adClip, adClip + 'film');
  assert.equal(filterAds(unknown, 'https://a.kvp726.com/').body, unknown);
  const ordinaryFirstSegment = adManifest.replaceAll('/v8/' + adClip + '/segment_0001.ts', 'streamaaa0000.png').replaceAll('/v8/' + adClip + '/segment_0002.ts', 'convertv7/film.ts');
  assert.equal(filterAds(ordinaryFirstSegment, 'https://a.kvp726.com/').removed, 0);
});

test('live, encrypted, mapped and timestamped playlists keep their original content', () => {
  for (const body of [adManifest.replace('#EXT-X-ENDLIST', ''), ...[
    '#EXT-X-KEY:METHOD=AES-128,URI="key"', '#EXT-X-MAP:URI="init.mp4"',
    '#EXT-X-BYTERANGE:1000@0', '#EXT-X-PROGRAM-DATE-TIME:2026-10-22T00:00:00Z'
  ].map(tag => adManifest.replace('#EXT-X-VERSION:3', tag))]) {
    assert.deepEqual(filterAds(body, 'https://a.kvp726.com/'), { body, removed: 0, seconds: 0 });
  }
});

test('gateway follows indexed provider variants and filters manifests without fetching video bytes', async () => {
  const url = 'https://a.kvp726.com/movie/master.m3u8';
  const { source, requests } = mocked({
    [sampleWatchUrl]: watchHtml('sample-film', [], [{ link: url, source: 'main', type: 'm3u8' }]),
    [url]: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=3500000\n3500kb/index.m3u8\n',
    'https://a.kvp726.com/movie/3500kb/index.m3u8': adManifest
  });
  const master = await source('stream/' + sampleToken + '/index.m3u8');
  assert.match(master.hls, new RegExp('https://khophimqd\\.vercel\\.app/source/stream/' + sampleToken + '/playlist-0\\.m3u8'));
  const media = await source('stream/' + sampleToken + '/playlist-0.m3u8');
  assert.doesNotMatch(media.hls, new RegExp(adClip));
  assert.match(media.hls, /https:\/\/a\.kvp726\.com\/movie\/3500kb\/film-after\.ts/);
  assert.equal(requests.length, 3);
  assert.ok(requests.every(r => !/\.ts$/.test(r.url)));
  await assert.rejects(source('stream/' + sampleToken + '/playlist-1.m3u8'), { status: 404 });
  await assert.rejects(source('stream/' + sampleToken + '/playlist-32.m3u8'), { status: 404 });
  assert.equal(requests.length, 3);
});

test('external subtitle timelines keep the original media duration and subtitle group', async () => {
  const url = 'https://s5.phim1280.tv/movie/index.m3u8';
  const { source } = mocked({
    [sampleWatchUrl]: watchHtml('sample-film', [], [{ link: url, subtitle: 'https://v8.streamvsmov.com/sub.vtt', source: 'main', type: 'm3u8' }]),
    [url]: adManifest
  });
  const master = await source('stream/' + sampleToken + '/index.m3u8');
  assert.match(master.hls, /SUBTITLES="kho-sub"/);
  assert.match(master.hls, /https:\/\/s5\.phim1280\.tv\/movie\/index\.m3u8/);
  assert.doesNotMatch(master.hls, /playlist-/);
});

test('a CDN refusing server-side reads still redirects to its original device stream', async () => {
  const url = 'https://a.kvp726.com/movie/master.m3u8', requests = [];
  const source = createSource({ lookup: async () => [{ address: '93.184.216.34' }], fetchImpl: async target => {
    requests.push(target);
    return target.includes('/xem-phim/') ? new Response(watchHtml('sample-film', [], [{ link: url, source: 'main', type: 'm3u8' }])) : new Response('Forbidden', { status: 403 });
  }});
  assert.deepEqual(await source('stream/' + sampleToken + '/index.m3u8'), { redirect: url });
  assert.equal(requests.length, 2);
});

test('ordinary first segments and unsupported master metadata preserve the original device path', async () => {
  for (const body of [adManifest.replaceAll(adClip, 'ordinary-film'), '#EXTM3U\n#EXT-X-SESSION-DATA:DATA-ID="metadata",URI="metadata.json"\n#EXT-X-STREAM-INF:BANDWIDTH=1000\nvideo.m3u8\n']) {
    const url = 'https://a.kvp726.com/movie/index.m3u8';
    const { source } = mocked({ [sampleWatchUrl]: watchHtml('sample-film', [], [{ link: url, source: 'main', type: 'm3u8' }]), [url]: body });
    assert.deepEqual(await source('stream/' + sampleToken + '/index.m3u8'), { redirect: url });
  }
});

test('separate audio timelines remain untouched and nested video variants use bounded paths', async () => {
  const url = 'https://a.kvp726.com/movie/master.m3u8';
  const routes = {
    [sampleWatchUrl]: watchHtml('sample-film', [], [{ link: url, source: 'main', type: 'm3u8' }]),
    [url]: '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="Original",URI="audio/index.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=3500000,AUDIO="a"\nnested.m3u8\n',
    'https://a.kvp726.com/movie/nested.m3u8': '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=3500000\nvideo/index.m3u8\n',
    'https://a.kvp726.com/movie/video/index.m3u8': adManifest,
    'https://a.kvp726.com/movie/audio/index.m3u8': adManifest.replaceAll(adClip, 'ordinary-audio')
  };
  assert.deepEqual(await mocked(routes).source('stream/' + sampleToken + '/index.m3u8'), { redirect: url });
  const { source } = mocked({ ...routes, [url]: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=3500000\nnested.m3u8\n' });
  assert.match((await source('stream/' + sampleToken + '/playlist-0.m3u8')).hls, /playlist-0-0\.m3u8/);
  assert.doesNotMatch((await source('stream/' + sampleToken + '/playlist-0-0.m3u8')).hls, new RegExp(adClip));
});

test('watch page parser extracts only structured server links without executing HTML', () => {
  const parsed = parseWatchPage('<script>process.exit()</script>' + watchHtml('sample-film', [{ label: 'Vietsub', episodes: [{ epSlug: 'tap-01-sv-0', name: '01' }] }], [
    { name: 'VIP #1', type: 'm3u8', source: 'main', link: 'https://a.kvp726.com/master.m3u8' },
    { name: 'VIP #3', type: 'embed', source: 'embed', link: 'https://embed.example.org/1' }
  ]), 'sample-film');
  assert.equal(parsed.groups.length, 1);
  assert.equal(parsed.servers.length, 2);
  assert.equal(parsed.servers[0].link, 'https://a.kvp726.com/master.m3u8');
});

test('legacy detail and unsupported catalogues fail without contacting any provider', async () => {
  const { source, requests } = mocked({});
  await assert.rejects(source('phim/old-film'), { status: 410 });
  await assert.rejects(source('v1/api/danh-sach/unknown-audio'), { status: 404 });
  await assert.rejects(source('phim/tp--../bad'), { status: 400 });
  await assert.rejects(source('stream/../../index.m3u8'), { status: 404 });
  assert.equal(requests.length, 0);
});

test('audio categories filter by language labels and retain independent pagination', async () => {
  const routes = {};
  for (let p = 1; p <= 10; p++) {
    const path = p === 1 ? 'https://motchillko.com/phim/' : 'https://motchillko.com/phim/page/' + p + '/';
    routes[path] = listPageHtml(
      itemHtml('lt-' + p, 'Phim LT ' + p, 'Tập 1 Vietsub + Lồng Tiếng') +
      itemHtml('tm-' + p, 'Phim TM ' + p, 'Tập 1 Vietsub + Thuyết Minh') +
      itemHtml('vs-' + p, 'Phim VS ' + p, 'Tập 1 Vietsub'),
      [1, 2, 10]
    );
  }
  const { source } = mocked(routes);
  for (const [category, key] of [['phim-long-tieng', 'lt'], ['phim-thuyet-minh', 'tm']]) {
    const { json } = await source('v1/api/danh-sach/' + category, new URLSearchParams({ page: '1' }));
    assert.equal(json.audio, key);
    assert.ok(json.items.length > 0);
    assert.ok(json.items.every(item => item.lang_keys.includes(key) && item.audio_preference === key));
    assert.equal(json.data.params.pagination.currentPage, 1);
    assert.equal(json.data.params.pagination.totalPages, 2);
  }
});

test('search and filters use Motchill HTML, preserve pagination and cache responses', async () => {
  const url = 'https://motchillko.com/page/2/?s=ultraman%20tiga';
  const { source, requests } = mocked({ [url]: listPageHtml(itemHtml('a', 'Ultraman Tiga', 'Full Vietsub'), [1, 2]) });
  const r = await source('v1/api/tim-kiem', new URLSearchParams({ keyword: 'ultraman tiga', page: '2' }));
  assert.equal(r.json.data.items.length, 1);
  assert.equal(r.json.data.params.pagination.totalPages, 2);
  assert.equal(r.json.items[0].slug, 'tp--a');
  await source('v1/api/tim-kiem', new URLSearchParams({ keyword: 'ultraman tiga', page: '2' }));
  assert.equal(requests.length, 1);
  assert.deepEqual(Object.keys(requests[0].options.headers), ['Accept', 'User-Agent']);
});

test('detail loads audio groups and m3u8 servers, prioritizing requested audio', async () => {
  const { source, requests } = mocked({
    'https://motchillko.com/phim/series/': detailHtml('series', 'Phim Bộ Mẫu', '/xem-phim/series/tap-01-sv-0/'),
    'https://motchillko.com/xem-phim/series/tap-01-sv-0/': watchHtml('series', [
      { label: 'Vietsub', episodes: [{ epSlug: 'tap-01-sv-0', name: '01' }, { epSlug: 'tap-02-sv-0', name: '02' }] },
      { label: 'Lồng Tiếng', episodes: [{ epSlug: 'tap-01-sv-1', name: '01' }] }
    ], [
      { name: 'VIP #1', type: 'm3u8', source: 'main', link: 'https://a.kvp726.com/vs1.m3u8' },
      { name: 'VIP #3', type: 'embed', source: 'embed', link: 'https://embed.example.org/vs' }
    ]),
    'https://motchillko.com/xem-phim/series/tap-01-sv-1/': watchHtml('series', [
      { label: 'Vietsub', episodes: [{ epSlug: 'tap-01-sv-0', name: '01' }, { epSlug: 'tap-02-sv-0', name: '02' }] },
      { label: 'Lồng Tiếng', episodes: [{ epSlug: 'tap-01-sv-1', name: '01' }] }
    ], [
      { name: 'VIP #1', type: 'm3u8', source: 'main', link: 'https://a.kvp726.com/lt1.m3u8' }
    ])
  });
  const r = await source('phim/tp--series');
  assert.equal(r.json.episodes[0].server_data.length, 2);
  assert.deepEqual(r.json.episodes.map(s => s.server_name), ['Vietsub (VIP #1)', 'Lồng Tiếng (VIP #1)']);
  assert.match(r.json.episodes[0].server_data[1].link_m3u8, /\/source\/stream\/[A-Za-z0-9_-]+\/index\.m3u8$/);
  assert.equal(requests.length, 3);
  const preferred = await source('phim/tp--series', new URLSearchParams({ audio: 'lt' }));
  assert.equal(preferred.json.episodes[0].server_name, 'Lồng Tiếng (VIP #1)');
  assert.equal(preferred.json.movie.audio_preference, 'lt');
  const missing = await source('phim/tp--series', new URLSearchParams({ audio: 'tm' }));
  assert.match(missing.json.movie.audio_notice, /Chưa thấy server ghi nhãn Thuyết minh/);
  await assert.rejects(source('phim/tp--series', new URLSearchParams({ audio: 'arbitrary' })), { status: 400 });
});

test('new episodes appear within 15 seconds without inheriting the catalogue cache', async () => {
  let time = 0, count = 4;
  const requests = [];
  const source = createSource({ now: () => time, fetchImpl: async url => {
    requests.push(url);
    if (url.includes('/phim/updating/')) return new Response(detailHtml('updating', 'Updating', '/xem-phim/updating/tap-01-sv-0/'));
    const eps = Array.from({ length: count }, (_, i) => ({ epSlug: 'tap-0' + (i + 1) + '-sv-0', name: 'Tập ' + (i + 1) }));
    return new Response(watchHtml('updating', [{ label: 'Vietsub', episodes: eps }], [{ name: 'VIP #1', type: 'm3u8', source: 'main', link: 'https://a.kvp726.com/u.m3u8' }]));
  } });
  const get = async () => (await source('phim/tp--updating')).json.episodes[0].server_data.at(-1).name;
  assert.equal(await get(), 'Tập 4');
  count = 5; time = 14999;
  assert.equal(await get(), 'Tập 4');
  assert.equal(requests.length, 2, 'Nearby opens share bounded upstream requests');
  time = 15001;
  assert.equal(await get(), 'Tập 5');
  assert.equal(requests.length, 4, 'Detail and watch pages expire after 15s');
});

test('HTTP detail responses bypass browser and CDN caches while catalogue caching remains enabled', async () => {
  const originalFetch = global.fetch;
  global.fetch = async url => new Response(url.includes('/phim/fresh/')
    ? detailHtml('fresh', 'Fresh', '')
    : listPageHtml(itemHtml('fresh', 'Fresh')));
  let handler;
  try { delete require.cache[require.resolve('../../api/tuphim')]; handler = require('../../api/tuphim'); }
  finally { global.fetch = originalFetch; }
  for (const [path, cache] of [['phim/tp--fresh', 'no-store'], ['danh-sach/phim-moi-cap-nhat', 'public, max-age=30, s-maxage=60']]) {
    const headers = {};
    const res = { setHeader(key, value) { headers[key] = value; }, end(body) { this.body = body; } };
    await handler({ method: 'GET', url: '/source/' + path, query: { path } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(headers['Cache-Control'], cache);
  }
});

test('upstream errors try Motchill mirrors and backup API without falling back to retired sources', async () => {
  const urls = [];
  const source = createSource({ fetchImpl: async url => { urls.push(url); return new Response('Unavailable', { status: 503 }); } });
  await assert.rejects(source('danh-sach/phim-moi-cap-nhat'), { status: 502 });
  assert.equal(urls.length, 4);
  assert.ok(urls.every(u => /^https:\/\/(?:motchillko\.com|motchilli\.biz|motchillm\.net|phimapi\.com)\//.test(u)));
});

test('fails over to backup Motchill mirror domain when primary domain is down', async () => {
  const urls = [];
  const source = createSource({ fetchImpl: async url => {
    urls.push(url);
    if (url.startsWith('https://motchillko.com')) return new Response('Down', { status: 502 });
    if (url.startsWith('https://motchilli.biz')) return new Response(listPageHtml(itemHtml('mirror-ok', 'Phim Mirror', 'Full Vietsub', '/wp-content/uploads/2026/11/a.webp')));
    throw new Error('Unexpected URL ' + url);
  }});
  const res = await source('danh-sach/phim-moi-cap-nhat');
  assert.equal(res.json.items[0].slug, 'tp--mirror-ok');
  assert.equal(res.json.items[0].poster_url, 'https://motchilli.biz/wp-content/uploads/2026/11/a.webp');
  // Subsequent request remembers healthy mirror first
  await source('danh-sach/phim-le');
  assert.ok(urls[2].startsWith('https://motchilli.biz/'));
});

test('falls back to secondary backup API when all Motchill mirrors fail, keeping ad filtering', async () => {
  const { source } = mocked({
    'https://motchillko.com/phim/backup-film/': new Response('Down', { status: 503 }),
    'https://motchilli.biz/phim/backup-film/': new Response('Down', { status: 503 }),
    'https://motchillm.net/phim/backup-film/': new Response('Down', { status: 503 }),
    'https://phimapi.com/phim/backup-film': {
      status: true,
      movie: { slug: 'backup-film', name: 'Phim Dự Phòng', origin_name: 'Backup', type: 'single', year: 2026, poster_url: 'https://phimimg.com/p.webp' },
      episodes: [{ server_name: 'Vietsub', server_data: [{ name: 'Full', slug: 'full', link_m3u8: 'https://s6.kkphimplayer6.com/v/index.m3u8' }] }]
    },
    'https://s6.kkphimplayer6.com/v/index.m3u8': adManifest
  });
  const det = await source('phim/tp--backup-film');
  assert.equal(det.json.source, 'phimapi-backup');
  assert.equal(det.json.movie.name, 'Phim Dự Phòng');
  const m3u8Path = det.json.episodes[0].server_data[0].link_m3u8.replace('https://khophimqd.vercel.app/source/', '');
  const stream = await source(m3u8Path);
  assert.doesNotMatch(stream.hls, new RegExp(adClip));
});

test('HLS manifests rewrite relative resources and carry Vietnamese subtitles', () => {
  const tracks = [{ lang: 'vi', label: 'Tiếng Việt', url: 'https://media.example.org/sub.vtt' }];
  const master = withSubtitles('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=3000000\n720/index.m3u8\n', 'https://media.example.org/path/master.m3u8', tracks, 'https://khophimqd.vercel.app/source/stream/12345678');
  assert.match(master, /LANGUAGE="vi",DEFAULT=YES/);
  assert.match(master, /BANDWIDTH=3000000,SUBTITLES="kho-sub"/);
  assert.match(master, /https:\/\/media\.example\.org\/path\/720\/index\.m3u8/);
  const media = withSubtitles('#EXTM3U\n#EXTINF:10,\nsegment.ts\n#EXT-X-ENDLIST', 'https://media.example.org/media.m3u8', tracks, 'https://khophimqd.vercel.app/source/stream/12345678');
  assert.match(media, /#EXT-X-STREAM-INF:.*SUBTITLES/);
  assert.match(media, /https:\/\/media\.example\.org\/media\.m3u8/);
  assert.throws(() => withSubtitles('#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="key"', 'https://example.org/a.m3u8', [], 'https://example.org'), { status: 502 });
});

test('stream resolver fetches only bounded manifests, supports subtitles, no video proxy', async () => {
  const { source, requests } = mocked({
    [sampleWatchUrl]: watchHtml('sample-film', [], [{ link: 'https://media.example.org/path/master.m3u8?token=fixture', subtitle: 'https://media.example.org/sub.vtt', source: 'main', type: 'm3u8' }]),
    'https://media.example.org/path/master.m3u8?token=fixture': '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=3000000\n720/index.m3u8\n'
  });
  const r = await source('stream/' + sampleToken + '/index.m3u8');
  assert.match(r.hls, /subtitle-0\.m3u8/);
  const s = await source('stream/' + sampleToken + '/subtitle-0.m3u8');
  assert.match(s.hls, /https:\/\/media\.example\.org\/sub\.vtt/);
  assert.equal(requests.length, 2);
  assert.ok(requests.every(r => !r.url.endsWith('.ts')));
});

test('media URLs reject credentials, local destinations and private DNS', async () => {
  for (const u of ['http://example.org/a', 'https://127.0.0.1/a', 'https://user:pass@example.org/a', 'https://localhost/a', 'https://a.internal/a', 'https://example.org:8080/a']) assert.equal(secureUrl(u), '');
  for (const a of ['127.0.0.1', '10.0.0.1', '169.254.169.254', '172.16.0.1', '192.168.1.1', '::1', 'fd00::1', '::ffff:127.0.0.1']) assert.ok(isPrivate(a));
  assert.equal(isPrivate('8.8.8.8'), false);
  const source = createSource({ fetchImpl: async () => new Response(watchHtml('sample-film', [], [{ link: 'https://media.example.org/master.m3u8', subtitle: 'https://media.example.org/sub.vtt', source: 'main', type: 'm3u8' }])), lookup: async () => [{ address: '127.0.0.1' }] });
  await assert.rejects(source('stream/' + sampleToken + '/index.m3u8'), { status: 502 });
});

test('ordinary HLS without external subtitles goes directly to the public CDN', async () => {
  const { source, requests } = mocked({ [sampleWatchUrl]: watchHtml('sample-film', [], [{ link: 'https://media.example.org/path/master.m3u8?token=fixture', source: 'main', type: 'm3u8' }]) });
  const result = await source('stream/' + sampleToken + '/index.m3u8');
  assert.equal(result.redirect, 'https://media.example.org/path/master.m3u8?token=fixture');
  assert.equal(requests.length, 1, 'No data-centre fetch or video proxy is needed');
});

test('invalid pagination is rejected before upstream access', async () => {
  const { source, requests } = mocked({});
  for (const page of ['-1', 'NaN', '1.5', '100001']) await assert.rejects(source('danh-sach/phim-moi-cap-nhat', new URLSearchParams({ page })), { status: 400 });
  assert.equal(requests.length, 0);
});

test('filterableHost matches numbered kkphimplayer domains and rejects malformed or unrelated hosts', () => {
  for (const u of [
    'https://a.kvp726.com/2026/a/index.m3u8',
    'https://s5.phim1280.tv/2026/a/index.m3u8',
    'https://s6.kkphimplayer6.com/2026/a/index.m3u8',
    'https://kkphimplayer7.com/2026/a/index.m3u8',
    'https://v7.kkphimplayer7.com/20260712/IMZi1oCd/index.m3u8',
    'https://kkphimplayer8.com/2026/a/index.m3u8',
    'https://kkphimplayer.com/2026/a/index.m3u8'
  ]) assert.equal(filterableHost(u), true, u);
  for (const u of [
    'https://v13.streamvsmov.com/stream/abc/master.m3u8',
    'https://evil-kkphimplayer7.com/index.m3u8',
    'https://kkphimplayer7.com.evil.com/index.m3u8',
    'not-a-url',
    ''
  ]) assert.equal(filterableHost(u), false, u);
});

test('filteredStream strips ads on v7.kkphimplayer7.com and redirects on 404/500/timeout/HTML', async () => {
  const v7Url = 'https://v7.kkphimplayer7.com/20260712/IMZi1oCd/index.m3u8';
  const { source: okSource } = mocked({
    [sampleWatchUrl]: watchHtml('sample-film', [], [{ link: v7Url, source: 'main', type: 'm3u8' }]),
    [v7Url]: adManifest
  });
  const ok = await okSource('stream/' + sampleToken + '/index.m3u8');
  assert.doesNotMatch(ok.hls, new RegExp(adClip));

  for (const [hostUrl, makeResp] of [
    ['https://a.kvp726.com/movie/master.m3u8', () => new Response('Not Found', { status: 404 })],
    ['https://v7.kkphimplayer7.com/movie/master.m3u8', () => new Response('Server Error', { status: 500 })],
    ['https://s5.phim1280.tv/movie/master.m3u8', () => new Response('<html>Just a moment</html>', { status: 200 })],
    ['https://a.kvp726.com/movie/timeout.m3u8', () => Promise.reject(new DOMException('Timeout', 'TimeoutError'))]
  ]) {
    const source = createSource({
      lookup: async () => [{ address: '93.184.216.34' }],
      fetchImpl: async target => target.includes('/xem-phim/')
        ? new Response(watchHtml('sample-film', [], [{ link: hostUrl, source: 'main', type: 'm3u8' }]))
        : makeResp()
    });
    assert.deepEqual(await source('stream/' + sampleToken + '/index.m3u8'), { redirect: hostUrl });
  }
});

test('linksCache keeps playlist-N resilient on subsequent master 404 while preserving bounds checks and cold redirect', async () => {
  let time = 0;
  let masterStatus = 200;
  let variantStatus = 200;
  const masterUrl = 'https://a.kvp726.com/movie/master.m3u8';
  const variantUrl = 'https://a.kvp726.com/movie/3500kb/index.m3u8';
  const source = createSource({
    now: () => time,
    lookup: async () => [{ address: '93.184.216.34' }],
    fetchImpl: async url => {
      if (url === sampleWatchUrl) return new Response(watchHtml('sample-film', [], [{ link: masterUrl, source: 'main', type: 'm3u8' }]));
      if (url === masterUrl) {
        return masterStatus === 200
          ? new Response('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=3500000\n3500kb/index.m3u8\n')
          : new Response('Not Found', { status: masterStatus });
      }
      if (url === variantUrl) {
        return variantStatus === 200 ? new Response(adManifest) : new Response('Not Found', { status: variantStatus });
      }
      throw new Error('Unexpected URL ' + url);
    }
  });
  const master = await source('stream/' + sampleToken + '/index.m3u8');
  assert.match(master.hls, /playlist-0\.m3u8/);
  // Expire 15s manifest cache while staying within 10m linksCache TTL
  time = 20000;
  masterStatus = 404;
  const filteredVariant = await source('stream/' + sampleToken + '/playlist-0.m3u8');
  assert.doesNotMatch(filteredVariant.hls, new RegExp(adClip));
  await assert.rejects(source('stream/' + sampleToken + '/playlist-1.m3u8'), { status: 404 });

  // If variant also 404s after manifest cache expires, redirect straight to variantUrl
  time = 40000;
  variantStatus = 404;
  assert.deepEqual(await source('stream/' + sampleToken + '/playlist-0.m3u8'), { redirect: variantUrl });

  // Cold instance (no linksCache) receiving playlist-0.m3u8 when master 404s redirects to masterUrl
  const coldSource = createSource({
    lookup: async () => [{ address: '93.184.216.34' }],
    fetchImpl: async url => url === sampleWatchUrl
      ? new Response(watchHtml('sample-film', [], [{ link: masterUrl, source: 'main', type: 'm3u8' }]))
      : new Response('Not Found', { status: 404 })
  });
  assert.deepEqual(await coldSource('stream/' + sampleToken + '/playlist-0.m3u8'), { redirect: masterUrl });
  // Multi-level playlist-0-0.m3u8 with linksCache when masters 404 after 15s manifest cache expires
  let mlTime = 0;
  let mlFailMasters = false;
  const mlRoot = 'https://a.kvp726.com/ml/master.m3u8';
  const mlNested = 'https://a.kvp726.com/ml/nested.m3u8';
  const mlLeaf = 'https://a.kvp726.com/ml/leaf/index.m3u8';
  const mlSource = createSource({
    now: () => mlTime,
    lookup: async () => [{ address: '93.184.216.34' }],
    fetchImpl: async url => {
      if (url === sampleWatchUrl) return new Response(watchHtml('sample-film', [], [{ link: mlRoot, source: 'main', type: 'm3u8' }]));
      if (url === mlRoot) return mlFailMasters ? new Response('Not Found', { status: 404 }) : new Response('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=3500000\nnested.m3u8\n');
      if (url === mlNested) return mlFailMasters ? new Response('Not Found', { status: 404 }) : new Response('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=3500000\nleaf/index.m3u8\n');
      if (url === mlLeaf) return new Response(adManifest);
      throw new Error('Unexpected URL ' + url);
    }
  });
  await mlSource('stream/' + sampleToken + '/index.m3u8');
  await mlSource('stream/' + sampleToken + '/playlist-0.m3u8');
  mlTime = 20000;
  mlFailMasters = true;
  const mlLeafRes = await mlSource('stream/' + sampleToken + '/playlist-0-0.m3u8');
  assert.doesNotMatch(mlLeafRes.hls, new RegExp(adClip));
});

test('subtitle manifest fetch redirects on 404 or non-EXTM3U while still blocking SSRF and encryption', async () => {
  const url = 'https://s5.phim1280.tv/movie/index.m3u8';
  for (const resp of [() => new Response('Not Found', { status: 404 }), () => new Response('<html>error</html>', { status: 200 })]) {
    const source = createSource({
      lookup: async () => [{ address: '93.184.216.34' }],
      fetchImpl: async target => target === sampleWatchUrl
        ? new Response(watchHtml('sample-film', [], [{ link: url, subtitle: 'https://v8.streamvsmov.com/sub.vtt', source: 'main', type: 'm3u8' }]))
        : resp()
    });
    assert.deepEqual(await source('stream/' + sampleToken + '/index.m3u8'), { redirect: url });
  }
  const encryptedSource = createSource({
    lookup: async () => [{ address: '93.184.216.34' }],
    fetchImpl: async target => target === sampleWatchUrl
      ? new Response(watchHtml('sample-film', [], [{ link: url, subtitle: 'https://v8.streamvsmov.com/sub.vtt', source: 'main', type: 'm3u8' }]))
      : new Response('#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="https://s5.phim1280.tv/k"\n#EXTINF:4,\nseg.ts\n#EXT-X-ENDLIST\n')
  });
  await assert.rejects(encryptedSource('stream/' + sampleToken + '/index.m3u8'), { status: 502 });
});

test('VIP #4 HLS extraction, embed ranking, multi-episode embeds and /source/embed/<token>', async () => {
  const uuid = '53f9be2d-197e-40c1-aafd-a47a168fb457';
  const vsVideo = 'https://v14.streamvsmov.com/video/' + uuid;
  assert.equal(extractStreamVsM3u8(vsVideo), 'https://v14.streamvsmov.com/stream/' + uuid + '/master.m3u8');
  assert.equal(extractStreamVsM3u8('https://evil.example/video/' + uuid), '');
  assert.equal(embedRank(vsVideo), 3);
  assert.equal(embedRank('https://embed3.streamc.xyz/embed.php?hash=abc'), 2);
  assert.equal(embedRank('https://player.phimapi.com/player/?url=https://a.kvp726.com/a.m3u8'), 1);
  assert.equal(embedRank('https://evil.example/embed'), 0);
  assert.equal(isSafeEmbed('http://embed3.streamc.xyz/embed.php?hash=abc'), '');

  // Single movie with VIP #1 + VIP #3 + VIP #4 (no VIP #2)
  const { source } = mocked({
    'https://motchillko.com/phim/harry/': detailHtml('harry', 'Harry Potter', '/xem-phim/harry/tap-full-sv-0/'),
    'https://motchillko.com/xem-phim/harry/tap-full-sv-0/': watchHtml('harry', [], [
      { name: 'VIP #1', type: 'm3u8', source: 'main', link: 'https://s6.kkphimplayer6.com/2025/a/index.m3u8' },
      { name: 'VIP #3', type: 'embed', source: 'embed', link: 'https://embed3.streamc.xyz/embed.php?hash=af1bd7' },
      { name: 'VIP #4', type: 'embed', source: 'embed_vs', link: vsVideo }
    ])
  });
  const det = await source('phim/tp--harry');
  assert.deepEqual(det.json.episodes.map(s => s.server_name), ['Vietsub (VIP #1)', 'Vietsub (VIP #4)']);
  assert.equal(det.json.episodes[0].server_data[0].server_source, 'main');
  assert.equal(det.json.episodes[1].server_data[0].server_source, 'embed_vs');
  assert.equal(det.json.episodes[0].server_data[0].link_embed, vsVideo);

  const vip4Path = det.json.episodes[1].server_data[0].link_m3u8.replace('https://khophimqd.vercel.app/source/', '');
  assert.deepEqual(await source(vip4Path), { redirect: 'https://v14.streamvsmov.com/stream/' + uuid + '/master.m3u8' });

  // When VIP #2 (vs) AND VIP #4 (embed_vs) both exist, do not duplicate streamvsmov HLS and preserve subtitle_url
  const eff = effectiveM3u8Servers([
    { name: 'VIP #1', type: 'm3u8', source: 'main', link: 'https://a.kvp726.com/a.m3u8' },
    { name: 'VIP #2', type: 'm3u8', source: 'vs', link: 'https://v14.streamvsmov.com/stream/' + uuid + '/master.m3u8', subtitle: 'https://v14.streamvsmov.com/sub.vtt' },
    { name: 'VIP #4', type: 'embed', source: 'embed_vs', link: vsVideo }
  ]);
  assert.deepEqual(eff.map(s => s.source), ['main', 'vs']);

  // Multi-episode series link_embed + /source/embed/<token> + embed-only group + vs/embed_vs fallback symmetry
  const ep2Embed = 'https://embed11.streamc.xyz/embed.php?hash=ep2';
  const { source: seriesSource } = mocked({
    'https://motchillko.com/phim/multi/': detailHtml('multi', 'Multi Ep', '/xem-phim/multi/tap-01-sv-0/'),
    'https://motchillko.com/xem-phim/multi/tap-01-sv-0/': watchHtml('multi', [
      { label: 'Vietsub', episodes: [{ epSlug: 'tap-01-sv-0', name: '01' }, { epSlug: 'tap-02-sv-0', name: '02' }] },
      { label: 'Lồng Tiếng', episodes: [{ epSlug: 'tap-01-sv-1', name: '01' }] }
    ], [
      { name: 'VIP #1', type: 'm3u8', source: 'main', link: 'https://a.kvp726.com/ep1.m3u8' },
      { name: 'VIP #2', type: 'm3u8', source: 'vs', link: 'https://v13.streamvsmov.com/stream/' + uuid + '/master.m3u8', subtitle: 'https://v13.streamvsmov.com/sub.vtt' },
      { name: 'VIP #3', type: 'embed', source: 'embed', link: 'https://embed3.streamc.xyz/embed.php?hash=ep1' },
      { name: 'VIP #4', type: 'embed', source: 'embed_vs', link: vsVideo }
    ]),
    'https://motchillko.com/xem-phim/multi/tap-02-sv-0/': watchHtml('multi', [], [
      { name: 'VIP #3', type: 'embed', source: 'embed', link: ep2Embed },
      { name: 'VIP #3 Bad', type: 'embed', source: 'other', link: 'https://evil.example/hijack' },
      { name: 'VIP #4', type: 'embed', source: 'embed_vs', link: 'https://v15.streamvsmov.com/video/' + uuid }
    ]),
    'https://motchillko.com/xem-phim/multi/tap-01-sv-1/': watchHtml('multi', [], [
      { name: 'VIP #3', type: 'embed', source: 'embed', link: 'https://embed2.streamc.xyz/embed.php?hash=lt1' }
    ]),
    'https://motchillko.com/xem-phim/multi/tap-missing/': watchHtml('multi', [], [
      { name: 'VIP #3 Bad', type: 'embed', source: 'embed', link: 'https://evil.example/no' }
    ])
  });
  const sDet = await seriesSource('phim/tp--multi');
  assert.equal(sDet.json.episodes[0].server_data[0].link_embed, vsVideo);
  assert.match(sDet.json.episodes[0].server_data[1].link_embed, /\/source\/embed\/[A-Za-z0-9_-]+$/);
  assert.equal(sDet.json.episodes[1].server_data[0].subtitle_url, 'https://v13.streamvsmov.com/sub.vtt');
  assert.equal(sDet.json.episodes[2].server_name, 'Lồng Tiếng (VIP #3)');
  assert.equal(sDet.json.episodes[2].server_data[0].link_m3u8, '');
  assert.equal(sDet.json.episodes[2].server_data[0].link_embed, 'https://embed2.streamc.xyz/embed.php?hash=lt1');

  // 'vs' token on ep2 (which only has embed_vs) falls back to extracted VIP #4 HLS
  const ep2VsToken = sDet.json.episodes[1].server_data[1].link_m3u8.replace('https://khophimqd.vercel.app/source/', '');
  assert.deepEqual(await seriesSource(ep2VsToken), { redirect: 'https://v15.streamvsmov.com/stream/' + uuid + '/master.m3u8' });

  const embedPath = sDet.json.episodes[0].server_data[1].link_embed.replace('https://khophimqd.vercel.app/source/', '');
  assert.deepEqual(await seriesSource(embedPath), { redirect: 'https://v15.streamvsmov.com/video/' + uuid });
  await assert.rejects(seriesSource('embed/' + encodeStreamToken('multi', 'tap-missing', 'embed')), { status: 404 });
});

test('api/tuphim.js emits 302 Location for /source/embed/<token> and 404 on missing embed', async () => {
  const originalFetch = global.fetch;
  const epToken = encodeStreamToken('embed-api', 'tap-01-sv-0', 'embed');
  const missingToken = encodeStreamToken('embed-api', 'tap-02-sv-0', 'embed');
  global.fetch = async url => {
    if (url.includes('tap-01-sv-0')) {
      return new Response(watchHtml('embed-api', [], [
        { name: 'VIP #3', type: 'embed', source: 'embed', link: 'https://embed3.streamc.xyz/embed.php?hash=ok' }
      ]));
    }
    return new Response(watchHtml('embed-api', [], [
      { name: 'VIP #3', type: 'embed', source: 'embed', link: 'https://evil.example/nope' }
    ]));
  };
  let handler;
  try { delete require.cache[require.resolve('../../api/tuphim')]; handler = require('../../api/tuphim'); }
  finally { global.fetch = originalFetch; }
  global.fetch = async url => {
    if (url.includes('tap-01-sv-0')) {
      return new Response(watchHtml('embed-api', [], [
        { name: 'VIP #3', type: 'embed', source: 'embed', link: 'https://embed3.streamc.xyz/embed.php?hash=ok' }
      ]));
    }
    return new Response(watchHtml('embed-api', [], [
      { name: 'VIP #3', type: 'embed', source: 'embed', link: 'https://evil.example/nope' }
    ]));
  };
  try {
    for (const method of ['GET', 'HEAD']) {
      const headers = {};
      const res = { setHeader(k, v) { headers[k] = v; }, end(b) { this.body = b; } };
      await handler({ method, url: '/source/embed/' + epToken, query: { path: 'embed/' + epToken } }, res);
      assert.equal(res.statusCode, 302);
      assert.equal(headers['Location'], 'https://embed3.streamc.xyz/embed.php?hash=ok');
      assert.equal(headers['Cache-Control'], 'no-store');
    }
    const headers404 = {};
    const res404 = { setHeader(k, v) { headers404[k] = v; }, end(b) { this.body = b; } };
    await handler({ method: 'GET', url: '/source/embed/' + missingToken, query: { path: 'embed/' + missingToken } }, res404);
    assert.equal(res404.statusCode, 404);
  } finally {
    global.fetch = originalFetch;
  }
});

test('mirror 301 loops back to failed hosts are blocked and legitimate redirects align active site', async () => {
  const hits = [];
  const source = createSource({
    fetchImpl: async url => {
      hits.push(url);
      if (url.startsWith('https://motchillko.com/')) return new Response('Down', { status: 503 });
      if (url.startsWith('https://motchilli.biz/') || url.startsWith('https://motchillm.net/')) {
        return new Response('', { status: 301, headers: { Location: 'https://motchillko.com/danh-sach/phim-bo/' } });
      }
      if (url.startsWith('https://phimapi.com/')) {
        return new Response(JSON.stringify({
          status: true,
          data: { items: [{ slug: 'from-backup', name: 'Backup', type: 'series', poster_url: 'https://phimimg.com/b.webp' }], params: { pagination: { currentPage: 1, totalPages: 1 } } }
        }));
      }
      throw new Error('Unexpected ' + url);
    }
  });
  const res = await source('danh-sach/phim-bo');
  assert.equal(res.json.source, 'phimapi-backup');
  assert.equal(hits.filter(u => u.startsWith('https://motchillko.com/')).length, 1);

  // Legitimate redirect when motchillko.com has NOT failed yet, then failure on motchillko.com skips re-hitting it
  let phase = 1;
  const phase3Hits = [];
  const source2 = createSource({
    fetchImpl: async url => {
      if (phase === 1) {
        if (url.startsWith('https://motchillko.com/')) return new Response('Down', { status: 502 });
        if (url.startsWith('https://motchilli.biz/')) return new Response(listPageHtml(itemHtml('m1', 'Mirror 1', 'Full Vietsub', '/p1.webp')));
      }
      if (phase === 2) {
        if (url.startsWith('https://motchilli.biz/')) return new Response('', { status: 301, headers: { Location: 'https://motchillko.com/danh-sach/phim-le/' } });
        if (url.startsWith('https://motchillko.com/')) return new Response(listPageHtml(itemHtml('m0', 'Primary', 'Full Vietsub', '/p0.webp')));
      }
      if (phase === 3) {
        phase3Hits.push(url);
        if (url.startsWith('https://motchillko.com/')) return new Response('', { status: 301, headers: { Location: '' } });
        if (url.startsWith('https://motchilli.biz/')) return new Response('', { status: 301, headers: { Location: 'https://motchillko.com/danh-sach/hoat-hinh/' } });
        if (url.startsWith('https://motchillm.net/')) return new Response(listPageHtml(itemHtml('m2', 'Mirror 2', 'Full Vietsub', '/p2.webp')));
      }
      throw new Error('Unexpected ' + url);
    }
  });
  const first = await source2('danh-sach/phim-bo');
  assert.equal(first.json.items[0].poster_url, 'https://motchilli.biz/p1.webp');
  phase = 2;
  const second = await source2('danh-sach/phim-le');
  assert.equal(second.json.items[0].poster_url, 'https://motchillko.com/p0.webp');
  phase = 3;
  const third = await source2('danh-sach/hoat-hinh');
  assert.equal(third.json.items[0].poster_url, 'https://motchillm.net/p2.webp');
  assert.equal(phase3Hits.filter(u => u.startsWith('https://motchillko.com/')).length, 1);
});

test('motchillFetch enforces per-mirror 3500ms and 6000ms total budget and phimapiJson uses 3000ms timeout', async () => {
  let clock = 0;
  const calls = [];
  const source = createSource({
    now: () => clock,
    fetchImpl: async url => {
      calls.push({ url, at: clock });
      if (url.startsWith('https://phimapi.com/')) {
        return new Response(JSON.stringify({ status: true, items: [{ slug: 'ok', name: 'OK', type: 'movie', poster_url: 'https://phimimg.com/o.webp' }] }));
      }
      clock += 3500;
      throw new DOMException('Timeout', 'TimeoutError');
    }
  });
  const r = await source('danh-sach/phim-moi-cap-nhat');
  assert.equal(r.json.source, 'phimapi-backup');
  // 2 Motchill attempts fit inside 6000ms (0ms and 3500ms); 3rd is skipped because at 7000ms remaining <= 200ms
  assert.equal(calls.filter(c => !c.url.startsWith('https://phimapi.com/')).length, 2);
});

test('challenge HTML and missing containers trigger backup while genuine empty search stays on Motchill', async () => {
  const challengeHtml = '<html><head><title>Just a moment...</title></head><body><div id="cf_chl_opt"></div></body></html>';
  let backupCalled = false;
  const { source } = mocked({
    'https://motchillko.com/danh-sach/phim-bo/': challengeHtml,
    'https://motchilli.biz/danh-sach/phim-bo/': '<html><body><style>.list-films.film-new{}</style><p>Broken</p></body></html>',
    'https://motchillm.net/danh-sach/phim-bo/': '<div class="list-films film-new"><ul></ul></div>',
    'https://phimapi.com/v1/api/danh-sach/phim-bo?page=1&limit=24': {
      status: true,
      data: { items: [{ slug: 'bk-bo', name: 'Phim Bộ Backup', type: 'series', poster_url: 'https://phimimg.com/b.webp' }], params: { pagination: { currentPage: 1, totalPages: 1 } } }
    }
  });
  const listRes = await source('danh-sach/phim-bo');
  assert.equal(listRes.json.source, 'phimapi-backup');
  assert.equal(listRes.json.items[0].slug, 'tp--bk-bo');

  // Audio categories returning challenge HTML across 5 pages fall back to phimapi-backup
  const audioSource = createSource({
    fetchImpl: async url => {
      if (url.startsWith('https://phimapi.com/v1/api/danh-sach/phim-long-tieng')) {
        return new Response(JSON.stringify({
          status: true,
          data: { items: [{ slug: 'lt-bk', name: 'LT Backup', type: 'series', poster_url: 'https://phimimg.com/lt.webp' }], params: { pagination: { currentPage: 1, totalPages: 1 } } }
        }));
      }
      return new Response(challengeHtml, { status: 200 });
    }
  });
  const audioRes = await audioSource('v1/api/danh-sach/phim-long-tieng');
  assert.equal(audioRes.json.source, 'phimapi-backup');
  assert.equal(audioRes.json.items[0].slug, 'tp--lt-bk');

  // Genuine empty search returns source: 'motchill', items: [] without hitting phimapi
  const searchSource = createSource({
    fetchImpl: async url => {
      if (url.startsWith('https://phimapi.com/')) { backupCalled = true; throw new Error('Should not call backup'); }
      return new Response('<div class="list-films film-new"><ul><p>Rất tiếc, không có nội dung nào trùng khớp yêu cầu</p></ul></div>');
    }
  });
  const emptySearch = await searchSource('v1/api/tim-kiem', new URLSearchParams({ keyword: 'khongcophimnao' }));
  assert.equal(emptySearch.json.source, 'motchill');
  assert.deepEqual(emptySearch.json.items, []);
  assert.equal(backupCalled, false);
});

test('detail falls back to phimapi backup when 0 playable episodes exist, or returns clean empty metadata if absent on backup', async () => {
  const { source: withBackup } = mocked({
    'https://motchillko.com/phim/no-stream/': detailHtml('no-stream', 'No Stream', ''),
    'https://phimapi.com/phim/no-stream': {
      status: true,
      movie: { slug: 'no-stream', name: 'No Stream Backup', type: 'single', poster_url: 'https://phimimg.com/p.webp' },
      episodes: [{ server_name: 'Vietsub', server_data: [{ name: 'Full', slug: 'full', link_embed: 'https://player.phimapi.com/player/?url=https://a.kvp726.com/x.m3u8' }] }]
    }
  });
  const det1 = await withBackup('phim/tp--no-stream');
  assert.equal(det1.json.source, 'phimapi-backup');
  assert.equal(det1.json.episodes[0].server_data[0].link_embed, 'https://player.phimapi.com/player/?url=https://a.kvp726.com/x.m3u8');

  const { source: trailerOnly } = mocked({
    'https://motchillko.com/phim/upcoming/': detailHtml('upcoming', 'Sắp Chiếu', ''),
    'https://phimapi.com/phim/upcoming': { status: false }
  });
  const det2 = await trailerOnly('phim/tp--upcoming');
  assert.equal(det2.json.source, 'motchill');
  assert.equal(det2.json.movie.name, 'Sắp Chiếu');
  assert.deepEqual(det2.json.episodes, []);
});

