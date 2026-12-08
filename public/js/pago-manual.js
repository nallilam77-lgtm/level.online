// =========================================================================
// PAGO VERIFICADO A MANO (las 8 tiendas activas). Cuando la notificación del banco no llegó ("Revisar pagos",
// api/_lib/pagos-manual.js), /api/recargar responde con { solicitudPago: <id> } en vez de "referencia no
// encontrada": el pedido ya quedó guardado ("Verificando pago") y, cuando el administrador suelte el pago,
// la recarga la hace el servidor solo.
// Este archivo envuelve fetch SOLO para /api/recargar y, en ese caso, muestra "Tu recarga está pendiente" (el
// cliente NO sabe que el pago se revisa a mano: pedido del dueño) con el resumen del pedido y tres pasos
// (Pedido recibido → Pendiente → Recarga en camino) que avanzan solos mientras
// está abierta (cada 8 s, /api/juego?accion=solicitud_estado; rechazado → el motivo que escribió el
// administrador). El cliente puede cerrarla: "Ver el estado de mi pedido" lleva a la consulta del inicio
// con su ID y "Entendido" recarga la página (la tienda queda limpia).
// A la tienda nunca le llega esa respuesta: no muestra su error ni cuenta un intento fallido.
// Estilos en css/pago-manual.css (usa los --game-* de cada tienda). Va en el <head> con defer.
// =========================================================================
(function () {
  const fetchOriginal = window.fetch.bind(window);
  const CSS = '/css/pago-manual.css?v=4';
  const CSS_AYUDA = '/css/tienda-ayuda.css?v=1';
  const CADA_MS = 8000;
  const WHATSAPP = 'https://wa.me/584228887089?text=';
  const SVG = 'http://www.w3.org/2000/svg';
  const RUTA = location.pathname.split('/').pop().toLowerCase();
  const ES_MANUAL = ['fcmobile.html', 'codmobile.html', 'clashroyale.html'].includes(RUTA);
  const ES_GIFT_CARD = RUTA === 'giftcards.html';
  // Iconos dibujados (nada de emojis como icono principal: .claude/UI_RULES.md)
  const ICONOS = {
    reloj: 'M12 7v5l3 2 M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18',
    listo: 'M5 12.5l4.5 4.5L19 7.5',
    error: 'M7 7l10 10 M17 7L7 17',
    rayo: 'M13 3L5 14h6l-1 7 8-11h-6l1-7z',
    whatsapp: 'M12 3.5a8.5 8.5 0 0 0-7.3 12.9L3.5 20.5l4.2-1.1A8.5 8.5 0 1 0 12 3.5z M9 8.5c.3 2.7 2.8 5.3 5.5 5.7l1-1.2 1.8.9-.4 1.6c-3.8.4-8-3.8-7.6-7.6l1.6-.4.9 1.8z',
  };

  const esRecarga = (entrada) => /\/api\/recargar(\?|$)/.test(typeof entrada === 'string' ? entrada : (entrada && entrada.url) || '');

  function datosDe(init) {
    try {
      const b = JSON.parse(init && init.body) || {};
      return {
        ultimos5: String(b.referencia || '').replace(/\D/g, '').slice(-5),
        id: String(b.id || b.user || '').trim().slice(0, 40),
        nombreId: b.user && !b.id ? 'Usuario' : 'ID',   // Roblox manda el usuario, no un ID
        paquete: String(b.paquete || b.producto || '').trim().slice(0, 60),
      };
    } catch (e) { return { ultimos5: '', id: '', paquete: '', nombreId: 'ID' }; }
  }

  function cargarCss() {
    if (document.querySelector('link[data-pago-manual]')) return;
    const l = document.createElement('link');
    l.rel = 'stylesheet'; l.href = CSS; l.dataset.pagoManual = '';
    document.head.appendChild(l);
  }

  function cargarCssAyuda() {
    if (document.querySelector('link[data-tienda-ayuda]')) return;
    const l = document.createElement('link');
    l.rel = 'stylesheet'; l.href = CSS_AYUDA; l.dataset.tiendaAyuda = '';
    document.head.appendChild(l);
  }

  const crear = (tag, clase, texto) => {
    const e = document.createElement(tag);
    if (clase) e.className = clase;
    if (texto !== undefined) e.textContent = texto;
    return e;
  };

  function enlaceSoporte(texto, mensaje, clase = '') {
    const a = crear('a', clase, texto);
    a.href = WHATSAPP + encodeURIComponent(mensaje);
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  }

  function insertarAtajos() {
    const hero = document.querySelector('.juego-hero, .ml-hero');
    if (!hero || document.querySelector('.tienda-ayuda-atajos')) return;

    const nav = crear('nav', 'tienda-ayuda-atajos');
    nav.setAttribute('aria-label', 'Seguimiento y soporte');
    const seguimiento = crear('a', 'tienda-ayuda-atajo tienda-ayuda-atajo--principal', 'Consultar mi pedido');
    const consultaPorId = !ES_MANUAL && !ES_GIFT_CARD;
    seguimiento.href = consultaPorId
      ? '/index.html#consulta'
      : WHATSAPP + encodeURIComponent('Hola Level Up, no encuentro mi pedido en este teléfono y necesito ayuda con su seguimiento.');
    if (!consultaPorId) {
      seguimiento.target = '_blank';
      seguimiento.rel = 'noopener noreferrer';
    }
    seguimiento.addEventListener('click', (evento) => {
      const panel = document.getElementById('misRecargas');
      if (!panel) return;
      evento.preventDefault();
      panel.open = true;
      panel.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    nav.append(
      seguimiento,
      enlaceSoporte('Hablar con soporte', 'Hola Level Up, necesito ayuda con mi pedido.', 'tienda-ayuda-atajo'),
    );
    hero.after(nav);
  }

  function insertarAvisoPago() {
    const checkout = document.getElementById('checkoutSection');
    if (!checkout || checkout.querySelector('.tienda-aviso-corte')) return;

    const aviso = crear('aside', 'tienda-aviso-corte');
    aviso.setAttribute('role', 'note');
    const titulo = crear('strong', '', 'Antes de pagar');
    const detalle = crear('p', '', 'Solo podemos validar pagos cuya notificación recibimos hoy, en hora de Venezuela. Esa hora puede diferir de la fecha que muestra tu banco.');
    const ayuda = crear('p', '', 'Si pagaste otro día o el pago no aparece, no pagues otra vez; contáctanos primero.');
    const links = crear('div', 'tienda-aviso-corte__acciones');
    links.append(
      enlaceSoporte('Contactar soporte', 'Hola Level Up, necesito revisar un pago. No voy a volver a pagar hasta confirmar el anterior.', 'tienda-ayuda-enlace tienda-ayuda-enlace--soporte'),
      crear('span', 'tienda-aviso-corte__copiar', 'Puedes copiar el monto y los datos bancarios con los botones de esta pantalla.'),
    );
    aviso.append(titulo, detalle, ayuda, links);
    const tituloPago = checkout.querySelector('#stepTitlePago');
    if (tituloPago) tituloPago.after(aviso);
    else checkout.prepend(aviso);
  }

  function insertarPreguntas() {
    const tarjeta = document.querySelector('.main-card');
    if (!tarjeta || document.querySelector('.tienda-ayuda-faq')) return;

    const faq = crear('section', 'tienda-ayuda-faq');
    faq.setAttribute('aria-labelledby', 'tiendaAyudaTitulo');
    const titulo = crear('h2', '', 'Dudas rápidas');
    titulo.id = 'tiendaAyudaTitulo';
    faq.append(titulo);
    const preguntas = [
      [
        '¿Cuánto tarda en llegar?',
        ES_MANUAL
          ? 'Estas recargas las hace nuestro equipo. Puedes revisar el estado en “Mis recargas” y también te avisaremos por WhatsApp.'
          : ES_GIFT_CARD
            ? 'El código suele estar listo en unos minutos. Si el proveedor tarda, el estado queda disponible en “Mis recargas” o en tu perfil.'
            : 'Al confirmar el pago, la recarga suele procesarse en unos minutos. Si tarda, revisa “Mis recargas” o el estado de tu pedido.',
      ],
      [
        '¿Qué hago si mi pago aparece pendiente?',
        'La tienda usa la hora en que recibió la notificación de pago, no necesariamente la fecha del banco. No pagues de nuevo: contacta soporte con tu comprobante y los últimos 5 dígitos de la referencia.',
      ],
      [
        '¿Puedo corregir mi ID o usuario?',
        'Revísalo antes de enviar el pedido. Si ya lo enviaste, escríbenos cuanto antes con el comprobante y los datos del pedido; algunos juegos no permiten corregirlo después.',
      ],
      [
        '¿Dónde consulto o reclamo mi pedido?',
        ES_MANUAL || ES_GIFT_CARD
          ? 'Revisa “Mis recargas” en este teléfono o tu perfil. Si no aparece, contacta soporte por WhatsApp con el comprobante; no envíes contraseñas por el chat.'
          : 'Revisa “Mis recargas”, tu perfil o “Consulta tus últimas recargas” en el inicio con el ID o usuario del juego. Si no aparece, contáctanos por WhatsApp.',
      ],
    ];
    for (const [pregunta, respuesta] of preguntas) {
      const item = document.createElement('details');
      const resumen = crear('summary', '', pregunta);
      item.append(resumen, crear('p', '', respuesta));
      faq.append(item);
    }
    tarjeta.after(faq);
  }

  function prepararAyudaTienda() {
    cargarCssAyuda();
    insertarAtajos();
    insertarAvisoPago();
    insertarPreguntas();
  }

  prepararAyudaTienda();

  function icono(nombre, clase) {
    const s = document.createElementNS(SVG, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('aria-hidden', 'true');
    if (clase) s.setAttribute('class', clase);
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', ICONOS[nombre]);
    s.append(p);
    return s;
  }

  function ventana(idSolicitud, { ultimos5, id, paquete, nombreId }) {
    cargarCss();
    const fondo = crear('div', 'vp-fondo');
    const caja = crear('div', 'vp-caja');
    caja.setAttribute('role', 'dialog');
    caja.setAttribute('aria-modal', 'true');
    caja.setAttribute('aria-labelledby', 'vpTitulo');
    caja.setAttribute('aria-describedby', 'vpTexto');
    caja.dataset.estado = 'verificando';

    // Cabecera: icono con anillo del color del juego
    const sello = crear('div', 'vp-sello');
    sello.append(icono('reloj', 'vp-sello-icono'));
    const etiqueta = crear('p', 'vp-etiqueta', 'Pedido recibido');
    const titulo = crear('h2', 'vp-titulo', 'Tu recarga está pendiente');
    titulo.id = 'vpTitulo';
    const texto = crear('p', 'vp-texto', 'Recibimos tu pedido y lo estamos procesando. Tu recarga sale sola: puedes ver cómo va cuando quieras.');
    texto.id = 'vpTexto';

    // Resumen del pedido
    const resumen = crear('dl', 'vp-resumen');
    const dato = (nombre, valor) => {
      if (!valor) return;
      const fila = crear('div', 'vp-dato');
      fila.append(crear('dt', '', nombre), crear('dd', '', valor));
      resumen.append(fila);
    };
    dato('Paquete', paquete);
    dato(nombreId || 'ID', id);
    dato('Referencia', ultimos5 ? `…${ultimos5}` : '');

    // Pasos
    const pasos = crear('ol', 'vp-pasos');
    const paso = (nombre, estado) => {
      const li = crear('li', 'vp-paso');
      li.dataset.paso = estado;
      const punto = crear('span', 'vp-punto');
      punto.setAttribute('aria-hidden', 'true');
      li.append(punto, crear('span', 'vp-paso-texto', nombre));
      pasos.append(li);
      return { li, punto };
    };
    const p1 = paso('Pedido recibido', 'listo');
    p1.punto.append(icono('listo'));
    const p2 = paso('Pendiente', 'activo');
    const p3 = paso('Recarga en camino', 'espera');

    const aviso = crear('p', 'vp-aviso');
    aviso.append(icono('rayo', 'vp-aviso-icono'), crear('span', '', 'No tienes que pagar de nuevo ni quedarte aquí: puedes cerrar esta ventana.'));
    aviso.setAttribute('role', 'status');

    // Acciones
    const acciones = crear('div', 'vp-acciones');
    const ver = crear('a', 'vp-boton vp-boton--principal', 'Ver el estado de mi pedido');
    ver.href = id ? `/?consulta=${encodeURIComponent(id)}#consulta` : '/#consulta';
    const segundarias = crear('div', 'vp-secundarias');
    const wa = crear('a', 'vp-boton vp-boton--borde');
    wa.append(icono('whatsapp', 'vp-boton-icono'), crear('span', '', 'Soporte'));
    wa.href = WHATSAPP + encodeURIComponent(`Hola Level Up, hice un pago${ultimos5 ? ` con referencia terminada en ${ultimos5}` : ''}${id ? ` para el ID ${id}` : ''} y mi recarga está pendiente.`);
    wa.target = '_blank'; wa.rel = 'noopener';
    const listo = crear('button', 'vp-boton vp-boton--borde', 'Entendido');
    listo.type = 'button';
    listo.addEventListener('click', () => location.reload());
    segundarias.append(wa, listo);
    acciones.append(ver, segundarias);
    const pie = crear('p', 'vp-pie', 'También lo ves en "Consulta tus últimas recargas" del inicio y en tu perfil.');

    caja.append(sello, etiqueta, titulo, texto, resumen, pasos, aviso, acciones, pie);
    fondo.append(caja);
    document.body.classList.add('modal-abierto');
    document.body.append(fondo);
    ver.focus();

    const cambiarAviso = (nombre, mensaje) => { aviso.replaceChildren(icono(nombre, 'vp-aviso-icono'), crear('span', '', mensaje)); };

    // Mientras la ventana está abierta, los pasos avanzan solos
    const reloj = setInterval(async () => {
      if (!document.body.contains(fondo) || document.visibilityState !== 'visible') return;
      try {
        const d = await (await fetchOriginal(`/api/juego?accion=solicitud_estado&id=${encodeURIComponent(idSolicitud)}`, { cache: 'no-store' })).json();
        if (d.estado === 'aprobado') {
          clearInterval(reloj);
          caja.dataset.estado = 'aprobado';
          sello.replaceChildren(icono('listo', 'vp-sello-icono'));
          etiqueta.textContent = 'Pedido en camino';
          titulo.textContent = '¡Tu recarga va en camino!';
          texto.textContent = 'Ya estamos haciendo tu recarga. Mira el estado de tu pedido para ver cuándo se entrega.';
          p2.li.dataset.paso = 'listo'; p2.punto.replaceChildren(icono('listo'));
          p3.li.dataset.paso = 'activo';
          cambiarAviso('rayo', 'Normalmente llega en pocos minutos.');
        } else if (d.estado === 'rechazado') {
          clearInterval(reloj);
          caja.dataset.estado = 'rechazado';
          sello.replaceChildren(icono('error', 'vp-sello-icono'));
          etiqueta.textContent = 'Pago no confirmado';
          titulo.textContent = 'No pudimos confirmar tu pago';
          texto.textContent = 'Si crees que es un error, abre el chat de soporte con tu comprobante y lo revisamos.';
          p2.li.dataset.paso = 'error'; p2.punto.replaceChildren(icono('error'));
          p2.li.querySelector('.vp-paso-texto').textContent = 'Pago rechazado';
          cambiarAviso('error', d.motivo ? `Motivo: ${String(d.motivo).slice(0, 200)}` : 'Revisa la referencia y el monto de tu pago.');
        }
      } catch (e) { /* sin conexión: se vuelve a preguntar */ }
    }, CADA_MS);
  }

  window.fetch = async function (entrada, init) {
    const respuesta = await fetchOriginal(entrada, init);
    // Las tiendas manuales responden los errores con HTTP 200: se mira el cuerpo, no el código
    if (!esRecarga(entrada)) return respuesta;
    let datos;
    try { datos = await respuesta.clone().json(); } catch (e) { return respuesta; }
    if (!datos || datos.status === 'success' || typeof datos.solicitudPago !== 'string') return respuesta;
    ventana(datos.solicitudPago, datosDe(init));
    // La tienda se queda esperando (su pantalla de "procesando" queda detrás): "Entendido" recarga la página
    return new Promise(() => {});
  };
})();
