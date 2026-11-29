'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createSource, parseItems, parseDetail, parseWatchPage, encodeStreamToken, withSubtitles, secureUrl, isPrivate } = require('../../lib/tuphim');
const { filterAds } = require('../../lib/hls-ads');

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
