const state = {
  data: null,
  pointsById: {},
  questionsByPoint: {},
  categoryPoints: {},
  query: '',
  modalOpen: false,
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const app = $('#app');

function fmt(value) { return Number(value || 0).toLocaleString('zh-CN'); }
function escapeHtml(value = '') { return String(value).replace(/[&<>'"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c])); }
function encode(value) { return encodeURIComponent(value); }
function decode(value) { try { return decodeURIComponent(value); } catch { return value; } }
function rootCategory(category = '') { return category.split('/')[0] || '未分类'; }
function pointOf(question) { return question.pointIds?.map(id => state.pointsById[id]).find(Boolean) || null; }
function pointsOf(question) { return (question.pointIds || []).map(id => state.pointsById[id]).filter(Boolean); }
function unitsOf(question) { return (question.unitIds || []).map(id => state.data.unitsById[id]).filter(Boolean); }
function questionHref(id) { return `#q/${encode(id)}`; }
function pointHref(id) { return `#point/${encode(id)}`; }
function categoryHref(name) { return `#path/${encode(name)}`; }
function categoryPoints(category) { return state.categoryPoints[category] || []; }
function searchText(question) { return [question.question, ...pointsOf(question).flatMap(point => [point.title, point.category])].join(' ').toLowerCase(); }

function markdownLite(value = '') {
  let html = escapeHtml(value).replace(/\r/g, '');
  html = html.replace(/```[\s\S]*?```/g, block => `<pre>${block.replace(/^```\w*\n?/, '').replace(/```$/, '').trim()}</pre>`);
  html = html.replace(/^### (.+)$/gm, '<h3>$1</h3>').replace(/^## (.+)$/gm, '<h2>$1</h2>').replace(/^# (.+)$/gm, '<h1>$1</h1>');
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\*([^*]+)\*/g, '<em>$1</em>');
  html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
  html = html.replace(/^[-*] (.+)$/gm, '<li>$1</li>').replace(/(<li>.*<\/li>\n?)+/g, m => `<ul>${m}</ul>`);
  return html.split(/\n{2,}/).map(block => {
    const trimmed = block.trim();
    if (!trimmed) return '';
    if (/^<h[1-3]|^<ul>|^<pre>/.test(trimmed)) return trimmed;
    return `<p>${trimmed.replace(/\n/g, '<br>')}</p>`;
  }).join('');
}

function breadcrumb(items) {
  return `<nav class="breadcrumb" aria-label="面包屑">${items.map((item, index) => index < items.length - 1 ? `<a href="${item.href}">${escapeHtml(item.label)}</a><span>/</span>` : `<span>${escapeHtml(item.label)}</span>`).join('')}</nav>`;
}

function categoryLinks(active = '') {
  return state.data.categories.slice().sort((a, b) => b.frequency - a.frequency).map(category => `<a class="${category.name === active ? 'active' : ''}" href="${categoryHref(category.name)}"><span>${escapeHtml(category.name)}</span><small>${fmt(category.count)}</small></a>`).join('');
}

function renderHome() {
  const categories = state.data.categories.slice().sort((a, b) => b.frequency - a.frequency);
  app.innerHTML = `<div class="page-shell">
    <section class="page-intro reveal"><div><p class="kicker">题库</p><h1>面经题库</h1></div><div class="page-intro-copy"><div class="stats"><span><strong>${fmt(state.data.meta.questionCount)}</strong>道题</span><span><strong>${fmt(state.data.meta.pointCount)}</strong>个知识点</span><span><strong>${fmt(state.data.meta.categoryCount)}</strong>个方向</span></div></div></section>
    <section class="section reveal"><div class="section-heading"><h2>方向</h2></div><div class="direction-grid">${categories.map((category, index) => `<a class="direction-card ${category.name === 'AI Infra' ? 'featured' : ''}" href="${categoryHref(category.name)}"><div class="direction-card-top"><span>${String(index + 1).padStart(2, '0')}</span><span>${fmt(category.count)} 题</span></div><div><h3>${escapeHtml(category.name)}</h3><p>${escapeHtml((category.children || []).slice(0, 3).map(child => child.name).join(' · ') || '查看题目')}</p></div></a>`).join('')}</div></section>
  </div>`;
  reveal();
}

function directionTabs(active = '') {
  const categories = state.data.categories.slice().sort((a, b) => b.frequency - a.frequency);
  return `<nav class="direction-tabs" aria-label="面试方向">${categories.map(category => `<a class="${category.name === active ? 'active' : ''}" href="${categoryHref(category.name)}">${escapeHtml(category.name)}</a>`).join('')}</nav>`;
}

function knowledgeTree(categoryName, activePoint = '') {
  const points = categoryPoints(categoryName).slice().sort((a, b) => b.frequency - a.frequency);
  const groups = new Map();
  points.forEach(point => {
    const levels = point.category.split('/').slice(1, -1).filter(Boolean);
    const group = levels[0] || '其他';
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(point);
  });
  const items = [...groups.entries()].map(([group, entries]) => `<details class="tree-group" ${entries.some(point => point.id === activePoint) || groups.size === 1 ? 'open' : ''}><summary>${escapeHtml(group)}<span>${fmt(entries.length)}</span></summary><div class="tree-children">${entries.map(point => `<a class="tree-point ${point.id === activePoint ? 'active' : ''}" href="${pointHref(point.id)}"><span>${escapeHtml(point.title)}</span><small>${fmt(point.frequency)}</small></a>`).join('')}</div></details>`).join('');
  return `<aside class="knowledge-tree"><div class="tree-head"><span>知识点</span><small>${fmt(points.length)}</small></div>${items || '<p class="tree-empty">暂无知识点</p>'}</aside>`;
}

function renderPath(categoryName) {
  const category = state.data.categories.find(item => item.name === categoryName);
  if (!category) return renderHome();
  const points = categoryPoints(categoryName).slice().sort((a, b) => b.frequency - a.frequency);
  app.innerHTML = `<div class="page-shell">${directionTabs(categoryName)}${breadcrumb([{ label: '题库', href: '#home' }, { label: categoryName, href: categoryHref(categoryName) }])}<section class="list-layout">${knowledgeTree(categoryName)}<section><div class="content-heading"><div><p class="kicker">${escapeHtml(categoryName)}</p><h1>${escapeHtml(categoryName)}</h1></div><p>${fmt(points.length)} 个知识点</p></div><div class="point-list">${points.length ? points.map(point => `<a class="point-row" href="${pointHref(point.id)}"><div><h3>${escapeHtml(point.title)}</h3><p>${escapeHtml(point.category.split('/').slice(1, -1).join(' / ') || categoryName)}</p></div><div class="row-meta">${fmt(point.frequency)} 次出现<br><span class="row-arrow">→</span></div></a>`).join('') : '<div class="empty">没有知识点。</div>'}</div></section></section></div>`;
  reveal();
}

function renderPoint(pointId) {
  const point = state.pointsById[pointId];
  if (!point) return renderHome();
  const questions = (state.questionsByPoint[pointId] || []).slice().sort((a, b) => b.frequency - a.frequency || a.original_order - b.original_order);
  const category = rootCategory(point.category);
  app.innerHTML = `<div class="page-shell">${directionTabs(category)}${breadcrumb([{ label: '题库', href: '#home' }, { label: category, href: categoryHref(category) }, { label: point.title, href: pointHref(point.id) }])}<section class="list-layout">${knowledgeTree(category, point.id)}<section><div class="content-heading"><div><p class="kicker">${escapeHtml(point.category)}</p><h1>${escapeHtml(point.title)}</h1></div><p>${fmt(questions.length)} 道题</p></div><div class="question-list">${questions.length ? questions.map((question, index) => `<a class="question-row" href="${questionHref(question.id)}"><div><h3>${escapeHtml(question.question)}</h3><p>问法 ${index + 1} · ${question.answer ? '含答案' : '待补充答案'}</p></div><div class="row-meta">${fmt(question.frequency)} 次出现<br><span class="row-arrow">→</span></div></a>`).join('') : '<div class="empty">这个知识点暂时没有题目。</div>'}</div></section></section></div>`;
  reveal();
}

function renderQuestion(questionId) {
  const question = state.data.questions.find(item => item.id === questionId);
  if (!question) return renderHome();
  const point = pointOf(question);
  const pointQuestions = point ? (state.questionsByPoint[point.id] || []).slice().sort((a, b) => b.frequency - a.frequency || a.original_order - b.original_order) : [];
  const currentIndex = pointQuestions.findIndex(item => item.id === question.id);
  const previous = pointQuestions[currentIndex - 1];
  const next = pointQuestions[currentIndex + 1];
  const category = point ? rootCategory(point.category) : '未分类';
  const units = unitsOf(question).slice(0, 8);
  const variants = pointQuestions;
  app.innerHTML = `<div class="page-shell">${directionTabs(category)}${breadcrumb([{ label: '题库', href: '#home' }, { label: category, href: categoryHref(category) }, ...(point ? [{ label: point.title, href: pointHref(point.id) }] : []), { label: `问法 ${currentIndex >= 0 ? currentIndex + 1 : 1}`, href: questionHref(question.id) }])}<section class="detail-layout">${point ? knowledgeTree(category, point.id) : '<aside class="knowledge-tree"><div class="tree-head">知识点</div><p class="tree-empty">待归类</p></aside>'}<article class="detail-main"><p class="kicker">${escapeHtml(point?.title || '原始面经')} · 问法 ${currentIndex >= 0 ? currentIndex + 1 : 1}</p><h1>${escapeHtml(question.question)}</h1><div class="detail-meta"><span>出现 ${fmt(question.frequency)} 次</span><span>${question.answer ? '已有答案' : '暂无答案'}</span><span>${escapeHtml(question.source_kind === 'infra' ? '公开推理优化资料' : '面经原题')}</span></div><div class="answer">${question.answer ? markdownLite(question.answer) : '<p>这道题目前没有整理答案。</p>'}</div>${units.length ? `<section class="question-units"><h2>追问维度</h2><div>${units.map(unit => `<span>${escapeHtml(unit.title)}</span>`).join('')}</div></section>` : ''}<section class="variant-section"><div class="variant-heading"><h2>同一知识点 · ${fmt(variants.length)} 种问法</h2><a href="${point ? pointHref(point.id) : '#home'}">全部题目 →</a></div><ol class="variant-list">${variants.map((item, index) => `<li><a class="${item.id === question.id ? 'current' : ''}" href="${questionHref(item.id)}"><span>${String(index + 1).padStart(2, '0')}</span><span>${escapeHtml(item.question)}</span><span>→</span></a></li>`).join('')}</ol></section><div class="detail-pager">${previous ? `<a href="${questionHref(previous.id)}"><span>上一问法</span>${escapeHtml(previous.question)}</a>` : '<span></span>'}${next ? `<a href="${questionHref(next.id)}" style="text-align:right"><span>下一问法</span>${escapeHtml(next.question)}</a>` : '<span></span>'}</div></article></section></div>`;
  reveal();
}

function route() {
  if (!state.data) return;
  const raw = location.hash.replace(/^#/, '') || 'home';
  const [kind, ...rest] = raw.split('/');
  const value = decode(rest.join('/'));
  if (kind === 'path') renderPath(value);
  else if (kind === 'point') renderPoint(value);
  else if (kind === 'q') renderQuestion(value);
  else renderHome();
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function renderSearchResults(query) {
  state.query = query.trim().toLowerCase();
  const result = $('#search-results');
  if (!state.query) { result.innerHTML = '<p class="search-empty">输入关键词开始搜索。</p>'; return; }
  const questions = state.data.questions.filter(question => searchText(question).includes(state.query)).sort((a, b) => b.frequency - a.frequency).slice(0, 20);
  result.innerHTML = questions.length ? questions.map(question => { const point = pointOf(question); return `<a class="search-result" href="${questionHref(question.id)}"><strong>${escapeHtml(question.question)}</strong><small>${escapeHtml(point?.category || '未分类')} · ${fmt(question.frequency)} 次出现</small></a>`; }).join('') : '<p class="search-empty">没有找到匹配题目。</p>';
}

function openSearch() { $('#search-modal').hidden = false; $('#modal-search-input').focus(); }
function closeSearch() { $('#search-modal').hidden = true; }
function reveal() { $$('.reveal').forEach((element, index) => { setTimeout(() => element.classList.add('is-visible'), Math.min(index * 35, 140)); }); }

function bind() {
  window.addEventListener('hashchange', route);
  $('#open-search').addEventListener('click', openSearch);
  $$('[data-close-search]').forEach(element => element.addEventListener('click', closeSearch));
  $('#modal-search-input').addEventListener('input', event => renderSearchResults(event.target.value));
  $('#modal-search-input').addEventListener('keydown', event => { if (event.key === 'Escape') closeSearch(); });
  $('#search-results').addEventListener('click', () => closeSearch());
  document.addEventListener('keydown', event => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); openSearch(); } if (event.key === 'Escape' && !$('#search-modal').hidden) closeSearch(); });
}

async function init() {
  const response = await fetch('./data/corpus.json');
  state.data = await response.json();
  state.pointsById = Object.fromEntries(state.data.points.map(point => [point.id, point]));
  state.data.unitsById = Object.fromEntries(state.data.units.map(unit => [unit.id, unit]));
  state.data.categories.forEach(category => { state.categoryPoints[category.name] = []; });
  state.data.points.forEach(point => { const category = rootCategory(point.category); (state.categoryPoints[category] ||= []).push(point); });
  state.data.questions.forEach(question => { (question.pointIds || []).forEach(pointId => { (state.questionsByPoint[pointId] ||= []).push(question); }); });
  $('#footer-count').textContent = `${fmt(state.data.meta.questionCount)} 道题 · ${fmt(state.data.meta.pointCount)} 个知识点`;
  bind();
  route();
}

init().catch(error => { console.error(error); app.innerHTML = '<div class="page-shell"><div class="loading">题库数据加载失败，请刷新页面。</div></div>'; });
