// =========================================================================
// MINI CHAT DE SOPORTE (desde 2026-12-06)
// El botón de soporte de la página abre este chat en vez de wa.me. Requiere sesión de Google:
// sin sesión muestra "Entrar con Google" y vuelve a la misma página (perfil.js, entrar=1).
// Historial y respuestas en Supabase (tabla soporte_mensajes, supabase/soporte.sql); la IA y las
// respuestas del administrador pasan por /api/ia-soporte con el token de la sesión.
// El chat de ventas que ya tenían las tiendas NO se toca.
// =========================================================================
(function () {
  const API = '/api/ia-soporte';
  const JUEGOS = {
    freefire: 'Free Fire', bloodstrike: 'Blood Strike', mobilelegends: 'Mobile Legends', roblox: 'Roblox',
    fcmobile: 'FC Mobile', codmobile: 'COD Mobile', clashroyale: 'Clash Royale', giftcards: 'Gift Cards',
  };
  let panel = null;
  let temporizador = null;
  let enviando = false;
  let cargandoHistorial = false;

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
      await cargarScript('/js/sesion.js?v=6');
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
        <p>El soporte ya no va por WhatsApp: escribe aquí desde tu cuenta y te contestamos en esta ventana.</p>
        <a class="soporte-entrar" id="soporteEntrar" href="${enlaceEntrar()}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3"/></svg>
          Entrar con Google
        </a>
      </div>
      <div class="soporte-cuerpo" id="soporteCuerpo" hidden>
        <div class="soporte-mensajes" id="soporteMensajes" role="log" aria-live="polite"></div>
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

  async function cargarMensajes(silencioso = false) {
    if (cargandoHistorial || !panel || panel.hidden || $('soporteCuerpo').hidden) return;
    const S = await sesion();
    const token = S ? await S.token() : '';
    if (!token) { mostrarLogin(); return; }
    cargandoHistorial = true;
    try {
      const respuesta = await fetch(API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ soporte: true, accion: 'historial' }),
      });
      if (respuesta.status === 401) { mostrarLogin(); return; }
      const datos = await respuesta.json();
      if (!respuesta.ok || datos.status !== 'success') throw new Error(datos.respuesta || 'Error');
      const lista = Array.isArray(datos.mensajes) ? datos.mensajes : [];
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
    } catch (error) {
      if (!silencioso) {
        const contenedor = $('soporteMensajes');
        contenedor.append(burbuja({ autor: 'ia', texto: 'No pudimos cargar el chat. Intenta de nuevo en unos minutos.', clase: 'soporte-escribiendo' }));
        bajar();
      }
    } finally {
      cargandoHistorial = false;
    }
  }

  async function abrir() {
    crearPanel();
    panel.hidden = false;
    document.body.classList.add('soporte-abierto');
    // Si venía del chat de ventas de una tienda, se cierra para que no haya dos ventanas a la vez
    if (typeof window.toggleChatModal === 'function' && document.getElementById('chatModalWindow')?.classList.contains('active')) window.toggleChatModal();
    let S = window.Sesion || null;
    try { S = await sesion(); } catch (e) { /* sin sesión disponible */ }
    const datos = S ? S.datos() : null;
    const token = datos ? await S.token() : '';
    if (!datos || !token) { mostrarLogin(); return; }
    mostrarChat();
    await cargarMensajes();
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

    const S = await sesion();
    const token = S ? await S.token() : '';
    if (!token) { mostrarLogin(); return; }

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
      const respuesta = await fetch(API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({
          soporte: true, mensaje, juego: nombreJuego(), juegoId: paginaJuego(), catalogo: catalogoTexto(),
        }),
      });
      if (respuesta.status === 401) { escribiendo.remove(); mostrarLogin(); return; }
      const datos = await respuesta.json();
      if (!respuesta.ok || datos.status !== 'success') throw new Error(datos.respuesta || 'Error');
      escribiendo.remove();
      contenedor.append(burbuja({ autor: 'ia', texto: datos.respuesta, clase: 'soporte-burbuja--asistente' }));
      bajar();
    } catch (error) {
      escribiendo.remove();
      contenedor.append(burbuja({ autor: 'ia', texto: 'No pudimos enviar tu mensaje. Intenta de nuevo en unos minutos.', clase: 'soporte-escribiendo' }));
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
