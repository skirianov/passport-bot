// Injected script - hooks fetch/XHR to intercept API responses
// Runs in page context (not extension context)
(function () {
  'use strict';

  // Guard against double injection
  if (window.__passportHooked) return;
  window.__passportHooked = true;

  const TARGET_URL = '/api/v1/PreReg/GetDays';

  // ============================================================================
  // XHR HOOK
  // ============================================================================

  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url) {
    this._url = url;
    return origOpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function () {
    const xhr = this;

    if (xhr._url && xhr._url.includes(TARGET_URL)) {
      xhr.addEventListener('load', function () {
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            const data = JSON.parse(xhr.responseText);
            window.postMessage({
              type: 'PASSPORT_API_RESPONSE',
              data: data,
              url: xhr._url
            }, '*');
          } catch (e) { }
        }
      });
    }

    return origSend.apply(this, arguments);
  };

  // ============================================================================
  // FETCH HOOK
  // ============================================================================

  const origFetch = window.fetch;

  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : input?.url || '';

    if (url.includes(TARGET_URL)) {
      return origFetch.apply(this, arguments).then(response => {
        if (response.ok) {
          response.clone().json().then(data => {
            window.postMessage({
              type: 'PASSPORT_API_RESPONSE',
              data: data,
              url: url
            }, '*');
          }).catch(() => { });
        }
        return response;
      });
    }

    return origFetch.apply(this, arguments);
  };

})();
