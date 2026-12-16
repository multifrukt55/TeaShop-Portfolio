// Ранний Telegram-адаптер: обычный script, не зависит от React/Vite-модулей.
(function () {
  var startup = window.TeaShopStartup;
  var attempted = false;
  var script = document.createElement('script');
  script.id = 'telegram-sdk';
  script.async = true;
  script.src = 'https://telegram.org/js/telegram-web-app.js?64';
  script.onload = function () {
    var app = window.Telegram && window.Telegram.WebApp;
    if (!app || typeof app.ready !== 'function') { startup.sdkFailed(); return; }
    if (attempted) return;
    attempted = true;
    // HTML-экран уже доступен. ready — сигнал отображения, не проверка платформы/авторизации.
    try { app.ready(); }
    catch (_) { startup.sdkReadyFailed(); return; }
    startup.sdkLoaded();
  };
  script.onerror = function () { startup.sdkFailed(); };
  document.head.appendChild(script);
})();
