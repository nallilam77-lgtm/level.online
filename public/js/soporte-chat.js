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
    return lista.slice(0, 40).map((p) => {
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
        <div class="soporte-pedidos" id="soportePedidos" hidden>
          <p class="soporte-pedidos-titulo">¿Con cuál pedido necesitas ayuda?</p>
          <div class="soporte-pedidos-lista" id="soportePedidosLista"></div>
        </div>
        <form class="soporte-form" id="soporteForm">
          <input class="soporte-input" id="soporteInput" maxlength="1000" autocomplete="off" placeholder="Escribe tu duda…" aria-label="Mensaje de soporte">
          <button type="submit" class="soporte-enviar" id="soporteEnviar" aria-label="Enviar mensaje">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h13M13 6l6 6-6 6"/></svg>
          </button>
        </form>
      </div>
      <p class="soporte-nota">Solo con tu cuenta Level Up · no escribas contraseñas · la IA responde lo que sabe y un administrador revisa lo que no.</p>`;
    document.body.appendChild(panel);

    panel.querySelector('#soporteCerrar').addEventListener('click', cerrar);
    panel.querySelector('#soporteEntrar').href = enlaceEntrar();
    panel.querySelector('#soporteForm').addEventListener('submit', enviar);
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
  }

  function burbuja({ autor, texto, clase = '' }) {
    const div = document.createElement('div');
    div.className = `soporte-burbuja ${clase}`;
    const quien = document.createElement('span');
    quien.className = 'soporte-burbuja-autor';
    quien.textContent = autor === 'cliente' ? 'Tú' : autor === 'admin' ? 'Soporte Level Up' : 'Asistente';
    const cuerpo = document.createElement('span');
    cuerpo.innerHTML = formato(texto);
    div.append(quien, cuerpo);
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
      if (!lista.length) {
        contenedor.append(burbuja({
          autor: 'ia',
          texto: '¡Hola! Pregúntame lo que necesites sobre recargas, pagos o pedidos. Si no puedo resolver algo, un administrador te contesta aquí.',
          clase: 'soporte-vacio',
        }));
      } else {
        lista.forEach((m) => contenedor.append(burbuja({
          autor: m.autor,
          texto: m.texto,
          clase: m.autor === 'cliente' ? 'soporte-burbuja--cliente' : m.autor === 'admin' ? 'soporte-burbuja--asistente soporte-burbuja--admin' : 'soporte-burbuja--asistente',
        })));
      }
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
    const entrada = $('soporteInput');
    entrada.value = `Tengo un problema con mi pedido de ${p.paquete}`;
    entrada.focus({ preventScroll: true });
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
    await cargarMensajes();
    await cargarPedidos();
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

    enviando = true;
    entrada.disabled = true;
    $('soporteEnviar').disabled = true;
    const contenedor = $('soporteMensajes');
    contenedor.append(burbuja({ autor: 'cliente', texto: mensaje, clase: 'soporte-burbuja--cliente' }));
    entrada.value = '';
    bajar();
    const escribiendo = burbuja({ autor: 'ia', texto: 'Escribiendo…', clase: 'soporte-escribiendo' });
    contenedor.append(escribiendo);
    bajar();

    try {
      const r = await llamar({
        mensaje, pedido: pedidoElegido, juego: nombreJuego(), juegoId: paginaJuego(), catalogo: catalogoTexto(),
      });
      escribiendo.remove();
      if (r.sinSesion) { mostrarLogin(); return; }
      if (r.ok) {
        contenedor.append(burbuja({ autor: 'ia', texto: r.datos.respuesta, clase: 'soporte-burbuja--asistente' }));
      } else {
        const texto = r.datos?.respuesta || 'No pudimos enviar tu mensaje. Intenta de nuevo en unos minutos.';
        contenedor.append(burbuja({ autor: 'ia', texto, clase: 'soporte-escribiendo' }));
      }
      bajar();
    } finally {
      enviando = false;
      entrada.disabled = false;
      $('soporteEnviar').disabled = false;
      entrada.focus({ preventScroll: true });
    }
  }

  // Los enlaces de soporte abren este chat. Si el JavaScript no carga, el enlace
  // sigue siendo wa.me (respaldo). No se tocan el canal de WhatsApp ni los pagos de los creadores.
  document.addEventListener('click', (evento) => {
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
    }
  });
})();
