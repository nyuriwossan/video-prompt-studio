// 動画プロンプト工房 Service Worker（ビルド時に値が埋め込まれる）
// 方針（設計書4章）:
//  - キャッシュ名は `vps-{環境}-{ビルド}`。削除するのは自分の環境の古いキャッシュだけ。
//    同じオリジンの他の工房のキャッシュ・IndexedDB・localStorage には触れない。
//  - 本番の SW は自分の配下の `staging/` へのリクエストに応答しない（検証版は自分の SW を持つ）。
const ENV = "staging";
const BUILD = "0.5.0-20261231101314";
const FILES = ["assets/index-DqqKbx4_.js","assets/index-H1ge2a8E.css","data/data_meta.json","data/defaults.json","data/dictionary.json","data/direction_presets.json","data/material_rules.json","data/presets.json","data/services.json","data/style_phrases.json","data/style_presets.json","data/telop_styles.json","data/term_pairs.json","data/timing.json","icons/apple-touch-icon.png","icons/icon-192.png","icons/icon-32.png","icons/icon-512.png","icons/icon-maskable-512.png","manifest.webmanifest","terms.html"];
const PREFIX = `vps-${ENV}-`;
const CACHE = PREFIX + BUILD;
const SCOPE = new URL(self.registration.scope);

function ownsRequest(url) {
  if (url.origin !== SCOPE.origin) return false;
  if (!url.pathname.startsWith(SCOPE.pathname)) return false;
  // 本番の範囲に含まれる検証版の配下は扱わない
  const rest = url.pathname.slice(SCOPE.pathname.length);
  if (ENV !== 'staging' && (rest === 'staging' || rest.startsWith('staging/'))) return false;
  return true;
}

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(['./', ...FILES.map((f) => './' + f)])).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (!ownsRequest(url)) return;
  // 画面遷移はネットワーク優先（新しい版を早く届ける）、それ以外はキャッシュ優先
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('./', copy));
          return res;
        })
        .catch(() => caches.match('./', { cacheName: CACHE })),
    );
    return;
  }
  e.respondWith(caches.match(req, { cacheName: CACHE }).then((hit) => hit || fetch(req)));
});
