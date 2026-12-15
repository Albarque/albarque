/**
 * Inline script: runs before first paint, reads the current locale preference
 * from cookie/localStorage/navigator and applies the matching `lang`
 * attribute to <html>. Prevents a flash of the wrong language on localized
 * devices and keeps <html lang> in sync with the effective locale.
 */
const localeInit = `
(function() {
  try {
    function getCookie(name) {
      var match = document.cookie.match('(?:^|;\\\\s*)' + name + '=(.*?)(?:;|$)');
      return match ? decodeURIComponent(match[1]) : null;
    }
    function isSupported(locale) {
      return locale === 'en' || locale === 'zh-CN' || locale === 'ja';
    }
    function detect() {
      var cookie = getCookie('NEXT_LOCALE');
      if (cookie && isSupported(cookie)) return cookie;
      var stored = typeof window !== 'undefined' ? window.localStorage.getItem('albarque.prefs.v1.locale') : null;
      if (stored && isSupported(stored)) return stored;
      var browser = typeof navigator !== 'undefined' ? navigator.language || navigator.userLanguage : null;
      if (browser && browser.toLowerCase().startsWith('zh')) return 'zh-CN';
      if (browser && browser.toLowerCase().startsWith('ja')) return 'ja';
      return 'en';
    }
    document.documentElement.setAttribute('lang', detect());
  } catch (_) {
    document.documentElement.setAttribute('lang', 'en');
  }
})();
`;
export default function LocaleInitScript() {
  return <script dangerouslySetInnerHTML={{ __html: localeInit }} />;
}
