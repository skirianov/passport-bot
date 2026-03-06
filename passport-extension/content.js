// Content script - runs on pasport.org.ua pages
(function () {
  'use strict';

  const SERVICE_ID = '4'; // Biometric passport
  const CHECK_TIMEOUT = 20000; // 20 seconds max wait for API

  let isChecking = false;
  let apiResult = null;

  // ============================================================================
  // LOGGING
  // ============================================================================

  const log = (msg, data = null) => {
    const time = new Date().toLocaleTimeString('en-CA', { hour12: false });
    if (data) {
      console.log(`[PASSPORT ${time}] ${msg}`, data);
    } else {
      console.log(`[PASSPORT ${time}] ${msg}`);
    }
  };

  // ============================================================================
  // CLOUDFLARE DETECTION
  // ============================================================================

  function isCloudflareChallenge() {
    // Check for DEFINITIVE Cloudflare challenge elements (not just text)

    // 1. Cloudflare Turnstile iframe (the checkbox)
    if (document.querySelector('iframe[src*="challenges.cloudflare.com"]')) {
      return true;
    }

    // 2. Cloudflare challenge form
    if (document.querySelector('#challenge-form')) {
      return true;
    }

    // 3. Challenge running indicator
    if (document.querySelector('#challenge-running')) {
      return true;
    }

    // 4. Turnstile widget
    if (document.querySelector('.cf-turnstile')) {
      return true;
    }

    // 5. Check for challenge page with specific Cloudflare markers
    const html = document.documentElement?.innerHTML || '';
    if (html.includes('cf-challenge-running') || html.includes('data-cf-challenge')) {
      return true;
    }

    // 6. Ray ID + "Verify you are human" combo (very specific)
    const text = document.body?.innerText || '';
    if (text.includes('Verify you are human') && html.includes('data-ray')) {
      return true;
    }

    return false;
  }

  // ============================================================================
  // QUEUE DETECTION (different from challenge!)
  // ============================================================================

  function isInQueue() {
    // Don't confuse challenge with queue
    if (isCloudflareChallenge()) return false;

    const text = document.body?.innerText || '';
    return (
      text.includes('Waiting Room') ||
      text.includes('додано до черги') ||
      text.includes('час очікування') ||
      document.querySelector('#waitTime') !== null
    );
  }

  function getQueueMinutes() {
    const el = document.querySelector('#waitTime');
    if (!el) return 60;

    const text = el.innerText;
    const minMatch = text.match(/(\d+)\s*хв/);
    if (minMatch) return parseInt(minMatch[1]);

    const hourMatch = text.match(/(\d+)\s*год/);
    if (hourMatch) return parseInt(hourMatch[1]) * 60;

    return 60;
  }

  // ============================================================================
  // API HOOK INJECTION
  // ============================================================================

  function injectHook() {
    if (window.__passportHooked) return;

    const script = document.createElement('script');
    script.src = chrome.runtime.getURL('injected.js');
    script.onload = () => script.remove();
    (document.head || document.documentElement).appendChild(script);
  }

  // ============================================================================
  // API RESPONSE LISTENER
  // ============================================================================

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    if (event.data?.type !== 'PASSPORT_API_RESPONSE') return;

    log('API response received');
    apiResult = event.data;
  });

  // ============================================================================
  // CHECK LOGIC
  // ============================================================================

  async function runCheck() {
    if (isChecking) {
      log('Already checking');
      return;
    }

    // CLOUDFLARE CHALLENGE = ALARMA!!!
    if (isCloudflareChallenge()) {
      log('🚨 CLOUDFLARE CHALLENGE DETECTED!');
      chrome.runtime.sendMessage({
        type: 'CLOUDFLARE_CHALLENGE',
        url: location.href,
      });
      return;
    }

    // Queue check
    if (isInQueue()) {
      const minutes = getQueueMinutes();
      log(`In queue: ${minutes} min`);
      chrome.runtime.sendMessage({ type: 'QUEUE_DETECTED', waitMinutes: minutes });
      startQueueMonitor();
      return;
    }

    isChecking = true;
    apiResult = null;
    log('Running check...');

    try {
      // Find dropdown
      const select = document.querySelector('#service');
      if (!select) {
        throw new Error('Service dropdown not found');
      }

      // Trigger API call
      select.value = SERVICE_ID;
      select.dispatchEvent(new Event('change', { bubbles: true }));

      // Wait for response
      let waited = 0;
      while (!apiResult && waited < CHECK_TIMEOUT) {
        await sleep(500);
        waited += 500;
      }

      if (!apiResult) {
        throw new Error('API timeout');
      }

      // Parse response - handle both formats:
      // Format 1: { days: [...] }
      // Format 2: [...]
      let data = apiResult.data;

      // Unwrap if nested in { days: [...] }
      if (data && data.days && Array.isArray(data.days)) {
        data = data.days;
      }

      if (!data || !Array.isArray(data)) {
        throw new Error('Invalid API response');
      }

      // Count slots - FILTER PHANTOMS
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const availableDays = data.filter(d => {
        // Must have slots
        if ((d.allowedJobCount || 0) <= 0) return false;

        // Date field can be "date" or "datePart"
        const dateStr = d.date || d.datePart;
        if (!dateStr) return false;

        // Date must be in future (no phantom past dates)
        const slotDate = new Date(dateStr);
        if (isNaN(slotDate.getTime())) return false;
        if (slotDate < today) return false;

        return true;
      });

      const totalSlots = availableDays.reduce((sum, d) => sum + (d.allowedJobCount || 0), 0);

      if (totalSlots > 0) {
        log(`SLOTS FOUND: ${totalSlots}`);

        chrome.runtime.sendMessage({
          type: 'SLOTS_FOUND',
          slots: totalSlots,
          days: availableDays.map(d => ({
            date: (d.date || d.datePart || '').split('T')[0], // "2025-12-23T00:00:00" -> "2025-12-23"
            slots: d.allowedJobCount,
          })),
        });
      } else {
        log('No slots');
        chrome.runtime.sendMessage({ type: 'NO_SLOTS' });
      }

    } catch (e) {
      log('Check error:', e.message);
      chrome.runtime.sendMessage({ type: 'CHECK_ERROR', error: e.message });
    } finally {
      isChecking = false;
    }
  }

  // ============================================================================
  // QUEUE MONITOR
  // ============================================================================

  let queueMonitorInterval = null;

  function startQueueMonitor() {
    if (queueMonitorInterval) return;

    log('Starting queue monitor');
    queueMonitorInterval = setInterval(() => {
      if (!isInQueue()) {
        log('Queue cleared!');
        clearInterval(queueMonitorInterval);
        queueMonitorInterval = null;
        chrome.runtime.sendMessage({ type: 'QUEUE_CLEARED' });
      } else {
        log(`Still in queue: ${getQueueMinutes()} min`);
      }
    }, 30000);
  }

  // ============================================================================
  // MESSAGE HANDLING
  // ============================================================================

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'CHECK') {
      runCheck();
    }
  });

  // ============================================================================
  // HELPERS
  // ============================================================================

  function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  // ============================================================================
  // INIT
  // ============================================================================

  function init() {
    log('Content script loaded');

    // CLOUDFLARE CHECK FIRST - ALARMA!!!
    if (isCloudflareChallenge()) {
      log('🚨 CLOUDFLARE CHALLENGE ON LOAD!');
      chrome.runtime.sendMessage({
        type: 'CLOUDFLARE_CHALLENGE',
        url: location.href,
      });
      return; // Don't inject hook, don't do anything else
    }

    injectHook();

    // Check if already in queue
    if (isInQueue()) {
      const minutes = getQueueMinutes();
      log(`Already in queue: ${minutes} min`);
      chrome.runtime.sendMessage({ type: 'QUEUE_DETECTED', waitMinutes: minutes });
      startQueueMonitor();
    }
  }

  // Run immediately if ready, otherwise wait
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
