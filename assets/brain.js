/* ============================================================
   JOO AI، العقل (Brain)
   ============================================================
   ده مش موديل متدرّب على الإنترنت. ده تلات حاجات حقيقية بس:

   1) بحث نصي BM25 جوه مكتبة المعلومات (knowledge.js)، بيرتّب الجمل
      اللي في المكتبة حسب قربها من سؤالك، ويرجّع أحسن جملة.
   2) قواعد ثابتة للأسئلة المباشرة: الساعة، التاريخ، الحساب، فتح
      JOO EXAMS PRO، مسح المحادثة.
   3) مصنّف نوايا صغير (Naive Bayes) بيتم تدريبه فعلاً هنا في المتصفح
      أول ما الصفحة تفتح، على الجُمل اللي تحت في INTENT_TRAINING.
      وظيفته واحدة: يعرف إذا كان السؤال برّه موضوع المكتبة.

   مفيش أي API ولا موديل خارجي. كل الحساب هنا في المتصفح.
   ============================================================ */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.JooBrain = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------------- 1. تنظيف النص العربي ---------------- */

  var TASHKEEL = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;

  function normalize(s) {
    if (!s) return '';
    s = String(s);
    s = s.replace(TASHKEEL, '');
    s = s.replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627'); // آ أ إ -> ا
    s = s.replace(/\u0649/g, '\u064A');                      // ى -> ي
    s = s.replace(/\u0629/g, '\u0647');                      // ة -> ه
    s = s.replace(/\u0624/g, '\u0648');                      // ؤ -> و
    s = s.replace(/\u0626/g, '\u064A');                      // ئ -> ي
    s = s.replace(/\u0621/g, '');                            // ء
    s = s.replace(/[\u0660-\u0669]/g, function (d) { return String(d.charCodeAt(0) - 0x0660); });
    s = s.replace(/[\u06F0-\u06F9]/g, function (d) { return String(d.charCodeAt(0) - 0x06F0); });
    return s.toLowerCase();
  }

  // كلمات بتتكرر ومش بتنقل معنى للسؤال
  var STOP = ('من في علي على عن الي الى ان انا انت انتي هو هي هم احنا انتم ايه اية ازاي ازاى ليه ليش هل يا و او ثم بس ده دي دا كده كدا يعني كل بعد قبل مع كمان لكن لو ماذا عشان علشان لاني وانا وانت ممكن برضه تاني جدا اوي قوي فيه فيها ليه بقى امال كده كذلك دلوقتي دلوقتى').split(/\s+/);

  var STOP_SET = {};
  STOP.forEach(function (w) { STOP_SET[w] = 1; });

  var PREFIXES = ['وال', 'بال', 'كال', 'فال', 'ال', 'لل', 'بي', 'بت', 'ف', 'ب', 'ك', 'ل'];
  var SUFFIXES = ['ها', 'هم', 'هن', 'كما', 'كم', 'كن', 'لهم', 'لنا', 'لي', 'لك', 'نا', 'ات', 'ون', 'ين', 'يه', 'ه', 'ي'];

  // كلمات مختلفة بتعني نفس الحاجة في الكلام عن التطبيق
  var SYNS = { 'اشتغل': 'شتغل', 'امتحان': 'اختبار', 'امتحانات': 'اختبار', 'اختبارات': 'اختبار', 'درجه': 'درج', 'درجات': 'درج' };

  function stem(w) {
    if (w.length <= 3) return SYNS[w] || w;
    for (var i = 0; i < PREFIXES.length; i++) {
      var p = PREFIXES[i];
      if (w.indexOf(p) === 0 && w.length - p.length >= 3) { w = w.slice(p.length); break; }
    }
    for (var pass = 0; pass < 2; pass++) {
      for (var j = 0; j < SUFFIXES.length; j++) {
        var sfx = SUFFIXES[j];
        if (w.length - sfx.length >= 3 && w.slice(-sfx.length) === sfx) { w = w.slice(0, -sfx.length); break; }
      }
    }
    return SYNS[w] || w;
  }

  var PUNCT = /[\u060C\u061B\u061F\u066A-\u066D\u06D4\u00AB\u00BB\u200B-\u200F\u202A-\u202E\u2066-\u2069'"\u2018\u2019\u201C\u201D]/g;

  function tokenize(s) {
    var raw = normalize(s).replace(PUNCT, ' ').replace(/[^a-z0-9\u0600-\u06FF]+/g, ' ').split(/\s+/);
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      var w = raw[i];
      if (!w || w.length < 2) continue;
      if (STOP_SET[w]) continue;
      out.push(stem(w));
    }
    return out;
  }

  function uniq(arr) {
    var seen = {}, out = [];
    for (var i = 0; i < arr.length; i++) if (!seen[arr[i]]) { seen[arr[i]] = 1; out.push(arr[i]); }
    return out;
  }

  /* ---------------- 2. BM25 على مكتبة المعلومات ---------------- */

  var K1 = 1.4, B = 0.72;

  function splitSentences(text) {
    var parts = String(text || '').split(/[.؟!\n]+/);
    var merged = [];
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i].trim();
      if (!p) continue;
      // الجملة القصيرة أوي بتتلزق باللي بعدها عشان متبقاش قطعة لوحدها
      if (merged.length && merged[merged.length - 1].length < 18) {
        merged[merged.length - 1] = merged[merged.length - 1] + '. ' + p;
      } else {
        merged.push(p);
      }
    }
    var out = [];
    for (var j = 0; j < merged.length; j++) {
      out.push(merged[j] + (/[؟!]$/.test(merged[j]) ? '' : '.'));
    }
    return out;
  }

  function buildIndex(entries) {
    var chunks = [];
    entries.forEach(function (e, ei) {
      var titleTokens = tokenize(e.title || '');
      var sents = splitSentences(e.text || '');
      if (!sents.length) sents = [String(e.text || '')];
      sents.forEach(function (s, si) {
        chunks.push({
          entryIndex: ei,
          entry: e,
          sentenceIndex: si,
          text: s,
          tokens: titleTokens.concat(titleTokens, tokenize(s))
        });
      });
    });

    var df = {}, totalLen = 0;
    chunks.forEach(function (c) {
      totalLen += c.tokens.length;
      var tf = {};
      c.tokens.forEach(function (t) { tf[t] = (tf[t] || 0) + 1; });
      c.tf = tf;
      Object.keys(tf).forEach(function (t) { df[t] = (df[t] || 0) + 1; });
    });

    return {
      chunks: chunks,
      df: df,
      N: chunks.length,
      avgdl: chunks.length ? totalLen / chunks.length : 1
    };
  }

  function idf(index, term) {
    var n = index.df[term] || 0;
    return Math.log(1 + (index.N - n + 0.5) / (n + 0.5));
  }

  // كلمات عامة موجودة في أي سؤال تقريبًا، فوزنها أقل
  var GENERIC = { 'تطبيق': 1, 'موقع': 1, 'ينفع': 1, 'اقدر': 1, 'عايز': 1, 'محتاج': 1, 'اعمل': 1, 'ممكن': 1, 'برنامج': 1, 'حاجه': 1, 'حاجا': 1, 'شغل': 1 };

  function termWeight(t) { return GENERIC[t] ? 0.35 : 1; }

  function bm25(index, chunk, queryTerms) {
    var score = 0, dl = chunk.tokens.length || 1;
    for (var i = 0; i < queryTerms.length; i++) {
      var t = queryTerms[i];
      var tf = chunk.tf[t];
      if (!tf) continue;
      score += termWeight(t) * idf(index, t) * (tf * (K1 + 1)) / (tf + K1 * (1 - B + B * dl / index.avgdl));
    }
    return score;
  }

  function search(index, query, limit) {
    var qTerms = uniq(tokenize(query));
    if (!qTerms.length) return [];
    var results = index.chunks.map(function (c) {
      var s = bm25(index, c, qTerms);
      if (s <= 0) return null;
      var matchedW = 0, totalW = 0;
      for (var i = 0; i < qTerms.length; i++) {
        var w = termWeight(qTerms[i]);
        totalW += w;
        if (c.tf[qTerms[i]]) matchedW += w;
      }
      var coverage = totalW ? matchedW / totalW : 0;
      return { chunk: c, score: s * (0.55 + 0.45 * coverage), coverage: coverage };
    }).filter(Boolean);
    results.sort(function (a, b) { return b.score - a.score; });
    return results.slice(0, limit || 4);
  }

  /* ---------------- 3. مصنّف النوايا (Naive Bayes) ----------------
     ده بيتدرّب فعلاً عند التحميل على الجُمل اللي تحت.
     مش بيتحمّل من أي مكان، ومفيش أوزان جاهزة، بيحسبها هنا. */

  var INTENT_TRAINING = {
    greeting: ['اهلا', 'هاي', 'هلا بيك', 'السلام عليكم', 'صباح الخير', 'مساء الخير', 'ازيك', 'عامل ايه', 'اخبارك ايه', 'ازيك يا صاحبي'],
    thanks: ['شكرا', 'متشكر', 'تسلم', 'شكرا جدا', 'ربنا يكرمك', 'ميرسي'],
    identity: ['انت مين', 'مين انت', 'اسمك ايه', 'انت ايه', 'مين عملك', 'انت موديل ايه', 'انت ذكاء اصطناعي'],
    help: ['بتعرف تعمل ايه', 'بتعرف ايه', 'ساعدني', 'مساعدة', 'اقدر اسالك عن ايه', 'بتعرف تجاوب على ايه', 'تقدر تساعدني في ايه'],
    about: ['التطبيق ده ايه', 'joo exams ايه', 'ايه هو التطبيق', 'التطبيق بيعمل ايه', 'عرفني بالتطبيق', 'الموقع ده ايه'],
    create: ['ازاي اعمل امتحان', 'اعمل اختبار', 'ازاي اعمل اختبار جديد', 'ابدأ امتحان', 'اضيف اسئلة', 'اكتب سؤال', 'اعمل امتحان جديد'],
    types: ['انواع الاسئلة', 'ايه انواع الاسئلة', 'اختيار من متعدد', 'صح وغلط', 'سؤال مقالي', 'ازاي اضيف سؤال', 'السؤال المقالي'],
    link: ['اللينك', 'لينك الاختبار', 'ازاي ابعت اللينك', 'انسخ اللينك', 'اللينك بيظهر امتى', 'اللينك مش بيفتح', 'فين اللينك'],
    results: ['الاجابات ترجع ازاي', 'الدرجات', 'الطالب بيشوف درجته', 'رسالة واتساب', 'ازاي اشوف الاجابات', 'النتيجة بتوصل ازاي'],
    students: ['ادارة الطلاب', 'فصول', 'لوحة تحكم', 'متابعة الطلاب', 'قايمة الطلاب', 'فيه طلاب'],
    price: ['بكام', 'السعر', 'مجاني ولا لا', 'فيه فلوس', 'اشتراك', 'بكام التطبيق'],
    privacy: ['بياناتي', 'الخصوصية', 'الاختبارات بتتحفظ فين', 'بيانات المتصفح', 'الامتحان بيتحفظ فين'],
    out: ['الطقس النهاردة', 'مين كسب ماتش امبارح', 'اكتبلي كود بايثون', 'ترجملي الكلام ده', 'ايه عاصمة فرنسا', 'اعمللي اكل', 'قولي نكتة', 'مين رئيس امريكا', 'احسبلي الضرايب', 'اكتبلي مقال', 'ايه افضل موبايل', 'مين بطل الدوري', 'ازاي اتعلم انجليزي']
  };

  function trainIntentModel() {
    var vocab = {}, docs = [], classes = Object.keys(INTENT_TRAINING);
    classes.forEach(function (label) {
      INTENT_TRAINING[label].forEach(function (phrase) {
        var toks = tokenize(phrase);
        if (!toks.length) return;
        docs.push({ label: label, tokens: toks });
        toks.forEach(function (t) { vocab[t] = (vocab[t] || 0) + 1; });
      });
    });

    var vocabSize = Object.keys(vocab).length || 1;
    var counts = {}, totals = {}, prior = {};
    classes.forEach(function (c) { counts[c] = {}; totals[c] = 0; });

    docs.forEach(function (d) {
      counts[d.label].__docs = (counts[d.label].__docs || 0) + 1;
      d.tokens.forEach(function (t) {
        counts[d.label][t] = (counts[d.label][t] || 0) + 1;
        totals[d.label]++;
      });
    });
    classes.forEach(function (c) { prior[c] = (counts[c].__docs || 0) / docs.length; });

    return {
      vocabSize: vocabSize,
      classes: classes,
      counts: counts,
      totals: totals,
      prior: prior,
      docsCount: docs.length,
      vocabCount: vocabSize
    };
  }

  function predictIntent(model, text) {
    var toks = tokenize(text);
    if (!toks.length) return { label: 'out', confidence: 0 };
    var logps = {};
    model.classes.forEach(function (c) {
      var lp = Math.log(model.prior[c] || 1e-6);
      var denom = model.totals[c] + model.vocabSize;
      toks.forEach(function (t) {
        var cnt = model.counts[c][t] || 0;
        lp += Math.log((cnt + 1) / denom);
      });
      logps[c] = lp;
    });
    var max = -Infinity;
    Object.keys(logps).forEach(function (c) { if (logps[c] > max) max = logps[c]; });
    var sum = 0;
    Object.keys(logps).forEach(function (c) { sum += Math.exp(logps[c] - max); });
    var best = null, bestP = 0;
    Object.keys(logps).forEach(function (c) {
      var p = Math.exp(logps[c] - max) / sum;
      if (p > bestP) { bestP = p; best = c; }
    });
    return { label: best, confidence: bestP };
  }

  /* ---------------- 4. الحساب ---------------- */

  function toAsciiDigits(s) {
    return String(s)
      .replace(/[\u0660-\u0669]/g, function (d) { return String(d.charCodeAt(0) - 0x0660); })
      .replace(/[\u06F0-\u06F9]/g, function (d) { return String(d.charCodeAt(0) - 0x06F0); });
  }

  function evalExpr(src) {
    var i = 0;
    function peek() { while (src[i] === ' ') i++; return src[i]; }
    function expr() {
      var v = term();
      for (;;) {
        var c = peek();
        if (c === '+') { i++; v += term(); }
        else if (c === '-') { i++; v -= term(); }
        else return v;
      }
    }
    function term() {
      var v = power();
      for (;;) {
        var c = peek();
        if (c === '*') { i++; v *= power(); }
        else if (c === '/') { i++; v /= power(); }
        else if (c === '%') { i++; v %= power(); }
        else return v;
      }
    }
    function power() {
      var v = unary();
      if (peek() === '^') { i++; v = Math.pow(v, power()); }
      return v;
    }
    function unary() {
      var c = peek();
      if (c === '-') { i++; return -unary(); }
      if (c === '+') { i++; return unary(); }
      return atom();
    }
    function atom() {
      if (peek() === '(') {
        i++;
        var v = expr();
        if (peek() === ')') i++;
        return v;
      }
      var m = /^[0-9]+(\.[0-9]+)?/.exec(src.slice(i));
      if (!m) throw new Error('bad expression');
      i += m[0].length;
      return parseFloat(m[0]);
    }
    var v = expr();
    if (src.slice(i).trim()) throw new Error('trailing input');
    return v;
  }

  function tryArithmetic(text) {
    var t = toAsciiDigits(text)
      .replace(/[×✕xX]/g, '*')
      .replace(/[÷]/g, '/')
      .replace(/[−–،]/g, '-')
      .replace(/[،,]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!/\d/.test(t)) return null;
    if (!/[+\-*/%^]/.test(t)) return null;
    if (!/^[0-9+\-*/%^(). ]+$/.test(t)) return null;
    if (t.length > 120) return null;
    var v;
    try { v = evalExpr(t); } catch (e) { return null; }
    if (!isFinite(v)) return null;
    var rounded = Math.round(v * 1e6) / 1e6;
    return { expression: t, value: rounded };
  }

  /* ---------------- 5. القواعد المباشرة ---------------- */

  var OPEN_VERB = /(افتح|هات|وريني|فين|جبلي|جيب|لينك|رابط|ادخل|خدني)/;
  var APP_WORD = /(تطبيق|joo|exams|الموقع|التطبيق)/;
  var QUESTIONISH = /(ازاي|ازاى|امتى|ليه|يعني ايه|ايه معنى|بتعمل ايه|بيعمل ايه)/;
  var OUT_TOPICS = /(ترجم|ترجمه|كود|برمجه|بايثون|جافاسكريبت|نكته|ماتش|الدوري|طقس|الجو النهارده|عاصمه|رئيس|وصفه|اطبخ|قصيده|فيلم|اغنيه|اسهم|عمله|دولار|رياضيات تانيه)/;

  function stripForRule(text) {
    return normalize(text).replace(/\s+/g, ' ').trim();
  }

  function ruleTime() {
    var now = new Date();
    var time, date;
    try {
      time = new Intl.DateTimeFormat('ar-EG', { hour: '2-digit', minute: '2-digit' }).format(now);
      date = new Intl.DateTimeFormat('ar-EG', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(now);
    } catch (e) {
      time = now.getHours() + ':' + now.getMinutes();
      date = now.toString();
    }
    return { text: 'الساعة دلوقتي ' + time + '، و' + date + '. (الوقت من جهازك)', sources: [], kind: 'rule' };
  }

  function ruleDate() {
    var now = new Date();
    var date;
    try {
      date = new Intl.DateTimeFormat('ar-EG', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(now);
    } catch (e) {
      date = now.toString();
    }
    return { text: 'النهاردة ' + date + '. (التاريخ من جهازك)', sources: [], kind: 'rule' };
  }

  function ruleOpenApp() {
    return {
      text: 'ده JOO EXAMS PRO، اعمل اختبار، خد لينك واحد، وابعته لطلابك على واتساب.',
      sources: [],
      kind: 'rule',
      card: {
        type: 'app',
        title: 'JOO EXAMS PRO',
        desc: 'اختبار في دقيقة، ولينك على واتساب.',
        label: 'افتح التطبيق',
        url: 'https://jooai5.github.io/joo-exams-pro/'
      }
    };
  }

  /* ---------------- 6. التجميع ---------------- */

  var MIN_SCORE = 1.0;
  var MIN_COVERAGE = 0.45;

  function buildAnswerText(entry, sentenceIndex) {
    var sents = splitSentences(entry.text || '');
    if (!sents.length) return String(entry.text || '');
    if (sents.length <= 2) return sents.join(' ');
    if (String(entry.text || '').length <= 240) return sents.join(' ');
    var start = Math.min(sentenceIndex, sents.length - 1);
    var picked = sents.slice(start, start + 2);
    var text = picked.join(' ');
    if (text.length < 45 && sents.length > picked.length) {
      text = sents.slice(start, start + 3).join(' ');
    }
    return text;
  }

  function fallbackText(index, results, query) {
    var lines = ['مش عندي إجابة للسؤال ده في مكتبة معلوماتي، ومش هخترع واحدة.'];
    if (results && results.length) {
      var near = results.slice(0, 2).map(function (r) { return '«' + r.chunk.entry.title + '»'; });
      lines.push('أقرب حاجات عندي: ' + near.join(' و ') + '.');
    }
    lines.push('عقلي هو ملف knowledge.js، لو ضفت فيه سطر عن الموضوع ده، هجاوبك عليه بعد التحديث.');
    return lines.join('\n');
  }

  function createBrain(options) {
    options = options || {};
    var entries = options.entries || [];
    var index = buildIndex(entries);
    var intentModel = trainIntentModel();

    function answer(input) {
      var text = String(input == null ? '' : input).trim();
      if (!text) return { text: 'اكتب سؤالك الأول.', sources: [] };

      var low = stripForRule(text);

      // 1) حساب
      var arith = tryArithmetic(text);
      if (arith) {
        var pretty = arith.expression.replace(/\*/g, '×').replace(/\//g, '÷').replace(/\s+/g, ' ');
        return { text: pretty + ' = ' + arith.value, sources: [], kind: 'calc' };
      }

      // 2) الساعة والتاريخ
      if (/(الساعه|الوقت|التوقيت)/.test(low) && !/(امتحان|اختبار|لينك)/.test(low)) return ruleTime();
      if (/(التاريخ|تاريخ النهارده|تاريخ اليوم|النهارده كام|اليوم كام|انهي يوم|يوم ايه)/.test(low)) return ruleDate();

      // 3) مسح المحادثة
      if (/(امسح|مسح|احذف)/.test(low) && /(محادثه|شات|كلام|رسايل)/.test(low)) {
        return { text: 'هتمسح المحادثة كلها. متأكد؟', sources: [], kind: 'rule', action: 'clear' };
      }

      // 4) فتح JOO EXAMS PRO
      if (OPEN_VERB.test(low) && APP_WORD.test(low) && !QUESTIONISH.test(low)) return ruleOpenApp();

      // 5) تحيات وشكر
      if (/^(اهلا|هاي|هلا|السلام عليكم|صباح الخير|مساء الخير|ازيك|عامل ايه|اخبارك|صباح الفل)/.test(low)) {
        return { text: 'أهلاً. اسألني عن JOO EXAMS PRO، أو قوللي عايز تعمل إيه.', sources: [], kind: 'rule' };
      }
      if (/^(شكرا|متشكر|تسلم|ميرسي|ربنا يكرمك)/.test(low)) {
        return { text: 'العفو. لو احتجت حاجة تانية، أنا هنا.', sources: [], kind: 'rule' };
      }

      // 6) هو مين
      if (/(مين انت|انت مين|اسمك ايه|انت ايه|انت موديل|انت شات)/.test(low)) {
        return {
          text: 'أنا JOO AI، إصدار 1. من غير مفتاح، عقلي مكتبة معلومات انت بتكتبها + قواعد + بحث نصي جوه المتصفح. ولو حطيت مفتاح Gemini في الإعدادات، بجاوب بالموديل الكبير من غير أي سيرفر بيني وبينه. في الحالتين مفيش بيانات بتعدي عليّا أنا.',
          sources: [{ title: 'JOO AI، v1' }],
          kind: 'rule'
        };
      }

      // 7) بيعرف يعمل إيه
      if (/(بتعرف تعمل|بتعرف ايه|تقدر تعمل|مساعدة|ساعدني|بتعرف تجاوب)/.test(low)) {
        return {
          text: 'من غير مفتاح: بجاوب من مكتبة معلومات JOO، أقولك الساعة والتاريخ، أحسب أي عملية حسابية، وأفتحلك JOO EXAMS PRO.\nولو حطيت مفتاح Gemini في الإعدادات، أقدر أجاوب على أي حاجة تانية.',
          sources: [],
          kind: 'rule'
        };
      }

      // 7.5) برّه الموضوع
      if (OUT_TOPICS.test(low)) {
        return {
          text: 'ده برّه شغلي. أنا شغال على JOO EXAMS PRO ومكتبة معلوماته بس، مفيش عندي ترجمة ولا كود ولا أخبار ولا طقس.\nلو عايز، ضيف الموضوع ده في knowledge.js وأنا هجاوبك عليه.',
          sources: [],
          kind: 'out-of-scope'
        };
      }
      if (/(مين عمل|مين صمم|مين برمج|مين طور|مين بني)/.test(low)) {
        return {
          text: 'مش عندي المعلومة دي في مكتبتي. لو انت عارف مين عمل التطبيق، ضيفها في knowledge.js وأنا هقولها بعد كده.',
          sources: [],
          kind: 'rule'
        };
      }

      // 8) بحث في المكتبة
      var results = search(index, text, 4);
      var intent = predictIntent(intentModel, text);
      var best = results[0];

      if (intent.label === 'out' && intent.confidence >= 0.45 && (!best || best.coverage < 0.7)) {
        return {
          text: 'السؤال ده برّه مكتبتي، ومش هخترع إجابة.\nأنا شغال على مكتبة معلومات JOO EXAMS PRO + قواعد بسيطة. اسألني عن التطبيق أو الامتحانات، أو ضيف الموضوع ده في knowledge.js.',
          sources: [],
          kind: 'out-of-scope'
        };
      }

      if (!best || best.score < MIN_SCORE || best.coverage < MIN_COVERAGE) {
        return { text: fallbackText(index, results, text), sources: [], kind: 'miss' };
      }

      var answerText = buildAnswerText(best.chunk.entry, best.chunk.sentenceIndex);
      var sources = [{ title: best.chunk.entry.title, source: best.chunk.entry.source }];

      // جملة تانية من عنصر تاني لو قريبة في الدرجة
      for (var i = 1; i < results.length; i++) {
        var r = results[i];
        if (r.chunk.entryIndex !== best.chunk.entryIndex && r.coverage >= 0.6 && r.score >= best.score * 0.9) {
          answerText += '\n\n' + buildAnswerText(r.chunk.entry, r.chunk.sentenceIndex);
          sources.push({ title: r.chunk.entry.title, source: r.chunk.entry.source });
          break;
        }
      }

      return { text: answerText, sources: sources, kind: 'kb' };
    }

    return {
      answer: answer,
      search: function (q, n) { return search(index, q, n); },
      intent: function (q) { return predictIntent(intentModel, q); },
      stats: {
        entries: entries.length,
        chunks: index.chunks.length,
        intentDocs: intentModel.docsCount,
        intentVocab: intentModel.vocabCount,
        intentClasses: intentModel.classes.length
      }
    };
  }

  return {
    createBrain: createBrain,
    normalize: normalize,
    tokenize: tokenize,
    stem: stem,
    tryArithmetic: tryArithmetic,
    splitSentences: splitSentences
  };
});
