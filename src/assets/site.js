/*
 * Offers the page in the visitor's own language, once, when we have it.
 * Remembers a dismissal in localStorage; no cookies, nothing is sent.
 */
(function () {
  'use strict';

  var KEY = 'faktly-lang-hint';
  var node = document.getElementById('page-langs');
  var bar = document.getElementById('suggest');

  // Close the language menu when clicking elsewhere.
  document.addEventListener('click', function (e) {
    var menu = document.querySelector('.lang[open]');
    if (menu && !menu.contains(e.target)) menu.removeAttribute('open');
  });

  // Picking a language by hand also means we should stop suggesting one.
  Array.prototype.forEach.call(document.querySelectorAll('.lang a'), function (a) {
    a.addEventListener('click', function () {
      try { localStorage.setItem(KEY, '1'); } catch (e) { /* private mode */ }
    });
  });

  if (!node || !bar) return;
  try {
    if (localStorage.getItem(KEY)) return;
  } catch (e) {
    return;
  }
  var data = JSON.parse(node.textContent);
  var here = document.documentElement.getAttribute('data-lang');
  var wanted = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || ''];
  var target = null;
  for (var i = 0; i < wanted.length; i++) {
    var code = String(wanted[i]).toLowerCase().slice(0, 2);
    if (code === here) return;
    if (data.pages[code]) {
      target = code;
      break;
    }
  }
  if (!target) return;
  var text = data.texts[target];
  var label = bar.querySelector('[data-text]');
  var link = bar.querySelector('a');
  label.textContent = text[0];
  link.textContent = text[1];
  link.href = data.pages[target];
  link.setAttribute('hreflang', target);
  bar.hidden = false;
  bar.querySelector('button').addEventListener('click', function () {
    bar.hidden = true;
    try { localStorage.setItem(KEY, '1'); } catch (e) { /* private mode */ }
  });
  link.addEventListener('click', function () {
    try { localStorage.setItem(KEY, '1'); } catch (e) { /* private mode */ }
  });
})();
