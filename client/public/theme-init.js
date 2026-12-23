(function () {
  try {
    var raw = localStorage.getItem('fm-ui-preferences');
    var theme = 'system';
    if (raw) {
      var parsed = JSON.parse(raw);
      if (parsed && parsed.state && typeof parsed.state.theme === 'string') {
        theme = parsed.state.theme;
      }
    }
    var isDark = false;
    if (theme === 'dark') isDark = true;
    else if (theme === 'light') isDark = false;
    else if (theme === 'auto_time') {
      var h = new Date().getHours();
      isDark = h < 6 || h >= 18;
    } else {
      isDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    }
    document.documentElement.classList.toggle('dark', isDark);
  } catch (e) {}

  try {
    var preload = document.getElementById('buyo-google-fonts-preload');
    if (preload && preload.href) {
      var sheet = document.createElement('link');
      sheet.rel = 'stylesheet';
      sheet.media = 'print';
      sheet.href = preload.href;
      sheet.addEventListener(
        'load',
        function () {
          sheet.media = 'all';
        },
        { once: true }
      );
      document.head.appendChild(sheet);
      if (sheet.sheet) {
        sheet.media = 'all';
      }
    }
  } catch (e) {}
})();
