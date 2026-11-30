// 오프라인 완전 지원 서비스워커 (Tailwind CDN Opaque 캐싱 + 약신호 타임아웃 + API 제외)
const CACHE_NAME = 'khnp-v8';
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json'
];
const TAILWIND_CDN = 'https://cdn.tailwindcss.com';

self.addEventListener('install', function(e) {
  self.skipWaiting();
  e.waitUntil(
    caches.open(CACHE_NAME).then(function(cache) {
      // 핵심 로컬 파일 사전 캐싱
      const localPromises = cache.addAll(CORE_ASSETS).catch(function() {});
      // Tailwind CSS CDN 사전 캐싱 (Opaque 응답 허용)
      const cdnPromise = fetch(new Request(TAILWIND_CDN, { mode: 'no-cors' }))
        .then(function(res) {
          if (res && (res.status === 200 || res.type === 'opaque')) {
            return cache.put(TAILWIND_CDN, res);
          }
        })
        .catch(function() {});
      return Promise.all([localPromises, cdnPromise]);
    })
  );
});

self.addEventListener('activate', function(e) {
  e.waitUntil(
    caches.keys().then(function(keys) {
      return Promise.all(
        keys.map(function(k) {
          if (k !== CACHE_NAME) return caches.delete(k);
        })
      );
    }).then(function() {
      return self.clients.claim();
    })
  );
});

function fetchWithTimeout(request, ms) {
  return new Promise(function(resolve, reject) {
    const timer = setTimeout(function() {
      reject(new Error('Network timeout'));
    }, ms);
    fetch(request).then(function(res) {
      clearTimeout(timer);
      resolve(res);
    }).catch(function(err) {
      clearTimeout(timer);
      reject(err);
    });
  });
}

self.addEventListener('fetch', function(e) {
  if (e.request.method !== 'GET') return;

  const url = new URL(e.request.url);

  // 1. 클라우드 동기화 API(Firebase Realtime Database)는 캐싱하지 않고 항상 실시간 네트워크로 요청
  if (
    url.hostname.includes('firebaseio.com') ||
    url.hostname.includes('firebasedatabase.app') ||
    url.hostname.includes('getpantry.cloud')
  ) {
    return;
  }

  // 2. Tailwind CDN은 Cache-First + 백그라운드 갱신 (Opaque status === 0 허용)
  if (url.hostname.includes('cdn.tailwindcss.com')) {
    e.respondWith(
      caches.match(e.request).then(function(cached) {
        const networkFetch = fetch(e.request).then(function(res) {
          if (res && (res.status === 200 || res.type === 'opaque')) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then(function(cache) {
              cache.put(e.request, copy);
            });
          }
          return res;
        }).catch(function() {
          return cached;
        });
        return cached || networkFetch;
      })
    );
    return;
  }

  // 3. 페이지 탐색 및 기타 리소스: Network-First (약신호 3초 타임아웃 -> 즉시 캐시 전환)
  e.respondWith(
    fetchWithTimeout(e.request, 3000)
      .then(function(res) {
        if (res && (res.status === 200 || res.type === 'opaque')) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then(function(cache) {
            cache.put(e.request, copy);
          });
        }
        return res;
      })
      .catch(function() {
        return caches.match(e.request).then(function(matched) {
          if (matched) return matched;
          if (e.request.mode === 'navigate') {
            return caches.match('./index.html').then(function(r) {
              return r || caches.match('./');
            });
          }
        });
      })
  );
});
