/* ============================================================
   JOO AI — وضع Gemini (اختياري)
   ============================================================
   المفتاح بيتخزن في localStorage على جهاز المستخدم بس، وبينزل من هنا
   على طول في هيدر الطلب. مفيش أي مكان في الملفات بيحتوي على مفتاح،
   ومفيش أي log بيكتب المفتاح.

   الـ API: Interactions API (الواجهة الجديدة لـ Gemini)
   POST https://generativelanguage.googleapis.com/v1beta/interactions
   هيدر: x-goog-api-key
   المرجع: https://ai.google.dev/api/interactions
   ============================================================ */

(function (root) {
  'use strict';

  var ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';
  var MODEL = 'gemini-flash-latest';   // أحدث إصدار Flash
  var FALLBACK_MODELS = ['gemini-2.5-flash'];   // لو الأول مش متاح للمفتاح ده
  var TIMEOUT_MS = 25000;

  var SYSTEM = [
    'انت JOO AI، مساعد بيشتغل جوه تطبيق ويب بيستخدمه مدرس مصري.',
    'اتكلم بالمصري وباختصار. خلي الرد في حدود 6 سطور إلا لو السؤال محتاج أكتر.',
    'لو السؤال عن JOO EXAMS PRO، استخدم «معلومات المكتبة» اللي تحت بس، ومتألفش أي ميزة مش مذكورة فيها.',
    'لو المعلومة مش موجودة، قول إنك مش متأكد، ومتخترعش.',
    'مفيش عندك إنترنت ولا أدوات، فمتقولش إنك هتدور على حاجة أو هتفتح لينك.'
  ].join('\n');

  var NOTES = {
    auth: 'المفتاح مش مقبول. غيّره أو امسحه من الإعدادات.',
    quota: 'المفتاح وصل حده دلوقتي. استنى دقيقة وجرّب تاني.',
    network: 'مفيش اتصال بـ Gemini من المتصفح.',
    timeout: 'Gemini اتأخر في الرد.',
    blocked: 'Gemini رفض يرد على السؤال ده.',
    model: 'الموديل مش متاح للمفتاح ده.',
    server: 'خدمة Gemini فيها مشكلة دلوقتي.',
    empty: 'Gemini رجّع رد فاضي.',
    bad: 'Gemini مش راضي يرد.'
  };

  function note(reason) {
    return NOTES[reason] || NOTES.bad;
  }

  // رد الخطأ بييجي أحيانًا جوه array، فأول حاجة بنفكّه
  function unwrap(data) {
    if (Array.isArray(data)) return data.length ? data[0] : null;
    return data;
  }

  function reasonCodeOf(error) {
    if (!error || !Array.isArray(error.details)) return '';
    for (var i = 0; i < error.details.length; i++) {
      var d = error.details[i];
      if (d && typeof d.reason === 'string') return d.reason;
    }
    return '';
  }

  function classify(status, message, code) {
    var c = String(code || '').toUpperCase();
    if (/API_KEY_INVALID|API_KEY_EXPIRED|API_KEY_NOT_VALID|CONSUMER_INVALID/.test(c)) return 'auth';
    if (/RATE_LIMIT|RESOURCE_EXHAUSTED|QUOTA/.test(c)) return 'quota';
    if (/MODEL_NOT_FOUND|NOT_FOUND/.test(c)) return 'model';
    if (/SAFETY|BLOCKED|PROHIBITED/.test(c)) return 'blocked';

    var msg = String(message || '').toLowerCase();
    if (status === 401 || status === 403) return 'auth';
    if (status === 429) return 'quota';
    if (status === 404) return 'model';
    if (status >= 500) return 'server';
    if (status === 400) {
      if (/api key|api_key|unauthenticated|credential|permission/.test(msg)) return 'auth';
      if (/rate limit|quota|exhausted/.test(msg)) return 'quota';
      if (/safety|blocked|prohibited/.test(msg)) return 'blocked';
      if (/model/.test(msg)) return 'model';
      return 'bad';
    }
    return 'bad';
  }

  function buildSystem(context, history) {
    var parts = [SYSTEM];
    if (context) parts.push('معلومات المكتبة:\n' + context);
    if (history && history.length) {
      var lines = history.map(function (m) {
        return (m.role === 'user' ? 'المستخدم: ' : 'JOO AI: ') + String(m.text || '').slice(0, 260);
      });
      parts.push('آخر المحادثة للعلم بس:\n' + lines.join('\n'));
    }
    return parts.join('\n\n');
  }

  function readText(data) {
    if (!data || !Array.isArray(data.steps)) return '';
    var out = [];
    data.steps.forEach(function (step) {
      if (!step || step.type !== 'model_output' || !Array.isArray(step.content)) return;
      step.content.forEach(function (part) {
        if (part && part.type === 'text' && typeof part.text === 'string') out.push(part.text);
      });
    });
    return out.join('\n').trim();
  }

  /**
   * opts: { key, question, context, history, maxTokens, model }
   * بيرجع: {ok:true, text, model} أو {ok:false, reason, note}
   */
  function askOnce(opts) {
    var key = (opts && opts.key ? String(opts.key) : '').trim();
    var question = String((opts && opts.question) || '').trim();
    if (!key) return Promise.resolve({ ok: false, reason: 'auth', note: note('auth') });
    if (!question) return Promise.resolve({ ok: false, reason: 'empty', note: note('empty') });

    var body = {
      model: opts.model || MODEL,
      input: question,
      system_instruction: buildSystem(opts.context, opts.history),
      generation_config: { max_output_tokens: Math.min(2048, opts.maxTokens || 900) },
      store: false
    };

    var controller = null, timer = null;
    var fetchOpts = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': key
      },
      body: JSON.stringify(body)
    };

    if (typeof AbortController === 'function') {
      controller = new AbortController();
      fetchOpts.signal = controller.signal;
      timer = setTimeout(function () { controller.abort(); }, TIMEOUT_MS);
    }

    return fetch(ENDPOINT, fetchOpts)
      .then(function (res) {
        return res.text().then(function (raw) {
          var data = null;
          try { data = raw ? JSON.parse(raw) : null; } catch (e) { data = null; }
          data = unwrap(data);

          if (!res.ok) {
            var err = data && data.error ? data.error : null;
            var message = err ? err.message : '';
            var reason = classify(res.status, message, reasonCodeOf(err));
            return { ok: false, reason: reason, note: note(reason) };
          }
          if (data && data.error) {
            var code = reasonCodeOf(data.error);
            var r2 = classify(data.error.code || 400, data.error.message, code);
            return { ok: false, reason: r2, note: note(r2) };
          }
          if (data && data.status === 'failed') {
            return { ok: false, reason: 'bad', note: note('bad') };
          }
          var text = readText(data);
          if (!text) return { ok: false, reason: 'empty', note: note('empty') };
          return { ok: true, text: text, model: (data && data.model) || opts.model || MODEL };
        });
      })
      .catch(function (err) {
        var aborted = err && (err.name === 'AbortError');
        return { ok: false, reason: aborted ? 'timeout' : 'network', note: note(aborted ? 'timeout' : 'network') };
      })
      .then(function (result) {
        if (timer) clearTimeout(timer);
        return result;
      });
  }

  function ask(opts) {
    var models = [opts.model || MODEL].concat(FALLBACK_MODELS);
    var i = 0;

    function attempt() {
      return askOnce(Object.assign({}, opts, { model: models[i] })).then(function (res) {
        if (res.ok || res.reason !== 'model' || i >= models.length - 1) return res;
        i++;
        return attempt();
      });
    }

    return attempt();
  }

  root.JooGemini = {
    MODEL: MODEL,
    ask: ask,
    notes: NOTES
  };
})(typeof self !== 'undefined' ? self : this);
