'use strict';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

const STORAGE_KEYS = {
  texts: 'istudy.texts.v1',
  active: 'istudy.activeText.v1',
  dictionary: 'istudy.dictionary.v1',
  sentenceCache: 'istudy.sentenceTranslations.v1',
  results: 'istudy.results.v1',
  sessions: 'istudy.sessions.v1',
  analyses: 'istudy.analyses.v1'
};

const MODE_META = {
  meaning: {
    title: '词义选择',
    subtitle: '顺序 · 20 选 1',
    eyebrow: 'WORD MEANING',
    icon: 'book',
    description: '按照单词在原文中出现的顺序，从 20 个含义中选出最准确的一项。',
    countLabel: '个已核验单词'
  },
  spelling: {
    title: '拼写辨析',
    subtitle: '随机 · 不放回',
    eyebrow: 'SPELLING RADAR',
    icon: 'shuffle',
    description: '随机抽取一个词义且不重复出题，在 20 个拼写相近的单词中找出正确拼写。',
    countLabel: '个已核验单词'
  },
  sentence: {
    title: '句子翻译',
    subtitle: '顺序 · 自评',
    eyebrow: 'SENTENCE TRANSLATION',
    icon: 'languages',
    description: '沿着原文顺序逐句翻译，对照参考译文检查表达，并完成一次诚实的自评。',
    countLabel: '个句子'
  }
};

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
const DICTIONARY_ENDPOINT = 'https://api.dictionaryapi.dev/api/v2/entries/en/';
const YOUDAO_ENDPOINT = 'https://dict.youdao.com/suggest';
const ICIBA_ENDPOINT = 'https://dict.iciba.com/dictionary/word/suggestion';
const MYMEMORY_ENDPOINT = 'https://api.mymemory.translated.net/get';
const MAMMOTH_SRC = 'https://unpkg.com/mammoth@1.8.0/mammoth.browser.min.js';
const PDFJS_SRC = 'https://unpkg.com/pdfjs-dist@4.8.69/build/pdf.min.mjs';
const PDFJS_WORKER_SRC = 'https://unpkg.com/pdfjs-dist@4.8.69/build/pdf.worker.min.mjs';
const LOOKUP_CONCURRENCY = 5;
const DICTIONARY_CONCURRENCY = 2;
const GLOSS_CONCURRENCY = 3;
const DICTIONARY_START_GAP = 180;
const AUTHORITATIVE_LOOKUP_SOURCES = ['youdao', 'iciba', 'freeDictionary'];
const LOOKUP_SOURCE_META = {
  youdao: {
    label: 'Youdao',
    kind: '中文词典',
    url: word => `https://dict.youdao.com/result?word=${encodeURIComponent(word)}&lang=en`
  },
  iciba: {
    label: '金山词霸',
    kind: '中文词典',
    url: word => `https://www.iciba.com/word?w=${encodeURIComponent(word)}`
  },
  freeDictionary: {
    label: 'Free Dictionary',
    kind: '英文词典',
    url: word => `https://en.wiktionary.org/wiki/${encodeURIComponent(word)}`
  },
  mymemory: {
    label: 'MyMemory',
    kind: '机器翻译参考',
    url: word => `https://mymemory.translated.net/en/English/Chinese%20(Simplified)/${encodeURIComponent(word)}`
  }
};

const EXTERNAL_LOOKUP_SITES = [
  {
    label: 'Google',
    mark: 'G',
    url: word => `https://www.google.com/search?q=${encodeURIComponent(`define ${word} meaning`)}`
  },
  {
    label: 'Oxford',
    mark: 'O',
    url: word => `https://www.oxfordlearnersdictionaries.com/definition/english/${encodeURIComponent(word)}`
  },
  {
    label: '微软 Bing',
    mark: 'B',
    url: word => `https://cn.bing.com/dict/search?q=${encodeURIComponent(word)}`
  },
  {
    label: 'Wikipedia',
    mark: 'W',
    url: word => `https://en.wikipedia.org/wiki/Special:Search?search=${encodeURIComponent(word)}&ns0=1`
  },
  {
    label: 'Wiktionary',
    mark: 'Wk',
    url: word => `https://en.wiktionary.org/wiki/${encodeURIComponent(word)}#English`
  }
];

const state = {
  texts: loadJSON(STORAGE_KEYS.texts, []),
  activeId: loadStoredValue(STORAGE_KEYS.active),
  dictionary: loadJSON(STORAGE_KEYS.dictionary, {}),
  sentenceTranslations: loadJSON(STORAGE_KEYS.sentenceCache, {}),
  results: loadJSON(STORAGE_KEYS.results, {}),
  analyses: new Map(),
  analysisSnapshots: loadJSON(STORAGE_KEYS.analyses, {}),
  sessions: loadJSON(STORAGE_KEYS.sessions, {}),
  activeSessionType: null,
  view: 'dashboard',
  analysisTab: 'words',
  readerFontSize: 19,
  readerTranslationsVisible: true,
  readerSelectedWord: null,
  importContext: null,
  importBusy: false,
  importFile: null,
  ui: {
    wordQuery: '',
    wordFilter: 'all',
    wordSort: 'order',
    wordLimit: 60,
    sentenceLimit: 40,
    openWords: new Set()
  }
};

const lookupRuntime = {
  queue: [],
  active: 0,
  activeDictionary: 0,
  activeGloss: 0,
  lastDictionaryStartedAt: 0,
  pumpTimer: null,
  keys: new Set(),
  sequence: 0
};

const runtime = {
  lookupRefreshTimer: null,
  dictionarySaveTimer: null,
  sessionSaveTimer: null,
  analysisSaveTimer: null,
  readerTranslationObserver: null,
  readerTranslationQueue: [],
  readerTranslationActive: 0,
  readerTranslationInFlight: new Set(),
  readerTranslationTextByKey: new Map(),
  readerStructures: new Map(),
  sentenceTranslationInFlight: new Map(),
  storageWarningShown: false,
  pdfModule: null,
  scriptLoads: new Map(),
  feedbackScrollPending: false,
  dictionaryRenderedTextIds: new Set(),
  dictionaryDetailsRenderedTextIds: new Set(),
  autoRecoveryTimers: new Set(),
  readerPanelSignature: '',
  suppressPersistence: false
};

if (!Array.isArray(state.texts)) {
  state.texts = [];
}

if (!state.dictionary || typeof state.dictionary !== 'object' || Array.isArray(state.dictionary)) {
  state.dictionary = {};
}

if (!state.sentenceTranslations || typeof state.sentenceTranslations !== 'object' || Array.isArray(state.sentenceTranslations)) {
  state.sentenceTranslations = {};
}

if (!state.results || typeof state.results !== 'object' || Array.isArray(state.results)) {
  state.results = {};
}

if (!state.sessions || typeof state.sessions !== 'object' || Array.isArray(state.sessions)) {
  state.sessions = {};
}

if (!state.analysisSnapshots || typeof state.analysisSnapshots !== 'object' || Array.isArray(state.analysisSnapshots)) {
  state.analysisSnapshots = {};
}



Object.keys(state.dictionary).forEach(word => {
  const entry = state.dictionary[word];
  if (!entry || typeof entry !== 'object') {
    delete state.dictionary[word];
    return;
  }
  if (entry.status === 'checking') {
    delete entry.status;
  }
  if (entry.zhStatus === 'checking' || entry.zhStatus === 'skipped') {
    delete entry.zhStatus;
  }
  if (entry.dictStatus === 'checking') {
    delete entry.dictStatus;
  }
  if (!entry.sourceChecks || typeof entry.sourceChecks !== 'object' || Array.isArray(entry.sourceChecks)) {
    entry.sourceChecks = {};
  }
  Object.keys(entry.sourceChecks).forEach(source => {
    if (!['ok', 'missing', 'error'].includes(entry.sourceChecks[source])) {
      delete entry.sourceChecks[source];
    }
  });
  if (entry.status === 'ok') {
    if (!entry.sourceChecks.freeDictionary && (entry.meanings?.length || entry.dictStatus === 'ok')) {
      entry.sourceChecks.freeDictionary = 'ok';
    }
    if (!entry.sourceChecks.youdao && entry.zh && entry.zhSource === 'Youdao') {
      entry.sourceChecks.youdao = 'ok';
    }
    if (!entry.sourceChecks.iciba && entry.zh && entry.zhSource === 'Iciba') {
      entry.sourceChecks.iciba = 'ok';
    }
    if (!entry.sourceChecks.mymemory && entry.zh && entry.zhSource === 'MyMemory') {
      entry.sourceChecks.mymemory = 'ok';
    }
  }
  if ((entry.status === 'missing' || entry.status === 'error') && !Object.keys(entry.sourceChecks).length) {
    delete state.dictionary[word];
    return;
  }
  if (entry.sourceChecks.freeDictionary === 'ok' && !entry.dictStatus) {
    entry.dictStatus = 'ok';
  }
  if (entry.sourceChecks.youdao === 'ok' && !entry.zhSource) {
    entry.zhSource = 'Youdao';
  }
  if (entry.sourceChecks.iciba === 'ok' && !entry.zhSource) {
    entry.zhSource = 'Iciba';
  }
});

state.texts = state.texts.filter(text => text && typeof text.id === 'string' && typeof text.raw === 'string');
if (!state.texts.some(text => text.id === state.activeId)) {
  state.activeId = state.texts[0]?.id || null;
}

const validTextIds = new Set(state.texts.map(text => text.id));
Object.keys(state.analysisSnapshots).forEach(textId => {
  if (!validTextIds.has(textId)) {
    delete state.analysisSnapshots[textId];
  }
});

Object.keys(state.sessions).forEach(textId => {
  if (!validTextIds.has(textId)) {
    delete state.sessions[textId];
    return;
  }
  const bucket = state.sessions[textId];
  if (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)) {
    delete state.sessions[textId];
    return;
  }
  Object.keys(bucket).forEach(type => {
    const session = bucket[type];
    if (!MODE_META[type] || !session || session.completed || !Array.isArray(session.order) || !session.order.length) {
      delete bucket[type];
      return;
    }
    const index = Number(session.index);
    if (!Number.isInteger(index) || index < 0 || index >= session.order.length) {
      delete bucket[type];
      return;
    }
    session.type = type;
    session.textId = textId;
    session.index = index;
    session.answers = Array.isArray(session.answers) ? session.answers : [];
    session.draft = typeof session.draft === 'string' ? session.draft : '';
    if (session.currentQuestion && session.currentQuestion.key !== String(session.order[session.index])) {
      session.currentQuestion = null;
    }
    if (session.currentQuestion?.kind === 'sentence') {
      session.currentQuestion.loading = false;
      if (session.currentQuestion.revealed && !session.currentQuestion.reference && !session.currentQuestion.error) {
        session.currentQuestion.error = '参考译文加载中断，请重试。';
      }
    }
  });
  if (!Object.keys(bucket).length) {
    delete state.sessions[textId];
  }
});

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (error) {
    return fallback;
  }
}

function loadStoredValue(key) {
  try {
    return localStorage.getItem(key);
  } catch (error) {
    return null;
  }
}

function writeJSON(key, value) {
  if (runtime.suppressPersistence) {
    return false;
  }
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) {
    if (!runtime.storageWarningShown) {
      runtime.storageWarningShown = true;
      showToast('本地存储空间不足，新的学习记录可能无法保存。', { type: 'error' });
    }
    return false;
  }
}

function saveTexts() {
  const compact = state.texts.map(text => ({
    id: text.id,
    title: text.title,
    raw: text.raw,
    sourceLabel: text.sourceLabel,
    createdAt: text.createdAt,
    stats: text.stats
  }));
  writeJSON(STORAGE_KEYS.texts, compact);
}

function saveActiveText() {
  try {
    if (state.activeId) {
      localStorage.setItem(STORAGE_KEYS.active, state.activeId);
    } else {
      localStorage.removeItem(STORAGE_KEYS.active);
    }
  } catch (error) {
    return;
  }
}

function scheduleDictionarySave() {
  clearTimeout(runtime.dictionarySaveTimer);
  runtime.dictionarySaveTimer = setTimeout(() => {
    writeJSON(STORAGE_KEYS.dictionary, state.dictionary);
  }, 350);
}

function saveResults() {
  writeJSON(STORAGE_KEYS.results, state.results);
}

function saveSessions() {
  const compact = {};
  Object.keys(state.sessions).forEach(textId => {
    const bucket = state.sessions[textId];
    if (!bucket || typeof bucket !== 'object') {
      return;
    }
    const serializedBucket = {};
    Object.keys(bucket).forEach(type => {
      const session = bucket[type];
      if (!session || session.completed || !Array.isArray(session.order) || !session.order.length) {
        return;
      }
      serializedBucket[type] = {
        type,
        textId,
        order: session.order,
        index: session.index,
        answers: session.answers,
        currentQuestion: session.currentQuestion ? { ...session.currentQuestion, loading: false } : null,
        draft: session.draft || '',
        startedAt: session.startedAt,
        completed: false
      };
    });
    if (Object.keys(serializedBucket).length) {
      compact[textId] = serializedBucket;
    }
  });
  writeJSON(STORAGE_KEYS.sessions, compact);
}

function saveSentenceCache() {
  writeJSON(STORAGE_KEYS.sentenceCache, state.sentenceTranslations);
}

function hashText(value) {
  const text = String(value || '');
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function serializeAnalysisSnapshot(analysis) {
  if (!analysis) {
    return null;
  }
  return {
    rawHash: analysis.rawHash,
    sentences: analysis.sentences,
    words: analysis.words,
    collocations: analysis.collocations || [],
    collocationSignature: analysis.collocationSignature || '',
    stats: analysis.stats
  };
}

function hydrateAnalysisSnapshot(snapshot, raw) {
  if (!snapshot || snapshot.rawHash !== hashText(raw)) {
    return null;
  }
  if (!Array.isArray(snapshot.sentences) || !Array.isArray(snapshot.words) || !Array.isArray(snapshot.collocations)) {
    return null;
  }
  const words = snapshot.words
    .filter(wordEntry => wordEntry && typeof wordEntry.word === 'string')
    .map(wordEntry => ({
      ...wordEntry,
      sentenceIndices: Array.isArray(wordEntry.sentenceIndices) ? wordEntry.sentenceIndices : []
    }));
  const wordMap = new Map(words.map(wordEntry => [wordEntry.word, wordEntry]));
  return {
    sentences: snapshot.sentences,
    words,
    wordMap,
    collocations: snapshot.collocations,
    collocationSignature: snapshot.collocationSignature || '',
    stats: snapshot.stats || {
      words: snapshot.sentences.reduce((total, sentence) => total + (sentence.wordCount || 0), 0),
      uniqueWords: words.length,
      sentences: snapshot.sentences.length
    },
    rawHash: snapshot.rawHash
  };
}

function saveAnalyses() {
  const compact = {};
  state.texts.forEach(text => {
    const analysis = state.analyses.get(text.id);
    if (analysis) {
      compact[text.id] = serializeAnalysisSnapshot(analysis);
    } else if (state.analysisSnapshots[text.id]) {
      compact[text.id] = state.analysisSnapshots[text.id];
    }
  });
  state.analysisSnapshots = compact;
  writeJSON(STORAGE_KEYS.analyses, compact);
}

function scheduleAnalysisSave() {
  clearTimeout(runtime.analysisSaveTimer);
  runtime.analysisSaveTimer = setTimeout(saveAnalyses, 280);
}

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);
}

function escapeRegExp(value) {
  return String(value ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeSpaces(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function normalizeApostrophes(value) {
  return String(value ?? '').replace(/[’‘]/g, "'");
}

function encodeForAttribute(value) {
  return escapeHTML(value);
}

function icon(name, className = 'icon') {
  return `<svg class="${className}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
}

function spinnerIcon(className = 'icon spin-icon') {
  return `<svg class="${className}" aria-hidden="true"><use href="#i-loader"></use></svg>`;
}

function createId(prefix = 'text') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function shuffle(items) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[swapIndex]] = [copy[swapIndex], copy[index]];
  }
  return copy;
}

function sample(items, count) {
  return shuffle(items).slice(0, count);
}

function decodeEntities(value) {
  const textarea = document.createElement('textarea');
  textarea.innerHTML = String(value ?? '');
  return textarea.value;
}

function hasChinese(value) {
  return /[\u3400-\u9fff]/.test(String(value ?? ''));
}

function clamp(value, minimum, maximum) {
  return Math.min(Math.max(value, minimum), maximum);
}

function truncate(value, maxLength, suffix = '…') {
  const text = String(value ?? '').trim();
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, Math.max(0, maxLength - suffix.length)).trim()}${suffix}`;
}

function nl2br(value) {
  return escapeHTML(value).replace(/\n/g, '<br>');
}

function formatFullDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  }).format(date);
}

function formatRelativeDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const diff = Math.round((start - target) / 86400000);
  if (diff === 0) {
    return '今天';
  }
  if (diff === 1) {
    return '昨天';
  }
  if (diff > 1 && diff < 7) {
    return `${diff} 天前`;
  }
  return new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric' }).format(date);
}

function formatDateStamp() {
  const now = new Date();
  const weekdays = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  return {
    weekday: weekdays[now.getDay()],
    day: String(now.getDate()).padStart(2, '0'),
    month: months[now.getMonth()],
    year: now.getFullYear()
  };
}

function showToast(message, options = {}) {
  const stack = $('#toast-stack');
  if (!stack) {
    return;
  }
  const type = options.type === 'error' ? 'error' : 'success';
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.innerHTML = `
    <span class="toast-icon">${icon(type === 'error' ? 'alert' : 'check')}</span>
    <div class="toast-content">
      ${options.title ? `<strong>${escapeHTML(options.title)}</strong>` : ''}
      <span>${escapeHTML(message)}</span>
    </div>
  `;
  stack.appendChild(toast);
  const remove = () => {
    toast.classList.add('is-leaving');
    setTimeout(() => toast.remove(), 220);
  };
  const timer = setTimeout(remove, options.duration || 3600);
  toast.addEventListener('click', () => {
    clearTimeout(timer);
    remove();
  });
}

function countEnglishWords(text) {
  const matches = String(text ?? '').match(/[A-Za-z]+(?:['’][A-Za-z]+)*(?:-[A-Za-z]+)*/g);
  return matches ? matches.length : 0;
}

function speakText(text, rate = 0.92) {
  if (!('speechSynthesis' in window) || !text) {
    showToast('当前浏览器不支持语音朗读。', { type: 'error' });
    return;
  }
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'en-US';
  utterance.rate = rate;
  const voices = window.speechSynthesis.getVoices();
  const preferred = voices.find(voice => /en[-_]US/i.test(voice.lang)) || voices.find(voice => /^en/i.test(voice.lang));
  if (preferred) {
    utterance.voice = preferred;
  }
  window.speechSynthesis.speak(utterance);
}

function stopSpeech() {
  if ('speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

function playWord(word) {
  const entry = state.dictionary[word];
  if (entry?.audio) {
    const audio = new Audio(entry.audio);
    audio.play().catch(() => speakText(word));
    return;
  }
  speakText(word);
}

function fetchWithTimeout(url, options = {}, timeout = 13000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  return fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(timer));
}

function sleep(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

function getActiveText() {
  return state.texts.find(text => text.id === state.activeId) || null;
}

function getActiveAnalysis() {
  return getTextAnalysis(getActiveText());
}

function getTextAnalysis(text) {
  if (!text) {
    return null;
  }
  if (state.analyses.has(text.id)) {
    return state.analyses.get(text.id);
  }
  let analysis = hydrateAnalysisSnapshot(state.analysisSnapshots[text.id], text.raw);
  if (!analysis) {
    analysis = analyzeText(text.raw);
    analysis.rawHash = hashText(text.raw);
    analysis.textId = text.id;
    state.analysisSnapshots[text.id] = serializeAnalysisSnapshot(analysis);
    scheduleAnalysisSave();
  } else {
    analysis.textId = text.id;
  }
  state.analyses.set(text.id, analysis);
  return analysis;
}

function getSessionsForText(textId = state.activeId) {
  if (!textId) {
    return {};
  }
  if (!state.sessions[textId]) {
    state.sessions[textId] = {};
  }
  return state.sessions[textId];
}

function getSession(type, textId = state.activeId) {
  return getSessionsForText(textId)[type] || null;
}

function getActiveSession() {
  if (!state.activeSessionType) {
    return null;
  }
  return getSession(state.activeSessionType);
}

function getResult(type, textId = state.activeId) {
  return state.results?.[textId]?.[type] || null;
}

function setActiveText(id) {
  state.ui.wordQuery = '';
  state.ui.wordFilter = 'all';
  state.ui.wordSort = 'order';
  state.ui.wordLimit = 60;
  state.ui.sentenceLimit = 40;
  state.ui.openWords = new Set();
  state.activeId = id;
  state.activeSessionType = null;
  state.analysisTab = 'words';
  state.readerSelectedWord = null;
  saveActiveText();
}

function tokenizeText(text) {
  const matches = String(text ?? '').match(/[A-Za-z]+(?:['’][A-Za-z]+)*(?:-[A-Za-z]+)*/g) || [];
  return matches.map(token => {
    const normalized = normalizeApostrophes(token);
    return {
      display: normalized,
      key: normalized.toLowerCase()
    };
  });
}

function splitIntoSentences(text) {
  const normalized = normalizeSpaces(text);
  if (!normalized) {
    return [];
  }
  let segments = [];
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    try {
      const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' });
      segments = Array.from(segmenter.segment(normalized), part => part.segment);
    } catch (error) {
      segments = [];
    }
  }
  if (!segments.length) {
    segments = normalized.match(/[^.!?]+(?:[.!?]+["'”’)]*|$)/g) || [normalized];
  }
  return segments
    .map(segment => normalizeSpaces(segment))
    .filter(segment => segment && /[A-Za-z]/.test(segment) && tokenizeText(segment).length > 0);
}

const DETERMINER_WORDS = new Set((
  'a an the this that these those my your his her its our their some any no every each another either neither much many more most few several all both'
).split(' '));

const PREPOSITION_WORDS = new Set((
  'aboard about above across after against along amid among around as at before behind below beneath beside besides between beyond by despite down during except for from in inside into like near of off on onto opposite out outside over past per since through throughout till to toward towards under underneath unlike until up upon via with within without'
).split(' '));

const COLLOCATION_PATTERNS = {
  'verb-particle': { weight: 3.4, label: '短语动词' },
  'adj-noun': { weight: 3.2, label: '形容词 + 名词' },
  'noun-noun': { weight: 2.6, label: '名词组合' },
  'verb-noun': { weight: 3, label: '动宾搭配' },
  'verb-adv': { weight: 2.5, label: '动词 + 副词' },
  'adv-adj': { weight: 2.7, label: '副词 + 形容词' },
  'noun-prep-noun': { weight: 3.1, label: '名词短语' },
  'verb-prep-noun': { weight: 2.7, label: '动词短语' },
  'adj-noun-noun': { weight: 2.8, label: '名词短语' }
};

function normalizePartOfSpeech(value) {
  const text = String(value || '').toLowerCase().trim();
  if (text === 'noun' || text === 'n.' || text === 'n') {
    return 'noun';
  }
  if (text === 'verb' || text === 'v.' || text === 'v' || text === 'vt.' || text === 'vi.') {
    return 'verb';
  }
  if (text === 'adjective' || text === 'adj.' || text === 'adj') {
    return 'adj';
  }
  if (text === 'adverb' || text === 'adv.' || text === 'adv') {
    return 'adv';
  }
  if (text === 'preposition' || text === 'prep.' || text === 'prep') {
    return 'prep';
  }
  if (text === 'determiner' || text === 'det.' || text === 'det' || text === 'article' || text === 'art.') {
    return 'det';
  }
  if (text === 'pronoun' || text === 'pron.') {
    return 'pron';
  }
  if (text === 'conjunction' || text === 'conj.') {
    return 'conj';
  }
  if (text === 'numeral' || text === 'num.' || text === 'number') {
    return 'num';
  }
  if (text === 'interjection' || text === 'int.') {
    return 'int';
  }
  return '';
}

function getWordPartOfSpeech(word) {
  if (PREPOSITION_WORDS.has(word)) {
    return 'prep';
  }
  if (DETERMINER_WORDS.has(word)) {
    return 'det';
  }
  if (STOPWORDS.has(word)) {
    return 'function';
  }
  const entry = state.dictionary[word];
  if (entry?.meanings?.length) {
    const fromDictionary = normalizePartOfSpeech(entry.meanings[0].pos);
    if (fromDictionary) {
      return fromDictionary;
    }
  }
  if (entry?.zh) {
    const match = String(entry.zh).match(/^\s*(n|vt|vi|v|adj|adv|prep|conj|pron|art|det|int|num|aux)\./i);
    if (match) {
      const fromGloss = normalizePartOfSpeech(`${match[1]}.`);
      if (fromGloss) {
        return fromGloss;
      }
    }
  }
  if (/(?:tion|sion|ment|ness|ity|ance|ence|ship|ism|ist|age|ure)$/.test(word)) {
    return 'noun';
  }
  if (/(?:ous|ful|less|able|ible|ive|al|ic|ary|ant|ent|ish)$/.test(word)) {
    return 'adj';
  }
  if (/(?:ing|ed)$/.test(word)) {
    return 'verb';
  }
  if (/ly$/.test(word)) {
    return 'adv';
  }
  return '';
}

function detectCollocationPattern(tokens) {
  const parts = tokens.map(token => getWordPartOfSpeech(token));
  if (tokens.length === 2) {
    if (parts[0] === 'verb' && PHRASAL_PARTICLES.has(tokens[1])) {
      return 'verb-particle';
    }
    if (parts[0] === 'adj' && parts[1] === 'noun') {
      return 'adj-noun';
    }
    if (parts[0] === 'noun' && parts[1] === 'noun') {
      return 'noun-noun';
    }
    if (parts[0] === 'verb' && parts[1] === 'noun') {
      return 'verb-noun';
    }
    if (parts[0] === 'verb' && parts[1] === 'adv') {
      return 'verb-adv';
    }
    if (parts[0] === 'adv' && parts[1] === 'adj') {
      return 'adv-adj';
    }
    return '';
  }
  if (parts[0] === 'noun' && parts[1] === 'prep' && parts[2] === 'noun') {
    return 'noun-prep-noun';
  }
  if (parts[0] === 'verb' && parts[1] === 'prep' && parts[2] === 'noun') {
    return 'verb-prep-noun';
  }
  if (parts[0] === 'adj' && parts[1] === 'noun' && parts[2] === 'noun') {
    return 'adj-noun-noun';
  }
  return '';
}

function extractCollocations(sentences) {
  const candidates = new Map();

  sentences.forEach((sentence, sentenceIndex) => {
    const tokens = sentence.tokens;
    for (let size = 2; size <= 3; size += 1) {
      for (let start = 0; start <= tokens.length - size; start += 1) {
        const slice = tokens.slice(start, start + size);
        if (slice.some(token => !/^[a-z]+(?:'[a-z]+)?(?:-[a-z]+)?$/.test(token))) {
          continue;
        }
        const pattern = detectCollocationPattern(slice);
        if (!pattern) {
          continue;
        }
        const phrase = slice.join(' ');
        if (!candidates.has(phrase)) {
          candidates.set(phrase, {
            phrase,
            tokens: slice,
            pattern,
            count: 0,
            sentenceIndices: new Set(),
            firstSentenceIndex: sentenceIndex,
            firstTokenIndex: start
          });
        }
        const entry = candidates.get(phrase);
        entry.count += 1;
        entry.sentenceIndices.add(sentenceIndex);
      }
    }
  });

  const ranked = Array.from(candidates.values()).map(entry => {
    const patternInfo = COLLOCATION_PATTERNS[entry.pattern];
    return {
      ...entry,
      isPhrasal: entry.pattern === 'verb-particle',
      patternLabel: patternInfo.label,
      score: entry.count * 2.2 + patternInfo.weight + (entry.count > 1 ? 1.2 : 0)
    };
  });

  ranked.sort((left, right) => {
    if (right.score !== left.score) {
      return right.score - left.score;
    }
    if (left.firstSentenceIndex !== right.firstSentenceIndex) {
      return left.firstSentenceIndex - right.firstSentenceIndex;
    }
    return left.firstTokenIndex - right.firstTokenIndex;
  });

  const selected = [];
  for (const candidate of ranked) {
    if (selected.some(item => item.phrase.includes(candidate.phrase) || candidate.phrase.includes(item.phrase))) {
      continue;
    }
    selected.push(candidate);
    if (selected.length >= 30) {
      break;
    }
  }

  return selected.map(item => ({
    phrase: item.phrase,
    count: item.count,
    sentenceIndices: Array.from(item.sentenceIndices),
    firstSentenceIndex: item.firstSentenceIndex,
    firstTokenIndex: item.firstTokenIndex,
    length: item.tokens.length,
    isPhrasal: item.isPhrasal,
    patternLabel: item.patternLabel
  }));
}

function getCollocations(analysis) {
  const signature = analysis.words.map(wordEntry => getWordPartOfSpeech(wordEntry.word)).join('');
  if (analysis.collocationSignature !== signature) {
    analysis.collocationSignature = signature;
    analysis.collocations = extractCollocations(analysis.sentences);
    if (analysis.textId) {
      state.analysisSnapshots[analysis.textId] = serializeAnalysisSnapshot(analysis);
      scheduleAnalysisSave();
    }
  }
  return analysis.collocations;
}

function analyzeText(raw) {
  const sentences = splitIntoSentences(raw).map((text, index) => {
    const tokenData = tokenizeText(text);
    return {
      index,
      text,
      tokens: tokenData.map(token => token.key),
      wordCount: tokenData.length
    };
  });

  const wordMap = new Map();
  sentences.forEach(sentence => {
    const seen = new Set();
    sentence.tokens.forEach(token => {
      if (!wordMap.has(token)) {
        wordMap.set(token, {
          word: token,
          display: token === 'i' ? 'I' : token,
          frequency: 0,
          sentenceIndices: new Set(),
          firstSentenceIndex: sentence.index
        });
      }
      const entry = wordMap.get(token);
      entry.frequency += 1;
      if (!seen.has(token)) {
        entry.sentenceIndices.add(sentence.index);
        seen.add(token);
      }
    });
  });

  const words = Array.from(wordMap.values()).map(entry => ({
    ...entry,
    sentenceIndices: Array.from(entry.sentenceIndices)
  }));

  return {
    sentences,
    words,
    wordMap,
    collocations: extractCollocations(sentences),
    stats: {
      words: sentences.reduce((total, sentence) => total + sentence.wordCount, 0),
      uniqueWords: words.length,
      sentences: sentences.length
    },
    rawHash: hashText(raw)
  };
}

function getPosAbbreviation(pos) {
  const map = {
    noun: 'n.',
    verb: 'v.',
    adjective: 'adj.',
    adverb: 'adv.',
    pronoun: 'pron.',
    preposition: 'prep.',
    conjunction: 'conj.',
    interjection: 'int.',
    determiner: 'det.',
    article: 'art.',
    numeral: 'num.',
    auxiliary: 'aux.'
  };
  return map[String(pos || '').toLowerCase()] || String(pos || '').slice(0, 5);
}

function getPrimaryDefinition(entry) {
  if (!entry || !Array.isArray(entry.meanings)) {
    return '';
  }
  for (const meaning of entry.meanings) {
    const definition = meaning.definitions?.find(item => item && item.definition)?.definition;
    if (definition) {
      return normalizeSpaces(definition);
    }
  }
  return '';
}

function getEnglishGloss(entry) {
  const definition = getPrimaryDefinition(entry);
  return definition ? truncate(definition, 155) : '';
}

function getChineseGloss(entry) {
  if (!entry || !entry.zh) {
    return '';
  }
  const text = normalizeSpaces(entry.zh);
  if (!text) {
    return '';
  }
  const parts = text.split(/[;；]/).map(part => part.trim()).filter(Boolean);
  return truncate(parts.slice(0, 2).join('；'), 82);
}

function getWordGloss(entry) {
  return getChineseGloss(entry) || getEnglishGloss(entry);
}

function getTestableWords(analysis) {
  return analysis.words.filter(wordEntry => {
    const dictionaryEntry = state.dictionary[wordEntry.word];
    return dictionaryEntry?.status === 'ok' && Boolean(getWordGloss(dictionaryEntry));
  });
}

function getDictionaryStats(analysis) {
  const stats = {
    total: analysis ? analysis.words.length : 0,
    verified: 0,
    missing: 0,
    errors: 0,
    pending: 0,
    settled: 0
  };
  if (!analysis) {
    return stats;
  }
  analysis.words.forEach(wordEntry => {
    const status = state.dictionary[wordEntry.word]?.status;
    if (status === 'ok') {
      stats.verified += 1;
      stats.settled += 1;
    } else if (status === 'missing') {
      stats.missing += 1;
      stats.settled += 1;
    } else if (status === 'error') {
      stats.errors += 1;
      stats.settled += 1;
    } else {
      stats.pending += 1;
    }
  });
  return stats;
}

function highlightWord(text, word) {
  const escaped = escapeHTML(text);
  if (!word) {
    return escaped;
  }
  const regex = new RegExp(`(${escapeRegExp(word)})`, 'gi');
  return escaped.replace(regex, '<mark>$1</mark>');
}

function highlightPhrase(text, phrase) {
  const escaped = escapeHTML(text);
  if (!phrase) {
    return escaped;
  }
  const regex = new RegExp(`(${escapeRegExp(phrase)})`, 'gi');
  return escaped.replace(regex, '<mark>$1</mark>');
}

function getWordContexts(analysis, wordEntry, limit = 2) {
  return wordEntry.sentenceIndices
    .slice(0, limit)
    .map(index => analysis.sentences[index])
    .filter(Boolean);
}

function getFirstContext(analysis, word) {
  const sentence = analysis.sentences.find(item => item.tokens.includes(word));
  return sentence?.text || '';
}

function similarityScore(left, right) {
  if (left === right) {
    return 1;
  }
  const a = String(left);
  const b = String(right);
  const longest = Math.max(a.length, b.length);
  if (!longest) {
    return 0;
  }
  const distance = levenshteinDistance(a, b);
  const editScore = 1 - distance / longest;
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (suffix < a.length && suffix < b.length && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) {
    suffix += 1;
  }
  const bigrams = new Map();
  for (let index = 0; index < a.length - 1; index += 1) {
    const gram = a.slice(index, index + 2);
    bigrams.set(gram, (bigrams.get(gram) || 0) + 1);
  }
  let overlap = 0;
  for (let index = 0; index < b.length - 1; index += 1) {
    const gram = b.slice(index, index + 2);
    const count = bigrams.get(gram) || 0;
    if (count > 0) {
      overlap += 1;
      bigrams.set(gram, count - 1);
    }
  }
  const bigramScore = a.length > 1 && b.length > 1 ? (2 * overlap) / (a.length + b.length - 2) : 0;
  return (
    editScore * 0.56 +
    bigramScore * 0.22 +
    (prefix / longest) * 0.08 +
    (suffix / longest) * 0.05 +
    (a[0] === b[0] ? 0.05 : 0) +
    (a.length === b.length ? 0.04 : 0)
  );
}

function levenshteinDistance(left, right) {
  const a = String(left);
  const b = String(right);
  if (!a.length) {
    return b.length;
  }
  if (!b.length) {
    return a.length;
  }
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  let current = new Array(b.length + 1);
  for (let row = 1; row <= a.length; row += 1) {
    current[0] = row;
    for (let col = 1; col <= b.length; col += 1) {
      const cost = a[row - 1] === b[col - 1] ? 0 : 1;
      current[col] = Math.min(
        previous[col] + 1,
        current[col - 1] + 1,
        previous[col - 1] + cost
      );
    }
    [previous, current] = [current, previous];
  }
  return previous[b.length];
}

function getSimilarWords(target, count = 19, extras = []) {
  const targetLower = String(target).toLowerCase();
  const seen = new Set([targetLower]);
  const pool = [];
  const allCandidates = [
    ...extras,
    ...COMMON_WORDS,
    ...FALLBACK_MEANINGS.map(item => item.word)
  ];
  allCandidates.forEach(candidate => {
    const normalized = String(candidate || '').toLowerCase();
    if (!/^[a-z]+(?:['-][a-z]+)*$/.test(normalized) || normalized === targetLower || seen.has(normalized)) {
      return;
    }
    seen.add(normalized);
    pool.push(normalized);
  });
  return pool
    .map(word => ({ word, score: similarityScore(targetLower, word) }))
    .sort((left, right) => {
      if (right.score !== left.score) {
        return right.score - left.score;
      }
      return left.word.localeCompare(right.word);
    })
    .slice(0, count)
    .map(item => item.word);
}

function getSourceCheck(entry, source) {
  if (!entry) {
    return '';
  }
  const checks = entry.sourceChecks || {};
  if (['ok', 'missing', 'error'].includes(checks[source])) {
    return checks[source];
  }
  if (source === 'youdao' && entry.zhSource === 'Youdao' && entry.zh) {
    return 'ok';
  }
  if (source === 'iciba' && entry.zhSource === 'Iciba' && entry.zh) {
    return 'ok';
  }
  if (source === 'mymemory' && entry.zhSource === 'MyMemory' && entry.zh) {
    return 'ok';
  }
  if (source === 'freeDictionary' && entry.dictStatus) {
    return entry.dictStatus;
  }
  return '';
}

function getVerifiedSourceKeys(entry) {
  if (!entry) {
    return [];
  }
  return AUTHORITATIVE_LOOKUP_SOURCES.filter(source => {
    if (getSourceCheck(entry, source) === 'ok') {
      return true;
    }
    if (source === 'freeDictionary' && entry.meanings?.length) {
      return true;
    }
    return false;
  });
}

function getMissingSourceKeys(entry) {
  if (!entry) {
    return [];
  }
  return AUTHORITATIVE_LOOKUP_SOURCES.filter(source => getSourceCheck(entry, source) === 'missing');
}

function getSourceStatusText(status) {
  if (status === 'ok') {
    return '已命中';
  }
  if (status === 'missing') {
    return '未找到';
  }
  if (status === 'error') {
    return '异常';
  }
  if (status === 'checking') {
    return '查询中';
  }
  return '未查询';
}

function getDictionaryStatusInfo(wordEntry) {
  const dictionaryEntry = state.dictionary[wordEntry.word];
  const status = dictionaryEntry?.status;
  if (status === 'ok') {
    return { key: 'ok', label: '已核验', icon: 'check' };
  }
  if (status === 'missing') {
    return { key: 'missing', label: '未收录', icon: 'alert' };
  }
  if (status === 'error') {
    return { key: 'error', label: '待确认', icon: 'refresh' };
  }
  return { key: 'pending', label: '核验中', icon: 'loader' };
}

function getDictionaryGlossDisplay(wordEntry) {
  const dictionaryEntry = state.dictionary[wordEntry.word];
  const status = dictionaryEntry?.status;
  if (status === 'ok') {
    return getWordGloss(dictionaryEntry) || '词典已收录，暂未提取到释义。';
  }
  if (status === 'missing') {
    const negatives = getMissingSourceKeys(dictionaryEntry).length;
    return negatives >= 2
      ? `已有 ${negatives} 个词典来源确认未收录，建议检查拼写。`
      : '词典来源均未找到该词，建议检查拼写。';
  }
  if (status === 'error') {
    return '查询源暂时异常，尚未完成二重确认，可展开换源复查。';
  }
  return '正在通过多个词典来源核验…';
}

function getZhSourceLabel(source) {
  return {
    Youdao: 'Youdao',
    Iciba: '金山词霸',
    MyMemory: 'MyMemory 机器翻译'
  }[source] || '词典';
}

function getDictionarySourceRows(entry, word = '') {
  if (!entry) {
    return [];
  }
  const rows = [];
  AUTHORITATIVE_LOOKUP_SOURCES.forEach(source => {
    let status = getSourceCheck(entry, source);
    if (!status) {
      if (source === 'freeDictionary' && entry.dictStatus === 'checking') {
        status = 'checking';
      } else if (source !== 'freeDictionary' && entry.zhStatus === 'checking' && !entry.sourceChecks?.[source]) {
        status = 'checking';
      }
    }
    if (!status) {
      return;
    }
    const meta = LOOKUP_SOURCE_META[source];
    rows.push({
      source,
      label: meta.label,
      kind: meta.kind,
      status,
      statusText: getSourceStatusText(status),
      url: meta.url(word || entry.word || '')
    });
  });
  if (entry.zhSource === 'MyMemory' || entry.sourceChecks?.mymemory) {
    const status = entry.sourceChecks?.mymemory || 'ok';
    rows.push({
      source: 'mymemory',
      label: LOOKUP_SOURCE_META.mymemory.label,
      kind: LOOKUP_SOURCE_META.mymemory.kind,
      status,
      statusText: getSourceStatusText(status),
      url: LOOKUP_SOURCE_META.mymemory.url(word || entry.word || '')
    });
  }
  return rows;
}

function getConfirmationText(entry) {
  if (!entry) {
    return '词典源尚未返回结果。';
  }
  const verifiedSources = getVerifiedSourceKeys(entry);
  const missingSources = getMissingSourceKeys(entry);
  if (entry.status === 'ok') {
    if (verifiedSources.length >= 2) {
      return `二重确认通过：${verifiedSources.length} 个权威来源一致认可该词。`;
    }
    const stillLooking = entry.dictStatus === 'checking' || entry.zhStatus === 'checking' || !entry.dictStatus;
    return stillLooking
      ? '已由一个权威来源确认，其他词典源正在补充。'
      : '已由一个权威来源核验；其余来源未命中或暂不可用。';
  }
  if (entry.status === 'missing') {
    return `二重确认未收录：${missingSources.length} 个权威来源均未找到该词。`;
  }
  if (entry.status === 'error') {
    return '尚未达到二重确认条件，系统会自动重试一次，也可手动换源复查。';
  }
  return '正在通过多个词典来源核验，必要时会自动进行二重确认。';
}

function renderExternalLookupLinks(word, uncertain = false) {
  return `
    <div class="external-lookup ${uncertain ? 'is-uncertain' : ''}">
      <div class="external-lookup-head">
        <span class="external-lookup-title">${icon('globe')}外部查证</span>
        <small>${uncertain ? '内置结果尚未完全确定，可直接联网继续核对。' : '需要更多用法与例句时，可继续查看。'}均在新标签页打开。</small>
      </div>
      <div class="external-lookup-links">
        ${EXTERNAL_LOOKUP_SITES.map(site => `
          <a class="external-lookup-link" href="${encodeForAttribute(site.url(word))}" target="_blank" rel="noopener noreferrer" title="在 ${encodeForAttribute(site.label)} 中查询 ${encodeForAttribute(word)}">
            <span class="external-lookup-mark">${escapeHTML(site.mark)}</span>
            <span>${escapeHTML(site.label)}</span>
            ${icon('external')}
          </a>
        `).join('')}
      </div>
    </div>
  `;
}

async function fetchDictionaryEntry(word) {
  const response = await fetchWithTimeout(`${DICTIONARY_ENDPOINT}${encodeURIComponent(word)}`, {}, 13000);
  if (response.status === 404) {
    return {
      status: 'missing',
      fetchedAt: Date.now()
    };
  }
  if (!response.ok) {
    const requestError = new Error(`Dictionary request failed with ${response.status}`);
    requestError.httpStatus = response.status;
    throw requestError;
  }
  const data = await response.json();
  if (!Array.isArray(data) || !data.length) {
    return {
      status: 'missing',
      fetchedAt: Date.now()
    };
  }
  const entry = data.find(item => String(item.word || '').toLowerCase() === word) || data[0];
  const phonetics = Array.isArray(entry.phonetics) ? entry.phonetics : [];
  const audio = phonetics.find(item => item.audio)?.audio || '';
  const phonetic = entry.phonetic || phonetics.find(item => item.text)?.text || '';
  const meanings = (entry.meanings || []).slice(0, 4).map(meaning => ({
    pos: getPosAbbreviation(meaning.partOfSpeech),
    definitions: (meaning.definitions || [])
      .filter(item => item && item.definition)
      .slice(0, 3)
      .map(item => ({
        definition: normalizeSpaces(item.definition),
        example: normalizeSpaces(item.example || '')
      })),
    synonyms: Array.from(new Set((meaning.synonyms || []).filter(Boolean))).slice(0, 8)
  })).filter(meaning => meaning.definitions.length);
  if (!meanings.length) {
    return {
      status: 'missing',
      fetchedAt: Date.now()
    };
  }
  return {
    status: 'ok',
    word: entry.word || word,
    phonetic,
    audio: audio && audio.startsWith('//') ? `https:${audio}` : audio,
    meanings,
    sourceUrl: entry.sourceUrls?.[0] || `https://en.wiktionary.org/wiki/${encodeURIComponent(word)}`,
    fetchedAt: Date.now()
  };
}

async function fetchDictionaryEntryWithRetry(word) {
  let lastError = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      return await fetchDictionaryEntry(word);
    } catch (error) {
      lastError = error;
      if (attempt < 2) {
        await sleep(700 + Math.random() * 500);
      }
    }
  }
  throw lastError;
}

function createLookupError(message, kind = 'error') {
  const error = new Error(message);
  error.lookupKind = kind;
  return error;
}

function fetchYoudaoGloss(word) {
  return new Promise((resolve, reject) => {
    const callbackName = `__istudy_youdao_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const script = document.createElement('script');
    let finished = false;
    const cleanup = () => {
      finished = true;
      clearTimeout(timer);
      script.remove();
      try {
        delete window[callbackName];
      } catch (error) {
        window[callbackName] = undefined;
      }
    };
    const timer = setTimeout(() => {
      if (!finished) {
        cleanup();
        reject(createLookupError('Youdao request timed out', 'error'));
      }
    }, 7000);
    window[callbackName] = data => {
      if (finished) {
        return;
      }
      const entries = data?.data?.entries;
      const exact = Array.isArray(entries)
        ? entries.find(item => String(item.entry || '').toLowerCase() === word.toLowerCase())
        : null;
      const explanation = normalizeSpaces(decodeEntities(exact?.explain || ''));
      cleanup();
      if (explanation && hasChinese(explanation)) {
        resolve(explanation);
      } else {
        reject(createLookupError('No Youdao entry available', 'missing'));
      }
    };
    script.onerror = () => {
      if (!finished) {
        cleanup();
        reject(createLookupError('Youdao request failed', 'error'));
      }
    };
    script.src = `${YOUDAO_ENDPOINT}?num=3&ver=3.0&doctype=json&cache=false&le=en&q=${encodeURIComponent(word)}&callback=${callbackName}`;
    document.head.appendChild(script);
  });
}

function fetchIcibaGloss(word) {
  return new Promise((resolve, reject) => {
    const callbackName = `__istudy_iciba_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const script = document.createElement('script');
    let finished = false;
    const cleanup = () => {
      finished = true;
      clearTimeout(timer);
      script.remove();
      try {
        delete window[callbackName];
      } catch (error) {
        window[callbackName] = undefined;
      }
    };
    const timer = setTimeout(() => {
      if (!finished) {
        cleanup();
        reject(createLookupError('Iciba request timed out', 'error'));
      }
    }, 7000);
    window[callbackName] = data => {
      if (finished) {
        return;
      }
      const entries = data?.message;
      const exact = Array.isArray(entries)
        ? entries.find(item => String(item.key || '').toLowerCase() === word.toLowerCase())
        : null;
      const explanation = normalizeSpaces(decodeEntities(exact?.paraphrase || ''));
      cleanup();
      if (explanation && hasChinese(explanation)) {
        resolve(explanation);
      } else {
        reject(createLookupError('No Iciba entry available', 'missing'));
      }
    };
    script.onerror = () => {
      if (!finished) {
        cleanup();
        reject(createLookupError('Iciba request failed', 'error'));
      }
    };
    script.src = `${ICIBA_ENDPOINT}?word=${encodeURIComponent(word)}&nums=5&callback=${callbackName}`;
    document.head.appendChild(script);
  });
}

async function requestMyMemory(text, langpair = 'en|zh-CN', timeout = 16000) {
  const url = `${MYMEMORY_ENDPOINT}?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(langpair)}`;
  const response = await fetchWithTimeout(url, {}, timeout);
  if (!response.ok) {
    throw new Error(`Translation request failed with ${response.status}`);
  }
  const data = await response.json();
  if (data.quotaFinished) {
    throw new Error('Translation quota reached');
  }
  if (Number(data.responseStatus) !== 200) {
    throw new Error(data.responseDetails || 'Translation request failed');
  }
  const translated = decodeEntities(data.responseData?.translatedText || '');
  if (!translated) {
    throw new Error('Empty translation');
  }
  return translated;
}

async function fetchChineseGloss(word) {
  const checks = {};
  let gloss = '';
  let source = '';

  try {
    gloss = await fetchYoudaoGloss(word);
    checks.youdao = 'ok';
    source = 'Youdao';
  } catch (error) {
    checks.youdao = error.lookupKind === 'missing' ? 'missing' : 'error';
  }

  if (!gloss) {
    try {
      gloss = await fetchIcibaGloss(word);
      checks.iciba = 'ok';
      source = 'Iciba';
    } catch (error) {
      checks.iciba = error.lookupKind === 'missing' ? 'missing' : 'error';
    }
  }

  if (!gloss) {
    try {
      const translated = await requestMyMemory(word, 'en|zh-CN', 9000);
      if (hasChinese(translated)) {
        gloss = translated;
        source = 'MyMemory';
        checks.mymemory = 'ok';
      } else {
        checks.mymemory = 'missing';
      }
    } catch (error) {
      checks.mymemory = 'error';
    }
  }

  return {
    zh: normalizeSpaces(gloss),
    source,
    checks
  };
}

function splitTextForTranslation(text, maxLength = 430) {
  const normalized = normalizeSpaces(text);
  if (normalized.length <= maxLength) {
    return [normalized];
  }
  const chunks = [];
  let remaining = normalized;
  while (remaining.length > maxLength) {
    let cut = remaining.lastIndexOf(' ', maxLength);
    if (cut < maxLength * 0.55) {
      cut = maxLength;
    }
    chunks.push(remaining.slice(0, cut).trim());
    remaining = remaining.slice(cut).trim();
  }
  if (remaining) {
    chunks.push(remaining);
  }
  return chunks;
}

async function translateSentence(text) {
  const key = normalizeSpaces(text);
  if (state.sentenceTranslations[key]) {
    return state.sentenceTranslations[key];
  }
  if (runtime.sentenceTranslationInFlight.has(key)) {
    return runtime.sentenceTranslationInFlight.get(key);
  }
  const promise = (async () => {
    const chunks = splitTextForTranslation(text);
    const translatedChunks = [];
    for (const chunk of chunks) {
      const translated = await requestMyMemory(chunk, 'en|zh-CN', 18000);
      translatedChunks.push(translated);
    }
    const result = translatedChunks.join(' ');
    state.sentenceTranslations[key] = result;
    saveSentenceCache();
    return result;
  })();
  runtime.sentenceTranslationInFlight.set(key, promise);
  try {
    return await promise;
  } finally {
    runtime.sentenceTranslationInFlight.delete(key);
  }
}

function enqueueLookup(word, type) {
  if (!word) {
    return;
  }
  const taskKey = `${word}:${type}`;
  if (lookupRuntime.keys.has(taskKey)) {
    return;
  }
  const dictionaryEntry = state.dictionary[word];
  if (type === 'dict') {
    if (dictionaryEntry?.dictStatus && ['ok', 'missing', 'checking'].includes(dictionaryEntry.dictStatus)) {
      return;
    }
  }
  if (type === 'zh') {
    if (dictionaryEntry?.zh || dictionaryEntry?.zhStatus === 'checking') {
      return;
    }
  }
  lookupRuntime.keys.add(taskKey);
  lookupRuntime.sequence += 1;
  lookupRuntime.queue.push({
    word,
    type,
    key: taskKey,
    priority: type === 'zh' ? 0 : 1,
    sequence: lookupRuntime.sequence
  });
  pumpLookups();
}

function scheduleLookupPump(delay) {
  if (lookupRuntime.pumpTimer) {
    return;
  }
  lookupRuntime.pumpTimer = setTimeout(() => {
    lookupRuntime.pumpTimer = null;
    pumpLookups();
  }, delay);
}

function prioritizeDictionaryCheck(word) {
  const entry = state.dictionary[word];
  if (!entry || entry.dictStatus) {
    return;
  }
  const queued = lookupRuntime.queue.find(task => task.word === word && task.type === 'dict');
  if (queued) {
    queued.priority = -1;
    pumpLookups();
    return;
  }
  if (!lookupRuntime.keys.has(`${word}:dict`)) {
    enqueueLookup(word, 'dict');
    const added = lookupRuntime.queue.find(task => task.word === word && task.type === 'dict');
    if (added) {
      added.priority = -1;
    }
    pumpLookups();
  }
}

function pumpLookups() {
  if (lookupRuntime.pumpTimer) {
    clearTimeout(lookupRuntime.pumpTimer);
    lookupRuntime.pumpTimer = null;
  }
  while (lookupRuntime.active < LOOKUP_CONCURRENCY && lookupRuntime.queue.length) {
    lookupRuntime.queue.sort((left, right) => {
      if (left.priority !== right.priority) {
        return left.priority - right.priority;
      }
      return left.sequence - right.sequence;
    });
    const now = Date.now();
    let taskIndex = -1;
    for (let index = 0; index < lookupRuntime.queue.length; index += 1) {
      const candidate = lookupRuntime.queue[index];
      if (candidate.type === 'dict') {
        if (lookupRuntime.activeDictionary < DICTIONARY_CONCURRENCY && now - lookupRuntime.lastDictionaryStartedAt >= DICTIONARY_START_GAP) {
          taskIndex = index;
          break;
        }
      } else if (lookupRuntime.activeGloss < GLOSS_CONCURRENCY) {
        taskIndex = index;
        break;
      }
    }
    if (taskIndex < 0) {
      const dictionaryWaiting = lookupRuntime.queue.some(task => task.type === 'dict');
      if (dictionaryWaiting && lookupRuntime.activeDictionary < DICTIONARY_CONCURRENCY) {
        const wait = Math.max(30, DICTIONARY_START_GAP - (Date.now() - lookupRuntime.lastDictionaryStartedAt));
        scheduleLookupPump(wait + 15);
      }
      break;
    }
    const [task] = lookupRuntime.queue.splice(taskIndex, 1);
    if (!task || lookupRuntime.keys.has(`${task.key}:running`)) {
      continue;
    }
    lookupRuntime.keys.add(`${task.key}:running`);
    lookupRuntime.active += 1;
    if (task.type === 'dict') {
      lookupRuntime.activeDictionary += 1;
      lookupRuntime.lastDictionaryStartedAt = Date.now();
    } else {
      lookupRuntime.activeGloss += 1;
    }
    processLookupTask(task)
      .finally(() => {
        lookupRuntime.keys.delete(task.key);
        lookupRuntime.keys.delete(`${task.key}:running`);
        lookupRuntime.active -= 1;
        if (task.type === 'dict') {
          lookupRuntime.activeDictionary -= 1;
        } else {
          lookupRuntime.activeGloss -= 1;
        }
        pumpLookups();
      });
  }
}

function scheduleWordRecovery(word) {
  const entry = state.dictionary[word];
  if (!entry || entry.status !== 'error') {
    return;
  }
  if ((entry.recoveryAttempts || 0) >= 1 || runtime.autoRecoveryTimers.has(word)) {
    return;
  }
  runtime.autoRecoveryTimers.add(word);
  setTimeout(() => {
    runtime.autoRecoveryTimers.delete(word);
    const current = state.dictionary[word];
    if (!current || current.status !== 'error' || getVerifiedSourceKeys(current).length || getMissingSourceKeys(current).length >= 2) {
      return;
    }
    current.recoveryAttempts = (current.recoveryAttempts || 0) + 1;
    current.sourceChecks = {};
    delete current.zh;
    delete current.zhSource;
    delete current.zhStatus;
    delete current.dictStatus;
    delete current.error;
    delete current.verifiedSources;
    delete current.negativeSources;
    delete current.missingConfirmedBy;
    runtime.dictionaryRenderedTextIds.delete(state.activeId);
    runtime.dictionaryDetailsRenderedTextIds.delete(state.activeId);
    scheduleDictionarySave();
    enqueueLookup(word, 'zh');
    enqueueLookup(word, 'dict');
    scheduleLookupRefresh();
  }, 2200);
}

function reconcileWordStatus(word) {
  const entry = state.dictionary[word];
  if (!entry) {
    return;
  }
  const verifiedSources = getVerifiedSourceKeys(entry);
  const missingSources = getMissingSourceKeys(entry);
  entry.verifiedSources = verifiedSources;
  entry.negativeSources = missingSources;

  if (verifiedSources.length) {
    const primarySource = verifiedSources.includes('freeDictionary')
      ? 'freeDictionary'
      : verifiedSources[0];
    entry.status = 'ok';
    entry.verifiedBy = LOOKUP_SOURCE_META[primarySource]?.label || primarySource;
    if (!entry.sourceUrl) {
      entry.sourceUrl = LOOKUP_SOURCE_META[primarySource]?.url(word) || '';
    }
    delete entry.error;
    delete entry.missingConfirmedBy;
    return;
  }

  const dictionaryPending = !entry.dictStatus || entry.dictStatus === 'checking';
  const glossPending = !entry.zhStatus || entry.zhStatus === 'checking';
  if (dictionaryPending || glossPending) {
    delete entry.status;
    return;
  }

  if (missingSources.length >= 2) {
    entry.status = 'missing';
    entry.verifiedBy = '';
    entry.missingConfirmedBy = missingSources;
    delete entry.error;
    return;
  }

  entry.status = 'error';
  entry.verifiedBy = '';
  entry.missingConfirmedBy = [];
  scheduleWordRecovery(word);
}

async function processLookupTask(task) {
  if (task.type === 'dict') {
    const current = state.dictionary[task.word] || {};
    state.dictionary[task.word] = {
      ...current,
      sourceChecks: { ...(current.sourceChecks || {}) },
      dictStatus: 'checking'
    };
    scheduleLookupRefresh();
    let dictionaryResult = null;
    try {
      dictionaryResult = await fetchDictionaryEntryWithRetry(task.word);
    } catch (error) {
      dictionaryResult = {
        status: 'error',
        error: error.message
      };
    }
    const existing = state.dictionary[task.word] || {};
    if (dictionaryResult.status === 'ok') {
      state.dictionary[task.word] = {
        ...existing,
        ...dictionaryResult,
        dictStatus: 'ok',
        zh: existing.zh || '',
        zhStatus: existing.zhStatus || '',
        zhSource: existing.zhSource || '',
        sourceChecks: {
          ...(existing.sourceChecks || {}),
          freeDictionary: 'ok'
        }
      };
    } else {
      state.dictionary[task.word] = {
        ...existing,
        dictStatus: dictionaryResult.status,
        error: dictionaryResult.error || existing.error || '',
        fetchedAt: Date.now(),
        sourceChecks: {
          ...(existing.sourceChecks || {}),
          freeDictionary: dictionaryResult.status
        }
      };
    }
    reconcileWordStatus(task.word);
    scheduleDictionarySave();
    scheduleLookupRefresh();
    return;
  }

  const current = state.dictionary[task.word] || {};
  state.dictionary[task.word] = {
    ...current,
    sourceChecks: { ...(current.sourceChecks || {}) },
    zhStatus: 'checking'
  };
  scheduleLookupRefresh();

  let result = { zh: '', source: '', checks: {} };
  try {
    result = await fetchChineseGloss(task.word);
  } catch (error) {
    result = {
      zh: '',
      source: '',
      checks: {
        youdao: 'error',
        iciba: 'error',
        mymemory: 'error'
      }
    };
  }

  const existing = state.dictionary[task.word] || {};
  const mergedChecks = {
    ...(existing.sourceChecks || {}),
    ...result.checks
  };
  const chineseChecks = [mergedChecks.youdao, mergedChecks.iciba];
  const zhStatus = result.zh
    ? 'ok'
    : chineseChecks.includes('error')
      ? 'error'
      : 'missing';
  const source = result.source;
  const sourceUrl = source === 'Youdao'
    ? LOOKUP_SOURCE_META.youdao.url(task.word)
    : source === 'Iciba'
      ? LOOKUP_SOURCE_META.iciba.url(task.word)
      : existing.sourceUrl || '';

  state.dictionary[task.word] = {
    ...existing,
    zh: normalizeSpaces(result.zh) || existing.zh || '',
    zhSource: source || existing.zhSource || '',
    zhStatus,
    sourceChecks: mergedChecks,
    sourceUrl,
    fetchedAt: Date.now()
  };

  reconcileWordStatus(task.word);
  if (state.dictionary[task.word]?.status !== 'ok') {
    prioritizeDictionaryCheck(task.word);
  }
  scheduleDictionarySave();
  scheduleLookupRefresh();
}

function ensureLookupsForActiveText() {
  const analysis = getActiveAnalysis();
  if (!analysis) {
    return;
  }
  analysis.words.forEach(wordEntry => {
    const entry = state.dictionary[wordEntry.word];
    if (!entry) {
      enqueueLookup(wordEntry.word, 'zh');
      enqueueLookup(wordEntry.word, 'dict');
      return;
    }
    if (!entry.zh && !['ok', 'checking', 'missing'].includes(entry.zhStatus)) {
      enqueueLookup(wordEntry.word, 'zh');
    }
    if (!entry.dictStatus) {
      if (entry.meanings?.length) {
        entry.dictStatus = 'ok';
      } else {
        enqueueLookup(wordEntry.word, 'dict');
      }
    }
  });
}

function retryWordLookup(word) {
  runtime.dictionaryRenderedTextIds.delete(state.activeId);
  runtime.dictionaryDetailsRenderedTextIds.delete(state.activeId);
  const current = state.dictionary[word];
  const hasSourceError = current && AUTHORITATIVE_LOOKUP_SOURCES.some(source => getSourceCheck(current, source) === 'error');
  if (current && current.status === 'ok' && hasSourceError) {
    delete state.dictionary[word];
    scheduleDictionarySave();
    enqueueLookup(word, 'zh');
    enqueueLookup(word, 'dict');
    scheduleLookupRefresh();
    showToast(`正在重新核验 “${word}” 的多源结果。`);
    return;
  }
  if (current && current.status === 'ok') {
    if (!current.zh) {
      delete current.zhStatus;
      enqueueLookup(word, 'zh');
    }
    if (current.dictStatus === 'error' || current.dictStatus === 'missing') {
      delete current.dictStatus;
      enqueueLookup(word, 'dict');
    }
    scheduleLookupRefresh();
    return;
  }
  delete state.dictionary[word];
  scheduleDictionarySave();
  enqueueLookup(word, 'zh');
  enqueueLookup(word, 'dict');
  scheduleLookupRefresh();
  showToast(`正在重新查询 “${word}”。`);
}

function retryFailedLookups() {
  const analysis = getActiveAnalysis();
  if (!analysis) {
    return;
  }
  runtime.dictionaryRenderedTextIds.delete(state.activeId);
  runtime.dictionaryDetailsRenderedTextIds.delete(state.activeId);
  let count = 0;
  analysis.words.forEach(wordEntry => {
    const entry = state.dictionary[wordEntry.word];
    if (!entry || entry.status === 'error' || (entry.status === 'ok' && !entry.zh && entry.zhStatus !== 'checking')) {
      count += 1;
      const current = state.dictionary[wordEntry.word];
      if (current && current.status === 'ok') {
        if (!current.zh) {
          delete current.zhStatus;
          enqueueLookup(wordEntry.word, 'zh');
        }
        if (current.dictStatus === 'error') {
          delete current.dictStatus;
          enqueueLookup(wordEntry.word, 'dict');
        }
      } else {
        delete state.dictionary[wordEntry.word];
        enqueueLookup(wordEntry.word, 'zh');
        enqueueLookup(wordEntry.word, 'dict');
      }
    }
  });
  scheduleDictionarySave();
  scheduleLookupRefresh();
  if (!count) {
    showToast('当前没有需要重试的词义。');
  } else {
    showToast(`已重新加入 ${count} 个词的查询队列。`);
  }
}

function scheduleLookupRefresh() {
  updateDictionaryIndicators();
  updateAnalysisDictionaryUI();
  if (state.view === 'reader') {
    updateReaderWordPanel();
    return;
  }
  const analysis = getActiveAnalysis();
  if (!analysis) {
    return;
  }
  const stats = getDictionaryStats(analysis);
  const textId = state.activeId;
  const detailsSettled = analysis.words.every(wordEntry => {
    const wordStatus = state.dictionary[wordEntry.word]?.dictStatus;
    return wordStatus && wordStatus !== 'checking';
  });
  if (stats.pending === 0 && runtime.dictionaryRenderedTextIds.has(textId)) {
    if (state.view !== 'analysis' || state.analysisTab !== 'words') {
      return;
    }
    if (!detailsSettled || runtime.dictionaryDetailsRenderedTextIds.has(textId)) {
      return;
    }
    runtime.dictionaryDetailsRenderedTextIds.add(textId);
  }
  clearTimeout(runtime.lookupRefreshTimer);
  runtime.lookupRefreshTimer = setTimeout(() => {
    if (!state.activeId || state.activeId !== textId) {
      return;
    }
    const currentAnalysis = getActiveAnalysis();
    const currentStats = getDictionaryStats(currentAnalysis);
    if (currentStats.pending === 0) {
      runtime.dictionaryRenderedTextIds.add(textId);
      const currentDetailsSettled = currentAnalysis.words.every(wordEntry => {
        const wordStatus = state.dictionary[wordEntry.word]?.dictStatus;
        return wordStatus && wordStatus !== 'checking';
      });
      if (currentDetailsSettled) {
        runtime.dictionaryDetailsRenderedTextIds.add(textId);
      }
    }
    if (state.view === 'session') {
      return;
    }
    if (state.view === 'analysis') {
      if (state.analysisTab === 'words') {
        updateWordResults();
      }
      return;
    }
    if ($('#import-modal')?.open) {
      return;
    }
    const scrollY = window.scrollY;
    renderApp();
    window.scrollTo(0, scrollY);
  }, 420);
}

function updateDictionaryIndicators() {
  const analysis = getActiveAnalysis();
  const stats = analysis ? getDictionaryStats(analysis) : null;
  const dots = $$('[data-status-dot]');
  let stateKey = 'idle';
  let title = '词典连接';
  let detail = '等待导入文本';
  let topText = '词典待命';

  if (analysis) {
    if (stats.pending > 0) {
      stateKey = 'busy';
      title = '多源核验中';
      detail = `${stats.settled} / ${stats.total} 已完成`;
      topText = `多源词典核验 ${stats.settled}/${stats.total}`;
    } else if (stats.errors > 0) {
      stateKey = 'error';
      title = '部分词待确认';
      detail = `${stats.errors} 个词可换源复查`;
      topText = `${stats.errors} 个词待确认`;
    } else {
      stateKey = 'live';
      title = '多源词典已就绪';
      detail = `${stats.verified} / ${stats.total} 个词已收录${stats.missing ? ` · ${stats.missing} 个确认未收录` : ''}`;
      topText = stats.missing
        ? `多源就绪 · ${stats.verified} 收录 / ${stats.missing} 未收录`
        : `多源词典已就绪 · ${stats.verified} 词`;
    }
    if (!stats.total) {
      stateKey = 'idle';
      title = '等待英文词汇';
      detail = '这篇文本暂时没有可查单词';
      topText = '暂无可查单词';
    }
  }

  dots.forEach(dot => {
    dot.classList.remove('is-live', 'is-busy', 'is-error');
    if (stateKey === 'live') {
      dot.classList.add('is-live');
    } else if (stateKey === 'busy') {
      dot.classList.add('is-busy');
    } else if (stateKey === 'error') {
      dot.classList.add('is-error');
    }
  });

  const sidebarTitle = $('[data-api-title]');
  const sidebarDetail = $('[data-api-detail]');
  const topbarText = $('#topbar-api-text');
  if (sidebarTitle) {
    sidebarTitle.textContent = title;
  }
  if (sidebarDetail) {
    sidebarDetail.textContent = detail;
  }
  if (topbarText) {
    topbarText.textContent = topText;
  }
}

function updateAnalysisDictionaryUI() {
  const analysis = getActiveAnalysis();
  if (!analysis) {
    return;
  }
  const stats = getDictionaryStats(analysis);
  const width = stats.total ? Math.round((stats.settled / stats.total) * 100) : 0;
  $$('[data-analysis-progress]').forEach(track => {
    const fill = $('span', track);
    const label = $('small', track);
    if (fill) {
      fill.style.width = `${width}%`;
    }
    if (label) {
      label.textContent = `多源核验 ${stats.settled}/${stats.total}`;
    }
  });
  $$('[data-analysis-count]').forEach(element => {
    element.textContent = `${stats.verified} 已核验 · ${stats.missing} 未收录 · ${stats.errors} 待确认`;
  });
}

function renderApp(options = {}) {
  const scrollY = options.preserveScroll ? window.scrollY : null;
  if (state.view === 'session' && !getActiveSession()) {
    state.view = 'tests';
    state.activeSessionType = null;
  }
  renderShell();
  renderCurrentView();
  if (scrollY !== null) {
    window.scrollTo(0, scrollY);
  }
}

function updateShellMetadata() {
  const viewLabels = {
    dashboard: ['学习台', state.activeId ? '你的精读工作台' : '从一篇英文开始'],
    reader: ['阅读器', state.activeId ? '双语阅读 · 句子音频' : '导入后开始阅读'],
    analysis: ['文本解析', state.activeId ? '词汇 · 句子 · 搭配' : '导入后可查看解析'],
    tests: ['训练场', state.activeId ? '三种训练模式' : '导入后开始训练'],
    session: ['训练场', MODE_META[state.activeSessionType]?.title || '正在训练']
  };
  const labels = viewLabels[state.view] || viewLabels.dashboard;
  const label = $('#topbar-label');
  const sub = $('#topbar-sub');
  if (label) {
    label.textContent = labels[0];
  }
  if (sub) {
    sub.textContent = labels[1];
  }
  document.title = `${labels[0]} · iStudy`;
}

function renderShell() {
  if (state.view === 'session') {
    state.activeSessionType = state.activeSessionType || null;
  }
  const activeView = state.view === 'session' ? 'tests' : state.view;
  $$('.nav-item[data-nav]').forEach(button => {
    button.classList.toggle('is-active', button.dataset.nav === activeView);
  });
  updateShellMetadata();
  renderTextLibrary();
  updateDictionaryIndicators();
}

function renderTextLibrary() {
  const container = $('#text-list');
  if (!container) {
    return;
  }
  if (!state.texts.length) {
    container.innerHTML = '<p class="text-list-empty">还没有导入原文</p>';
    return;
  }
  container.innerHTML = state.texts.map(text => {
    const active = text.id === state.activeId;
    const count = text.stats?.uniqueWords || 0;
    return `
      <div class="text-item ${active ? 'is-active' : ''}" title="${encodeForAttribute(text.title)}">
        <button class="text-item-main" type="button" data-text-id="${encodeForAttribute(text.id)}">
          <span class="text-item-title">${escapeHTML(text.title)}</span>
          <span class="text-item-meta">${count} 词 · ${formatRelativeDate(text.createdAt)}</span>
        </button>
        <button class="text-delete" type="button" data-delete-text="${encodeForAttribute(text.id)}" aria-label="删除 ${encodeForAttribute(text.title)}">${icon('trash')}</button>
      </div>
    `;
  }).join('');
}

function renderCurrentView() {
  const root = $('#view-root');
  if (!root) {
    return;
  }
  if (state.view !== 'reader') {
    disconnectReaderTranslationObserver();
  }
  const activeText = getActiveText();
  if (!activeText) {
    if (state.view === 'dashboard') {
      root.innerHTML = renderWelcomeView();
    } else {
      root.innerHTML = renderNoTextView(state.view);
    }
    return;
  }
  if (state.view === 'dashboard') {
    root.innerHTML = renderDashboard(activeText);
  } else if (state.view === 'reader') {
    root.innerHTML = renderReaderView(activeText);
    window.requestAnimationFrame(() => {
      updateReaderProgress();
      initReaderTranslations(activeText);
    });
  } else if (state.view === 'analysis') {
    root.innerHTML = renderAnalysisView(activeText);
  } else if (state.view === 'tests') {
    root.innerHTML = renderTestsView(activeText);
  } else if (state.view === 'session') {
    root.innerHTML = renderSessionView();
    handlePendingFeedbackScroll();
  } else {
    root.innerHTML = renderWelcomeView();
  }
}

function renderWelcomeView() {
  const stamp = formatDateStamp();
  return `
    <div class="page">
      <section class="empty-state">
        <div class="empty-copy">
          <span class="eyebrow">READ · NOTICE · REMEMBER</span>
          <h1>把读过的英文，<br><em>真正留下。</em></h1>
          <p>导入一篇文章，自动整理其中的单词、句子与特殊搭配。再用三轮小训练，把“见过”变成“会用”。</p>
          <div class="empty-actions">
            <button class="btn btn-primary" type="button" data-open-import>
              ${icon('upload')}
              <span>导入第一篇原文</span>
            </button>
            <button class="btn btn-ghost" type="button" data-quick-sample="noticing">
              先看看示例
              ${icon('arrow')}
            </button>
          </div>
          <div class="empty-method">
            <div class="empty-method-item">
              <span>01</span>
              <strong>读一篇好文章</strong>
              <small>粘贴文本，或上传常见文档格式。</small>
            </div>
            <div class="empty-method-item">
              <span>02</span>
              <strong>拆解语言细节</strong>
              <small>多源查词、语境例句与搭配一并收录。</small>
            </div>
            <div class="empty-method-item">
              <span>03</span>
              <strong>用测试来记住</strong>
              <small>词义、拼写、翻译三轮巩固。</small>
            </div>
          </div>
        </div>
        <div class="empty-visual" aria-hidden="true">
          <div class="empty-orbit"><span class="empty-orbit-dot"></span></div>
          <div class="empty-quote-card">
            <span class="quote-mark">${icon('quote')}</span>
            <blockquote>Read slowly.<br>Notice deeply.<br><em>Remember well.</em></blockquote>
            <footer><span>iStudy method</span><span>${stamp.month} ${stamp.year}</span></footer>
          </div>
          <div class="empty-float-card float-card-a">
            <span class="float-icon">${icon('book')}</span>
            <div><strong>In context</strong><small>every word keeps its story</small></div>
          </div>
          <div class="empty-float-card float-card-b">
            <span class="float-icon">${icon('target')}</span>
            <div><strong>3 rounds</strong><small>meaning · spelling · translation</small></div>
          </div>
        </div>
      </section>
    </div>
  `;
}

function renderNoTextView(view) {
  const copy = view === 'tests'
    ? ['训练场', '先有一篇原文，才有值得记住的词。', '导入英文后，三种训练会自动生成。']
    : view === 'reader'
      ? ['阅读器', '留一点安静，读一篇完整的英文。', '导入原文后，可直接双语阅读、播放句子音频，并点击单词查词。']
      : ['文本解析', '把一篇文章放进来，从细节里读懂它。', '单词核验、句库与搭配会在导入后自动整理。'];
  const eyebrow = view === 'tests' ? 'PRACTICE ROOM' : view === 'reader' ? 'READER' : 'TEXT LAB';
  const emptyIcon = view === 'reader' ? 'reader' : 'book';
  return `
    <div class="page">
      <header class="page-head">
        <div>
          <span class="eyebrow">${eyebrow}</span>
          <h1>${escapeHTML(copy[0])}</h1>
          <p>${escapeHTML(copy[1])}</p>
        </div>
      </header>
      <div class="empty-panel">
        ${icon(emptyIcon)}
        <strong>还没有可阅读的文本</strong>
        <span>${escapeHTML(copy[2])}</span>
        <button class="btn btn-primary" type="button" data-open-import>${icon('plus')}导入英文原文</button>
      </div>
    </div>
  `;
}

function getReaderStructure(text) {
  if (!text) {
    return { paragraphs: [], sentences: [] };
  }
  const rawHash = hashText(text.raw);
  const cached = runtime.readerStructures.get(text.id);
  if (cached && cached.rawHash === rawHash) {
    return cached;
  }
  const blocks = String(text.raw || '')
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map(block => block.trim())
    .filter(Boolean);
  const paragraphs = [];
  const sentences = [];
  let sentenceId = 0;
  blocks.forEach((block, paragraphIndex) => {
    const sentenceTexts = splitIntoSentences(block);
    const paragraphSentences = (sentenceTexts.length ? sentenceTexts : [normalizeSpaces(block)])
      .filter(Boolean)
      .map(sentenceText => {
        const sentence = {
          id: sentenceId,
          text: normalizeSpaces(sentenceText),
          paragraphIndex,
          key: hashText(normalizeSpaces(sentenceText))
        };
        sentenceId += 1;
        sentences.push(sentence);
        runtime.readerTranslationTextByKey.set(sentence.key, sentence.text);
        return sentence;
      });
    if (paragraphSentences.length) {
      paragraphs.push({
        id: paragraphIndex,
        sentences: paragraphSentences
      });
    }
  });
  const structure = { rawHash, paragraphs, sentences };
  runtime.readerStructures.set(text.id, structure);
  return structure;
}

function renderReaderWords(text) {
  const wordPattern = /[A-Za-z]+(?:['’][A-Za-z]+)*(?:-[A-Za-z]+)*/g;
  let html = '';
  let lastIndex = 0;
  let match = wordPattern.exec(text);
  while (match) {
    html += escapeHTML(text.slice(lastIndex, match.index));
    const key = normalizeApostrophes(match[0]).toLowerCase();
    html += `<button class="reader-word" type="button" data-reader-word="${encodeForAttribute(key)}" aria-label="查看 ${encodeForAttribute(match[0])} 的翻译">${escapeHTML(match[0])}</button>`;
    lastIndex = wordPattern.lastIndex;
    match = wordPattern.exec(text);
  }
  html += escapeHTML(text.slice(lastIndex));
  return html;
}

function renderReaderSentence(sentence) {
  const translation = state.sentenceTranslations[sentence.text];
  return `
    <div class="reader-sentence-block" data-reader-sentence-id="${sentence.id}">
      <div class="reader-sentence-line">
        <div class="reader-sentence-text">${renderReaderWords(sentence.text)}</div>
        <button class="reader-sentence-audio" type="button" data-speak-sentence="${encodeForAttribute(sentence.text)}" title="播放本句" aria-label="播放本句">${icon('volume')}</button>
      </div>
      <div class="reader-sentence-translation ${translation ? 'is-ready' : 'is-loading'}" data-reader-translation-key="${sentence.key}">
        ${translation ? escapeHTML(translation) : '<span class="reader-translation-pending">译文准备中…</span>'}
      </div>
    </div>
  `;
}

function renderReaderParagraphs(text) {
  const structure = getReaderStructure(text);
  if (!structure.sentences.length) {
    return '<p class="reader-empty-text">这篇文章暂时没有可读取的正文。</p>';
  }
  return structure.paragraphs.map(paragraph => `
    <div class="reader-paragraph" data-paragraph-index="${paragraph.id}">
      ${paragraph.sentences.map(renderReaderSentence).join('')}
    </div>
  `).join('');
}

function renderReaderView(text) {
  const analysis = getTextAnalysis(text);
  const structure = getReaderStructure(text);
  const minutes = Math.max(1, Math.ceil(analysis.stats.words / 200));
  return `
    <div class="page reader-page">
      <div class="reader-progress" aria-hidden="true"><span id="reader-progress-fill"></span></div>
      <header class="reader-heading">
        <div class="reader-heading-copy">
          <span class="eyebrow">READER · 双语阅读</span>
          <h1>${escapeHTML(text.title)}</h1>
          <div class="reader-meta">
            <span>${icon('file')}${escapeHTML(text.sourceLabel || '粘贴文本')}</span>
            <span>${icon('clock')}${formatRelativeDate(text.createdAt)}</span>
            <span>${icon('book')}${analysis.stats.words} 词</span>
            <span>${icon('clock')}约 ${minutes} 分钟</span>
          </div>
        </div>
        <div class="reader-tools">
          <span class="reader-tip">${icon('search')}轻点单词查词 · 点喇叭听句子</span>
          <button class="btn btn-soft btn-sm reader-bilingual-toggle ${state.readerTranslationsVisible ? 'is-on' : ''}" type="button" data-toggle-reader-translations aria-pressed="${state.readerTranslationsVisible}" title="切换双语 / 纯英文显示">
            ${icon('languages')}<span data-reader-translation-label>${state.readerTranslationsVisible ? '双语显示' : '仅英文'}</span>
          </button>
          <div class="reader-font-tools" role="group" aria-label="正文字号">
            <button type="button" data-reader-font="down" aria-label="缩小字号" ${state.readerFontSize <= 16 ? 'disabled' : ''}>A−</button>
            <span id="reader-font-value">${state.readerFontSize}px</span>
            <button type="button" data-reader-font="up" aria-label="放大字号" ${state.readerFontSize >= 24 ? 'disabled' : ''}>A+</button>
          </div>
          <button class="btn btn-soft btn-sm" type="button" data-go-analysis>${icon('layers')}文本解析</button>
        </div>
      </header>

      <article class="reader-sheet reader-bilingual ${state.readerTranslationsVisible ? '' : 'is-translations-hidden'}">
        <div class="reader-sheet-head">
          <span>THE READING ROOM</span>
          <span>${structure.sentences.length} 句 · <span data-reader-translation-status>${state.readerTranslationsVisible ? '译文自动加载' : '仅英文'}</span></span>
        </div>
        <div class="reader-body" id="reader-body" style="--reader-size:${state.readerFontSize}px">
          ${renderReaderParagraphs(text)}
        </div>
        <footer class="reader-end">
          ${icon('leaf')}
          <span>Read slowly · 参考译文由 MyMemory 提供</span>
        </footer>
      </article>

      <aside class="reader-word-panel" id="reader-word-panel" aria-label="选词翻译" hidden>
        <button class="reader-panel-close" type="button" data-close-reader-panel aria-label="关闭释义面板">
          ${icon('x')}
        </button>
        <div id="reader-word-content"></div>
      </aside>
    </div>
  `;
}

function disconnectReaderTranslationObserver() {
  if (runtime.readerTranslationObserver) {
    runtime.readerTranslationObserver.disconnect();
    runtime.readerTranslationObserver = null;
  }
}

function setReaderTranslationSlotState(key, mode, content = '') {
  $$('[data-reader-translation-key]')
    .filter(element => element.dataset.readerTranslationKey === key)
    .forEach(element => {
      element.classList.toggle('is-loading', mode === 'loading');
      element.classList.toggle('is-ready', mode === 'ready');
      element.classList.toggle('is-error', mode === 'error');
      if (mode === 'ready') {
        element.textContent = content;
        return;
      }
      if (mode === 'error') {
        element.innerHTML = `<span>译文暂时不可用</span><button class="reader-translation-retry" type="button" data-reader-translation-retry="${key}">${icon('refresh')}重试</button>`;
        return;
      }
      element.innerHTML = `<span class="reader-translation-pending">${spinnerIcon('icon spin-icon')}译文加载中…</span>`;
    });
}

function enqueueReaderTranslation(key, text) {
  const cached = state.sentenceTranslations[normalizeSpaces(text)];
  if (cached) {
    setReaderTranslationSlotState(key, 'ready', cached);
    return;
  }
  if (runtime.readerTranslationInFlight.has(key)
    || runtime.readerTranslationQueue.some(item => item.key === key)) {
    return;
  }
  runtime.readerTranslationQueue.push({ key, text });
  pumpReaderTranslationQueue();
}

function pumpReaderTranslationQueue() {
  while (runtime.readerTranslationActive < 2 && runtime.readerTranslationQueue.length) {
    const task = runtime.readerTranslationQueue.shift();
    if (!task || state.sentenceTranslations[normalizeSpaces(task.text)]) {
      if (task) {
        setReaderTranslationSlotState(task.key, 'ready', state.sentenceTranslations[normalizeSpaces(task.text)]);
      }
      continue;
    }
    runtime.readerTranslationActive += 1;
    runtime.readerTranslationInFlight.add(task.key);
    setReaderTranslationSlotState(task.key, 'loading');
    translateSentence(task.text)
      .then(translation => {
        setReaderTranslationSlotState(task.key, 'ready', translation);
      })
      .catch(() => {
        setReaderTranslationSlotState(task.key, 'error');
      })
      .finally(() => {
        runtime.readerTranslationActive -= 1;
        runtime.readerTranslationInFlight.delete(task.key);
        pumpReaderTranslationQueue();
      });
  }
}

function initReaderTranslations(text) {
  disconnectReaderTranslationObserver();
  if (!text || !state.readerTranslationsVisible) {
    return;
  }
  const structure = getReaderStructure(text);
  structure.sentences.forEach(sentence => {
    runtime.readerTranslationTextByKey.set(sentence.key, sentence.text);
  });
  const slots = $$('.reader-sentence-translation.is-loading');
  if (!slots.length) {
    return;
  }
  if (!('IntersectionObserver' in window)) {
    slots.forEach(slot => {
      const key = slot.dataset.readerTranslationKey;
      const sentenceText = runtime.readerTranslationTextByKey.get(key);
      if (sentenceText) {
        enqueueReaderTranslation(key, sentenceText);
      }
    });
    return;
  }
  const observer = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (!entry.isIntersecting) {
        return;
      }
      observer.unobserve(entry.target);
      const key = entry.target.dataset.readerTranslationKey;
      const sentenceText = runtime.readerTranslationTextByKey.get(key);
      if (sentenceText) {
        enqueueReaderTranslation(key, sentenceText);
      }
    });
  }, { rootMargin: '240px 0px' });
  slots.forEach(slot => observer.observe(slot));
  runtime.readerTranslationObserver = observer;
}

function retryReaderTranslation(key) {
  const sentenceText = runtime.readerTranslationTextByKey.get(key);
  if (!sentenceText) {
    return;
  }
  const cached = state.sentenceTranslations[normalizeSpaces(sentenceText)];
  if (cached) {
    setReaderTranslationSlotState(key, 'ready', cached);
    return;
  }
  setReaderTranslationSlotState(key, 'loading');
  enqueueReaderTranslation(key, sentenceText);
}

function toggleReaderTranslations() {
  state.readerTranslationsVisible = !state.readerTranslationsVisible;
  const sheet = $('.reader-bilingual');
  const button = $('[data-toggle-reader-translations]');
  const label = button?.querySelector('[data-reader-translation-label]');
  if (sheet) {
    sheet.classList.toggle('is-translations-hidden', !state.readerTranslationsVisible);
  }
  if (button) {
    button.classList.toggle('is-on', state.readerTranslationsVisible);
    button.setAttribute('aria-pressed', String(state.readerTranslationsVisible));
  }
  if (label) {
    label.textContent = state.readerTranslationsVisible ? '双语显示' : '仅英文';
  }
  const status = $('[data-reader-translation-status]');
  if (status) {
    status.textContent = state.readerTranslationsVisible ? '译文自动加载' : '仅英文';
  }
  if (state.readerTranslationsVisible) {
    initReaderTranslations(getActiveText());
  } else {
    disconnectReaderTranslationObserver();
  }
}

function updateReaderProgress() {
  const fill = $('#reader-progress-fill');
  if (!fill || state.view !== 'reader') {
    return;
  }
  const scrollable = document.documentElement.scrollHeight - window.innerHeight;
  const progress = scrollable > 0 ? clamp((window.scrollY / scrollable) * 100, 0, 100) : 0;
  fill.style.width = `${progress}%`;
}

function adjustReaderFont(direction) {
  const change = direction === 'up' ? 1 : -1;
  state.readerFontSize = clamp(state.readerFontSize + change, 16, 24);
  const body = $('#reader-body');
  const label = $('#reader-font-value');
  if (body) {
    body.style.setProperty('--reader-size', `${state.readerFontSize}px`);
  }
  if (label) {
    label.textContent = `${state.readerFontSize}px`;
  }
  $$('[data-reader-font]').forEach(button => {
    button.disabled = (button.dataset.readerFont === 'down' && state.readerFontSize <= 16)
      || (button.dataset.readerFont === 'up' && state.readerFontSize >= 24);
  });
  updateReaderProgress();
}

function openReaderWord(word, sourceButton = null) {
  if (!word) {
    return;
  }
  const analysis = getActiveAnalysis();
  if (!analysis?.wordMap.has(word)) {
    return;
  }
  if (!state.dictionary[word]) {
    enqueueLookup(word, 'zh');
    enqueueLookup(word, 'dict');
  }
  state.readerSelectedWord = word;
  $$('.reader-word.is-reading').forEach(button => button.classList.remove('is-reading'));
  const selectedButton = sourceButton || $$('.reader-word').find(button => button.dataset.readerWord === word);
  selectedButton?.classList.add('is-reading');
  const panel = $('#reader-word-panel');
  const content = $('#reader-word-content');
  if (!panel || !content) {
    return;
  }
  content.innerHTML = renderReaderWordContent(word);
  runtime.readerPanelSignature = getReaderPanelSignature(word);
  panel.hidden = false;
  window.requestAnimationFrame(() => panel.classList.add('is-open'));
}

function closeReaderWordPanel() {
  const panel = $('#reader-word-panel');
  if (panel) {
    panel.classList.remove('is-open');
    panel.hidden = true;
  }
  state.readerSelectedWord = null;
  runtime.readerPanelSignature = '';
  $$('.reader-word.is-reading').forEach(button => button.classList.remove('is-reading'));
}

function getReaderPanelSignature(word) {
  const entry = state.dictionary[word] || {};
  return JSON.stringify({
    status: entry.status,
    zhStatus: entry.zhStatus,
    dictStatus: entry.dictStatus,
    zh: entry.zh,
    zhSource: entry.zhSource,
    phonetic: entry.phonetic,
    sourceChecks: entry.sourceChecks,
    meanings: (entry.meanings || []).map(meaning => ({
      pos: meaning.pos,
      definition: meaning.definitions?.[0]?.definition || ''
    }))
  });
}

function updateReaderWordPanel() {
  if (state.view !== 'reader' || !state.readerSelectedWord) {
    return;
  }
  const content = $('#reader-word-content');
  const panel = $('#reader-word-panel');
  if (!content || !panel || panel.hidden) {
    return;
  }
  const signature = getReaderPanelSignature(state.readerSelectedWord);
  if (signature === runtime.readerPanelSignature) {
    return;
  }
  runtime.readerPanelSignature = signature;
  const panelScroll = panel.scrollTop;
  content.innerHTML = renderReaderWordContent(state.readerSelectedWord);
  panel.scrollTop = panelScroll;
}

function renderReaderWordContent(word) {
  const analysis = getActiveAnalysis();
  const wordEntry = analysis?.wordMap.get(word);
  const dictionaryEntry = state.dictionary[word];
  const display = wordEntry?.display || word;
  const statusInfo = getDictionaryStatusInfo(wordEntry || { word });
  const loading = !dictionaryEntry || !dictionaryEntry.status;
  const gloss = loading
    ? '正在通过多个词典来源查询…'
    : statusInfo.key === 'ok' && dictionaryEntry?.zh
      ? normalizeSpaces(dictionaryEntry.zh)
      : getDictionaryGlossDisplay(wordEntry);
  const phonetic = dictionaryEntry?.phonetic || '点击朗读';
  const pos = dictionaryEntry?.meanings?.[0]?.pos || '';
  const sourceRows = dictionaryEntry ? getDictionarySourceRows(dictionaryEntry, word) : [];
  const confirmation = dictionaryEntry ? getConfirmationText(dictionaryEntry) : '';
  const verifiedSourceCount = getVerifiedSourceKeys(dictionaryEntry).length;
  const context = wordEntry ? getFirstContext(analysis, word) : '';
  const definitions = dictionaryEntry?.meanings
    ? dictionaryEntry.meanings.flatMap(meaning => meaning.definitions.slice(0, 1).map(definition => ({
        pos: meaning.pos,
        definition: definition.definition
      }))).slice(0, 2)
    : [];
  const suggestions = dictionaryEntry?.status === 'missing'
    ? getSimilarWords(word, 3, analysis.words.map(item => item.word))
    : [];
  const hasSourceError = AUTHORITATIVE_LOOKUP_SOURCES.some(source => getSourceCheck(dictionaryEntry, source) === 'error');
  const canRetryWord = statusInfo.key === 'missing'
    || statusInfo.key === 'error'
    || (statusInfo.key === 'ok' && !dictionaryEntry?.zh)
    || (statusInfo.key === 'ok' && hasSourceError);
  const retryWordLabel = statusInfo.key === 'ok'
    ? !dictionaryEntry?.zh ? '补充中文释义' : '补查异常来源'
    : '换源复查';
  const statusIcon = statusInfo.icon === 'loader'
    ? spinnerIcon('icon spin-icon')
    : icon(statusInfo.icon);
  return `
    <div class="reader-panel-kicker">WORD LOOKUP · 选词翻译</div>
    <div class="reader-panel-title-row">
      <h2>${escapeHTML(display)}</h2>
      ${pos ? `<span class="word-pos">${escapeHTML(pos)}</span>` : ''}
    </div>
    <div class="reader-panel-phonetic">
      <span>${escapeHTML(phonetic)}</span>
      <button class="audio-button" type="button" data-play-word="${encodeForAttribute(word)}" aria-label="朗读 ${encodeForAttribute(word)}">${icon('volume')}</button>
    </div>
    <div class="reader-panel-status-row">
      <span class="word-status ${statusInfo.key}">${statusIcon}${statusInfo.label}</span>
      ${verifiedSourceCount ? `<span class="reader-panel-source-count">${verifiedSourceCount} 个来源确认</span>` : ''}
    </div>
    <div class="reader-panel-gloss ${loading || statusInfo.key !== 'ok' ? 'is-muted' : ''}">${escapeHTML(gloss)}</div>
    ${sourceRows.length ? `
      <div class="reader-source-tags">
        ${sourceRows.map(row => `<span class="reader-source-tag ${row.status}">${escapeHTML(row.label)} · ${escapeHTML(row.statusText)}</span>`).join('')}
      </div>
    ` : ''}
    ${confirmation ? `<p class="reader-panel-confirmation">${escapeHTML(confirmation)}</p>` : ''}
    ${definitions.length ? `
      <div class="reader-panel-definitions">
        ${definitions.map(item => `<p><span>${escapeHTML(item.pos)}</span>${escapeHTML(item.definition)}</p>`).join('')}
      </div>
    ` : ''}
    ${suggestions.length ? `<p class="reader-panel-suggestions">是否想查：${suggestions.map(item => `<b>${escapeHTML(item)}</b>`).join('、')}</p>` : ''}
    ${context ? `
      <div class="reader-panel-context-block">
        <button class="reader-context-audio" type="button" data-speak-sentence="${encodeForAttribute(context)}">${icon('volume')}听语境原句</button>
        <div class="reader-panel-context">${highlightWord(context, word)}</div>
      </div>
    ` : ''}
    ${renderExternalLookupLinks(word, statusInfo.key !== 'ok' || hasSourceError)}
    <div class="reader-panel-actions">
      <button class="btn btn-primary btn-sm" type="button" data-open-reader-word-full="${encodeForAttribute(word)}">查看完整词条${icon('arrow')}</button>
      ${canRetryWord ? `
        <button class="btn btn-ghost btn-sm" type="button" data-retry-word="${encodeForAttribute(word)}">${icon('refresh')}${retryWordLabel}</button>
      ` : ''}
    </div>
  `;
}

function openReaderFullEntry(word) {
  closeReaderWordPanel();
  state.analysisTab = 'words';
  state.ui.wordQuery = word;
  state.ui.wordFilter = 'all';
  state.ui.wordLimit = 60;
  state.ui.openWords.add(word);
  handleNav('analysis');
}

function getModeProgressInfo(type) {
  const session = getSession(type);
  const result = getResult(type);
  if (session && !session.completed) {
    return {
      active: true,
      progress: session.order.length ? Math.round((session.answers.length / session.order.length) * 100) : 0,
      label: `进行中 · ${session.answers.length}/${session.order.length}`,
      result: null
    };
  }
  if (result) {
    return {
      active: false,
      progress: clamp(Math.round(result.accuracy), 0, 100),
      label: `上次 ${Math.round(result.accuracy)}%`,
      result
    };
  }
  return { active: false, progress: 0, label: '尚未开始', result: null };
}

function getMasteryValue() {
  return Math.round(['meaning', 'spelling', 'sentence'].reduce((total, type) => {
    const result = getResult(type);
    return total + (result ? Number(result.accuracy) || 0 : 0);
  }, 0) / 3);
}

function renderDashboard(text) {
  const analysis = getTextAnalysis(text);
  const stats = getDictionaryStats(analysis);
  const stamp = formatDateStamp();
  const testableWords = getTestableWords(analysis);
  const mastery = getMasteryValue();
  const completedModes = ['meaning', 'spelling', 'sentence'].filter(type => Boolean(getResult(type))).length;
  const lookupPercent = stats.total ? Math.round((stats.settled / stats.total) * 100) : 0;
  const contentWords = testableWords.filter(wordEntry => !STOPWORDS.has(wordEntry.word) && wordEntry.word.length > 2);
  const previewWords = (contentWords.length >= 5 ? contentWords : testableWords).slice(0, 5);
  const collocations = getCollocations(analysis);
  const previewCollocations = collocations.slice(0, 4);
  const quoteSentence = analysis.sentences[1]?.text || analysis.sentences[0]?.text || text.raw;
  const modeRows = ['meaning', 'spelling', 'sentence'].map(type => {
    const meta = MODE_META[type];
    const info = getModeProgressInfo(type);
    return `
      <div class="mode-row ${type}">
        <span class="mode-index">${type === 'meaning' ? '01' : type === 'spelling' ? '02' : '03'}</span>
        <div class="mode-row-copy">
          <strong>${meta.title}<span class="mode-pill ${info.result ? 'is-done' : ''}">${info.label}</span></strong>
          <p>${meta.description}</p>
        </div>
        <div class="mode-row-action">
          <div class="mini-progress"><span style="width:${info.progress}%"></span></div>
          <button class="mode-link" type="button" data-go-tests aria-label="前往${meta.title}">${icon('arrow')}</button>
        </div>
      </div>
    `;
  }).join('');

  return `
    <div class="page dashboard-page">
      <header class="dashboard-intro">
        <div>
          <span class="eyebrow">LEARNING DESK</span>
          <h1>读懂，也<em>记住</em>。</h1>
          <p>今天，从一篇值得重读的文章继续。</p>
        </div>
        <div class="date-stamp">
          <span>${stamp.weekday}</span>
          <strong>${stamp.day}</strong>
          <span>${stamp.month} ${stamp.year}</span>
        </div>
      </header>

      <section class="reading-hero">
        <div class="hero-main">
          <span class="hero-kicker">CURRENT READING · 当前精读</span>
          <h2>${escapeHTML(text.title)}</h2>
          <div class="hero-meta">
            <span>${icon('clock')}${formatFullDate(text.createdAt)}</span>
            <span>${icon('book')}${analysis.stats.uniqueWords} 个独立词</span>
            <span>${icon('layers')}${analysis.stats.sentences} 个句子</span>
          </div>
          <div class="hero-actions">
            <button class="btn btn-accent" type="button" data-go-tests>
              进入训练场
              ${icon('arrow')}
            </button>
            <button class="btn btn-outline-light" type="button" data-go-reader>${icon('reader')}阅读原文</button>
            <button class="btn btn-outline-light" type="button" data-go-analysis>查看文本解析</button>
          </div>
          <div class="hero-lookup">
            <div class="lookup-track"><span style="width:${lookupPercent}%"></span></div>
            <small>多源核验 ${stats.settled}/${stats.total}</small>
          </div>
        </div>
        <aside class="hero-aside">
          <div class="mastery-ring" style="--value:${mastery}">
            <div class="mastery-ring-inner">
              <strong>${mastery}<span>%</span></strong>
              <small>training mastery</small>
            </div>
          </div>
          <p>已完成 ${completedModes} / 3 轮训练</p>
          <div class="hero-mini-stats">
            <span><strong>${stats.verified}</strong>词义已收录</span>
            <span><strong>${collocations.length}</strong>处搭配</span>
          </div>
        </aside>
      </section>

      <section class="metric-row">
        <article class="metric-card">
          <span class="metric-icon">${icon('book')}</span>
          <div class="metric-copy"><strong>${analysis.stats.uniqueWords}</strong><span>独立单词</span></div>
        </article>
        <article class="metric-card">
          <span class="metric-icon">${icon('quote')}</span>
          <div class="metric-copy"><strong>${analysis.stats.sentences}</strong><span>完整句子</span></div>
        </article>
        <article class="metric-card">
          <span class="metric-icon">${icon('layers')}</span>
          <div class="metric-copy"><strong>${collocations.length}</strong><span>特殊搭配</span></div>
        </article>
        <article class="metric-card">
          <span class="metric-icon">${icon(stats.errors ? 'alert' : 'check')}</span>
          <div class="metric-copy"><strong>${stats.verified}</strong><span>${stats.pending ? '词义核验中' : stats.missing || stats.errors ? '词义已核验' : '词义已收录'}</span></div>
        </article>
      </section>

      <div class="dashboard-columns">
        <div class="dashboard-main">
          <section class="panel training-panel">
            <div class="panel-head">
              <div>
                <h2>今日训练</h2>
                <p>三种路径，从理解走向记忆。</p>
              </div>
              <button class="text-link" type="button" data-go-tests>全部训练${icon('arrow')}</button>
            </div>
            <div class="mode-rows">${modeRows}</div>
          </section>

          <section class="panel">
            <div class="panel-head">
              <div>
                <h2>搭配拾遗</h2>
                <p>从原文语境里自动拾取的语言组合。</p>
              </div>
              <button class="text-link" type="button" data-go-analysis data-analysis-target="collocations">查看全部${icon('arrow')}</button>
            </div>
            ${previewCollocations.length ? `
              <div class="collocation-list">
                ${previewCollocations.map(item => `
                  <div class="collocation-row">
                    <span class="collocation-dot"></span>
                    <div class="collocation-row-main">
                      <strong>${escapeHTML(item.phrase)}</strong>
                      <span>${item.count} 次</span>
                      <small>${escapeHTML(truncate(analysis.sentences[item.firstSentenceIndex]?.text || '', 78))}</small>
                    </div>
                  </div>
                `).join('')}
              </div>
            ` : `<div class="empty-inline">文本还不足以提取明显搭配，换一篇更长的文章试试。</div>`}
          </section>
        </div>

        <aside class="dashboard-side">
          <section class="panel">
            <div class="panel-head">
              <div>
                <h2>词义速览</h2>
                <p>${previewWords.length ? '先和它们打个照面。' : '多源核验完成后会显示在这里。'}</p>
              </div>
              <button class="text-link" type="button" data-go-analysis data-analysis-target="words">词汇本${icon('arrow')}</button>
            </div>
            ${previewWords.length ? `
              <div class="preview-words">
                ${previewWords.map(wordEntry => `
                  <button class="preview-word" type="button" data-go-analysis data-analysis-target="words" data-focus-word="${encodeForAttribute(wordEntry.word)}">
                    <strong>${escapeHTML(wordEntry.display)}</strong>
                    <span>${escapeHTML(getWordGloss(state.dictionary[wordEntry.word]) || '查询中…')}</span>
                  </button>
                `).join('')}
              </div>
            ` : `<div class="empty-inline">${stats.pending ? '正在为词汇补充释义…' : '暂无已核验词义。'}</div>`}
          </section>

          <section class="side-note-card">
            <span class="note-eyebrow">A LINE TO KEEP</span>
            <p>“${escapeHTML(truncate(quoteSentence, 105))}”</p>
            <small>— 摘选自《${escapeHTML(text.title)}》</small>
          </section>
        </aside>
      </div>
    </div>
  `;
}

function renderAnalysisView(text) {
  const analysis = getTextAnalysis(text);
  const stats = getDictionaryStats(analysis);
  const lookupPercent = stats.total ? Math.round((stats.settled / stats.total) * 100) : 0;
  const collocationCount = getCollocations(analysis).length;
  const tabs = [
    { key: 'words', label: '单词', value: analysis.words.length },
    { key: 'sentences', label: '句子', value: analysis.sentences.length },
    { key: 'collocations', label: '搭配', value: collocationCount }
  ];
  return `
    <div class="page analysis-page">
      <header class="page-head">
        <div>
          <span class="eyebrow">TEXT LAB · 文本解析</span>
          <h1>细节，构成理解。</h1>
          <p>把文章拆成可复习的单元：核验词义，保留语境，拾起那些值得留意的搭配。</p>
        </div>
        <div class="page-head-actions">
          <button class="btn btn-soft" type="button" data-go-reader>${icon('reader')}阅读原文</button>
          <button class="btn btn-primary" type="button" data-go-tests>去训练${icon('arrow')}</button>
        </div>
      </header>

      <section class="analysis-summary">
        <div class="analysis-summary-main">
          <div class="analysis-summary-title">
            <h2>${escapeHTML(text.title)}</h2>
            <span class="mode-pill">${escapeHTML(text.sourceLabel || '粘贴文本')}</span>
          </div>
          <div class="analysis-summary-meta">
            <span>${formatFullDate(text.createdAt)}</span>
            <span>${analysis.stats.uniqueWords} 个独立词</span>
            <span>${analysis.stats.sentences} 个句子</span>
            <span>${collocationCount} 个搭配</span>
          </div>
          <div class="summary-progress" data-analysis-progress>
            <div class="lookup-track"><span style="width:${lookupPercent}%"></span></div>
            <small>多源核验 ${stats.settled}/${stats.total}</small>
          </div>
          <div class="analysis-summary-meta" style="margin-top:6px">
            <span data-analysis-count>${stats.verified} 已核验 · ${stats.missing} 未收录 · ${stats.errors} 待确认</span>
          </div>
        </div>
        <div class="analysis-actions">
          <button class="btn btn-ghost btn-sm" type="button" data-open-import>${icon('plus')}导入新文本</button>
        </div>
      </section>

      <nav class="analysis-tabs" aria-label="文本解析分类">
        ${tabs.map(tab => `
          <button class="analysis-tab ${state.analysisTab === tab.key ? 'is-active' : ''}" type="button" data-analysis-tab="${tab.key}">
            ${escapeHTML(tab.label)}<span>${tab.value}</span>
          </button>
        `).join('')}
      </nav>

      <section class="analysis-panel">
        ${renderAnalysisPanel(analysis, stats)}
      </section>
    </div>
  `;
}

function renderAnalysisPanel(analysis, stats) {
  if (state.analysisTab === 'sentences') {
    return renderSentencesTab(analysis);
  }
  if (state.analysisTab === 'collocations') {
    return renderCollocationsTab(analysis);
  }
  return renderWordsTab(analysis, stats);
}

function renderWordsTab(analysis, stats) {
  return `
    <div class="words-toolbar">
      <div class="words-toolbar-left">
        <div class="search-field">
          ${icon('search')}
          <input class="text-input" id="word-search" type="search" value="${encodeForAttribute(state.ui.wordQuery)}" placeholder="搜索单词或释义" autocomplete="off">
        </div>
        <select class="select-input" id="word-filter" aria-label="筛选单词">
          <option value="all" ${state.ui.wordFilter === 'all' ? 'selected' : ''}>全部状态</option>
          <option value="ok" ${state.ui.wordFilter === 'ok' ? 'selected' : ''}>已核验</option>
          <option value="pending" ${state.ui.wordFilter === 'pending' ? 'selected' : ''}>核验中</option>
          <option value="missing" ${state.ui.wordFilter === 'missing' ? 'selected' : ''}>未收录 / 待确认</option>
        </select>
        <select class="select-input" id="word-sort" aria-label="单词排序">
          <option value="order" ${state.ui.wordSort === 'order' ? 'selected' : ''}>按原文顺序</option>
          <option value="frequency" ${state.ui.wordSort === 'frequency' ? 'selected' : ''}>按出现频率</option>
          <option value="alpha" ${state.ui.wordSort === 'alpha' ? 'selected' : ''}>按字母顺序</option>
        </select>
      </div>
      <div class="words-toolbar-right">
        ${stats.errors ? `<button class="btn btn-ghost btn-sm" type="button" data-retry-failed>${icon('refresh')}重试失败</button>` : ''}
        <span class="words-count" id="word-count-label"></span>
      </div>
    </div>
    <div id="word-results">${renderWordResults(analysis)}</div>
  `;
}

function filterAndSortWords(analysis) {
  const query = normalizeSpaces(state.ui.wordQuery).toLowerCase();
  let words = analysis.words.slice();
  if (query) {
    words = words.filter(entry => {
      const dictionaryEntry = state.dictionary[entry.word];
      const haystack = [
        entry.word,
        dictionaryEntry?.zh || '',
        getPrimaryDefinition(dictionaryEntry)
      ].join(' ').toLowerCase();
      return haystack.includes(query);
    });
  }
  if (state.ui.wordFilter === 'ok') {
    words = words.filter(entry => state.dictionary[entry.word]?.status === 'ok');
  } else if (state.ui.wordFilter === 'pending') {
    words = words.filter(entry => {
      const status = state.dictionary[entry.word]?.status;
      return status !== 'ok' && status !== 'missing' && status !== 'error';
    });
  } else if (state.ui.wordFilter === 'missing') {
    words = words.filter(entry => {
      const status = state.dictionary[entry.word]?.status;
      return status === 'missing' || status === 'error';
    });
  }
  if (state.ui.wordSort === 'frequency') {
    words.sort((left, right) => {
      if (right.frequency !== left.frequency) {
        return right.frequency - left.frequency;
      }
      return left.word.localeCompare(right.word);
    });
  } else if (state.ui.wordSort === 'alpha') {
    words.sort((left, right) => left.word.localeCompare(right.word));
  }
  return words;
}

function renderWordResults(analysis) {
  const filtered = filterAndSortWords(analysis);
  const visible = filtered.slice(0, state.ui.wordLimit);
  const countLabel = $('#word-count-label');
  if (countLabel) {
    countLabel.textContent = `${filtered.length} 个结果`;
  }
  if (!filtered.length) {
    return `
      <div class="empty-panel">
        ${icon('search')}
        <strong>没有匹配的单词</strong>
        <span>试试更短的关键词，或切换筛选条件。</span>
      </div>
    `;
  }
  return `
    <div class="word-grid">
      ${visible.map(entry => renderWordCard(entry, analysis)).join('')}
    </div>
    ${visible.length < filtered.length ? `
      <div class="load-more-row">
        <button class="btn btn-ghost btn-sm" type="button" data-load-more-words>再显示 ${Math.min(60, filtered.length - visible.length)} 个</button>
      </div>
    ` : ''}
  `;
}

function renderWordCard(entry, analysis) {
  const dictionaryEntry = state.dictionary[entry.word];
  const statusInfo = getDictionaryStatusInfo(entry);
  const gloss = getDictionaryGlossDisplay(entry);
  const phonetics = dictionaryEntry?.phonetic ? dictionaryEntry.phonetic : '—';
  const pos = dictionaryEntry?.meanings?.[0]?.pos || '';
  const isOpen = state.ui.openWords.has(entry.word);
  const contexts = getWordContexts(analysis, entry, 2);
  const meanings = dictionaryEntry?.status === 'ok' ? dictionaryEntry.meanings || [] : [];
  const synonyms = Array.from(new Set(meanings.flatMap(meaning => meaning.synonyms || []))).slice(0, 8);
  const suggestions = statusInfo.key === 'missing'
    ? getSimilarWords(entry.word, 3, analysis.words.map(item => item.word))
    : [];
  const statusIcon = statusInfo.icon === 'loader'
    ? spinnerIcon('icon spin-icon')
    : icon(statusInfo.icon);
  const sourceRows = getDictionarySourceRows(dictionaryEntry, entry.word);
  const confirmationText = getConfirmationText(dictionaryEntry);
  const zhSourceLabel = getZhSourceLabel(dictionaryEntry?.zhSource);
  const hasSourceError = AUTHORITATIVE_LOOKUP_SOURCES.some(source => getSourceCheck(dictionaryEntry, source) === 'error');
  const canRetryWord = statusInfo.key === 'missing'
    || statusInfo.key === 'error'
    || (statusInfo.key === 'ok' && !dictionaryEntry?.zh)
    || (statusInfo.key === 'ok' && hasSourceError);
  const retryWordLabel = statusInfo.key === 'ok'
    ? !dictionaryEntry?.zh ? '补充中文释义' : '补查异常来源'
    : '换源复查';

  return `
    <details class="word-card" data-word="${encodeForAttribute(entry.word)}" ${isOpen ? 'open' : ''}>
      <summary>
        <div class="word-title-wrap">
          <div class="word-title">
            <strong>${escapeHTML(entry.display)}</strong>
            ${pos ? `<span class="word-pos">${escapeHTML(pos)}</span>` : ''}
          </div>
          <span class="word-phonetic">${escapeHTML(phonetics)} · ${entry.frequency} 次</span>
        </div>
        <div class="word-gloss ${statusInfo.key !== 'ok' ? 'is-muted' : ''}">${escapeHTML(gloss)}</div>
        <span class="word-status ${statusInfo.key}">${statusIcon}${statusInfo.label}</span>
        <svg class="icon word-chevron" aria-hidden="true"><use href="#i-chevron"></use></svg>
      </summary>
      <div class="word-detail">
        <div class="word-detail-section">
          <div class="detail-label"><span>Lookup sources · 查词来源</span></div>
          <div class="source-check-list">
            ${sourceRows.map(row => `
              <a class="source-check ${row.status}" href="${encodeForAttribute(row.url)}" target="_blank" rel="noopener noreferrer">
                <span><strong>${escapeHTML(row.label)}</strong><small>${escapeHTML(row.kind)}</small></span>
                <em>${escapeHTML(row.statusText)}</em>
              </a>
            `).join('')}
          </div>
          <p class="lookup-confirmation ${statusInfo.key}">${icon(statusInfo.key === 'ok' ? 'check' : statusInfo.key === 'missing' ? 'alert' : statusInfo.key === 'error' ? 'refresh' : 'loader')}${escapeHTML(confirmationText)}</p>
        </div>

        <div class="word-detail-section">
          <div class="detail-label">
            <span>Dictionary</span>
            <button type="button" data-play-word="${encodeForAttribute(entry.word)}" aria-label="朗读 ${encodeForAttribute(entry.word)}">${icon('volume')}</button>
          </div>
          ${meanings.length ? `
            <ul class="meaning-list">
              ${meanings.flatMap(meaning => meaning.definitions.slice(0, 2).map(definition => `
                <li class="meaning-item" data-pos="${encodeForAttribute(meaning.pos)}">
                  ${escapeHTML(definition.definition)}
                  ${definition.example ? `<em>${escapeHTML(definition.example)}</em>` : ''}
                </li>
              `)).join('')}
            </ul>
          ` : dictionaryEntry?.status === 'ok' ? `
            <p class="invalid-suggestions">${dictionaryEntry.dictStatus && dictionaryEntry.dictStatus !== 'checking' ? '英文词典未返回可用释义' : '英文释义正在后台补充'}，当前词义由 ${escapeHTML(zhSourceLabel)} 提供。</p>
          ` : `<p class="invalid-suggestions">${escapeHTML(gloss)}</p>`}
          ${dictionaryEntry?.zh && meanings.length ? `<p class="invalid-suggestions">中文速释 · ${escapeHTML(dictionaryEntry.zh)}</p>` : ''}
          ${synonyms.length ? `<div class="synonym-chips">${synonyms.map(word => `<span>${escapeHTML(word)}</span>`).join('')}</div>` : ''}
          ${suggestions.length ? `
            <p class="invalid-suggestions">是否想查：${suggestions.map(word => `<b>${escapeHTML(word)}</b>`).join('、')}</p>
          ` : ''}
        </div>

        ${contexts.length ? `
          <div class="word-detail-section">
            <div class="detail-label"><span>In context</span></div>
            ${contexts.map(context => `<div class="context-item">${highlightWord(context.text, entry.word)}</div>`).join('')}
          </div>
        ` : ''}

        ${renderExternalLookupLinks(entry.word, statusInfo.key !== 'ok' || hasSourceError)}

        <div class="word-detail-actions">
          ${canRetryWord ? `
            <button class="detail-link" type="button" data-retry-word="${encodeForAttribute(entry.word)}">${icon('refresh')}${retryWordLabel}</button>
          ` : ''}
        </div>
      </div>
    </details>
  `;
}

function updateWordResults() {
  const analysis = getActiveAnalysis();
  const container = $('#word-results');
  if (!analysis || !container || state.analysisTab !== 'words' || state.view !== 'analysis') {
    return;
  }
  container.innerHTML = renderWordResults(analysis);
}

function renderSentencesTab(analysis) {
  if (!analysis.sentences.length) {
    return `<div class="empty-panel">${icon('quote')}<strong>没有识别到完整句子</strong><span>换一段带有标点的英文原文试试。</span></div>`;
  }
  const visible = analysis.sentences.slice(0, state.ui.sentenceLimit);
  return `
    <ol class="sentence-list">
      ${visible.map(sentence => `
        <li class="sentence-item" data-sentence-index="${sentence.index}">
          <span class="sentence-number">${String(sentence.index + 1).padStart(2, '0')}</span>
          <div class="sentence-body">
            <p>${escapeHTML(sentence.text)}</p>
            <div class="sentence-meta">
              <span>${sentence.wordCount} 个单词</span>
            </div>
          </div>
          <button class="sentence-play" type="button" data-speak-sentence="${encodeForAttribute(sentence.text)}" aria-label="朗读这句话">${icon('play')}</button>
        </li>
      `).join('')}
    </ol>
    ${visible.length < analysis.sentences.length ? `
      <div class="load-more-row">
        <button class="btn btn-ghost btn-sm" type="button" data-load-more-sentences>再显示 ${Math.min(30, analysis.sentences.length - visible.length)} 句</button>
      </div>
    ` : ''}
  `;
}

function renderCollocationsTab(analysis) {
  const collocations = getCollocations(analysis);
  if (!collocations.length) {
    return `<div class="empty-panel">${icon('layers')}<strong>暂未发现明显搭配</strong><span>通常需要更长的文本，才能看见重复出现或结构鲜明的词组。</span></div>`;
  }
  return `
    <div class="collocation-grid">
      ${collocations.map(item => {
        const sentence = analysis.sentences[item.firstSentenceIndex]?.text || '';
        const type = item.patternLabel || (item.isPhrasal ? '短语动词' : `${item.length} 词组合`);
        return `
          <article class="collocation-card">
            <div class="collocation-top">
              <h3 class="collocation-phrase">${escapeHTML(item.phrase)}</h3>
              <span class="collocation-count">${item.count} 次</span>
            </div>
            <p class="collocation-example">${highlightPhrase(sentence, item.phrase)}</p>
            <div class="collocation-footer">
              <span class="collocation-type">${escapeHTML(type)}</span>
              <button class="collocation-audio" type="button" data-speak-phrase="${encodeForAttribute(item.phrase)}" aria-label="朗读 ${encodeForAttribute(item.phrase)}">${icon('volume')}</button>
            </div>
          </article>
        `;
      }).join('')}
    </div>
  `;
}

function renderTestsView(text) {
  const analysis = getTextAnalysis(text);
  const stats = getDictionaryStats(analysis);
  const testableWords = getTestableWords(analysis);
  const pending = stats.pending > 0;
  const completedModes = ['meaning', 'spelling', 'sentence'].filter(type => Boolean(getResult(type))).length;
  const status = pending
    ? {
        icon: spinnerIcon('icon spin-icon'),
        title: '正在准备可测试的词汇',
        copy: `多源核验 ${stats.settled} / ${stats.total}，完成后词义与拼写训练会自动开放。`,
        right: `${Math.round((stats.settled / Math.max(1, stats.total)) * 100)}%`
      }
    : stats.errors
      ? {
          icon: icon('alert'),
          title: '有部分词义尚未确认',
          copy: `${stats.errors} 个词未达到二重确认条件，可换源复查，不影响其他词进入训练。`,
          right: `${stats.verified} 已就绪`
        }
      : {
          icon: icon('check'),
          title: '词汇准备完毕',
          copy: `${stats.verified} 个单词已通过多源核验${stats.missing ? `，${stats.missing} 个经二重确认未收录` : ''}，${analysis.sentences.length} 个句子可进入翻译训练。`,
          right: `${stats.verified} 词`
        };

  const cards = ['meaning', 'spelling', 'sentence'].map(type => {
    const meta = MODE_META[type];
    const info = getModeProgressInfo(type);
    const count = type === 'sentence' ? analysis.sentences.length : testableWords.length;
    const blocked = type !== 'sentence' && (pending || testableWords.length === 0);
    const disabled = type === 'sentence' ? analysis.sentences.length === 0 : blocked;
    const label = info.active ? '继续训练' : info.result ? '再练一次' : '开始训练';
    const buttonLabel = disabled
      ? type === 'sentence' ? '暂无可练句子' : pending ? '词典准备中' : '暂无可练单词'
      : label;
    const secondary = info.active
      ? `已完成 ${getSession(type).answers.length} / ${getSession(type).order.length}`
      : info.result
        ? `${type === 'sentence' ? '上次自评' : '上次正确率'} ${Math.round(info.result.accuracy)}%`
        : type === 'sentence' ? '参考译文在线生成' : '选项每次随机排序';
    return `
      <article class="test-card" data-mode="${type}">
        <div class="test-card-top">
          <span class="test-number">${type === 'meaning' ? '01' : type === 'spelling' ? '02' : '03'}</span>
          <span class="test-icon">${icon(meta.icon)}</span>
        </div>
        <h2>${meta.title}</h2>
        <p class="test-subtitle">${meta.subtitle}</p>
        <p class="test-card-description">${meta.description}</p>
        <div class="test-card-meta">
          <strong>${count}</strong>
          <span>${meta.countLabel}</span>
          <span style="margin-left:auto">${secondary}</span>
        </div>
        <div class="test-progress"><span style="width:${info.progress}%"></span></div>
        <div class="test-card-bottom">
          <button class="btn ${disabled ? 'btn-soft' : 'btn-primary'}" type="button" data-start-test="${type}" ${disabled ? 'disabled' : ''}>
            ${buttonLabel}
            ${disabled ? '' : icon('arrow')}
          </button>
          ${info.active ? `<button class="text-link restart-link" type="button" data-reset-active-test="${type}">重新开始</button>` : ''}
        </div>
      </article>
    `;
  }).join('');

  return `
    <div class="page tests-page">
      <header class="page-head">
        <div>
          <span class="eyebrow">PRACTICE ROOM · 训练场</span>
          <h1>把理解，变成<em>记忆</em>。</h1>
          <p>词义、拼写、翻译三种练习，依次调用你的理解、辨析与表达。每道题的选项都会重新洗牌。</p>
        </div>
        <div class="page-head-actions">
          <span class="mode-pill is-done">${completedModes} / 3 模式已完成</span>
        </div>
      </header>

      <section class="tests-status">
        <div class="tests-status-copy">
          <span class="status-orb">${status.icon}</span>
          <div>
            <strong>${status.title}</strong>
            <p>${status.copy}</p>
          </div>
        </div>
        <div class="tests-status-right">
          <strong>${status.right}</strong>
          ${stats.errors ? `<button class="btn btn-ghost btn-sm" type="button" data-retry-failed>${icon('refresh')}重试</button>` : ''}
        </div>
      </section>

      <div class="test-grid">${cards}</div>

      <div class="test-note">
        ${icon('spark')}
        <p><strong>训练说明：</strong>词义题按原文顺序推进，每次由正确词义与 19 个随机词义组成 20 个选项；拼写题随机抽取词义且本轮不重复，正确单词会与 19 个拼写相近的单词随机排序；翻译题按句子顺序进行，参考译文由在线翻译服务生成，请结合自身表达完成自评。查词会依次尝试 Youdao、金山词霸与 Free Dictionary，未收录词至少由两个来源一致确认后才标记。训练进度会自动保存在本机。</p>
      </div>
    </div>
  `;
}

function getSessionQuestion(session) {
  if (!session || session.completed) {
    return null;
  }
  if (session.currentQuestion) {
    return session.currentQuestion;
  }
  const analysis = getTextAnalysis(getActiveText());
  if (!analysis) {
    return null;
  }
  if (session.type === 'meaning') {
    session.currentQuestion = buildMeaningQuestion(session, analysis);
  } else if (session.type === 'spelling') {
    session.currentQuestion = buildSpellingQuestion(session, analysis);
  } else {
    session.currentQuestion = buildSentenceQuestion(session, analysis);
  }
  return session.currentQuestion;
}

function getCorrectMeaningLanguage(dictionaryEntry) {
  return getChineseGloss(dictionaryEntry) ? 'zh' : 'en';
}

function buildMeaningQuestion(session, analysis) {
  const word = session.order[session.index];
  const entry = analysis.wordMap.get(word);
  const dictionaryEntry = state.dictionary[word];
  const language = getCorrectMeaningLanguage(dictionaryEntry);
  const correctText = language === 'zh'
    ? getChineseGloss(dictionaryEntry)
    : getEnglishGloss(dictionaryEntry);
  const textPool = [];
  const seen = new Set([normalizeSpaces(correctText).toLowerCase()]);

  analysis.words.forEach(wordEntry => {
    if (wordEntry.word === word) {
      return;
    }
    const item = state.dictionary[wordEntry.word];
    if (item?.status !== 'ok') {
      return;
    }
    const label = language === 'zh' ? getChineseGloss(item) : getEnglishGloss(item);
    const key = normalizeSpaces(label).toLowerCase();
    if (label && !seen.has(key)) {
      seen.add(key);
      textPool.push(label);
    }
  });

  const distractors = sample(textPool, Math.min(19, textPool.length));
  if (distractors.length < 19) {
    const fallbackPool = [];
    FALLBACK_MEANINGS.forEach(item => {
      const label = language === 'zh' ? `${item.pos} ${item.zh}` : `${item.pos} ${item.en}`;
      const key = normalizeSpaces(label).toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        fallbackPool.push(label);
      }
    });
    distractors.push(...sample(fallbackPool, 19 - distractors.length));
  }
  const options = shuffle([
    { text: correctText, correct: true },
    ...distractors.map(text => ({ text, correct: false }))
  ]);
  return {
    kind: 'meaning',
    key: word,
    word,
    display: entry?.display || word,
    phonetic: dictionaryEntry?.phonetic || '',
    audio: dictionaryEntry?.audio || '',
    language,
    correctText,
    options,
    gloss: getWordGloss(dictionaryEntry),
    definition: getPrimaryDefinition(dictionaryEntry),
    context: getFirstContext(analysis, word),
    sentenceNumber: (entry?.firstSentenceIndex ?? 0) + 1,
    frequency: entry?.frequency || 1
  };
}

function buildSpellingQuestion(session, analysis) {
  const word = session.order[session.index];
  const entry = analysis.wordMap.get(word);
  const dictionaryEntry = state.dictionary[word];
  const meaning = getWordGloss(dictionaryEntry);
  const similarWords = getSimilarWords(word, 19, [
    ...analysis.words.map(item => item.word),
    ...FALLBACK_MEANINGS.map(item => item.word)
  ]);
  const options = shuffle([
    { text: word, correct: true },
    ...similarWords.map(text => ({ text, correct: false }))
  ]);
  return {
    kind: 'spelling',
    key: word,
    word,
    display: entry?.display || word,
    meaning,
    options,
    gloss: getWordGloss(dictionaryEntry),
    definition: getPrimaryDefinition(dictionaryEntry),
    phonetic: dictionaryEntry?.phonetic || '',
    audio: dictionaryEntry?.audio || '',
    context: getFirstContext(analysis, word),
    sentenceNumber: (entry?.firstSentenceIndex ?? 0) + 1,
    frequency: entry?.frequency || 1
  };
}

function buildSentenceQuestion(session, analysis) {
  const sentenceIndex = session.order[session.index];
  const sentence = analysis.sentences[sentenceIndex];
  return {
    kind: 'sentence',
    key: String(sentenceIndex),
    sentenceIndex,
    sentence: sentence?.text || '',
    wordCount: sentence?.wordCount || 0,
    revealed: false,
    loading: false,
    reference: '',
    error: '',
    wasFetched: false
  };
}

function getCurrentAnswer(session) {
  const question = session?.currentQuestion;
  if (!question) {
    return null;
  }
  return session.answers.find(answer => answer.key === question.key) || null;
}

function getSessionCorrectCount(session) {
  return session.answers.filter(answer => answer.correct).length;
}

function startTest(type, options = {}) {
  const text = getActiveText();
  const analysis = getActiveAnalysis();
  if (!text || !analysis) {
    showToast('请先导入一篇英文原文。', { type: 'error' });
    return;
  }
  const meta = MODE_META[type];
  const existing = getSession(type);
  if (existing && !existing.completed && !options.restart) {
    state.activeSessionType = type;
    state.view = 'session';
    renderApp();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  const stats = getDictionaryStats(analysis);
  if (type !== 'sentence' && stats.pending > 0) {
    showToast('词典还在核验词汇，稍等片刻就能开始。');
    return;
  }
  let order = [];
  if (type === 'meaning') {
    order = getTestableWords(analysis).map(wordEntry => wordEntry.word);
  } else if (type === 'spelling') {
    order = shuffle(getTestableWords(analysis).map(wordEntry => wordEntry.word));
  } else {
    order = analysis.sentences.map(sentence => sentence.index);
  }
  if (!order.length) {
    showToast(type === 'sentence' ? '这篇文本还没有可练习的完整句子。' : '还没有通过多源核验的可练单词。', { type: 'error' });
    return;
  }
  const session = {
    type,
    textId: text.id,
    order,
    index: 0,
    answers: [],
    currentQuestion: null,
    draft: '',
    startedAt: Date.now(),
    completed: false,
    completedAt: null
  };
  getSessionsForText()[type] = session;
  state.activeSessionType = type;
  state.view = 'session';
  saveSessions();
  renderApp();
  window.scrollTo({ top: 0, behavior: 'smooth' });
  showToast(`${meta.title}已开始，共 ${order.length} 题。`);
}

function renderSessionView() {
  const session = getActiveSession();
  if (!session) {
    return renderNoTextView('tests');
  }
  if (session.completed) {
    return renderSessionComplete(session);
  }
  const meta = MODE_META[session.type];
  const question = getSessionQuestion(session);
  if (!question) {
    return `<div class="page"><div class="empty-panel">${icon('alert')}<strong>题目加载失败</strong><span>请退出后重新开始训练。</span></div></div>`;
  }
  const answer = getCurrentAnswer(session);
  const questionNumber = session.index + 1;
  const total = session.order.length;
  const correctCount = getSessionCorrectCount(session);
  const wrongCount = session.answers.length - correctCount;
  const progress = Math.round(((session.index + (answer ? 1 : 0)) / total) * 100);
  const body = session.type === 'sentence'
    ? renderSentenceSessionBody(session, question, answer)
    : renderWordSessionBody(session, question, answer);
  return `
    <div class="page trainer-shell" data-session-type="${session.type}">
      <header class="trainer-head">
        <button class="trainer-exit" type="button" data-exit-session>${icon('arrow-left')}退出训练</button>
        <div class="trainer-title">
          <strong>${meta.title}</strong>
          <span>${meta.eyebrow}</span>
        </div>
        <div class="trainer-score">
          <span>${icon('check')}${correctCount}</span>
          <span>${icon('x')}${wrongCount}</span>
        </div>
      </header>
      <div class="trainer-progress"><span style="width:${progress}%"></span></div>
      ${body}
    </div>
  `;
}

function renderWordSessionBody(session, question, answer) {
  const meta = MODE_META[session.type];
  const isSpelling = question.kind === 'spelling';
  const questionNumber = session.index + 1;
  const total = session.order.length;
  const optionButtons = question.options.map((option, index) => {
    const classes = ['option'];
    if (answer) {
      if (option.correct) {
        classes.push('is-correct');
      } else if (index === answer.selectedIndex) {
        classes.push('is-wrong');
      } else {
        classes.push('is-dimmed');
      }
    }
    return `
      <button class="${classes.join(' ')}" type="button" data-option-index="${index}" ${answer ? 'disabled' : ''}>
        <span class="option-letter">${LETTERS[index]}</span>
        <span class="option-text">${escapeHTML(option.text)}</span>
      </button>
    `;
  }).join('');

  const prompt = isSpelling ? `
    <div class="question-kicker">拼写辨析 · ${questionNumber} / ${total}</div>
    <div class="question-instruction">根据下面的词义，选出拼写正确的单词</div>
    <div class="question-meaning">${escapeHTML(question.meaning)}</div>
    <div class="question-meta">
      <span>${icon('shuffle')}选项由 19 个拼写相近的词组成</span>
      <span>${icon('layers')}原文第 ${question.sentenceNumber} 句附近</span>
    </div>
  ` : `
    <div class="question-kicker">词义选择 · ${questionNumber} / ${total}</div>
    <h2 class="question-word">${escapeHTML(question.display)}</h2>
    <div class="question-audio-row">
      <button class="audio-button" type="button" data-play-question-audio aria-label="朗读单词">${icon('volume')}</button>
      <span>${escapeHTML(question.phonetic || '点击朗读')}</span>
    </div>
    <p class="question-instruction">选择最贴近它的词义</p>
    <div class="question-meta">
      <span>${icon('book')}原文第 ${question.sentenceNumber} 句附近</span>
      <span>${icon('layers')}共出现 ${question.frequency} 次</span>
    </div>
  `;

  const feedback = answer ? renderAnswerPanel(session, question, answer) : '';

  return `
    <section class="question-card ${isSpelling ? 'is-spelling-question' : ''}" data-question-kind="${question.kind}">
      ${prompt}
    </section>
    <div class="options-label">
      <strong>${isSpelling ? '选择正确拼写' : '选择词义'}</strong>
      <span>${isSpelling ? '20 个选项 · 随机排序' : '20 个选项 · 来自本文与词义池'}</span>
    </div>
    <div class="option-grid ${isSpelling ? 'spelling-options' : 'meaning-options'}" aria-label="${isSpelling ? '拼写选项' : '词义选项'}">
      ${optionButtons}
    </div>
    ${feedback}
  `;
}

function renderAnswerPanel(session, question, answer) {
  const isCorrect = answer.correct;
  const total = session.order.length;
  const isLast = session.index >= total - 1;
  const nextLabel = isLast ? '查看本轮结果' : '下一题';
  const bannerTitle = isCorrect ? '答对了' : '正确答案已标出';
  const bannerCopy = isCorrect
    ? '把它放回原文语境里，再读一遍，会记得更牢。'
    : `你选择了「${answer.selectedText || '—'}」。对照正确答案，再看一眼原文。`;
  return `
    <section class="answer-panel ${isCorrect ? 'correct' : 'wrong'}">
      <div class="answer-banner">
        <span class="answer-banner-icon">${icon(isCorrect ? 'check' : 'alert')}</span>
        <div>
          <strong>${bannerTitle}</strong>
          <p>${escapeHTML(bannerCopy)}</p>
        </div>
      </div>
      <div class="answer-detail">
        <div class="answer-word-line">
          <strong>${escapeHTML(question.display)}</strong>
          <span>${escapeHTML(question.phonetic || '')}</span>
          <span>${escapeHTML(question.definition || question.gloss || '')}</span>
        </div>
        ${question.language === 'zh' && question.definition ? `<p class="answer-definition">${escapeHTML(question.correctText)}</p>` : ''}
        ${question.context ? `<div class="answer-context">${highlightWord(question.context, question.word)}</div>` : ''}
        <div class="answer-footer">
          <span class="keyboard-hint">按 <kbd>Enter</kbd> 继续</span>
          <button class="btn btn-primary" type="button" data-next-question>${nextLabel}${icon('arrow')}</button>
        </div>
      </div>
    </section>
  `;
}

function renderSentenceSessionBody(session, question, answer) {
  const total = session.order.length;
  const questionNumber = session.index + 1;
  const draftValue = session.draft || '';
  const referenceVisible = question.revealed || Boolean(answer);
  const reference = question.reference || '';
  const isLast = session.index >= total - 1;
  return `
    <article class="translation-card" data-question-kind="sentence">
      <div class="translation-kicker-row">
        <span class="question-kicker">句子翻译 · ${questionNumber} / ${total}</span>
        <span class="mode-pill">${question.wordCount} words</span>
      </div>
      <blockquote class="translation-source">${escapeHTML(question.sentence)}</blockquote>
      <div class="translation-meta">
        <button class="audio-button" type="button" data-speak-sentence="${encodeForAttribute(question.sentence)}" aria-label="朗读原句">${icon('play')}</button>
        <span>先读懂，再写下你的中文表达。</span>
      </div>

      <div class="translation-input-wrap">
        <label for="translation-input">你的翻译 <span>${referenceVisible ? '已提交' : '需要对照参考译文'}</span></label>
        <textarea class="text-area" id="translation-input" placeholder="在这里写下你的中文翻译…" ${referenceVisible ? 'readonly' : ''} ${question.loading ? 'disabled' : ''}>${escapeHTML(draftValue)}</textarea>
      </div>

      ${!referenceVisible ? `
        <div class="translation-actions">
          <p>提交后会获取在线参考译文，并由你自评。</p>
          <button class="btn btn-primary" type="button" data-submit-translation>
            对照参考译文
            ${icon('arrow')}
          </button>
        </div>
      ` : ''}

      ${referenceVisible ? `
        <div class="reference-panel">
          <div class="reference-head">${icon('languages')}REFERENCE TRANSLATION</div>
          ${question.loading ? `
            <div class="reference-loading">${spinnerIcon('icon spin-icon')}正在获取参考译文…</div>
          ` : question.error ? `
            <div class="reference-loading">
              ${icon('alert')}参考译文暂时不可用。你可以重试，也可以直接完成自评。
              <button class="btn btn-ghost btn-sm" type="button" data-retry-reference>${icon('refresh')}重试</button>
            </div>
          ` : `
            <p class="reference-text">${nl2br(reference)}</p>
            <p class="reference-note">参考译文由 MyMemory 在线翻译生成，仅作学习参考。</p>
          `}
          <div class="self-eval ${answer ? 'is-locked' : ''}">
            <div class="self-eval-copy">
              <strong>${answer ? '本轮句子已完成自评' : '对照参考译文，你的表达如何？'}</strong>
              <span>${answer ? '自评结果会进入本轮统计。' : '没有唯一答案，关注意思是否准确、表达是否自然。'}</span>
            </div>
            <div class="self-eval-actions">
              <button class="eval-button accurate ${answer?.rating === 'accurate' ? 'is-selected' : ''}" type="button" data-self-eval="accurate" ${answer ? 'disabled' : ''}>${icon('check')}基本准确</button>
              <button class="eval-button review ${answer?.rating === 'review' ? 'is-selected' : ''}" type="button" data-self-eval="review" ${answer ? 'disabled' : ''}>${icon('refresh')}需要复习</button>
            </div>
          </div>
          ${answer ? `
            <div class="answer-footer">
              <span class="keyboard-hint">按 <kbd>Enter</kbd> 继续</span>
              <button class="btn btn-primary" type="button" data-next-question>${isLast ? '查看本轮结果' : '下一句'}${icon('arrow')}</button>
            </div>
          ` : ''}
        </div>
      ` : ''}
    </article>
  `;
}

function renderSessionComplete(session) {
  const meta = MODE_META[session.type];
  const total = session.order.length;
  const correct = session.answers.filter(answer => answer.correct).length;
  const review = session.answers.filter(answer => !answer.correct);
  const accuracy = total ? Math.round((correct / total) * 100) : 0;
  const text = getActiveText();
  const analysis = getActiveAnalysis();
  const reviewItems = review.slice(0, 6).map(answer => {
    if (session.type === 'sentence') {
      const sentence = analysis?.sentences[answer.sentenceIndex]?.text || '';
      return `<li><strong>${answer.rating === 'review' ? '需复习' : '已完成'}</strong><span>${escapeHTML(truncate(sentence, 70))}</span></li>`;
    }
    const dictionaryEntry = state.dictionary[answer.key];
    return `<li><strong>${escapeHTML(answer.key)}</strong><span>${escapeHTML(getWordGloss(dictionaryEntry) || '—')}</span></li>`;
  }).join('');
  return `
    <div class="page trainer-shell">
      <header class="trainer-head">
        <button class="trainer-exit" type="button" data-exit-session>${icon('arrow-left')}返回训练场</button>
        <div class="trainer-title">
          <strong>${meta.title}</strong>
          <span>SESSION COMPLETE</span>
        </div>
        <div class="trainer-score">
          <span>${icon('check')}${correct}</span>
          <span>${icon('x')}${total - correct}</span>
        </div>
      </header>
      <section class="session-complete">
        <span class="complete-mark">${icon('spark')}</span>
        <h2>这一轮完成了。</h2>
        <p>${escapeHTML(text?.title || '当前文本')} · ${meta.title}</p>
        <div class="complete-stats">
          <div class="complete-stat"><strong>${total}</strong><span>完成题目</span></div>
          <div class="complete-stat"><strong>${correct}</strong><span>${session.type === 'sentence' ? '自评准确' : '答对'}</span></div>
          <div class="complete-stat"><strong>${accuracy}%</strong><span>${session.type === 'sentence' ? '自评准确率' : '正确率'}</span></div>
        </div>
        ${review.length ? `
          <div class="review-list">
            <h3>值得再看一眼</h3>
            <ul>${reviewItems}${review.length > 6 ? `<li><strong>+${review.length - 6}</strong><span>还有更多待复习内容</span></li>` : ''}</ul>
          </div>
        ` : `<p class="empty-inline">整轮表现得非常稳，继续保持。</p>`}
        <div class="complete-actions">
          <button class="btn btn-primary" type="button" data-restart-test="${session.type}">${icon('refresh')}再练一次</button>
          <button class="btn btn-soft" type="button" data-exit-session>返回训练场</button>
          <button class="btn btn-ghost" type="button" data-go-analysis>查看文本解析</button>
        </div>
      </section>
    </div>
  `;
}

function handlePendingFeedbackScroll() {
  if (!runtime.feedbackScrollPending) {
    return;
  }
  runtime.feedbackScrollPending = false;
  window.setTimeout(() => {
    const panel = $('.answer-panel');
    if (panel) {
      panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, 40);
}

function selectOption(index) {
  const session = getActiveSession();
  if (!session || session.completed) {
    return;
  }
  const question = getSessionQuestion(session);
  if (!question || question.kind === 'sentence') {
    return;
  }
  if (getCurrentAnswer(session)) {
    return;
  }
  const option = question.options[index];
  if (!option) {
    return;
  }
  session.answers.push({
    key: question.key,
    selectedIndex: index,
    selectedText: option.text,
    correct: Boolean(option.correct),
    at: Date.now()
  });
  saveSessions();
  runtime.feedbackScrollPending = true;
  renderApp();
  handlePendingFeedbackScroll();
}

function advanceSession() {
  const session = getActiveSession();
  if (!session || session.completed) {
    return;
  }
  if (!getCurrentAnswer(session)) {
    return;
  }
  if (session.index >= session.order.length - 1) {
    completeSession(session);
    return;
  }
  session.index += 1;
  session.currentQuestion = null;
  session.draft = '';
  saveSessions();
  renderApp();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function completeSession(session) {
  session.completed = true;
  session.completedAt = Date.now();
  const correct = session.answers.filter(answer => answer.correct).length;
  const total = session.order.length;
  const accuracy = total ? (correct / total) * 100 : 0;
  if (!state.results[state.activeId]) {
    state.results[state.activeId] = {};
  }
  state.results[state.activeId][session.type] = {
    type: session.type,
    correct,
    total,
    accuracy,
    completedAt: session.completedAt
  };
  saveResults();
  saveSessions();
  renderApp();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function submitTranslation() {
  const session = getActiveSession();
  if (!session || session.type !== 'sentence' || session.completed) {
    return;
  }
  const question = getSessionQuestion(session);
  if (!question || question.revealed) {
    return;
  }
  const textarea = $('#translation-input');
  const draft = textarea ? textarea.value : session.draft;
  if (!normalizeSpaces(draft)) {
    showToast('先写下你的翻译，再对照参考译文。');
    if (textarea) {
      textarea.focus();
    }
    return;
  }
  session.draft = draft;
  question.revealed = true;
  question.loading = true;
  question.error = '';
  saveSessions();
  renderApp({ preserveScroll: true });
  await loadReferenceForQuestion(question);
}

async function retryReference() {
  const session = getActiveSession();
  if (!session || session.type !== 'sentence') {
    return;
  }
  const question = getSessionQuestion(session);
  if (!question) {
    return;
  }
  question.loading = true;
  question.error = '';
  saveSessions();
  renderApp({ preserveScroll: true });
  await loadReferenceForQuestion(question);
}

async function loadReferenceForQuestion(question) {
  try {
    const reference = await translateSentence(question.sentence);
    question.reference = reference;
    question.error = '';
    question.wasFetched = true;
  } catch (error) {
    question.error = '参考译文暂时不可用';
    question.reference = '';
  } finally {
    question.loading = false;
    saveSessions();
    if (state.view === 'session') {
      renderApp({ preserveScroll: true });
      const panel = $('.reference-panel');
      if (panel) {
        panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }
  }
}

function rateTranslation(rating) {
  const session = getActiveSession();
  if (!session || session.type !== 'sentence' || session.completed) {
    return;
  }
  const question = getSessionQuestion(session);
  if (!question || !question.revealed || getCurrentAnswer(session)) {
    return;
  }
  session.answers.push({
    key: question.key,
    sentenceIndex: question.sentenceIndex,
    rating,
    correct: rating === 'accurate',
    selectedText: session.draft,
    at: Date.now()
  });
  saveSessions();
  renderApp({ preserveScroll: true });
}

function exitSession() {
  saveSessions();
  state.activeSessionType = null;
  state.view = 'tests';
  renderApp();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderImportSampleChips() {
  const container = $('#sample-chips');
  if (!container) {
    return;
  }
  container.innerHTML = SAMPLES.map(sample => `
    <button class="sample-chip" type="button" data-sample-id="${sample.id}">${escapeHTML(sample.title)}</button>
  `).join('');
}

function setImportStats() {
  const textarea = $('#import-text');
  const stats = $('#import-stats');
  if (!textarea || !stats) {
    return;
  }
  const text = textarea.value;
  const words = countEnglishWords(text);
  stats.textContent = `${words} 词 · ${text.length} 字符`;
}

function resetImportForm() {
  const form = $('#import-form');
  if (form) {
    form.reset();
  }
  state.importContext = null;
  state.importFile = null;
  state.importBusy = false;
  const title = $('#import-title');
  const text = $('#import-text');
  const fileStatus = $('#file-status');
  const error = $('#import-error');
  if (title) {
    title.value = '';
  }
  if (text) {
    text.value = '';
  }
  if (fileStatus) {
    fileStatus.hidden = true;
    fileStatus.className = 'file-status';
    fileStatus.innerHTML = '';
  }
  if (error) {
    error.hidden = true;
    error.textContent = '';
  }
  const submit = $('#import-submit');
  if (submit) {
    submit.disabled = false;
    submit.classList.remove('is-loading');
    submit.innerHTML = '<span>开始解析</span><svg class="icon"><use href="#i-arrow"></use></svg>';
  }
  const dropZone = $('#drop-zone');
  if (dropZone) {
    dropZone.classList.remove('is-loading', 'is-dragging');
  }
  setImportStats();
}

function openImportModal(options = {}) {
  resetImportForm();
  const modal = $('#import-modal');
  if (!modal) {
    return;
  }
  if (options.sampleId) {
    const sample = SAMPLES.find(item => item.id === options.sampleId);
    if (sample) {
      const title = $('#import-title');
      const textarea = $('#import-text');
      if (title) {
        title.value = sample.title;
      }
      if (textarea) {
        textarea.value = sample.text;
      }
      state.importContext = { label: `示例文章 · ${sample.label}` };
      setImportStats();
    }
  }
  if (!modal.open) {
    modal.showModal();
  }
  window.setTimeout(() => {
    if (options.sampleId) {
      $('#import-text')?.focus();
    } else {
      $('#import-title')?.focus();
    }
  }, 30);
}

function closeImportModal() {
  const modal = $('#import-modal');
  if (modal?.open && !state.importBusy) {
    modal.close();
  }
}

function getStoredDataSize() {
  let bytes = 0;
  Object.values(STORAGE_KEYS).forEach(key => {
    try {
      const value = localStorage.getItem(key);
      if (value) {
        bytes += new Blob([value]).size;
      }
    } catch (error) {
      return;
    }
  });
  return bytes;
}

function formatStorageBytes(bytes) {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getTrainingRecordCount() {
  const completed = Object.values(state.results).reduce((total, bucket) => {
    return total + (bucket && typeof bucket === 'object' ? Object.keys(bucket).length : 0);
  }, 0);
  const active = Object.values(state.sessions).reduce((total, bucket) => {
    if (!bucket || typeof bucket !== 'object') {
      return total;
    }
    return total + Object.values(bucket).filter(session => session && !session.completed).length;
  }, 0);
  return completed + active;
}

function renderStorageOverview() {
  const container = $('#storage-overview');
  if (!container) {
    return;
  }
  const analysisCount = Object.keys(state.analysisSnapshots).length;
  const sentenceCount = Object.values(state.analysisSnapshots).reduce((total, snapshot) => {
    return total + (Array.isArray(snapshot?.sentences) ? snapshot.sentences.length : 0);
  }, 0);
  const dictionaryCount = Object.keys(state.dictionary).length;
  const trainingCount = getTrainingRecordCount();
  const size = getStoredDataSize();
  container.innerHTML = `
    <div class="storage-stat"><strong>${state.texts.length}</strong><span>篇文章</span></div>
    <div class="storage-stat"><strong>${analysisCount}</strong><span>份文本解析</span></div>
    <div class="storage-stat"><strong>${dictionaryCount}</strong><span>条词义缓存</span></div>
    <div class="storage-stat"><strong>${trainingCount}</strong><span>条训练记录</span></div>
    <p class="storage-overview-note">已生成 ${sentenceCount} 个句子解析，当前占用约 ${formatStorageBytes(size)}。文章、词义、搭配、翻译和训练进度均写入当前浏览器的本地存储；查词时仅发送单词，句子翻译时会发送对应句子到在线服务。</p>
  `;
}

function resetClearConfirmation() {
  const confirmation = $('#clear-confirmation');
  if (!confirmation) {
    return;
  }
  confirmation.hidden = true;
  confirmation.innerHTML = '';
}

function openClearHistoryModal() {
  renderStorageOverview();
  resetClearConfirmation();
  closeSidebar();
  const modal = $('#clear-modal');
  if (modal && !modal.open) {
    modal.showModal();
  }
}

function closeClearHistoryModal() {
  const modal = $('#clear-modal');
  if (modal?.open) {
    modal.close();
  }
  resetClearConfirmation();
}

function showClearConfirmation(scope) {
  const confirmation = $('#clear-confirmation');
  if (!confirmation || !['learning', 'all'].includes(scope)) {
    return;
  }
  const isAll = scope === 'all';
  confirmation.hidden = false;
  confirmation.innerHTML = `
    <strong>${isAll ? '确认清除全部本地数据？' : '确认清除全部学习记录？'}</strong>
    <p>${isAll
      ? '文章、句子解析、搭配、词典缓存、参考译文和所有训练记录都会被删除，页面将回到初始状态。此操作不可恢复。'
      : '所有训练成绩、进行中的训练和参考译文缓存会被移除，已导入的文章、解析和词典数据会保留。此操作不可恢复。'}</p>
    <div class="clear-confirmation-actions">
      <button class="btn btn-ghost btn-sm" type="button" data-cancel-clear>返回</button>
      <button class="btn ${isAll ? 'btn-danger' : 'btn-primary'} btn-sm" type="button" data-confirm-clear="${scope}">确认清除</button>
    </div>
  `;
  confirmation.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function clearLearningHistory() {
  stopSpeech();
  state.results = {};
  state.sessions = {};
  state.sentenceTranslations = {};
  state.activeSessionType = null;
  state.view = 'dashboard';
  try {
    localStorage.removeItem(STORAGE_KEYS.results);
    localStorage.removeItem(STORAGE_KEYS.sessions);
    localStorage.removeItem(STORAGE_KEYS.sentenceCache);
    localStorage.removeItem('istudy.readerTraining.v1');
  } catch (error) {
    return;
  }
  closeClearHistoryModal();
  renderApp();
  window.scrollTo({ top: 0, behavior: 'smooth' });
  showToast('学习记录与训练进度已清除，文章和词典数据仍然保留。');
}

function clearAllLocalData() {
  stopSpeech();
  runtime.suppressPersistence = true;
  clearTimeout(runtime.dictionarySaveTimer);
  clearTimeout(runtime.sessionSaveTimer);
  clearTimeout(runtime.analysisSaveTimer);
  clearTimeout(runtime.lookupRefreshTimer);
  Object.values(STORAGE_KEYS).forEach(key => {
    try {
      localStorage.removeItem(key);
    } catch (error) {
      return;
    }
  });
  try {
    Object.keys(localStorage)
      .filter(key => key.startsWith('istudy.'))
      .forEach(key => localStorage.removeItem(key));
  } catch (error) {
    return;
  }
  closeClearHistoryModal();
  window.setTimeout(() => window.location.reload(), 80);
}

function performClearScope(scope) {
  if (scope === 'learning') {
    clearLearningHistory();
  } else if (scope === 'all') {
    clearAllLocalData();
  }
}

function setFileStatus(message, type = 'ok', fileLabel = '') {
  const element = $('#file-status');
  if (!element) {
    return;
  }
  element.hidden = false;
  element.className = `file-status ${type === 'error' ? 'is-error' : ''}`;
  element.innerHTML = `${icon(type === 'error' ? 'alert' : 'check')}<span>${escapeHTML(message)}${fileLabel ? ` · ${escapeHTML(fileLabel)}` : ''}</span>`;
}

function setImportError(message) {
  const error = $('#import-error');
  if (!error) {
    return;
  }
  error.hidden = !message;
  error.textContent = message || '';
}

function loadExternalScript(src) {
  if (runtime.scriptLoads.has(src)) {
    return runtime.scriptLoads.get(src);
  }
  const promise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Unable to load ${src}`));
    document.head.appendChild(script);
  });
  runtime.scriptLoads.set(src, promise);
  return promise;
}

async function extractDocxText(file) {
  await loadExternalScript(MAMMOTH_SRC);
  if (!window.mammoth) {
    throw new Error('DOCX parser unavailable');
  }
  const arrayBuffer = await file.arrayBuffer();
  const result = await window.mammoth.extractRawText({ arrayBuffer });
  return result.value || '';
}

async function getPdfModule() {
  if (!runtime.pdfModule) {
    runtime.pdfModule = import(PDFJS_SRC).then(module => {
      module.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_SRC;
      return module;
    });
  }
  return runtime.pdfModule;
}

async function extractPdfText(file) {
  const pdfjs = await getPdfModule();
  const arrayBuffer = await file.arrayBuffer();
  const documentProxy = await pdfjs.getDocument({ data: new Uint8Array(arrayBuffer) }).promise;
  const pages = [];
  for (let pageNumber = 1; pageNumber <= documentProxy.numPages; pageNumber += 1) {
    const page = await documentProxy.getPage(pageNumber);
    const content = await page.getTextContent();
    const text = content.items.map(item => `${item.str || ''}${item.hasEOL ? '\n' : ' '}`).join('');
    pages.push(text.trim());
  }
  await documentProxy.destroy();
  return pages.join('\n\n');
}

function cleanImportedText(raw, extension = '') {
  let text = String(raw ?? '').replace(/\r\n?/g, '\n').replace(/\u0000/g, ' ');
  const ext = extension.toLowerCase();

  if (ext === 'srt' || ext === 'vtt') {
    text = text
      .replace(/^WEBVTT.*$/gim, '')
      .replace(/^\d+$/gm, '')
      .replace(/^\d{1,2}:\d{2}:\d{2}[.,]\d{3}\s*-->\s*.*$/gm, '')
      .replace(/^\d{1,2}:\d{2}[.,]\d{3}\s*-->\s*.*$/gm, '')
      .replace(/<[^>]+>/g, '')
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean)
      .join(' ');
  } else if (ext === 'html' || ext === 'htm' || ext === 'xml') {
    const markup = text.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|h[1-6]|li|section|article)>/gi, '\n');
    const parsed = new DOMParser().parseFromString(markup, 'text/html');
    text = parsed.body?.textContent || '';
  } else if (ext === 'md' || ext === 'markdown') {
    text = text
      .replace(/^---\s*[\s\S]*?---\s*/i, '')
      .replace(/```[\s\S]*?```/g, '')
      .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/<[^>]+>/g, '')
      .replace(/^[ \t]*#{1,6}[ \t]*/gm, '')
      .replace(/^[ \t]*>[ \t]?/gm, '')
      .replace(/^[ \t]*[-*+][ \t]+/gm, '')
      .replace(/^[ \t]*\d+[.)][ \t]+/gm, '')
      .replace(/[*_~`]/g, '');
  } else if (ext === 'json') {
    try {
      const parsed = JSON.parse(text);
      const strings = [];
      const walk = value => {
        if (typeof value === 'string') {
          const cleaned = normalizeSpaces(value);
          if (cleaned.length > 2 && /[A-Za-z]/.test(cleaned)) {
            strings.push(cleaned);
          }
        } else if (Array.isArray(value)) {
          value.forEach(walk);
        } else if (value && typeof value === 'object') {
          Object.values(value).forEach(walk);
        }
      };
      walk(parsed);
      text = strings.join('\n\n');
    } catch (error) {
      text = text;
    }
  } else if (ext === 'csv' || ext === 'tsv') {
    const delimiter = ext === 'tsv' ? '\t' : ',';
    text = text
      .split('\n')
      .map(line => line.split(delimiter).map(cell => cell.replace(/^"|"$/g, '').trim()).join(' '))
      .join('\n');
  }

  return text
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .split('\n')
    .map(line => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function getFileExtension(name) {
  const match = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/);
  return match ? match[1] : '';
}

function deriveTitle(raw) {
  const cleaned = normalizeSpaces(raw);
  if (!cleaned) {
    return '未命名精读';
  }
  const firstSentence = splitIntoSentences(cleaned)[0] || cleaned;
  return truncate(firstSentence.replace(/^["'“”]+|["'“”]+$/g, ''), 62, '') || '未命名精读';
}

async function handleFile(file) {
  if (!file) {
    return;
  }
  const extension = getFileExtension(file.name);
  const supported = ['txt', 'text', 'md', 'markdown', 'srt', 'vtt', 'json', 'html', 'htm', 'csv', 'tsv', 'log', 'docx', 'pdf'];
  if (!supported.includes(extension)) {
    setFileStatus('暂不支持这种文件格式，请粘贴文本后再导入。', 'error', file.name);
    return;
  }
  if (file.size > 25 * 1024 * 1024) {
    setFileStatus('文件过大，请拆分后再导入。', 'error', file.name);
    return;
  }
  state.importBusy = true;
  const dropZone = $('#drop-zone');
  const submit = $('#import-submit');
  if (dropZone) {
    dropZone.classList.add('is-loading');
  }
  if (submit) {
    submit.disabled = true;
  }
  setFileStatus('正在读取文件…', 'ok', file.name);
  try {
    let raw = '';
    if (extension === 'docx') {
      raw = await extractDocxText(file);
    } else if (extension === 'pdf') {
      raw = await extractPdfText(file);
    } else {
      raw = await file.text();
    }
    const cleaned = cleanImportedText(raw, extension);
    if (!cleaned || !/[A-Za-z]/.test(cleaned)) {
      throw new Error('No readable English text found');
    }
    const textarea = $('#import-text');
    const title = $('#import-title');
    if (textarea) {
      textarea.value = cleaned;
    }
    if (title && !title.value.trim()) {
      title.value = file.name.replace(/\.[^.]+$/, '');
    }
    state.importContext = { label: file.name };
    state.importFile = file;
    setImportStats();
    setImportError('');
    setFileStatus(`已读取 ${countEnglishWords(cleaned)} 个英文单词`, 'ok', file.name);
  } catch (error) {
    setFileStatus('文件解析失败。可以尝试复制文本后粘贴导入。', 'error', file.name);
  } finally {
    state.importBusy = false;
    if (dropZone) {
      dropZone.classList.remove('is-loading');
    }
    if (submit) {
      submit.disabled = false;
    }
    const input = $('#file-input');
    if (input) {
      input.value = '';
    }
  }
}

function importText({ raw, title, sourceLabel }) {
  const cleaned = cleanImportedText(raw);
  if (!cleaned || countEnglishWords(cleaned) < 1) {
    throw new Error('没有识别到英文内容。');
  }
  if (cleaned.length > 140000) {
    throw new Error('文本过长，请拆分到 14 万字符以内再导入。');
  }
  const analysis = analyzeText(cleaned);
  const text = {
    id: createId('reading'),
    title: normalizeSpaces(title) || deriveTitle(cleaned),
    raw: cleaned,
    sourceLabel: sourceLabel || '粘贴文本',
    createdAt: new Date().toISOString(),
    stats: {
      words: analysis.stats.words,
      uniqueWords: analysis.stats.uniqueWords,
      sentences: analysis.stats.sentences,
      collocations: getCollocations(analysis).length
    }
  };
  analysis.stats.collocations = getCollocations(analysis).length;
  analysis.textId = text.id;
  analysis.rawHash = hashText(cleaned);
  state.texts.unshift(text);
  state.analyses.set(text.id, analysis);
  state.analysisSnapshots[text.id] = serializeAnalysisSnapshot(analysis);
  setActiveText(text.id);
  saveTexts();
  saveAnalyses();
  state.view = 'dashboard';
  ensureLookupsForActiveText();
  renderApp();
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (analysis.stats.uniqueWords > 180) {
    showToast(`已解析 ${analysis.stats.uniqueWords} 个独立词并保存到本机，多源核验会分批完成。`);
  } else {
    showToast(`《${text.title}》已保存到本机，正在核验词义。`);
  }
  return text;
}

function handleImportSubmit(event) {
  event.preventDefault();
  if (state.importBusy) {
    return;
  }
  const textarea = $('#import-text');
  const titleInput = $('#import-title');
  const error = $('#import-error');
  const raw = textarea?.value || '';
  if (!normalizeSpaces(raw)) {
    setImportError('请粘贴或上传一段英文文本。');
    textarea?.focus();
    return;
  }
  if (!/[A-Za-z]/.test(raw)) {
    setImportError('这段内容里没有可识别的英文。');
    return;
  }
  try {
    const title = titleInput?.value || '';
    const sourceLabel = state.importContext?.label || '粘贴文本';
    const submit = $('#import-submit');
    if (submit) {
      submit.classList.add('is-loading');
      submit.innerHTML = `<span>正在解析</span>${spinnerIcon('icon spin-icon')}`;
    }
    importText({ raw, title, sourceLabel });
    const modal = $('#import-modal');
    if (modal?.open) {
      modal.close();
    }
    resetImportForm();
    if (error) {
      error.hidden = true;
    }
  } catch (importError) {
    setImportError(importError.message || '导入失败，请检查文本。');
    const submit = $('#import-submit');
    if (submit) {
      submit.classList.remove('is-loading');
      submit.innerHTML = '<span>开始解析</span><svg class="icon"><use href="#i-arrow"></use></svg>';
    }
  }
}

function setAnalysisTab(tab) {
  state.analysisTab = ['words', 'sentences', 'collocations'].includes(tab) ? tab : 'words';
  renderApp();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function handleNav(view) {
  if (!['dashboard', 'reader', 'analysis', 'tests'].includes(view)) {
    return;
  }
  stopSpeech();
  if (getActiveSession()) {
    saveSessions();
  }
  if (state.readerSelectedWord) {
    closeReaderWordPanel();
  }
  state.view = view;
  if (view !== 'session') {
    state.activeSessionType = null;
  }
  closeSidebar();
  renderApp();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function openSidebar() {
  document.body.classList.add('sidebar-open');
}

function closeSidebar() {
  document.body.classList.remove('sidebar-open');
}

function deleteText(textId) {
  const text = state.texts.find(item => item.id === textId);
  if (!text) {
    return;
  }
  if (!window.confirm(`删除《${text.title}》？这篇文本的分析与训练记录也会从本机移除。`)) {
    return;
  }
  state.texts = state.texts.filter(item => item.id !== textId);
  state.analyses.delete(text.id);
  delete state.analysisSnapshots[textId];
  delete state.results[textId];
  delete state.sessions[textId];
  if (state.activeId === textId) {
    state.activeId = state.texts[0]?.id || null;
    state.activeSessionType = null;
    state.view = 'dashboard';
    if (state.activeId) {
      ensureLookupsForActiveText();
    }
  }
  saveTexts();
  saveActiveText();
  saveResults();
  saveSessions();
  saveAnalyses();
  renderApp();
  showToast(`已删除《${text.title}》。`);
}

function initialize() {
  try {
    localStorage.removeItem('istudy.readerTraining.v1');
  } catch (error) {
    void error;
  }
  renderImportSampleChips();
  bindEvents();
  renderApp();
  ensureLookupsForActiveText();
}

function bindEvents() {
  document.addEventListener('click', event => {
    const openImport = event.target.closest('[data-open-import]');
    if (openImport) {
      event.preventDefault();
      closeSidebar();
      openImportModal();
      return;
    }

    const closeImport = event.target.closest('[data-close-import]');
    if (closeImport) {
      closeImportModal();
      return;
    }

    const openClear = event.target.closest('[data-clear-history]');
    if (openClear) {
      event.preventDefault();
      openClearHistoryModal();
      return;
    }

    const closeClear = event.target.closest('[data-close-clear]');
    if (closeClear) {
      closeClearHistoryModal();
      return;
    }

    const clearScope = event.target.closest('[data-clear-scope]');
    if (clearScope) {
      showClearConfirmation(clearScope.dataset.clearScope);
      return;
    }

    const cancelClear = event.target.closest('[data-cancel-clear]');
    if (cancelClear) {
      resetClearConfirmation();
      return;
    }

    const confirmClear = event.target.closest('[data-confirm-clear]');
    if (confirmClear) {
      performClearScope(confirmClear.dataset.confirmClear);
      return;
    }

    const readerTranslationToggle = event.target.closest('[data-toggle-reader-translations]');
    if (readerTranslationToggle) {
      toggleReaderTranslations();
      return;
    }

    const readerTranslationRetry = event.target.closest('[data-reader-translation-retry]');
    if (readerTranslationRetry) {
      retryReaderTranslation(readerTranslationRetry.dataset.readerTranslationRetry);
      return;
    }

    const readerWord = event.target.closest('[data-reader-word]');
    if (readerWord) {
      openReaderWord(readerWord.dataset.readerWord, readerWord);
      return;
    }

    const closeReaderPanel = event.target.closest('[data-close-reader-panel]');
    if (closeReaderPanel) {
      closeReaderWordPanel();
      return;
    }

    const readerFont = event.target.closest('[data-reader-font]');
    if (readerFont && !readerFont.disabled) {
      adjustReaderFont(readerFont.dataset.readerFont);
      return;
    }

    const openReaderFull = event.target.closest('[data-open-reader-word-full]');
    if (openReaderFull) {
      openReaderFullEntry(openReaderFull.dataset.openReaderWordFull);
      return;
    }

    const goReader = event.target.closest('[data-go-reader]');
    if (goReader) {
      handleNav('reader');
      return;
    }

    const nav = event.target.closest('[data-nav]');
    if (nav) {
      event.preventDefault();
      handleNav(nav.dataset.nav);
      return;
    }

    const openMenu = event.target.closest('[data-open-sidebar]');
    if (openMenu) {
      openSidebar();
      return;
    }

    const closeMenu = event.target.closest('[data-close-sidebar]');
    if (closeMenu) {
      closeSidebar();
      return;
    }

    const deleteButton = event.target.closest('[data-delete-text]');
    if (deleteButton) {
      event.preventDefault();
      event.stopPropagation();
      deleteText(deleteButton.dataset.deleteText);
      return;
    }

    const textItem = event.target.closest('[data-text-id]');
    if (textItem) {
      setActiveText(textItem.dataset.textId);
      state.view = 'dashboard';
      state.activeSessionType = null;
      ensureLookupsForActiveText();
      renderApp();
      closeSidebar();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    const sampleButton = event.target.closest('[data-sample-id]');
    if (sampleButton) {
      event.preventDefault();
      const sample = SAMPLES.find(item => item.id === sampleButton.dataset.sampleId);
      if (sample) {
        const title = $('#import-title');
        const textarea = $('#import-text');
        if (title) {
          title.value = sample.title;
        }
        if (textarea) {
          textarea.value = sample.text;
        }
        state.importContext = { label: `示例文章 · ${sample.label}` };
        setImportStats();
        setImportError('');
        setFileStatus('示例文本已载入，可以直接开始解析。', 'ok');
        $('#import-text')?.focus();
      }
      return;
    }

    const quickSample = event.target.closest('[data-quick-sample]');
    if (quickSample) {
      const sample = SAMPLES.find(item => item.id === quickSample.dataset.quickSample);
      if (sample) {
        try {
          importText({
            raw: sample.text,
            title: sample.title,
            sourceLabel: `示例文章 · ${sample.label}`
          });
        } catch (error) {
          showToast(error.message || '示例导入失败。', { type: 'error' });
        }
      }
      return;
    }

    const goTests = event.target.closest('[data-go-tests]');
    if (goTests) {
      handleNav('tests');
      return;
    }

    const goAnalysis = event.target.closest('[data-go-analysis]');
    if (goAnalysis) {
      const target = goAnalysis.dataset.analysisTarget;
      if (target) {
        state.analysisTab = target;
      }
      const focusWord = goAnalysis.dataset.focusWord;
      handleNav('analysis');
      if (focusWord) {
        state.ui.wordQuery = focusWord;
        renderApp();
      }
      return;
    }

    const analysisTab = event.target.closest('[data-analysis-tab]');
    if (analysisTab) {
      setAnalysisTab(analysisTab.dataset.analysisTab);
      return;
    }

    const loadWords = event.target.closest('[data-load-more-words]');
    if (loadWords) {
      state.ui.wordLimit += 60;
      updateWordResults();
      return;
    }

    const loadSentences = event.target.closest('[data-load-more-sentences]');
    if (loadSentences) {
      state.ui.sentenceLimit += 30;
      renderApp();
      return;
    }

    const retryFailed = event.target.closest('[data-retry-failed]');
    if (retryFailed) {
      retryFailedLookups();
      return;
    }

    const retryWord = event.target.closest('[data-retry-word]');
    if (retryWord) {
      retryWordLookup(retryWord.dataset.retryWord);
      return;
    }

    const playWordButton = event.target.closest('[data-play-word]');
    if (playWordButton) {
      playWord(playWordButton.dataset.playWord);
      return;
    }

    const speakSentence = event.target.closest('[data-speak-sentence]');
    if (speakSentence) {
      speakText(speakSentence.dataset.speakSentence, 0.9);
      return;
    }

    const speakPhrase = event.target.closest('[data-speak-phrase]');
    if (speakPhrase) {
      speakText(speakPhrase.dataset.speakPhrase, 0.88);
      return;
    }

    const startTestButton = event.target.closest('[data-start-test]');
    if (startTestButton && !startTestButton.disabled) {
      startTest(startTestButton.dataset.startTest);
      return;
    }

    const restartTestButton = event.target.closest('[data-restart-test]');
    if (restartTestButton) {
      startTest(restartTestButton.dataset.restartTest, { restart: true });
      return;
    }

    const resetActiveTest = event.target.closest('[data-reset-active-test]');
    if (resetActiveTest) {
      if (window.confirm('重新开始本轮训练？当前进度会被清除。')) {
        startTest(resetActiveTest.dataset.resetActiveTest, { restart: true });
      }
      return;
    }

    const exitSessionButton = event.target.closest('[data-exit-session]');
    if (exitSessionButton) {
      exitSession();
      return;
    }

    const optionButton = event.target.closest('[data-option-index]');
    if (optionButton) {
      selectOption(Number(optionButton.dataset.optionIndex));
      return;
    }

    const nextQuestion = event.target.closest('[data-next-question]');
    if (nextQuestion) {
      advanceSession();
      return;
    }

    const submitTranslationButton = event.target.closest('[data-submit-translation]');
    if (submitTranslationButton) {
      submitTranslation();
      return;
    }

    const retryReferenceButton = event.target.closest('[data-retry-reference]');
    if (retryReferenceButton) {
      retryReference();
      return;
    }

    const selfEvalButton = event.target.closest('[data-self-eval]');
    if (selfEvalButton) {
      rateTranslation(selfEvalButton.dataset.selfEval);
      return;
    }

    const playQuestionAudio = event.target.closest('[data-play-question-audio]');
    if (playQuestionAudio) {
      const session = getActiveSession();
      if (session?.currentQuestion?.word) {
        playWord(session.currentQuestion.word);
      }
      return;
    }
  });

  document.addEventListener('input', event => {
    if (event.target.id === 'word-search') {
      state.ui.wordQuery = event.target.value;
      state.ui.wordLimit = 60;
      updateWordResults();
      return;
    }
    if (event.target.id === 'import-text') {
      setImportStats();
      setImportError('');
      return;
    }
    if (event.target.id === 'translation-input') {
      const session = getActiveSession();
      if (session) {
        session.draft = event.target.value;
        clearTimeout(runtime.sessionSaveTimer);
        runtime.sessionSaveTimer = setTimeout(saveSessions, 600);
      }
    }
  });

  document.addEventListener('change', event => {
    if (event.target.id === 'word-filter') {
      state.ui.wordFilter = event.target.value;
      state.ui.wordLimit = 60;
      updateWordResults();
      return;
    }
    if (event.target.id === 'word-sort') {
      state.ui.wordSort = event.target.value;
      updateWordResults();
      return;
    }
    if (event.target.id === 'file-input') {
      handleFile(event.target.files?.[0]);
    }
  });

  document.addEventListener('toggle', event => {
    const details = event.target;
    if (details?.classList?.contains('word-card') && details.dataset.word) {
      if (details.open) {
        state.ui.openWords.add(details.dataset.word);
      } else {
        state.ui.openWords.delete(details.dataset.word);
      }
    }
  }, true);

  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }
    if ($('#import-modal')?.open || $('#clear-modal')?.open) {
      return;
    }
    if (event.key === 'Escape' && document.body.classList.contains('sidebar-open')) {
      closeSidebar();
      return;
    }
    if (event.key === 'Escape' && state.view === 'reader' && state.readerSelectedWord) {
      closeReaderWordPanel();
      return;
    }
    if (event.target.matches('input, textarea, select, [contenteditable="true"]')) {
      return;
    }
    if ($('#import-modal')?.open) {
      return;
    }
    if (state.view !== 'session') {
      return;
    }
    const session = getActiveSession();
    if (!session || session.completed || session.type === 'sentence') {
      return;
    }
    const answer = getCurrentAnswer(session);
    if (answer) {
      if (event.key === 'Enter') {
        event.preventDefault();
        advanceSession();
      }
      return;
    }
    const key = event.key.toUpperCase();
    if (key.length === 1 && key >= 'A' && key <= 'T') {
      const index = LETTERS.indexOf(key);
      if (index >= 0) {
        event.preventDefault();
        selectOption(index);
      }
    }
  });

  $$('.modal').forEach(modal => {
    modal.addEventListener('click', event => {
      if (event.target !== event.currentTarget) {
        return;
      }
      if (modal.id === 'import-modal') {
        closeImportModal();
      } else if (modal.id === 'clear-modal') {
        closeClearHistoryModal();
      }
    });
  });

  document.addEventListener('click', event => {
    if (state.view !== 'reader' || !state.readerSelectedWord) {
      return;
    }
    if (event.target.closest('#reader-word-panel, [data-reader-word], [data-reader-font], [data-toggle-reader-translations]')) {
      return;
    }
    closeReaderWordPanel();
  });

  let readerScrollFrame = null;
  const scheduleReaderProgress = () => {
    if (readerScrollFrame !== null) {
      return;
    }
    readerScrollFrame = window.requestAnimationFrame(() => {
      readerScrollFrame = null;
      updateReaderProgress();
    });
  };
  window.addEventListener('scroll', scheduleReaderProgress, { passive: true });
  window.addEventListener('resize', scheduleReaderProgress);

  const dropZone = $('#drop-zone');
  if (dropZone) {
    dropZone.addEventListener('click', event => {
      if (event.target.closest('#file-input')) {
        return;
      }
      $('#file-input')?.click();
    });
    dropZone.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        $('#file-input')?.click();
      }
    });
    ['dragenter', 'dragover'].forEach(type => {
      dropZone.addEventListener(type, event => {
        event.preventDefault();
        dropZone.classList.add('is-dragging');
      });
    });
    ['dragleave', 'drop'].forEach(type => {
      dropZone.addEventListener(type, event => {
        event.preventDefault();
        dropZone.classList.remove('is-dragging');
      });
    });
    dropZone.addEventListener('drop', event => {
      const file = event.dataTransfer?.files?.[0];
      handleFile(file);
    });
  }

  $('#import-form')?.addEventListener('submit', handleImportSubmit);

  window.addEventListener('beforeunload', () => {
    if (runtime.suppressPersistence) {
      return;
    }
    clearTimeout(runtime.dictionarySaveTimer);
    clearTimeout(runtime.sessionSaveTimer);
    clearTimeout(runtime.analysisSaveTimer);
    writeJSON(STORAGE_KEYS.dictionary, state.dictionary);
    saveSessions();
    saveAnalyses();
  });

  window.addEventListener('storage', event => {
    if (event.key === STORAGE_KEYS.texts || event.key === STORAGE_KEYS.results) {
      state.texts = loadJSON(STORAGE_KEYS.texts, state.texts);
      state.results = loadJSON(STORAGE_KEYS.results, state.results);
      renderApp();
    }
  });
}

initialize();
