// BINANCE EN LA MISMA TIENDA (sin página aparte): al activar, los precios pasan de Bs a USDT
// (factor = (1+gananciaUsdt)/(tasaUsd*(1+gananciaBs))) y el botón de comprar abre el pago Binance
// (monto único + Pay ID + "Ya pagué") en un modal. La ganancia USDT la pone el admin (por defecto 4%).
(function () {
  var RUTA = (location.pathname.split('/').pop() || '').toLowerCase();
  var JUEGO = { 'freefire.html': 'freefire', 'bloodstrike.html': 'bloodstrike', 'mobilelegends.html': 'mobilelegends' }[RUTA];
  if (!JUEGO) return;
  var cfg = null, modo = false, observer = null, raf = 0;
  var SEL_PRECIO = '.price-text, .precio, #montoPagar, .bank-total-amount, .sticky-cta-value .precio';
  var estilo = document.createElement('style');
  estilo.textContent = '.tienda-ayuda-atajos #btnModoBinance{grid-column:1/-1;}'
    + '.binance-overlay{position:fixed;inset:0;z-index:2147482300;background:rgba(0,0,0,.85);display:flex;align-items:center;justify-content:center;padding:16px;}'
    + '.binance-modal{position:relative;width:min(100%,400px);background:#0b1120;border:1px solid rgba(240,185,11,.5);border-radius:18px;padding:20px;color:#f1f5f9;font-family:Poppins,sans-serif;max-height:90vh;overflow:auto;}'
    + '.binance-modal h3{font-family:Montserrat,sans-serif;font-size:18px;font-weight:900;color:#f0b90b;margin:0 0 4px;}'
    + '.binance-sub{color:#94a3b8;font-size:12px;margin:0 0 12px;}'
    + '.binance-monto{font:900 28px Montserrat,sans-serif;color:#f0b90b;text-align:center;padding:12px;border:1px solid rgba(240,185,11,.5);border-radius:14px;background:rgba(240,185,11,.08);}'
    + '.binance-pay{font-size:12px;color:#94a3b8;text-align:center;margin:10px 0;word-break:break-all;}'
    + '.binance-copy{display:block;margin:0 auto;min-height:38px;padding:0 14px;border:1px solid rgba(148,163,184,.3);border-radius:10px;background:rgba(15,23,42,.9);color:#22d3ee;font:700 12px Poppins,sans-serif;cursor:pointer;}'
    + '.binance-reloj{text-align:center;color:#39ff14;font:700 14px Montserrat,sans-serif;margin:8px 0;}'
    + '.binance-ya{width:100%;min-height:48px;border:0;border-radius:12px;background:linear-gradient(135deg,#22d3ee,#39ff14);color:#0b1120;font:900 14px Montserrat,sans-serif;cursor:pointer;}'
    + '.binance-ya:disabled{opacity:.6;cursor:wait;}'
    + '.binance-msg{margin:10px 0 0;font-size:12px;text-align:center;color:#94a3b8;}'
    + '.binance-msg.ok{color:#39ff14;font-weight:700;}.binance-msg.err{color:#f87171;}'
    + '.binance-cerrar{position:absolute;top:10px;right:10px;width:34px;height:34px;border:0;border-radius:10px;background:rgba(148,163,184,.15);color:#f1f5f9;cursor:pointer;}';
  document.head.appendChild(estilo);

  function parseBs(t) {
    var s = String(t).replace(/[^\d.,-]/g, '');
    if (!s) return 0;
    var coma = s.lastIndexOf(','), punto = s.lastIndexOf('.');
    if (coma > punto) return parseFloat(s.replace(/\./g, '').replace(',', '.')) || 0;
    return parseFloat(s.replace(/,/g, '')) || 0;
  }
  function convertir(el) {
    if (!cfg || !cfg.factor) return;
    var txt = el.textContent || '';
    if (!/Bs/.test(txt)) return;
    if (el.dataset.bsOriginal === undefined) el.dataset.bsOriginal = txt;
    var usdt = parseBs(el.dataset.bsOriginal) * cfg.factor;
    el.textContent = usdt.toFixed(2) + ' USDT';
  }
  function recorrer() {
    document.querySelectorAll(SEL_PRECIO).forEach(convertir);
  }
  function restaurar() {
    document.querySelectorAll('[data-bs-original]').forEach(function (el) {
      el.textContent = el.dataset.bsOriginal; delete el.dataset.bsOriginal;
    });
  }
  function programar() {
    if (raf) return;
    raf = requestAnimationFrame(function () { raf = 0; if (modo) recorrer(); });
  }
  function activar(on) {
    modo = on;
    document.body.classList.toggle('binance-mode', on);
    var btn = document.getElementById('btnModoBinance');
    if (btn) btn.textContent = on ? '↩ Volver a Bs' : '🟡 Pagar con Binance (USDT)';
    if (on) {
      recorrer();
      if (!observer) {
        observer = new MutationObserver(programar);
        observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      }
    } else {
      if (observer) { observer.disconnect(); observer = null; }
      restaurar();
    }
  }

  // Modal de pago Binance (monto único + Ya pagué), dentro de la misma tienda.
  function modalPago() {
    var sel = document.querySelector('.product-card.selected');
    var paquete = sel ? (sel.dataset.paquete || (sel.querySelector('.diamonds-count') || {}).textContent || '') : '';
    var idEl = document.getElementById('inputPlayerId') || document.getElementById('idJugador');
    var zonaEl = document.getElementById('inputZona') || document.getElementById('zona');
    var id = idEl ? idEl.value.trim() : '';
    var zona = zonaEl ? zonaEl.value.trim() : '';
    var msg0 = document.getElementById('binanceModalMsg');
    if (!paquete) { alert('Elige un paquete primero.'); return; }
    if (!id) { alert('Escribe tu ID de jugador primero.'); return; }
    var overlay = document.createElement('div');
    overlay.className = 'binance-overlay';
    overlay.innerHTML = '<div class="binance-modal">'
      + '<button type="button" class="binance-cerrar" aria-label="Cerrar">✕</button>'
      + '<h3>🟡 Pagar con Binance</h3>'
      + '<p class="binance-sub">' + paquete + '</p>'
      + '<div class="binance-monto" id="binanceMonto">Reservando monto…</div>'
      + '<p class="binance-pay">Pay ID: <strong id="binancePay">—</strong></p>'
      + '<button type="button" class="binance-copy" id="binanceCopy">Copiar monto</button>'
      + '<div class="binance-reloj" id="binanceReloj"></div>'
      + '<button type="button" class="binance-ya" id="binanceYa">Ya pagué</button>'
      + '<p class="binance-msg" id="binanceModalMsg"></p>'
      + '</div>';
    document.body.appendChild(overlay);
    var intento = null, reloj = null, sondeo = null;
    function cerrar() { clearInterval(reloj); clearInterval(sondeo); overlay.remove(); }
    overlay.querySelector('.binance-cerrar').addEventListener('click', cerrar);
    overlay.addEventListener('click', function (e) { if (e.target === overlay) cerrar(); });
    var msg = overlay.querySelector('#binanceModalMsg');
    fetch('/api/recargar?accion=binance_crear', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ juego: JUEGO, paquete: paquete, id: id, zona: zona }) })
      .then(function (r) { return r.json(); }).then(function (d) {
        if (d.status !== 'success') { msg.textContent = d.message || 'No se pudo generar.'; msg.className = 'binance-msg err'; return; }
        intento = d;
        overlay.querySelector('#binanceMonto').textContent = Number(d.monto).toFixed(2) + ' USDT';
        overlay.querySelector('#binancePay').textContent = d.payId;
        msg.textContent = 'Envía EXACTAMENTE ese monto. Se confirma solo al llegar.';
        reloj = setInterval(function () {
          var ms = Date.parse(d.vence) - Date.now();
          if (ms <= 0) { overlay.querySelector('#binanceReloj').textContent = 'Vencido'; clearInterval(reloj); return; }
          var s = Math.floor(ms / 1000);
          overlay.querySelector('#binanceReloj').textContent = String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
        }, 1000);
      }).catch(function () { msg.textContent = 'Sin conexión.'; msg.className = 'binance-msg err'; });
    overlay.querySelector('#binanceCopy').addEventListener('click', function () {
      if (intento) navigator.clipboard.writeText(Number(intento.monto).toFixed(2)).catch(function () {});
    });
    function revisar() {
      if (!intento) return;
      fetch('/api/recargar?accion=binance_estado', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idPedido: intento.idPedido }) })
        .then(function (r) { return r.json(); }).then(function (d) {
          if (d.estado && d.estado !== 'pendiente') {
            clearInterval(reloj); clearInterval(sondeo);
            msg.textContent = (d.resultado && d.resultado.message) || ('Estado: ' + d.estado);
            msg.className = 'binance-msg ' + (d.estado === 'en_proceso' || d.estado === 'completada' ? 'ok' : 'err');
            overlay.querySelector('#binanceYa').disabled = true;
          }
        }).catch(function () {});
    }
    overlay.querySelector('#binanceYa').addEventListener('click', function () {
      if (!intento) return;
      overlay.querySelector('#binanceYa').disabled = true;
      msg.textContent = 'Buscando tu pago…';
      fetch('/api/recargar?accion=binance_ya_pague', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idPedido: intento.idPedido }) })
        .then(function (r) { return r.json(); }).then(function (d) {
          if (d.estado && d.estado !== 'pendiente') { clearInterval(reloj); msg.textContent = d.message || d.estado; msg.className = 'binance-msg ok'; return; }
          msg.textContent = 'Aún no llega. Revisamos cada 20 s.';
          clearInterval(sondeo); var v = 0;
          sondeo = setInterval(function () { v++; revisar(); if (v >= 30) clearInterval(sondeo); }, 20000);
        }).catch(function () { msg.textContent = 'Sin conexión.'; })
        .finally(function () { overlay.querySelector('#binanceYa').disabled = false; });
    });
  }

  // Intercepta el botón de comprar de la tienda cuando el modo Binance está activo.
  document.addEventListener('click', function (e) {
    if (!modo) return;
    var btn = e.target.closest('#btnProcesarPedido');
    if (!btn) return;
    e.preventDefault(); e.stopPropagation();
    modalPago();
  }, true);

  fetch('/api/juego?accion=binance_config').then(function (r) { return r.json(); }).then(function (d) {
    if (!d.activo) { var b = document.getElementById('btnModoBinance'); if (b) b.hidden = true; return; }
    cfg = d;
    var btn = document.getElementById('btnModoBinance');
    if (btn) btn.addEventListener('click', function () { activar(!modo); });
  }).catch(function () {});
})();
