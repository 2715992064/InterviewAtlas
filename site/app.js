'use strict';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const app = $('#app');
const fmt = value => Number(value || 0).toLocaleString('zh-CN');
const number = i => String(i + 1).padStart(2, '0');
const esc = text => String(text ?? '').replace(/[&<>'"]/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[c]);
const enc = encodeURIComponent;
const dec = value => { try { return decodeURIComponent(value); } catch { return ''; } };
const categoryHref = name => '#path/' + enc(name);
const pointHref = (id, index) => '#point/' + enc(id) + (index == null ? '' : '/' + (index + 1));
const questionHref = (id, context) => '#q/' + enc(id) + (context ? '/' + enc(context) : '');
const icons = {
  down: 'M6 9l6 6 6-6',
  right: 'M9 6l6 6-6 6',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  left: 'M20 12H4m6-6-6 6 6 6',
  close: 'M5 5l14 14M5 19 19 5',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.4M3 12h.4M3 18h.4',
  panel: 'M3 4h18v16H3zM9 4v16',
  link: 'M10 13.5a4.5 4.5 0 0 0 6.5 0l4-4a4.5 4.5 0 0 0-6.4-6.4L12 5M14 10.5a4.5 4.5 0 0 0-6.5 0l-4 4a4.5 4.5 0 0 0 6.4 6.4L12 19',
  external: 'M6 18 18 6M7 6h11v11',
  check: 'M4 12l5 5L20 6',
};
const icon = (name, size = 16) => `<svg aria-hidden="true" width="${size}" height="${size}"
  viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
  stroke-linecap="round" stroke-linejoin="round"><path d="${icons[name]}"/></svg>`;

let catalog;
let changelog = [];
let originals;
let originalRequest;
let mergedQuestions;
let mergedRequest;
let standardIndex;
let standardIndexRequest;
let sampleReview;
let sampleReviewRequest;
let current;
let renderId = 0;
const topics = new Map();
const directions = new Map();
const legacyRoutes = new Map();
const books = new Map();
const expandedGroups = new Map();

// The public index only contains navigation and search titles. Answers are read
// one topic at a time; the historical corpus is only needed for other tracks or search.
async function json(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response.json();
}

function loadOriginals() {
  if (!originalRequest) {
    originalRequest = json('./data/corpus.json').then(data => {
      const byId = new Map(), byPoint = new Map(), units = new Map(data.units.map(u => [u.id, u]));
      for (const source of data.questions) {
        const visiblePointIds = source.pointIds.filter(id => topics.has(id));
        if (!visiblePointIds.length) continue;
        const q = visiblePointIds.length === source.pointIds.length ? source : { ...source, pointIds: visiblePointIds };
        byId.set(q.id, q);
        for (const id of q.pointIds) {
          if (!byPoint.has(id)) byPoint.set(id, []);
          byPoint.get(id).push(q);
        }
      }
      for (const list of byPoint.values()) {
        list.sort((a, b) => b.frequency - a.frequency || a.original_order - b.original_order);
      }
      originals = { byId, byPoint, units };
      return originals;
    }).catch(error => { originalRequest = null; throw error; });
  }
  return originalRequest;
}

function loadMergedQuestions() {
  if (!mergedRequest) {
    mergedRequest = json('./data/merged_questions.json?v=deep-20261228e').then(data => {
      mergedQuestions = new Map(Object.entries(data.points || {}));
      return mergedQuestions;
    }).catch(error => { mergedRequest = null; throw error; });
  }
  return mergedRequest;
}

function loadSampleReview() {
  if (!sampleReviewRequest) {
    sampleReviewRequest = json('./data/sample_review.json?v=sample-20261228b').then(data => {
      sampleReview = data;
      return sampleReview;
    }).catch(error => { sampleReviewRequest = null; throw error; });
  }
  return sampleReviewRequest;
}

function mergedQuestionHref(pointId, index) {
  return '#mq/' + enc(pointId) + '/' + index;
}

const standardBundles = new Map();
async function loadStandardBundle(category) {
  if (!standardIndexRequest) {
    standardIndexRequest = json('./data/standards/index.json').then(data => {
      standardIndex = data;
      return data;
    }).catch(error => { standardIndexRequest = null; throw error; });
  }
  const index = await standardIndexRequest;
  const filename = index[category];
  if (!filename) return null;
  if (!standardBundles.has(category)) {
    standardBundles.set(category, json(`./data/standards/${filename}`).catch(error => {
      standardBundles.delete(category);
      throw error;
    }));
  }
  return standardBundles.get(category);
}

async function loadPointStandard(point) {
  const bundle = await loadStandardBundle(point.category);
  return bundle?.points?.[point.id] || null;
}

async function loadBook(point) {
  if (books.has(point.id)) return books.get(point.id);
  const filename = enc(point.id.split(':')[1]);
  const book = await json(`./data/infra/${filename}.json?v=${point.version}&rev=20261228e`);
  if (book.id !== point.id || book.questions.length !== point.count) {
    throw new Error('题目版本不一致');
  }
  books.set(point.id, book);
  return book;
}

function readIndex() {
  for (const category of catalog.categories) directions.set(category.name, []);
  for (const point of catalog.points) {
    topics.set(point.id, point);
    directions.get(point.category).push(point);
    point.chapters?.forEach((section, index) => {
      for (const id of section.origins) {
        if (!legacyRoutes.has(id)) legacyRoutes.set(id, []);
        legacyRoutes.get(id).push({ point, index });
      }
    });
  }
  for (const list of directions.values()) list.sort((a, b) => b.frequency - a.frequency);
}

function external(label, url) {
  return /^https?:\/\/[^\s]+$/i.test(url)
    ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}${icon('external', 13)}</a>`
    : esc(label);
}

// Permit only the small subset used by the notes. Never inject unescaped source HTML.
function inline(value) {
  const tokens = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
  let output = '', at = 0;
  for (const match of value.matchAll(tokens)) {
    const [, code, bold, text, url] = match;
    output += esc(value.slice(at, match.index));
    output += code ? '<code>' + esc(code) + '</code>' : bold
      ? '<strong>' + esc(bold) + '</strong>' : external(text, url);
    at = match.index + match[0].length;
  }
  return output + esc(value.slice(at));
}

function prose(text) {
  const html = [];
  let listing = false, code = null;
  const closeList = () => { if (listing) html.push('</ul>'); listing = false; };
  const emitCode = () => {
    html.push(`<pre tabindex="0"><code>${esc(code.join('\n'))}</code></pre>`);
    code = null;
  };
  for (const line of text.replace(/\r/g, '').split('\n')) {
    if (line.trim().startsWith('```')) {
      closeList();
      if (code) emitCode(); else code = [];
      continue;
    }
    if (code) { code.push(line); continue; }
    const clean = line.trim();
    if (/^[-*] /.test(clean)) {
      if (!listing) html.push('<ul>');
      html.push('<li>' + inline(clean.slice(2)) + '</li>');
      listing = true;
      continue;
    }
    closeList();
    if (!clean || clean === '* * *') continue;
    if (/^#{1,6} /.test(clean)) html.push('<h3>' + inline(clean.replace(/^#+ /, '')) + '</h3>');
    else if (clean.startsWith('> ')) html.push('<blockquote>' + inline(clean.slice(2)) + '</blockquote>');
    else html.push('<p>' + inline(clean) + '</p>');
  }
  closeList();
  if (code) emitCode();
  return html.join('');
}

function header(category) {
  const nav = $('.directions');
  nav.innerHTML = catalog.categories.map(c =>
    `<a href="${categoryHref(c.name)}" ${c.name === category ? 'aria-current="page"' : ''}>${esc(c.name)}</a>`
  ).join('');
  const active = $('[aria-current]', nav);
  if (active) nav.scrollLeft = active.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2;
  else nav.scrollLeft = 0;
  $('#all-directions').innerHTML = `<span>${esc(category || '方向')}</span>${icon('down')}`;
}

function home() {
  const m = catalog.meta;
  return `<div class="page home">
    <div class="home-heading"><h1>面经题库</h1>
      <span>${fmt(m.categoryCount)} 个方向 · ${fmt(m.pointCount)} 个知识点</span>
    </div>
    <div class="direction-grid">${catalog.categories.map(c => `
      <a class="direction-card ${c.name === 'AI Infra' ? 'featured' : ''}" href="${categoryHref(c.name)}">
        <span>${fmt(directions.get(c.name).length)} 个知识点 ${icon('arrow', 19)}</span>
        <h2>${esc(c.name)}</h2><p>${esc(c.children.slice(0, 3).join(' · '))}</p>
      </a>`).join('')}
    </div>
    <section class="changelog" aria-labelledby="sample-review-title">
      <div class="section-heading"><h2 id="sample-review-title">高质量答案样稿</h2><a href="#sample">查看 30 道样稿 ${icon('arrow', 15)}</a></div>
      <p>逐题检索、证据核对和独立质检的第一批样稿。正文保持面试口吻，资料依据可在每题下方展开。</p>
    </section>
    ${changelog.length ? `<section class="changelog" aria-labelledby="changelog-title">
      <div class="section-heading"><h2 id="changelog-title">更新日志</h2><span>持续记录题库变化</span></div>
      <div class="changelog-list">${changelog.map(item => `
        <article class="changelog-entry">
          <div class="changelog-date">${esc(item.date)}</div>
          <div><h3>${esc(item.title)}</h3><p>${esc(item.summary)}</p>
            ${item.items?.length ? `<ul>${item.items.map(line => `<li>${esc(line)}</li>`).join('')}</ul>` : ''}
          </div>
        </article>`).join('')}</div>
    </section>` : ''}
  </div>`;
}

function knowledgeTree(category, point) {
  const groups = new Map();
  const entries = directions.get(category);
  for (const item of entries) {
    if (!groups.has(item.group)) groups.set(item.group, []);
    groups.get(item.group).push(item);
  }
  const expanded = expandedGroups.get(category);
  return `<nav class="rail knowledge-tree" aria-label="知识点">
    <a class="rail-title" href="${categoryHref(category)}">${esc(category)} <small>${fmt(entries.length)}</small></a>
    ${[...groups].map(([group, list], index) => {
      const open = group === point?.group || (expanded ? expanded.has(group) : !point && index === 0);
      return `<details class="tree-group" data-group="${esc(group)}" ${open ? 'open' : ''}>
        <summary>${icon('right', 14)}<span>${esc(group)}</span><small>${fmt(list.length)}</small></summary>
        <div class="tree-items">${list.map(p => `
          <a href="${pointHref(p.id)}" ${p === point ? 'aria-current="page"' : ''}>
            <span>${esc(p.title)}</span><small>${fmt(p.count)}</small>
          </a>`).join('')}
        </div></details>`;
    }).join('')}
  </nav>`;
}

function outline(links) {
  if (!links.length) return '';
  return `<nav class="rail outline" aria-label="本页题目">
    <div class="rail-title">${current.point?.chapters ? '本页题目' : '知识点题目'}<small>${fmt(links.length)}</small></div>
    ${links.map((link, index) => `<a href="${link.href}" data-index="${index}"
      ${link.active ? 'aria-current="location"' : ''}>
      <small>${number(index)}</small><span>${esc(link.title)}</span></a>`).join('')}
  </nav>`;
}

function frame(content, links = []) {
  const { category, point } = current;
  const side = directions.has(category) ? knowledgeTree(category, point) : '';
  const toc = outline(links);
  const breadcrumb = `<nav class="breadcrumb" aria-label="面包屑">
    <a href="#home">题库</a>${icon('right', 13)}
    ${point ? `<a href="${categoryHref(category)}">${esc(category)}</a>${icon('right', 13)}<span>${esc(point.group)}</span>` : esc(category)}
  </nav>`;
  return `<div class="page">
    <div class="toolbar ${toc ? 'with-outline' : ''}">
      ${side ? `<button type="button" data-panel=".knowledge-tree">${icon('panel')} 知识点</button>` : ''}
      ${breadcrumb}
      ${toc ? `<button type="button" data-panel=".outline">${icon('list')} 题目 ${links.length}</button>` : ''}
    </div>
    <div class="layout ${toc ? 'with-outline' : ''} ${side ? '' : 'standalone'}">
      ${side}
      <article class="content">${content}</article>
      ${toc}
    </div>
  </div>`;
}

function categoryPage(category) {
  const list = directions.get(category);
  const count = list.reduce((sum, p) => sum + p.count, 0);
  return frame(`<div class="title-line"><h1>${esc(category)}</h1>
    <span>${fmt(list.length)} 个知识点 · ${fmt(count)} 题</span></div>
    <div class="index-list">${list.map(p => `
      <a class="index-row" href="${pointHref(p.id)}">
        <div><h2>${esc(p.title)}</h2><p>${esc(p.group)}</p></div>
        <small>${fmt(p.count)} 题</small>${icon('arrow')}
      </a>`).join('')}
    </div>`);
}

function titleLine(point, note) {
  return `<div class="title-line"><h1 tabindex="-1">${esc(point?.title || '面经原题')}</h1>
    <span>${esc(note)}</span></div>`;
}

function promptLine(question, index, href) {
  return `<div class="prompt">
    <span class="number">${number(index)}</span><h2 tabindex="-1">${inline(question)}</h2>
    ${href ? `<button type="button" class="icon-button copy" aria-label="复制第 ${index + 1} 题链接"
      title="复制题目链接" data-copy="${href}">${icon('link', 17)}</button>` : ''}
  </div>`;
}

function standardSections(q) {
  if (q.standard?.sections?.length) return q.standard.sections;
  return [{ label: '结论先说', body: q.spoken }, { label: '原理链路', body: q.detail }];
}

function evidenceView(q) {
  const raw = q.references ?? q.sources ?? q.evidence;
  const values = Array.isArray(raw) ? raw : raw?.sources || raw?.items || (raw ? [raw] : []);
  const items = values.map(item => {
    if (Array.isArray(item)) return { label: item[0], url: item[1], summary: item[2] };
    if (typeof item === 'string') return { label: item, url: /^https?:\/\//i.test(item) ? item : '' };
    if (!item || typeof item !== 'object') return null;
    return {
      label: item.title || item.name || item.label || item.source || item.url || item.href || '资料来源',
      url: item.url || item.href || '',
      summary: item.summary || item.evidence || item.excerpt || item.note || item.description || '',
    };
  }).filter(item => item && (item.label || item.url || item.summary));
  const sourceUrl = q.source_url || q.sourceUrl || q.origin_url || q.originUrl || '';
  const sourceLine = q.source_line || q.sourceLine || '';
  if (sourceUrl) {
    const original = items.find(item => item.url === sourceUrl);
    if (original) {
      original.label = `${original.label || '资料来源'}（原始题源）`;
      if (sourceLine) original.summary = [original.summary, `记录位置：${sourceLine}`].filter(Boolean).join('；');
    } else {
      items.unshift({ label: '原始题源', url: sourceUrl, summary: sourceLine ? `记录位置：${sourceLine}` : '' });
    }
  }
  const summary = q.evidence_summary || q.evidenceSummary || (!Array.isArray(raw) && raw?.summary) || '';
  if (!items.length && !summary) return '';
  const sourceList = items.length ? `<ul>${items.map(item => `<li>${item.url ? external(item.label || item.url, item.url) : esc(item.label)}${item.summary ? `<p>${inline(String(item.summary))}</p>` : ''}</li>`).join('')}</ul>` : '';
  return `<details class="references evidence">
    <summary>资料依据 ${icon('down')}</summary>
    ${summary ? `<p class="evidence-summary">${inline(String(summary))}</p>` : ''}
    ${sourceList}
  </details>`;
}

function probeView(probe, n) {
  const question = (probe.question ?? probe[0]).replace(/【(?:本章第\d+问·追问\d+|题库索引:[^】]+)】$/, '');
  const answer = probe.answer ?? probe[1];
  return `<details class="probe">
    <summary><small>${number(n)}</small><span>${inline(question)}</span>${icon('down')}</summary>
    <div class="probe-answer"><div class="prose">${prose(answer)}</div>${evidenceView(probe)}</div>
  </details>`;
}

function chapter(q, index, point, standalone = false) {
  const spoken = q.spoken || q.answer || '';
  const detail = q.detail || '';
  const answer = detail && detail !== spoken
    ? (detail.startsWith(spoken) ? detail : `${spoken}\n\n${detail}`)
    : (spoken || detail);
  return `<section class="chapter" data-section="${index}" aria-label="${esc(q.title)}">
    ${promptLine(q.prompt, index, standalone ? null : pointHref(point.id, index))}
    <div class="answer-simple"><div class="prose">${prose(answer)}</div></div>
    ${evidenceView(q)}
    <details class="followups">
      <summary>专家追问 <small>${q.probes.length}</small> ${icon('down')}</summary>
      <div class="probe-actions"><button type="button" data-expand>展开全部追问</button></div>
      <div class="probe-list">${q.probes.map((probe, n) => probeView(probe, n)).join('')}</div>
    </details>
  </section>`;
}

function pager(prev, next, label) {
  const pageLink = (item, direction) => item
    ? `<a class="${direction}" href="${item.href}"><small>${direction === 'prev' ? icon('left') + ' 上一' + label : '下一' + label + ' ' + icon('arrow')}</small>
      <span>${esc(item.title)}</span></a>` : '<span></span>';
  return prev || next ? `<nav class="pager">${pageLink(prev, 'prev')}${pageLink(next, 'next')}</nav>` : '';
}

function studyPage(point, book) {
  const contents = book.questions.map((q, i) => ({ title: q.title, href: pointHref(point.id, i) }));
  const neighbor = p => p && ({ title: p.title, href: pointHref(p.id) });
  const siblings = directions.get(point.category).filter(p => p.group === point.group);
  const position = siblings.indexOf(point);
  return frame(`${titleLine(point, book.questions.length + ' 题')}
    ${book.questions.map((q, i) => chapter(q, i, point)).join('')}
    <details class="references">
      <summary>参考资料 ${icon('down')}</summary>
      <ul>${book.references.map(([name, url]) => `<li>${external(name, url)}</li>`).join('')}</ul>
    </details>
    ${pager(neighbor(siblings[position - 1]), neighbor(siblings[position + 1]), '个知识点')}`, contents);
}

function samplePage(items) {
  return frame(`<div class="title-line"><h1 tabindex="-1">30 道高质量答案样稿</h1>
    <span>逐题研究 · 证据折叠 · 样稿验收</span></div>
    <p class="meta">这批样稿覆盖概念、原理、部署和排障题。每题正文先直接回答问题，资料依据和复核状态放在折叠区域。</p>
    ${items.map((q, i) => chapter({ ...q, title: q.question, prompt: q.question }, i, null, true)).join('')}`);
}

function originalPointPage(point, pointStandard, mergedList) {
  const questions = mergedList || originals.byPoint.get(point.id) || [];
  const preview = pointStandard?.chapter
    ? chapter(pointStandard.chapter, 0, point, true)
    : '';
  return frame(`${titleLine(point, fmt(questions.length) + ' 题')}
    ${preview}
    <div class="section-heading"><span>合并后的面经题目</span><small>${fmt(questions.length)} 题</small></div>
    <div class="index-list">${questions.map((q, i) => `
      <a class="index-row" href="${q.mergedCount ? mergedQuestionHref(point.id, i) : questionHref(q.id, point.id)}">
        <div><h2>${esc(q.question)}</h2><p>${number(i)}${q.mergedCount > 1 ? ` · 合并 ${fmt(q.mergedCount)} 道相近题` : (q.answer ? ' · 含答案' : '')}</p></div>
        <small>${fmt(q.frequency)} 次出现</small>${icon('arrow')}
      </a>`).join('')}
    </div>`);
}

function originalQuestionPage(question, point, standardChapter, mergedList) {
  const list = mergedList || originals.byPoint.get(point?.id) || [question];
  const index = Math.max(0, list.indexOf(question));
  const links = list.map(q => ({
    href: q.mergedCount ? mergedQuestionHref(point.id, list.indexOf(q)) : questionHref(q.id, point?.id),
    title: q.question, active: q.id === question.id
  }));
  const units = originals ? (question.unitIds || []).map(id => originals.units.get(id)) : []
    .filter(unit => unit && unit.point_id === point?.id);
  const otherLessons = (legacyRoutes.get(question.id) || []).map(({ point, index }) =>
    `<a href="${pointHref(point.id, index)}">${esc(point.title)} · ${esc(point.chapters[index].title)} ${icon('arrow')}</a>`);
  const standard = standardChapter ? {
    ...standardChapter,
    title: question.question,
    prompt: question.question,
    spoken: question.mergedCount && question.answer ? question.answer : standardChapter.spoken,
  } : null;
  const standardView = standard ? chapter(standard, 0, point, true) : '';
  return frame(`${titleLine(point, point ? (index + 1) + ' / ' + list.length : '')}
    ${standardView}
    <section class="original-meta">
      <p class="meta">出现 ${fmt(question.frequency)} 次${question.mergedCount > 1 ? ` · 合并 ${fmt(question.mergedCount)} 道相近题` : ''}</p>
      ${question.sourceIds?.length ? `<div class="units"><h3>合并来源</h3><span>${fmt(question.sourceIds.length)} 条原始题目</span></div>` : ''}
      ${units.length ? `<div class="units"><h3>追问维度</h3>${units.map(u => `<span>${esc(u.title)}</span>`).join('')}</div>` : ''}
      ${otherLessons.length ? `<div class="units"><h3>AI Infra 解析</h3>${otherLessons.join('')}</div>` : ''}
    </section>
    ${pager(links[index - 1], links[index + 1], '题')}`, point ? links : []);
}

// A previously bookmarked raw question can map to multiple concepts. In that case
// the caller's explicit topic takes priority, followed by the first matching chapter.
async function resolvePage(hash) {
  const [kind, value, suffix] = hash.slice(1).split('/').map(dec);
  if (kind === 'sample') {
    const review = await loadSampleReview();
    return { category: '样稿', sample: true, sampleItems: review.items || [] };
  }
  if (kind === 'path' && directions.has(value)) return { category: value };
  let point, index, question, mergedList;
  if (kind === 'point') {
    point = topics.get(value);
    if (point?.chapters && /^\d+$/.test(suffix)) index = Number(suffix) - 1;
  }
  if (kind === 'q') {
    const target = legacyRoutes.get(value)?.find(hit => !suffix || hit.point.id === suffix);
    if (target) ({ point, index } = target);
    else {
      question = (await loadOriginals()).byId.get(value);
      if (question) {
        const id = question.pointIds.includes(suffix) ? suffix : question.pointIds[0];
        point = topics.get(id);
      }
    }
  }
  if (kind === 'mq') {
    point = topics.get(value);
    const allMerged = await loadMergedQuestions();
    mergedList = allMerged.get(value) || [];
    index = /^\d+$/.test(suffix) ? Number(suffix) : 0;
    question = mergedList[index] || mergedList[0];
  }
  if (point?.chapters) {
    const book = await loadBook(point);
    return { point, category: point.category, book, index: book.questions[index] ? index : 0 };
  }
  if (point || question) {
    if (kind === 'q') await loadOriginals();
    if (point && !question && !mergedList) {
      const allMerged = await loadMergedQuestions();
      mergedList = allMerged.get(point.id) || null;
    }
    const pointStandard = point ? await loadPointStandard(point) : null;
    return {
      point,
      category: point?.category || '未分类',
      question,
      mergedList,
      pointStandard,
      standardChapter: pointStandard?.chapter || null,
    };
  }
  return {};
}

const keepVisible = (rail, active) => {
  if (!rail?.clientHeight || !active) return;
  const container = rail.getBoundingClientRect();
  const item = active.getBoundingClientRect();
  if (item.top < container.top + 6 || item.bottom > container.bottom - 6) {
    rail.scrollTop += item.top - container.top - (container.height - item.height) / 2;
  }
};

function highlight(index) {
  const outline = $('.outline', app);
  const link = outline && $(`[data-index="${index}"]`, outline);
  if (!link || link.hasAttribute('aria-current')) return;
  $('[aria-current]', outline)?.removeAttribute('aria-current');
  link.setAttribute('aria-current', 'location');
  keepVisible(outline, link);
}

function updateOutline() {
  if (!current?.book) return;
  const y = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) + 32;
  let index = 0;
  for (const section of current.sections) {
    if (section.getBoundingClientRect().top > y) break;
    index = Number(section.dataset.section);
  }
  if (window.innerHeight + scrollY >= document.documentElement.scrollHeight - 2) {
    index = current.sections.length - 1;
  }
  highlight(index);
}

function jump(index) {
  if (!index) {
    window.scrollTo(0, 0);
    $('h1', app)?.focus({ preventScroll: true });
  } else {
    const section = current.sections[index];
    section.scrollIntoView({ block: 'start' });
    $('h2', section).focus({ preventScroll: true });
  }
  highlight(index);
}

function rememberTree() {
  const tree = $('.knowledge-tree', app);
  if (!tree) return;
  const groups = $$('.tree-group[open]', tree).map(el => el.dataset.group);
  expandedGroups.set(current.category, new Set(groups));
}

async function route() {
  const id = ++renderId;
  const wait = setTimeout(() => { if (id === renderId) app.setAttribute('aria-busy', 'true'); }, 250);
  try {
    const page = await resolvePage(location.hash);
    if (id !== renderId) return;
    if (page.book && page.book === current?.book) {
      jump(page.index);
      return;
    }
    const lastTree = $('.knowledge-tree', app);
    const previousPosition = current?.category === page.category ? lastTree?.scrollTop : 0;
    rememberTree();
    current = page;
    const { category, point, question, book, pointStandard, standardChapter, mergedList, sample, sampleItems } = page;
    header(category);
    const title = point?.title || category;
    document.title = title ? title + ' · 面经题库' : '面经题库';
    if (sample) app.innerHTML = samplePage(sampleItems);
    else if (book) app.innerHTML = studyPage(point, book);
    else if (question) app.innerHTML = originalQuestionPage(question, point, standardChapter, mergedList);
    else if (point) app.innerHTML = originalPointPage(point, pointStandard, mergedList);
    else if (category) app.innerHTML = categoryPage(category);
    else app.innerHTML = home();
    const tree = $('.knowledge-tree', app);
    if (tree) tree.scrollTop = previousPosition || 0;
    keepVisible(tree, $('.tree-items [aria-current]', app));
    keepVisible($('.outline', app), $('.outline [aria-current]', app));
    if (book) {
      current.sections = $$('.chapter', app);
      jump(page.index);
    } else {
      window.scrollTo(0, 0);
      app.focus({ preventScroll: true });
    }
  } catch (error) {
    if (id === renderId) showFailure(error);
  } finally {
    clearTimeout(wait);
    if (id === renderId) app.removeAttribute('aria-busy');
  }
}

function showFailure(error) {
  console.error(error);
  current = null;
  app.innerHTML = '<div role="alert" class="message">题库加载失败。<button type="button" data-retry>重新加载</button></div>';
}

const drawer = $('#drawer');
const search = $('#search');
const query = $('#query');
const results = $('#results');
const normalize = value => value.normalize('NFKC').toLowerCase().replace(/[\s_-]+/g, '');
let titleIndex = [];
let fullIndex;
let searchTimer;

function collectTitles() {
  for (const point of topics.values()) {
    const group = point.category + ' / ' + point.group;
    titleIndex.push({ href: pointHref(point.id), text: point.title, info: group,
      match: normalize(point.title), extra: normalize(group), priority: 2, count: point.frequency });
    point.chapters?.forEach((q, i) => {
      titleIndex.push({ href: pointHref(point.id, i), text: q.prompt,
        info: point.title + ' / ' + q.title, match: normalize(q.title + q.prompt),
        extra: normalize(point.title), priority: 1, count: point.frequency, origins: q.origins });
    });
  }
}

function collectQuestions() {
  if (fullIndex) return;
  fullIndex = titleIndex.slice();
  for (const entry of titleIndex) {
    if (entry.origins) {
      entry.extra += ' ' + entry.origins.map(id => normalize(originals.byId.get(id).question)).join(' ');
    }
  }
  for (const q of originals.byId.values()) {
    if (legacyRoutes.has(q.id)) continue;
    const point = topics.get(q.pointIds[0]);
    fullIndex.push({ href: questionHref(q.id), text: q.question, info: point?.title || '未分类',
      match: normalize(q.question), extra: normalize(point ? point.title + point.group + point.category : ''),
      priority: 0, count: q.frequency });
  }
}

function runSearch() {
  const term = normalize(query.value);
  if (!term) {
    const group = directions.get(current?.category) || directions.get('AI Infra');
    results.innerHTML = group.slice(0, 7).map(p =>
      `<a href="${pointHref(p.id)}"><strong>${esc(p.title)}</strong><small>${esc(p.category)} · ${esc(p.group)}</small></a>`
    ).join('');
    return;
  }
  const found = [];
  for (const row of fullIndex || titleIndex) {
    const relevance = row.match === term ? 4 : row.match.startsWith(term) ? 3 :
      row.match.includes(term) ? 2 : row.extra.includes(term) ? 1 : 0;
    if (relevance) found.push({ row, score: relevance * 4 + row.priority });
  }
  found.sort((a, b) => b.score - a.score || b.row.count - a.row.count);
  results.innerHTML = found.slice(0, 40).map(({ row }) =>
    `<a href="${row.href}"><strong>${esc(row.text)}</strong><small>${esc(row.info)}</small></a>`
  ).join('') || `<p>${fullIndex ? '未找到匹配题目。' : '检索原题中…'}</p>`;
  results.scrollTop = 0;
}

function openSearch() {
  if (!catalog) return;
  if (drawer.open) drawer.close();
  if (!search.open) search.showModal();
  query.select();
  runSearch();
  if (!fullIndex) loadOriginals().then(() => {
    collectQuestions();
    if (search.open && document.activeElement === query) runSearch();
  }).catch(() => {
    if (search.open) results.insertAdjacentHTML('beforeend', '<p>原题加载失败，目前仅显示知识点与已整理题目。</p>');
  });
}

function openDrawer(selector) {
  const panel = $(selector);
  if (!panel) return;
  $('#drawer-heading').textContent = selector === '.directions' ? '全部方向' : panel.getAttribute('aria-label');
  const body = $('#drawer-body');
  body.className = panel.className;
  body.innerHTML = panel.innerHTML;
  drawer.showModal();
  body.scrollTop = panel.scrollTop;
  keepVisible(body, $('[aria-current]', body));
}

function showNotice(message) {
  const box = $('#notice');
  box.textContent = message;
  clearTimeout(showNotice.timer);
  showNotice.timer = setTimeout(() => { box.textContent = ''; }, 1800);
}

async function copyLink(button) {
  const url = new URL(button.dataset.copy, location.href).href;
  try {
    await navigator.clipboard.writeText(url);
    button.innerHTML = icon('check');
    showNotice('已复制题目链接');
    setTimeout(() => { button.innerHTML = icon('link', 17); }, 1600);
  } catch {
    window.prompt('复制题目链接', url);
  }
}

function bind() {
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  window.addEventListener('hashchange', route);
  let framePending = false;
  function refresh() {
    if (framePending) return;
    framePending = true;
    requestAnimationFrame(() => { framePending = false; updateOutline(); });
  }
  window.addEventListener('scroll', refresh, { passive: true });
  window.addEventListener('resize', refresh);
  $('#all-directions').addEventListener('click', () => openDrawer('.directions'));
  $('#open-search').addEventListener('click', openSearch);
  if (/Mac|iPhone|iPad/.test(navigator.platform)) $('kbd').textContent = '⌘ K';
  for (const dialog of [drawer, search]) {
    $('.close', dialog).innerHTML = icon('close', 20);
    dialog.addEventListener('click', event => {
      if (event.target === dialog || event.target.closest('a, .close')) dialog.close();
    });
  }
  document.addEventListener('keydown', event => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      openSearch();
    }
  });
  query.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(runSearch, 80);
  });
  search.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Enter' && event.target === query) {
      event.preventDefault();
      runSearch();
      $('a', results)?.click();
    }
    if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      const items = [query, ...$$('a', results)];
      const i = items.indexOf(document.activeElement);
      items[(i + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
    }
  });
  document.addEventListener('click', event => {
    const target = event.target.closest('button, a');
    if (!target) return;
    if (target.matches('[data-retry]')) location.reload();
    if (target.matches('.skip')) {
      event.preventDefault();
      app.focus();
    }
    if (target.matches('[data-panel]')) openDrawer(target.dataset.panel);
    if (target.matches('[data-copy]')) copyLink(target);
    if (target.matches('[data-expand]')) {
      const probes = $$('.probe', target.closest('.followups'));
      const open = probes.some(probe => !probe.open);
      probes.forEach(probe => { probe.open = open; });
    }
    if (target.hash && target.hash === location.hash && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      route();
    }
  });
  app.addEventListener('toggle', event => {
    if (event.target.matches('.probe')) {
      const group = event.target.closest('.followups');
      $('[data-expand]', group).textContent = $('.probe:not([open])', group) ? '展开全部要点' : '收起全部要点';
    }
    refresh();
  }, true);
}

async function init() {
  [catalog, changelog] = await Promise.all([
    json('./data/catalog.json?v=deep-20261228e'),
    json('./data/changelog.json?v=deep-20261228e').catch(() => []),
  ]);
  readIndex();
  collectTitles();
  bind();
  await route();
}

init().catch(showFailure);




