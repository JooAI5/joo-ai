/* ============================================================
   JOO AI — التطبيق (الواجهة + الذاكرة + الصوت)
   ============================================================ */

(function () {
  'use strict';

  var KB = window.JOO_KNOWLEDGE || [];
  var brain = window.JooBrain.createBrain({ entries: KB });

  var CHAT_KEY = 'joo.ai.chat.v1';
  var SETTINGS_KEY = 'joo.ai.settings.v1';
  var MAX_MESSAGES = 200;

  var chatEl = document.getElementById('chat');
  var emptyEl = document.getElementById('empty');
  var form = document.getElementById('composer');
  var input = document.getElementById('input');
  var sendBtn = document.getElementById('sendBtn');
  var micBtn = document.getElementById('micBtn');
  var voiceBtn = document.getElementById('voiceToggle');
  var clearBtn = document.getElementById('clearBtn');
  var toastEl = document.getElementById('toast');
  var honestEl = document.getElementById('honestLine');

  var state = { messages: [], voice: true };
  var queue = Promise.resolve();
  var typingEl = null;
  var toastTimer = null;

  /* ---------------- الذاكرة (localStorage) ---------------- */

  function readStore(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return fallback;
      var val = JSON.parse(raw);
      return val == null ? fallback : val;
    } catch (e) {
      return fallback;
    }
  }

  function writeStore(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      // المتصفح رافض يخزّن (وضع خاص مثلًا) — التطبيق بيكمل من غير حفظ
    }
  }

  function load() {
    var saved = readStore(CHAT_KEY, []);
    if (Array.isArray(saved)) {
      state.messages = saved.filter(function (m) {
        return m && (m.role === 'user' || m.role === 'bot') && typeof m.text === 'string';
      });
    }
    var settings = readStore(SETTINGS_KEY, {});
    if (settings && typeof settings.voice === 'boolean') state.voice = settings.voice;
  }

  function save() {
    writeStore(CHAT_KEY, state.messages.slice(-MAX_MESSAGES));
    writeStore(SETTINGS_KEY, { voice: state.voice });
  }

  /* ---------------- الرسم ---------------- */

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function bubbleFor(msg) {
    var row = el('div', 'msg ' + (msg.role === 'user' ? 'user' : 'bot'));

    if (msg.role === 'bot') {
      var av = document.createElement('img');
      av.className = 'avatar';
      av.src = 'assets/logo.jpg';
      av.alt = '';
      av.width = 26;
      av.height = 26;
      row.appendChild(av);
    }

    var bubble = el('div', 'bubble ' + (msg.role === 'user' ? 'user' : 'bot'), msg.text);

    if (msg.role === 'bot') {
      if (msg.card && msg.card.url) {
        var card = el('div', 'card');
        card.appendChild(el('h3', null, msg.card.title || ''));
        if (msg.card.desc) card.appendChild(el('p', null, msg.card.desc));
        var link = el('a', null, msg.card.label || 'افتح');
        link.href = msg.card.url;
        link.target = '_blank';
        link.rel = 'noopener';
        card.appendChild(link);
        bubble.appendChild(card);
      }
    }

    // الأرقام والمعادلات بتتقلب في صفحة عربية، فبنثبتها من الشمال لليمين
    var NUMERIC = /^[\s\d\u0660-\u0669\u06F0-\u06F9+\-*/×÷%^().=]+$/;
    if (msg.kind === 'calc' || (msg.role === 'user' && NUMERIC.test(msg.text))) {
      bubble.dir = 'ltr';
      bubble.style.textAlign = 'left';
    }

    var col = el('div', 'col');
    col.appendChild(bubble);

    if (msg.role === 'bot' && msg.sources && msg.sources.length) {
      var wrap = el('div', 'sources');
      msg.sources.forEach(function (s) {
        var chip = el('span', 'source-chip', 'من: ' + s.title);
        if (s.source) chip.title = s.source;
        wrap.appendChild(chip);
      });
      col.appendChild(wrap);
    }

    row.appendChild(col);

    if (msg.role === 'bot' && speechOK) {
      var spk = el('button', 'speak-btn');
      spk.type = 'button';
      spk.setAttribute('aria-label', 'اسمع الرد');
      spk.title = 'اسمع الرد';
      spk.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5v5h3.2L12 18.6V5.4L7.2 9.5H4z"/><path d="M15.6 8.6a4.6 4.6 0 0 1 0 6.8"/></svg>';
      spk.addEventListener('click', function () { speak(msg.text); });
      row.appendChild(spk);
    }

    return row;
  }

  function renderAll() {
    chatEl.innerHTML = '';
    if (!state.messages.length) {
      chatEl.appendChild(emptyEl);
      return;
    }
    state.messages.forEach(function (m) {
      chatEl.appendChild(bubbleFor(m));
    });
    scrollBottom();
  }

  function appendMessage(msg) {
    if (!state.messages.length) chatEl.innerHTML = '';
    state.messages.push(msg);
    if (state.messages.length > MAX_MESSAGES) state.messages = state.messages.slice(-MAX_MESSAGES);
    chatEl.appendChild(bubbleFor(msg));
    save();
    scrollBottom();
  }

  function scrollBottom() {
    requestAnimationFrame(function () {
      chatEl.scrollTop = chatEl.scrollHeight;
    });
  }

  function showToast(text) {
    toastEl.textContent = text;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 2600);
  }

  /* ---------------- الصوت ---------------- */

  var speechOK = ('speechSynthesis' in window) && (typeof window.SpeechSynthesisUtterance === 'function');
  var voices = [];

  function loadVoices() {
    if (!speechOK) return;
    try { voices = window.speechSynthesis.getVoices() || []; } catch (e) { voices = []; }
  }

  loadVoices();
  if (speechOK && typeof window.speechSynthesis.addEventListener === 'function') {
    window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
  } else if (speechOK) {
    window.speechSynthesis.onvoiceschanged = loadVoices;
  }

  function pickVoice() {
    var arabic = voices.filter(function (v) { return /^ar/i.test(v.lang || ''); });
    if (!arabic.length) return null;
    for (var i = 0; i < arabic.length; i++) if (/^ar[-_]?eg/i.test(arabic[i].lang)) return arabic[i];
    for (var j = 0; j < arabic.length; j++) if (/egypt|مصر/i.test(arabic[j].name || '')) return arabic[j];
    return arabic[0];
  }

  function speak(text) {
    if (!speechOK || !state.voice) return;
    var clean = String(text || '')
      .replace(/[•·]/g, '، ')
      .replace(/https?:\/\/\S+/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean) return;
    try {
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(clean);
      var v = pickVoice();
      if (v) u.voice = v;
      u.lang = 'ar-EG';
      u.rate = 0.98;
      u.pitch = 1;
      window.speechSynthesis.speak(u);
    } catch (e) {
      showToast('الصوت مش شغال في المتصفح ده');
    }
  }

  function updateVoiceBtn() {
    voiceBtn.classList.toggle('on', !!state.voice);
    voiceBtn.classList.toggle('off', !state.voice);
    voiceBtn.setAttribute('aria-pressed', state.voice ? 'true' : 'false');
    voiceBtn.title = state.voice ? 'الصوت شغال — اضغط تكتمه' : 'الصوت مقفول — اضغط تشغّله';
  }

  voiceBtn.addEventListener('click', function () {
    state.voice = !state.voice;
    updateVoiceBtn();
    save();
    if (!state.voice && speechOK) {
      try { window.speechSynthesis.cancel(); } catch (e) {}
      showToast('الصوت اتكتم');
    } else {
      showToast('الصوت شغال');
    }
  });

  /* ---------------- المايك ---------------- */

  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  var recognition = null;
  var listening = false;

  if (!SR) {
    micBtn.disabled = true;
    micBtn.title = 'المتصفح ده مش بيدعم المايك';
    honestEl.textContent += ' المتصفح ده مفيهوش مايك، اكتب عادي.';
  }
  if (!speechOK) {
    voiceBtn.disabled = true;
    voiceBtn.title = 'المتصفح ده مش بيدعم النطق';
    honestEl.textContent += ' ومفيهوش صوت نطق كمان.';
  }

  function stopMic() {
    if (recognition) { try { recognition.stop(); } catch (e) {} }
    listening = false;
    micBtn.classList.remove('listening');
  }

  micBtn.addEventListener('click', function () {
    if (!SR) return;
    if (listening) { stopMic(); return; }

    recognition = new SR();
    recognition.lang = 'ar-EG';
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 1;

    recognition.onresult = function (e) {
      var txt = '';
      for (var i = e.resultIndex; i < e.results.length; i++) {
        txt += e.results[i][0].transcript;
      }
      input.value = txt.replace(/\s+/g, ' ').trim();
      autosize();
    };

    recognition.onerror = function (e) {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        showToast('لازم تسمح للمتصفح يستخدم المايك');
      } else if (e.error === 'no-speech') {
        showToast('مسمعتش حاجة، جرّب تاني');
      } else if (e.error !== 'aborted') {
        showToast('المايك وقف (' + e.error + ')');
      }
    };

    recognition.onend = function () {
      listening = false;
      micBtn.classList.remove('listening');
    };

    try {
      recognition.start();
      listening = true;
      micBtn.classList.add('listening');
      showToast('اتكلم…');
    } catch (e) {
      listening = false;
      micBtn.classList.remove('listening');
      showToast('المايك مش عايز يبدأ، جرّب تاني');
    }
  });

  /* ---------------- الإرسال ---------------- */

  function autosize() {
    input.style.height = 'auto';
    input.style.height = Math.min(120, input.scrollHeight) + 'px';
  }

  input.addEventListener('input', autosize);

  input.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    submit();
  });

  function submit() {
    var text = input.value.trim();
    if (!text) return;
    input.value = '';
    autosize();
    send(text);
  }

  function showTyping() {
    var row = el('div', 'msg bot');
    var av = document.createElement('img');
    av.className = 'avatar';
    av.src = 'assets/logo.jpg';
    av.alt = '';
    row.appendChild(av);
    var b = el('div', 'bubble bot');
    var t = el('div', 'typing');
    t.appendChild(el('i'));
    t.appendChild(el('i'));
    t.appendChild(el('i'));
    b.appendChild(t);
    row.appendChild(b);
    if (!state.messages.length) chatEl.innerHTML = '';
    chatEl.appendChild(row);
    scrollBottom();
    return row;
  }

  function send(text) {
    appendMessage({ role: 'user', text: text, ts: Date.now() });
    typingEl = showTyping();

    var delay = 280 + Math.min(520, text.length * 6);
    queue = queue
      .then(function () { return new Promise(function (res) { setTimeout(res, delay); }); })
      .then(function () {
        var result = brain.answer(text);
        if (typingEl && typingEl.parentNode) typingEl.parentNode.removeChild(typingEl);
        typingEl = null;

        if (result.action === 'clear') {
          var yes = window.confirm(result.text);
          if (yes) {
            clearChat();
          } else {
            appendMessage({ role: 'bot', text: 'تمام، ممسحتهاش.', ts: Date.now() });
          }
          return;
        }

        appendMessage({
          role: 'bot',
          kind: result.kind || 'kb',
          text: result.text,
          sources: result.sources || [],
          card: result.card || null,
          ts: Date.now()
        });
        speak(result.text);
      })
      .catch(function () {
        if (typingEl && typingEl.parentNode) typingEl.parentNode.removeChild(typingEl);
        typingEl = null;
        appendMessage({ role: 'bot', text: 'حصلت مشكلة وأنا بجاوب. جرّب تاني.', ts: Date.now() });
      });
  }

  /* ---------------- المسح ---------------- */

  function clearChat() {
    state.messages = [];
    save();
    renderAll();
    showToast('المحادثة اتمسحت');
    if (speechOK) { try { window.speechSynthesis.cancel(); } catch (e) {} }
  }

  clearBtn.addEventListener('click', function () {
    if (!state.messages.length) { showToast('مفيش محادثة تمسحها'); return; }
    if (window.confirm('هتمسح المحادثة كلها؟')) clearChat();
  });

  /* ---------------- اقتراحات البداية ---------------- */

  document.getElementById('chips').addEventListener('click', function (e) {
    var chip = e.target.closest ? e.target.closest('.chip') : null;
    if (!chip) return;
    var text = chip.textContent.trim();
    input.value = text;
    autosize();
    submit();
  });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden && speechOK) {
      try { window.speechSynthesis.cancel(); } catch (e) {}
    }
  });

  /* ---------------- البداية ---------------- */

  load();
  updateVoiceBtn();
  renderAll();
  autosize();

  // للتشخيص بس: تقدر تشوف في الكونسول إحصائيات المكتبة
  window.JOO_AI = {
    stats: brain.stats,
    ask: function (q) { return brain.answer(q); }
  };
})();
