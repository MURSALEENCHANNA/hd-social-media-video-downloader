/* HD Video Grabber — Android (Capacitor) shell bootstrap.
   Runs before app.js so API_BASE is configured for the remote server. */
(function () {
  var KEY = 'hdvg_server_url';
  var url = '';

  try { url = localStorage.getItem(KEY) || ''; } catch (e) {}

  if (!url) {
    url = window.prompt(
      'HD Video Grabber needs the address of the download server.\n\n' +
      'Enter the server URL (for example http://192.168.1.5:3000):',
      'http://192.168.1.5:3000'
    ) || '';
    if (url) {
      try { localStorage.setItem(KEY, url); } catch (e) {}
    }
  }

  if (url) window.APP_API_BASE = url.trim().replace(/\/+$/, '');

  // Expose a way to change the server later via the small link in the footer.
  window.setGrabberServer = function () {
    var next = window.prompt('Enter a new server URL:', window.APP_API_BASE || '');
    if (next) {
      next = next.trim().replace(/\/+$/, '');
      try { localStorage.setItem(KEY, next); } catch (e) {}
      window.location.reload();
    }
  };
})();
