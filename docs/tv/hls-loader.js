/* Web only. Do not download or parse HLS.js while browsing movie shelves. */
(function (global) {
  'use strict';
  var waiting = [];
  var script = null;
  var timer = null;
  function complete(error) {
    global.clearTimeout(timer);
    if (script) script.onload = script.onerror = null;
    if (error && script && script.parentNode) script.parentNode.removeChild(script);
    script = null;
    var callbacks = waiting;
    waiting = [];
    callbacks.forEach(function (callback) { callback(error); });
  }
  function load(callback) {
    if (global.Hls) { callback(null); return; }
    waiting.push(callback);
    if (script) return;
    script = document.createElement('script');
    script.src = 'vendor/hls-1.7.3.min.js';
    script.async = true;
    script.onload = function () { complete(global.Hls ? null : new Error('HLS unavailable')); };
    script.onerror = function () { complete(new Error('HLS download failed')); };
    timer = global.setTimeout(function () { complete(new Error('HLS download timeout')); }, 10000);
    document.head.appendChild(script);
  }
  function canUseMse() {
    var source = global.MediaSource || global.WebKitMediaSource;
    return !!(source && typeof source.isTypeSupported === 'function');
  }
  function stripPngTsHeader(data) {
    if (!(data instanceof ArrayBuffer) || data.byteLength < 380) return data;
    var u8 = new Uint8Array(data);
    if (u8[0] !== 0x89 || u8[1] !== 0x50 || u8[2] !== 0x4e || u8[3] !== 0x47) return data;
    var limit = Math.min(u8.length - 377, 16384);
    for (var i = 8; i <= limit; i++) {
      if (u8[i] === 0x47 && u8[i + 188] === 0x47 && u8[i + 376] === 0x47) return data.slice(i);
    }
    return data;
  }
  function createTsFragmentLoader(Hls) {
    var BaseLoader = Hls && Hls.DefaultConfig && Hls.DefaultConfig.loader;
    if (!BaseLoader) return undefined;
    function TsFragmentLoader(config) { BaseLoader.call(this, config); }
    TsFragmentLoader.prototype = Object.create(BaseLoader.prototype);
    TsFragmentLoader.prototype.constructor = TsFragmentLoader;
    TsFragmentLoader.prototype.load = function (context, config, callbacks) {
      var origSuccess = callbacks.onSuccess;
      var wrapped = Object.assign({}, callbacks, {
        onSuccess: function (response, stats, ctx, networkDetails) {
          if (response && response.data) response.data = stripPngTsHeader(response.data);
          return origSuccess.call(this, response, stats, ctx, networkDetails);
        }
      });
      BaseLoader.prototype.load.call(this, context, config, wrapped);
    };
    return TsFragmentLoader;
  }
  global.KhoWebHls = {
    canUseMse: canUseMse,
    preferMse: function () {
      var agent = global.navigator ? global.navigator.userAgent : '';
      var nativeDevice = /tizen|web0s|webos|netcast|smart[- ]?tv|hbbtv|android tv|ipad|iphone|ipod/i.test(agent);
      var safari = /safari/i.test(agent) && !/chrome|chromium|crios|edg|opr/i.test(agent);
      return canUseMse() && !nativeDevice && !safari;
    },
    open: function (player, url, token) {
      load(function (error) {
        if (player.token !== token) return;
        if (error || !global.Hls || !global.Hls.isSupported()) {
          player.fail('Trình duyệt không mở được HLS. Hãy thử nguồn khác hoặc cài bản Samsung qua Apps2Samsung.');
          return;
        }
        try {
          var cfg = {
            enableWorker: true, maxBufferLength: 15, maxMaxBufferLength: 30, backBufferLength: 10, maxBufferSize: 64 * 1024 * 1024, capLevelToPlayerSize: true, startLevel: 0,
            nudgeOffset: 0.2, nudgeMaxRetry: 5, maxBufferHole: 0.5, renderTextTracksNatively: true,
            manifestLoadingMaxRetry: 0, levelLoadingMaxRetry: 0, manifestLoadingTimeOut: 6000, levelLoadingTimeOut: 6000,
            manifestLoadPolicy: { default: { maxTimeToFirstByteMs: 6000, maxLoadTimeMs: 8000, timeoutRetry: { maxNumRetry: 0, retryDelayMs: 0, maxRetryDelayMs: 0 }, errorRetry: { maxNumRetry: 0, retryDelayMs: 0, maxRetryDelayMs: 0 } } },
            playlistLoadPolicy: { default: { maxTimeToFirstByteMs: 6000, maxLoadTimeMs: 8000, timeoutRetry: { maxNumRetry: 0, retryDelayMs: 0, maxRetryDelayMs: 0 }, errorRetry: { maxNumRetry: 0, retryDelayMs: 0, maxRetryDelayMs: 0 } } },
            fragLoadPolicy: { default: { maxTimeToFirstByteMs: 8000, maxLoadTimeMs: 30000, timeoutRetry: { maxNumRetry: 2, retryDelayMs: 500, maxRetryDelayMs: 2000 }, errorRetry: { maxNumRetry: 2, retryDelayMs: 500, maxRetryDelayMs: 2000 } } }
          };
          var fLoader = createTsFragmentLoader(global.Hls);
          if (fLoader) cfg.fLoader = fLoader;
          var hls = new global.Hls(cfg);
          player.hls = hls;
          hls.on(global.Hls.Events.MEDIA_ATTACHED, function () {
            if (player.token === token && player.hls === hls) hls.loadSource(url);
          });
          hls.on(global.Hls.Events.ERROR, function (event, data) {
            if (!data || player.token !== token || player.hls !== hls) return;
            var details = data.details || '';
            var status = data.response && data.response.code;
            var unrecoverable = (details === 'manifestLoadError' || details === 'manifestLoadTimeOut' || details === 'levelLoadError' || details === 'levelLoadTimeOut') && (data.fatal || status === 404 || status === 403 || status === 0);
            if (data.fatal || unrecoverable) player.fail('Không phát được nguồn HLS này. Nhấn Return để chọn nguồn khác.');
          });
          hls.attachMedia(player.video);
        } catch (ignore) { if (player.token === token) player.fail('Không khởi động được trình phát HLS. Nhấn Return để chọn nguồn khác.'); }
      });
    }
  };
}(window));
