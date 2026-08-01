/*=== view ===*/
function render() {
  var f = POSTER;
  poster.style.width = (f.width || 684) + 'px';
  poster.style.height = (f.height || 1216) + 'px';
  poster.className = 'poster tpl-' + tpl;
  applyCustomCss(f);
  var content = document.createElement('div');
  content.className = 'pz-content tpl-' + tpl;
  if (f.accent) { content.style.setProperty('--accent', f.accent); content.style.setProperty('--accent-ink', f.accent); }
  if (f.customHtml) { content.innerHTML = f.customHtml; highlightNumbers(content); mountContent(content); return; }
  var pts = (f.points || []).map(function (t, i) {
    return '<div class="pz-pt"><div class="pz-no">' + (i + 1) + '</div><p>' + esc(t) + '</p></div>';
  }).join('');
  content.innerHTML =
    headerHTML(f) +
    '<section class="pz-glass pz-lead"><div class="pz-seclabel">核心定义</div><p class="pz-lead-t">' + esc(f.lead || '') + '</p></section>' +
    '<section class="pz-glass pz-points"><div class="pz-seclabel">要点速览</div>' + pts + '</section>' +
    '<section class="pz-glass pz-quote"><p>' + esc(f.quote || '') + '</p></section>' +
    riskHTML(f);
  highlightNumbers(content);
  mountContent(content);
}

/*=== data ===*/
function render() {
  var f = POSTER;
  poster.style.width = (f.width || 684) + 'px';
  poster.style.height = (f.height || 1216) + 'px';
  poster.className = 'poster tpl-' + tpl;
  applyCustomCss(f);
  var content = document.createElement('div');
  content.className = 'pz-content tpl-' + tpl;
  if (f.accent) { content.style.setProperty('--accent', f.accent); content.style.setProperty('--accent-ink', f.accent); }
  if (f.customHtml) { content.innerHTML = f.customHtml; highlightNumbers(content); mountContent(content); return; }
  var kpis = (f.kpis || []).map(function (k) {
    return '<div class="pz-kpi card' + (k.warn ? ' warn' : '') + '"><div class="k">' + esc(k.k) + '</div><div class="v">' + esc(k.v) + '</div></div>';
  }).join('');
  var bars = (f.bars || []).map(function (b) {
    var pct = Math.max(4, Math.min(100, Math.round((b.val / b.max) * 100)));
    return '<div class="pz-bar' + (b.down ? ' down' : '') + '"><div class="lab">' + esc(b.lab) + '</div><div class="track"><div class="fill" style="width:' + pct + '%">' + esc(String(b.val)) + (b.suffix || '') + '</div></div></div>';
  }).join('');
  content.innerHTML =
    headerHTML(f) +
    '<section class="pz-glass pz-kpi">' + kpis + '</section>' +
    '<section class="pz-glass pz-bars"><div class="pz-seclabel">数据透视</div>' + bars + '</section>' +
    '<section class="pz-glass pz-insight"><div class="pz-seclabel">洞察</div><p>' + esc(f.insight || '') + '</p></section>' +
    riskHTML(f);
  highlightNumbers(content);
  mountContent(content);
}

/*=== compare ===*/
function render() {
  var f = POSTER;
  poster.style.width = (f.width || 684) + 'px';
  poster.style.height = (f.height || 1216) + 'px';
  poster.className = 'poster tpl-' + tpl;
  applyCustomCss(f);
  var content = document.createElement('div');
  content.className = 'pz-content tpl-' + tpl;
  if (f.accent) { content.style.setProperty('--accent', f.accent); content.style.setProperty('--accent-ink', f.accent); }
  if (f.customHtml) { content.innerHTML = f.customHtml; highlightNumbers(content); mountContent(content); return; }
  var cols = f.cols || [];
  var chead = '<div class="chead"><div class="ch dim">维度</div>' +
    cols.map(function (c) { return '<div class="ch">' + esc(c.name) + '</div>'; }).join('') + '</div>';
  function cell(val, key, best) { return '<div class="cell' + (best === key ? ' best' : '') + '">' + esc(val) + '</div>'; }
  var rows = (f.rows || []).map(function (r) {
    return '<div class="crow"><div class="cdim">' + esc(r.dim) + '</div>' +
      cell(r.a, 'a', r.better) + cell(r.b, 'b', r.better) + cell(r.c, 'c', r.better) + '</div>';
  }).join('');
  content.innerHTML =
    headerHTML(f) +
    '<section class="pz-glass pz-cmp3">' + chead + rows + '</section>' +
    '<section class="pz-glass pz-insight"><div class="pz-seclabel">小结</div><p>' + esc(f.note || '') + '</p></section>' +
    riskHTML(f);
  highlightNumbers(content);
  mountContent(content);
}

/*=== notice ===*/
function render() {
  var f = POSTER;
  poster.style.width = (f.width || 684) + 'px';
  poster.style.height = (f.height || 1216) + 'px';
  poster.className = 'poster tpl-' + tpl;
  applyCustomCss(f);
  var content = document.createElement('div');
  content.className = 'pz-content tpl-' + tpl;
  if (f.accent) { content.style.setProperty('--accent', f.accent); content.style.setProperty('--accent-ink', f.accent); }
  if (f.customHtml) { content.innerHTML = f.customHtml; highlightNumbers(content); mountContent(content); return; }
  var benefits = (f.benefits || []).map(function (b, i) {
    return '<div class="pz-pt"><div class="pz-no">' + (i + 1) + '</div><p>' + esc(b) + '</p></div>';
  }).join('');
  content.innerHTML =
    headerHTML(f) +
    '<section class="pz-glass pz-notice"><p>' + esc(f.notice || '') + '</p></section>' +
    '<section class="pz-glass pz-points"><div class="pz-seclabel">开业礼遇</div>' + benefits + '</section>' +
    '<section class="pz-glass pz-cta"><div class="pz-cta-t">' + esc(f.cta || '') + '</div></section>' +
    riskHTML(f);
  highlightNumbers(content);
  mountContent(content);
}
