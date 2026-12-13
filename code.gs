/**
 * Хранилище для сайта «Картотеки физкультурных занятий».
 * Вставьте этот код в Apps Script, замените КЛЮЧ на свой и разверните как веб-приложение.
 * Данные хранятся на листе «Данные» (не удаляйте его); лист «Журнал» заполняется автоматически для чтения.
 */
var КЛЮЧ = 'ЗАМЕНИТЕ_НА_СВОЙ_КЛЮЧ';

var ЛИСТ_ДАННЫЕ = 'Данные';
var ЛИСТ_ЖУРНАЛ = 'Журнал';
var КУСОК = 40000; // в одну ячейку Google Таблиц помещается не более 50 000 символов

function doPost(e) {
  var req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return ответ_({ ok: false, error: 'неверный запрос' });
  }
  if (!req || req.key !== КЛЮЧ || КЛЮЧ === 'ЗАМЕНИТЕ_НА_СВОЙ_КЛЮЧ') {
    return ответ_({ ok: false, error: 'доступ запрещён' });
  }
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) {
    return ответ_({ ok: false, error: 'скрипт занят, повторите' });
  }
  try {
    if (req.action === 'ping') return ответ_({ ok: true });
    if (req.action === 'getAll') return ответ_({ ok: true, docs: прочитатьВсё_() });
    if (req.action === 'set') {
      if (typeof req.doc !== 'string' || !req.doc) return ответ_({ ok: false, error: 'нет имени документа' });
      записать_(req.doc, req.json, Number(req.ts) || Date.now());
      if (req.doc === 'konspekt_journal_v1') обновитьЖурнал_(req.json);
      return ответ_({ ok: true });
    }
    return ответ_({ ok: false, error: 'неизвестное действие' });
  } catch (err) {
    return ответ_({ ok: false, error: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

function doGet() {
  return ответ_({ ok: true, info: 'Скрипт работает. Обращайтесь к нему с сайта.' });
}

function ответ_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function лист_(имя) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(имя);
  if (!sh) {
    sh = ss.insertSheet(имя);
    if (имя === ЛИСТ_ДАННЫЕ) {
      sh.getRange(1, 1, 1, 4).setValues([['документ', 'время', 'часть', 'содержимое']]);
      sh.getRange(1, 4, sh.getMaxRows(), 1).setNumberFormat('@');
    }
  }
  return sh;
}

function прочитатьВсё_() {
  var sh = лист_(ЛИСТ_ДАННЫЕ);
  var last = sh.getLastRow();
  var docs = {};
  if (last < 2) return docs;
  var rows = sh.getRange(2, 1, last - 1, 4).getValues();
  var части = {};
  rows.forEach(function (r) {
    var name = String(r[0]);
    if (!name) return;
    if (!части[name]) части[name] = { ts: Number(r[1]) || 0, parts: [] };
    части[name].parts.push({ i: Number(r[2]) || 0, t: String(r[3]) });
  });
  Object.keys(части).forEach(function (name) {
    var d = части[name];
    d.parts.sort(function (a, b) { return a.i - b.i; });
    var text = d.parts.map(function (p) { return p.t; }).join('');
    docs[name] = { ts: d.ts, json: text === '' ? null : text };
  });
  return docs;
}

function записать_(doc, json, ts) {
  var sh = лист_(ЛИСТ_ДАННЫЕ);
  var last = sh.getLastRow();
  var оставить = [];
  if (last >= 2) {
    sh.getRange(2, 1, last - 1, 4).getValues().forEach(function (r) {
      if (String(r[0]) !== doc && String(r[0]) !== '') оставить.push(r);
    });
  }
  var text = (json === null || json === undefined) ? '' : String(json);
  var n = Math.max(1, Math.ceil(text.length / КУСОК));
  for (var i = 0; i < n; i++) {
    оставить.push([doc, ts, i, text.substring(i * КУСОК, (i + 1) * КУСОК)]);
  }
  if (last >= 2) sh.getRange(2, 1, last - 1, 4).clearContent();
  if (оставить.length) {
    sh.getRange(2, 4, оставить.length, 1).setNumberFormat('@');
    sh.getRange(2, 1, оставить.length, 4).setValues(оставить);
  }
}

// Читаемый журнал занятий: можно открыть и посмотреть в таблице, но править нужно на сайте.
function обновитьЖурнал_(json) {
  var sh = лист_(ЛИСТ_ЖУРНАЛ);
  var записи = [];
  try { записи = JSON.parse(json) || []; } catch (err) { записи = []; }
  sh.clear();
  var шапка = ['Дата', 'Группа', 'Занятие', 'Оценка (1–5)', 'Упражнения и статус', 'Качества', 'Заметка'];
  var строки = [шапка];
  var статус = { ok: 'получилось', again: 'закрепить', hard: 'трудно' };
  var кач = { good: 'хорошо', work: 'подтянуть' };
  записи.sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
  записи.forEach(function (z) {
    var упр = (z.items || []).map(function (x) { return x.name + ' — ' + (статус[x.status] || x.status); }).join('\n');
    var к = Object.keys(z.qualities || {}).map(function (k) { return k + ': ' + (кач[z.qualities[k]] || z.qualities[k]); }).join('\n');
    строки.push([z.date || '', z.group || '', z.title || '', z.rating || '', упр, к, z.notes || '']);
  });
  sh.getRange(1, 1, строки.length, шапка.length).setNumberFormat('@').setValues(строки);
  sh.getRange(1, 1, 1, шапка.length).setFontWeight('bold');
  sh.setFrozenRows(1);
}
