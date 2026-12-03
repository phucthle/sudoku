(function () {
    'use strict';

    if (!('serviceWorker' in navigator)) return;

    const STYLE_ID = 'pwa-update-style';
    const REGION_ID = 'pwa-update-region';
    const BANNER_ID = 'pwa-update-banner';
    const UPDATE_BTN_ID = 'pwa-update-now-btn';
    const DISMISS_BTN_ID = 'pwa-update-later-btn';
    const supportsPopover = Object.hasOwn(HTMLElement.prototype, 'popover');

    let waitingWorker = null;
    let refreshing = false;
    let activeRegistration = null;

    function injectStyles() {
        if (document.getElementById(STYLE_ID)) return;
        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = [
            '.pwa-update-region {',
            '    position: fixed;',
            '    inset: auto 12px max(12px, env(safe-area-inset-bottom)) 12px;',
            '    z-index: 9999;',
            '    display: flex;',
            '    justify-content: center;',
            '    pointer-events: none;',
            '}',
            '.pwa-update-banner {',
            '    pointer-events: auto;',
            '    width: min(100%, 440px);',
            '    margin: 0;',
            '    padding: 12px 14px;',
            '    border-radius: 10px;',
            '    border: 1px solid #2b3a55;',
            '    background: #1b2437;',
            '    color: #ffffff;',
            '    box-shadow: 0 8px 24px rgba(15, 23, 42, 0.28);',
            '    display: flex;',
            '    flex-wrap: wrap;',
            '    align-items: center;',
            '    justify-content: space-between;',
            '    gap: 10px;',
            '    font-family: Arial, Helvetica, sans-serif;',
            '    font-size: 14px;',
            '    line-height: 1.4;',
            '}',
            '.pwa-update-banner[popover] {',
            '    position: fixed;',
            '    inset: auto 12px max(12px, env(safe-area-inset-bottom)) 12px;',
            '    margin-inline: auto;',
            '}',
            '.pwa-update-banner[hidden] { display: none !important; }',
            '.pwa-update-banner[popover]:not(:popover-open) { display: none; }',
            '.pwa-update-text { font-weight: bold; flex: 1 1 180px; }',
            '.pwa-update-actions { display: flex; align-items: center; gap: 8px; flex: none; }',
            '.pwa-update-btn {',
            '    padding: 7px 14px;',
            '    border-radius: 6px;',
            '    border: 1px solid transparent;',
            '    font-size: 13px;',
            '    font-weight: bold;',
            '    cursor: pointer;',
            '}',
            '.pwa-update-btn-primary { background: #1a73e8; color: #ffffff; }',
            '.pwa-update-btn-primary:hover { background: #1558b0; }',
            '.pwa-update-btn-primary:disabled { background: #6b96d6; cursor: default; }',
            '.pwa-update-btn-secondary { background: transparent; color: #dbe4f3; border-color: #5f6b7e; }',
            '.pwa-update-btn-secondary:hover { background: rgba(255, 255, 255, 0.1); }',
            '@media (prefers-reduced-motion: reduce) { .pwa-update-banner { transition: none; } }'
        ].join('\n');
        document.head.appendChild(style);
    }

    function ensureBanner() {
        let banner = document.getElementById(BANNER_ID);
        if (banner) return banner;

        injectStyles();

        const region = document.createElement('div');
        region.id = REGION_ID;
        region.className = 'pwa-update-region';
        region.setAttribute('role', 'region');
        region.setAttribute('aria-label', 'Thông báo cập nhật ứng dụng');

        banner = document.createElement('div');
        banner.id = BANNER_ID;
        banner.className = 'pwa-update-banner';
        banner.setAttribute('role', 'status');
        banner.setAttribute('aria-live', 'polite');

        if (supportsPopover) {
            banner.setAttribute('popover', 'manual');
        } else {
            banner.hidden = true;
        }

        const text = document.createElement('span');
        text.className = 'pwa-update-text';
        text.textContent = 'Đã có phiên bản mới sẵn sàng';

        const actions = document.createElement('div');
        actions.className = 'pwa-update-actions';

        const updateBtn = document.createElement('button');
        updateBtn.id = UPDATE_BTN_ID;
        updateBtn.type = 'button';
        updateBtn.className = 'pwa-update-btn pwa-update-btn-primary';
        updateBtn.textContent = 'Cập nhật ngay';

        const dismissBtn = document.createElement('button');
        dismissBtn.id = DISMISS_BTN_ID;
        dismissBtn.type = 'button';
        dismissBtn.className = 'pwa-update-btn pwa-update-btn-secondary';
        dismissBtn.textContent = 'Để sau';
        dismissBtn.setAttribute('aria-label', 'Đóng thông báo cập nhật');

        updateBtn.addEventListener('click', function () {
            if (!waitingWorker) return;
            updateBtn.disabled = true;
            updateBtn.textContent = 'Đang cập nhật...';
            waitingWorker.postMessage({ type: 'SKIP_WAITING' });
        });

        dismissBtn.addEventListener('click', function () {
            hideBanner();
        });

        actions.appendChild(updateBtn);
        actions.appendChild(dismissBtn);
        banner.appendChild(text);
        banner.appendChild(actions);
        region.appendChild(banner);
        document.body.appendChild(region);

        return banner;
    }

    function showBanner(worker) {
        if (!worker) return;
        waitingWorker = worker;
        const banner = ensureBanner();
        const updateBtn = document.getElementById(UPDATE_BTN_ID);
        if (updateBtn) {
            updateBtn.disabled = false;
            updateBtn.textContent = 'Cập nhật ngay';
        }
        if (supportsPopover) {
            if (!banner.matches(':popover-open')) {
                banner.showPopover();
            }
        } else {
            banner.hidden = false;
        }
    }

    function hideBanner() {
        const banner = document.getElementById(BANNER_ID);
        if (!banner) return;
        if (supportsPopover) {
            if (banner.matches(':popover-open')) {
                banner.hidePopover();
            }
        } else {
            banner.hidden = true;
        }
    }

    function watchInstallingWorker(worker) {
        if (!worker) return;
        worker.addEventListener('statechange', function () {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) {
                showBanner(worker);
            }
        });
    }

    navigator.serviceWorker.addEventListener('controllerchange', function () {
        if (refreshing) return;
        refreshing = true;
        window.location.reload();
    });

    window.addEventListener('load', function () {
        navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(function (registration) {
            activeRegistration = registration;

            if (registration.waiting && navigator.serviceWorker.controller) {
                showBanner(registration.waiting);
            }

            if (registration.installing) {
                watchInstallingWorker(registration.installing);
            }

            registration.addEventListener('updatefound', function () {
                watchInstallingWorker(registration.installing);
            });
        }).catch(function () {
            // Keep app functional when running over file:// or restricted origins
        });
    });

    document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible' && navigator.onLine && activeRegistration) {
            activeRegistration.update().catch(function () {});
        }
    });
})();
