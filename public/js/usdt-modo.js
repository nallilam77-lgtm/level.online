// MODO USDT EN LA MISMA TIENDA (?usdt=1). Reutiliza el diseño real de cada juego: convierte los
// precios de Bs a USDT y sustituye el checkout de Pago Móvil por el de Binance (monto único con
// micro-céntimos + Pay ID + "Ya pagué"). Solo Free Fire, Blood Strike y Mobile Legends (entrega
// automática). Sin ?usdt=1 la tienda funciona normal en Bs.
(function () {
  var RUTA = (location.pathname.split('/').pop() || '').toLowerCase();
  var JUEGO = { 'freefire.html': 'freefire', 'bloodstrike.html': 'bloodstrike', 'mobilelegends.html': 'mobilelegends' }[RUTA];
  if (!JUEGO || !new URLSearchParams(location.search).has('usdt')) return;

  var cfg = null, factor = 0, sel = null, intento = null, reloj = null, sondeo = null;
  var SEL_PRECIO = '.price-text, .price-original, #montoPagar, .bank-total-amount';

  function parseBs(t) {
    var s = String(t).replace(/[^\d.,-]/g, '');
    if (!s) return 0;
    var c = s.lastIndexOf(','), p = s.lastIndexOf('.');
    if (c > p) return parseFloat(s.replace(/\./g, '').replace(',', '.')) || 0;
    return parseFloat(s.replace(/,/g, '')) || 0;
  }
  // Monto único con micro-céntimos: hasta 6 decimales (1.540001), sin perder el sufijo.
  function fmtU(m) { var s = Number(m).toFixed(6).replace(/0+$/, ''); if (s.endsWith('.')) s += '00'; if ((s.split('.')[1] || '').length < 2) s = Number(m).toFixed(2); return s; }
  function msg(t, cl) { var m = document.getElementById('usdtMsg'); if (m) { m.textContent = t; m.className = 'aviso-aceptacion' + (cl ? ' usdt-' + cl : ''); } }

  function convertir(el) {
    if (!factor) return;
    var txt = el.textContent || '';
    if (!/Bs/.test(txt)) return;
    if (el.dataset.bsOriginal === undefined) el.dataset.bsOriginal = txt;
    el.textContent = (parseBs(el.dataset.bsOriginal) * factor).toFixed(2) + ' USDT';
  }
  function recorrer() { document.querySelectorAll(SEL_PRECIO).forEach(convertir); }

  // Panel de pago USDT con las MISMAS clases de la tienda (checkout-section / bank-card / btn-submit-order).
  function montarPanel() {
    var co = document.getElementById('checkoutSection');
    if (!co || document.getElementById('usdtCheckout')) return;
    co.hidden = true;
    var p = document.createElement('div');
    p.className = 'checkout-section';
    p.id = 'usdtCheckout';
    p.innerHTML =
      '<div class="step-title"><span class="step-num">3</span> PAGA CON USDT (BINANCE)</div>'
      + '<div class="bank-card"><div class="bank-total"><div class="bank-total-label">Total a pagar (USDT)</div>'
      + '<div class="bank-total-row"><span id="usdtTotal" class="bank-total-amount">0.00 USDT</span></div></div></div>'
      + '<button type="button" id="usdtGenerar" class="btn-submit-order" disabled>🟡 GENERAR MONTO A PAGAR</button>'
      + '<div id="usdtPago" hidden>'
      + '<div class="bank-card" style="margin-top:12px;text-align:center;">'
      + '<div class="bank-total-label">Envía EXACTAMENTE este monto</div>'
      + '<div class="bank-total-amount" id="usdtCifra" style="font-size:26px;">—</div>'
      + '<div class="bank-row" style="justify-content:center;">Pay ID / correo: <span class="bank-value" id="usdtPay">—</span></div>'
      + '<button type="button" id="usdtCopiar" class="btn-copy">📋 Copiar monto</button>'
      + '<div class="bank-row" style="justify-content:center;color:var(--game-accent);font-weight:800;" id="usdtReloj"></div>'
      + '</div>'
      + '<button type="button" id="usdtYa" class="btn-submit-order">✅ YA PAGUÉ</button>'
      + '<button type="button" id="usdtOtro" class="btn-copy">Elegir otro paquete</button>'
      + '</div>'
      + '<p class="aviso-aceptacion" id="usdtMsg" role="status"></p>';
    co.after(p);

    document.getElementById('usdtGenerar').addEventListener('click', generar);
    document.getElementById('usdtCopiar').addEventListener('click', function () { if (intento) navigator.clipboard.writeText(fmtU(intento.monto)).catch(function () {}); });
    document.getElementById('usdtYa').addEventListener('click', yaPague);
    document.getElementById('usdtOtro').addEventListener('click', function () { clearInterval(reloj); clearInterval(sondeo); intento = null; document.getElementById('usdtPago').hidden = true; document.getElementById('usdtGenerar').hidden = false; msg(''); });
  }

  function actualizar() {
    var c = document.querySelector('.product-card.selected');
    var pt = c ? c.querySelector('.price-text') : null;
    sel = c && c.dataset.paquete ? { paquete: c.dataset.paquete, bs: parseBs(pt ? (pt.dataset.bsOriginal || pt.textContent) : '') } : null;
    var t = document.getElementById('usdtTotal');
    if (t) t.textContent = sel ? (sel.bs * factor).toFixed(2) + ' USDT' : '0.00 USDT';
    var g = document.getElementById('usdtGenerar');
    if (g && !intento) g.disabled = !sel;
  }

  function loginMsg() {
    msg('Para pagar con USDT necesitas cuenta. Entra con Google desde el botón de perfil y vuelve aquí.', 'err');
  }

  async function generar() {
    if (!sel) { msg('Elige un paquete primero.', 'err'); return; }
    var id = (document.getElementById('inputPlayerId') || {}).value || '';
    var zona = (document.getElementById('inputZona') || {}).value || '';
    id = id.trim(); zona = zona.trim();
    if (!/^\d{3,15}$/.test(id)) { msg('Verifica tu ID de jugador primero (paso 1).', 'err'); return; }
    if (!(window.Sesion && window.Sesion.hay())) { loginMsg(); return; }
    var g = document.getElementById('usdtGenerar');
    g.disabled = true; msg('Reservando tu monto único…');
    try {
      var tok = await window.Sesion.token();
      var r = await fetch('/api/recargar?accion=binance_crear', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tok }, body: JSON.stringify({ juego: JUEGO, paquete: sel.paquete, id: id, zona: zona }) });
      var d = await r.json();
      if (d.status !== 'success') { msg(d.message || 'No se pudo generar.', 'err'); g.disabled = false; return; }
      intento = d;
      document.getElementById('usdtCifra').textContent = fmtU(d.monto) + ' USDT';
      document.getElementById('usdtPay').textContent = d.payId;
      document.getElementById('usdtPago').hidden = false;
      g.hidden = true;
      msg('Envía EXACTAMENTE ese monto a ese Pay ID. Se confirma solo al llegar.');
      clearInterval(reloj);
      reloj = setInterval(function () {
        var ms = Date.parse(d.vence) - Date.now();
        if (ms <= 0) { document.getElementById('usdtReloj').textContent = 'Vencido'; clearInterval(reloj); return; }
        var s = Math.floor(ms / 1000);
        document.getElementById('usdtReloj').textContent = String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
      }, 1000);
    } catch (e) { msg('Sin conexión. Intenta de nuevo.', 'err'); g.disabled = false; }
  }

  function revisar() {
    if (!intento) return;
    fetch('/api/recargar?accion=binance_estado', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idPedido: intento.idPedido }) })
      .then(function (r) { return r.json(); }).then(function (d) {
        if (d.estado && d.estado !== 'pendiente') {
          clearInterval(reloj); clearInterval(sondeo);
          msg((d.resultado && d.resultado.message) || ('Estado: ' + d.estado), d.estado === 'en_proceso' || d.estado === 'completada' ? 'ok' : 'err');
          document.getElementById('usdtYa').disabled = true;
        }
      }).catch(function () {});
  }

  function yaPague() {
    if (!intento) return;
    var b = document.getElementById('usdtYa');
    b.disabled = true; msg('Buscando tu pago…');
    fetch('/api/recargar?accion=binance_ya_pague', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idPedido: intento.idPedido }) })
      .then(function (r) { return r.json(); }).then(function (d) {
        if (d.estado && d.estado !== 'pendiente') { clearInterval(reloj); msg(d.message || d.estado, 'ok'); return; }
        msg('Aún no llega. Revisamos cada 20 s durante 10 minutos.');
        clearInterval(sondeo); var v = 0;
        sondeo = setInterval(function () { v++; revisar(); if (v >= 30) clearInterval(sondeo); }, 20000);
      }).catch(function () { msg('Sin conexión.', 'err'); })
      .finally(function () { b.disabled = false; });
  }

  // Arranque: sin config de Binance no hay modo USDT → vuelve a la tienda normal en Bs.
  fetch('/api/juego?accion=binance_config').then(function (r) { return r.json(); }).then(function (d) {
    if (!d.activo || !d.factor) { location.replace(RUTA); return; }
    cfg = d; factor = d.factor;
    document.body.classList.add('usdt-mode');
    var st = document.createElement('style');
    st.textContent = 'body.usdt-mode .sticky-cta{display:none!important;}'
      + '#usdtMsg.usdt-ok{color:var(--game-accent);font-weight:700;}'
      + '#usdtMsg.usdt-err{color:var(--danger,#f87171);font-weight:700;}'
      + '#usdtCheckout .btn-copy{width:100%;margin-top:8px;}';
    document.head.appendChild(st);
    montarPanel();
    recorrer();
    actualizar();
    new MutationObserver(function () { requestAnimationFrame(function () { recorrer(); actualizar(); }); })
      .observe(document.body, { childList: true, subtree: true, characterData: true });
    document.addEventListener('click', function (e) { if (e.target.closest('.product-card')) setTimeout(actualizar, 0); }, true);
    msg('Precios en USDT. Verifica tu ID, elige el paquete y genera tu monto único.');
  }).catch(function () { location.replace(RUTA); });
})();
