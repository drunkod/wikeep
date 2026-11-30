// ==UserScript==
// @name         DeepWiki WebMCP Toolkit
// @namespace    remote-mcp-jazz
// @version      0.2.1
// @description  DeepWiki research and Wikeep full-wiki Markdown archive WebMCP tools
// @match        https://deepwiki.com/*
// @run-at       document-start
// @inject-into  page
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_listValues
// @grant        GM_xmlhttpRequest
// @connect      api.devin.ai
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

// Wikeep functional port; bundled from port.ts and vendored MIT Wikeep sources.
(() => {
  // vendor/wikeep/src/parser/deepwikiRscSource.ts
  var MAX_RSC_HEADER_LEN = 100;
  function decodeRscText(joined) {
    return joined.split("\\n").join(`
`).split("\\\"").join('"').split("\\t").join("\t").split("\\r").join("\r");
  }
  function normalizeHeading(text) {
    return text.replaceAll("`", "").replaceAll("*", "").replaceAll("_", "").replaceAll("~", "").replace(/\[[^\]]*\]\([^)]+\)/g, "").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/[^a-z0-9]+/gi, " ").trim().toLowerCase();
  }
  function titleFromSectionPath(sectionPath) {
    if (!sectionPath)
      return;
    const slug = sectionPath.replace(/^\d+(?:\.\d+)*-/, "");
    return slug.replace(/-/g, " ");
  }
  function utf8ByteLength(codePoint) {
    if (codePoint <= 127)
      return 1;
    if (codePoint <= 2047)
      return 2;
    if (codePoint <= 65535)
      return 3;
    return 4;
  }
  function endIndexFromUtf8ByteLength(value, startIndex, byteLength) {
    let bytes = 0;
    let index = startIndex;
    while (index < value.length && bytes < byteLength) {
      const codePoint = value.codePointAt(index);
      if (codePoint === undefined)
        return null;
      bytes += utf8ByteLength(codePoint);
      index += codePoint > 65535 ? 2 : 1;
    }
    return bytes === byteLength ? index : null;
  }
  function extractRscTextRecords(joined) {
    const records = [];
    const firstT = joined.indexOf(":T");
    if (firstT === -1)
      return [];
    let startIdx = firstT;
    while (startIdx > 0 && /[0-9a-z]/i.test(joined[startIdx - 1])) {
      startIdx--;
    }
    let currentPos = startIdx;
    while (currentPos < joined.length) {
      const re = /^([0-9a-z]+):T([0-9a-f]+),(?:1,)?/i;
      const slice = joined.slice(currentPos, currentPos + MAX_RSC_HEADER_LEN);
      const match = re.exec(slice);
      if (!match) {
        const nextT = joined.indexOf(":T", currentPos);
        if (nextT === -1)
          break;
        let nextStartIdx = nextT;
        while (nextStartIdx > currentPos && /[0-9a-z]/i.test(joined[nextStartIdx - 1])) {
          nextStartIdx--;
        }
        currentPos = nextStartIdx;
        continue;
      }
      const token = match[1];
      const lengthHex = match[2];
      const headerLength = match[0].length;
      if (!token || !lengthHex) {
        currentPos += headerLength;
        continue;
      }
      const contentStart = currentPos + headerLength;
      const byteLength = Number.parseInt(lengthHex, 16);
      const contentEnd = Number.isFinite(byteLength) ? endIndexFromUtf8ByteLength(joined, contentStart, byteLength) ?? Math.min(contentStart + byteLength, joined.length) : contentStart;
      const escapedContent = joined.slice(contentStart, contentEnd);
      const content = decodeRscText(escapedContent).trim();
      records.push({
        token,
        content
      });
      currentPos = contentEnd;
      while (currentPos < joined.length && !/[0-9a-z]/i.test(joined[currentPos])) {
        currentPos++;
      }
    }
    return records.filter((r) => /#{1,6} /.test(r.content));
  }
  function extractPageContentToken(unescaped, options) {
    const expectedTitle = normalizeHeading(options.title ?? titleFromSectionPath(options.sectionPath) ?? "");
    if (!expectedTitle)
      return null;
    const pageMapRe = /\{"page_plan":\{"id":"([^"]+)","title":"([^"]+)"\},"content":"\$([0-9a-z]+)"\}/g;
    let match;
    while (match = pageMapRe.exec(unescaped)) {
      const title = match[2] ?? "";
      if (normalizeHeading(title) === expectedTitle) {
        return match[3] ?? null;
      }
    }
    return null;
  }
  function firstHeadingTitle(markdown) {
    return markdown.match(/^#{1,6}\s+(.+?)\s*$/m)?.[1] ?? "";
  }
  function findRecordByTitle(records, options) {
    const expectedTitle = normalizeHeading(options.title ?? titleFromSectionPath(options.sectionPath) ?? "");
    if (!expectedTitle)
      return;
    return records.find((record) => normalizeHeading(firstHeadingTitle(record.content)) === expectedTitle);
  }
  function collectHeadings(markdown) {
    const headings = [];
    const re = /^(#{1,6})\s+(.+?)\s*$/gm;
    let match;
    while (match = re.exec(markdown)) {
      headings.push({
        index: match.index,
        level: match[1]?.length ?? 1,
        text: match[2] ?? ""
      });
    }
    return headings;
  }
  function findPageHeading(headings, options) {
    const candidates = [options.title, titleFromSectionPath(options.sectionPath)].map((value) => value ? normalizeHeading(value) : "").filter(Boolean);
    if (candidates.length === 0)
      return;
    const matches = (heading) => candidates.some((candidate) => normalizeHeading(heading.text) === candidate);
    return headings.find((heading) => heading.level === 1 && matches(heading)) ?? headings.find((heading) => heading.level <= 2 && matches(heading));
  }
  function sliceSinglePageMarkdown(markdown, options) {
    const headings = collectHeadings(markdown);
    if (headings.length === 0)
      return null;
    const pageHeading = findPageHeading(headings, options);
    if (!pageHeading)
      return null;
    const nextPageHeading = headings.find((heading) => heading.index > pageHeading.index && heading.level <= pageHeading.level);
    return markdown.slice(pageHeading.index, nextPageHeading?.index ?? markdown.length).trim();
  }
  function extractMarkdownBody(joined) {
    if (!joined)
      return null;
    const unescaped = decodeRscText(joined);
    const records = extractRscTextRecords(joined);
    const recordBody = records.map((record) => record.content).filter((content) => /^#\s+\S/m.test(content)).join(`

`);
    if (/#{1,3} /.test(recordBody) && recordBody.length > 200) {
      return recordBody.trim();
    }
    const startIdx = unescaped.search(/(^|\n)#{1,2} \S/);
    if (startIdx === -1)
      return null;
    const body = unescaped.slice(startIdx).trim();
    return /#{1,3} /.test(body) && body.length > 200 ? body : null;
  }
  function extractWikiMarkdownFromRsc(joined, options = {}) {
    const unescaped = decodeRscText(joined);
    const pageToken = extractPageContentToken(unescaped, options);
    const records = extractRscTextRecords(joined);
    const tokenMarkdown = pageToken ? records.find((record) => record.token === pageToken)?.content : findRecordByTitle(records, options)?.content;
    const body = tokenMarkdown ?? extractMarkdownBody(joined);
    if (!body)
      return null;
    const pageMarkdown = tokenMarkdown ?? sliceSinglePageMarkdown(body, options);
    if (!pageMarkdown)
      return null;
    const expectedTitle = normalizeHeading(options.title ?? titleFromSectionPath(options.sectionPath) ?? "");
    const firstHeading = normalizeHeading(firstHeadingTitle(pageMarkdown));
    if (expectedTitle && firstHeading && expectedTitle !== firstHeading) {
      return null;
    }
    return /#{1,3} /.test(pageMarkdown) && pageMarkdown.length > 200 ? pageMarkdown : null;
  }
  function extractFullWikiMarkdownFromRsc(joined) {
    return extractMarkdownBody(joined);
  }

  // vendor/wikeep/src/shared/text.ts
  function normalizeText(value) {
    return value.replace(/\r\n/g, `
`).replace(/\n{3,}/g, `

`).trim();
  }

  // vendor/wikeep/src/shared/utils.ts
  function stableHash(value) {
    let hash = 5381;
    for (let index = 0;index < value.length; index += 1) {
      hash = hash * 33 ^ value.charCodeAt(index);
    }
    return Math.abs(hash >>> 0).toString(16);
  }
  function buildConversationId(sourceSessionId, sourceUrl) {
    return sourceSessionId ? `deepwiki:${sourceSessionId}` : `deepwiki:${stableHash(sourceUrl)}`;
  }

  // vendor/wikeep/src/shared/wikiUrl.ts
  var WIKI_PAGE_RE = /^https?:\/\/deepwiki\.com\/([^/]+)\/([^/]+)(?:\/(\d+(?:\.\d+)*-[^/?#]+))?\/?(?:[?#].*)?$/;
  var RESERVED_FIRST_SEGMENTS = new Set(["search", "login", "settings", "about", "api"]);
  function isDevinHost(url) {
    try {
      return new URL(url).hostname === "app.devin.ai";
    } catch {
      return false;
    }
  }
  function parseDevinHashSection(hash) {
    const value = hash.replace(/^#/, "");
    const match = value.match(/^(\d+(?:\.\d+)*)(?:-.*)?$/);
    return match ? match[1] : undefined;
  }
  function parseDevinWikiUrl(url) {
    try {
      const parsed = new URL(url);
      if (parsed.hostname !== "app.devin.ai" || parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        return null;
      }
      const segments = parsed.pathname.split("/").filter(Boolean);
      const isRootRoute = segments.length === 5;
      const isPageRoute = segments.length === 7;
      if (!isRootRoute && !isPageRoute)
        return null;
      if (segments[0] !== "org" || segments[2] !== "wiki")
        return null;
      const orgSlug = segments[1];
      const owner = segments[3];
      const repo = segments[4];
      if (!orgSlug || !owner || !repo)
        return null;
      let sectionPath;
      if (isPageRoute) {
        if (segments[5] !== "page")
          return null;
        if (!/^\d+(?:\.\d+)*$/.test(segments[6]))
          return null;
        sectionPath = segments[6];
      } else {
        sectionPath = parseDevinHashSection(parsed.hash);
      }
      return {
        owner: decodeURIComponent(owner),
        repo: decodeURIComponent(repo),
        sectionPath
      };
    } catch {
      return null;
    }
  }
  function isWikiPageUrl(url) {
    if (isDevinHost(url)) {
      return parseDevinWikiUrl(url) !== null;
    }
    if (/^https?:\/\/deepwiki\.com\/search\//.test(url))
      return false;
    const match = url.match(WIKI_PAGE_RE);
    if (!match)
      return false;
    return !RESERVED_FIRST_SEGMENTS.has(match[1].toLowerCase());
  }
  function parseWikiUrl(url) {
    if (isDevinHost(url)) {
      return parseDevinWikiUrl(url);
    }
    if (!isWikiPageUrl(url))
      return null;
    const match = url.match(WIKI_PAGE_RE);
    if (!match)
      return null;
    return {
      owner: match[1],
      repo: match[2],
      sectionPath: match[3] || undefined
    };
  }

  // vendor/wikeep/node_modules/turndown/lib/turndown.browser.es.js
  function extend(destination) {
    for (var i = 1;i < arguments.length; i++) {
      var source = arguments[i];
      for (var key in source) {
        if (Object.prototype.hasOwnProperty.call(source, key))
          destination[key] = source[key];
      }
    }
    return destination;
  }
  function repeat(character, count) {
    return Array(count + 1).join(character);
  }
  function trimLeadingNewlines(string) {
    return string.replace(/^\n*/, "");
  }
  function trimTrailingNewlines(string) {
    var indexEnd = string.length;
    while (indexEnd > 0 && string[indexEnd - 1] === `
`)
      indexEnd--;
    return string.substring(0, indexEnd);
  }
  function trimNewlines(string) {
    return trimTrailingNewlines(trimLeadingNewlines(string));
  }
  var blockElements = ["ADDRESS", "ARTICLE", "ASIDE", "AUDIO", "BLOCKQUOTE", "BODY", "CANVAS", "CENTER", "DD", "DIR", "DIV", "DL", "DT", "FIELDSET", "FIGCAPTION", "FIGURE", "FOOTER", "FORM", "FRAMESET", "H1", "H2", "H3", "H4", "H5", "H6", "HEADER", "HGROUP", "HR", "HTML", "ISINDEX", "LI", "MAIN", "MENU", "NAV", "NOFRAMES", "NOSCRIPT", "OL", "OUTPUT", "P", "PRE", "SECTION", "TABLE", "TBODY", "TD", "TFOOT", "TH", "THEAD", "TR", "UL"];
  function isBlock(node) {
    return is(node, blockElements);
  }
  var voidElements = ["AREA", "BASE", "BR", "COL", "COMMAND", "EMBED", "HR", "IMG", "INPUT", "KEYGEN", "LINK", "META", "PARAM", "SOURCE", "TRACK", "WBR"];
  function isVoid(node) {
    return is(node, voidElements);
  }
  function hasVoid(node) {
    return has(node, voidElements);
  }
  var meaningfulWhenBlankElements = ["A", "TABLE", "THEAD", "TBODY", "TFOOT", "TH", "TD", "IFRAME", "SCRIPT", "AUDIO", "VIDEO"];
  function isMeaningfulWhenBlank(node) {
    return is(node, meaningfulWhenBlankElements);
  }
  function hasMeaningfulWhenBlank(node) {
    return has(node, meaningfulWhenBlankElements);
  }
  function is(node, tagNames) {
    return tagNames.indexOf(node.nodeName) >= 0;
  }
  function has(node, tagNames) {
    return node.getElementsByTagName && tagNames.some(function(tagName) {
      return node.getElementsByTagName(tagName).length;
    });
  }
  var markdownEscapes = [[/\\/g, "\\\\"], [/\*/g, "\\*"], [/^-/g, "\\-"], [/^\+ /g, "\\+ "], [/^(=+)/g, "\\$1"], [/^(#{1,6}) /g, "\\$1 "], [/`/g, "\\`"], [/^~~~/g, "\\~~~"], [/\[/g, "\\["], [/\]/g, "\\]"], [/^>/g, "\\>"], [/_/g, "\\_"], [/^(\d+)\. /g, "$1\\. "]];
  function escapeMarkdown(string) {
    return markdownEscapes.reduce(function(accumulator, escape) {
      return accumulator.replace(escape[0], escape[1]);
    }, string);
  }
  var rules = {};
  rules.paragraph = {
    filter: "p",
    replacement: function(content) {
      return `

` + content + `

`;
    }
  };
  rules.lineBreak = {
    filter: "br",
    replacement: function(content, node, options) {
      return options.br + `
`;
    }
  };
  rules.heading = {
    filter: ["h1", "h2", "h3", "h4", "h5", "h6"],
    replacement: function(content, node, options) {
      var hLevel = Number(node.nodeName.charAt(1));
      if (options.headingStyle === "setext" && hLevel < 3) {
        var underline = repeat(hLevel === 1 ? "=" : "-", content.length);
        return `

` + content + `
` + underline + `

`;
      } else {
        return `

` + repeat("#", hLevel) + " " + content + `

`;
      }
    }
  };
  rules.blockquote = {
    filter: "blockquote",
    replacement: function(content) {
      content = trimNewlines(content).replace(/^/gm, "> ");
      return `

` + content + `

`;
    }
  };
  rules.list = {
    filter: ["ul", "ol"],
    replacement: function(content, node) {
      var parent = node.parentNode;
      if (parent.nodeName === "LI" && parent.lastElementChild === node) {
        return `
` + content;
      } else {
        return `

` + content + `

`;
      }
    }
  };
  rules.listItem = {
    filter: "li",
    replacement: function(content, node, options) {
      var prefix = options.bulletListMarker + "   ";
      var parent = node.parentNode;
      if (parent.nodeName === "OL") {
        var start = parent.getAttribute("start");
        var index = Array.prototype.indexOf.call(parent.children, node);
        prefix = (start ? Number(start) + index : index + 1) + ".  ";
      }
      var isParagraph = /\n$/.test(content);
      content = trimNewlines(content) + (isParagraph ? `
` : "");
      content = content.replace(/\n/gm, `
` + " ".repeat(prefix.length));
      return prefix + content + (node.nextSibling ? `
` : "");
    }
  };
  rules.indentedCodeBlock = {
    filter: function(node, options) {
      return options.codeBlockStyle === "indented" && node.nodeName === "PRE" && node.firstChild && node.firstChild.nodeName === "CODE";
    },
    replacement: function(content, node, options) {
      return `

    ` + node.firstChild.textContent.replace(/\n/g, `
    `) + `

`;
    }
  };
  rules.fencedCodeBlock = {
    filter: function(node, options) {
      return options.codeBlockStyle === "fenced" && node.nodeName === "PRE" && node.firstChild && node.firstChild.nodeName === "CODE";
    },
    replacement: function(content, node, options) {
      var className = node.firstChild.getAttribute("class") || "";
      var language = (className.match(/language-(\S+)/) || [null, ""])[1];
      var code = node.firstChild.textContent;
      var fenceChar = options.fence.charAt(0);
      var fenceSize = 3;
      var fenceInCodeRegex = new RegExp("^" + fenceChar + "{3,}", "gm");
      var match;
      while (match = fenceInCodeRegex.exec(code)) {
        if (match[0].length >= fenceSize) {
          fenceSize = match[0].length + 1;
        }
      }
      var fence = repeat(fenceChar, fenceSize);
      return `

` + fence + language + `
` + code.replace(/\n$/, "") + `
` + fence + `

`;
    }
  };
  rules.horizontalRule = {
    filter: "hr",
    replacement: function(content, node, options) {
      return `

` + options.hr + `

`;
    }
  };
  rules.inlineLink = {
    filter: function(node, options) {
      return options.linkStyle === "inlined" && node.nodeName === "A" && node.getAttribute("href");
    },
    replacement: function(content, node) {
      var href = escapeLinkDestination(node.getAttribute("href"));
      var title = escapeLinkTitle(cleanAttribute(node.getAttribute("title")));
      var titlePart = title ? ' "' + title + '"' : "";
      return "[" + content + "](" + href + titlePart + ")";
    }
  };
  rules.referenceLink = {
    filter: function(node, options) {
      return options.linkStyle === "referenced" && node.nodeName === "A" && node.getAttribute("href");
    },
    replacement: function(content, node, options) {
      var href = escapeLinkDestination(node.getAttribute("href"));
      var title = cleanAttribute(node.getAttribute("title"));
      if (title)
        title = ' "' + escapeLinkTitle(title) + '"';
      var replacement;
      var reference;
      switch (options.linkReferenceStyle) {
        case "collapsed":
          replacement = "[" + content + "][]";
          reference = "[" + content + "]: " + href + title;
          break;
        case "shortcut":
          replacement = "[" + content + "]";
          reference = "[" + content + "]: " + href + title;
          break;
        default:
          var id = this.references.length + 1;
          replacement = "[" + content + "][" + id + "]";
          reference = "[" + id + "]: " + href + title;
      }
      this.references.push(reference);
      return replacement;
    },
    references: [],
    append: function(options) {
      var references = "";
      if (this.references.length) {
        references = `

` + this.references.join(`
`) + `

`;
        this.references = [];
      }
      return references;
    }
  };
  rules.emphasis = {
    filter: ["em", "i"],
    replacement: function(content, node, options) {
      if (!content.trim())
        return "";
      return options.emDelimiter + content + options.emDelimiter;
    }
  };
  rules.strong = {
    filter: ["strong", "b"],
    replacement: function(content, node, options) {
      if (!content.trim())
        return "";
      return options.strongDelimiter + content + options.strongDelimiter;
    }
  };
  rules.code = {
    filter: function(node) {
      var hasSiblings = node.previousSibling || node.nextSibling;
      var isCodeBlock = node.parentNode.nodeName === "PRE" && !hasSiblings;
      return node.nodeName === "CODE" && !isCodeBlock;
    },
    replacement: function(content) {
      if (!content)
        return "";
      content = content.replace(/\r?\n|\r/g, " ");
      var extraSpace = /^`|^ .*?[^ ].* $|`$/.test(content) ? " " : "";
      var delimiter = "`";
      var matches = content.match(/`+/gm) || [];
      while (matches.indexOf(delimiter) !== -1)
        delimiter = delimiter + "`";
      return delimiter + extraSpace + content + extraSpace + delimiter;
    }
  };
  rules.image = {
    filter: "img",
    replacement: function(content, node) {
      var alt = escapeMarkdown(cleanAttribute(node.getAttribute("alt")));
      var src = escapeLinkDestination(node.getAttribute("src") || "");
      var title = cleanAttribute(node.getAttribute("title"));
      var titlePart = title ? ' "' + escapeLinkTitle(title) + '"' : "";
      return src ? "![" + alt + "]" + "(" + src + titlePart + ")" : "";
    }
  };
  function cleanAttribute(attribute) {
    return attribute ? attribute.replace(/(\n+\s*)+/g, `
`) : "";
  }
  function escapeLinkDestination(destination) {
    var escaped = destination.replace(/([<>()])/g, "\\$1");
    return escaped.indexOf(" ") >= 0 ? "<" + escaped + ">" : escaped;
  }
  function escapeLinkTitle(title) {
    return title.replace(/"/g, "\\\"");
  }
  function Rules(options) {
    this.options = options;
    this._keep = [];
    this._remove = [];
    this.blankRule = {
      replacement: options.blankReplacement
    };
    this.keepReplacement = options.keepReplacement;
    this.defaultRule = {
      replacement: options.defaultReplacement
    };
    this.array = [];
    for (var key in options.rules)
      this.array.push(options.rules[key]);
  }
  Rules.prototype = {
    add: function(key, rule) {
      this.array.unshift(rule);
    },
    keep: function(filter) {
      this._keep.unshift({
        filter,
        replacement: this.keepReplacement
      });
    },
    remove: function(filter) {
      this._remove.unshift({
        filter,
        replacement: function() {
          return "";
        }
      });
    },
    forNode: function(node) {
      if (node.isBlank)
        return this.blankRule;
      var rule;
      if (rule = findRule(this.array, node, this.options))
        return rule;
      if (rule = findRule(this._keep, node, this.options))
        return rule;
      if (rule = findRule(this._remove, node, this.options))
        return rule;
      return this.defaultRule;
    },
    forEach: function(fn) {
      for (var i = 0;i < this.array.length; i++)
        fn(this.array[i], i);
    }
  };
  function findRule(rules2, node, options) {
    for (var i = 0;i < rules2.length; i++) {
      var rule = rules2[i];
      if (filterValue(rule, node, options))
        return rule;
    }
    return;
  }
  function filterValue(rule, node, options) {
    var filter = rule.filter;
    if (typeof filter === "string") {
      if (filter === node.nodeName.toLowerCase())
        return true;
    } else if (Array.isArray(filter)) {
      if (filter.indexOf(node.nodeName.toLowerCase()) > -1)
        return true;
    } else if (typeof filter === "function") {
      if (filter.call(rule, node, options))
        return true;
    } else {
      throw new TypeError("`filter` needs to be a string, array, or function");
    }
  }
  function collapseWhitespace(options) {
    var element = options.element;
    var isBlock2 = options.isBlock;
    var isVoid2 = options.isVoid;
    var isPre = options.isPre || function(node2) {
      return node2.nodeName === "PRE";
    };
    if (!element.firstChild || isPre(element))
      return;
    var prevText = null;
    var keepLeadingWs = false;
    var prev = null;
    var node = next(prev, element, isPre);
    while (node !== element) {
      if (node.nodeType === 3 || node.nodeType === 4) {
        var text = node.data.replace(/[ \r\n\t]+/g, " ");
        if ((!prevText || / $/.test(prevText.data)) && !keepLeadingWs && text[0] === " ") {
          text = text.substr(1);
        }
        if (!text) {
          node = remove(node);
          continue;
        }
        node.data = text;
        prevText = node;
      } else if (node.nodeType === 1) {
        if (isBlock2(node) || node.nodeName === "BR") {
          if (prevText) {
            prevText.data = prevText.data.replace(/ $/, "");
          }
          prevText = null;
          keepLeadingWs = false;
        } else if (isVoid2(node) || isPre(node)) {
          prevText = null;
          keepLeadingWs = true;
        } else if (prevText) {
          keepLeadingWs = false;
        }
      } else {
        node = remove(node);
        continue;
      }
      var nextNode = next(prev, node, isPre);
      prev = node;
      node = nextNode;
    }
    if (prevText) {
      prevText.data = prevText.data.replace(/ $/, "");
      if (!prevText.data) {
        remove(prevText);
      }
    }
  }
  function remove(node) {
    var next = node.nextSibling || node.parentNode;
    node.parentNode.removeChild(node);
    return next;
  }
  function next(prev, current, isPre) {
    if (prev && prev.parentNode === current || isPre(current)) {
      return current.nextSibling || current.parentNode;
    }
    return current.firstChild || current.nextSibling || current.parentNode;
  }
  var root = typeof window !== "undefined" ? window : {};
  function canParseHTMLNatively() {
    var Parser = root.DOMParser;
    var canParse = false;
    try {
      if (new Parser().parseFromString("", "text/html")) {
        canParse = true;
      }
    } catch (e) {}
    return canParse;
  }
  function createHTMLParser() {
    var Parser = function() {};
    {
      if (shouldUseActiveX()) {
        Parser.prototype.parseFromString = function(string) {
          var doc = new window.ActiveXObject("htmlfile");
          doc.designMode = "on";
          doc.open();
          doc.write(string);
          doc.close();
          return doc;
        };
      } else {
        Parser.prototype.parseFromString = function(string) {
          var doc = document.implementation.createHTMLDocument("");
          doc.open();
          doc.write(string);
          doc.close();
          return doc;
        };
      }
    }
    return Parser;
  }
  function shouldUseActiveX() {
    var useActiveX = false;
    try {
      document.implementation.createHTMLDocument("").open();
    } catch (e) {
      if (root.ActiveXObject)
        useActiveX = true;
    }
    return useActiveX;
  }
  var HTMLParser = canParseHTMLNatively() ? root.DOMParser : createHTMLParser();
  function RootNode(input, options) {
    var root2;
    if (typeof input === "string") {
      var doc = htmlParser().parseFromString('<x-turndown id="turndown-root">' + input + "</x-turndown>", "text/html");
      root2 = doc.getElementById("turndown-root");
    } else {
      root2 = input.cloneNode(true);
    }
    collapseWhitespace({
      element: root2,
      isBlock,
      isVoid,
      isPre: options.preformattedCode ? isPreOrCode : null
    });
    return root2;
  }
  var _htmlParser;
  function htmlParser() {
    _htmlParser = _htmlParser || new HTMLParser;
    return _htmlParser;
  }
  function isPreOrCode(node) {
    return node.nodeName === "PRE" || node.nodeName === "CODE";
  }
  function Node(node, options) {
    node.isBlock = isBlock(node);
    node.isCode = node.nodeName === "CODE" || node.parentNode.isCode;
    node.isBlank = isBlank(node);
    node.flankingWhitespace = flankingWhitespace(node, options);
    return node;
  }
  function isBlank(node) {
    return !isVoid(node) && !isMeaningfulWhenBlank(node) && /^\s*$/i.test(node.textContent) && !hasVoid(node) && !hasMeaningfulWhenBlank(node);
  }
  function flankingWhitespace(node, options) {
    if (node.isBlock || options.preformattedCode && node.isCode) {
      return {
        leading: "",
        trailing: ""
      };
    }
    var edges = edgeWhitespace(node.textContent);
    if (edges.leadingAscii && isFlankedByWhitespace("left", node, options)) {
      edges.leading = edges.leadingNonAscii;
    }
    if (edges.trailingAscii && isFlankedByWhitespace("right", node, options)) {
      edges.trailing = edges.trailingNonAscii;
    }
    return {
      leading: edges.leading,
      trailing: edges.trailing
    };
  }
  function edgeWhitespace(string) {
    var m = string.match(/^(([ \t\r\n]*)(\s*))(?:(?=\S)[\s\S]*\S)?((\s*?)([ \t\r\n]*))$/);
    return {
      leading: m[1],
      leadingAscii: m[2],
      leadingNonAscii: m[3],
      trailing: m[4],
      trailingNonAscii: m[5],
      trailingAscii: m[6]
    };
  }
  function isFlankedByWhitespace(side, node, options) {
    var sibling;
    var regExp;
    var isFlanked;
    if (side === "left") {
      sibling = node.previousSibling;
      regExp = / $/;
    } else {
      sibling = node.nextSibling;
      regExp = /^ /;
    }
    if (sibling) {
      if (sibling.nodeType === 3) {
        isFlanked = regExp.test(sibling.nodeValue);
      } else if (options.preformattedCode && sibling.nodeName === "CODE") {
        isFlanked = false;
      } else if (sibling.nodeType === 1 && !isBlock(sibling)) {
        isFlanked = regExp.test(sibling.textContent);
      }
    }
    return isFlanked;
  }
  var reduce = Array.prototype.reduce;
  function TurndownService(options) {
    if (!(this instanceof TurndownService))
      return new TurndownService(options);
    var defaults = {
      rules,
      headingStyle: "setext",
      hr: "* * *",
      bulletListMarker: "*",
      codeBlockStyle: "indented",
      fence: "```",
      emDelimiter: "_",
      strongDelimiter: "**",
      linkStyle: "inlined",
      linkReferenceStyle: "full",
      br: "  ",
      preformattedCode: false,
      blankReplacement: function(content, node) {
        return node.isBlock ? `

` : "";
      },
      keepReplacement: function(content, node) {
        return node.isBlock ? `

` + node.outerHTML + `

` : node.outerHTML;
      },
      defaultReplacement: function(content, node) {
        return node.isBlock ? `

` + content + `

` : content;
      }
    };
    this.options = extend({}, defaults, options);
    this.rules = new Rules(this.options);
  }
  TurndownService.prototype = {
    turndown: function(input) {
      if (!canConvert(input)) {
        throw new TypeError(input + " is not a string, or an element/document/fragment node.");
      }
      if (input === "")
        return "";
      var output = process.call(this, new RootNode(input, this.options));
      return postProcess.call(this, output);
    },
    use: function(plugin) {
      if (Array.isArray(plugin)) {
        for (var i = 0;i < plugin.length; i++)
          this.use(plugin[i]);
      } else if (typeof plugin === "function") {
        plugin(this);
      } else {
        throw new TypeError("plugin must be a Function or an Array of Functions");
      }
      return this;
    },
    addRule: function(key, rule) {
      this.rules.add(key, rule);
      return this;
    },
    keep: function(filter) {
      this.rules.keep(filter);
      return this;
    },
    remove: function(filter) {
      this.rules.remove(filter);
      return this;
    },
    escape: function(string) {
      return escapeMarkdown(string);
    }
  };
  function process(parentNode) {
    var self = this;
    return reduce.call(parentNode.childNodes, function(output, node) {
      node = new Node(node, self.options);
      var replacement = "";
      if (node.nodeType === 3) {
        replacement = node.isCode ? node.nodeValue : self.escape(node.nodeValue);
      } else if (node.nodeType === 1) {
        replacement = replacementForNode.call(self, node);
      }
      return join(output, replacement);
    }, "");
  }
  function postProcess(output) {
    var self = this;
    this.rules.forEach(function(rule) {
      if (typeof rule.append === "function") {
        output = join(output, rule.append(self.options));
      }
    });
    return output.replace(/^[\t\r\n]+/, "").replace(/[\t\r\n\s]+$/, "");
  }
  function replacementForNode(node) {
    var rule = this.rules.forNode(node);
    var content = process.call(this, node);
    var whitespace = node.flankingWhitespace;
    if (whitespace.leading || whitespace.trailing)
      content = content.trim();
    return whitespace.leading + rule.replacement(content, node, this.options) + whitespace.trailing;
  }
  function join(output, replacement) {
    var s1 = trimTrailingNewlines(output);
    var s2 = trimLeadingNewlines(replacement);
    var nls = Math.max(output.length - s1.length, replacement.length - s2.length);
    var separator = `

`.substring(0, nls);
    return s1 + separator + s2;
  }
  function canConvert(input) {
    return input != null && (typeof input === "string" || input.nodeType && (input.nodeType === 1 || input.nodeType === 9 || input.nodeType === 11));
  }

  // vendor/wikeep/node_modules/turndown-plugin-gfm/lib/turndown-plugin-gfm.es.js
  var highlightRegExp = /highlight-(?:text|source)-([a-z0-9]+)/;
  function highlightedCodeBlock(turndownService) {
    turndownService.addRule("highlightedCodeBlock", {
      filter: function(node) {
        var firstChild = node.firstChild;
        return node.nodeName === "DIV" && highlightRegExp.test(node.className) && firstChild && firstChild.nodeName === "PRE";
      },
      replacement: function(content, node, options) {
        var className = node.className || "";
        var language = (className.match(highlightRegExp) || [null, ""])[1];
        return `

` + options.fence + language + `
` + node.firstChild.textContent + `
` + options.fence + `

`;
      }
    });
  }
  function strikethrough(turndownService) {
    turndownService.addRule("strikethrough", {
      filter: ["del", "s", "strike"],
      replacement: function(content) {
        return "~" + content + "~";
      }
    });
  }
  var indexOf = Array.prototype.indexOf;
  var every = Array.prototype.every;
  var rules2 = {};
  rules2.tableCell = {
    filter: ["th", "td"],
    replacement: function(content, node) {
      return cell(content, node);
    }
  };
  rules2.tableRow = {
    filter: "tr",
    replacement: function(content, node) {
      var borderCells = "";
      var alignMap = { left: ":--", right: "--:", center: ":-:" };
      if (isHeadingRow(node)) {
        for (var i = 0;i < node.childNodes.length; i++) {
          var border = "---";
          var align = (node.childNodes[i].getAttribute("align") || "").toLowerCase();
          if (align)
            border = alignMap[align] || border;
          borderCells += cell(border, node.childNodes[i]);
        }
      }
      return `
` + content + (borderCells ? `
` + borderCells : "");
    }
  };
  rules2.table = {
    filter: function(node) {
      return node.nodeName === "TABLE" && isHeadingRow(node.rows[0]);
    },
    replacement: function(content) {
      content = content.replace(`

`, `
`);
      return `

` + content + `

`;
    }
  };
  rules2.tableSection = {
    filter: ["thead", "tbody", "tfoot"],
    replacement: function(content) {
      return content;
    }
  };
  function isHeadingRow(tr) {
    var parentNode = tr.parentNode;
    return parentNode.nodeName === "THEAD" || parentNode.firstChild === tr && (parentNode.nodeName === "TABLE" || isFirstTbody(parentNode)) && every.call(tr.childNodes, function(n) {
      return n.nodeName === "TH";
    });
  }
  function isFirstTbody(element) {
    var previousSibling = element.previousSibling;
    return element.nodeName === "TBODY" && (!previousSibling || previousSibling.nodeName === "THEAD" && /^\s*$/i.test(previousSibling.textContent));
  }
  function cell(content, node) {
    var index = indexOf.call(node.parentNode.childNodes, node);
    var prefix = " ";
    if (index === 0)
      prefix = "| ";
    return prefix + content + " |";
  }
  function tables(turndownService) {
    turndownService.keep(function(node) {
      return node.nodeName === "TABLE" && !isHeadingRow(node.rows[0]);
    });
    for (var key in rules2)
      turndownService.addRule(key, rules2[key]);
  }
  function taskListItems(turndownService) {
    turndownService.addRule("taskListItems", {
      filter: function(node) {
        return node.type === "checkbox" && node.parentNode.nodeName === "LI";
      },
      replacement: function(content, node) {
        return (node.checked ? "[x]" : "[ ]") + " ";
      }
    });
  }
  function gfm(turndownService) {
    turndownService.use([
      highlightedCodeBlock,
      strikethrough,
      tables,
      taskListItems
    ]);
  }

  // vendor/wikeep/src/parser/htmlToMarkdown.ts
  function createConverter(options = {}) {
    const td = new TurndownService({
      headingStyle: "atx",
      codeBlockStyle: "fenced",
      bulletListMarker: "-",
      emDelimiter: "_"
    });
    td.use(gfm);
    td.addRule("fencedCodeLang", {
      filter: (node) => node.nodeName === "PRE" && !!node.querySelector("code"),
      replacement: (_content, node) => {
        const code = node.querySelector("code");
        if (!code)
          return "\n\n```\n```\n\n";
        const lang = code.className.match(/language-([\w+-]+)/)?.[1] ?? "";
        const text = (code.textContent ?? "").replace(/\n$/, "");
        return `

\`\`\`${lang}
${text}
\`\`\`

`;
      }
    });
    td.addRule("diagramPlaceholder", {
      filter: (node) => node.nodeType === 1 && node.hasAttribute("data-wikeep-diagram"),
      replacement: () => {
        const link = options.sourceUrl ? `: ${options.sourceUrl}` : "";
        return `

> \uD83D\uDCCA Diagram omitted — view it on the source page${link}

`;
      }
    });
    return td;
  }
  function elementToMarkdown(el, options = {}) {
    return createConverter(options).turndown(el.innerHTML).trim();
  }

  // vendor/wikeep/src/parser/deepwikiWikiParser.ts
  var FULL_WIKI_SECTION_PATH = "__full-wiki";
  function getElementText(element) {
    return element.innerText || element.textContent || "";
  }
  function scoreContentRootCandidate(element, pageTitle) {
    const text = getElementText(element).trim();
    if (!text)
      return Number.NEGATIVE_INFINITY;
    let score = text.length;
    const heading = element.querySelector("h1")?.textContent?.trim() ?? "";
    if (heading && normalizeText(heading) === normalizeText(pageTitle)) {
      score += 1e5;
    }
    if (element.matches("main, article, [role='main']")) {
      score += 1e4;
    }
    if (element.closest("main, article, [role='main']")) {
      score += 5000;
    }
    score += element.querySelectorAll("h2, h3").length * 500;
    score += element.querySelectorAll("hr").length * 100;
    return score;
  }
  function findContentRoot(document2) {
    const pageTitle = normalizeText(document2.querySelector("h1")?.textContent?.trim() || document2.title.replace(/\s*\|\s*(DeepWiki|Devin)\s*$/i, ""));
    const candidates = Array.from(document2.querySelectorAll('[class*="prose"]')).filter((candidate) => getElementText(candidate).trim().length >= 200);
    if (candidates.length === 0)
      return null;
    return candidates.sort((a, b) => scoreContentRootCandidate(b, pageTitle) - scoreContentRootCandidate(a, pageTitle))[0] ?? null;
  }
  function collectDiagramIndexes(liveRoot) {
    const result = new Set;
    Array.from(liveRoot.querySelectorAll("svg")).forEach((svg, index) => {
      const rect = svg.getBoundingClientRect();
      const isBig = rect.width > 120 || rect.height > 120;
      const hasDiagramHost = !!svg.closest('figure, [class*="diagram"]');
      const isHoverIcon = !!svg.closest('[class*="opacity-0"]');
      if (!isHoverIcon && (isBig || hasDiagramHost)) {
        result.add(index);
      }
    });
    return result;
  }
  function sanitizeForMarkdown(liveRoot) {
    const diagramIdx = collectDiagramIndexes(liveRoot);
    const clone = liveRoot.cloneNode(true);
    clone.querySelectorAll('[class*="opacity-0"]').forEach((el) => el.remove());
    clone.querySelectorAll('button[aria-label*="Zoom"], button[title*="Zoom"]').forEach((el) => el.remove());
    Array.from(clone.querySelectorAll("svg")).forEach((svg, index) => {
      if (diagramIdx.has(index)) {
        const placeholder = clone.ownerDocument.createElement("div");
        placeholder.setAttribute("data-wikeep-diagram", "1");
        placeholder.textContent = "Diagram";
        const host = svg.closest('figure, [class*="diagram"]') ?? svg;
        host.replaceWith(placeholder);
      } else {
        svg.remove();
      }
    });
    return clone;
  }
  function extractIndexedCommit(root2) {
    const href = root2.querySelector('a[href*="/blob/"]')?.getAttribute("href");
    return href?.match(/\/blob\/([0-9a-f]{7,40})\//)?.[1];
  }
  function cleanHeadingText(h1) {
    if (!h1)
      return "";
    const clone = h1.cloneNode(true);
    clone.querySelectorAll("a, button, svg, [role='button'], [aria-hidden='true']").forEach((node) => node.remove());
    return (clone.textContent || "").replace(/\s+/g, " ").trim().replace(/\s*Link\s*copied!?\s*$/i, "").replace(/\s*copied!?\s*$/i, "").trim();
  }
  function firstMarkdownHeading(markdown) {
    if (!markdown)
      return "";
    const m = markdown.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/m);
    return m ? m[1].trim() : "";
  }
  function extractTitle(document2, root2, preMarkdown) {
    const fromMarkdown = firstMarkdownHeading(preMarkdown);
    if (fromMarkdown)
      return fromMarkdown;
    const h1 = cleanHeadingText(root2.querySelector("h1"));
    if (h1)
      return h1;
    return normalizeText(document2.title.replace(/\s*\|\s*(DeepWiki|Devin)\s*$/i, ""));
  }
  function extractToc(document2, owner, repo) {
    const prefix = `/${owner}/${repo}/`;
    const hrefs = Array.from(document2.querySelectorAll("a[href]")).map((a) => a.getAttribute("href") ?? "").filter((h) => h.startsWith(prefix) && /\/\d+(?:\.\d+)*-/.test(h));
    return Array.from(new Set(hrefs));
  }
  function buildFullWikiUrl(owner, repo) {
    return `https://deepwiki.com/${owner}/${repo}#wikeep-full-wiki`;
  }
  function parseWikiPage(document2, url, rscRaw, preMarkdown) {
    const parts = parseWikiUrl(url);
    if (!parts)
      return null;
    const root2 = findContentRoot(document2);
    if (!root2 || getElementText(root2).trim().length < 200) {
      return null;
    }
    const sanitized = sanitizeForMarkdown(root2);
    const fiberMarkdown = preMarkdown && preMarkdown.trim().length > 0 ? normalizeText(preMarkdown) : null;
    const title = extractTitle(document2, root2, fiberMarkdown);
    const rscMarkdown = !fiberMarkdown && rscRaw ? extractWikiMarkdownFromRsc(rscRaw, {
      title,
      sectionPath: parts.sectionPath
    }) : null;
    const markdown = fiberMarkdown ?? rscMarkdown ?? elementToMarkdown(sanitized, { sourceUrl: url });
    const markdownSource = fiberMarkdown ? "fiber" : rscMarkdown ? "rsc" : "dom";
    const cleanedText = normalizeText(getElementText(sanitized));
    return {
      url,
      owner: parts.owner,
      repo: parts.repo,
      kind: "page",
      sectionPath: parts.sectionPath,
      title,
      markdown,
      markdownSource,
      contentHash: stableHash(cleanedText),
      indexedCommit: extractIndexedCommit(root2),
      relatedSections: extractToc(document2, parts.owner, parts.repo),
      wordCount: cleanedText.split(/\s+/).filter(Boolean).length,
      hasDiagrams: /```mermaid/.test(markdown) || /data-wikeep-diagram/.test(sanitized.innerHTML),
      capturedAt: Date.now()
    };
  }
  function parseFullWiki(document2, url, rscRaw) {
    const parts = parseWikiUrl(url);
    if (!parts || !rscRaw)
      return null;
    const root2 = findContentRoot(document2);
    if (!root2)
      return null;
    const markdown = extractFullWikiMarkdownFromRsc(rscRaw);
    if (!markdown)
      return null;
    const repoFullName = `${parts.owner}/${parts.repo}`;
    const normalizedMarkdown = normalizeText(markdown);
    return {
      url: buildFullWikiUrl(parts.owner, parts.repo),
      owner: parts.owner,
      repo: parts.repo,
      kind: "full-wiki",
      sectionPath: FULL_WIKI_SECTION_PATH,
      title: `${repoFullName} Full Wiki`,
      markdown: normalizedMarkdown,
      markdownSource: "rsc",
      contentHash: stableHash(normalizedMarkdown),
      indexedCommit: extractIndexedCommit(root2),
      relatedSections: extractToc(document2, parts.owner, parts.repo),
      wordCount: normalizedMarkdown.split(/\s+/).filter(Boolean).length,
      hasDiagrams: /```mermaid/.test(normalizedMarkdown),
      capturedAt: Date.now()
    };
  }

  // vendor/wikeep/src/api/deepwikiApi.ts
  var API_BASE_URL = "https://api.devin.ai";
  var DEEPWIKI_HOST = "deepwiki.com";
  var DEVIN_HOST = "app.devin.ai";
  var RELEVANT_CONTEXT_PATTERN = /<relevant_context>[\s\S]*?<\/relevant_context>/gi;
  function extractQueryIdFromUrl(url) {
    try {
      const parsedUrl = new URL(url);
      if (parsedUrl.host !== DEEPWIKI_HOST && parsedUrl.host !== DEVIN_HOST) {
        return null;
      }
      const match = parsedUrl.pathname.match(/^\/search\/([^/?#]+)/);
      return match?.[1] ?? null;
    } catch {
      return null;
    }
  }
  function stripRelevantContext(value) {
    return normalizeText(value.replace(RELEVANT_CONTEXT_PATTERN, ""));
  }
  function isChunkEvent(event) {
    return event.type === "chunk" && typeof event.data === "string";
  }
  function isReferenceEvent(event) {
    return event.type === "reference" && typeof event.data === "object" && event.data !== null && "file_path" in event.data && "range_start" in event.data && "range_end" in event.data;
  }
  function normalizeAssistantText(query) {
    const visibleParts = [];
    const allChunks = [];
    const citations = [];
    const responseTypes = new Set;
    let inThoughts = false;
    for (const event of query.response) {
      responseTypes.add(event.type);
      if (event.type === "thoughts_start") {
        inThoughts = true;
        continue;
      }
      if (event.type === "thoughts_end") {
        inThoughts = false;
        continue;
      }
      if (isChunkEvent(event)) {
        allChunks.push(event.data);
        if (!inThoughts) {
          visibleParts.push(event.data);
        }
      }
      if (isReferenceEvent(event)) {
        citations.push({
          filePath: event.data.file_path,
          rangeStart: event.data.range_start,
          rangeEnd: event.data.range_end
        });
      }
    }
    let content = normalizeText(visibleParts.join(""));
    if (!content) {
      const fallback = allChunks.join("");
      const splitBySearchMarker = fallback.split(`
> Searching codebase...
`);
      content = normalizeText(splitBySearchMarker.at(-1) ?? fallback);
    }
    return {
      content,
      citations,
      responseTypes: [...responseTypes],
      hasDiagram: /```mermaid/.test(content)
    };
  }
  async function fetchDeepWikiSession(queryId) {
    const response = await fetch(`${API_BASE_URL}/ada/query/${queryId}`);
    if (!response.ok) {
      throw new Error(`Failed to fetch DeepWiki session: ${response.status}`);
    }
    return await response.json();
  }
  function buildCapturePayloadFromDeepWikiSession(session, sourceUrl, source) {
    const sourceSessionId = extractQueryIdFromUrl(sourceUrl) ?? undefined;
    const sourceHost = new URL(sourceUrl).host;
    const messages = [];
    let order = 0;
    let pending = false;
    for (const query of session.queries) {
      const userQuery = stripRelevantContext(query.user_query);
      if (userQuery) {
        messages.push({
          role: "user",
          content: userQuery,
          order,
          externalId: `${query.message_id}:user`,
          metadata: {
            engineId: query.engine_id,
            sourceResponseTypes: query.response.map((event) => event.type)
          }
        });
        order += 1;
      }
      const assistant = normalizeAssistantText(query);
      if (assistant.content) {
        messages.push({
          role: "assistant",
          content: assistant.content,
          order,
          externalId: `${query.message_id}:assistant`,
          metadata: {
            engineId: query.engine_id,
            citations: assistant.citations,
            sourceResponseTypes: assistant.responseTypes,
            hasDiagram: assistant.hasDiagram
          }
        });
        order += 1;
      }
      if (query.state === "pending") {
        pending = true;
      }
    }
    const repoNames = Array.from(new Set(session.queries.flatMap((query) => query.repo_names ?? []).filter(Boolean)));
    const fallbackTitle = messages.find((message) => message.role === "user")?.content ?? "Untitled conversation";
    const title = stripRelevantContext(session.title) || fallbackTitle;
    return {
      snapshot: {
        source,
        title,
        sourceUrl,
        sourceHost,
        sourceSessionId,
        metadata: {
          repoNames
        },
        messages,
        capturedAt: Date.now()
      },
      pending
    };
  }

  // vendor/wikeep/src/shared/constants.ts
  var UI_TEXT_FILTER = new Set([
    "Copy",
    "Copied!",
    "View as codemap",
    "Searching codebase...",
    "Deep",
    "Fast",
    "Codemap"
  ]);

  // vendor/wikeep/src/parser/deepwikiDomParser.ts
  function cleanLines(value) {
    const lines = value.split(`
`).map((line) => line.trim()).filter(Boolean).filter((line) => !UI_TEXT_FILTER.has(line)).filter((line) => !/^[\w.-]+\/[\w.-]+$/.test(line)).filter((line) => !line.startsWith("Error:"));
    return normalizeText(lines.join(`
`));
  }
  function getElementText2(element) {
    if (!element) {
      return "";
    }
    return element.innerText || element.textContent || "";
  }
  function parseDeepWikiDomSnapshot(document2, sourceUrl) {
    const sections = Array.from(document2.querySelectorAll("[data-query-display]"));
    if (sections.length === 0) {
      return null;
    }
    const messages = [];
    let order = 0;
    for (const section of sections) {
      const leftColumn = section.children.item(0);
      const contentWrapper = leftColumn?.firstElementChild;
      if (!contentWrapper) {
        continue;
      }
      const promptElement = contentWrapper.children.item(0);
      const answerElement = contentWrapper.children.item(2);
      const promptText = cleanLines(getElementText2(promptElement));
      const answerText = cleanLines(getElementText2(answerElement));
      if (promptText) {
        messages.push({
          role: "user",
          content: promptText,
          order,
          sourceNodeKey: section.id || undefined
        });
        order += 1;
      }
      if (answerText) {
        messages.push({
          role: "assistant",
          content: answerText,
          order,
          sourceNodeKey: section.id || undefined
        });
        order += 1;
      }
    }
    if (messages.length === 0) {
      return null;
    }
    const titleFromDocument = normalizeText(document2.title.replace(/\s*\|\s*DeepWiki$/i, ""));
    const fallbackTitle = messages.find((message) => message.role === "user")?.content ?? "Untitled conversation";
    return {
      source: "deepwiki",
      title: titleFromDocument && titleFromDocument !== "Search" ? titleFromDocument : fallbackTitle,
      sourceUrl,
      sourceHost: new URL(sourceUrl).host,
      sourceSessionId: extractQueryIdFromUrl(sourceUrl) ?? undefined,
      messages,
      capturedAt: Date.now()
    };
  }

  // vendor/wikeep/src/storage/conversationMapper.ts
  var CONVERSATION_SCHEMA_VERSION = 4;
  function dedupeStrings(values) {
    return Array.from(new Set(values.map((value) => normalizeText(value)).filter(Boolean)));
  }
  function resolveConversationQuestion(snapshot) {
    const normalizedTitle = normalizeText(snapshot.title ?? "");
    if (normalizedTitle) {
      return normalizedTitle;
    }
    return snapshot.messages.filter((message) => message.role === "user").map((message) => normalizeText(message.content)).filter(Boolean).at(0) ?? "";
  }
  function buildConversationFromSnapshot(snapshot, existingConversation) {
    const conversationId = existingConversation?.id ?? buildConversationId(snapshot.sourceSessionId, snapshot.sourceUrl);
    const question = resolveConversationQuestion(snapshot) || existingConversation?.question || "Unrecognized question";
    const repoNames = dedupeStrings([
      ...existingConversation?.metadata?.repoNames ?? [],
      ...snapshot.metadata?.repoNames ?? []
    ]);
    return {
      id: conversationId,
      source: snapshot.source,
      question,
      sourceUrl: snapshot.sourceUrl,
      sourceSessionId: snapshot.sourceSessionId,
      createdAt: existingConversation?.createdAt ?? snapshot.capturedAt,
      updatedAt: snapshot.capturedAt,
      metadata: repoNames.length > 0 ? { repoNames } : undefined,
      schemaVersion: CONVERSATION_SCHEMA_VERSION
    };
  }

  // vendor/wikeep/src/export/markdown/shared.ts
  var ROLE_LABELS = {
    user: "User",
    assistant: "Assistant",
    system: "System",
    unknown: "Unknown"
  };
  function sanitizeFilename(text, fallback = "session") {
    return text.replace(/[\\/:*?"<>|]/g, "_").replace(/\s+/g, " ").trim().slice(0, 50) || fallback;
  }
  function formatSavedAt(timestamp) {
    return new Date(timestamp).toLocaleString("en-US");
  }
  function formatMessageSources(citations, includeRanges = true) {
    if (!citations || citations.length === 0)
      return [];
    const seen = new Set;
    const lines = [];
    for (const citation of citations) {
      if (!citation.filePath)
        continue;
      const key = includeRanges ? `${citation.filePath}:${citation.rangeStart}-${citation.rangeEnd}` : citation.filePath;
      if (seen.has(key))
        continue;
      seen.add(key);
      lines.push(includeRanges ? `- \`${citation.filePath}\` [${citation.rangeStart}-${citation.rangeEnd}]()` : `- \`${citation.filePath}\``);
    }
    return lines;
  }
  function renderSessionMarkdown(conversation, messages, policy) {
    const lines = [];
    const question = normalizeText(conversation.question) || "Unrecognized question";
    const repoNames = conversation.metadata?.repoNames ?? [];
    lines.push(`# ${question}`);
    lines.push("");
    if (repoNames.length > 0) {
      lines.push(`- **Repository**: ${repoNames.join(", ")}`);
    }
    lines.push(`- **Source**: ${conversation.sourceUrl}`);
    lines.push(`- **Saved at**: ${formatSavedAt(conversation.updatedAt)}`);
    lines.push(...policy.extraMetadataLines?.(conversation) ?? []);
    lines.push("");
    lines.push("---");
    lines.push("");
    for (const message of messages) {
      const role = ROLE_LABELS[message.role] ?? message.role;
      const normalized = normalizeText(message.content);
      const transformed = policy.transformMessageContent ? policy.transformMessageContent(message, normalized) : normalized;
      const content = transformed.trim();
      if (!content)
        continue;
      lines.push(`## ${role}`);
      lines.push("");
      lines.push(content);
      lines.push("");
      if (policy.includeMessageSources !== false) {
        const sources = formatMessageSources(message.metadata?.citations, policy.includeSourceRanges !== false);
        if (sources.length > 0) {
          lines.push("**Sources:**");
          lines.push("");
          lines.push(...sources);
          lines.push("");
        }
      }
      lines.push("---");
      lines.push("");
    }
    const repo = conversation.metadata?.repoNames?.[0];
    const segments = repo ? [repo, question] : [question];
    const date = new Date(conversation.updatedAt).toISOString().slice(0, 10);
    const filename = `wikeep-${policy.sourceLabel}-session-${sanitizeFilename(segments.join("-"), "session")}-${date}.md`;
    return { markdown: lines.join(`
`), filename };
  }
  function renderWikiMarkdown(page, policy) {
    const lines = [];
    lines.push(`# ${normalizeText(page.title) || page.repoFullName}`);
    lines.push("");
    lines.push(`- **Repository**: ${page.repoFullName}`);
    lines.push(`- **Source**: ${page.url}`);
    if (page.sectionPath) {
      lines.push(`- **Section**: ${page.sectionPath}`);
    }
    if (page.indexedCommit) {
      lines.push(`- **Indexed commit**: ${page.indexedCommit}`);
    }
    lines.push(`- **Saved at**: ${formatSavedAt(page.updatedAt)}`);
    lines.push(...policy.extraMetadataLines?.(page) ?? []);
    lines.push("");
    lines.push("---");
    lines.push("");
    lines.push(page.markdown.trim());
    lines.push("");
    const segments = [page.repoFullName];
    if (policy.includeTitleInFilename && page.kind !== "full-wiki" && page.title) {
      segments.push(page.title);
    }
    if (page.sectionPath) {
      segments.push(page.sectionPath);
    }
    const date = new Date(page.updatedAt).toISOString().slice(0, 10);
    const filename = `wikeep-${policy.sourceLabel}-${sanitizeFilename(segments.join("-"), "wiki")}-${date}.md`;
    return { markdown: lines.join(`
`), filename };
  }
  function branchFromUrl(url) {
    try {
      return new URL(url).searchParams.get("branch") ?? undefined;
    } catch {
      return;
    }
  }

  // vendor/wikeep/src/export/markdown/wiki/deepwikiWikiExporter.ts
  function deepwikiMetadata(page) {
    const lines = ["- **Platform**: DeepWiki"];
    if (page.markdownSource === "rsc") {
      lines.push("- **Capture source**: RSC stream");
    } else if (page.markdownSource === "dom") {
      lines.push("- **Capture source**: Rendered DOM");
    }
    return lines;
  }
  var deepwikiWikiExporter = {
    export(page) {
      return renderWikiMarkdown(page, {
        sourceLabel: "deepwiki",
        includeTitleInFilename: false,
        extraMetadataLines: deepwikiMetadata
      });
    }
  };

  // vendor/wikeep/src/export/markdown/wiki/devinWikiExporter.ts
  function devinMetadata(page) {
    const lines = ["- **Platform**: Devin"];
    const branch = branchFromUrl(page.url);
    if (branch) {
      lines.push(`- **Branch**: ${branch}`);
    }
    if (page.markdownSource === "fiber") {
      lines.push("- **Capture source**: React fiber");
    } else if (page.markdownSource === "dom") {
      lines.push("- **Capture source**: Rendered DOM");
    }
    return lines;
  }
  var devinWikiExporter = {
    export(page) {
      return renderWikiMarkdown(page, {
        sourceLabel: "devin",
        includeTitleInFilename: true,
        extraMetadataLines: devinMetadata
      });
    }
  };

  // vendor/wikeep/src/export/markdown/wiki/index.ts
  var wikiMarkdownExporters = {
    "deepwiki-wiki": deepwikiWikiExporter,
    "devin-wiki": devinWikiExporter
  };
  function exportWikiMarkdown(page) {
    return wikiMarkdownExporters[page.source].export(page);
  }

  // vendor/wikeep/src/export/markdown/session/deepwikiSessionExporter.ts
  var deepwikiSessionExporter = {
    export(conversation, messages) {
      return renderSessionMarkdown(conversation, messages, {
        sourceLabel: "deepwiki",
        includeMessageSources: true,
        extraMetadataLines: () => ["- **Platform**: DeepWiki"]
      });
    }
  };

  // vendor/wikeep/src/export/markdown/session/devinSessionExporter.ts
  var DETAILS_TAG_PATTERN = /<\/?details\b[^>]*>/gi;
  var IMMEDIATE_SUMMARY_PATTERN = /^\s*<summary\b[^>]*>([\s\S]*?)<\/summary\s*>/i;
  function findDetailsRanges(content) {
    const stack = [];
    const ranges = [];
    for (const match of content.matchAll(DETAILS_TAG_PATTERN)) {
      const index = match.index;
      if (index === undefined)
        continue;
      if (/^<details\b/i.test(match[0])) {
        stack.push({ start: index, openEnd: index + match[0].length });
        continue;
      }
      const opening = stack.pop();
      if (!opening)
        continue;
      ranges.push({
        ...opening,
        end: index + match[0].length
      });
    }
    return ranges;
  }
  function summaryText(content, range) {
    const body = content.slice(range.openEnd, range.end);
    const match = body.match(IMMEDIATE_SUMMARY_PATTERN);
    if (!match)
      return null;
    return match[1].replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim();
  }
  function removeRanges(content, ranges) {
    let result = content;
    for (const range of [...ranges].sort((left, right) => right.start - left.start)) {
      result = result.slice(0, range.start) + result.slice(range.end);
    }
    return result;
  }
  function removeThinkingProcessMarkup(message, content) {
    if (message.role !== "assistant")
      return content;
    const thinkingRanges = findDetailsRanges(content).filter((range) => {
      const summary = summaryText(content, range);
      return !!summary && /\bthinking\s+process\b/i.test(summary);
    }).sort((left, right) => left.start - right.start || right.end - left.end);
    const outermostRanges = [];
    for (const range of thinkingRanges) {
      const containingRange = outermostRanges.at(-1);
      if (containingRange && range.start >= containingRange.start && range.end <= containingRange.end) {
        continue;
      }
      outermostRanges.push(range);
    }
    return removeRanges(content, outermostRanges);
  }
  var devinSessionExporter = {
    export(conversation, messages) {
      return renderSessionMarkdown(conversation, messages, {
        sourceLabel: "devin",
        includeMessageSources: true,
        includeSourceRanges: false,
        extraMetadataLines: () => ["- **Platform**: Devin"],
        transformMessageContent: removeThinkingProcessMarkup
      });
    }
  };

  // vendor/wikeep/src/export/markdown/session/index.ts
  var sessionMarkdownExporters = {
    deepwiki: deepwikiSessionExporter,
    devin: devinSessionExporter
  };
  function exportSessionMarkdown(conversation, messages) {
    return sessionMarkdownExporters[conversation.source].export(conversation, messages);
  }

  // port.ts
  var PREFIX = "wikeep-webmcp:v1:";
  var VERSION = "0.2.1";
  var ORIGIN = "https://deepwiki.com";
  var MAX_BACKUP_BYTES = 20 * 1024 * 1024;
  var now = () => Date.now();
  var sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  var text = (v) => typeof v === "string" ? v : "";
  var json = (v) => JSON.stringify(v);
  var asObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
  var validUrl = (v) => {
    try {
      return new URL(v).origin === ORIGIN;
    } catch {
      return false;
    }
  };
  var norm = (s) => s.toLowerCase().replace(/^\d+(?:\.\d+)*\.?\s*/, "").replace(/[^\p{L}\p{N}]+/gu, "");
  var settingsDefault = { autoCaptureEnabled: false, autoRefreshWikiPages: false };
  function rscFromDocument(doc) {
    const chunks = [];
    for (const script of doc.querySelectorAll("script")) {
      const m = /^\s*(?:self|window)\.__next_f\.push\(([\s\S]+)\)\s*;?\s*$/.exec(script.textContent || "");
      if (!m)
        continue;
      try {
        const row = JSON.parse(m[1]);
        if (Array.isArray(row) && row[0] === 1 && typeof row[1] === "string")
          chunks.push(row[1]);
      } catch {}
    }
    return chunks.join("");
  }
  function outline(doc, url) {
    const parts = parseWikiUrl(url);
    if (!parts)
      return [];
    const prefix = "/" + parts.owner + "/" + parts.repo + "/";
    const seen = new Set;
    const result = [];
    for (const a of doc.querySelectorAll("a[href]")) {
      try {
        const u = new URL(a.getAttribute("href"), url);
        const title = (a.textContent || "").trim();
        if (u.origin !== ORIGIN || !u.pathname.startsWith(prefix) || !/^\d+(?:\.\d+)*-/.test(u.pathname.slice(prefix.length)) || !title || seen.has(u.pathname))
          continue;
        seen.add(u.pathname);
        result.push({ title, url: u.origin + u.pathname });
      } catch {}
    }
    return result;
  }
  function verifyMarkdown(md, toc) {
    let fence = null;
    const headings = [];
    for (const line of md.split(`
`)) {
      const fm = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
      if (fm) {
        if (!fence)
          fence = fm[1];
        else if (fm[1][0] === fence[0] && fm[1].length >= fence.length)
          fence = null;
        continue;
      }
      if (fence)
        continue;
      const h = /^#\s+(.+?)\s*$/.exec(line);
      if (h)
        headings.push(norm(h[1]));
    }
    let last = -1;
    const missing = [];
    for (const t of toc) {
      const i = headings.indexOf(norm(t.title), last + 1);
      if (i < 0)
        missing.push(t.title);
      else
        last = i;
    }
    return { expected: toc.length, matched: toc.length - missing.length, missing, complete: toc.length > 0 && missing.length === 0, characters: md.length, bytes: new TextEncoder().encode(md).length, mermaidBlocks: (md.match(/^```mermaid\s*$/gm) || []).length };
  }
  function canonicalWikiUrl(url) {
    const u = new URL(url);
    if (u.origin !== ORIGIN)
      throw Error("Open a DeepWiki repository first.");
    u.hash = "";
    u.search = "";
    return u.href;
  }
  function rootUrl(url) {
    const p = parseWikiUrl(canonicalWikiUrl(url));
    if (!p)
      throw Error("Open a DeepWiki repository first.");
    return ORIGIN + "/" + encodeURIComponent(p.owner) + "/" + encodeURIComponent(p.repo);
  }
  function indexCommit(doc) {
    for (const a of doc.querySelectorAll("a[href]")) {
      const m = (a.getAttribute("href") || "").match(/\/commits\/([0-9a-f]{7,40})(?:[/?#]|$)/i);
      if (m)
        return m[1];
    }
    return;
  }
  async function sourceDocument(url) {
    const root2 = rootUrl(url);
    const local = location.origin === ORIGIN && location.pathname.replace(/\/$/, "") === new URL(root2).pathname;
    if (local) {
      const raw2 = rscFromDocument(document), toc2 = outline(document, root2);
      const md = extractFullWikiMarkdownFromRsc(raw2);
      if (md && verifyMarkdown(md, toc2).complete)
        return { doc: document, raw: raw2, toc: toc2, root: root2 };
    }
    const response = await fetch(root2, { credentials: "same-origin", headers: { Accept: "text/html" }, cache: "no-store", signal: AbortSignal.timeout(20000) });
    if (!response.ok || new URL(response.url).origin !== ORIGIN)
      throw Error("Repository source unavailable: " + response.status);
    const doc = new DOMParser().parseFromString(await response.text(), "text/html");
    const raw = rscFromDocument(doc), toc = outline(doc, root2);
    return { doc, raw, toc, root: root2 };
  }
  async function captureFull(url = location.href) {
    const { doc, raw, toc, root: root2 } = await sourceDocument(url);
    const md = extractFullWikiMarkdownFromRsc(raw);
    if (!md)
      throw Error("Wikeep RSC parser found no complete wiki Markdown.");
    const verification = verifyMarkdown(md, toc);
    if (!verification.complete)
      throw Error("Incomplete full wiki: " + json(verification));
    const parts = parseWikiUrl(root2);
    const snap = parseFullWiki(doc, root2, raw) ?? { owner: parts.owner, repo: parts.repo, kind: "full-wiki", sectionPath: "__full-wiki", title: parts.owner + "/" + parts.repo + " Full Wiki", url: root2 + "#wikeep-full-wiki", capturedAt: now(), relatedSections: toc.map((t) => new URL(t.url).pathname) };
    return { snapshot: { ...snap, markdown: md, markdownSource: "rsc", contentHash: stableHash(md), wordCount: md.split(/\s+/).filter(Boolean).length, hasDiagrams: verification.mermaidBlocks > 0, indexedCommit: indexCommit(doc) || snap.indexedCommit }, verification };
  }
  async function capturePage(url = location.href) {
    url = canonicalWikiUrl(url);
    if (!parseWikiUrl(url) || !validUrl(url))
      throw Error("Open a DeepWiki wiki page first.");
    const { raw } = await sourceDocument(url);
    const live = new URL(location.href).pathname === new URL(url).pathname;
    let doc = document;
    if (!live) {
      const response = await fetch(url, { credentials: "same-origin", signal: AbortSignal.timeout(20000) });
      if (!response.ok || new URL(response.url).origin !== ORIGIN)
        throw Error("Page unavailable");
      doc = new DOMParser().parseFromString(await response.text(), "text/html");
    }
    const snap = parseWikiPage(doc, url, raw);
    if (!snap)
      throw Error("Wiki page is not ready.");
    return { ...snap, indexedCommit: indexCommit(doc) || snap.indexedCommit };
  }
  function storeAvailable() {
    return typeof GM_getValue === "function" && typeof GM_setValue === "function" && typeof GM_deleteValue === "function" && typeof GM_listValues === "function";
  }
  function mustStore() {
    if (!storeAvailable())
      throw Error("Violentmonkey GM storage unavailable. Install the updated userscript with its declared grants.");
  }
  function key(id) {
    return PREFIX + "entry:" + id;
  }
  function get(id) {
    mustStore();
    return GM_getValue(key(id), null);
  }
  function put(id, entry) {
    mustStore();
    GM_setValue(key(id), entry);
  }
  function entries() {
    mustStore();
    return GM_listValues().filter((k) => k.startsWith(PREFIX + "entry:")).map((k) => GM_getValue(k, null)).filter(Boolean);
  }
  function getSettings() {
    mustStore();
    return { ...settingsDefault, ...GM_getValue(PREFIX + "settings", {}) };
  }
  function updateSettings(patch) {
    const next2 = getSettings();
    for (const k of Object.keys(settingsDefault)) {
      if (typeof patch[k] === "boolean")
        next2[k] = patch[k];
    }
    GM_setValue(PREFIX + "settings", next2);
    return next2;
  }
  function summary(e) {
    if (e.type === "wiki") {
      const { markdown, ...page } = e.page;
      return { type: "wiki", ...page, characters: markdown.length, verification: e.verification };
    }
    return { type: "session", ...e.conversation, messageCount: e.messages.length, pending: e.pending };
  }
  function upsertWiki(snapshot, verification) {
    const id = "wiki:" + snapshot.owner + "/" + snapshot.repo + (snapshot.kind === "full-wiki" ? "/__full-wiki" : snapshot.sectionPath ? "/" + snapshot.sectionPath : "");
    const prior = get(id);
    const old = prior?.type === "wiki" ? prior.page : null;
    const rich = (v) => v === "rsc" || v === "fiber";
    const preserve = old && rich(old.markdownSource) && !rich(snapshot.markdownSource);
    const changed = !!old && (old.contentHash !== snapshot.contentHash || old.indexedCommit !== snapshot.indexedCommit || old.markdown !== snapshot.markdown);
    const page = { ...snapshot, id, source: "deepwiki-wiki", kind: snapshot.kind || "page", repoFullName: snapshot.owner + "/" + snapshot.repo, createdAt: old?.createdAt ?? now(), updatedAt: preserve ? old.updatedAt : now(), lastCheckedAt: now(), isStale: !!(preserve && changed), schemaVersion: 1 };
    if (preserve) {
      for (const k of ["markdown", "markdownSource", "contentHash", "indexedCommit", "wordCount", "hasDiagrams", "relatedSections"])
        page[k] = old[k];
    }
    const entry = { type: "wiki", page, verification: preserve ? prior?.verification : verification };
    put(id, entry);
    return { entry, created: !old, changed: !!changed && !preserve, preservedRich: !!preserve };
  }
  async function readPublicSession(queryId) {
    if (typeof GM_xmlhttpRequest === "function") {
      return await new Promise((resolve, reject) => GM_xmlhttpRequest({ method: "GET", url: "https://api.devin.ai/ada/query/" + encodeURIComponent(queryId), anonymous: true, timeout: 15000, responseType: "json", onload: (r) => {
        try {
          if (r.status < 200 || r.status >= 300)
            throw Error("Public session request: " + r.status);
          resolve(r.response ?? JSON.parse(r.responseText));
        } catch (e) {
          reject(e);
        }
      }, onerror: () => reject(Error("Public session request failed")), ontimeout: () => reject(Error("Public session timeout")) }));
    }
    return fetchDeepWikiSession(queryId);
  }
  async function captureSession() {
    const url = location.href, queryId = extractQueryIdFromUrl(url);
    if (!queryId || !validUrl(url))
      throw Error("Open a DeepWiki /search/ session first.");
    let snapshot, pending, method;
    try {
      const r = buildCapturePayloadFromDeepWikiSession(await readPublicSession(queryId), url, "deepwiki");
      snapshot = r.snapshot;
      pending = r.pending;
      method = "api";
    } catch (error) {
      snapshot = parseDeepWikiDomSnapshot(document, url);
      if (!snapshot)
        throw error;
      pending = true;
      method = "dom";
    }
    if (location.href !== url)
      throw Error("Page changed during capture.");
    if (!snapshot.messages.length)
      throw Error("No session messages.");
    const id = "deepwiki:" + queryId;
    const old = get(id);
    const existing = old?.type === "session" ? old : null;
    if (method === "dom" && existing && !existing.pending) {
      return { ...summary(existing), method: "stored-api", preservedRich: true };
    }
    const conversation = buildConversationFromSnapshot(snapshot, existing?.conversation);
    const messages = snapshot.messages.filter((m) => text(m.content).trim()).map((m) => ({ ...m, id: conversation.id + ":msg:" + stableHash(conversation.id + ":" + m.order), conversationId: conversation.id, contentHash: stableHash(m.content), createdAt: now(), updatedAt: now(), schemaVersion: 4 }));
    const entry = { type: "session", conversation, messages, pending };
    put(conversation.id, entry);
    return { ...summary(entry), method };
  }
  function download(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename.replace(/[\\/\x00-\x1f]/g, "_");
    a.style.display = "none";
    document.documentElement.append(a);
    try {
      a.click();
    } finally {
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
    return { filename: a.download, bytes: blob.size, downloadRequested: true, downloadVerified: false };
  }
  function exportEntry(e, raw = false) {
    if (e.type === "wiki") {
      const rendered = exportWikiMarkdown(e.page);
      return raw ? { ...rendered, markdown: e.page.markdown } : rendered;
    }
    return exportSessionMarkdown(e.conversation, e.messages);
  }
  function rememberExport(info) {
    mustStore();
    GM_setValue(PREFIX + "lastExport", { ...info, requestedAt: now() });
    return info;
  }
  function exportSaved(id, raw = false) {
    const e = get(id);
    if (!e)
      throw Error("Saved record not found");
    const r = exportEntry(e, raw);
    return rememberExport({ ...download(r.filename, r.markdown, "text/markdown;charset=utf-8"), id, verification: e.type === "wiki" ? e.verification : undefined });
  }
  function backup() {
    const rows = entries();
    const data = { version: 2, exportedAt: now(), conversations: rows.filter((e) => e.type === "session").map((e) => e.conversation), messages: rows.filter((e) => e.type === "session").flatMap((e) => e.messages), pages: rows.filter((e) => e.type === "wiki").map((e) => e.page) };
    return { ...data, webmcp: { version: 1, settings: getSettings() } };
  }
  function importBackup(b, overwrite = false) {
    if (!asObject(b) || !Array.isArray(b.conversations) || !Array.isArray(b.messages) || b.pages !== undefined && !Array.isArray(b.pages))
      throw Error("Invalid Wikeep backup schema.");
    if (new TextEncoder().encode(json(b)).length > MAX_BACKUP_BYTES)
      throw Error("Backup exceeds 20 MiB.");
    const conversations = new Map, pages = new Map, messages = new Map;
    for (const c of b.conversations) {
      if (!asObject(c) || !text(c.id).startsWith("deepwiki:") || !validUrl(c.sourceUrl) || c.source !== "deepwiki" || typeof c.question !== "string" || conversations.has(c.id))
        throw Error("Invalid or non-DeepWiki conversation");
      conversations.set(c.id, c);
    }
    for (const m of b.messages) {
      if (!asObject(m) || !conversations.has(m.conversationId) || !text(m.id) || typeof m.content !== "string" || !Number.isInteger(m.order) || !["user", "assistant", "system", "unknown"].includes(m.role))
        throw Error("Invalid message");
      const a = messages.get(m.conversationId) || [];
      a.push(m);
      messages.set(m.conversationId, a);
    }
    for (const p of b.pages || []) {
      if (!asObject(p) || !text(p.id).startsWith("wiki:") || p.source !== "deepwiki-wiki" || !validUrl(p.url) || typeof p.markdown !== "string" || pages.has(p.id))
        throw Error("Invalid or non-DeepWiki wiki page");
      pages.set(p.id, p);
    }
    let created = 0, skipped = 0;
    for (const [id, c] of conversations) {
      if (get(id) && !overwrite) {
        skipped++;
        continue;
      }
      put(id, { type: "session", conversation: c, messages: (messages.get(id) || []).sort((a, b2) => a.order - b2.order), pending: false });
      created++;
    }
    for (const [id, page] of pages) {
      if (get(id) && !overwrite) {
        skipped++;
        continue;
      }
      put(id, { type: "wiki", page });
      created++;
    }
    return { imported: created, skipped, conversationCount: conversations.size, pageCount: pages.size, messageCount: b.messages.length };
  }
  var props = (properties = {}, required = []) => ({ type: "object", properties, required, additionalProperties: false });
  var str = { type: "string", minLength: 1 };
  var bool = { type: "boolean" };
  var idSchema = props({ id: str }, ["id"]);
  var repoSchema = props({ repository: { type: "string", description: "Optional current or explicit owner/repo on DeepWiki." } });
  function targetRepo(repository) {
    if (!repository)
      return location.href;
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository))
      throw Error("Use owner/repo.");
    return ORIGIN + "/" + repository;
  }
  var ro = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, untrustedContentHint: true };
  var action = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, untrustedContentHint: true };
  var specs = [];
  function tool(name, description, inputSchema, readOnly, execute) {
    specs.push({ name, description, inputSchema, annotations: readOnly ? ro : action, execute: async (args = {}) => json(await execute(args)) });
  }
  tool("deepwiki_get_full_wiki", "Read and verify all sections of the repository wiki as original Markdown in one operation. Returns full Markdown unless includeMarkdown=false.", props({ repository: { type: "string" }, includeMarkdown: bool }), true, async ({ repository, includeMarkdown = true }) => {
    const r = await captureFull(targetRepo(repository));
    return { repository: r.snapshot.owner + "/" + r.snapshot.repo, indexedCommit: r.snapshot.indexedCommit, verification: r.verification, ...includeMarkdown ? { markdown: r.snapshot.markdown } : {} };
  });
  tool("deepwiki_save_full_wiki", "Save all repository wiki sections to the Violentmonkey Wikeep library in one call, preserving original Markdown.", repoSchema, false, async ({ repository }) => {
    const r = await captureFull(targetRepo(repository));
    const saved = upsertWiki(r.snapshot, r.verification);
    return { ...summary(saved.entry), created: saved.created, changed: saved.changed };
  });
  tool("deepwiki_export_markdown", "Capture the full repository wiki and save a Markdown download in one call, also save to the private userscript library. No page-by-page traversal.", props({ repository: { type: "string" }, raw: bool, scope: { type: "string", enum: ["full", "page"] } }), false, async ({ repository, scope = "full", raw = false }) => {
    if (scope === "page" && repository)
      throw Error("For a single page open that page first.");
    const r = scope === "page" ? { snapshot: await capturePage(), verification: undefined } : await captureFull(targetRepo(repository));
    const saved = upsertWiki(r.snapshot, r.verification);
    const e = saved.entry;
    const x = exportEntry(e, raw);
    return rememberExport({ ...download(x.filename, x.markdown, "text/markdown;charset=utf-8"), id: e.type === "wiki" ? e.page.id : undefined, verification: r.verification, indexedCommit: r.snapshot.indexedCommit });
  });
  tool("deepwiki_save_wiki_page", "Save the current wiki section using original RSC Markdown where available.", props(), false, async () => summary(upsertWiki(await capturePage()).entry));
  tool("deepwiki_save_session", "Save the current DeepWiki public search conversation and visible messages; use public API with DOM fallback.", props(), false, () => captureSession());
  tool("deepwiki_list_saved", "Search saved DeepWiki wiki pages and conversations by title, repository, URL and full text. Returns metadata only.", props({ query: { type: "string" }, type: { type: "string", enum: ["all", "wiki", "session"] }, limit: { type: "integer", minimum: 1, maximum: 200 } }), true, ({ query = "", type = "all", limit = 50 }) => {
    const q = query.trim().toLowerCase();
    const found = entries().filter((e) => (type === "all" || e.type === type) && (!q || json(e).toLowerCase().includes(q))).map(summary).sort((a, b) => b.updatedAt - a.updatedAt);
    return { total: found.length, items: found.slice(0, limit) };
  });
  tool("deepwiki_get_saved", "Read one saved wiki or conversation by ID. Include content only when requested.", props({ id: str, includeContent: bool }, ["id"]), true, ({ id, includeContent = false }) => {
    const e = get(id);
    if (!e)
      throw Error("Saved record not found.");
    return includeContent ? e : summary(e);
  });
  tool("deepwiki_export_saved", "Download source-specific Markdown for a saved wiki page or session.", props({ id: str, raw: bool }, ["id"]), false, ({ id, raw = false }) => exportSaved(id, raw));
  tool("deepwiki_refresh_saved", "Refresh a saved wiki; for a session, open its source first. Rich Markdown is not overwritten by a lossy DOM fallback.", idSchema, false, async ({ id }) => {
    const e = get(id);
    if (!e)
      throw Error("Record not found");
    if (e.type === "session") {
      if (extractQueryIdFromUrl(location.href) !== e.conversation.sourceSessionId)
        throw Error("Open the saved session URL first: " + e.conversation.sourceUrl);
      return captureSession();
    }
    const r = e.page.kind === "full-wiki" ? await captureFull(e.page.url) : { snapshot: await capturePage(e.page.url), verification: undefined };
    return summary(upsertWiki(r.snapshot, r.verification).entry);
  });
  tool("deepwiki_get_export_status", "Get metadata of the last requested Markdown download. Browser completion is not inferred.", props(), true, () => {
    mustStore();
    return GM_getValue(PREFIX + "lastExport", null);
  });
  tool("deepwiki_export_backup", "Download a Wikeep-compatible JSON backup of this userscript's DeepWiki library; optional includeData returns contents.", props({ includeData: bool }), false, ({ includeData = false }) => {
    const b = backup();
    return { ...download("wikeep-deepwiki-backup-" + new Date().toISOString().slice(0, 10) + ".json", json(b), "application/json;charset=utf-8"), counts: { pages: b.pages.length, conversations: b.conversations.length, messages: b.messages.length }, ...includeData ? { backup: b } : {} };
  });
  tool("deepwiki_import_backup", "Import an explicit Wikeep JSON backup of DeepWiki records. Defaults to skip existing IDs.", props({ backup: { type: "object" }, overwrite: bool }, ["backup"]), false, ({ backup: b, overwrite = false }) => importBackup(b, overwrite));
  tool("deepwiki_delete_saved", "Delete exactly one saved userscript-library record. Confirm the exact ID before invoking.", props({ id: str, confirmId: str }, ["id", "confirmId"]), false, ({ id, confirmId }) => {
    if (id !== confirmId)
      throw Error("confirmId must match id");
    if (!get(id))
      throw Error("Not found");
    GM_deleteValue(key(id));
    return { deleted: id };
  });
  tool("deepwiki_clear_library", "Clear only this userscript's saved DeepWiki records, not Wikeep extension storage. Requires explicit confirmation phrase.", props({ confirmation: str }, ["confirmation"]), false, ({ confirmation }) => {
    if (confirmation !== "CLEAR DEEPWIKI WEBMCP LIBRARY")
      throw Error("Confirmation phrase does not match");
    mustStore();
    const keys = GM_listValues().filter((k) => k.startsWith(PREFIX + "entry:"));
    for (const k of keys)
      GM_deleteValue(k);
    return { deleted: keys.length };
  });
  tool("deepwiki_get_settings", "Read this userscript's local capture and refresh settings.", props(), true, () => getSettings());
  tool("deepwiki_update_settings", "Explicitly enable or disable automatic capture of current DeepWiki sessions and refresh of saved wiki sections. Disabled initially for privacy.", props({ autoCaptureEnabled: bool, autoRefreshWikiPages: bool }), false, (x) => updateSettings(x));
  tool("deepwiki_get_capture_status", "Read current repository/session and whether an item is saved; reports last automatic capture result.", props(), true, () => {
    const p = parseWikiUrl(location.href);
    const q = extractQueryIdFromUrl(location.href);
    const id = q ? "deepwiki:" + q : p ? "wiki:" + p.owner + "/" + p.repo + (p.sectionPath ? "/" + p.sectionPath : "") : null;
    const current = id ? get(id) : null;
    const full = p ? get("wiki:" + p.owner + "/" + p.repo + "/__full-wiki") : null;
    return { url: location.href, current: current ? summary(current) : null, full: full ? summary(full) : null, settings: getSettings(), lastAuto };
  });
  var lastAuto = null;
  var autoBusy = false;
  async function automaticTick() {
    if (!storeAvailable() || autoBusy || document.visibilityState === "hidden")
      return;
    const settings = getSettings();
    const query = extractQueryIdFromUrl(location.href);
    const parts = parseWikiUrl(location.href);
    if (!settings.autoCaptureEnabled && !settings.autoRefreshWikiPages)
      return;
    autoBusy = true;
    try {
      if (query && settings.autoCaptureEnabled) {
        const old = get("deepwiki:" + query);
        if (!old || old.type === "session" && (old.pending || now() - old.conversation.updatedAt > 60000))
          lastAuto = await captureSession();
      } else if (parts && settings.autoRefreshWikiPages) {
        const id = "wiki:" + parts.owner + "/" + parts.repo + (parts.sectionPath ? "/" + parts.sectionPath : "");
        const old = get(id);
        if (old?.type === "wiki" && now() - old.page.lastCheckedAt > 60000) {
          lastAuto = summary(upsertWiki(await capturePage()).entry);
        }
      }
    } catch (e) {
      lastAuto = { error: String(e), at: now() };
    } finally {
      autoBusy = false;
    }
  }
  async function registerWikeepTools() {
    if (location.origin !== ORIGIN || window.top !== window)
      return;
    if (window.__deepwikiWikeepPortVersion)
      return;
    let mc = document.modelContext;
    for (let i = 0;!mc && i < 100; i++) {
      await sleep(100);
      mc = document.modelContext;
    }
    if (!mc)
      throw Error("document.modelContext unavailable");
    window.__deepwikiWikeepPortVersion = VERSION;
    const installed = [];
    for (const spec of specs) {
      await mc.registerTool(spec);
      installed.push(spec.name);
    }
    document.documentElement?.setAttribute("data-deepwiki-wikeep-tools", String(installed.length));
    console.info("[DeepWiki Wikeep WebMCP]", VERSION, installed.length + " new tools");
    if (storeAvailable())
      setInterval(() => {
        automaticTick();
      }, 5000);
  }

  // entry.ts
  registerWikeepTools().catch((e) => console.warn("[DeepWiki Wikeep WebMCP]", e));
})();
