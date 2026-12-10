/* Apply the chosen theme before anything is drawn, so there is no flash.
   Kept as its own file because the page's security policy blocks inline scripts. */
try { var t = localStorage.getItem('ss.theme'); if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t); } catch (e) {}
