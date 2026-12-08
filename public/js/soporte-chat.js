// =========================================================================
// MINI CHAT DE SOPORTE (desde 2026-12-06)
// El botón de soporte de la página abre este chat en vez de wa.me. Requiere sesión de Google:
// sin sesión guardada muestra "Entrar con Google" y vuelve a la misma página (perfil.js, entrar=1).
// Con sesión, la IA responde lo que sabe; los mensajes y respuestas quedan en Supabase
// (tabla soporte_mensajes, supabase/soporte.sql) y pasan por /api/ia-soporte con el token.
// El chat de ventas que ya tenían las tiendas NO se toca.
// =========================================================================
(function () {
  const API = '/api/ia-soporte';
  const JUEGOS = {
    freefire: 'Free Fire', bloodstrike: 'Blood Strike', mobilelegends: 'Mobile Legends', roblox: 'Roblox',
    fcmobile: 'FC Mobile', codmobile: 'COD Mobile', clashroyale: 'Clash Royale', giftcards: 'Gift Cards',
    arenabreakout: 'Arena Breakout', arenabreakoutinfinite: 'Arena Breakout Infinite', pubgmobile: 'PUBG Mobile',
    honorofkings: 'Honor of Kings', monsterhunteroutlanders: 'Monster Hunter Outlanders', farlight: 'Farlight 84',
    marvelrivals: 'Marvel Rivals', lordsmobile: 'Lords Mobile',
  };
  const ESTADO_PEDIDO = {
    pendiente: 'Recibido', en_proceso: 'En proceso', completado: 'Entregada', incompleto: 'Pago incompleto',
    en_revision: 'En revisión', problema: 'Con problema', reembolsado: 'Reembolsada',
  };
  let panel = null;
  let temporizador = null;
  let enviando = false;
  let cargandoHistorial = false;
  let pedidoElegido = '';
  let notificacionesNoLeidas = 0;
  let temporizadorAvisos = null;
  // Silencio definitivo: el hilo ya se derivó al administrador; la IA no vuelve a responder.
  let escalado = false;
  // Flujo de recarga asistida en curso (referencia libre → paquete → ID → confirmar).
  let flujo = null;

  const $ = (id) => document.getElementById(id);
  const escapar = (texto) => String(texto ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const formato = (texto) => escapar(texto).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br>');

  function cargarScript(src) {
    return new Promise((ok, fallo) => {
      const s = document.createElement('script');
      s.src = src; s.async = true; s.crossOrigin = 'anonymous';
      s.onload = ok; s.onerror = () => fallo(new Error('No cargó ' + src));
      document.head.appendChild(s);
    });
  }

  // En las páginas legales no está cargada la sesión: se carga solo al abrir el chat. El "1" evita
  // que js/sesion.js pida el WhatsApp de la cuenta justo por abrir soporte.
  async function sesion() {
    if (!window.Sesion) {
      try { sessionStorage.setItem('levelup_telefono_despues', '1'); } catch (e) { /* sin almacenamiento */ }
      try { await cargarScript('/js/sesion.js?v=6'); } catch (e) { return null; }
    }
    return window.Sesion || null;
  }

  function paginaJuego() {
    const enBody = String(document.body?.dataset?.juego || '').toLowerCase();
    if (JUEGOS[enBody]) return enBody;
    const nombre = (location.pathname.split('/').pop() || '').replace(/\.html$/, '').toLowerCase();
    return JUEGOS[nombre] ? nombre : '';
  }

  function nombreJuego() {
    return JUEGOS[paginaJuego()] || 'Level Up';
  }

  function nombrePaquete(p) {
    return String(p?.paquete || p?.nombre || p?.producto || p?.diamantes || '').trim();
  }

  function precioPaquete(p) {
    const precio = p?.precio ?? p?.precio_final ?? p?.precio_cobro ?? p?.precio_mostrar;
    return precio === undefined || precio === null || precio === '' ? '' : `${precio} Bs`;
  }

  // Lo que la IA puede ver del catálogo (solo nombres y precios; nada de IDs de producto)
  function catalogoTexto() {
    const lista = Array.isArray(window.catalogoGlobal) ? window.catalogoGlobal : [];
    return lista.slice(0, 80).map((p) => {
      const nombre = nombrePaquete(p);
      const precio = precioPaquete(p);
      return nombre ? `- ${nombre}${precio ? `: ${precio}` : ''}` : '';
    }).filter(Boolean).join('\n').slice(0, 8000);
  }

  function rutaVolver() {
    const ruta = location.pathname === '/' ? '/index.html' : location.pathname;
    return /^\/[a-z]+\.html$/.test(ruta) ? ruta : '/index.html';
  }

  function enlaceEntrar() {
    return `/perfil.html?volver=${encodeURIComponent(rutaVolver())}&entrar=1`;
  }

  function crearPanel() {
    if (panel) return panel;
    panel = document.createElement('div');
    panel.id = 'soporteChat';
    panel.className = 'soporte-chat';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Soporte Level Up');
    panel.hidden = true;
    panel.innerHTML = `
      <div class="soporte-cabecera">
        <span class="soporte-cabecera-icono" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.4 8.4 0 0 1-8.5 8.3 8.7 8.7 0 0 1-3.9-.9L3 21l1.9-5a8 8 0 0 1-.9-3.6A8.4 8.4 0 0 1 12.5 3.2 8.4 8.4 0 0 1 21 11.5z"/></svg>
        </span>
        <div class="soporte-cabecera-datos">
          <strong>Soporte Level Up</strong>
          <small id="soporteEstado">IA · Administrador</small>
          <small class="soporte-operador" id="soporteOperador" role="status" hidden>Esperando operador...</small>
        </div>
        <button type="button" class="soporte-cerrar" id="soporteCerrar" aria-label="Cerrar soporte">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>
        </button>
      </div>
      <div class="soporte-login" id="soporteLogin" hidden>
        <p>Entra con tu cuenta para usar el chat de soporte. Así vemos tus pedidos y te respondemos aquí mismo.</p>
        <a class="soporte-entrar" id="soporteEntrar" href="${enlaceEntrar()}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3"/></svg>
          Entrar con Google
        </a>
      </div>
      <div class="soporte-cuerpo" id="soporteCuerpo" hidden>
        <div class="soporte-mensajes" id="soporteMensajes" role="log" aria-live="polite"></div>
        <div class="soporte-chips" id="soporteChips" role="group" aria-label="Preguntas rápidas"></div>
        <div class="soporte-flujo" id="soporteFlujo" hidden></div>
        <div class="soporte-pedidos" id="soportePedidos" hidden>
          <p class="soporte-pedidos-titulo">Elige el pedido relacionado con tu consulta</p>
          <div class="soporte-pedidos-lista" id="soportePedidosLista"></div>
        </div>
        <form class="soporte-form" id="soporteForm">
          <button type="button" class="soporte-adjuntar" id="soporteAdjuntar" aria-label="Adjuntar una imagen" title="Adjuntar una imagen">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>
          </button>
          <input id="soporteArchivo" type="file" accept="image/jpeg,image/png,image/webp" hidden>
          <input class="soporte-input" id="soporteInput" maxlength="1000" autocomplete="off" placeholder="Escribe tu duda…" aria-label="Mensaje de soporte">
          <button type="submit" class="soporte-enviar" id="soporteEnviar" aria-label="Enviar mensaje">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h13M13 6l6 6-6 6"/></svg>
          </button>
        </form>
      </div>
      <div class="soporte-nota">
        <p>Solo con tu cuenta Level Up · no escribas contraseñas · la IA responde lo que sabe y un administrador revisa lo que no.</p>
        <div class="soporte-avisos" id="soporteAvisos" hidden>
          <span class="soporte-avisos-estado" id="soporteAvisosEstado" role="status"></span>
          <button type="button" class="soporte-avisos-boton" id="soporteActivarAvisos" hidden>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/></svg>
            Activar avisos
          </button>
        </div>
      </div>`;
    document.body.appendChild(panel);

    panel.querySelector('#soporteCerrar').addEventListener('click', cerrar);
    panel.querySelector('#soporteEntrar').href = enlaceEntrar();
    panel.querySelector('#soporteForm').addEventListener('submit', enviar);
    panel.querySelector('#soporteActivarAvisos').addEventListener('click', activarAvisosPush);
    panel.querySelector('#soporteAdjuntar').addEventListener('click', () => $('soporteArchivo').click());
    panel.querySelector('#soporteArchivo').addEventListener('change', (evento) => {
      const archivo = evento.target.files?.[0];
      evento.target.value = '';
      if (archivo) enviarImagen(archivo).catch(() => {});
    });
    return panel;
  }

  function mostrarLogin() {
    crearPanel();
    $('soporteLogin').hidden = false;
    $('soporteCuerpo').hidden = true;
    $('soporteEstado').textContent = 'Necesita sesión';
  }

  function mostrarChat() {
    crearPanel();
    $('soporteLogin').hidden = true;
    $('soporteCuerpo').hidden = false;
    $('soporteEstado').textContent = 'En línea';
    pintarChips();
  }

  // Preguntas rápidas que se responden AQUÍ (sin gastar Gemini): datos de pago, tiempos y pedidos.
  function pintarChips() {
    const caja = $('soporteChips');
    if (!caja) return;
    caja.replaceChildren();
    if (escalado) { caja.hidden = true; return; }
    caja.hidden = false;
    const chips = [
      ['Datos de Pago Móvil', respuestaDatosPago],
      ['¿Cuánto tarda?', respuestaTiempos],
      ['Consultar mi pedido', respuestaPedidos],
      ['Recargar con referencia', respuestaReferencia],
    ];
    chips.forEach(([texto, fn]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'soporte-chip';
      b.textContent = texto;
      b.addEventListener('click', () => fn().catch(() => {}));
      caja.append(b);
    });
  }

  function burbujaLocal(texto) {
    $('soporteMensajes').append(burbuja({ autor: 'ia', texto, clase: 'soporte-burbuja--asistente' }));
    bajar();
  }

  async function respuestaDatosPago() {
    if (!window.DatosPago) { try { await cargarScript('/js/datos-pago.js?v=7'); } catch (e) { /* sigue */ } }
    let datos = null;
    try { datos = await window.DatosPago?.leer(); } catch (e) { datos = null; }
    if (!datos) { burbujaLocal('Los datos de Pago Móvil están en el paso de pago de cada tienda. Si no cargan, recarga la página.'); return; }
    const c = (datos.cuentas && datos.cuentas[datos.predeterminada || 0]) || datos;
    burbujaLocal(`**Pago Móvil**\nBanco: ${c.banco}\nTeléfono: ${c.telefono}\nCédula: ${c.cedula}\nPaga el monto exacto del paquete y escribe los últimos 5 dígitos de la referencia.`);
  }

  function respuestaTiempos() {
    burbujaLocal('Las recargas directas llegan normalmente en **1 a 5 minutos**. Los códigos (Roblox, Gift Cards) salen en pantalla al confirmar el pago. Si pasa de 15 minutos, consulta tu pedido aquí o escribe los 5 dígitos de tu referencia.');
    return Promise.resolve();
  }

  async function respuestaPedidos() {
    await cargarPedidos();
    if ($('soportePedidos').hidden) burbujaLocal('No tienes pedidos guardados con esta cuenta todavía. Cuando recargues, aparecerán aquí y en tu perfil.');
    else burbujaLocal('Elige el pedido con el que necesitas ayuda:');
  }

  function respuestaReferencia() {
    burbujaLocal('Escribe los **últimos 5 dígitos** de tu referencia de Pago Móvil y te digo si está libre, usada o vencida. Si está libre, te muestro qué paquetes puedes recargar con ese monto.');
    $('soporteInput').focus({ preventScroll: true });
    return Promise.resolve();
  }

  let esperandoOperador = false;
  function mostrarOperador(esperando) {
    esperandoOperador = Boolean(esperando);
    const indicador = $('soporteOperador');
    if (indicador) indicador.hidden = !esperandoOperador;
  }

  // Silencio definitivo: banner fijo, sin chips ni flujo de compra; los mensajes igual se registran.
  function aplicarEscalado(activo) {
    escalado = Boolean(activo);
    const chips = $('soporteChips');
    const flujoCaja = $('soporteFlujo');
    if (chips) chips.hidden = escalado;
    if (escalado && flujoCaja) { flujoCaja.hidden = true; flujoCaja.replaceChildren(); flujo = null; }
    mostrarOperador(escalado || esperandoOperador);
    const estado = $('soporteEstado');
    if (estado) estado.textContent = escalado ? 'Con un administrador' : 'En línea';
  }

  function mostrarEstadoAvisos(texto, mostrarBoton = false) {
    const caja = $('soporteAvisos');
    const estado = $('soporteAvisosEstado');
    const boton = $('soporteActivarAvisos');
    if (!caja || !estado || !boton) return;
    caja.hidden = !texto && !mostrarBoton;
    estado.textContent = texto;
    boton.hidden = !mostrarBoton;
  }

  function pintarAvisoNoLeidos(cantidad) {
    notificacionesNoLeidas = Math.max(0, Number(cantidad) || 0);
    document.querySelectorAll('.whatsapp-float, .whatsapp-soporte, .floating-chat-btn').forEach((lanzador) => {
      if (!lanzador.dataset.soporteNombreAria) {
        lanzador.dataset.soporteNombreAria = lanzador.getAttribute('aria-label') || lanzador.title || 'Abrir soporte';
      }
      if (notificacionesNoLeidas) {
        lanzador.classList.add('soporte-tiene-nuevos');
        lanzador.dataset.soporteNoLeidos = notificacionesNoLeidos > 9 ? '9+' : String(notificacionesNoLeidas);
        lanzador.setAttribute('aria-label', `${lanzador.dataset.soporteNombreAria}. ${notificacionesNoLeidas} respuesta${notificacionesNoLeidas === 1 ? '' : 's'} nueva${notificacionesNoLeidas === 1 ? '' : 's'} de soporte.`);
      } else {
        lanzador.classList.remove('soporte-tiene-nuevos');
        delete lanzador.dataset.soporteNoLeidos;
        lanzador.setAttribute('aria-label', lanzador.dataset.soporteNombreAria);
      }
    });
  }

  async function consultarAvisosSoporte() {
    if (!window.Sesion || !window.Sesion.hay()) {
      pintarAvisoNoLeidos(0);
      return;
    }
    const r = await llamar({ accion: 'avisos' });
    if (r.ok) pintarAvisoNoLeidos(r.datos.no_leidos);
  }

  function iniciarAvisosSoporte() {
    if (!temporizadorAvisos) {
      temporizadorAvisos = setInterval(() => {
        if (document.visibilityState === 'visible') consultarAvisosSoporte().catch(() => {});
      }, 30000);
    }
    consultarAvisosSoporte().catch(() => {});
  }

  function iniciarAvisosSiSesion() {
    if (window.Sesion) {
      if (window.Sesion.hay()) iniciarAvisosSoporte();
      return;
    }
    let haySesionGuardada = false;
    try {
      haySesionGuardada = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i))
        .some((clave) => /^sb-.+-auth-token$/.test(clave || ''));
    } catch (e) { /* sin almacenamiento: no hay sesión disponible */ }
    if (!haySesionGuardada) return;
    sesion().then((S) => {
      if (S && S.hay()) iniciarAvisosSoporte();
    }).catch(() => {});
  }

  function bytesDeClavePush(base64url) {
    const base64 = String(base64url || '').replace(/-/g, '+').replace(/_/g, '/');
    const binario = atob(base64 + '='.repeat((4 - base64.length % 4) % 4));
    return Uint8Array.from(binario, (caracter) => caracter.charCodeAt(0));
  }

  async function guardarSuscripcionPush(suscripcion) {
    const r = await llamar({ accion: 'push_guardar', suscripcion: suscripcion.toJSON() });
    if (r.sinSesion) throw new Error('Inicia sesión otra vez para activar los avisos.');
    if (!r.ok) throw new Error(r.datos?.respuesta || 'No pudimos guardar la suscripción.');
  }

  async function suscripcionSoporteActiva(suscripcion) {
    const r = await llamar({ accion: 'push_estado', endpoint: suscripcion.endpoint });
    if (r.sinSesion) return false;
    if (!r.ok) throw new Error(r.datos?.respuesta || 'No pudimos consultar la suscripción.');
    return Boolean(r.datos.activa);
  }

  async function revisarEstadoAvisosPush() {
    const caja = $('soporteAvisos');
    if (!caja) return;
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      const esIphone = /iphone|ipad|ipod/i.test(navigator.userAgent);
      mostrarEstadoAvisos(esIphone
        ? 'En iPhone, instala Level Up en la pantalla de inicio para recibir avisos.'
        : 'Este navegador no admite notificaciones push.');
      return;
    }
    const instalada = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    if (/iphone|ipad|ipod/i.test(navigator.userAgent) && !instalada) {
      mostrarEstadoAvisos('En iPhone, agrega Level Up a la pantalla de inicio para recibir avisos.');
      return;
    }
    if (Notification.permission === 'denied') {
      mostrarEstadoAvisos('Las notificaciones están bloqueadas en los permisos del navegador.');
      return;
    }
    try {
      const registro = await navigator.serviceWorker.register('/sw.js');
      const suscripcion = await registro.pushManager.getSubscription();
      if (Notification.permission === 'granted' && suscripcion) {
        if (await suscripcionSoporteActiva(suscripcion)) {
          mostrarEstadoAvisos('Avisos activados en este equipo.');
        } else {
          mostrarEstadoAvisos('Activa los avisos de soporte para recibir la respuesta aunque cierres la página.', true);
        }
      } else {
        mostrarEstadoAvisos('Activa los avisos para saber cuando respondamos, incluso si cierras la página.', true);
      }
    } catch (error) {
      console.warn('⚠️ soporte: no se pudo preparar la notificación push:', error.message);
      mostrarEstadoAvisos('No se pudieron preparar los avisos en este equipo.', true);
    }
  }

  async function activarAvisosPush() {
    const boton = $('soporteActivarAvisos');
    if (!boton || boton.disabled) return;
    boton.disabled = true;
    try {
      if (!('Notification' in window) || !('PushManager' in window) || !('serviceWorker' in navigator)) {
        throw new Error('Este navegador no admite notificaciones push.');
      }
      const permiso = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
      if (permiso !== 'granted') {
        mostrarEstadoAvisos(permiso === 'denied'
          ? 'Las notificaciones están bloqueadas en los permisos del navegador.'
          : 'No se concedió permiso para mostrar avisos.', permiso !== 'denied');
        return;
      }
      const respuesta = await fetch('/api/juego?accion=arena_config', { cache: 'no-store' });
      const config = await respuesta.json().catch(() => ({}));
      if (!respuesta.ok || config.status !== 'success' || !config.push) {
        throw new Error('Las notificaciones no están disponibles en este momento.');
      }
      const registro = await navigator.serviceWorker.register('/sw.js');
      const suscripcion = await registro.pushManager.getSubscription()
        || await registro.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytesDeClavePush(config.push) });
      await guardarSuscripcionPush(suscripcion);
      mostrarEstadoAvisos('Avisos activados en este equipo.');
    } catch (error) {
      mostrarEstadoAvisos(error.message || 'No se pudieron activar los avisos.', true);
    } finally {
      boton.disabled = false;
    }
  }

  function burbuja({ autor, texto, imagen, clase = '' }) {
    const div = document.createElement('div');
    div.className = `soporte-burbuja ${clase}`;
    const quien = document.createElement('span');
    quien.className = 'soporte-burbuja-autor';
    quien.textContent = autor === 'cliente' ? 'Tú' : autor === 'admin' ? 'Soporte Level Up' : 'Asistente';
    const cuerpo = document.createElement('span');
    cuerpo.innerHTML = formato(texto);
    div.append(quien, cuerpo);
    if (imagen) {
      try {
        const url = new URL(imagen);
        if (url.protocol === 'https:') {
          const foto = document.createElement('img');
          foto.className = 'soporte-imagen';
          foto.src = url.toString();
          foto.alt = 'Imagen adjunta al mensaje';
          foto.loading = 'eager';
          foto.referrerPolicy = 'no-referrer';
          foto.tabIndex = 0;
          foto.setAttribute('role', 'button');
          foto.setAttribute('aria-label', 'Abrir imagen adjunta en tamaño grande');
          foto.onerror = () => foto.remove();
          const abrirImagen = () => window.LevelUpVisorImagen?.abrir(url.toString(), foto.alt);
          foto.addEventListener('click', abrirImagen);
          foto.addEventListener('keydown', (evento) => {
            if (evento.key === 'Enter' || evento.key === ' ') {
              evento.preventDefault();
              abrirImagen();
            }
          });
          div.appendChild(foto);
        }
      } catch (e) { /* URL de imagen inválida: no se muestra */ }
    }
    return div;
  }

  function bajar() {
    const mensajes = $('soporteMensajes');
    if (mensajes) mensajes.scrollTop = mensajes.scrollHeight;
  }

  // Renueva el token de la sesión guardada (si Supabase tarda o el token venció justo ahora)
  async function renovarToken(S, forzar) {
    try {
      const c = await S.cliente();
      if (!c) return '';
      const r = forzar ? await c.auth.refreshSession() : await c.auth.getSession();
      return r?.data?.session?.access_token || '';
    } catch (e) {
      return '';
    }
  }

  // Token para hablar con el servidor.
  // null = no hay sesión guardada (hay que entrar). '' = hay sesión pero todavía no se pudo leer el token.
  async function tokenSesion() {
    const S = await sesion();
    if (!S || !S.hay()) return null;
    const token = await S.token();
    return token || renovarToken(S, false);
  }

  // Llamada al endpoint con la sesión actual. Un 401 renueva el token una vez antes de rendirse.
  // Resultado: { sinSesion } | { sinConexion } | { ok, datos }
  async function llamar(cuerpo) {
    for (let intento = 0; intento < 2; intento++) {
      const token = await tokenSesion();
      if (token === null) return { sinSesion: true };
      if (!token) return { sinConexion: true };
      let respuesta;
      try {
        respuesta = await fetch(API, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
          body: JSON.stringify({ soporte: true, ...cuerpo }),
        });
      } catch (e) {
        return { sinConexion: true };
      }
      if (respuesta.status === 401) {
        if (intento === 0 && window.Sesion) {
          const nuevo = await renovarToken(window.Sesion, true);
          if (nuevo) continue;
        }
        return { sinSesion: true };
      }
      const datos = await respuesta.json().catch(() => ({}));
      return { ok: respuesta.ok && datos.status === 'success', datos };
    }
    return { sinConexion: true };
  }

  async function cargarMensajes(silencioso = false) {
    if (cargandoHistorial || !panel || panel.hidden || $('soporteCuerpo').hidden) return;
    cargandoHistorial = true;
    try {
      const r = await llamar({ accion: 'historial' });
      if (r.sinSesion) { mostrarLogin(); return; }
      if (!r.ok) {
        if (!silencioso) {
          $('soporteMensajes').append(burbuja({ autor: 'ia', texto: 'No pudimos cargar el chat. Intenta de nuevo en unos minutos.', clase: 'soporte-escribiendo' }));
          bajar();
        }
        return;
      }
      const lista = Array.isArray(r.datos.mensajes) ? r.datos.mensajes : [];
      const contenedor = $('soporteMensajes');
      contenedor.replaceChildren();
      lista.forEach((m) => contenedor.append(burbuja({
        autor: m.autor,
        texto: m.texto,
        imagen: m.imagen_url,
        clase: m.autor === 'cliente' ? 'soporte-burbuja--cliente' : m.autor === 'admin' ? 'soporte-burbuja--asistente soporte-burbuja--admin' : 'soporte-burbuja--asistente',
      })));
      mostrarOperador(Boolean(r.datos.esperando_operador));
      aplicarEscalado(Boolean(r.datos.escalado));
      pintarAvisoNoLeidos(0);
      bajar();
    } finally {
      cargandoHistorial = false;
    }
  }

  function marcarElegido() {
    document.querySelectorAll('.soporte-pedido').forEach((b) => b.classList.remove('soporte-pedido--elegido'));
  }

  async function cargarPedidos() {
    const contenedor = $('soportePedidos');
    if (!contenedor || !panel || panel.hidden || $('soporteCuerpo').hidden) return;
    const r = await llamar({ accion: 'pedidos' });
    const pedidos = r.ok && Array.isArray(r.datos.pedidos) ? r.datos.pedidos : [];
    const lista = $('soportePedidosLista');
    lista.replaceChildren();
    if (!pedidos.length) { contenedor.hidden = true; return; }
    pedidos.forEach((p) => {
      const boton = document.createElement('button');
      boton.type = 'button';
      boton.className = 'soporte-pedido';
      boton.dataset.id = String(p.id_pedido || '');
      boton.innerHTML = `<strong>${escapar(p.paquete)}</strong><small>${escapar(ESTADO_PEDIDO[p.estado] || p.estado)}</small>`;
      boton.addEventListener('click', () => elegirPedido(p));
      lista.append(boton);
    });
    const otro = document.createElement('button');
    otro.type = 'button';
    otro.className = 'soporte-pedido soporte-pedido--otro';
    otro.textContent = 'Otro problema';
    otro.addEventListener('click', () => {
      pedidoElegido = '';
      marcarElegido();
      $('soporteInput').focus({ preventScroll: true });
    });
    lista.append(otro);
    contenedor.hidden = false;
  }

  function elegirPedido(p) {
    pedidoElegido = String(p.id_pedido || '');
    marcarElegido();
    const boton = document.querySelector(`.soporte-pedido[data-id="${CSS.escape(pedidoElegido)}"]`);
    if (boton) boton.classList.add('soporte-pedido--elegido');
    $('soportePedidos').hidden = true;
    enviarMensaje(`Quiero ayuda con mi pedido de ${p.paquete}.`, { pedidoContexto: true, mostrarCliente: true }).catch(() => {});
  }

  async function abrir() {
    crearPanel();
    panel.hidden = false;
    document.body.classList.add('soporte-abierto');
    // Si venía del chat de ventas de una tienda, se cierra para que no haya dos ventanas a la vez
    if (typeof window.toggleChatModal === 'function' && document.getElementById('chatModalWindow')?.classList.contains('active')) window.toggleChatModal();
    const S = await sesion();
    if (!S || !S.hay()) { mostrarLogin(); return; }
    mostrarChat();
    pedidoElegido = '';
    marcarElegido();
    $('soportePedidos').hidden = true;
    await cargarMensajes();
    iniciarAvisosSoporte();
    revisarEstadoAvisosPush().catch(() => {});
    if (temporizador) clearInterval(temporizador);
    temporizador = setInterval(() => {
      if (!panel || panel.hidden || document.visibilityState !== 'visible' || enviando) return;
      cargarMensajes(true).catch(() => {});
    }, 10000);
  }

  function cerrar() {
    if (!panel) return;
    panel.hidden = true;
    document.body.classList.remove('soporte-abierto');
    if (temporizador) { clearInterval(temporizador); temporizador = null; }
  }

  async function enviar(evento) {
    evento.preventDefault();
    if (enviando || $('soporteCuerpo').hidden) return;
    const entrada = $('soporteInput');
    const mensaje = entrada.value.trim();
    if (!mensaje) return;
    // Recarga asistida: exactamente 5 dígitos = consulta de referencia (sin Gemini).
    if (/^\d{5}$/.test(mensaje) && !escalado) {
      entrada.value = '';
      await iniciarFlujoReferencia(mensaje).catch(() => {});
      return;
    }
    const pedidoContexto = necesitaSelectorPedido(mensaje);
    if (pedidoContexto) {
      pedidoElegido = '';
      await cargarPedidos();
    }
    await enviarMensaje(mensaje, { pedidoContexto });
  }

  // ===== Flujo de recarga asistida (determinista; la IA no toca el dinero) =====
  function cajaFlujo() {
    const caja = $('soporteFlujo');
    caja.hidden = false;
    return caja;
  }

  function tarjetaFlujo(html) {
    const caja = cajaFlujo();
    caja.replaceChildren();
    const div = document.createElement('div');
    div.className = 'soporte-tarjeta';
    div.innerHTML = html;
    caja.append(div);
    bajar();
    return div;
  }

  async function iniciarFlujoReferencia(cinco) {
    const juego = paginaJuego();
    $('soporteMensajes').append(burbuja({ autor: 'cliente', texto: cinco, clase: 'soporte-burbuja--cliente' }));
    bajar();
    if (!juego) {
      burbujaLocal('Para recargar desde el chat, abre el soporte desde la página del juego que quieres recargar.');
      return;
    }
    const r = await llamar({ accion: 'referencia', referencia: cinco, juegoId: juego });
    if (!r.ok) { burbujaLocal(r.datos?.respuesta || 'No pudimos consultar esa referencia ahora.'); return; }
    const c = r.datos.consulta || {};
    const config = r.datos.config || {};
    if (c.estado !== 'libre') {
      const mensajes = {
        usada: `❌ La referencia …${cinco} **ya fue usada** en otra recarga; no se puede volver a usar.`,
        en_proceso: `⏳ Otro pedido está usando la referencia …${cinco} en este momento.`,
        por_completar: `⏳ La referencia …${cinco} quedó por completar: termina la diferencia desde la página de la tienda.`,
        vencida: `⌛ La referencia …${cinco} superó el plazo de 3 días; contacta soporte.`,
        no_existe: `🔍 No encontramos la referencia …${cinco}. Si acabas de pagar, espera un minuto e intenta de nuevo.`,
      };
      burbujaLocal(mensajes[c.estado] || mensajes.no_existe);
      return;
    }
    flujo = { referencia: cinco, monto: c.monto, juego, config, paquete: null, id: '', zona: '' };
    const paquetes = Array.isArray(c.paquetes) ? c.paquetes : [];
    if (!paquetes.length) {
      burbujaLocal(`La referencia …${cinco} está libre por **${c.monto} Bs**, pero ningún paquete de ${config.nombre || juego} cabe en ese monto ahora.`);
      flujo = null;
      return;
    }
    const div = tarjetaFlujo(`
      <p class="soporte-tarjeta-titulo">Referencia …${escapar(cinco)} libre · <strong>${escapar(String(c.monto))} Bs</strong></p>
      <p class="soporte-tarjeta-sub">Elige el paquete que quieres recargar:</p>
      <div class="soporte-paquetes"></div>`);
    const lista = div.querySelector('.soporte-paquetes');
    paquetes.forEach((p) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'soporte-paquete';
      b.innerHTML = `<strong>${escapar(p.nombre)}</strong><small>${escapar(String(p.precio))} Bs</small>`;
      b.addEventListener('click', () => elegirPaqueteFlujo(p));
      lista.append(b);
    });
  }

  function elegirPaqueteFlujo(p) {
    if (!flujo) return;
    flujo.paquete = p.nombre;
    const config = flujo.config || {};
    if (config.sinId) { mostrarConfirmacionFlujo(); return; }
    const div = tarjetaFlujo(`
      <p class="soporte-tarjeta-titulo">${escapar(p.nombre)}</p>
      <p class="soporte-tarjeta-sub">${config.zona ? 'Escribe tu ID y tu Zona (ej. 123456789 (1234)):' : 'Escribe tu ID de jugador:'}</p>
      <input class="soporte-flujo-input" id="soporteFlujoId" autocomplete="off" placeholder="${config.zona ? 'ID (Zona)' : 'ID de jugador'}">
      ${config.confirma ? '<label class="soporte-flujo-check"><input type="checkbox" id="soporteFlujoConfirmo"> Confirmo que el ID está bien escrito (este juego no se puede validar).</label>' : ''}
      <button type="button" class="soporte-flujo-btn" id="soporteFlujoContinuar">Continuar</button>`);
    div.querySelector('#soporteFlujoContinuar').addEventListener('click', () => {
      const valor = div.querySelector('#soporteFlujoId').value.trim();
      if (config.zona) {
        const m = valor.match(/^(\d{3,15})\s*\((\d{1,6})\)$/);
        if (!m) { burbujaLocal('Escribe el ID y la Zona así: 123456789 (1234).'); return; }
        flujo.id = m[1]; flujo.zona = m[2];
      } else {
        if (!valor) { burbujaLocal('Escribe tu ID de jugador.'); return; }
        flujo.id = valor;
      }
      if (config.confirma && !div.querySelector('#soporteFlujoConfirmo').checked) {
        burbujaLocal('Marca la casilla confirmando que el ID está bien escrito.');
        return;
      }
      mostrarConfirmacionFlujo();
    });
  }

  function mostrarConfirmacionFlujo() {
    if (!flujo || !flujo.paquete) return;
    const config = flujo.config || {};
    const div = tarjetaFlujo(`
      <p class="soporte-tarjeta-titulo">Confirmar recarga</p>
      <p class="soporte-tarjeta-sub">${escapar(config.nombre || flujo.juego)} · ${escapar(flujo.paquete)}<br>
      ${config.sinId ? 'Se entrega un código en pantalla.' : `ID: ${escapar(flujo.id)}${flujo.zona ? ` (Zona ${escapar(flujo.zona)})` : ''}`}<br>
      Referencia …${escapar(flujo.referencia)} · ${escapar(String(flujo.monto))} Bs</p>
      <button type="button" class="soporte-flujo-btn soporte-flujo-btn--confirmar" id="soporteFlujoComprar">Confirmar y recargar</button>
      <button type="button" class="soporte-flujo-btn soporte-flujo-btn--cancelar" id="soporteFlujoCancelar">Cancelar</button>`);
    div.querySelector('#soporteFlujoCancelar').addEventListener('click', () => { flujo = null; $('soporteFlujo').hidden = true; });
    div.querySelector('#soporteFlujoComprar').addEventListener('click', () => ejecutarCompraFlujo().catch(() => {}));
  }

  async function ejecutarCompraFlujo() {
    if (!flujo || enviando) return;
    const actual = flujo;
    enviando = true;
    const boton = $('soporteFlujoComprar');
    if (boton) { boton.disabled = true; boton.textContent = 'Procesando…'; }
    const token = await tokenSesion();
    if (!token) { enviando = false; mostrarLogin(); return; }
    let r;
    try {
      const respuesta = await fetch('/api/recargar?accion=chat_comprar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({
          juego: actual.juego, paquete: actual.paquete, id: actual.id, zona: actual.zona,
          referencia: actual.referencia, confirmoId: true,
        }),
      });
      r = await respuesta.json().catch(() => ({}));
    } catch (e) {
      r = null;
    }
    enviando = false;
    $('soporteFlujo').hidden = true;
    flujo = null;
    if (!r) {
      burbujaLocal('La recarga quedó en proceso. Consulta su estado en tu perfil o vuelve a abrir el chat en un minuto.');
      return;
    }
    if (r.status !== 'success') { burbujaLocal(r.message || 'No se pudo completar la recarga.'); return; }
    if (r.estado === 'completada' && r.code) {
      burbujaLocal(`✅ **Recarga completada.** Tu código:\n${r.code}\nPedido: ${r.idPedido}`);
    } else if (r.estado === 'completada') {
      burbujaLocal(`✅ **Recarga completada.** Pedido: ${r.idPedido}. ${r.message || ''}`);
    } else if (r.estado === 'en_proceso' || r.estado === 'revision') {
      burbujaLocal(`⏳ ${r.message || 'Tu pedido quedó en proceso.'} Pedido: ${r.idPedido}. Puedes verlo en tu perfil.`);
    } else {
      burbujaLocal(r.message || 'No se pudo completar la recarga.');
    }
  }

  function necesitaSelectorPedido(mensaje) {
    const texto = String(mensaje).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const pedido = /\b(pedido|pedidos|orden|ordenes|compra|compras|recarga|recargas|tarjeta|gift\s*card|codigo)\b/.test(texto);
    const problema = /\b(problema|reclamo|reclamar|duda|consulta|estado|espera|tarda|demora|no llega|no me llego|no recibi|no aparece|no funciona|pago|cobro|error|ayuda|pendiente|reembolso|devolucion)\b/.test(texto);
    return pedido && problema;
  }

  async function enviarMensaje(mensaje, { pedidoContexto = false, mostrarCliente = true } = {}) {
    if (enviando || $('soporteCuerpo').hidden) return;
    enviando = true;
    $('soporteInput').disabled = true;
    $('soporteEnviar').disabled = true;
    const contenedor = $('soporteMensajes');
    if (mostrarCliente) contenedor.append(burbuja({ autor: 'cliente', texto: mensaje, clase: 'soporte-burbuja--cliente' }));
    $('soporteInput').value = '';
    bajar();
    const escribiendo = burbuja({ autor: 'ia', texto: 'Escribiendo…', clase: 'soporte-escribiendo' });
    contenedor.append(escribiendo);
    bajar();

    try {
      const r = await llamar({
        mensaje, pedido: pedidoElegido, pedidoContexto, juego: nombreJuego(), juegoId: paginaJuego(), catalogo: catalogoTexto(),
        flujoCompra: Boolean(flujo),
      });
      escribiendo.remove();
      if (r.sinSesion) { mostrarLogin(); return; }
      if (r.ok) {
        contenedor.append(burbuja({ autor: 'ia', texto: r.datos.respuesta, clase: 'soporte-burbuja--asistente' }));
        mostrarOperador(Boolean(r.datos.esperando_operador));
        aplicarEscalado(Boolean(r.datos.escalado));
      } else {
        const texto = r.datos?.respuesta || 'No pudimos enviar tu mensaje. Intenta de nuevo en unos minutos.';
        contenedor.append(burbuja({ autor: 'ia', texto, clase: 'soporte-escribiendo' }));
      }
      bajar();
    } finally {
      enviando = false;
      $('soporteInput').disabled = false;
      $('soporteEnviar').disabled = false;
      $('soporteInput').focus({ preventScroll: true });
    }
  }

  async function comprimirImagen(archivo) {
    if (!/^image\/(jpeg|png|webp)$/.test(archivo.type) || archivo.size > 12 * 1024 * 1024) {
      throw new Error('Elige una imagen JPG, PNG o WebP de hasta 12 MB.');
    }
    let bitmap;
    try { bitmap = await createImageBitmap(archivo); } catch (e) { throw new Error('No pudimos leer esa imagen.'); }
    const escala = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * escala));
    canvas.height = Math.max(1, Math.round(bitmap.height * escala));
    canvas.getContext('2d', { alpha: false }).drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.78));
    if (!blob || blob.size > 800 * 1024) throw new Error('La imagen quedó muy pesada. Prueba con otra de menor tamaño.');
    const base64 = await new Promise((resolve, reject) => {
      const lector = new FileReader();
      lector.onload = () => resolve(String(lector.result).split(',')[1] || '');
      lector.onerror = reject;
      lector.readAsDataURL(blob);
    });
    return { mime: blob.type || 'image/webp', base64 };
  }

  async function enviarImagen(archivo) {
    if (enviando || $('soporteCuerpo').hidden) return;
    enviando = true;
    $('soporteInput').disabled = true;
    $('soporteAdjuntar').disabled = true;
    $('soporteEnviar').disabled = true;
    const contenedor = $('soporteMensajes');
    const pendiente = burbuja({ autor: 'cliente', texto: 'Enviando imagen…', clase: 'soporte-escribiendo' });
    contenedor.append(pendiente);
    bajar();
    try {
      // OCR con el MISMO motor de las tiendas (sobre el original, antes de comprimir).
      let ocr = null;
      try {
        if (!window.LectorReferencia) await cargarScript('/js/lector-referencia.js?v=3');
        ocr = await window.LectorReferencia.leerDatos(archivo, []);
      } catch (e) { ocr = null; }
      const imagen = await comprimirImagen(archivo);
      document.querySelectorAll('#soporteMensajes .soporte-imagen').forEach((foto) => foto.remove());
      const r = await llamar({
        accion: 'imagen',
        imagen,
        ocr: ocr || undefined,
        texto: $('soporteInput').value.trim(),
        juego: nombreJuego(),
        juegoId: paginaJuego(),
      });
      pendiente.remove();
      if (r.sinSesion) { mostrarLogin(); return; }
      if (!r.ok) {
        contenedor.append(burbuja({ autor: 'ia', texto: r.datos?.respuesta || 'No pudimos enviar la imagen.', clase: 'soporte-escribiendo' }));
        await cargarMensajes(true);
        return;
      }
      $('soporteInput').value = '';
      mostrarOperador(Boolean(r.datos.esperando_operador));
      aplicarEscalado(Boolean(r.datos.escalado));
      await cargarMensajes(true);
    } catch (error) {
      pendiente.remove();
      contenedor.append(burbuja({ autor: 'ia', texto: error.message || 'No pudimos enviar la imagen.', clase: 'soporte-escribiendo' }));
      await cargarMensajes(true).catch(() => {});
    } finally {
      enviando = false;
      $('soporteInput').disabled = false;
      $('soporteAdjuntar').disabled = false;
      $('soporteEnviar').disabled = false;
      $('soporteInput').focus({ preventScroll: true });
      bajar();
    }
  }

  // Los enlaces de soporte abren este chat. Si el JavaScript no carga, el enlace
  // sigue siendo wa.me (respaldo). No se tocan el canal de WhatsApp ni los pagos de los creadores.
  document.addEventListener('click', (evento) => {
    const botonAsistente = evento.target.closest('button.floating-chat-btn');
    if (botonAsistente && notificacionesNoLeidas > 0) {
      evento.preventDefault();
      evento.stopImmediatePropagation();
      abrir().catch(() => {});
      return;
    }
    const enlace = evento.target.closest('a[href*="wa.me/"], a.btn-whatsapp, a.btn-whatsapp-redirect, a.whatsapp-soporte, a.whatsapp-float');
    if (!enlace || enlace.classList.contains('btn-canal') || enlace.classList.contains('btn-retiro')
      || enlace.classList.contains('btn-whatsapp-creador') || enlace.hasAttribute('data-canal') || enlace.dataset.soporte === 'no') return;
    evento.preventDefault();
    evento.stopPropagation();
    abrir().catch(() => {});
  }, true);

  // Inició sesión en otra pestaña: si el chat está abierto, se actualiza
  window.addEventListener('storage', (evento) => {
    if (evento.key && /^sb-.+-auth-token$/.test(evento.key) && panel && !panel.hidden) {
      abrir().catch(() => {});
    } else if (evento.key && /^sb-.+-auth-token$/.test(evento.key)) {
      iniciarAvisosSoporte();
    }
  });

  window.addEventListener('focus', () => consultarAvisosSoporte().catch(() => {}));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') consultarAvisosSoporte().catch(() => {});
  });

  iniciarAvisosSiSesion();
  if (new URLSearchParams(location.search).get('soporte') === '1') {
    history.replaceState(null, '', location.pathname + location.hash);
    abrir().catch(() => {});
  }
})();
