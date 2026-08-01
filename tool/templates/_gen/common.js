var poster = document.getElementById('poster');
var bgImageEl = document.getElementById('bgImage');
var bgVideosEl = document.getElementById('bgVideos');
var esc = function (s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); };

function highlightNumbers(root) {
  if (!root) return;
  var re = /「([^」]+)」/g;
  var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
  var list = [];
  while (walker.nextNode()) list.push(walker.currentNode);
  list.forEach(function (node) {
    var txt = node.nodeValue;
    if (!re.test(txt)) return;
    re.lastIndex = 0;
    var frag = document.createDocumentFragment();
    var last = 0, m;
    while ((m = re.exec(txt))) {
      if (m.index > last) frag.appendChild(document.createTextNode(txt.slice(last, m.index)));
      var span = document.createElement('span');
      span.className = 'pz-num';
      span.textContent = m[1];
      frag.appendChild(span);
      last = m.index + m[0].length;
    }
    if (last < txt.length) frag.appendChild(document.createTextNode(txt.slice(last)));
    node.parentNode.replaceChild(frag, node);
  });
}
function applyCustomCss(f) {
  if (!f.customCss) return;
  var sid = 'poster-custom-css', sel = document.getElementById(sid);
  if (!sel) { sel = document.createElement('style'); sel.id = sid; sel.type = 'text/css'; document.head.appendChild(sel); }
  sel.textContent = f.customCss;
}
function headerHTML(f) {
  return '<header class="pz-head">' +
    '<div class="pz-kicker">' + esc(f.kicker || '') + '</div>' +
    '<h1 class="pz-h1"><span class="row">' + esc(f.title1 || '') + '</span>' +
    '<span class="row">' + esc(f.title2 || '') + '</span>' +
    '<span class="sub">' + esc(f.subtitle || '') + '</span></h1>' +
  '</header>';
}
function riskHTML(f) {
  return '<footer class="pz-glass pz-risk"><div class="pz-t">风险提示</div><p>' + esc(f.risk || '') + '</p></footer>';
}
function mountContent(c) {
  var old = poster.querySelector('.pz-content');
  if (old) poster.removeChild(old);
  poster.appendChild(c);
}
var tpl = '__SKIN__';
/*__RENDER__*/
function fitPoster() {
  var s = Math.min(window.innerWidth / (POSTER.width || 684), window.innerHeight / (POSTER.height || 1216));
  poster.style.transformOrigin = 'center center';
  poster.style.transform = 'scale(' + s + ')';
}
window.addEventListener('resize', fitPoster);
window.__poster = {
  el: poster, bgImageEl: bgImageEl, bgVideosEl: bgVideosEl,
  getConfig: function () { return POSTER; },
  setConfig: function (p) { Object.assign(POSTER, p); },
  render: render
};
fitPoster();
render();
