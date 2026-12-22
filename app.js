(() => {
  'use strict';

  const STORAGE_KEY = 'exam_memory_bank_v1';
  const PACK_VERSION_KEY = 'exam_memory_pack_version_v1';
  const THEME_KEY = 'exam_memory_theme_v1';
  const PAGE_SIZE = 50;

  const SAMPLE_ITEMS = [
    {
      id: 'sample-1',
      number: 1,
      question:
        'เครื่องอุปกรณ์และส่วนควบของรถที่ใช้ในการขนส่ง สำหรับรถที่มีส่วนบรรทุกเป็นตู้ทึบหรือมีหลังคาถาวรต้องจัดให้มี',
      answer:
        'โคมไฟแสงแดงด้านท้ายรถตอนบนหลังคา จำนวน 2 ดวง ติดไว้ห่างจากด้านข้างริมสุดไม่เกิน 10 ซม. ด้านละ 1 ดวง เฉพาะรถที่มีความสูงเกิน 2.5 เมตร',
      note: 'ตัวอย่างที่ 1 — ลองกดปุ่ม "ปิดเฉพาะตัวเลข" หรือสลับไป "โหมดฝึกจำ" ด้านบนดูได้ครับ',
      starred: true,
      mastered: false,
      updatedAt: Date.now()
    }
  ];

  // Number + Thai/metric unit pattern (for highlight & fill-in-the-blank mode)
  const NUMBER_UNIT_RE =
    /\d+(?:,\d{3})*(?:\.\d+)?(?:\s*(?:กม\.?\/ชม\.?|เซนติเมตร|กิโลเมตร|กิโลกรัม|เปอร์เซ็นต์|มิลลิเมตร|ชั่วโมง|เดซิเบล|วินาที|เดือน|นาที|เมตร|ลิตร|บาท|ซม\.|ชม\.|มม\.|กม\.|กก\.|ม\.|ดวง|วัน|ปี|ครั้ง|คน|คัน|ด้าน|ข้าง|เท่า|ตัน|นิ้ว|ฟุต|วัตต์|โวลต์|องศา|%|°))?/g;

  const state = {
    items: [],
    mode: 'search', // 'search' | 'flashcard'
    search: '',
    filter: 'all', // 'all' | 'starred' | 'learning' | 'mastered'
    sort: 'num-asc',
    highlightNumbers: true,
    blankNumbers: false,
    showAllAnswers: true,
    toggledAnswerIds: new Set(), // overrides showAllAnswers per card
    revealedBlankKeys: new Set(), // `${id}:${idx}`
    pageLimit: PAGE_SIZE,
    fcIndex: 0,
    fcRevealed: false,
    fcOrderIds: null, // array of ids when shuffled
    parsedPreview: [],
    dirtySinceBackup: false,
    confirmCallback: null
  };

  // ---------- Utilities ----------
  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function uid() {
    return `q-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  function normalizeSpace(text) {
    return String(text || '')
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function showToast(message) {
    const el = $('toast');
    el.textContent = message;
    el.classList.remove('hidden');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => el.classList.add('hidden'), 2600);
  }

  function getSearchTerms() {
    return state.search
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
  }

  function nextSuggestedNumber() {
    if (state.items.length === 0) return 1;
    return Math.max(...state.items.map(i => Number(i.number) || 0)) + 1;
  }

  // ---------- Storage ----------
  function loadData() {
    const defaults = Array.isArray(window.DEFAULT_EXAM_ITEMS) && window.DEFAULT_EXAM_ITEMS.length > 0
      ? window.DEFAULT_EXAM_ITEMS
      : SAMPLE_ITEMS;
    const packVersion = String(window.DEFAULT_EXAM_PACK_VERSION || 'v1');

    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        state.items = defaults.map(sanitizeItem).filter(Boolean);
        localStorage.setItem(PACK_VERSION_KEY, packVersion);
        saveData(false);
        return;
      }
      const parsed = JSON.parse(raw);
      const loaded = Array.isArray(parsed)
        ? parsed.map(sanitizeItem).filter(Boolean)
        : (parsed && Array.isArray(parsed.items) ? parsed.items.map(sanitizeItem).filter(Boolean) : []);

      // Auto-upgrade from the initial 1-item sample when default pack is present
      const isOnlyOldSample =
        loaded.length === 1 &&
        loaded[0].id === 'sample-1' &&
        defaults.length > 1;

      if (isOnlyOldSample) {
        state.items = defaults.map(sanitizeItem).filter(Boolean);
        localStorage.setItem(PACK_VERSION_KEY, packVersion);
        saveData(false);
        showToast(`โหลดข้อสอบตั้งต้นครบ ${state.items.length} ข้อแล้ว`);
        return;
      }

      // Auto-merge newly added items once when data.js pack version updates
      const savedPackVersion = localStorage.getItem(PACK_VERSION_KEY) || '';
      if (savedPackVersion !== packVersion && defaults.length > 0) {
        const existingIds = new Set(loaded.map(it => it.id));
        let added = 0;
        for (const def of defaults) {
          const item = sanitizeItem(def);
          if (item && !existingIds.has(item.id)) {
            loaded.push(item);
            existingIds.add(item.id);
            added++;
          }
        }
        state.items = loaded;
        localStorage.setItem(PACK_VERSION_KEY, packVersion);
        saveData(false);
        if (added > 0) {
          showToast(`อัปเดตคลังข้อสอบเพิ่มใหม่ ${added} ข้อ (รวม ${state.items.length} ข้อ)`);
        }
        return;
      }

      state.items = loaded;
    } catch {
      state.items = defaults.map(sanitizeItem).filter(Boolean);
      showToast('ไม่สามารถอ่านข้อมูลเดิมจากเบราว์เซอร์ได้');
    }
  }

  function sanitizeItem(obj, fallbackIdx = 0) {
    if (!obj || typeof obj !== 'object') return null;
    const question = String(obj.question || '').trim();
    const answer = String(obj.answer || '').trim();
    if (!question && !answer) return null;
    return {
      id: obj.id ? String(obj.id) : uid(),
      number: Number.isFinite(Number(obj.number)) && Number(obj.number) > 0 ? Number(obj.number) : fallbackIdx + 1,
      question,
      answer,
      note: String(obj.note || '').trim(),
      starred: Boolean(obj.starred),
      mastered: Boolean(obj.mastered),
      updatedAt: Number(obj.updatedAt) || Date.now()
    };
  }

  function saveData(markDirty = true) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, items: state.items }));
      if (markDirty) {
        state.dirtySinceBackup = true;
        updateBackupBanner();
      }
    } catch {
      showToast('บันทึกไม่สำเร็จ พื้นที่จัดเก็บเบราว์เซอร์อาจเต็ม');
    }
  }

  function updateBackupBanner() {
    $('backup-banner').classList.toggle('hidden', !(state.dirtySinceBackup && state.items.length >= 2));
  }

  // ---------- Theme ----------
  function loadTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'dark' || saved === 'light') {
      document.documentElement.dataset.theme = saved;
    } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      document.documentElement.dataset.theme = 'dark';
    } else {
      document.documentElement.dataset.theme = 'light';
    }
    syncThemeButton();
  }

  function toggleTheme() {
    const current = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
    const next = current === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem(THEME_KEY, next);
    syncThemeButton();
  }

  function syncThemeButton() {
    $('btn-theme').textContent = document.documentElement.dataset.theme === 'dark' ? '☀️' : '🌙';
  }

  // ---------- Rich Text Rendering (safe, zero broken HTML) ----------
  function highlightKeywordsPlain(text, terms) {
    if (!terms.length) return escapeHtml(text);
    const escaped = terms
      .slice()
      .sort((a, b) => b.length - a.length)
      .map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const re = new RegExp(`(${escaped.join('|')})`, 'gi');
    let out = '';
    let last = 0;
    let match;
    while ((match = re.exec(text)) !== null) {
      out += escapeHtml(text.slice(last, match.index));
      out += `<mark class="kw">${escapeHtml(match[0])}</mark>`;
      last = match.index + match[0].length;
    }
    out += escapeHtml(text.slice(last));
    return out;
  }

  function renderRichAnswer(text, itemId, terms, { highlightNumbers, blankNumbers }) {
    if (!highlightNumbers && !blankNumbers) {
      return highlightKeywordsPlain(text, terms);
    }

    const re = new RegExp(NUMBER_UNIT_RE.source, 'g');
    let out = '';
    let last = 0;
    let idx = 0;
    let match;
    while ((match = re.exec(text)) !== null) {
      const token = match[0];
      out += highlightKeywordsPlain(text.slice(last, match.index), terms);

      if (blankNumbers) {
        const key = `${itemId}:${idx}`;
        const revealed = state.revealedBlankKeys.has(key);
        if (revealed) {
          out += `<button type="button" class="num-blank revealed" data-blank-key="${escapeHtml(key)}" title="คลิกเพื่อปิดอีกครั้ง">${escapeHtml(token)}</button>`;
        } else {
          out += `<button type="button" class="num-blank" data-blank-key="${escapeHtml(key)}" title="คลิกเพื่อเปิดดูคำตอบ">?</button>`;
        }
      } else {
        out += `<span class="num-hl">${highlightKeywordsPlain(token, terms)}</span>`;
      }

      idx++;
      last = match.index + token.length;
    }
    out += highlightKeywordsPlain(text.slice(last), terms);
    return out;
  }

  // ---------- Filtering & Sorting ----------
  function getFilteredItems() {
    const terms = getSearchTerms();
    const list = state.items.filter(item => {
      if (state.filter === 'starred' && !item.starred) return false;
      if (state.filter === 'mastered' && !item.mastered) return false;
      if (state.filter === 'learning' && item.mastered) return false;

      if (!terms.length) return true;
      const haystack = `${item.number} ข้อที่ ${item.number} ข้อ${item.number} ${item.question} ${item.answer} ${item.note}`.toLowerCase();
      return terms.every(term => haystack.includes(term));
    });

    if (state.sort === 'num-asc') {
      list.sort((a, b) => (a.number - b.number) || (a.updatedAt - b.updatedAt));
    } else if (state.sort === 'num-desc') {
      list.sort((a, b) => (b.number - a.number) || (b.updatedAt - a.updatedAt));
    } else if (state.sort === 'unmastered') {
      list.sort((a, b) => (Number(a.mastered) - Number(b.mastered)) || (a.number - b.number));
    } else if (state.sort === 'updated') {
      list.sort((a, b) => b.updatedAt - a.updatedAt);
    }

    return list;
  }

  function getFlashcardItems() {
    const filtered = getFilteredItems();
    if (!state.fcOrderIds || state.fcOrderIds.length === 0) return filtered;
    const map = new Map(filtered.map(i => [i.id, i]));
    const ordered = [];
    for (const id of state.fcOrderIds) {
      if (map.has(id)) {
        ordered.push(map.get(id));
        map.delete(id);
      }
    }
    // Append any newly matching items
    for (const item of map.values()) ordered.push(item);
    return ordered;
  }

  // ---------- Smart Bulk Parser ----------
  function fixOcrUnits(text) {
    return text.replace(/(\d+(?:\.\d+)?\s*)ชม\./g, '$1ซม.');
  }

  function splitQuestionAnswer(body) {
    const cleaned = normalizeSpace(body);
    // Prefer whitespace before (คำ)ตอบ so words like คำตอบกลางประโยค don't break prematurely
    const m1 = cleaned.match(/\s+(?:คำ)?ตอบ\s*[:\-.–]?\s*/);
    if (m1 && m1.index > 0) {
      return {
        question: cleaned.slice(0, m1.index).trim(),
        answer: cleaned.slice(m1.index + m1[0].length).trim()
      };
    }
    const m2 = cleaned.match(/(?:คำ)?ตอบ\s*[:\-.–]?\s*/);
    if (m2) {
      return {
        question: cleaned.slice(0, m2.index).trim(),
        answer: cleaned.slice(m2.index + m2[0].length).trim()
      };
    }
    return { question: cleaned, answer: '' };
  }

  function parseBulkText(rawText, applyOcrFix) {
    const text = (applyOcrFix ? fixOcrUnits(rawText) : rawText).replace(/\r\n/g, '\n').trim();
    if (!text) return { items: [], warnings: [], ocrCount: 0 };

    const ocrMatches = rawText.match(/\d+(?:\.\d+)?\s*ชม\./g) || [];
    const warnings = [];
    const items = [];

    // Format 1: "ข้อที่ 1..." (matches user's exact format, with or without space after number)
    const reKhoThi = /ข้อที่\s*(\d+)\s*[.):\-–]?\s*/g;
    const khoThiMatches = Array.from(text.matchAll(reKhoThi));

    if (khoThiMatches.length > 0) {
      for (let i = 0; i < khoThiMatches.length; i++) {
        const m = khoThiMatches[i];
        const num = Number(m[1]);
        const start = m.index + m[0].length;
        const end = i + 1 < khoThiMatches.length ? khoThiMatches[i + 1].index : text.length;
        const body = text.slice(start, end).trim();
        const { question, answer } = splitQuestionAnswer(body);
        if (question || answer) {
          items.push({ number: num, question, answer });
        }
      }
    } else {
      // Format 2: line-starting "ข้อ 1 ..." or "1. ..."
      const reLineNum = /(?:^|\n)\s*(?:ข้อ\s*)?(\d+)\s*[.):\-–]?\s+/g;
      const lineMatches = Array.from(text.matchAll(reLineNum)).filter(m =>
        /ตอบ/.test(text.slice(m.index, m.index + 400))
      );

      if (lineMatches.length > 0) {
        for (let i = 0; i < lineMatches.length; i++) {
          const m = lineMatches[i];
          const num = Number(m[1]);
          const start = m.index + m[0].length;
          const end = i + 1 < lineMatches.length ? lineMatches[i + 1].index : text.length;
          const body = text.slice(start, end).trim();
          const { question, answer } = splitQuestionAnswer(body);
          if (question || answer) {
            items.push({ number: num, question, answer });
          }
        }
      } else {
        // Format 3: pipe-separated lines "คำถาม | คำตอบ"
        const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
        let autoNum = nextSuggestedNumber();
        for (const line of lines) {
          if (line.includes('|')) {
            const parts = line.split('|').map(p => p.trim());
            if (parts[0] || parts[1]) {
              items.push({
                number: autoNum++,
                question: parts[0] || '',
                answer: parts.slice(1).join(' | ').trim()
              });
            }
          }
        }
      }
    }

    const missingAnswer = items.filter(x => !x.answer).length;
    if (missingAnswer > 0) {
      warnings.push(`พบ ${missingAnswer} ข้อที่ยังไม่เจอคำว่า "ตอบ" (สามารถนำเข้าแล้วกดแก้ไขภายหลังได้)`);
    }

    const seenNums = new Set();
    const dupNums = new Set();
    for (const item of items) {
      if (seenNums.has(item.number)) dupNums.add(item.number);
      seenNums.add(item.number);
    }
    if (dupNums.size > 0) {
      warnings.push(`พบเลขข้อซ้ำในข้อความที่วาง: ${Array.from(dupNums).slice(0, 8).join(', ')}${dupNums.size > 8 ? ' ...' : ''}`);
    }

    if (!applyOcrFix && ocrMatches.length > 0) {
      warnings.push(`ตรวจพบคำว่า "${ocrMatches[0]}" (${ocrMatches.length} จุด) — หากเป็นหน่วยเซนติเมตร ติ๊กช่องแก้ "ชม." → "ซม." ด้านบนได้เลย`);
    }

    return { items, warnings, ocrCount: ocrMatches.length };
  }

  // ---------- Rendering ----------
  function renderStats() {
    $('stat-total').textContent = state.items.length;
    $('stat-starred').textContent = state.items.filter(i => i.starred).length;
    $('stat-mastered').textContent = state.items.filter(i => i.mastered).length;
  }

  function renderControls() {
    document.querySelectorAll('.mode-tab').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.mode === state.mode);
    });
    document.querySelectorAll('.pill[data-filter]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.filter === state.filter);
    });
    $('btn-clear-search').classList.toggle('hidden', !state.search.trim());
    $('btn-highlight-numbers').classList.toggle('active', state.highlightNumbers);
    $('btn-blank-numbers').classList.toggle('active', state.blankNumbers);
    $('fc-toggle-blank').classList.toggle('active', state.blankNumbers);
    $('btn-toggle-all').textContent = state.showAllAnswers ? 'ซ่อนคำตอบทั้งหมด' : 'แสดงคำตอบทั้งหมด';
    $('btn-toggle-all').classList.toggle('active', !state.showAllAnswers);
    $('search-mode-controls').classList.toggle('hidden', state.mode !== 'search');
    $('view-search').classList.toggle('hidden', state.mode !== 'search');
    $('view-flashcard').classList.toggle('hidden', state.mode !== 'flashcard');
  }

  function isAnswerVisible(id) {
    return state.showAllAnswers ? !state.toggledAnswerIds.has(id) : state.toggledAnswerIds.has(id);
  }

  function renderSearchList() {
    const filtered = getFilteredItems();
    const terms = getSearchTerms();
    const listEl = $('question-list');
    const emptyEl = $('empty-state');
    const loadMoreWrap = $('load-more-wrap');

    $('result-summary').textContent =
      filtered.length === state.items.length
        ? `แสดงทั้งหมด ${filtered.length} ข้อ`
        : `พบ ${filtered.length} จาก ${state.items.length} ข้อ`;

    if (filtered.length === 0) {
      listEl.innerHTML = '';
      emptyEl.classList.remove('hidden');
      loadMoreWrap.classList.add('hidden');
      return;
    }
    emptyEl.classList.add('hidden');

    const visibleItems = filtered.slice(0, state.pageLimit);
    listEl.innerHTML = visibleItems.map(item => {
      const shown = isAnswerVisible(item.id);
      const qHtml = highlightKeywordsPlain(item.question, terms);
      const aHtml = item.answer
        ? renderRichAnswer(item.answer, item.id, terms, {
            highlightNumbers: state.highlightNumbers,
            blankNumbers: state.blankNumbers
          })
        : '<span style="color:var(--text-muted)">(ยังไม่ได้ใส่คำตอบ — กดปุ่มแก้ไขเพื่อเพิ่ม)</span>';
      const noteHtml = item.note ? highlightKeywordsPlain(item.note, terms) : '';

      return `
        <article class="q-card" data-id="${escapeHtml(item.id)}">
          <div class="q-question-box">
            <div class="q-card-head">
              <div class="q-badges">
                <span class="q-badge">ข้อที่ ${item.number}</span>
                ${item.mastered ? '<span class="status-badge mastered">จำได้แล้ว</span>' : ''}
              </div>
              <div class="q-actions">
                <button type="button" class="icon-btn ${item.starred ? 'starred' : ''}" data-action="star" title="ติดดาว">
                  ${item.starred ? '★' : '☆'}
                </button>
                <button type="button" class="icon-btn ${item.mastered ? 'mastered' : ''}" data-action="master" title="ทำเครื่องหมายว่าจำได้แล้ว">
                  ✓
                </button>
                <button type="button" class="icon-btn" data-action="edit" title="แก้ไขข้อนี้">
                  แก้ไข
                </button>
                <button type="button" class="icon-btn danger" data-action="delete" title="ลบข้อนี้">
                  ลบ
                </button>
              </div>
            </div>
            <h3 class="q-text">${qHtml}</h3>
          </div>

          ${
            shown
              ? `
                <div class="q-answer-box">
                  <div class="q-answer-row">
                    <div class="q-answer-main">
                      <span class="answer-label">ตอบ</span>
                      <p class="q-answer">${aHtml}</p>
                    </div>
                    <button type="button" class="link-btn" data-action="toggle-answer">ซ่อน</button>
                  </div>
                </div>
                ${noteHtml ? `<p class="q-note">💡 ${noteHtml}</p>` : ''}
              `
              : `
                <button type="button" class="reveal-btn" data-action="toggle-answer">
                  คลิกเพื่อแสดงคำตอบ
                </button>
              `
          }
        </article>
      `;
    }).join('');

    const remaining = filtered.length - visibleItems.length;
    if (remaining > 0) {
      loadMoreWrap.classList.remove('hidden');
      $('btn-load-more').textContent = `แสดงเพิ่มอีก ${Math.min(PAGE_SIZE, remaining)} ข้อ (เหลือ ${remaining} ข้อ)`;
    } else {
      loadMoreWrap.classList.add('hidden');
    }
  }

  function renderFlashcard() {
    const list = getFlashcardItems();
    const card = $('fc-card');
    if (list.length === 0) {
      $('fc-progress').textContent = 'ข้อที่ 0 / 0';
      $('fc-number').textContent = 'ไม่มีข้อสอบ';
      $('fc-status-badge').textContent = '-';
      $('fc-status-badge').className = 'status-badge';
      $('fc-question').textContent = 'ไม่มีข้อสอบในตัวกรองปัจจุบัน ลองล้างคำค้นหาหรือเปลี่ยนตัวกรองสถานะ';
      $('fc-answer-wrap').classList.add('hidden');
      $('fc-note').classList.add('hidden');
      $('fc-hint').textContent = '';
      $('fc-star-btn').textContent = '☆ ติดดาว';
      $('fc-star-btn').classList.remove('starred');
      card.dataset.empty = '1';
      return;
    }

    card.dataset.empty = '0';
    if (state.fcIndex >= list.length) state.fcIndex = 0;
    if (state.fcIndex < 0) state.fcIndex = list.length - 1;

    const item = list[state.fcIndex];
    const terms = getSearchTerms();
    $('fc-progress').textContent = `ใบที่ ${state.fcIndex + 1} / ${list.length}`;
    $('fc-number').textContent = `ข้อที่ ${item.number}`;
    $('fc-status-badge').textContent = item.mastered ? 'จำได้แล้ว' : 'กำลังฝึกจำ';
    $('fc-status-badge').className = item.mastered ? 'status-badge mastered' : 'status-badge';
    $('fc-question').innerHTML = highlightKeywordsPlain(item.question, terms);

    if (state.fcRevealed) {
      $('fc-answer-wrap').classList.remove('hidden');
      $('fc-answer').innerHTML = renderRichAnswer(item.answer || '(ยังไม่มีคำตอบ)', item.id, terms, {
        highlightNumbers: state.highlightNumbers,
        blankNumbers: state.blankNumbers
      });
      if (item.note) {
        $('fc-note').textContent = `💡 ${item.note}`;
        $('fc-note').classList.remove('hidden');
      } else {
        $('fc-note').classList.add('hidden');
      }
      $('fc-hint').textContent = 'คลิกการ์ดเพื่อซ่อนเฉลย • กด ← / → เปลี่ยนข้อ';
    } else {
      $('fc-answer-wrap').classList.add('hidden');
      $('fc-note').classList.add('hidden');
      $('fc-hint').textContent = 'คลิกการ์ด หรือกด Space เพื่อดูคำตอบ';
    }

    $('fc-star-btn').textContent = item.starred ? '★ ติดดาวแล้ว' : '☆ ติดดาว';
    $('fc-star-btn').classList.toggle('starred', item.starred);
  }

  function render() {
    renderStats();
    renderControls();
    if (state.mode === 'search') {
      renderSearchList();
    } else {
      renderFlashcard();
    }
  }

  // ---------- Modals ----------
  function openModal(id) {
    $(id).classList.remove('hidden');
  }

  function closeModal(id) {
    $(id).classList.add('hidden');
  }

  function askConfirm(message, onOk, okLabel = 'ยืนยัน') {
    $('confirm-message').textContent = message;
    $('btn-confirm-ok').textContent = okLabel;
    state.confirmCallback = onOk;
    openModal('modal-confirm');
  }

  function openEditModal(item = null) {
    if (item) {
      $('modal-edit-title').textContent = `แก้ไขข้อที่ ${item.number}`;
      $('edit-id').value = item.id;
      $('edit-number').value = item.number;
      $('edit-question').value = item.question;
      $('edit-answer').value = item.answer;
      $('edit-note').value = item.note || '';
      $('edit-starred').checked = item.starred;
    } else {
      $('modal-edit-title').textContent = 'เพิ่มข้อสอบใหม่';
      $('edit-id').value = '';
      $('edit-number').value = nextSuggestedNumber();
      $('edit-question').value = '';
      $('edit-answer').value = '';
      $('edit-note').value = '';
      $('edit-starred').checked = false;
    }
    openModal('modal-edit');
    setTimeout(() => $('edit-question').focus(), 40);
  }

  function refreshImportPreview() {
    const raw = $('import-text').value;
    const fixOcr = $('import-fix-ocr').checked;
    const { items, warnings } = parseBulkText(raw, fixOcr);
    state.parsedPreview = items;

    $('import-preview-summary').textContent =
      items.length > 0
        ? `ระบบแยกได้ ${items.length} ข้อ พร้อมนำเข้า`
        : raw.trim()
          ? 'ยังไม่พบรูปแบบข้อสอบที่แยกได้ ลองตรวจสอบคำว่า "ข้อที่" และ "ตอบ"'
          : 'วางข้อความด้านบนเพื่อตรวจสอบจำนวนข้อที่ระบบแยกได้';

    const warnEl = $('import-warning');
    if (warnings.length > 0) {
      warnEl.innerHTML = warnings.map(w => `<div>• ${escapeHtml(w)}</div>`).join('');
      warnEl.classList.remove('hidden');
    } else {
      warnEl.classList.add('hidden');
    }

    const previewList = $('import-preview-list');
    if (items.length > 0) {
      const sample = items.slice(0, 15);
      previewList.innerHTML = sample.map(it => `
        <div class="preview-item">
          <div><strong>ข้อที่ ${it.number}:</strong> ${escapeHtml(it.question)}</div>
          <div class="preview-ans"><strong>ตอบ:</strong> ${escapeHtml(it.answer || '(ว่าง)')}</div>
        </div>
      `).join('') + (items.length > 15 ? `<div class="preview-item" style="text-align:center;color:var(--text-muted)">...และอีก ${items.length - 15} ข้อ</div>` : '');
      previewList.classList.remove('hidden');
    } else {
      previewList.classList.add('hidden');
      previewList.innerHTML = '';
    }

    const btn = $('btn-do-import');
    btn.disabled = items.length === 0;
    btn.textContent = `ยืนยันนำเข้า ${items.length} ข้อ`;
  }

  // ---------- Backup / Export ----------
  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function exportJson() {
    const stamp = new Date().toISOString().slice(0, 10);
    const payload = JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), items: state.items }, null, 2);
    downloadFile(`exam-backup-${stamp}.json`, payload, 'application/json;charset=utf-8');
    state.dirtySinceBackup = false;
    updateBackupBanner();
    showToast(`ส่งออกไฟล์สำรอง ${state.items.length} ข้อเรียบร้อย`);
  }

  function csvEscape(val) {
    const s = String(val ?? '');
    if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  }

  function exportCsv() {
    const stamp = new Date().toISOString().slice(0, 10);
    const rows = [['เลขข้อ', 'คำถาม', 'คำตอบ', 'โน้ตช่วยจำ', 'ติดดาว', 'จำได้แล้ว']];
    for (const item of state.items.slice().sort((a, b) => a.number - b.number)) {
      rows.push([
        item.number,
        item.question,
        item.answer,
        item.note,
        item.starred ? '1' : '0',
        item.mastered ? '1' : '0'
      ]);
    }
    // Add UTF-8 BOM so Microsoft Excel reads Thai correctly
    const csv = '\uFEFF' + rows.map(r => r.map(csvEscape).join(',')).join('\r\n');
    downloadFile(`exam-questions-${stamp}.csv`, csv, 'text/csv;charset=utf-8');
    showToast(`ส่งออก CSV ${state.items.length} ข้อเรียบร้อย`);
  }

  // ---------- Event Binding ----------
  function bindEvents() {
    $('btn-theme').addEventListener('click', toggleTheme);

    // Mode tabs
    document.querySelectorAll('.mode-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        state.mode = btn.dataset.mode;
        state.fcRevealed = false;
        render();
      });
    });

    // Search
    const searchInput = $('search-input');
    searchInput.addEventListener('input', e => {
      state.search = e.target.value;
      state.pageLimit = PAGE_SIZE;
      state.fcIndex = 0;
      state.fcRevealed = false;
      render();
    });

    $('btn-clear-search').addEventListener('click', () => {
      state.search = '';
      searchInput.value = '';
      state.pageLimit = PAGE_SIZE;
      state.fcIndex = 0;
      render();
      searchInput.focus();
    });

    $('sort-select').addEventListener('change', e => {
      state.sort = e.target.value;
      state.fcOrderIds = null;
      state.fcIndex = 0;
      render();
    });

    document.querySelectorAll('.pill[data-filter]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.filter = btn.dataset.filter;
        state.pageLimit = PAGE_SIZE;
        state.fcIndex = 0;
        state.fcRevealed = false;
        render();
      });
    });

    $('btn-highlight-numbers').addEventListener('click', () => {
      state.highlightNumbers = !state.highlightNumbers;
      render();
    });

    const toggleBlank = () => {
      state.blankNumbers = !state.blankNumbers;
      state.revealedBlankKeys.clear();
      render();
    };
    $('btn-blank-numbers').addEventListener('click', toggleBlank);
    $('fc-toggle-blank').addEventListener('click', toggleBlank);

    $('btn-toggle-all').addEventListener('click', () => {
      state.showAllAnswers = !state.showAllAnswers;
      state.toggledAnswerIds.clear();
      render();
    });

    $('btn-load-more').addEventListener('click', () => {
      state.pageLimit += PAGE_SIZE;
      renderSearchList();
    });

    $('btn-empty-reset').addEventListener('click', () => {
      state.search = '';
      state.filter = 'all';
      $('search-input').value = '';
      state.pageLimit = PAGE_SIZE;
      render();
    });

    // Delegated clicks inside question list (fast even for 500 items)
    $('question-list').addEventListener('click', e => {
      const blankBtn = e.target.closest('.num-blank');
      if (blankBtn) {
        const key = blankBtn.dataset.blankKey;
        if (state.revealedBlankKeys.has(key)) state.revealedBlankKeys.delete(key);
        else state.revealedBlankKeys.add(key);
        renderSearchList();
        return;
      }

      const actionBtn = e.target.closest('[data-action]');
      if (!actionBtn) return;
      const card = actionBtn.closest('.q-card');
      if (!card) return;
      const id = card.dataset.id;
      const item = state.items.find(i => i.id === id);
      if (!item) return;

      const action = actionBtn.dataset.action;
      if (action === 'star') {
        item.starred = !item.starred;
        item.updatedAt = Date.now();
        saveData(true);
        render();
      } else if (action === 'master') {
        item.mastered = !item.mastered;
        item.updatedAt = Date.now();
        saveData(true);
        render();
      } else if (action === 'toggle-answer') {
        if (state.toggledAnswerIds.has(id)) state.toggledAnswerIds.delete(id);
        else state.toggledAnswerIds.add(id);
        renderSearchList();
      } else if (action === 'edit') {
        openEditModal(item);
      } else if (action === 'delete') {
        askConfirm(`ต้องการลบ "ข้อที่ ${item.number}" ออกจากคลังใช่ไหม?`, () => {
          state.items = state.items.filter(i => i.id !== id);
          saveData(true);
          render();
          showToast(`ลบข้อที่ ${item.number} แล้ว`);
        }, 'ลบข้อสอบ');
      }
    });

    // Flashcard events
    $('fc-card').addEventListener('click', e => {
      if (e.target.closest('#fc-star-btn')) return;
      const blankBtn = e.target.closest('.num-blank');
      if (blankBtn) {
        const key = blankBtn.dataset.blankKey;
        if (state.revealedBlankKeys.has(key)) state.revealedBlankKeys.delete(key);
        else state.revealedBlankKeys.add(key);
        renderFlashcard();
        return;
      }
      if ($('fc-card').dataset.empty === '1') return;
      state.fcRevealed = !state.fcRevealed;
      renderFlashcard();
    });

    $('fc-star-btn').addEventListener('click', e => {
      e.stopPropagation();
      const list = getFlashcardItems();
      const item = list[state.fcIndex];
      if (!item) return;
      item.starred = !item.starred;
      item.updatedAt = Date.now();
      saveData(true);
      render();
    });

    $('fc-prev').addEventListener('click', () => {
      state.fcIndex--;
      state.fcRevealed = false;
      renderFlashcard();
    });

    $('fc-next').addEventListener('click', () => {
      state.fcIndex++;
      state.fcRevealed = false;
      renderFlashcard();
    });

    $('fc-shuffle').addEventListener('click', () => {
      const list = getFilteredItems();
      const ids = list.map(i => i.id);
      for (let i = ids.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [ids[i], ids[j]] = [ids[j], ids[i]];
      }
      state.fcOrderIds = ids;
      state.fcIndex = 0;
      state.fcRevealed = false;
      renderFlashcard();
      showToast('สุ่มลำดับการ์ดเรียบร้อย');
    });

    $('fc-mark-mastered').addEventListener('click', () => {
      const list = getFlashcardItems();
      const item = list[state.fcIndex];
      if (!item) return;
      item.mastered = true;
      item.updatedAt = Date.now();
      saveData(true);
      state.fcIndex++;
      state.fcRevealed = false;
      render();
    });

    $('fc-mark-learning').addEventListener('click', () => {
      const list = getFlashcardItems();
      const item = list[state.fcIndex];
      if (!item) return;
      item.mastered = false;
      item.starred = true;
      item.updatedAt = Date.now();
      saveData(true);
      state.fcIndex++;
      state.fcRevealed = false;
      render();
    });

    const jumpToNum = () => {
      const num = Number($('fc-jump-input').value);
      if (!num) return;
      const list = getFlashcardItems();
      const idx = list.findIndex(i => i.number === num);
      if (idx === -1) {
        showToast(`ไม่พบข้อที่ ${num} ในตัวกรองปัจจุบัน`);
        return;
      }
      state.fcIndex = idx;
      state.fcRevealed = false;
      renderFlashcard();
    };
    $('fc-jump-btn').addEventListener('click', jumpToNum);
    $('fc-jump-input').addEventListener('keydown', e => {
      if (e.key === 'Enter') jumpToNum();
    });

    // Header modals
    $('btn-open-add').addEventListener('click', () => openEditModal(null));
    $('btn-open-import').addEventListener('click', () => {
      refreshImportPreview();
      openModal('modal-import');
      setTimeout(() => $('import-text').focus(), 40);
    });
    $('btn-open-backup').addEventListener('click', () => openModal('modal-backup'));

    // Close modal buttons & backdrop click
    document.querySelectorAll('[data-close]').forEach(btn => {
      btn.addEventListener('click', () => closeModal(btn.dataset.close));
    });
    document.querySelectorAll('.modal-backdrop').forEach(bd => {
      bd.addEventListener('click', e => {
        if (e.target === bd && bd.id !== 'modal-confirm') {
          closeModal(bd.id);
        }
      });
    });

    // Confirm modal
    $('btn-confirm-cancel').addEventListener('click', () => {
      state.confirmCallback = null;
      closeModal('modal-confirm');
    });
    $('btn-confirm-ok').addEventListener('click', () => {
      const cb = state.confirmCallback;
      state.confirmCallback = null;
      closeModal('modal-confirm');
      if (cb) cb();
    });

    // Edit/Add form
    $('form-edit').addEventListener('submit', e => {
      e.preventDefault();
      const id = $('edit-id').value;
      const number = Math.max(1, Number($('edit-number').value) || 1);
      const question = $('edit-question').value.trim();
      const answer = $('edit-answer').value.trim();
      const note = $('edit-note').value.trim();
      const starred = $('edit-starred').checked;

      if (id) {
        const item = state.items.find(i => i.id === id);
        if (item) {
          item.number = number;
          item.question = question;
          item.answer = answer;
          item.note = note;
          item.starred = starred;
          item.updatedAt = Date.now();
          showToast(`บันทึกการแก้ไขข้อที่ ${number} แล้ว`);
        }
      } else {
        state.items.push({
          id: uid(),
          number,
          question,
          answer,
          note,
          starred,
          mastered: false,
          updatedAt: Date.now()
        });
        showToast(`เพิ่มข้อที่ ${number} แล้ว`);
      }

      saveData(true);
      closeModal('modal-edit');
      render();
    });

    // Import modal events
    $('import-text').addEventListener('input', refreshImportPreview);
    $('import-fix-ocr').addEventListener('change', refreshImportPreview);
    $('btn-parse-sample').addEventListener('click', () => {
      $('import-text').value =
        'ข้อที่ 1เครื่องอุปกรณ์และส่วนควบของรถที่ใช้ในการขนส่ง สำหรับรถที่มีส่วนบรรทุกเป็นตู้ทึบหรือมีหลังคาถาวรต้องจัดให้มี ตอบโคมไฟแสงแดงด้านท้ายรถตอนบนหลังคา จำนวน 2 ดวง ติดไว้ห่างจากด้านข้างริมสุดไม่เกิน 10 ชม. ด้านละ 1 ดวง เฉพาะรถที่มีความสูงเกิน 2.5 เมตร\n' +
        'ข้อที่ 2รถที่ใช้ในการขนส่งต้องมีสัญญาณไฟเลี้ยวแสงสีใด ตอบแสงเหลืองอำพันติดตั้งด้านหน้าและด้านท้ายรถ';
      refreshImportPreview();
    });

    $('btn-do-import').addEventListener('click', () => {
      const parsed = state.parsedPreview;
      if (!parsed.length) return;
      const mode = $('import-mode').value;

      const doImport = () => {
        const now = Date.now();
        let added = 0;
        let updated = 0;

        if (mode === 'replace') {
          state.items = parsed.map((p, idx) => ({
            id: uid(),
            number: p.number || idx + 1,
            question: p.question,
            answer: p.answer,
            note: '',
            starred: false,
            mastered: false,
            updatedAt: now + idx
          }));
          added = state.items.length;
        } else if (mode === 'merge-update') {
          const byNum = new Map(state.items.map(i => [i.number, i]));
          for (const p of parsed) {
            const existing = byNum.get(p.number);
            if (existing) {
              existing.question = p.question;
              existing.answer = p.answer;
              existing.updatedAt = now;
              updated++;
            } else {
              const newItem = {
                id: uid(),
                number: p.number,
                question: p.question,
                answer: p.answer,
                note: '',
                starred: false,
                mastered: false,
                updatedAt: now
              };
              state.items.push(newItem);
              byNum.set(p.number, newItem);
              added++;
            }
          }
        } else {
          for (const p of parsed) {
            state.items.push({
              id: uid(),
              number: p.number,
              question: p.question,
              answer: p.answer,
              note: '',
              starred: false,
              mastered: false,
              updatedAt: now
            });
            added++;
          }
        }

        state.fcOrderIds = null;
        state.fcIndex = 0;
        saveData(true);
        $('import-text').value = '';
        refreshImportPreview();
        closeModal('modal-import');
        render();

        if (updated > 0) {
          showToast(`นำเข้าสำเร็จ: เพิ่มใหม่ ${added} ข้อ, อัปเดต ${updated} ข้อ`);
        } else {
          showToast(`นำเข้าสำเร็จ ${added} ข้อ`);
        }
      };

      if (mode === 'replace' && state.items.length > 0) {
        askConfirm(
          `การเลือก "แทนที่ข้อมูลทั้งหมด" จะลบข้อสอบเดิม ${state.items.length} ข้อ และแทนด้วย ${parsed.length} ข้อใหม่ ยืนยันไหม?`,
          doImport,
          'แทนที่ทั้งหมด'
        );
      } else {
        doImport();
      }
    });

    // Backup banner & modal
    $('btn-banner-export').addEventListener('click', exportJson);
    $('btn-banner-dismiss').addEventListener('click', () => $('backup-banner').classList.add('hidden'));
    $('btn-export-json').addEventListener('click', exportJson);
    $('btn-export-csv').addEventListener('click', exportCsv);

    $('input-restore-json').addEventListener('change', async e => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        const data = JSON.parse(text);
        const arr = Array.isArray(data) ? data : data.items;
        if (!Array.isArray(arr)) throw new Error('invalid');
        const restored = arr.map((x, idx) => sanitizeItem(x, idx)).filter(Boolean);
        if (!restored.length) {
          showToast('ไม่พบข้อสอบในไฟล์ที่เลือก');
          return;
        }
        const mode = $('restore-mode').value;
        if (mode === 'replace') {
          state.items = restored;
        } else {
          const existingIds = new Set(state.items.map(i => i.id));
          for (const item of restored) {
            if (!existingIds.has(item.id)) state.items.push(item);
          }
        }
        saveData(false);
        state.dirtySinceBackup = false;
        updateBackupBanner();
        closeModal('modal-backup');
        render();
        showToast(`กู้คืนข้อมูลสำเร็จ ${restored.length} ข้อ`);
      } catch {
        showToast('ไฟล์สำรองไม่ถูกต้อง ไม่สามารถอ่านข้อมูลได้');
      }
    });

    $('btn-clear-all').addEventListener('click', () => {
      if (state.items.length === 0) return;
      askConfirm(
        `ต้องการล้างข้อสอบทั้งหมด ${state.items.length} ข้อออกจากเบราว์เซอร์ใช่ไหม? (ย้อนกลับไม่ได้)`,
        () => {
          state.items = [];
          state.toggledAnswerIds.clear();
          state.revealedBlankKeys.clear();
          state.fcOrderIds = null;
          state.fcIndex = 0;
          saveData(false);
          state.dirtySinceBackup = false;
          updateBackupBanner();
          closeModal('modal-backup');
          render();
          showToast('ล้างข้อมูลทั้งหมดเรียบร้อย');
        },
        'ล้างทั้งหมด'
      );
    });

    // Global keyboard shortcuts
    window.addEventListener('keydown', e => {
      const tag = document.activeElement?.tagName;
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      const anyModalOpen = Array.from(document.querySelectorAll('.modal-backdrop')).some(
        el => !el.classList.contains('hidden')
      );

      if (e.key === 'Escape') {
        document.querySelectorAll('.modal-backdrop:not(.hidden)').forEach(el => closeModal(el.id));
        return;
      }

      if (anyModalOpen) return;

      if (e.key === '/' && !inInput) {
        e.preventDefault();
        $('search-input').focus();
        $('search-input').select();
        return;
      }

      if (state.mode === 'flashcard' && !inInput) {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          if ($('fc-card').dataset.empty !== '1') {
            state.fcRevealed = !state.fcRevealed;
            renderFlashcard();
          }
        } else if (e.key === 'ArrowRight') {
          state.fcIndex++;
          state.fcRevealed = false;
          renderFlashcard();
        } else if (e.key === 'ArrowLeft') {
          state.fcIndex--;
          state.fcRevealed = false;
          renderFlashcard();
        }
      }
    });
  }

  // ---------- Init ----------
  loadTheme();
  loadData();
  bindEvents();
  render();
})();
