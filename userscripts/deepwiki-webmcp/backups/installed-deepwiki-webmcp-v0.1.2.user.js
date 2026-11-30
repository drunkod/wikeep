// ==UserScript==
// @name         DeepWiki WebMCP Toolkit
// @namespace    remote-mcp-jazz
// @version      0.1.2
// @description  Adds semantic WebMCP research tools to deepwiki.com
// @match        https://deepwiki.com/*
// @run-at       document-start
// @inject-into  page
// @grant        none
// ==/UserScript==

(async () => {
  'use strict';
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const waitFor = async (fn, timeout = 10000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) { const v = fn(); if (v) return v; await sleep(100); }
    return null;
  };
  const mc = await waitFor(() => document.modelContext || navigator.modelContext);
  if (!mc || window.__deepwikiWebMcpInstalled) return;
  window.__deepwikiWebMcpInstalled = true;

  const mainText = () => (document.querySelector('main')?.innerText || document.body?.innerText || '').trim();
  const repoFromPath = () => {
    const m = location.pathname.match(/^\/([^/]+)\/([^/]+)/);
    return m && m[1] !== 'search' ? `${m[1]}/${m[2]}` : null;
  };
  const headings = () => [...document.querySelectorAll('h1,h2,h3,h4')]
    .map(h => ({ level: h.tagName, text: h.innerText.trim(), id: h.id || null }))
    .filter(x => x.text);
  const links = () => [...document.querySelectorAll('a[href]')]
    .map(a => ({ text: (a.innerText || a.getAttribute('aria-label') || '').trim(), href: a.href }))
    .filter(x => x.text || /github\.com|deepwiki\.com/.test(x.href));
  const findQuestionBox = () => document.querySelector('[data-deepwiki-input="question"]') ||
    [...document.querySelectorAll('textarea')].find(x => /ask|question|deven|devin/i.test(`${x.placeholder} ${x.getAttribute('aria-label') || ''}`));
  const ensureQuestionBox = async () => {
    let box = findQuestionBox();
    if (box) return box;
    const opener = [...document.querySelectorAll('button,a,[role="button"]')]
      .find(e => /ask\s+devin|ask\s+deepwiki|chat/i.test((e.innerText || e.getAttribute('aria-label') || '').trim()));
    if (opener) opener.click();
    return await waitFor(findQuestionBox, 5000);
  };
  const setValue = (el, value) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const submitQuestion = async (question, deep = false) => {
    const box = await ensureQuestionBox();
    if (!box) throw new Error('DeepWiki question box not found');
    if (deep) {
      const mode = [...document.querySelectorAll('button,[role="button"]')]
        .find(e => /deep research/i.test((e.innerText || e.getAttribute('aria-label') || '').trim()));
      if (mode && mode.getAttribute('aria-pressed') !== 'true') { mode.click(); await sleep(150); }
    }
    setValue(box, question); await sleep(80);
    const form = box.closest('form');
    const scope = form || document;
    const send = [...scope.querySelectorAll('button')]
      .find(b => !b.disabled && (b.type === 'submit' || /send|submit|ask/i.test(`${b.innerText} ${b.getAttribute('aria-label') || ''}`)));
    if (send) send.click();
    else if (form) form.requestSubmit();
    else box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
    return `Submitted ${deep ? 'Deep Research' : 'DeepWiki'} query: ${question}`;
  };
  const register = tool => Promise.resolve(mc.registerTool(tool)).catch(err => console.warn('[DeepWiki WebMCP]', tool.name, err));
  const ro = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, untrustedContentHint: true };
  const action = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, untrustedContentHint: true };

  await register({
    name: 'deepwiki_get_context', description: 'Get the current DeepWiki repository/page context, URL, title, mode, and section headings.',
    inputSchema: { type: 'object', properties: {} }, annotations: ro,
    execute: async () => JSON.stringify({ url: location.href, title: document.title, repository: repoFromPath(), mode: new URL(location.href).searchParams.get('mode'), headings: headings() }, null, 2)
  });
  await register({
    name: 'deepwiki_read_page', description: 'Read the visible main content of the current DeepWiki page.',
    inputSchema: { type: 'object', properties: { maxChars: { type: 'integer', minimum: 1000, maximum: 50000, default: 20000 } } }, annotations: ro,
    execute: async ({ maxChars = 20000 } = {}) => mainText().slice(0, maxChars)
  });
  await register({
    name: 'deepwiki_find_text', description: 'Search the current DeepWiki page text and return contextual snippets around each match.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, contextChars: { type: 'integer', minimum: 40, maximum: 500, default: 160 } }, required: ['query'] }, annotations: ro,
    execute: async ({ query, contextChars = 160 }) => {
      const text = mainText(), q = query.toLowerCase(), out = []; let from = 0;
      while (out.length < 20) { const i = text.toLowerCase().indexOf(q, from); if (i < 0) break; out.push(text.slice(Math.max(0, i-contextChars), Math.min(text.length, i+query.length+contextChars))); from = i + query.length; }
      return out.length ? out.join('\n\n---\n\n') : `No matches for: ${query}`;
    }
  });
  await register({
    name: 'deepwiki_list_links', description: 'List DeepWiki/GitHub links and citation-like links from the current page.',
    inputSchema: { type: 'object', properties: { contains: { type: 'string', description: 'Optional case-insensitive filter' } } }, annotations: ro,
    execute: async ({ contains = '' } = {}) => JSON.stringify(links().filter(x => !contains || `${x.text} ${x.href}`.toLowerCase().includes(contains.toLowerCase())).slice(0, 250), null, 2)
  });
  await register({
    name: 'deepwiki_open_repository', description: 'Navigate directly to a DeepWiki repository page by GitHub owner and repository name.',
    inputSchema: { type: 'object', properties: { owner: { type: 'string' }, repository: { type: 'string' } }, required: ['owner','repository'] }, annotations: action,
    execute: async ({ owner, repository }) => { location.href = `https://deepwiki.com/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}`; return 'Navigating'; }
  });
  await register({
    name: 'deepwiki_ask', description: 'Submit a normal question to the DeepWiki chat for the current repository/page.',
    inputSchema: { type: 'object', properties: { question: { type: 'string', minLength: 1 } }, required: ['question'] }, annotations: action,
    execute: async ({ question }) => submitQuestion(question, false)
  });
  await register({
    name: 'deepwiki_deep_research', description: 'Submit a question using DeepWiki Deep Research mode when available.',
    inputSchema: { type: 'object', properties: { question: { type: 'string', minLength: 1 } }, required: ['question'] }, annotations: action,
    execute: async ({ question }) => submitQuestion(question, true)
  });
  await register({
    name: 'deepwiki_read_answer', description: 'Read the current DeepWiki research/chat answer and page heading after a query has completed.',
    inputSchema: { type: 'object', properties: { maxChars: { type: 'integer', minimum: 1000, maximum: 50000, default: 30000 } } }, annotations: ro,
    execute: async ({ maxChars = 30000 } = {}) => {
      const candidates = [...document.querySelectorAll('main,article,[role="main"]')]
        .map(e => (e.innerText || '').trim()).filter(Boolean).sort((a,b) => b.length-a.length);
      return (candidates[0] || mainText()).slice(0, maxChars);
    }
  });
  window.__deepwikiWebMcpTools = [
    'deepwiki_get_context','deepwiki_read_page','deepwiki_find_text','deepwiki_list_links',
    'deepwiki_open_repository','deepwiki_ask','deepwiki_deep_research','deepwiki_read_answer'
  ];
  document.documentElement.dataset.deepwikiWebmcp = '8';
  console.info('[DeepWiki WebMCP] registered 8 tools');
})();
