/* Синхронизация картотек и журнала занятий с Google-таблицей.
   Подключается одной строкой <script src="sync.js"></script> в <head> каждой страницы.
   Без настройки ничего не меняется: страницы работают как раньше, но без кнопок правки (режим просмотра). */
(function(){
  'use strict';
  var PREFIXES = ['kartoteka','oru','ovd','stroevye','ritmika','sportgames'];
  var KEYS = [];
  PREFIXES.forEach(function(p){ ['overrides','custom','deleted'].forEach(function(s){ KEYS.push(p+'_'+s+'_v1'); }); });
  KEYS.push('konspekt_saved_v1','konspekt_journal_v1');
  var CFG_KEY='sync_cfg_v1', META_KEY='sync_meta_v1', PEND_KEY='sync_pending_v1', LAST_KEY='sync_last_v1', RELOAD_KEY='sync_reload_v1';

  var rawGet = Storage.prototype.getItem, rawSet = Storage.prototype.setItem, rawRemove = Storage.prototype.removeItem;
  function ls(k){ try{ return rawGet.call(localStorage,k); }catch(e){ return null; } }
  function lsSet(k,v){ try{ rawSet.call(localStorage,k,v); return true; }catch(e){ return false; } }
  function jget(k,fb){ try{ var v=ls(k); return v?JSON.parse(v):fb; }catch(e){ return fb; } }
  function jset(k,v){ return lsSet(k, JSON.stringify(v)); }
  function isKey(k){ return KEYS.indexOf(k) >= 0; }

  var cfg = jget(CFG_KEY, {url:'', key:'', local:false});
  var connected = !!(cfg.url && cfg.key);
  var meta = jget(META_KEY, {});
  var pend = jget(PEND_KEY, {});
  var applying = false, busy = false, timer = null;

  function setMode(){
    try{ document.documentElement.classList.toggle('no-edit', !connected && !cfg.local); }catch(e){}
  }
  setMode();

  // ---- отслеживание изменений данных ----
  function touched(k){
    meta[k] = Date.now(); jset(META_KEY, meta);
    if(connected){ pend[k] = 1; jset(PEND_KEY, pend); schedule(); }
    paintStatus();
  }
  Storage.prototype.setItem = function(k,v){
    rawSet.call(this,k,v);
    if(this===localStorage && !applying && isKey(k)){ try{ touched(k); }catch(e){} }
  };
  Storage.prototype.removeItem = function(k){
    rawRemove.call(this,k);
    if(this===localStorage && !applying && isKey(k)){ try{ touched(k); }catch(e){} }
  };

  // ---- обмен с таблицей ----
  function post(payload, url, key){
    var body = JSON.stringify(Object.assign({ key: key || cfg.key }, payload));
    return fetch(url || cfg.url, { method:'POST', body: body, redirect:'follow' })
      .then(function(r){ return r.json(); });
  }
  function schedule(){ clearTimeout(timer); timer = setTimeout(flush, 1500); }
  function flush(){
    if(!connected || busy) return Promise.resolve();
    var keys = Object.keys(pend);
    if(!keys.length) return Promise.resolve();
    busy = true; paintStatus();
    var chain = Promise.resolve();
    keys.forEach(function(k){
      chain = chain.then(function(){
        var v = ls(k);
        return post({ action:'set', doc:k, json:v, ts:meta[k]||Date.now() }).then(function(res){
          if(res && res.ok){ delete pend[k]; jset(PEND_KEY, pend); }
          else throw new Error((res && res.error) || 'ошибка записи');
        });
      });
    });
    return chain.then(function(){ jset(LAST_KEY, Date.now()); lastError=''; })
      .catch(function(e){ lastError = String(e && e.message || e); })
      .then(function(){ busy = false; paintStatus(); });
  }
  var lastError = '';
  function apply(k, json, ts){
    applying = true;
    try{ if(json===null || json===undefined || json==='') rawRemove.call(localStorage,k); else rawSet.call(localStorage,k,json); }catch(e){}
    applying = false;
    meta[k] = ts; jset(META_KEY, meta);
  }
  function reloadOnce(){
    try{
      var last = parseInt(sessionStorage.getItem(RELOAD_KEY)||'0',10);
      if(!last || Date.now()-last > 30000){ sessionStorage.setItem(RELOAD_KEY, String(Date.now())); location.reload(); return true; }
    }catch(e){}
    return false;
  }
  function pull(opts){
    if(!connected) return Promise.resolve(false);
    busy = true; paintStatus();
    return post({ action:'getAll' }).then(function(res){
      if(!res || !res.ok) throw new Error((res && res.error) || 'нет ответа');
      var remote = res.docs || {}, changed = false;
      KEYS.forEach(function(k){
        var r = remote[k], lv = ls(k), lt = meta[k] || 0;
        if(r){
          if(r.ts > lt){
            if(lt===0 && lv!==null && lv!==r.json){ lsSet('sync_backup_'+k, lv); }   // старые локальные данные не теряем
            apply(k, r.json, r.ts); changed = true;
          } else if(lt > r.ts){ pend[k] = 1; }
        } else if(lv !== null){
          if(!meta[k]) meta[k] = Date.now();
          pend[k] = 1;
        }
      });
      jset(META_KEY, meta); jset(PEND_KEY, pend);
      jset(LAST_KEY, Date.now()); lastError = '';
      busy = false; paintStatus();
      if(changed && !(opts && opts.noReload)){ if(reloadOnce()) return true; }
      return flush().then(function(){ return changed; });
    }).catch(function(e){ busy = false; lastError = String(e && e.message || e); paintStatus(); return false; });
  }

  // ---- интерфейс: кнопка и окно настройки ----
  var fab, panel, statusEl;
  function fmtTime(ts){ try{ return new Date(ts).toLocaleString('ru-RU',{hour:'2-digit',minute:'2-digit',day:'2-digit',month:'2-digit'}); }catch(e){ return ''; } }
  function statusText(){
    if(!connected) return cfg.local ? 'Правка только на этом устройстве (без таблицы)' : 'Режим просмотра. Чтобы править, введите адрес и ключ.';
    if(lastError) return 'Нет связи с таблицей: '+lastError+'. Изменения сохранены на устройстве и уйдут позже.';
    var n = Object.keys(pend).length;
    if(busy) return 'Синхронизация…';
    if(n) return 'Ожидают отправки: '+n;
    var last = jget(LAST_KEY, 0);
    return 'Подключено к таблице'+(last ? ' · обмен '+fmtTime(last) : '');
  }
  function paintStatus(){
    if(statusEl) statusEl.textContent = statusText();
    if(fab){
      fab.textContent = connected ? (lastError ? '☁ !' : (Object.keys(pend).length||busy ? '☁ …' : '☁ ✓')) : '☁';
      fab.title = statusText();
    }
  }
  function build(){
    var st = document.createElement('style');
    st.textContent =
      'html.no-edit .addbar, html.no-edit .card-actions, html.no-edit #importBtn{display:none !important;}'+
      '.sync-fab{position:fixed;right:12px;bottom:12px;z-index:60;font:600 13px Georgia,serif;background:#fffdf7;color:#6b4a2f;border:1px solid #6b4a2f;border-radius:18px;padding:6px 12px;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.18);}'+
      '.sync-ov{position:fixed;inset:0;background:rgba(42,39,35,.45);display:none;align-items:flex-start;justify-content:center;padding:20px 12px;overflow:auto;z-index:70;}'+
      '.sync-ov.open{display:flex;}'+
      '.sync-box{background:#fffdf7;border:1px solid #d8cdb4;border-radius:6px;max-width:520px;width:100%;padding:16px 18px;font:14px/1.5 Georgia,serif;color:#2a2723;}'+
      '.sync-box h3{margin:0 0 6px;font-weight:400;font-size:18px;}'+
      '.sync-box label{display:block;font-size:12.5px;color:#6b6358;margin:10px 0 3px;}'+
      '.sync-box input[type=text],.sync-box input[type=password]{width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid #d8cdb4;border-radius:4px;font:14px Georgia,serif;background:#fff;}'+
      '.sync-box button{font:13px Georgia,serif;border:1px solid #6b4a2f;background:#fffdf7;color:#6b4a2f;border-radius:14px;padding:6px 14px;cursor:pointer;margin:10px 8px 0 0;}'+
      '.sync-box button.pri{background:#6b4a2f;color:#fff;}'+
      '.sync-st{font-size:13px;margin:8px 0;padding:6px 10px;background:#f1ebdc;border-radius:4px;}'+
      '@media print{.sync-fab,.sync-ov{display:none !important;}}';
    document.head.appendChild(st);
    fab = document.createElement('button'); fab.type='button'; fab.className='sync-fab no-print';
    fab.addEventListener('click', function(){ openPanel(); });
    document.body.appendChild(fab);
    panel = document.createElement('div'); panel.className='sync-ov';
    panel.innerHTML =
      '<div class="sync-box"><h3>Синхронизация с Google-таблицей</h3>'+
      '<div class="sync-st" id="syncStatusLine"></div>'+
      '<label>Адрес скрипта (https://script.google.com/…/exec)</label><input type="text" id="syncUrl" autocomplete="off">'+
      '<label>Ключ</label><input type="password" id="syncKey" autocomplete="off">'+
      '<label style="display:flex;gap:8px;align-items:center;margin-top:12px;"><input type="checkbox" id="syncLocal"> править только на этом устройстве, без таблицы</label>'+
      '<div><button type="button" class="pri" id="syncSave">Проверить и сохранить</button>'+
      '<button type="button" id="syncNow">Синхронизировать сейчас</button>'+
      '<button type="button" id="syncOff">Отключить</button>'+
      '<button type="button" id="syncClose">Закрыть</button></div>'+
      '<div class="sync-st" id="syncMsg" style="display:none;"></div>'+
      '<p style="font-size:12px;color:#6b6358;margin:10px 0 0;">Адрес и ключ хранятся только в этом браузере и в код сайта не попадают. Без них сайт показывает картотеки в режиме просмотра.</p></div>';
    document.body.appendChild(panel);
    statusEl = panel.querySelector('#syncStatusLine');
    panel.addEventListener('click', function(e){ if(e.target===panel) closePanel(); });
    panel.querySelector('#syncClose').addEventListener('click', closePanel);
    panel.querySelector('#syncSave').addEventListener('click', onSave);
    panel.querySelector('#syncNow').addEventListener('click', function(){
      if(!connected){ msg('Сначала введите адрес и ключ.'); return; }
      msg('Обмен с таблицей…'); pull().then(function(){ msg(lastError ? 'Не удалось: '+lastError : 'Готово.'); });
    });
    panel.querySelector('#syncOff').addEventListener('click', function(){
      cfg = {url:'', key:'', local:false}; jset(CFG_KEY, cfg); connected = false; setMode(); paintStatus();
      panel.querySelector('#syncUrl').value=''; panel.querySelector('#syncKey').value=''; msg('Отключено. Данные на этом устройстве сохранены.');
    });
    paintStatus();
  }
  function msg(t){ var m = panel.querySelector('#syncMsg'); m.style.display='block'; m.textContent = t; }
  function openPanel(){
    panel.querySelector('#syncUrl').value = cfg.url || '';
    panel.querySelector('#syncKey').value = cfg.key || '';
    panel.querySelector('#syncLocal').checked = !!cfg.local;
    panel.querySelector('#syncMsg').style.display='none';
    paintStatus(); panel.classList.add('open');
  }
  function closePanel(){ panel.classList.remove('open'); }
  function onSave(){
    var url = panel.querySelector('#syncUrl').value.trim();
    var key = panel.querySelector('#syncKey').value.trim();
    var local = panel.querySelector('#syncLocal').checked;
    if(!url && !key){
      cfg = {url:'', key:'', local:local}; jset(CFG_KEY, cfg); connected = false; setMode(); paintStatus();
      msg(local ? 'Включена правка на этом устройстве.' : 'Сохранено (режим просмотра).'); return;
    }
    if(!/^https:\/\/script\.google\.com\//.test(url)){ msg('Адрес должен начинаться с https://script.google.com/'); return; }
    if(!key){ msg('Введите ключ.'); return; }
    msg('Проверяю связь…');
    post({ action:'ping' }, url, key).then(function(res){
      if(!res || !res.ok){ msg('Ключ не принят или скрипт настроен неверно: '+((res && res.error)||'нет ответа')); return; }
      cfg = {url:url, key:key, local:local}; jset(CFG_KEY, cfg); connected = true; setMode();
      msg('Связь есть. Загружаю данные из таблицы…');
      pull().then(function(){ msg(lastError ? 'Связь есть, но обмен не удался: '+lastError : 'Готово: данные синхронизированы.'); });
    }).catch(function(e){ msg('Не удалось связаться: '+(e && e.message || e)+'. Проверьте адрес и что доступ скрипта — «Все».'); });
  }

  function init(){
    build();
    if(connected){ pull(); }
    window.addEventListener('online', function(){ if(connected){ flush(); } });
  }
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();

  window.KonspektSync = { connected:function(){ return connected; }, pull:pull, flush:flush, keys:KEYS.slice() };
})();
